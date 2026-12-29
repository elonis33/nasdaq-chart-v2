// 학습 알고리즘(외부 패키지 없음). 입력: X(Float32Array n×NF), y(0/1), rows(학습에 쓸 행 번호)
const NF = globalThis.ML.NF, { sigmoid, logit } = globalThis.ML;
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const mean01 = (y, rows) => { let s = 0; for (const r of rows) s += y[r]; return s / rows.length; };
function scaler(X, rows) {
  const mean = new Float64Array(NF), sd = new Float64Array(NF);
  for (const r of rows) for (let f = 0; f < NF; f++) mean[f] += X[r * NF + f]; for (let f = 0; f < NF; f++) mean[f] /= rows.length;
  for (const r of rows) for (let f = 0; f < NF; f++) sd[f] += (X[r * NF + f] - mean[f]) ** 2; for (let f = 0; f < NF; f++) sd[f] = Math.sqrt(sd[f] / rows.length) || 1;
  return { mean: [...mean], sd: [...sd] };
}
// Z(n×d)에 대한 L2 로지스틱 회귀, 뉴턴법
function newton(Z, y, n, d, l2) {
  const w = new Float64Array(d + 1);
  for (let it = 0; it < 6; it++) {
    const g = new Float64Array(d + 1), A = Array.from({ length: d + 1 }, () => new Float64Array(d + 1));
    for (let i = 0; i < n; i++) {
      const o = i * d; let z = w[d]; for (let f = 0; f < d; f++) z += w[f] * Z[o + f]; const p = sigmoid(z), e = p - y[i], h = p * (1 - p);
      for (let f = 0; f < d; f++) { const v = Z[o + f], hv = h * v, R = A[f]; g[f] += e * v; for (let k = f; k < d; k++) R[k] += hv * Z[o + k]; R[d] += hv; } g[d] += e; A[d][d] += h;
    }
    for (let f = 0; f < d; f++) { g[f] += l2 * w[f]; A[f][f] += l2; for (let k = 0; k < f; k++) A[f][k] = A[k][f]; } for (let k = 0; k < d; k++) A[d][k] = A[k][d];
    for (let c = 0; c <= d; c++) { const R = A[c], pv = R[c] || 1e-9; for (let r = c + 1; r <= d; r++) { const q = A[r][c] / pv; if (!q) continue; for (let k = c; k <= d; k++) A[r][k] -= q * R[k]; g[r] -= q * g[c]; } }
    let step = 0; for (let c = d; c >= 0; c--) { let s = g[c]; for (let k = c + 1; k <= d; k++) s -= A[c][k] * g[k]; g[c] = s / (A[c][c] || 1e-9); w[c] -= g[c]; step = Math.max(step, Math.abs(g[c])); }
    if (step < 1e-6) break;
  }
  return w;
}
export function linear(X, y, rows, { l2 }) {
  const s = scaler(X, rows), Z = new Float32Array(rows.length * NF), Y = new Float64Array(rows.length);
  rows.forEach((r, i) => { Y[i] = y[r]; for (let f = 0; f < NF; f++) Z[i * NF + f] = (X[r * NF + f] - s.mean[f]) / s.sd[f]; });
  const w = newton(Z, Y, rows.length, NF, l2); return { kind: 'linear', ...s, w: [...w.subarray(0, NF)], b: w[NF] };
}
// RBF 커널 근사(무작위 푸리에 특징) + 로지스틱
export function rff(X, y, rows, { D, gamma, l2, seed }) {
  const s = scaler(X, rows), R = rng(seed), gauss = () => Math.sqrt(-2 * Math.log(R() + 1e-12)) * Math.cos(2 * Math.PI * R()), sub = rows.filter(() => R() < 0.6), n = sub.length;
  const omega = Array.from({ length: D * NF }, () => gauss() * Math.sqrt(2 * gamma)), phase = Array.from({ length: D }, () => R() * 2 * Math.PI), Z = new Float32Array(n * D), Y = new Float64Array(n);
  sub.forEach((r, i) => { Y[i] = y[r]; for (let d = 0; d < D; d++) { let a = phase[d]; for (let f = 0; f < NF; f++) a += omega[d * NF + f] * (X[r * NF + f] - s.mean[f]) / s.sd[f]; Z[i * D + d] = Math.cos(a); } });
  const w = newton(Z, Y, n, D, l2); return { kind: 'rff', ...s, omega, phase, w: [...w.subarray(0, D)], b: w[D] };
}
export function bayes(X, y, rows) {
  const m = [new Float64Array(NF), new Float64Array(NF)], v = [new Float64Array(NF), new Float64Array(NF)], c = [0, 0];
  for (const r of rows) { const k = y[r]; c[k]++; for (let f = 0; f < NF; f++) m[k][f] += X[r * NF + f]; } for (const k of [0, 1]) for (let f = 0; f < NF; f++) m[k][f] /= c[k];
  for (const r of rows) { const k = y[r]; for (let f = 0; f < NF; f++) v[k][f] += (X[r * NF + f] - m[k][f]) ** 2; } for (const k of [0, 1]) for (let f = 0; f < NF; f++) v[k][f] = v[k][f] / c[k] + 1e-3;
  return { kind: 'bayes', prior: Math.log(c[1] / c[0]), m0: [...m[0]], m1: [...m[1]], v0: [...v[0]], v1: [...v[1]], scale: 0.1 }; // 특징들이 서로 겹치므로 확신을 줄인다
}
// ---------- 히스토그램 트리 ----------
const BINS = 32;
export function binner(X, rows) {
  const cuts = [], step = Math.max(1, Math.floor(rows.length / 20000));
  for (let f = 0; f < NF; f++) { const v = []; for (let i = 0; i < rows.length; i += step) v.push(X[rows[i] * NF + f]); v.sort((a, b) => a - b); const c = []; for (let b = 1; b < BINS; b++) { const q = v[Math.floor((b * v.length) / BINS)]; if (!c.length || q > c.at(-1)) c.push(q); } cuts.push(c); }
  const B = new Uint8Array(rows.length * NF);
  rows.forEach((r, i) => { for (let f = 0; f < NF; f++) { const c = cuts[f], x = X[r * NF + f]; let lo = 0, hi = c.length; while (lo < hi) { const m = (lo + hi) >> 1; if (x <= c[m]) hi = m; else lo = m + 1; } B[i * NF + f] = lo; } });
  return { cuts, B };
}
// 기울기 G, 헤시안 H로 깊이 우선 트리 하나를 만든다. 잎 값 = -G/(H+λ)
function growTree({ cuts, B }, G, H, idx, { depth, minLeaf, lambda, featFrac, random, value }, R) {
  const t = { f: [], t: [], l: [], v: [] }, push = () => (t.f.push(-1), t.t.push(0), t.l.push(0), t.v.push(0), t.f.length - 1), queue = [[push(), idx, 0]], hg = new Float64Array(BINS), hh = new Float64Array(BINS), hc = new Int32Array(BINS);
  while (queue.length) {
    const [node, ids, dep] = queue.shift(); let sg = 0, sh = 0; for (const i of ids) { sg += G[i]; sh += H[i]; } t.v[node] = value(sg, sh); if (dep >= depth || ids.length < 2 * minLeaf) continue;
    let best = 1e-9, bf = -1, bb = 0; const base = (sg * sg) / (sh + lambda);
    for (let f = 0; f < NF; f++) {
      if (R() > featFrac) continue; const nb = cuts[f].length; if (!nb) continue; hg.fill(0); hh.fill(0); hc.fill(0);
      for (let k = 0; k < ids.length; k++) { const i = ids[k], b = B[i * NF + f]; hg[b] += G[i]; hh[b] += H[i]; hc[b]++; }
      let lg = 0, lh = 0, lc = 0; const only = random ? Math.floor(R() * nb) : -1;
      for (let b = 0; b < nb; b++) { lg += hg[b]; lh += hh[b]; lc += hc[b]; if (random && b !== only) continue; if (lc < minLeaf || ids.length - lc < minLeaf) continue; const gain = (lg * lg) / (lh + lambda) + ((sg - lg) ** 2) / (sh - lh + lambda) - base; if (gain > best) { best = gain; bf = f; bb = b; } }
    }
    if (bf < 0) continue; const left = [], right = []; for (const i of ids) (B[i * NF + bf] <= bb ? left : right).push(i);
    const a = push(); push(); t.f[node] = bf; t.t[node] = cuts[bf][bb]; t.l[node] = a; queue.push([a, left, dep + 1], [a + 1, right, dep + 1]);
  }
  return t;
}
export function boost(bins, y, rows, { trees, depth, lr, minLeaf, lambda, featFrac, rowFrac, seed }) {
  const n = rows.length, R = rng(seed), base = logit(mean01(y, rows)), F = new Float64Array(n).fill(base), G = new Float64Array(n), H = new Float64Array(n), out = [], { cuts, B } = bins;
  for (let k = 0; k < trees; k++) {
    const ids = []; for (let i = 0; i < n; i++) { const p = sigmoid(F[i]); G[i] = p - y[rows[i]]; H[i] = p * (1 - p); if (R() < rowFrac) ids.push(i); }
    const t = growTree(bins, G, H, ids, { depth, minLeaf, lambda, featFrac, value: (g, h) => (-lr * g) / (h + lambda) }, R); out.push(t);
    const bin = t.f.map((f, q) => (f < 0 ? 0 : cuts[f].indexOf(t.t[q]))); for (let i = 0; i < n; i++) { let q = 0; while (t.f[q] >= 0) q = B[i * NF + t.f[q]] <= bin[q] ? t.l[q] : t.l[q] + 1; F[i] += t.v[q]; }
  }
  return { kind: 'boost', base, trees: out };
}
export function forest(bins, y, rows, { trees, depth, minLeaf, featFrac, rowFrac, random, seed }) {
  const n = rows.length, R = rng(seed), G = Float64Array.from(rows, r => -y[r]), H = new Float64Array(n).fill(1), out = [];
  for (let k = 0; k < trees; k++) { const ids = []; for (let i = 0; i < n; i++) if (R() < rowFrac) ids.push(i); out.push(growTree(bins, G, H, ids, { depth, minLeaf, lambda: 1, featFrac, random, value: (g, h) => -g / h }, R)); }
  return { kind: 'forest', trees: out };
}
// 신경망(tanh 2층, Adam, 드롭아웃 대신 L2)
export function mlp(X, y, rows, { hidden, epochs, lr, l2, seeds, batch = 256 }) {
  const s = scaler(X, rows), n = rows.length, Z = new Float32Array(n * NF); rows.forEach((r, i) => { for (let f = 0; f < NF; f++) Z[i * NF + f] = (X[r * NF + f] - s.mean[f]) / s.sd[f]; });
  const nets = seeds.map(seed => {
    const R = rng(seed), gauss = () => Math.sqrt(-2 * Math.log(R() + 1e-12)) * Math.cos(2 * Math.PI * R()), sizes = [NF, ...hidden, 1], Ls = [];
    for (let q = 1; q < sizes.length; q++) { const a = sizes[q - 1], b = sizes[q], k = a * b + b, P = new Float64Array(k); for (let i = 0; i < a * b; i++) P[i] = gauss() / Math.sqrt(a) * (q === sizes.length - 1 ? 0.3 : 1); Ls.push({ a, b, P, g: new Float64Array(k), m: new Float64Array(k), v: new Float64Array(k), out: new Float64Array(b), d: new Float64Array(b) }); }
    const order = Int32Array.from({ length: n }, (_, i) => i); let step = 0; const total = epochs * Math.ceil(n / batch), input = new Float64Array(NF);
    for (let e = 0; e < epochs; e++) {
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
      for (let at = 0; at < n; at += batch) {
        const m = Math.min(batch, n - at); for (const L of Ls) L.g.fill(0);
        for (let q = 0; q < m; q++) {
          const i = order[at + q]; for (let f = 0; f < NF; f++) input[f] = Z[i * NF + f]; let h = input;
          Ls.forEach((L, k) => { for (let u = 0; u < L.b; u++) { let z = L.P[L.a * L.b + u]; const o = u * L.a; for (let f = 0; f < L.a; f++) z += L.P[o + f] * h[f]; L.out[u] = k < Ls.length - 1 ? Math.tanh(z) : z; } h = L.out; });
          Ls.at(-1).d[0] = sigmoid(h[0]) - y[rows[i]];
          for (let k = Ls.length - 1; k >= 0; k--) { const L = Ls[k], prev = k ? Ls[k - 1] : null, inp = prev ? prev.out : input; if (prev) prev.d.fill(0); for (let u = 0; u < L.b; u++) { const d = L.d[u], o = u * L.a; for (let f = 0; f < L.a; f++) { L.g[o + f] += d * inp[f]; if (prev) prev.d[f] += d * L.P[o + f]; } L.g[L.a * L.b + u] += d; } if (prev) for (let f = 0; f < prev.b; f++) prev.d[f] *= 1 - prev.out[f] ** 2; }
        }
        step++; const rate = lr * 0.5 * (1 + Math.cos((Math.PI * step) / total)), c1 = 1 - 0.9 ** step, c2 = 1 - 0.999 ** step;
        for (const L of Ls) for (let i = 0; i < L.P.length; i++) { const g = L.g[i] / m + (i < L.a * L.b ? l2 * L.P[i] : 0); L.m[i] += 0.1 * (g - L.m[i]); L.v[i] += 0.001 * (g * g - L.v[i]); L.P[i] -= (rate * L.m[i]) / c1 / (Math.sqrt(L.v[i] / c2) + 1e-8); }
      }
    }
    return Ls.map(L => ({ w: [...L.P.subarray(0, L.a * L.b)], b: [...L.P.subarray(L.a * L.b)] }));
  });
  return { kind: 'mlp', ...s, nets };
}
// 가장 비슷한 과거 K개의 상승 비율(비교용: 학습 자료 전체가 필요해 화면에는 싣지 않는다)
export function knn(X, y, rows, test, { K, ref, seed }) {
  const s = scaler(X, rows), R = rng(seed), keep = rows.filter(() => R() < ref / rows.length), n = keep.length, Z = new Float32Array(n * NF), base = mean01(y, rows), out = new Float64Array(test.length), q = new Float32Array(NF);
  keep.forEach((r, i) => { for (let f = 0; f < NF; f++) Z[i * NF + f] = (X[r * NF + f] - s.mean[f]) / s.sd[f]; });
  test.forEach((r, k) => {
    for (let f = 0; f < NF; f++) q[f] = (X[r * NF + f] - s.mean[f]) / s.sd[f]; const hd = new Float64Array(K).fill(1e9), hi = new Int32Array(K).fill(-1); let worst = 1e9, wi = 0;
    for (let i = 0; i < n; i++) { let d = 0; const o = i * NF; for (let f = 0; f < NF; f += 4) { for (let g = f; g < f + 4 && g < NF; g++) { const e = q[g] - Z[o + g]; d += e * e; } if (d >= worst) break; } if (d < worst) { hd[wi] = d; hi[wi] = i; worst = -1; for (let j = 0; j < K; j++) if (hd[j] > worst) { worst = hd[j]; wi = j; } } }
    let u = 0; for (const i of hi) u += y[keep[i]]; out[k] = logit((u + 20 * base) / (K + 20));
  });
  return out;
}
