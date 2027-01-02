// 예상 움직임 폭(변동성) 모델: 2년치 단일 출처 NQ_5·ES_5(2025-01-02~2026-12-30)로
// 앞으로 h봉(30분·1시간·2시간·4시간) 동안의 (최고가-최저가)/종가 범위를 예측한다.
// 모든 특징은 i 시점까지의 봉만 쓰고, 검증은 분기마다 이전 자료로만 다시 학습하는 순차 평가다.
// 사용법: node scripts/volatility.mjs [--write]   (--write 이면 data/model/volatility.json.gz 저장)
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
import { read } from './train.mjs';
const { ML } = globalThis, ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const M5 = 300000, D = ML.VOL_DIM, OFF = ML.VOL_SLOT_OFF, HORIZONS = ML.HORIZONS;
const SERIES = [['NQ_5', 'NQ'], ['ES_5', 'ES']];
const QS = [0.1, 0.25, 0.5, 0.75, 0.9];
const FOLDS = Array.from({ length: 6 }, (_, k) => [Date.UTC(2025, 6 + k * 3, 1), Date.UTC(2025, 9 + k * 3, 1)]);
const HOLDOUT_FROM = 4; // 5·6번째 분기(2026-07~12)는 선택에 쓰지 않은 최종 시험

const quantile = (sorted, q) => { const x = (sorted.length - 1) * q, f = Math.floor(x), w = x - f; return sorted[f] * (1 - w) + sorted[Math.min(sorted.length - 1, f + 1)] * w; };

function targets(p, h) {
  const N = p.N, y = new Float64Array(N).fill(NaN), rp = new Float64Array(N).fill(NaN);
  for (let i = 0; i + h < N; i++) {
    if (p.T[i + h] - p.T[i] > h * M5 + 4200000) continue;
    let hi = -Infinity, lo = Infinity;
    for (let k = i + 1; k <= i + h; k++) { if (p.H[k] > hi) hi = p.H[k]; if (p.L[k] < lo) lo = p.L[k]; }
    const r = hi - lo; if (!(r > 0)) continue;
    rp[i] = r; y[i] = Math.log(r / p.C[i]);
  }
  return { y, rp };
}

function buildX(p, h) {
  const N = p.N, X = new Float64Array(N * D), slot = new Int8Array(N).fill(-1), tmp = new Float64Array(D);
  let from = -1, to = -1;
  for (let i = 0; i < N; i++) if (ML.volFeatures(p, i, h, tmp, 0)) { X.set(tmp, i * D); slot[i] = ML.volSlot(p.T[i]); if (from < 0) from = i; to = i; }
  return { X, slot, from, to };
}

// 특징이 11개 + 시각 더미 1개(한 행에 12개만 0이 아님)라 희소하게 정규방정식을 쌓는다.
function fit(X, slot, rows, y) {
  const A = Array.from({ length: D }, () => new Float64Array(D + 1));
  const idx = new Int32Array(12); for (let a = 0; a < 11; a++) idx[a] = a;
  for (const r of rows) {
    const base = r * D; idx[11] = OFF + slot[r];
    for (let a = 0; a < 12; a++) {
      const ia = idx[a], va = X[base + ia]; if (va === 0) continue;
      for (let b = a; b < 12; b++) { const ib = idx[b], vb = X[base + ib]; if (vb !== 0) A[ia][ib] += va * vb; }
      A[ia][D] += va * y[r];
    }
  }
  for (let a = 0; a < D; a++) { for (let b = a + 1; b < D; b++) A[b][a] = A[a][b]; A[a][a] += 1; }
  for (let c = 0; c < D; c++) {
    let piv = c; for (let r = c + 1; r < D; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (piv !== c) { const t = A[c]; A[c] = A[piv]; A[piv] = t; }
    for (let r = c + 1; r < D; r++) { const q = A[r][c] / A[c][c]; if (q) for (let k = c; k <= D; k++) A[r][k] -= q * A[c][k]; }
  }
  const c = new Float64Array(D);
  for (let a = D - 1; a >= 0; a--) { let s = A[a][D]; for (let b = a + 1; b < D; b++) s -= A[a][b] * c[b]; c[a] = s / A[a][a]; }
  return c;
}
const pred = (X, slot, c, r) => { const base = r * D; let s = c[OFF + slot[r]]; for (let a = 0; a < 11; a++) s += c[a] * X[base + a]; return s; };

function emptyAcc() { return { n: 0, sy: 0, sy2: 0, sp: 0, syp: 0, sp2: 0, seM: 0, seTod: 0, seMean: 0, seVol: 0, absM: 0, sqM: 0, absT: 0, sqT: 0, aPtsM: 0, sPtsM: 0, aPtsT: 0, sPtsT: 0, h50: 0, h80: 0, medOk: 0 }; }
function addAcc(g, y, pM, pTod, pMean, pVol, actualPct, predPct, todPct, hit50, hit80, C, rp) {
  g.n++; g.sy += y; g.sy2 += y * y; g.sp += pM; g.syp += y * pM; g.sp2 += pM * pM;
  g.seM += (y - pM) ** 2; g.seTod += (y - pTod) ** 2; g.seMean += (y - pMean) ** 2; g.seVol += (y - pVol) ** 2;
  g.absM += Math.abs(predPct - actualPct); g.sqM += (predPct - actualPct) ** 2;
  g.absT += Math.abs(todPct - actualPct); g.sqT += (todPct - actualPct) ** 2;
  const pp = predPct * C, tp = todPct * C;
  g.aPtsM += Math.abs(pp - rp); g.sPtsM += (pp - rp) ** 2; g.aPtsT += Math.abs(tp - rp); g.sPtsT += (tp - rp) ** 2;
  g.h50 += hit50 ? 1 : 0; g.h80 += hit80 ? 1 : 0; g.medOk += actualPct <= predPct ? 1 : 0;
}
function summarize(g) {
  if (!g.n) return null;
  const sst = g.sy2 - g.sy * g.sy / g.n, r2 = k => 1 - g[k] / sst;
  const den = Math.sqrt((g.n * g.sy2 - g.sy * g.sy) * (g.n * g.sp2 - g.sp * g.sp));
  return {
    n: g.n, r2: r2('seM'), r2Tod: r2('seTod'), r2Mean: r2('seMean'), r2Vol: r2('seVol'), deltaTod: (g.seTod - g.seM) / sst,
    r: den > 0 ? (g.n * g.syp - g.sy * g.sp) / den : 0,
    mae: g.absM / g.n, rmse: Math.sqrt(g.sqM / g.n), maeTod: g.absT / g.n, rmseTod: Math.sqrt(g.sqT / g.n),
    maePts: g.aPtsM / g.n, rmsePts: Math.sqrt(g.sPtsM / g.n), maePtsTod: g.aPtsT / g.n, rmsePtsTod: Math.sqrt(g.sPtsT / g.n),
    cov50: g.h50 / g.n, cov80: g.h80 / g.n, medHit: g.medOk / g.n,
  };
}
// Pearson r (로그 값 기준)
function pearson(g) { const den = Math.sqrt((g.n * g.sy2 - g.sy * g.sy) * (g.n * g.sp2 - g.sp * g.sp)); return den > 0 ? (g.n * g.syp - g.sy * g.sp) / den : 0; }
function bootstrapCI(months, key) {
  let seed = 123456789; const vals = [];
  for (let b = 0; b < 2000; b++) {
    const pick = []; for (let i = 0; i < months.length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; pick.push(months[Math.floor(seed / 4294967296 * months.length)]); }
    const agg = pick.reduce((s, m) => { const g = m.g; for (const k in g) s[k] += g[k]; return s; }, emptyAcc()); vals.push(summarize(agg)[key]);
  }
  vals.sort((a, b) => a - b); return [vals[50], vals[1949]];
}

const out = { models: {}, validation: {}, proxy: {} };
const foldStore = FOLDS.map(([start, end], index) => ({ index, start, end, models: { NQ: {}, ES: {} } }));
for (const [name, key] of SERIES) {
  const p = ML.prepare(read(name));
  out.models[key] = {}; out.validation[key] = {};
  for (const h of HORIZONS) {
    const { y, rp } = targets(p, h), { X, slot } = buildX(p, h);
    const foldsOut = []; const accAll = emptyAcc(), accSel = emptyAcc(), accHold = emptyAcc();
    for (let fold = 0; fold < FOLDS.length; fold++) {
      const [start, end] = FOLDS[fold];
      const tr = [], te = [];
      for (let i = ML.WARMUP; i < p.N; i++) {
        if (slot[i] < 0 || !Number.isFinite(y[i])) continue;
        if (p.T[i + h] + M5 <= start) tr.push(i);
        else if (i % 6 === 0 && p.T[i] >= start && p.T[i] < end && p.T[i + h] < end) te.push(i);
      }
      const c = fit(X, slot, tr, y);
      // 기준선 (모두 학습 자료로만 계산)
      const meanLog = tr.reduce((s, r) => s + y[r], 0) / tr.length;
      const st = new Float64Array(48), ct = new Int32Array(48), sa = new Float64Array(48);
      let sumActual = 0;
      for (const r of tr) { const s = slot[r], a = Math.exp(y[r]); st[s] += y[r]; ct[s]++; sa[s] += a; sumActual += a; }
      const todLog = Float64Array.from(st, (v, s) => (ct[s] ? v / ct[s] : meanLog)), todPct = Float64Array.from(sa, (v, s) => (ct[s] ? v / ct[s] : sumActual / tr.length));
      const meanPct = sumActual / tr.length;
      // 최근 변동성만 쓴 기준선: y ~ 1 + log(vol)
      let s1 = tr.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const r of tr) { const x = X[r * D + 1]; sx += x; sy += y[r]; sxx += x * x; sxy += x * y[r]; }
      const b1 = (s1 * sxy - sx * sy) / (s1 * sxx - sx * sx), b0 = (sy - b1 * sx) / s1;
      // 범위 분위: 직전 3개월을 한 번 더 앞선 자료로 예측했을 때의 실제 오차 분위 (미래 정보 없음)
      const sd = new Date(start), tailStart = Date.UTC(sd.getUTCFullYear(), sd.getUTCMonth() - 3, 1);
      const ctr = tr.filter(r => p.T[r + h] + M5 <= tailStart), tail = [];
      for (let i = ML.WARMUP; i < p.N; i += 3) if (slot[i] >= 0 && Number.isFinite(y[i]) && p.T[i] >= tailStart && p.T[i + h] + M5 <= start) tail.push(i);
      const calC = ctr.length > D * 20 ? fit(X, slot, ctr, y) : c, res = tail.map(r => y[r] - pred(X, slot, calC, r)).sort((a, b) => a - b);
      const q = QS.map(v => quantile(res, v));
      if (!tail.length) { const trRes = tr.map(r => y[r] - pred(X, slot, c, r)).sort((a, b) => a - b); for (let k = 0; k < QS.length; k++) q[k] = quantile(trRes, QS[k]); }
      const g = emptyAcc();
      for (const r of te) {
        const pM = pred(X, slot, c, r), pTod = todLog[slot[r]], pMean = meanLog, pVol = b0 + b1 * X[r * D + 1];
        const actualPct = Math.exp(y[r]), predPct = Math.exp(pM + q[2]);
        const hit50 = actualPct >= Math.exp(pM + q[1]) && actualPct <= Math.exp(pM + q[3]);
        const hit80 = actualPct >= Math.exp(pM + q[0]) && actualPct <= Math.exp(pM + q[4]);
        addAcc(g, y[r], pM, pTod, pMean, pVol, actualPct, predPct, todPct[slot[r]], hit50, hit80, p.C[r], rp[r]);
        addAcc(accAll, y[r], pM, pTod, pMean, pVol, actualPct, predPct, todPct[slot[r]], hit50, hit80, p.C[r], rp[r]);
        addAcc(fold >= HOLDOUT_FROM ? accHold : accSel, y[r], pM, pTod, pMean, pVol, actualPct, predPct, todPct[slot[r]], hit50, hit80, p.C[r], rp[r]);
      }
      foldsOut.push({ fold, month: new Date(start).toISOString().slice(0, 7), g: { ...g }, nTrain: tr.length, nTail: tail.length, q, coef: c });
      foldStore[fold].models[key][h] = { coef: Array.from(c, v => +v.toFixed(8)), q: q.map(v => +v.toFixed(6)), todLog: Array.from(todLog, v => +v.toFixed(6)), todAvgPct: Array.from(todPct, v => +v.toFixed(8)), avgPct: +(sumActual / tr.length).toFixed(8), n: tr.length };
    }
    const full = summarize(accAll), sel = summarize(accSel), hold = summarize(accHold);
    const months = foldsOut.map(f => ({ month: f.month, g: f.g }));
    const ci = { cov50: bootstrapCI(months, 'cov50'), cov80: bootstrapCI(months, 'cov80'), deltaTod: bootstrapCI(months, 'deltaTod'), r2: bootstrapCI(months, 'r2') };
    out.validation[key][h] = { full, sel, hold, ci, monthly: foldsOut.map(f => ({ month: f.month, n: f.g.n, cov50: f.g.h50 / f.g.n, cov80: f.g.h80 / f.g.n, r2: summarize(f.g).r2 })) };
    const pct = v => (100 * v).toFixed(1) + '%';
    console.log(`${key} ${h * 5}분 | 최종시험 n=${hold.n} R² ${hold.r2.toFixed(3)} (시각기준 ${hold.r2Tod.toFixed(3)}, 전체평균 ${hold.r2Mean.toFixed(3)}, 변동성만 ${hold.r2Vol.toFixed(3)}) r=${hold.r.toFixed(3)} | MAE ${(hold.mae * 100).toFixed(3)}%p (기준 ${(hold.maeTod * 100).toFixed(3)}%p) RMSE ${(hold.rmse * 100).toFixed(3)}%p | P25~75 ${pct(hold.cov50)} P10~90 ${pct(hold.cov80)} | 전체 ${pct(full.cov50)}/${pct(full.cov80)}`);

    // 최종 모델: 전체 2년 자료로 학습, 최근 3개월(2026-10~12) 직전 학습 모델의 오차로 분위 보정
    const allRows = []; for (let i = ML.WARMUP; i < p.N; i++) if (slot[i] >= 0 && Number.isFinite(y[i])) allRows.push(i);
    const coef = fit(X, slot, allRows, y);
    const tailStart = Date.UTC(2026, 9, 1), ctr = allRows.filter(r => p.T[r + h] + M5 <= tailStart), tail = allRows.filter(r => p.T[r] >= tailStart);
    const calCoef = ctr.length > D * 20 ? fit(X, slot, ctr, y) : coef;
    const res = tail.map(r => y[r] - pred(X, slot, calCoef, r)).sort((a, b) => a - b);
    const q = QS.map(v => quantile(res, v));
    const st = new Float64Array(48), ct = new Int32Array(48), sa = new Float64Array(48);
    for (const r of allRows) { const s = slot[r]; st[s] += y[r]; ct[s]++; sa[s] += Math.exp(y[r]); }
    const meanLog = allRows.reduce((s, r) => s + y[r], 0) / allRows.length, meanPct = allRows.reduce((s, r) => s + Math.exp(y[r]), 0) / allRows.length;
    const todLog = Array.from(st, (v, s) => (ct[s] ? +(v / ct[s]).toFixed(6) : +meanLog.toFixed(6)));
    const todAvgPct = Array.from(sa, (v, s) => (ct[s] ? +(v / ct[s]).toFixed(8) : +meanPct.toFixed(8)));
    out.models[key][h] = { coef: Array.from(coef, v => +v.toFixed(8)), q: q.map(v => +v.toFixed(6)), todLog, todAvgPct, avgPct: +meanPct.toFixed(8), n: allRows.length, tailN: tail.length };
  }
  out.validation[key].ciPlaceholder = undefined;
}

// 실시간 화면(QQQUSDT·SPYUSDT 바이낸스 봉)에 NQ·ES 모델을 % 기준으로 적용할 때의 교차 확인.
// 학습에는 쓰지 않고, 2026-04~12 저장 자료에서 밴드 폭과 같은 시각 평균을 맞추는 데만 쓴다.
for (const [pname, key] of [['QQQUSDT', 'NQ'], ['SPYUSDT', 'ES']]) {
  const p = ML.prepare(read(pname)); out.proxy[pname] = {};
  for (const h of HORIZONS) {
    const { y, rp } = targets(p, h), { X, slot } = buildX(p, h);
    const rows = [];
    for (let i = ML.WARMUP; i + h < p.N; i += 6) {
      if (slot[i] < 0 || !Number.isFinite(y[i]) || !(p.T[i + h] - p.T[i] <= h * M5 + 4200000)) continue;
      const f = FOLDS.findIndex(x => p.T[i] >= x[0] && p.T[i] < x[1]);
      const coef = f >= 0 ? foldStore[f].models[key][h].coef : out.models[key][h].coef;
      let z = 0; for (let a = 0; a < D; a++) z += coef[a] * X[i * D + a];
      rows.push({ i, z, s: slot[i] });
    }
    const res = rows.map(r => y[r.i] - r.z).sort((a, b) => a - b), q = QS.map(v => +quantile(res, v).toFixed(6));
    const st = new Float64Array(48), ct = new Int32Array(48); let sumPct = 0, cntAll = 0;
    for (let i = ML.WARMUP; i < p.N; i++) if (slot[i] >= 0 && Number.isFinite(y[i])) { const a = Math.exp(y[i]); st[slot[i]] += a; ct[slot[i]]++; sumPct += a; cntAll++; }
    const avgPct = sumPct / cntAll, todAvgPct = Array.from(st, (v, s) => (ct[s] ? +(v / ct[s]).toFixed(8) : +avgPct.toFixed(8)));
    let n = 0, sy = 0, sy2 = 0, sp = 0, syp = 0, sp2 = 0, se = 0, h50 = 0, h80 = 0, abs = 0, absPts = 0;
    for (const r of rows) {
      const yy = y[r.i], act = rp[r.i] / p.C[r.i], med = Math.exp(r.z + q[2]); n++; sy += yy; sy2 += yy * yy; sp += r.z; syp += yy * r.z; sp2 += r.z * r.z; se += (yy - r.z) ** 2; abs += Math.abs(med - act); absPts += Math.abs(med * p.C[r.i] - rp[r.i]);
      if (act >= Math.exp(r.z + q[1]) && act <= Math.exp(r.z + q[3])) h50++; if (act >= Math.exp(r.z + q[0]) && act <= Math.exp(r.z + q[4])) h80++;
    }
    const sst = sy2 - sy * sy / n, den = Math.sqrt((n * sy2 - sy * sy) * (n * sp2 - sp * sp));
    out.proxy[pname][h] = { q, todAvgPct, avgPct: +avgPct.toFixed(8), cross: { n, r2: +(1 - se / sst).toFixed(4), r: +((n * syp - sy * sp) / den).toFixed(4), cov50: +(h50 / n).toFixed(4), cov80: +(h80 / n).toFixed(4), mae: +(abs / n).toFixed(6), maePts: +(absPts / n).toFixed(3) } };
    console.log(`교차 ${pname} ${h * 5}분 | n=${n} R² ${(1 - se / sst).toFixed(3)} r ${((n * syp - sy * sp) / den).toFixed(3)} | MAE ${(100 * abs / n).toFixed(3)}%p / ${(absPts / n).toFixed(1)}pt | P25~75 ${(100 * h50 / n).toFixed(1)}% P10~90 ${(100 * h80 / n).toFixed(1)}%`);
  }
}

// 콘솔 요약표
console.log('\n=== 최종 시험(2026-07~12) 요약 ===');
for (const [, key] of SERIES) for (const h of HORIZONS) {
  const m = out.validation[key][h];
  console.log(`${key} ${h * 5}분  R² model ${m.hold.r2.toFixed(3)} / 시각 ${m.hold.r2Tod.toFixed(3)} / 평균 ${m.hold.r2Mean.toFixed(3)} / 변동성 ${m.hold.r2Vol.toFixed(3)} | ΔR²(시각) ${m.hold.deltaTod.toFixed(3)} | n ${m.hold.n} | cov50 ${(100 * m.hold.cov50).toFixed(1)}% cov80 ${(100 * m.hold.cov80).toFixed(1)}% | 월별 cov80 ${m.monthly.filter(x => x.month >= '2026-07').map(x => (100 * x.cov80).toFixed(1)).join(',')}`);
}
console.log('\n=== 전체 순차 평가(2025-07~2026-12) ===');
for (const [, key] of SERIES) for (const h of HORIZONS) {
  const m = out.validation[key][h];
  console.log(`${key} ${h * 5}분  R² ${m.full.r2.toFixed(3)} (시각 ${m.full.r2Tod.toFixed(3)}, 변동성 ${m.full.r2Vol.toFixed(3)}) r ${m.full.r.toFixed(3)} | cov50 ${(100 * m.full.cov50).toFixed(1)}% cov80 ${(100 * m.full.cov80).toFixed(1)}% (95% ${(100 * m.ci.cov80[0]).toFixed(1)}~${(100 * m.ci.cov80[1]).toFixed(1)}) | MAE ${(100 * m.full.mae).toFixed(3)}%p / ${m.full.maePts.toFixed(1)}pt vs 시각 ${(100 * m.full.maeTod).toFixed(3)}%p / ${m.full.maePtsTod.toFixed(1)}pt | n ${m.full.n}`);
}

if (process.argv.includes('--write')) {
  const p0 = ML.prepare(read('NQ_5'));
  const model = {
    version: 1, created: new Date().toISOString(), featureDim: D, slotOffset: OFF, horizons: HORIZONS,
    trained: { symbols: ['NQ', 'ES'], from: new Date(p0.T[0]).toISOString(), to: new Date(p0.T[p0.N - 1]).toISOString(), source: 'NQ_5/ES_5 2년 단일 출처 (2025-01-02~2026-12-30)' },
    validationPeriod: { selection: '2025-07 ~ 2026-06', holdout: '2026-07 ~ 2026-12', folds: FOLDS.map(f => new Date(f[0]).toISOString().slice(0, 10)) },
    final: out.models, folds: foldStore, proxy: out.proxy, validation: out.validation,
  };
  delete model.validation.NQ.ciPlaceholder; delete model.validation.ES.ciPlaceholder;
  const gz = zlib.gzipSync(JSON.stringify(model), { level: 9 });
  fs.writeFileSync(path.join(ROOT, 'data/model/volatility.json.gz'), gz);
  console.log(`\n저장 data/model/volatility.json.gz (${(gz.length / 1024).toFixed(1)}KB)`);
}
