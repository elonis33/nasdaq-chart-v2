'use strict';
// 전략 실험실의 공통 계산: 지표, 조건 판정, 매매 진행. 화면(js/lab.js)과 검사(scripts/check.mjs)가 함께 쓴다.
// 지표 계산식은 js/chart.js와 같다(기간 100/200, MFI 14, Williams 평활은 차트 기본값인 5·10분 2, 20분 9).
(function (root) {
  const WARMUP = 600;
  const weekend = t => { const d = new Date(t + 32400000), w = d.getUTCDay(), h = d.getUTCHours(); return (w === 6 && h >= 7) || w === 0 || (w === 1 && h < 7); };

  // 조건에 쓸 수 있는 값. mirror는 매도 조건을 자동으로 만들 때 뒤집는 방법이다.
  const METRICS = {
    close: { name: '종가', mirror: 'price' }, ema20: { name: 'EMA 20', mirror: 'price' }, ema50: { name: 'EMA 50', mirror: 'price' }, ema100: { name: 'EMA 100', mirror: 'price' }, ema200: { name: 'EMA 200', mirror: 'price' }, ema300: { name: 'EMA 300', mirror: 'price' }, ema400: { name: 'EMA 400', mirror: 'price' },
    gap: { name: 'EMA 100−200 (ATR 배수)', mirror: 'sign', panel: 'gap' }, gapAbs: { name: 'EMA 100−200 크기 (ATR 배수)', mirror: 'same', panel: 'gap' },
    wr1: { name: 'Williams %R 100', mirror: 'wr', panel: 'wr' }, wr2: { name: 'Williams %R 200', mirror: 'wr', panel: 'wr' },
    smi1: { name: 'SMI 100', mirror: 'sign', panel: 'smi' }, smi2: { name: 'SMI 200', mirror: 'sign', panel: 'smi' }, smiSum: { name: 'SMI 합산', mirror: 'sign', panel: 'sum' },
    mfi: { name: 'MFI 14', mirror: 'mfi', panel: 'mfi', volume: true }, cvd: { name: '최근 20봉 매수 우위 (%)', mirror: 'sign', panel: 'cvd', volume: true }, absorb: { name: '흡수 후보 (매도 흡수 1, 매수 흡수 −1)', mirror: 'sign', panel: 'cvd', volume: true },
  };
  const OPS = { '>': '보다 큼', '<': '보다 작음', up: '위로 돌파', down: '아래로 돌파' }, FLIP = { '>': '<', '<': '>', up: 'down', down: 'up' };

  function ema(a, n) { const o = new Float64Array(a.length).fill(NaN), k = 2 / (n + 1); let p = NaN; for (let i = 0; i < a.length; i++) { if (!Number.isFinite(a[i])) continue; p = Number.isFinite(p) ? a[i] * k + p * (1 - k) : a[i]; o[i] = p; } return o; }
  function seedEma(a, n) { const o = new Float64Array(a.length).fill(NaN); let s = 0; while (s < a.length && !Number.isFinite(a[s])) s++; if (s + n > a.length) return o; let p = 0; for (let i = s; i < s + n; i++) p += a[i]; p /= n; o[s + n - 1] = p; const k = 2 / (n + 1); for (let i = s + n; i < a.length; i++) o[i] = p = a[i] * k + p * (1 - k); return o; }
  function ranges(b, n) { const N = b.length, H = new Float64Array(N).fill(NaN), L = new Float64Array(N).fill(NaN), qh = [], ql = []; let a = 0, c = 0; for (let i = 0; i < N; i++) { while (qh.length > a && b[qh.at(-1)].high <= b[i].high) qh.pop(); qh.push(i); while (ql.length > c && b[ql.at(-1)].low >= b[i].low) ql.pop(); ql.push(i); while (qh[a] <= i - n) a++; while (ql[c] <= i - n) c++; if (i >= n - 1) { H[i] = b[qh[a]].high; L[i] = b[ql[c]].low; } } return [H, L]; }

  // rows: 한 종목·한 시간봉의 마감된 봉. i 시점 값은 i 이후 봉을 쓰지 않는다.
  function prepare(rows, tf) {
    const b = rows.filter(x => x.closed !== false && !weekend(x.time)), N = b.length, close = Float64Array.from(b, x => x.close), v = { close }, volume = b.some(x => Number.isFinite(x.volume));
    for (const n of [20, 50, 100, 200, 300, 400]) v['ema' + n] = ema(close, n);
    const tr = Float64Array.from(b, (x, i) => (i ? Math.max(x.high, b[i - 1].close) - Math.min(x.low, b[i - 1].close) : x.high - x.low)), atr = ema(tr, 50);
    v.gap = Float64Array.from(close, (_, i) => (v.ema100[i] - v.ema200[i]) / (atr[i] || 1)); v.gapAbs = v.gap.map(Math.abs);
    [100, 200].forEach((n, k) => { const [H, L] = ranges(b, n); v['wr' + (k + 1)] = ema(close.map((c, i) => (H[i] === L[i] ? 0 : (-100 * (H[i] - c)) / (H[i] - L[i]))), tf === 20 ? 9 : 2); const num = seedEma(seedEma(close.map((c, i) => c - (H[i] + L[i]) / 2), 25), 2), den = seedEma(seedEma(close.map((_, i) => H[i] - L[i]), 25), 2); v['smi' + (k + 1)] = num.map((x, i) => (den[i] === 0 ? 0 : (200 * x) / den[i])); });
    v.smiSum = v.smi1.map((x, i) => x + v.smi2[i]);
    v.mfi = new Float64Array(N).fill(NaN); v.cvd = new Float64Array(N).fill(NaN); v.absorb = new Float64Array(N);
    if (volume) {
      const tp = b.map(x => (x.high + x.low + x.close) / 3); let p = 0, n = 0; const mf = i => (i > 0 ? Math.sign(tp[i] - tp[i - 1]) * tp[i] * b[i].volume : 0);
      for (let i = 1; i < N; i++) { const x = mf(i); if (x > 0) p += x; else n -= x; if (i > 14) { const y = mf(i - 14); if (y > 0) p -= y; else n += y; } if (i >= 14) v.mfi[i] = p + n <= 0 ? 50 : n <= 1e-9 ? 100 : 100 - 100 / (1 + p / n); }
      const cd = new Float64Array(N + 1), cv = new Float64Array(N + 1); for (let i = 0; i < N; i++) { cd[i + 1] = cd[i] + 2 * b[i].takerBuy - b[i].volume; cv[i + 1] = cv[i] + b[i].volume; }
      for (let i = 19; i < N; i++) { const q = cv[i + 1] - cv[i - 19]; v.cvd[i] = q > 0 ? (100 * (cd[i + 1] - cd[i - 19])) / q : 0; }
      for (let i = 25; i < N; i++) { const vol = cv[i + 1] - cv[i - 4], net = cd[i + 1] - cd[i - 4]; if (!(vol > 0) || Math.abs(net) < vol * 0.2) continue; let wl = Infinity, wh = -Infinity, pl = Infinity, ph = -Infinity, a = 0; for (let j = i - 4; j <= i; j++) { wl = Math.min(wl, b[j].low); wh = Math.max(wh, b[j].high); } for (let j = i - 24; j <= i - 5; j++) { a += tr[j]; pl = Math.min(pl, b[j].low); ph = Math.max(ph, b[j].high); } a /= 20; if (!(a > 0) || Math.abs(close[i] - close[i - 5]) > a * 0.5) continue; if (net < 0 && wl <= pl + a * 0.25) v.absorb[i] = 1; else if (net > 0 && wh >= ph - a * 0.25) v.absorb[i] = -1; }
    }
    return { bars: b, N, tf, v, atr, volume };
  }

  // ---------- 조건 ----------
  function flipValue(id, x) { const m = METRICS[id].mirror; return m === 'sign' ? -x : m === 'wr' ? -100 - x : m === 'mfi' ? 100 - x : x; }
  const mirror = list => list.map(([l, op, r]) => [l, METRICS[l].mirror === 'same' ? op : FLIP[op], typeof r === 'string' ? r : flipValue(l, r)]);
  function sides(st) { return { long: st.direction === 'short' ? null : { entry: st.entry, exit: st.exit || [] }, short: st.direction === 'long' ? null : { entry: mirror(st.entry), exit: mirror(st.exit || []) } }; }
  const needsVolume = st => [...st.entry, ...(st.exit || [])].some(c => METRICS[c[0]]?.volume || METRICS[c[2]]?.volume);
  function test(s, [l, op, r], i) {
    const a = s.v[l], b = typeof r === 'string' ? s.v[r] : null, x = a[i], y = b ? b[i] : r; if (!Number.isFinite(x) || !Number.isFinite(y)) return false; if (op === '>') return x > y; if (op === '<') return x < y;
    const x0 = a[i - 1], y0 = b ? b[i - 1] : r; if (!Number.isFinite(x0) || !Number.isFinite(y0)) return false; return op === 'up' ? x0 <= y0 && x > y : x0 >= y0 && x < y;
  }
  const words = ([l, op, r]) => `${METRICS[l].name}: ${typeof r === 'string' ? METRICS[r].name : r}${op === '>' || op === '<' ? OPS[op] : ' ' + OPS[op]}`;
  function validate(st) {
    if (!st || typeof st !== 'object' || !/^[\w-]{1,60}$/.test(st.id || '') || typeof st.name !== 'string' || !st.name.trim()) return '이름이나 id가 없습니다'; if (![5, 10, 20].includes(st.tf)) return '시간봉은 5, 10, 20 중 하나여야 합니다'; if (!Array.isArray(st.entry) || !st.entry.length) return '진입 조건이 하나 이상 필요합니다'; if (!['both', 'long', 'short'].includes(st.direction)) return '방향이 잘못됐습니다';
    for (const c of [...st.entry, ...(st.exit || [])]) if (!Array.isArray(c) || !Object.hasOwn(METRICS, c[0]) || !Object.hasOwn(OPS, c[1]) || !(typeof c[2] === 'string' ? Object.hasOwn(METRICS, c[2]) : Number.isFinite(c[2]))) return '알 수 없는 조건: ' + JSON.stringify(c);
    if (!(st.stopAtr > 0)) return '손절 폭은 0보다 커야 합니다'; if (!(st.targetAtr >= 0)) return '익절 폭은 0(없음) 이상이어야 합니다'; if (!(Number.isInteger(st.maxBars) && st.maxBars > 0)) return '최대 보유 봉 수가 필요합니다'; return '';
  }

  // ---------- 매매 진행 ----------
  // 봉이 마감되면 판단하고 다음 봉 시가에 체결한다. 한 봉에서 손절과 익절에 모두 닿으면 손절로 친다.
  class Run {
    constructor(s, st, { from, to, cost }) { Object.assign(this, { s, st, from, to, cost, i: from - 1, pos: null, pending: null, equity: 1, peak: 1, mdd: 0, trades: [], curve: [], side: sides(st), done: false }); }
    close(price, i, reason) { const p = this.pos, gross = p.dir * (price / p.price - 1), net = gross - 2 * this.cost; this.equity *= 1 + net; this.trades.push({ ...p, exit: i, exitPrice: price, gross, net, reason }); this.pos = null; }
    mark(i) { const p = this.pos; return p ? this.equity * (1 + p.dir * (this.s.bars[i].close / p.price - 1) - this.cost) : this.equity; }
    step() {
      if (this.done) return false; const i = ++this.i, { s, st } = this, b = s.bars[i], last = i >= this.to, q = this.pending; this.pending = null;
      if (q?.exit && this.pos) this.close(b.open, i, q.exit);
      if (q?.dir && !this.pos) this.pos = { dir: q.dir, entry: i, price: b.open, stop: b.open - q.dir * st.stopAtr * q.atr, target: st.targetAtr ? b.open + q.dir * st.targetAtr * q.atr : null, why: q.why };
      let p = this.pos;
      if (p) { const adverse = p.dir > 0 ? b.low : b.high, good = p.dir > 0 ? b.high : b.low; if (p.dir * (adverse - p.stop) <= 0) this.close(p.dir * (b.open - p.stop) < 0 ? b.open : p.stop, i, '손절'); else if (p.target !== null && p.dir * (good - p.target) >= 0) this.close(p.dir * (b.open - p.target) > 0 ? b.open : p.target, i, '익절'); }
      const beforeWeekend = weekend(b.time + s.tf * 60000); p = this.pos;
      if (p) {
        if (last) this.close(b.close, i, '구간 종료'); else if (beforeWeekend) this.close(b.close, i, '주말 전 청산');
        else { const hit = (p.dir > 0 ? this.side.long : this.side.short).exit.find(c => test(s, c, i)); if (hit) this.pending = { exit: words(hit) }; else if (i - p.entry + 1 >= st.maxBars) this.pending = { exit: '최대 보유 시간' }; }
      } else if (!last && !beforeWeekend) {
        const L = this.side.long?.entry.every(c => test(s, c, i)), S = this.side.short?.entry.every(c => test(s, c, i));
        if (!!L !== !!S) this.pending = { dir: L ? 1 : -1, atr: s.atr[i], why: (L ? this.side.long : this.side.short).entry.map(c => `${METRICS[c[0]].name} ${s.v[c[0]][i].toFixed(1)}`) };
      }
      const m = this.mark(i); this.peak = Math.max(this.peak, m); this.mdd = Math.min(this.mdd, m / this.peak - 1); this.curve.push(m); if (last) this.done = true; return !this.done;
    }
    finish() { while (this.step()); return this; }
  }
  function summary(run) {
    const t = run.trades, n = t.length, avg = k => (n ? t.reduce((s, x) => s + x[k], 0) / n : null), b = run.s.bars; let ci = null;
    if (n >= 10) { let seed = 7; const R = () => (seed = (seed * 48271) % 2147483647) / 2147483647, m = []; for (let k = 0; k < 1000; k++) { let s = 0; for (let j = 0; j < n; j++) s += t[Math.floor(R() * n)].net; m.push(s / n); } m.sort((x, y) => x - y); ci = [m[25], m[974]]; }
    return { n, win: n ? t.filter(x => x.net > 0).length / n : null, gross: avg('gross'), net: avg('net'), total: run.mark(Math.max(run.i, run.from)) - 1, mdd: run.mdd, ci, hold: run.i >= run.from ? b[run.i].close / b[run.from].open - 1 : 0 };
  }
  root.LAB = { WARMUP, METRICS, OPS, prepare, sides, mirror, needsVolume, test, words, validate, Run, summary };
})(typeof window === 'undefined' ? globalThis : window);
