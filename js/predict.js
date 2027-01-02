'use strict';
(() => {
  const $ = id => document.getElementById(id), { HORIZONS, WARMUP, MIN_SEG, MAX_SEG } = ML, M5 = 300000, MODEL = new URL('../data/model/', document.currentScript.src).href;
  const source = new URLSearchParams(location.search).get('source') === 'excel' ? 'excel' : 'live', NAME = { QQQUSDT: '나스닥', SPYUSDT: 'S&P 500' };
  const pct = (v, d = 1) => (100 * v).toFixed(d) + '%', signed = (v, d = 2) => (v > 0 ? '+' : '') + pct(v, d), hours = h => (h < 12 ? h * 5 + '분' : h / 12 + '시간');
  const stamp = t => new Date(t + 32400000).toISOString().slice(0, 16).replace('T', ' '), css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  // 차트에 보여 줄 봉 개수. 확대·축소 버튼과 같은 범위(40~3000)이고, 새 키에만 따로 저장한다.
  const BAR_MIN = 40, BAR_MAX = 3000, BAR_DEFAULT = 1000, BAR_KEY = 'nasdaq-v3-predict-bar-count', barCount = $('barCount');
  const clampBars = v => Math.max(BAR_MIN, Math.min(BAR_MAX, Math.round(v)));
  const savedBars = () => { try { const n = Number(localStorage.getItem(BAR_KEY)); return Number.isFinite(n) && n > 0 ? clampBars(n) : BAR_DEFAULT; } catch { return BAR_DEFAULT; } };
  let report = null, volModel = null, data = {}, view = { end: 0, count: savedBars() }, bars = [], seg = null, drag = null, ticket = 0;

  // ---------- 데이터 ----------
  async function json(name, version = report?.created || Date.now()) {
    const r = await fetch(MODEL + name + '?v=' + version); if (!r.ok) throw Error(name + ' HTTP ' + r.status);
    if (!name.endsWith('.gz')) return r.json(); const b = new Uint8Array(await r.arrayBuffer());
    return JSON.parse(b[0] === 0x1f ? await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(b));
  }
  const bundles = new Map(), bundle = (fold, h) => { const k = `${fold}-${h}.json.gz`; if (!bundles.has(k)) { const j = json(k); bundles.set(k, j); j.catch(() => bundles.delete(k)); } return bundles.get(k); };
  async function loadBars() {
    const get = async s => ML.cleanBars(source === 'excel' ? await Hub.excel(s, 5) : (await Hub.fresh(s)).slice()), [q, s] = await Promise.all([get('QQQUSDT'), get('SPYUSDT')]);
    const p = ML.prepare(q), r = ML.prepare(s); data = { QQQUSDT: { p, other: r, map: ML.align(p, r) }, SPYUSDT: { p: r, other: p, map: ML.align(r, p) } };
  }
  const cur = () => data[$('symbol').value];
  // 화면용 봉. 5분봉 위치(a~b)를 함께 들고 있어 어느 시간봉에서 골라도 같은 5분봉 구간으로 예측한다.
  function makeBars() {
    const { p } = cur(), span = +$('tf').value * 60000, anchor = bars[view.end]?.t; bars = [];
    for (let i = 0; i < p.N;) { const t = Math.floor(p.T[i] / span) * span; let j = i, h = -Infinity, l = Infinity; while (j < p.N && p.T[j] < t + span) { h = Math.max(h, p.H[j]); l = Math.min(l, p.L[j]); j++; } bars.push({ t, a: i, b: j - 1, o: p.O[i], h, l, c: p.C[j - 1] }); i = j; }
    view.end = bars.length - 1; if (anchor) { let k = bars.findIndex(b => b.t >= anchor); if (k >= 0) view.end = k; } $('scroll').max = bars.length - 1;
  }

  // ---------- 가격 차트 ----------
  const chart = $('chart'), L = 62, B = 22, T = 10, R = 10; let hover = null;
  function range() { const b = Math.min(bars.length - 1, view.end), a = Math.max(0, b - view.count + 1); return [a, b]; }
  function ctx(c) { const w = c.clientWidth, h = c.clientHeight, d = devicePixelRatio || 1; if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); } const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); g.font = '11px "Segoe UI",sans-serif'; return [g, w, h]; }
  function draw() {
    const [g, w, h] = ctx(chart); if (!bars.length || !w) return; const [a, b] = range(), n = b - a + 1, dx = (w - L - R) / view.count, x = i => L + (i - a + 0.5) * dx, hidden = seg && $('hide').checked ? seg.b : Infinity;
    let lo = Infinity, hi = -Infinity; for (let i = a; i <= b; i++) if (bars[i].b <= hidden) { lo = Math.min(lo, bars[i].l); hi = Math.max(hi, bars[i].h); } if (!(hi > lo)) { hi += 1; lo -= 1; } const y = v => T + ((hi - v) / (hi - lo)) * (h - T - B);
    g.textBaseline = 'middle'; for (let k = 0; k <= 4; k++) { const v = lo + ((hi - lo) * k) / 4; g.strokeStyle = 'rgba(91,101,114,.15)'; g.beginPath(); g.moveTo(L, y(v)); g.lineTo(w - R, y(v)); g.stroke(); g.fillStyle = css('--muted'); g.textAlign = 'right'; g.fillText(v.toFixed(v > 5000 ? 0 : 2), L - 6, y(v)); }
    g.textAlign = 'center'; let last = -99; for (let i = a; i <= b; i++) { const s = stamp(bars[i].t), prev = i ? stamp(bars[i - 1].t) : ''; const day = s.slice(0, 10) !== prev.slice(0, 10); if ((day || (view.count < 200 && s.slice(14) === '00')) && x(i) - last > 52) { g.fillText(day ? s.slice(5, 10) : s.slice(11), x(i), h - 9); last = x(i); } }
    if (seg) { const i0 = bars.findIndex(q => q.b >= seg.a), i1 = bars.findIndex(q => q.b >= seg.b), x0 = Math.max(L, x(i0) - dx / 2), x1 = Math.min(w - R, x(i1) + dx / 2); if (x1 > x0) { g.fillStyle = 'rgba(35,95,159,.13)'; g.fillRect(x0, T, x1 - x0, h - T - B); g.strokeStyle = css('--accent'); g.beginPath(); g.moveTo(x1, T); g.lineTo(x1, h - B); g.stroke(); if (hidden < Infinity && x1 < w - R - 90 && b > i1) { g.fillStyle = css('--muted'); g.textAlign = 'left'; g.fillText('이후 가격은 가려져 있습니다', x1 + 10, T + 12); } } }
    for (let i = a; i <= b; i++) { const q = bars[i]; if (q.b > hidden) break; g.strokeStyle = g.fillStyle = css(q.c >= q.o ? '--up' : '--down'); g.lineWidth = 1; g.beginPath(); g.moveTo(x(i), y(q.h)); g.lineTo(x(i), y(q.l)); g.stroke(); const bw = Math.max(1, dx * 0.7), yo = y(Math.max(q.o, q.c)); g.fillRect(x(i) - bw / 2, yo, bw, Math.max(1, Math.abs(y(q.o) - y(q.c)))); }
    if (hover !== null && hover >= a && hover <= b) { g.strokeStyle = css('--muted'); g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x(hover), T); g.lineTo(x(hover), h - B); g.stroke(); g.setLineDash([]); }
    $('scroll').value = view.end;
  }
  let frame = 0; const paint = () => { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); };
  const at = e => { const r = chart.getBoundingClientRect(), [a, b] = range(); return Math.max(a, Math.min(b, a + Math.floor((e.clientX - r.left - L) / ((r.width - L - R) / view.count)))); };
  chart.addEventListener('pointerdown', e => { if (e.button || !bars.length) return; chart.setPointerCapture(e.pointerId); drag = { from: at(e), moved: false }; });
  chart.addEventListener('pointermove', e => {
    if (!bars.length) return; const i = at(e); hover = i; if (drag && i !== drag.from) { drag.moved = true; select(bars[Math.min(i, drag.from)].a, bars[Math.max(i, drag.from)].b, false); }
    const q = bars[i], tip = $('tip'); tip.hidden = seg && $('hide').checked && q.b > seg.b; tip.textContent = `${stamp(q.t)}\n시 ${q.o.toFixed(2)}  고 ${q.h.toFixed(2)}\n저 ${q.l.toFixed(2)}  종 ${q.c.toFixed(2)}`; const r = chart.getBoundingClientRect(), px = e.clientX - r.left; tip.style.left = (px > r.width - 200 ? px - 180 : px + 14) + 'px'; tip.style.top = '12px'; paint();
  });
  chart.addEventListener('pointerup', () => { if (drag?.moved) predict(); drag = null; }); chart.addEventListener('pointerleave', () => { hover = null; $('tip').hidden = true; paint(); });
  chart.addEventListener('wheel', e => { e.preventDefault(); view.end = Math.max(Math.min(view.count, bars.length) - 1, Math.min(bars.length - 1, view.end + Math.sign(e.deltaY || e.deltaX) * Math.ceil(view.count / 20))); paint(); }, { passive: false });
  $('scroll').oninput = e => { view.end = Math.max(Math.min(view.count, bars.length) - 1, +e.target.value); paint(); };
  barCount.value = view.count;
  const showBarCount = () => { if (document.activeElement !== barCount) barCount.value = Math.round(view.count); };
  function applyBarCount(raw) { const s = String(raw).trim(), n = Number(s); if (!s || !Number.isFinite(n)) { barCount.value = Math.round(view.count); return; } view.count = clampBars(n); barCount.value = view.count; try { localStorage.setItem(BAR_KEY, String(view.count)); } catch {} paint(); }
  barCount.addEventListener('change', () => applyBarCount(barCount.value));
  barCount.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyBarCount(barCount.value); barCount.blur(); } });
  $('zoomIn').onclick = () => { view.count = Math.max(BAR_MIN, Math.round(view.count / 1.5)); showBarCount(); paint(); }; $('zoomOut').onclick = () => { view.count = Math.min(BAR_MAX, Math.round(view.count * 1.5)); showBarCount(); paint(); };
  $('hide').onchange = () => { paint(); predict(); }; new ResizeObserver(() => { paint(); if (!$('backtest').hidden) drawEquity(); }).observe(document.body);
  addEventListener('keydown', e => { if (!seg || !/^Arrow(Left|Right)$/.test(e.key) || /INPUT|SELECT/.test(e.target.tagName) || $('segment').hidden) return; e.preventDefault(); const d = (e.key === 'ArrowRight' ? 1 : -1) * (+$('tf').value / 5); select(seg.a + d, seg.b + d); });

  // ---------- 구간 선택과 예측 ----------
  function select(a, b, run = true) {
    const { p } = cur(); b = Math.max(WARMUP, Math.min(p.N - 1, b)); let len = Math.max(MIN_SEG, Math.min(MAX_SEG, b - a + 1)); seg = { a: b - len + 1, b, len, clipped: len !== b - a + 1 };
    $('segInfo').textContent = `${stamp(p.T[seg.a])} ~ ${stamp(p.T[b] + M5)} · ${len >= 12 ? (len / 12).toFixed(1).replace('.0', '') + '시간' : ''} · 구간 등락 ${signed(p.C[b] / p.O[seg.a] - 1)}${seg.clipped ? ' · 길이를 1~24시간에 맞췄습니다' : ''}`; paint(); if (run) predict();
  }
  // 구간이 끝난 시점보다 앞선 자료로만 학습한 모델을 고른다.
  function foldFor(t) { const f = report.folds.findIndex(([a, b]) => t >= a && t < b); return t >= report.folds.at(-1)[1] || t > report.trainedTo ? report.folds.length : f < report.first ? -1 : f; }

  // ---------- 예상 움직임 폭 (변동성) ----------
  const VOLKEY = { QQQUSDT: 'NQ', SPYUSDT: 'ES' };
  function volModelFor(t) {
    if (!volModel) return { models: null, label: '' };
    const folds = volModel.folds, last = folds.at(-1);
    if (t >= last.end) return { models: volModel.final, label: '2025-01~2026-12 전체 자료로 학습한 모델' };
    const f = folds.find(x => t >= x.start && t < x.end);
    if (!f) return { models: null, label: `변동성 모델의 순차 검증은 ${stamp(folds[0].start).slice(0, 10)}부터입니다. 그 이후 구간을 골라 주세요.` };
    return { models: f.models, label: `${stamp(f.start).slice(0, 10)} 이전 자료로만 학습한 모델(이 구간의 결과를 미리 보지 않음)` };
  }
  const pct2 = v => (100 * v).toFixed(2) + '%';
  const pt2 = (v, price) => { const p = v * price; return (p >= 100 ? p.toFixed(0) : p >= 10 ? p.toFixed(1) : p.toFixed(2)) + 'pt'; };
  function drawVol() {
    const box = $('volResult'), info = $('volInfo');
    if (!volModel) { info.textContent = '변동성 모델을 불러오지 못했습니다.'; box.replaceChildren(); return; }
    if (!seg || !data) return;
    const { p } = cur(), key = VOLKEY[$('symbol').value], s = seg, t = p.T[s.b], vm = volModelFor(t);
    info.textContent = vm.models ? `${stamp(t)} 기준 · ${vm.label}` + (source === 'live' ? ' · NQ·ES % 모델을 실시간 QQQ·SPY에 적용(밴드·시각 평균은 2026-04~12 QQQ·SPY 자료로 보정)' : '') : vm.label;
    if (!vm.models) { box.replaceChildren(); return; }
    const slot = ML.volSlot(t), price = p.C[s.b], x = new Float64Array(ML.VOL_DIM), nodes = [];
    for (const h of HORIZONS) {
      const m = vm.models[key]?.[String(h)]; if (!m || !ML.volFeatures(p, s.b, h, x)) continue;
      let z = 0; for (let a = 0; a < ML.VOL_DIM; a++) z += m.coef[a] * x[a];
      const proxy = source === 'live' ? volModel.proxy?.[$('symbol').value]?.[String(h)] : null;
      const q = proxy ? proxy.q : m.q, med = Math.exp(z + q[2]), lo25 = Math.exp(z + q[1]), hi75 = Math.exp(z + q[3]), lo10 = Math.exp(z + q[0]), hi90 = Math.exp(z + q[4]);
      const avgPct = proxy ? (proxy.todAvgPct[slot] || proxy.avgPct) : (m.todAvgPct[slot] || m.avgPct), mult = med / avgPct;
      const vs = proxy ? { ...proxy.cross, label: '실시간 교차 확인' } : { ...volModel.validation[key][String(h)].hold, label: '최종 시험' };
      const el = document.createElement('div'); el.className = 'vrow';
      const top = document.createElement('div'); top.className = 'vtop'; const a = document.createElement('span'), b = document.createElement('b');
      a.textContent = hours(h) + ' 뒤'; b.textContent = `${pt2(med, price)} · ${pct2(med)}`; top.append(a, b); el.append(top);
      const bar = document.createElement('div'); bar.className = 'vbar';
      const mk = (cls, left, right) => { const i = document.createElement('i'); i.className = cls; i.style.left = (left / hi90 * 100).toFixed(2) + '%'; i.style.width = ((right - left) / hi90 * 100).toFixed(2) + '%'; return i; };
      const tick = document.createElement('i'); tick.className = 'vmed'; tick.style.left = (med / hi90 * 100).toFixed(2) + '%';
      bar.append(mk('v10', lo10, hi90), mk('v25', lo25, hi75), tick); el.append(bar);
      const line = (text, c) => { const sm = document.createElement('small'); sm.textContent = text; if (c) sm.className = c; el.append(sm); };
      line(`중앙값 ${pt2(med, price)} (${pct2(med)}) · P25~P75 ${pt2(lo25, price)}~${pt2(hi75, price)} (${pct2(lo25)}~${pct2(hi75)})`);
      line(`P10~P90 ${pt2(lo10, price)}~${pt2(hi90, price)} (${pct2(lo10)}~${pct2(hi90)})`);
      line(`이 시간대 평균 ${pt2(avgPct, price)} (${pct2(avgPct)})의 ${mult.toFixed(2)}배${mult >= 1.1 ? ' 큰 장' : mult <= 0.9 ? ' 조용한 장' : ''}`, mult >= 1.1 ? 'hot' : mult <= 0.9 ? 'calm' : '');
      line(proxy ? `실시간 교차 확인 R² ${vs.r2.toFixed(3)} · r ${vs.r.toFixed(3)} · MAE ${(100 * vs.mae).toFixed(3)}%p (${vs.maePts.toFixed(2)}pt) · n ${vs.n.toLocaleString()} (밴드는 이 기간 QQQ·SPY 자료로 보정)` : `최종 시험 R² ${vs.r2.toFixed(3)} (같은 시각 평균 기준선 ${vs.r2Tod.toFixed(3)}, 전체 평균 ${vs.r2Mean.toFixed(3)}) · P10~P90 실제 포함 ${(100 * vs.cov80).toFixed(1)}% · n ${vs.n.toLocaleString()}`);
      nodes.push(el);
    }
    box.replaceChildren(...nodes);
  }
  function showVolModels() {
    const info = $('volModelInfo');
    if (!volModel) { info.textContent = '변동성 모델을 불러오지 못했습니다.'; return; }
    info.textContent = `NQ·ES 2년 자료(${volModel.trained.from.slice(0, 10)}~${volModel.trained.to.slice(0, 10)})로 분기마다 그 이전 자료만 다시 학습해 2025-07~2026-12를 순차 평가했습니다. 최종 시험(2026-07~12)은 모델·범위 선택에 쓰지 않았습니다. 범위는 미래 고가−저가 폭이며 현재가 기준 ±가격이 아닙니다. 밴드는 그 전 자료로 보정했습니다(P25~P75 목표 50%, P10~P90 목표 80%). 실시간 QQQ·SPY 교차 확인은 2026-04~12 QQQ·SPY 저장 자료에 NQ·ES 모델을 적용해 밴드·시각 평균을 맞춘 결과이며 학습에는 쓰지 않았습니다.`;
    const cols = ['종목·시간', '표본', '모델 R²', '같은 시각 평균 R²', '전체 평균 R²', '최근 변동성만 R²', '상관 r', 'MAE %p (pt)', 'MAE 시각기준 (pt)', 'P25~75 실제 포함', 'P10~90 실제 포함'];
    const rowsFor = period => ['NQ', 'ES'].flatMap(k => HORIZONS.map(h => {
      const v = volModel.validation[k][String(h)][period];
      return [`${k} ${hours(h)}`, v.n.toLocaleString(), v.r2.toFixed(3), v.r2Tod.toFixed(3), v.r2Mean.toFixed(3), v.r2Vol.toFixed(3), v.r.toFixed(3), `${(100 * v.mae).toFixed(3)}%p (${v.maePts.toFixed(1)})`, `${(100 * v.maeTod).toFixed(3)}%p (${v.maePtsTod.toFixed(1)})`, `${(100 * v.cov50).toFixed(1)}%`, `${(100 * v.cov80).toFixed(1)}%`];
    }));
    table($('volSelTable'), cols, rowsFor('sel')); table($('volHoldTable'), cols, rowsFor('hold'));
    const cols2 = ['종목·시간', '표본', 'R²', '상관 r', 'MAE %p (pt)'];
    const rows2 = [['QQQUSDT', 'NQ'], ['SPYUSDT', 'ES']].flatMap(([pn, k]) => HORIZONS.map(h => {
      const v = volModel.proxy[pn][String(h)].cross;
      return [`${pn === 'QQQUSDT' ? 'QQQ' : 'SPY'}(→${k}) ${hours(h)}`, v.n.toLocaleString(), v.r2.toFixed(3), v.r.toFixed(3), `${(100 * v.mae).toFixed(3)}%p (${v.maePts.toFixed(1)})`];
    }));
    table($('volProxyTable'), cols2, rows2);
  }
  async function predict() {
    if (!seg || !report) return; const id = ++ticket, { p, other, map } = cur(), s = seg, x = new Float32Array(ML.NF), t = p.T[s.b], fold = foldFor(t), box = $('result');
    drawVol();
    if (fold < 0) { box.textContent = '2026년 2월 이전 구간은 모델이 이미 학습한 기간이라 예측하지 않습니다. 2월 이후 구간을 골라 주세요.'; return; }
    if (!ML.features(p, other, map, s.b, s.len, x)) { box.textContent = '이 시점은 지표를 계산할 과거 봉이나 상대 종목 봉이 부족합니다.'; return; }
    let list; try { list = await Promise.all(HORIZONS.map(h => bundle(fold, h))); } catch (e) { box.textContent = '모델을 불러오지 못했습니다: ' + e.message; return; } if (id !== ticket) return;
    box.replaceChildren(...list.map((m, k) => {
      const h = HORIZONS[k], r = ML.predict(m, x), up = r.parts.filter(v => v > 0.5).length, rep = report.horizons[k], q = rep.buckets.find(b => r.p <= b.hi) || rep.buckets.at(-1), el = document.createElement('div'), e = s.b + h; el.className = 'pred';
      const known = e < p.N && p.T[e] - t <= h * M5 + 4200000, move = known ? p.C[e] / p.C[s.b] - 1 : 0, bar = document.createElement('div'); bar.className = 'bar'; bar.innerHTML = '<i></i><span class="mid"></span>'; bar.firstChild.style.width = pct(r.p);
      const top = document.createElement('div'); top.className = 'top'; const a = document.createElement('span'), b = document.createElement('b'); a.textContent = hours(h) + ' 뒤'; b.textContent = `상승 ${pct(r.p)} · 하락 ${pct(1 - r.p)}`; top.append(a, b); el.append(top, bar);
      const line = (text, c) => { const n = document.createElement('small'); n.textContent = text; if (c) n.className = c; el.append(n); };
      if (m.a < 0.02) line('이 예측 시간에서는 구간별 차이가 의미 없어, 평소 상승 비율만 표시합니다'); else line(`비슷한 확률이 나온 ${q.n.toLocaleString()}번 중 실제 상승 ${pct(q.up)}` + (r.parts.length > 1 ? ` · 모델 ${r.parts.length}개 중 ${up}개가 상승 쪽` : ''));
      if (!$('hide').checked) line(known ? `실제 결과: ${signed(move)} ${move > 0 ? '상승' : move < 0 ? '하락' : '보합'}` : '아직 결과가 나오지 않았거나 주말에 걸립니다', 'result'); return el;
    }));
    const note = document.createElement('p'); note.className = 'hint'; note.textContent = fold === report.folds.length ? '전체 자료로 학습한 모델을 사용했습니다.' : `${stamp(report.folds[fold][0]).slice(0, 7)} 이전 자료로만 학습한 모델을 사용했습니다. 이 구간의 결과를 미리 본 적이 없습니다.`; box.append(note);
  }
  $('symbol').onchange = () => { const t = seg && cur() && seg.t; makeBars(); goLatest(); }; $('tf').onchange = () => { makeBars(); paint(); };
  function goLatest() { const { p } = cur(); view.end = bars.length - 1; select(p.N - 48, p.N - 1); }
  $('latest').onclick = goLatest;
  $('random').onclick = () => { const { p } = cur(), from = p.T.findIndex(t => t >= report.folds[report.first][0]), b = Math.floor(Math.max(from, WARMUP) + Math.random() * (p.N - 60 - Math.max(from, WARMUP))); $('hide').checked = true; select(b - 47, b); const i = bars.findIndex(q => q.b >= b); view.end = Math.min(bars.length - 1, i + Math.round(view.count * 0.2)); paint(); };

  // ---------- 표 ----------
  function table(root, head, rows, pick = -1) { const t = document.createElement('table'), tr = (cells, tag) => { const r = document.createElement('tr'); for (const c of cells) { const e = document.createElement(tag); e.textContent = c; r.append(e); } return r; }; const h = document.createElement('thead'), b = document.createElement('tbody'); h.append(tr(head, 'th')); rows.forEach((r, i) => { const e = tr(r, 'td'); if (i === pick) e.className = 'pick'; b.append(e); }); t.append(h, b); root.replaceChildren(t); }

  // ---------- 백테스트(항상 바이낸스 봉) ----------
  let bt = null, runs = []; const COLORS = ['#235f9f', '#c2621a'];
  async function prepareBacktest() {
    if (bt) return bt; const pack = async s => { const [o, raw] = await Promise.all([json(`oos-${s}.json.gz`), Hub.history(s)]), p = ML.prepare(ML.cleanBars(raw.filter(b => b.time <= o.last))), from = p.T.indexOf(o.start); if (from < 0 || p.N - from !== o.n) throw Error('예측 기록과 봉 데이터가 맞지 않습니다'); return { p, probs: o.p.map(z => { const b = Uint8Array.from(atob(z), c => c.charCodeAt(0)), out = new Float64Array(p.N).fill(NaN); b.forEach((v, i) => { if (v) out[from + i] = (v - 1) / 254; }); return out; }) }; };
    return (bt = await Promise.all(['QQQUSDT', 'SPYUSDT'].map(pack)));
  }
  async function runBacktest() {
    try { await prepareBacktest(); } catch (e) { $('btStats').textContent = '백테스트를 준비하지 못했습니다: ' + e.message; return; }
    const horizon = +$('btHorizon').value, k = HORIZONS.indexOf(horizon), S0 = Date.UTC(2026, 3, 6), S1 = report.folds[report.holdout][0], S2 = report.folds.at(-1)[1], [from, to] = { hold: [S1, S2], sel: [S0, S1], all: [S0, S2] }[$('btPeriod').value], cost = Math.max(0, +$('btCost').value || 0) / 100, side = $('btSide').value;
    const go = m => bt.map(d => ML.backtest(d.p, d.probs[k], { from, to, horizon, upper: 0.5 + m, lower: 0.5 - m, cost, side })), margin = Math.max(0, +$('btMargin').value || 0) / 100; runs = go(margin); runs.from = from; runs.to = Math.min(to, bt[0].p.T.at(-1));
    const f = r => [r.count + '회', signed(r.total), r.count ? pct(r.hit) : '—', r.count ? signed(r.avgGross, 3) : '—', r.count ? signed(r.avgNet, 3) : '—', pct(r.mdd)];
    const hold = bt.map(d => { const a = d.p.T.findIndex(t => t >= from); let b = d.p.N - 1; while (d.p.T[b] >= to) b--; return d.p.C[b] / d.p.O[a] - 1; });
    table($('btStats'), ['종목', '거래', '누적 수익', '방향 적중', '거래당(비용 전)', '거래당(비용 후)', '최대 낙폭', '그냥 보유'], runs.map((r, i) => [['나스닥', 'S&P 500'][i], ...f(r), signed(hold[i])]));
    const ms = [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.08]; table($('btGrid'), ['진입 기준', '나스닥 거래', '누적', '적중', 'S&P 거래', '누적', '적중'], ms.map(m => { const r = go(m); return ['±' + (m * 100).toFixed(0) + '%p', ...r.flatMap(q => [q.count, signed(q.total), q.count ? pct(q.hit) : '—'])]; }), ms.findIndex(m => Math.abs(m - margin) < 1e-9)); drawEquity();
  }
  let eqX = null;
  function drawEquity() {
    const [g, w, h] = ctx($('equity')); if (!runs.length || !w) return; const all = runs.flatMap(r => r.curve.map(c => c[1])), lo = Math.min(1, ...all), hi = Math.max(1, ...all), pad = (hi - lo) * 0.08 || 0.01, y = v => T + ((hi + pad - v) / (hi - lo + 2 * pad)) * (h - T - B), x = t => L + ((t - runs.from) / (runs.to - runs.from)) * (w - L - 16);
    g.textBaseline = 'middle'; for (let k = 0; k <= 4; k++) { const v = lo + ((hi - lo) * k) / 4; g.strokeStyle = 'rgba(91,101,114,.15)'; g.beginPath(); g.moveTo(L, y(v)); g.lineTo(w - 16, y(v)); g.stroke(); g.fillStyle = css('--muted'); g.textAlign = 'right'; g.fillText(signed(v - 1, 1), L - 6, y(v)); }
    g.strokeStyle = css('--muted'); g.beginPath(); g.moveTo(L, y(1)); g.lineTo(w - 16, y(1)); g.stroke(); g.textAlign = 'center'; for (let d = new Date(runs.from); d <= runs.to; d.setUTCMonth(d.getUTCMonth() + 1, 1)) g.fillText(d.getUTCMonth() + 1 + '월', Math.max(L + 10, x(+d)), h - 9);
    runs.forEach((r, i) => { g.strokeStyle = COLORS[i]; g.lineWidth = 2; g.beginPath(); g.moveTo(x(runs.from), y(1)); for (const [t, e] of r.curve) g.lineTo(x(t), y(e)); g.stroke(); g.lineWidth = 1; });
    if (eqX !== null) { g.strokeStyle = css('--muted'); g.beginPath(); g.moveTo(eqX, T); g.lineTo(eqX, h - B); g.stroke(); }
  }
  $('equity').onpointermove = e => { if (!runs.length) return; const r = $('equity').getBoundingClientRect(); eqX = Math.max(L, Math.min(r.width - 16, e.clientX - r.left)); const t = runs.from + ((eqX - L) / (r.width - L - 16)) * (runs.to - runs.from), val = q => { let v = 1; for (const c of q.curve) { if (c[0] > t) break; v = c[1]; } return v; }; $('eqTip').hidden = false; $('eqTip').textContent = `${stamp(t).slice(0, 10)}\n나스닥 ${signed(val(runs[0]) - 1)}\nS&P 500 ${signed(val(runs[1]) - 1)}`; $('eqTip').style.left = (eqX > r.width - 170 ? eqX - 150 : eqX + 12) + 'px'; $('eqTip').style.top = '12px'; drawEquity(); };
  $('equity').onpointerleave = () => { eqX = null; $('eqTip').hidden = true; drawEquity(); };
  $('btHorizon').onchange = () => { $('btMargin').value = report.backtest[$('btHorizon').selectedIndex].margin * 100; runBacktest(); }; for (const id of ['btPeriod', 'btSide', 'btMargin', 'btCost']) $(id).onchange = runBacktest;
  $('btCsv').onclick = () => { const rows = runs.flatMap((r, i) => r.trades.map(t => [['나스닥', 'S&P 500'][i], stamp(bt[i].p.T[t.entry]), stamp(bt[i].p.T[t.exit] + M5), t.dir > 0 ? '매수' : '매도', t.p.toFixed(4), bt[i].p.O[t.entry], bt[i].p.C[t.exit], (t.gross * 100).toFixed(4), (t.net * 100).toFixed(4)].join(','))); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff종목,진입(KST),청산(KST),방향,상승확률,진입가,청산가,비용 전 %,비용 후 %\r\n' + rows.join('\r\n')], { type: 'text/csv' })); a.download = `backtest-${$('btHorizon').value * 5}min.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };

  // ---------- 모델 성적 ----------
  function showModels() {
    const r = report.horizons[$('mHorizon').selectedIndex], info = $('mInfo'); info.className = 'hint';
    info.textContent = `선택된 모델: ${r.bestLabel}${r.parts.length > 1 ? ` (${r.parts.join(', ')})` : ''}. 2~9월 성적만 보고 골랐고, 10~12월은 고른 뒤 한 번 확인한 기간입니다. 구분력(AUC)은 0.5면 동전 던지기, 1이면 완벽이며 달마다 따로 재서 평균했습니다.${r.flat ? ' 이 예측 시간은 보정 결과 구간별 차이가 의미 없어, 화면에는 평소 상승 비율만 나옵니다.' : ''} 최종 시험 구분력의 95% 범위는 ${r.holdAucCI.map(v => v.toFixed(3)).join('~')}이고, 같은 기간 실제 상승 비율은 ${pct(r.upRate.hold)}입니다.`;
    const rows = [...r.table].sort((a, b) => a.sel.logloss - b.sel.logloss); table($('mTable'), ['모델', '2~9월 구분력', '적중률', '확률 오차', '10~12월 구분력', '적중률', '확률 오차'], rows.map(t => [t.label, ...['sel', 'hold'].flatMap(k => [t[k].auc.toFixed(3), pct(t[k].acc), t[k].logloss.toFixed(4)])]), rows.findIndex(t => t.id === r.best));
    table($('mCalib'), ['예측 확률 범위', '평균 예측', '실제 상승', '횟수'], r.buckets.map(b => [`${pct(b.lo)}~${pct(b.hi)}`, pct(b.p), pct(b.up), b.n.toLocaleString()]));
  }
  $('mHorizon').onchange = showModels;

  for (const b of document.querySelectorAll('[role=tab]')) b.onclick = () => { for (const o of document.querySelectorAll('[role=tab]')) { o.setAttribute('aria-selected', String(o === b)); $(o.dataset.tab).hidden = o !== b; } if (b.dataset.tab === 'backtest') runBacktest(); else if (b.dataset.tab === 'models') { showModels(); showVolModels(); } else paint(); };
  function verdict() { // 최종 시험 결과를 그대로 요약한다
    const good = report.horizons.filter(r => r.holdAucCI[0] > 0.5), tested = report.backtest.filter(b => b.hold[0].count + b.hold[1].count > 0), net = tested.map(b => (b.hold[0].total + b.hold[1].total) / 2), k = net.indexOf(Math.max(...net));
    $('verdict').textContent = (good.length ? `최종 시험(10~12월)에서 ${good.map(r => hours(r.horizon)).join(', ')} 뒤 예측만 동전 던지기보다 나았습니다.` : '최종 시험(10~12월)에서 동전 던지기보다 확실히 나은 예측 시간은 없었습니다.') + ` 비용을 뺀 백테스트 수익은 가장 좋은 경우가 ${hours(tested[k].horizon)} 예측의 ${signed(net[k])}입니다. 확률은 참고용으로만 쓰세요.`;
  }
  (async () => {
    try {
      report = await json('report.json'); if (report.version !== ML.FEATURE_VERSION) throw Error('모델과 화면 버전이 다릅니다. 새로고침해 주세요'); for (const id of ['btHorizon', 'mHorizon']) for (const h of HORIZONS) $(id).add(new Option(hours(h) + ' 뒤', h)); $('btMargin').value = report.backtest[0].margin * 100; verdict();
      volModel = await json('volatility.json.gz', Date.now()).catch(e => { console.warn(e); return null; });
      await loadBars(); $('status').textContent = source === 'excel' ? '엑셀 데이터' : '바이낸스 데이터'; makeBars(); goLatest();
      if (source === 'live') { let last = Date.now(); const stop = await Hub.subscribe('QQQUSDT', async () => { if (Date.now() - last < 60000 || document.hidden || !innerWidth || drag) return; last = Date.now(); const atEnd = view.end >= bars.length - 1 && seg?.b === cur().p.N - 1; await loadBars(); makeBars(); if (atEnd) goLatest(); else paint(); }); addEventListener('pagehide', stop); }
    } catch (e) { console.error(e); $('status').textContent = '오류: ' + e.message; }
  })();
})();
