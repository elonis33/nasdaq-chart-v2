// 예측 모델 학습. 사용법: node scripts/train.mjs fit   (모든 달 × 예측 시간 학습, 몇 분)
//                        node scripts/report.mjs    (모델 비교·보정·선택 → data/model/*)
// 매달 1일 이전 자료로만 학습해 그 달을 예측하는 방식(walk-forward)이라 모든 성적은 처음 보는 기간의 것이다.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads'; import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), CACHE = path.join(ROOT, '.ml-cache');
(0, eval)(fs.readFileSync(path.join(ROOT, 'js/ml-core.js'), 'utf8')); const { ML } = globalThis, { NF, HORIZONS } = ML;
const L = await import(pathToFileURL(path.join(ROOT, 'scripts/learners.mjs')));
export const SERIES = [['NQ_5', 'ES_5'], ['ES_5', 'NQ_5'], ['QQQUSDT', 'SPYUSDT'], ['SPYUSDT', 'QQQUSDT']];
export const FOLDS = Array.from({ length: 13 }, (_, i) => [Date.UTC(2025, 11 + i, 1), Date.UTC(2025, 12 + i, 1)]); // 2025-12 ~ 2026-12
export const LIVE = FOLDS.length; // 전체 자료로 학습한 실시간용
export const HOLDOUT = 10; // 2026-10부터는 모델 선택에 쓰지 않는 최종 시험 기간
const SEG = 48, STRIDE = 3, LIVE_FROM = Date.UTC(2026, 3, 6);
export function read(name) {
  const c = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data', name + '.json.gz')))).columns.map(({ d, s, m }) => { let n = 0; return d.map(x => ((n += x) / s) * (m || 1)); });
  return ML.cleanBars(c[0].map((time, i) => ({ time, open: c[1][i], high: c[2][i], low: c[3][i], close: c[4][i] })));
}
// 결과 라벨: horizon 뒤 종가가 더 높으면 1, 낮으면 0, 같거나 주말을 건너뛰면 255
export function label(p, i, h) { const x = i + h; if (x >= p.N || p.T[x] - p.T[i] > h * 300000 + 4200000 || p.C[x] === p.C[i]) return 255; return p.C[x] > p.C[i] ? 1 : 0; }
export const MODELS = {
  linear: (c) => L.linear(c.X, c.y, c.rows, { l2: 300 }), ridge: (c) => L.linear(c.X, c.y, c.rows, { l2: 10000 }), bayes: (c) => L.bayes(c.X, c.y, c.rows),
  rbf: (c) => L.rff(c.X, c.y, c.rows, { D: 120, gamma: 0.004, l2: 300, seed: 5 }),
  stumps: (c) => L.boost(c.bins, c.y, c.rows, { trees: 120, depth: 1, lr: 0.05, minLeaf: 500, lambda: 200, featFrac: 0.5, rowFrac: 0.5, seed: 1 }),
  gbdt: (c) => L.boost(c.bins, c.y, c.rows, { trees: 80, depth: 3, lr: 0.04, minLeaf: 400, lambda: 200, featFrac: 0.4, rowFrac: 0.5, seed: 2 }),
  gbdtDeep: (c) => L.boost(c.bins, c.y, c.rows, { trees: 100, depth: 5, lr: 0.05, minLeaf: 200, lambda: 100, featFrac: 0.4, rowFrac: 0.5, seed: 3 }),
  forest: (c) => L.forest(c.bins, c.y, c.rows, { trees: 60, depth: 6, minLeaf: 200, featFrac: 0.25, rowFrac: 0.3, seed: 4 }),
  extra: (c) => L.forest(c.bins, c.y, c.rows, { trees: 80, depth: 7, minLeaf: 150, featFrac: 0.5, rowFrac: 0.3, random: true, seed: 6 }),
  mlp: (c) => L.mlp(c.X, c.y, c.rows, { hidden: [16, 8], epochs: 3, lr: 0.002, l2: 0.002, seeds: [7, 8] }),
};
export function build() {
  const S = Object.fromEntries(['NQ_5', 'ES_5', 'QQQUSDT', 'SPYUSDT'].map(n => [n, ML.prepare(read(n))])), R = L.rng(42), meta = [], buf = [], tmp = new Float64Array(NF);
  SERIES.forEach(([a, b], s) => {
    const p = S[a], map = ML.align(p, S[b]);
    for (let i = ML.WARMUP; i < p.N; i++) {
      const lens = p.T[i] >= FOLDS[0][0] ? [[SEG, 1]] : []; if (i % STRIDE === 0) lens.push([Math.round(ML.MIN_SEG * (ML.MAX_SEG / ML.MIN_SEG) ** R()), 0]);
      for (const [len, test] of lens) if (ML.features(p, S[b], map, i, len, tmp)) { meta.push([s, i, test, len]); buf.push(Float32Array.from(tmp)); }
    }
  });
  const n = meta.length, X = new Float32Array(new SharedArrayBuffer(n * NF * 4)); buf.forEach((r, i) => X.set(r, i * NF));
  const col = (T, f) => { const a = new T(new SharedArrayBuffer(n * T.BYTES_PER_ELEMENT)); meta.forEach((m, i) => { a[i] = f(m); }); return a; };
  return { S, n, X, s: col(Uint8Array, m => m[0]), i: col(Int32Array, m => m[1]), test: col(Uint8Array, m => m[2]), len: col(Int32Array, m => m[3]), t: col(Float64Array, m => S[SERIES[m[0]][0]].T[m[1]]), y: HORIZONS.map(h => col(Uint8Array, m => label(S[SERIES[m[0]][0]], m[1], h))), end: HORIZONS.map(h => col(Float64Array, m => { const p = S[SERIES[m[0]][0]]; return p.T[Math.min(p.N - 1, m[1] + h)]; })) };
}
export function job(D, fold, h) {
  const live = fold === LIVE, cut = live ? Infinity : FOLDS[fold][0], y = D.y[h], rows = [], test = [];
  for (let r = 0; r < D.n; r++) { if (!D.test[r]) { if (D.end[h][r] < cut - 300000 && y[r] < 2) rows.push(r); } else if (!live && D.t[r] >= cut && D.t[r] < FOLDS[fold][1]) test.push(r); }
  const c = { X: D.X, y, rows, bins: L.binner(D.X, rows) }, models = {}, z = {}, ms = {};
  for (const [name, fit] of Object.entries(MODELS)) { const t = Date.now(); models[name] = fit(c); z[name] = Float32Array.from(test, r => ML.score(models[name], D.X, r * NF)); ms[name] = Date.now() - t; }
  // 최근접 이웃은 30분 간격의 평가 시점에서만 계산
  const t = Date.now(), sub = test.filter(r => D.i[r] % 6 === 0), k = L.knn(D.X, y, rows, sub, { K: 200, ref: 12000, seed: 9 }); z.knn = new Float32Array(test.length).fill(NaN); let q = 0; test.forEach((r, n) => { if (D.i[r] % 6 === 0) z.knn[n] = k[q++]; }); ms.knn = Date.now() - t;
  let up = 0; for (const r of rows) up += y[r]; return { fold, h, base: up / rows.length, train: rows.length, test: Int32Array.from(test), z, models, ms };
}
if (!isMainThread) { parentPort.on('message', ([f, h]) => { const r = job(workerData, f, h), file = path.join(CACHE, `${f}-${h}.json`); fs.writeFileSync(file, JSON.stringify({ ...r, test: [...r.test], z: Object.fromEntries(Object.entries(r.z).map(([k, v]) => [k, [...v]])) })); parentPort.postMessage([f, h, r.train, r.test.length, r.ms]); }); }
else if (process.argv[2] === 'fit') {
  const t0 = Date.now(), D = build(), only = process.argv[3]?.split(',').map(Number); fs.mkdirSync(CACHE, { recursive: true }); const { S, ...shared } = D; console.log('행', D.n, '특징', NF, Date.now() - t0 + 'ms');
  const jobs = only ? [only] : []; if (!only) for (let f = LIVE; f >= 0; f--) for (let h = 0; h < HORIZONS.length; h++) jobs.push([f, h]);
  const workers = Math.min(jobs.length, Math.max(1, os.cpus().length - 3)); let done = 0; const total = jobs.length;
  for (let w = 0; w < workers; w++) { const k = new Worker(fileURLToPath(import.meta.url), { workerData: shared }); const next = () => { const j = jobs.shift(); if (j) k.postMessage(j); else k.terminate(); }; k.on('message', m => { console.log(`${++done}/${total}`, JSON.stringify(m), Math.round((Date.now() - t0) / 1000) + 's'); next(); }); k.on('error', e => { console.error(e); process.exitCode = 1; }); next(); }
}
