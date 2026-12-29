// 사전 등록: docs/ML_ROADMAP.md. 변경 없이 2026-02~09에 순차 평가한다.
import { build, FOLDS, HOLDOUT, SERIES } from '../train.mjs';
const { ML } = globalThis, D = build(), M5 = 300000, LIVE_FROM = Date.UTC(2026, 3, 6);
const target = (p, i, h) => {
  if (i + h >= p.N || p.T[i + h] - p.T[i] > h * M5 + 4200000) return NaN;
  let high = -Infinity, low = Infinity;
  for (let k = i + 1; k <= i + h; k++) { high = Math.max(high, p.H[k]); low = Math.min(low, p.L[k]); }
  return Math.log(Math.max(high / low - 1, 1e-6));
};
const slot = t => Math.floor((((t + M5 - 5 * 3600000) % 864e5) + 864e5) % 864e5 / 18e5);
const d = 53;
function vec(p, i, X, o) {
  X[o] = 1; X[o + 1] = Math.log(p.vol[i]); X[o + 2] = Math.log(p.v24[i]);
  X[o + 3] = Math.log(p.day[0][i] / p.day[1][i] - 1 + 1e-6);
  X[o + 4] = ML.closedWeekend(p.T[i] + 6 * 3600000) ? 1 : 0; X[o + 5 + slot(p.T[i])] = 1;
}
function ols(X, y, n) {
  const A = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (let i = 0; i < y.length; i++) for (let a = 0; a < n; a++) {
    const v = X[i * n + a]; if (!v) continue;
    for (let b = 0; b < n; b++) A[a][b] += v * X[i * n + b]; A[a][n] += v * y[i];
  }
  for (let a = 0; a < n; a++) A[a][a] += 1;
  for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) if (r !== c) {
    const q = A[r][c] / A[c][c]; if (q) for (let k = c; k <= n; k++) A[r][k] -= q * A[c][k];
  }
  return A.map((row, i) => row[n] / row[i]);
}
const make = (rows, h) => {
  const items = rows.map(r => [D.S[SERIES[D.s[r]][0]], D.i[r]]).map(([p, i]) => [p, i, target(p, i, h)]).filter(x => Number.isFinite(x[2]));
  const X = new Float64Array(items.length * d); items.forEach(([p, i], n) => vec(p, i, X, n * d));
  return [X, Float64Array.from(items, x => x[2])];
};
function stats(groups) {
  let n = 0, hits = 0, sy = 0, sy2 = 0, se = 0, sb = 0;
  for (const g of groups) { n += g.n; hits += g.hits; sy += g.sy; sy2 += g.sy2; se += g.se; sb += g.sb; }
  const total = sy2 - sy * sy / n;
  return { n, coverage: hits / n, r2: 1 - se / total, baseR2: 1 - sb / total, delta: (sb - se) / total };
}
function interval(groups, key) {
  let seed = 123456789; const values = [];
  for (let b = 0; b < 2000; b++) {
    const sample = []; for (let i = 0; i < groups.length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; sample.push(groups[Math.floor(seed / 4294967296 * groups.length)]); }
    values.push(stats(sample)[key]);
  }
  values.sort((a, b) => a - b); return [values[50], values[1949]];
}
for (const h of [6, 12, 24, 48]) {
  const groups = [];
  for (let fold = 2; fold < HOLDOUT; fold++) {
    const tr = [], te = [], [start, end] = FOLDS[fold];
    for (let r = 0; r < D.n; r++) {
      const p = D.S[SERIES[D.s[r]][0]], i = D.i[r]; if (i + h >= p.N) continue;
      if (!D.test[r] && p.T[i + h] < start) tr.push(r);
      else if (D.test[r] && i % 6 === 0 && D.t[r] >= start && D.t[r] < end && p.T[i + h] < end && (D.t[r] < LIVE_FROM ? D.s[r] < 2 : D.s[r] >= 2)) te.push(r);
    }
    const [X, y] = make(tr, h), [Z, w] = make(te, h), c = ols(X, y, d);
    const residuals = Array.from(y, (v, n) => { let q = 0; for (let a = 0; a < d; a++) q += c[a] * X[n * d + a]; return v - q; }).sort((a, b) => a - b);
    const lo = residuals[Math.floor(residuals.length * 0.1)], hi = residuals[Math.floor(residuals.length * 0.9)];
    const bx = new Float64Array(y.length * 2); for (let i = 0; i < y.length; i++) { bx[2 * i] = 1; bx[2 * i + 1] = X[i * d + 1]; }
    const base = ols(bx, y, 2), g = { month: new Date(start).toISOString().slice(0, 7), n: 0, hits: 0, sy: 0, sy2: 0, se: 0, sb: 0, train: y.length };
    w.forEach((v, n) => { let q = 0; for (let a = 0; a < d; a++) q += c[a] * Z[n * d + a]; const b = base[0] + base[1] * Z[n * d + 1]; g.n++; g.hits += v > q + lo && v < q + hi ? 1 : 0; g.sy += v; g.sy2 += v * v; g.se += (v - q) ** 2; g.sb += (v - b) ** 2; });
    groups.push(g);
  }
  const result = stats(groups); console.log(JSON.stringify({ minutes: h * 5, ...result, coverageCI: interval(groups, 'coverage'), deltaCI: interval(groups, 'delta'), monthly: groups.map(g => ({ month: g.month, n: g.n, train: g.train, coverage: g.hits / g.n })) }));
}
