// 실험: 방향 대신 "앞으로 얼마나 움직일까"(고가-저가 폭)를 예측할 수 있는가? 매달 이전 자료로만 학습한다.
// 사용법: node scripts/experiments/volatility.mjs
import { build, FOLDS, HOLDOUT, SERIES } from '../train.mjs'; const { ML } = globalThis, D = build(), M5 = 300000, LIVE_FROM = Date.UTC(2026, 3, 6);
const target = (p, i, h) => { if (i + h >= p.N || p.T[i + h] - p.T[i] > h * M5 + 4200000) return NaN; let a = -1e9, b = 1e9; for (let k = i + 1; k <= i + h; k++) { a = Math.max(a, p.H[k]); b = Math.min(b, p.L[k]); } return Math.log(Math.max(a / b - 1, 1e-6)); };
const slot = t => Math.floor((((t + M5 - 5 * 3600000) % 864e5) + 864e5) % 864e5 / 18e5); // 하루를 30분씩 48칸
function ols(X, y, d) { const A = Array.from({ length: d }, () => new Float64Array(d + 1)); for (let i = 0; i < y.length; i++) for (let a = 0; a < d; a++) { const v = X[i * d + a]; if (!v) continue; for (let b = 0; b < d; b++) A[a][b] += v * X[i * d + b]; A[a][d] += v * y[i]; } for (let a = 0; a < d; a++) A[a][a] += 1; for (let c = 0; c < d; c++) for (let r = 0; r < d; r++) if (r !== c) { const q = A[r][c] / A[c][c]; if (q) for (let k = c; k <= d; k++) A[r][k] -= q * A[c][k]; } return A.map((r, i) => r[d] / r[i]); }
const d = 53, vec = (p, i, X, o) => { X[o] = 1; X[o + 1] = Math.log(p.vol[i]); X[o + 2] = Math.log(p.v24[i]); X[o + 3] = Math.log(p.day[0][i] / p.day[1][i] - 1 + 1e-6); X[o + 4] = ML.closedWeekend(p.T[i] + 6 * 3600000) ? 1 : 0; X[o + 5 + slot(p.T[i])] = 1; };
for (const h of [6, 12, 24, 48]) {
  const res = { sel: [], hold: [] };
  for (let f = 2; f < FOLDS.length; f++) {
    const tr = [], te = []; for (let r = 0; r < D.n; r++) { const p = D.S[SERIES[D.s[r]][0]], i = D.i[r]; if (!D.test[r] && i + h < p.N && p.T[i + h] < FOLDS[f][0]) tr.push(r); else if (D.test[r] && i % 6 === 0 && D.t[r] >= FOLDS[f][0] && D.t[r] < FOLDS[f][1] && (D.t[r] < LIVE_FROM ? D.s[r] < 2 : D.s[r] >= 2)) te.push(r); }
    const make = rows => { const k = rows.map(r => [D.S[SERIES[D.s[r]][0]], D.i[r]]).map(([p, i]) => [p, i, target(p, i, h)]).filter(x => Number.isFinite(x[2])), X = new Float64Array(k.length * d); k.forEach(([p, i], n) => vec(p, i, X, n * d)); return [X, Float64Array.from(k, x => x[2])]; };
    const [X, y] = make(tr), [Z, w] = make(te), c = ols(X, y, d), mean = y.reduce((a, b) => a + b, 0) / y.length, e = Array.from(y, (v, n) => { let q = 0; for (let a = 0; a < d; a++) q += c[a] * X[n * d + a]; return v - q; }).sort((a, b) => a - b), lo = e[Math.floor(e.length * 0.1)], hi = e[Math.floor(e.length * 0.9)];
    const V = ols(Float64Array.from({ length: y.length * 2 }, (_, n) => (n % 2 ? X[(n >> 1) * d + 1] : 1)), y, 2); w.forEach((v, n) => { let q = 0; for (let a = 0; a < d; a++) q += c[a] * Z[n * d + a]; res[f < HOLDOUT ? 'sel' : 'hold'].push([v, q, mean, V[0] + V[1] * Z[n * d + 1], v > q + lo && v < q + hi]); });
  }
  const show = k => { const r = res[k], m = r.reduce((s, x) => s + x[0], 0) / r.length, sse = j => r.reduce((s, x) => s + (x[0] - x[j]) ** 2, 0), tot = r.reduce((s, x) => s + (x[0] - m) ** 2, 0); return `설명력 R² ${(1 - sse(1) / tot).toFixed(3)} (최근 변동성만 ${(1 - sse(3) / tot).toFixed(3)}, 평균만 ${(1 - sse(2) / tot).toFixed(3)}) · 80% 범위 실제 포함 ${((100 * r.filter(x => x[4]).length) / r.length).toFixed(1)}% · n ${r.length}`; };
  console.log(`${h * 5}분 | 2~9월 ${show('sel')}\n      | 10~12월 ${show('hold')}`);
}
