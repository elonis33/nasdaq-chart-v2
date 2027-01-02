'use strict';
// 예측 기능의 공통 계산: 특징 만들기와 모델 추론.
// 학습(scripts/train.mjs)과 화면(js/predict.js)이 이 파일을 함께 쓰므로 두 곳의 계산이 어긋나지 않는다.
// 특징을 바꾸면 반드시 다시 학습해야 한다(FEATURE_VERSION을 올릴 것).
(function (root) {
  const FEATURE_VERSION = 1, WARMUP = 600, PATH = 16;
  const HORIZONS = [6, 12, 24, 48]; // 5분봉 개수: 30분, 1시간, 2시간, 4시간
  const MIN_SEG = 12, MAX_SEG = 288; // 구간 길이 1시간 ~ 24시간

  const closedWeekend = t => { const d = new Date(t + 32400000), day = d.getUTCDay(), h = d.getUTCHours(); return (day === 6 && h >= 7) || day === 0 || (day === 1 && h < 7); };
  const cleanBars = rows => rows.filter(b => b.closed !== false && !closedWeekend(b.time));

  // 미국 서머타임: 3월 둘째 일요일 07:00 UTC ~ 11월 첫째 일요일 06:00 UTC
  const dst = new Map();
  function usDst(t) {
    const y = new Date(t).getUTCFullYear();
    if (!dst.has(y)) { const sun = (m, n) => { const d = new Date(Date.UTC(y, m, 1)).getUTCDay(); return Date.UTC(y, m, 1 + ((7 - d) % 7) + (n - 1) * 7); }; dst.set(y, [sun(2, 2) + 7 * 3600000, sun(10, 1) + 6 * 3600000]); }
    const [a, b] = dst.get(y); return t >= a && t < b;
  }

  function ema(a, n) { const o = new Float64Array(a.length), k = 2 / (n + 1); let p = a[0]; for (let i = 0; i < a.length; i++) o[i] = p = a[i] * k + p * (1 - k); return o; }
  function ranges(H, L, n) {
    const N = H.length, oh = new Float64Array(N), ol = new Float64Array(N), qh = new Int32Array(N), ql = new Int32Array(N); let a = 0, b = 0, c = 0, d = 0;
    for (let i = 0; i < N; i++) {
      while (b > a && H[qh[b - 1]] <= H[i]) b--; qh[b++] = i; while (d > c && L[ql[d - 1]] >= L[i]) d--; ql[d++] = i;
      while (qh[a] <= i - n) a++; while (ql[c] <= i - n) c++; oh[i] = H[qh[a]]; ol[i] = L[ql[c]];
    }
    return [oh, ol];
  }

  // 종목 하나의 5분봉에서 모든 시점의 기본 지표를 미리 계산한다. i 시점 값은 i 이후의 봉을 전혀 쓰지 않는다.
  function prepare(bars) {
    const N = bars.length, T = new Float64Array(N), O = new Float64Array(N), H = new Float64Array(N), L = new Float64Array(N), C = new Float64Array(N), lc = new Float64Array(N), vol = new Float64Array(N), v24 = new Float64Array(N), rsi = new Float64Array(N);
    bars.forEach((b, i) => { T[i] = b.time; O[i] = b.open; H[i] = b.high; L[i] = b.low; C[i] = b.close; lc[i] = Math.log(b.close); });
    let s = 0, f = 0, g = 0, l = 0;
    for (let i = 0; i < N; i++) {
      const r = i ? lc[i] - lc[i - 1] : 0;
      s = i < 2 ? r * r || 1e-8 : s + (r * r - s) * (2 / 289); f = i < 2 ? s : f + (r * r - f) * (2 / 25); g += (Math.max(r, 0) - g) / 14; l += (Math.max(-r, 0) - l) / 14;
      vol[i] = Math.max(Math.sqrt(s), 1e-5); v24[i] = Math.max(Math.sqrt(f), 1e-6); rsi[i] = g + l > 0 ? g / (g + l) - 0.5 : 0;
    }
    const emas = [20, 50, 100, 200, 300, 400].map(n => ema(C, n)), wr = [], smi = [];
    for (const n of [100, 200]) {
      const [hh, ll] = ranges(H, L, n);
      wr.push(ema(Float64Array.from(C, (c, i) => (hh[i] === ll[i] ? 0 : (-100 * (hh[i] - c)) / (hh[i] - ll[i]))), 2));
      const num = ema(ema(Float64Array.from(C, (c, i) => c - (hh[i] + ll[i]) / 2), 25), 2), den = ema(ema(Float64Array.from(C, (c, i) => hh[i] - ll[i]), 25), 2);
      smi.push(Float64Array.from(num, (x, i) => (den[i] ? (200 * x) / den[i] : 0)));
    }
    return { N, T, O, H, L, C, lc, vol, v24, rsi, emas, wr, smi, day: ranges(H, L, 288) };
  }
  // 다른 종목에서 같은 시각의 봉 위치(없으면 -1)
  function align(a, b) { const out = new Int32Array(a.N).fill(-1); let j = 0; for (let i = 0; i < a.N; i++) { while (j < b.N && b.T[j] < a.T[i]) j++; if (j < b.N && b.T[j] === a.T[i]) out[i] = j; } return out; }

  const RET = [1, 3, 6, 12, 24, 48, 96, 288], EMAS = [20, 50, 100, 200, 300, 400];
  const NAMES = [
    ...RET.map(n => `최근 ${n * 5}분 수익률`), ...EMAS.map(n => `EMA${n}과의 거리`), 'EMA100−200', 'Williams %R 100', 'Williams %R 200', 'SMI 100', 'SMI 200', 'RSI 14', '단기/장기 변동성', '하루 범위 내 위치',
    '시각 sin', '시각 cos', '미국 정규장', '개장 후 경과', '주초·주말', '상대 종목 1시간 차이', '상대 종목 4시간 차이',
    '구간 수익률', '구간 추세 강도(R²)', '구간 내 위치', '구간 최대 하락', '구간 최대 상승', '구간 상승 봉 비율', '구간 움직임 효율', '구간 변동성', '구간 길이', ...Array.from({ length: PATH }, (_, i) => `구간 모양 ${i + 1}`),
  ];
  const NF = NAMES.length, clip = (x, m) => (x > m ? m : x < -m ? -m : x);

  // 구간의 마지막 봉이 i이고 길이가 len일 때의 특징. 만들 수 없으면 false.
  function features(p, q, map, i, len, out, at = 0) {
    const j = map[i]; if (!(i >= WARMUP) || !(j >= WARMUP) || len < 2 || i - len + 1 < 0) return false;
    const { lc, C } = p, v = p.vol[i]; let k = at;
    for (const n of RET) out[k++] = clip((lc[i] - lc[i - n]) / (v * Math.sqrt(n)), 6);
    for (let e = 0; e < 6; e++) out[k++] = clip((C[i] / p.emas[e][i] - 1) / (v * Math.sqrt(EMAS[e])), 6);
    out[k++] = clip((p.emas[2][i] / p.emas[3][i] - 1) / (v * 10), 6);
    out[k++] = p.wr[0][i] / 50 + 1; out[k++] = p.wr[1][i] / 50 + 1; out[k++] = p.smi[0][i] / 50; out[k++] = p.smi[1][i] / 50; out[k++] = p.rsi[i] * 4; out[k++] = clip(Math.log(p.v24[i] / v), 3);
    const hi = p.day[0][i], lo = p.day[1][i]; out[k++] = hi > lo ? (2 * (C[i] - lo)) / (hi - lo) - 1 : 0;
    const t = p.T[i] + 300000, ny = t - (usDst(t) ? 4 : 5) * 3600000, min = (ny % 86400000) / 60000, d = new Date(ny).getUTCDay();
    out[k++] = Math.sin((min / 1440) * 2 * Math.PI); out[k++] = Math.cos((min / 1440) * 2 * Math.PI); out[k++] = d > 0 && d < 6 && min >= 570 && min < 960 ? 1 : 0; out[k++] = clip((min - 570) / 390, 1.5); out[k++] = (d - 3) / 2;
    for (const n of [12, 48]) out[k++] = clip((lc[i] - lc[i - n]) / (v * Math.sqrt(n)) - (q.lc[j] - q.lc[Math.max(0, j - n)]) / (q.vol[j] * Math.sqrt(n)), 6);
    const a = i - len + 1, sc = v * Math.sqrt(len); let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, peak = -1e9, low = 1e9, dd = 0, ru = 0, up = 0, path = 0, sq = 0, mn = 1e9, mx = -1e9;
    for (let n = 0; n < len; n++) {
      const y = lc[a + n] - lc[a]; sx += n; sy += y; sxx += n * n; sxy += n * y; syy += y * y; if (y > peak) peak = y; if (y < low) low = y; if (y - peak < dd) dd = y - peak; if (y - low > ru) ru = y - low; if (y < mn) mn = y; if (y > mx) mx = y;
      if (n) { const r = lc[a + n] - lc[a + n - 1]; if (r > 0) up++; path += Math.abs(r); sq += r * r; }
    }
    const cov = sxy - (sx * sy) / len, vx = sxx - (sx * sx) / len, vy = syy - (sy * sy) / len, end = lc[i] - lc[a];
    out[k++] = clip(end / sc, 6); out[k++] = vy > 0 ? (Math.sign(cov) * cov * cov) / (vx * vy) : 0; out[k++] = mx > mn ? (2 * (end - mn)) / (mx - mn) - 1 : 0; out[k++] = clip(dd / sc, 6); out[k++] = clip(ru / sc, 6); out[k++] = (2 * up) / (len - 1) - 1; out[k++] = path ? end / path : 0; out[k++] = clip(Math.log(Math.max(Math.sqrt(sq / (len - 1)), 1e-6) / v), 3); out[k++] = Math.log(len / 48);
    for (let n = 0; n < PATH; n++) { const x = (n / PATH) * (len - 1), f = Math.floor(x), w = x - f; out[k++] = clip((lc[a + f] * (1 - w) + lc[a + f + 1] * w - lc[i]) / sc, 6); }
    return true;
  }

  // ---------- 추론: 모두 상승 로짓을 돌려준다 ----------
  const sigmoid = z => 1 / (1 + Math.exp(-z)), logit = p => Math.log(p / (1 - p));
  function treeSum(m, x, at) { let s = 0; for (const t of m.trees) { let n = 0; while (t.f[n] >= 0) n = x[at + t.f[n]] <= t.t[n] ? t.l[n] : t.l[n] + 1; s += t.v[n]; } return s; }
  const kinds = {
    linear(m, x, at) { let z = m.b; for (let f = 0; f < NF; f++) z += m.w[f] * (x[at + f] - m.mean[f]) / m.sd[f]; return z; },
    boost: (m, x, at) => m.base + treeSum(m, x, at),
    forest: (m, x, at) => logit(Math.min(0.99, Math.max(0.01, treeSum(m, x, at) / m.trees.length))),
    mlp(m, x, at) {
      let sum = 0;
      for (const net of m.nets) { let h = new Float64Array(NF); for (let f = 0; f < NF; f++) h[f] = (x[at + f] - m.mean[f]) / m.sd[f]; net.forEach((layer, q) => { const o = new Float64Array(layer.b.length); for (let u = 0; u < o.length; u++) { let z = layer.b[u]; for (let f = 0; f < h.length; f++) z += layer.w[u * h.length + f] * h[f]; o[u] = q < net.length - 1 ? Math.tanh(z) : z; } h = o; }); sum += h[0]; }
      return sum / m.nets.length;
    },
    rff(m, x, at) { let z = m.b; const D = m.phase.length; for (let d = 0; d < D; d++) { let a = m.phase[d]; for (let f = 0; f < NF; f++) a += m.omega[d * NF + f] * (x[at + f] - m.mean[f]) / m.sd[f]; z += m.w[d] * Math.cos(a); } return z; },
    bayes(m, x, at) { let z = m.prior; for (let f = 0; f < NF; f++) { const a = x[at + f] - m.m1[f], b = x[at + f] - m.m0[f]; z += 0.5 * Math.log(m.v0[f] / m.v1[f]) - (a * a) / (2 * m.v1[f]) + (b * b) / (2 * m.v0[f]); } return z * m.scale; },
  };
  const score = (m, x, at = 0) => kinds[m.kind](m, x, at);
  // 묶음 모델: 구성 모델의 로짓 평균을 보정식(a·z+b)으로 확률로 바꾼다.
  function predict(bundle, x, at = 0) { const parts = bundle.models.map(m => score(m, x, at)); return { p: sigmoid(bundle.a * (parts.reduce((s, z) => s + z, 0) / parts.length) + bundle.b), parts: parts.map(sigmoid) }; }

  // ---------- 백테스트 ----------
  // 신호 봉이 닫힌 다음 봉의 시가에 들어가 horizon 뒤 종가에 나온다. 동시에 한 포지션만 갖는다.
  function backtest(p, probs, { from, to, horizon, upper, lower, cost, side = 'both' }) {
    const trades = []; let i = 0;
    while (i < p.N - horizon - 1) {
      const pr = probs[i], t = p.T[i]; if (t >= to) break;
      if (t < from || !(pr >= 0)) { i++; continue; }
      const dir = pr >= upper && side !== 'short' ? 1 : pr <= lower && side !== 'long' ? -1 : 0, x = i + horizon;
      if (!dir || p.T[x] - t > horizon * 300000 + 4200000 || p.T[x] >= to) { i++; continue; }
      const gross = dir * (p.C[x] / p.O[i + 1] - 1); trades.push({ entry: i + 1, exit: x, dir, p: pr, gross, net: gross - cost }); i = x;
    }
    let eq = 1, peak = 1, mdd = 0, wins = 0, g = 0, n = 0; const curve = [];
    for (const t of trades) { eq *= 1 + t.net; if (eq > peak) peak = eq; mdd = Math.min(mdd, eq / peak - 1); wins += t.gross > 0; g += t.gross; n += t.net; curve.push([p.T[t.exit], eq]); }
    const c = trades.length, mean = c ? n / c : 0, sd = c > 1 ? Math.sqrt(trades.reduce((s, t) => s + (t.net - mean) ** 2, 0) / (c - 1)) : 0;
    return { trades, curve, count: c, total: eq - 1, mdd, hit: c ? wins / c : null, avgGross: c ? g / c : null, avgNet: c ? mean : null, t: sd ? (mean / sd) * Math.sqrt(c) : null };
  }

  // ---------- 예상 움직임 폭(변동성) 특징 ----------
  // i 시점까지의 봉만 쓴다. h는 앞으로 볼 5분봉 개수(6/12/24/48). 화면과 학습이 같은 계산을 쓴다.
  const VOL_SLOT_OFF = 11, VOL_DIM = VOL_SLOT_OFF + 48;
  function volFeatures(p, i, h, out, at = 0) {
    if (!(i >= WARMUP) || i - h + 1 < 0) return false;
    const v = p.vol[i], c = p.C[i]; let k = at;
    out[k++] = 1;
    out[k++] = Math.log(v);
    out[k++] = Math.log(p.v24[i]);
    let tr = 0; for (let n = 0; n < 14; n++) { const j = i - n, pc = j > 0 ? p.C[j - 1] : p.C[j]; tr += Math.max(p.H[j] - p.L[j], Math.abs(p.H[j] - pc), Math.abs(p.L[j] - pc)); }
    out[k++] = Math.log(Math.max(tr / 14 / c, 1e-6));
    let hi = -Infinity, lo = Infinity; for (let n = 0; n < h; n++) { const j = i - n; if (p.H[j] > hi) hi = p.H[j]; if (p.L[j] < lo) lo = p.L[j]; }
    out[k++] = Math.log(Math.max((hi - lo) / c, 1e-6));
    const z20 = (c / p.emas[0][i] - 1) / (v * Math.sqrt(20)); out[k++] = clip(z20, 6); out[k++] = Math.min(6, Math.abs(z20));
    out[k++] = Math.min(6, Math.abs(c / p.emas[2][i] - 1) / (v * Math.sqrt(100)));
    out[k++] = Math.log(Math.max((p.day[0][i] - p.day[1][i]) / c, 1e-6));
    out[k++] = Math.min(6, Math.abs(p.lc[i] - p.lc[i - 5]) / (v * Math.sqrt(5)));
    out[k++] = Math.min(6, Math.abs(p.lc[i] - p.lc[i - 1]) / v);
    for (let s = 0; s < 48; s++) out[k++] = 0;
    const t = p.T[i] + 300000, ny = t - (usDst(t) ? 4 : 5) * 3600000, min = ((ny % 86400000) + 86400000) % 86400000 / 60000, slot = Math.min(47, Math.floor(min / 30));
    out[at + VOL_SLOT_OFF + slot] = 1;
    return true;
  }
  const volSlot = t => { const c = t + 300000, ny = c - (usDst(c) ? 4 : 5) * 3600000; return Math.min(47, Math.floor((((ny % 86400000) + 86400000) % 86400000 / 60000) / 30)); };

  root.ML = { FEATURE_VERSION, WARMUP, HORIZONS, MIN_SEG, MAX_SEG, NAMES, NF, PATH, VOL_DIM, VOL_SLOT_OFF, closedWeekend, cleanBars, prepare, align, features, volFeatures, volSlot, score, predict, sigmoid, logit, backtest };
})(typeof window === 'undefined' ? globalThis : window);
