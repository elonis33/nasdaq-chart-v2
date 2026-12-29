// 모델 비교 → 보정 → 선택 → 최종 시험 → 화면용 파일 저장. 실행: node scripts/report.mjs (먼저 train.mjs fit)
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { build, FOLDS, HOLDOUT, LIVE, SERIES, MODELS } from './train.mjs';
const { ML } = globalThis, { HORIZONS, sigmoid } = ML, OUT = 'data/model', FIRST = 2; // 앞의 두 달은 확률 보정용
const LIVE_FROM = Date.UTC(2026, 3, 6), D = build(), names = Object.keys(MODELS);
const BLENDS = { '트리 묶음': ['stumps', 'gbdt', 'gbdtDeep', 'forest', 'extra'], '섞은 묶음': ['ridge', 'rbf', 'gbdt', 'extra', 'mlp'], '전체 묶음': names };
const LABEL = { base: '기준선(상승 비율만)', linear: '로지스틱 회귀', ridge: '로지스틱 회귀(강한 규제)', bayes: '나이브 베이즈', rbf: 'RBF 커널 회귀', stumps: '부스팅(깊이 1)', gbdt: '그래디언트 부스팅', gbdtDeep: '그래디언트 부스팅(깊게)', forest: '랜덤 포레스트', extra: '엑스트라 트리', mlp: '신경망(MLP)', knn: '최근접 이웃(유사 구간)' };
const main = r => (D.t[r] < LIVE_FROM ? D.s[r] < 2 : D.s[r] >= 2) && D.i[r] % 6 === 0; // 겹치는 두 자료 중 하나만, 30분 간격으로 평가

function platt(z, y) { // p = sigmoid(a·z+b), a는 0~1.5
  let a = 0.5, b = 0; const fit = fixed => { for (let k = 0; k < 40; k++) { let ga = 0, gb = 0, aa = 1e-6, ab = 0, bb = 1e-6; for (let i = 0; i < z.length; i++) { const p = sigmoid(a * z[i] + b), e = p - y[i], h = p * (1 - p); ga += e * z[i]; gb += e; aa += h * z[i] * z[i]; ab += h * z[i]; bb += h; } if (fixed) { b -= gb / bb; if (Math.abs(gb / bb) < 1e-9) break; } else { const det = aa * bb - ab * ab, da = (bb * ga - ab * gb) / det, db = (aa * gb - ab * ga) / det; a -= da; b -= db; if (Math.abs(da) + Math.abs(db) < 1e-9) break; } } };
  fit(false); if (!(a >= 0 && a <= 1.5)) { a = a > 1.5 ? 1.5 : 0; b = 0; fit(true); } return [a, b];
}
function auc(p, y) { const o = Array.from(p, (v, i) => i).sort((a, b) => p[a] - p[b]); let r = 0, n1 = 0; for (let i = 0; i < o.length;) { let j = i; while (j < o.length && p[o[j]] === p[o[i]]) j++; for (let k = i; k < j; k++) if (y[o[k]]) { r += (i + j + 1) / 2; n1++; } i = j; } const n0 = o.length - n1; return n1 && n0 ? (r - (n1 * (n1 + 1)) / 2) / (n1 * n0) : 0.5; }
const logloss = (p, y) => p.reduce((s, v, i) => s - Math.log(y[i] ? v : 1 - v), 0) / p.length, acc = (p, y) => p.reduce((s, v, i) => s + (v > 0.5 === !!y[i]), 0) / p.length;
function rng(s) { return () => { s = (s * 48271) % 2147483647; return s / 2147483647; }; }
function ci(p, y, day, fn, n = 300) { const by = new Map(); day.forEach((d, i) => { if (!by.has(d)) by.set(d, []); by.get(d).push(i); }); const ds = [...by.values()], R = rng(7), v = []; for (let k = 0; k < n; k++) { const ix = []; for (let j = 0; j < ds.length; j++) ix.push(...ds[Math.floor(R() * ds.length)]); v.push(fn(ix.map(i => p[i]), ix.map(i => y[i]))); } v.sort((a, b) => a - b); return [v[Math.floor(n * 0.025)], v[Math.floor(n * 0.975)]]; }
const round = v => (typeof v === 'number' ? (Number.isInteger(v) ? v : Number(v.toPrecision(6))) : Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v);

fs.mkdirSync(OUT, { recursive: true });
const oos = SERIES.map(([a]) => HORIZONS.map(() => new Uint8Array(D.S[a].N))), report = { created: new Date().toISOString(), features: ML.NAMES, version: ML.FEATURE_VERSION, folds: FOLDS, first: FIRST, holdout: HOLDOUT, seg: 48, trainedTo: D.S.QQQUSDT.T.at(-1), horizons: [] };
for (let h = 0; h < HORIZONS.length; h++) {
  const F = []; for (let f = 0; f <= LIVE; f++) { const c = JSON.parse(fs.readFileSync(`.ml-cache/${f}-${h}.json`)); const pick = c.test.map((r, k) => k).filter(k => main(c.test[k]) && D.y[h][c.test[k]] < 2); F.push({ ...c, pick, y: pick.map(k => D.y[h][c.test[k]]), day: pick.map(k => Math.floor(D.t[c.test[k]] / 864e5)) }); }
  const cands = { ...Object.fromEntries([...names, 'knn'].map(n => [n, [n]])), ...BLENDS }, z = (c, f, k) => { let s = 0; for (const n of cands[c]) s += F[f].z[n][k]; return s / cands[c].length; };
  const calib = {}, prob = {};
  for (const c of Object.keys(cands)) { calib[c] = []; prob[c] = []; const Z = [], Y = []; for (let f = 0; f <= LIVE; f++) { calib[c][f] = f < FIRST ? null : platt(Z, Y); if (f < LIVE) { const zs = F[f].pick.map(k => z(c, f, k)); if (f >= FIRST) prob[c][f] = zs.map(v => sigmoid(calib[c][f][0] * v + calib[c][f][1])); Z.push(...zs); Y.push(...F[f].y); } } }
  prob.base = []; { let up = 0, n = 0; for (let f = 0; f < LIVE; f++) { if (f >= FIRST) prob.base[f] = F[f].y.map(() => up / n); up += F[f].y.reduce((a, b) => a + b, 0); n += F[f].y.length; } }
  const span = (c, a, b) => { const p = [], y = [], d = []; for (let f = a; f < b; f++) { p.push(...prob[c][f]); y.push(...F[f].y); d.push(...F[f].day); } return [p, y, d]; };
  const table = Object.keys(prob).map(c => { const [p, y] = span(c, FIRST, HOLDOUT), [q, w] = span(c, HOLDOUT, LIVE); return { id: c, label: LABEL[c] || c, sel: { logloss: logloss(p, y), auc: auc(p, y), acc: acc(p, y) }, hold: { logloss: logloss(q, w), auc: auc(q, w), acc: acc(q, w) }, monthly: F.slice(FIRST, LIVE).map((x, k) => auc(prob[c][k + FIRST], x.y)) }; });
  // 구분력(AUC)은 보정 전 점수로 달마다 따로 재서 평균한다. 달을 섞으면 상승 비율 변화 때문에 값이 왜곡된다.
  const raw = c => F.slice(0, LIVE).map((x, f) => (c === 'base' ? null : x.pick.map(k => z(c, f, k)))), avg = a => a.reduce((s, v) => s + v, 0) / a.length;
  for (const t of table) { const r = raw(t.id), m = F.slice(FIRST, LIVE).map((x, k) => (r[k + FIRST] ? auc(r[k + FIRST], x.y) : 0.5)); t.monthly = m; t.sel.auc = avg(m.slice(0, HOLDOUT - FIRST)); t.hold.auc = avg(m.slice(HOLDOUT - FIRST)); }
  const monthCI = (c, a, b) => { const r = raw(c), R = rng(11), v = [], by = F.map(x => { const m = new Map(); x.day.forEach((d, i) => { if (!m.has(d)) m.set(d, []); m.get(d).push(i); }); return [...m.values()]; }); for (let k = 0; k < 300; k++) { const q = []; for (let f = a; f < b; f++) { const ix = by[f].flatMap(() => by[f][Math.floor(R() * by[f].length)]); q.push(auc(ix.map(i => r[f][i]), ix.map(i => F[f].y[i]))); } v.push(avg(q)); } v.sort((x, y) => x - y); return [v[7], v[292]]; };
  const best = table.filter(t => t.id !== 'base' && t.id !== 'knn').sort((a, b) => a.sel.logloss - b.sel.logloss)[0].id, parts = cands[best]; // 선택은 2~9월 성적만으로
  const [p, y, d] = span(best, FIRST, LIVE), [hp, hy, hd] = span(best, HOLDOUT, LIVE), buckets = [];
  { const o = p.map((v, i) => i).sort((a, b) => p[a] - p[b]); for (let q = 0; q < 10; q++) { const ix = o.slice(Math.floor((q * o.length) / 10), Math.floor(((q + 1) * o.length) / 10)); buckets.push({ lo: p[ix[0]], hi: p[ix.at(-1)], p: ix.reduce((s, i) => s + p[i], 0) / ix.length, up: ix.reduce((s, i) => s + y[i], 0) / ix.length, n: ix.length }); } }
  for (let f = FIRST; f <= LIVE; f++) {
    const [a, b] = calib[best][f]; fs.writeFileSync(`${OUT}/${f}-${HORIZONS[h]}.json.gz`, zlib.gzipSync(JSON.stringify({ version: ML.FEATURE_VERSION, horizon: HORIZONS[h], names: parts, a, b, models: parts.map(n => { const m = F[f].models[n]; return m.trees ? { ...m, trees: m.trees.map(t => ({ ...t, v: round(t.v) })) } : round(m); }) }), { level: 9 }));
    if (f < LIVE) F[f].test.forEach((r, k) => { oos[D.s[r]][h][D.i[r]] = 1 + Math.round(254 * sigmoid(a * z(best, f, k) + b)); });
  }
  report.horizons.push({ horizon: HORIZONS[h], best, bestLabel: LABEL[best] || best, parts: parts.map(n => LABEL[n]), calib: calib[best][LIVE], upRate: { sel: span('base', FIRST, HOLDOUT)[1].reduce((a, b) => a + b, 0) / span('base', FIRST, HOLDOUT)[1].length, hold: hy.reduce((a, b) => a + b, 0) / hy.length }, n: { sel: y.length - hy.length, hold: hy.length }, flat: calib[best][LIVE][0] < 0.02, holdAucCI: monthCI(best, HOLDOUT, LIVE), holdAccCI: ci(hp, hy, hd, acc), allAucCI: monthCI(best, FIRST, LIVE), buckets, table });
}
// ---------- 백테스트: 기준값(0.5±m)은 2~9월에서 고르고 10~12월에 그대로 적용 ----------
const COST = 0.0014, dec = (s, h) => Float64Array.from(oos[s][h], v => (v ? (v - 1) / 254 : NaN)), P = SERIES.map(([a]) => D.S[a]);
report.backtest = HORIZONS.map((horizon, h) => { const run = (m, from, to, cost) => [2, 3].map(s => ML.backtest(P[s], dec(s, h), { from, to, horizon, upper: 0.5 + m, lower: 0.5 - m, cost })); const S0 = LIVE_FROM, S1 = FOLDS[HOLDOUT][0], S2 = FOLDS[LIVE - 1][1], brief = r => r.map(({ count, total, mdd, hit, avgGross, avgNet, t }) => ({ count, total, mdd, hit, avgGross, avgNet, t }));
  const grid = [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.08].map(m => { const r = run(m, S0, S1, COST), n = r[0].count + r[1].count; return { m, n, net: r[0].total + r[1].total, sel: brief(r) }; }), m = (grid.filter(g => g.n >= 60).sort((a, b) => b.net - a.net)[0] || grid[0]).m;
  return { horizon, margin: m, grid, hold: brief(run(m, S1, S2, COST)), holdFree: brief(run(m, S1, S2, 0)) }; });
report.buyHold = [2, 3].map(s => { const p = P[s], a = p.T.findIndex(t => t >= FOLDS[HOLDOUT][0]); return p.C[p.N - 1] / p.C[a] - 1; });
SERIES.forEach(([a], s) => { const from = P[s].T.findIndex(t => t >= FOLDS[FIRST][0]); fs.writeFileSync(`${OUT}/oos-${a}.json.gz`, zlib.gzipSync(JSON.stringify({ start: P[s].T[from], n: P[s].N - from, last: P[s].T[P[s].N - 1], p: oos[s].map(v => Buffer.from(v.subarray(from)).toString('base64')) }), { level: 9 })); });
fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(round(report)));
const pc = v => (100 * v).toFixed(1);
for (const x of report.horizons) { console.log(`\n== ${x.horizon * 5}분 뒤 · 선택: ${x.bestLabel} · 보정 a,b ${x.calib.map(v => v.toFixed(3))} · 상승비율 선택 ${pc(x.upRate.sel)} 시험 ${pc(x.upRate.hold)} · n ${x.n.sel}/${x.n.hold}\n 시험 AUC 95% ${x.holdAucCI.map(v => v.toFixed(3))} 정확도 95% ${x.holdAccCI.map(pc)} 전체 AUC 95% ${x.allAucCI.map(v => v.toFixed(3))}`); for (const t of x.table) console.log(' ', t.id.padEnd(9), 'sel', t.sel.logloss.toFixed(5), t.sel.auc.toFixed(3), pc(t.sel.acc), '| hold', t.hold.logloss.toFixed(5), t.hold.auc.toFixed(3), pc(t.hold.acc)); console.log('  구간별', x.buckets.map(b => pc(b.p) + '→' + pc(b.up)).join(' ')); }
for (const b of report.backtest) console.log(b.horizon, 'm', b.margin, 'grid', b.grid.map(g => g.m + ':' + g.n + ':' + pc(g.net)).join(' '), '\n  hold', JSON.stringify(b.hold.map(r => [r.count, pc(r.total), pc(r.hit), r.t?.toFixed(2)])), '비용0', JSON.stringify(b.holdFree.map(r => [r.count, pc(r.total)])));
console.log('보유', report.buyHold.map(pc)); console.log('파일', fs.readdirSync(OUT).reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0) / 1e6, 'MB');
