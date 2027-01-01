'use strict';
// 전략 실험실 화면. 계산은 js/lab-core.js, 기본 전략은 js/strategies.js에 있다.
(() => {
  const $ = id => document.getElementById(id), { METRICS, OPS, WARMUP } = LAB, source = new URLSearchParams(location.search).get('source') === 'excel' ? 'excel' : 'live';
  const KEY = { mine: 'nq2-lab-strategies', hidden: 'nq2-lab-hidden', runs: 'nq2-lab-runs', ui: 'nq2-lab-ui' }, NAME = { QQQUSDT: '나스닥', SPYUSDT: 'S&P 500' };
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  const signed = (v, d = 2) => (v === null || !Number.isFinite(v) ? '-' : (v > 0 ? '+' : '') + (100 * v).toFixed(d) + '%'), stamp = t => new Date(t + 32400000).toISOString().slice(0, 16).replace('T', ' ');
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const tone = v => (v > 0 ? 'good' : v < 0 ? 'bad' : '');

  // ---------- 전략 목록: 기본 전략(파일) + 내 전략(브라우저) ----------
  const mine = () => { const v = load(KEY.mine, []); return Array.isArray(v) ? v.filter(s => !LAB.validate(s)) : []; }, hiddenIds = () => { const v = load(KEY.hidden, []); return Array.isArray(v) ? v : []; };
  const builtin = STRATEGIES.filter(s => { const e = LAB.validate(s); if (e) console.error('전략 오류', s.id, e); return !e; });
  // 과거에 저장된 전략과 결과는 보존하되 중단된 지표가 필요한 전략은 실행 목록에서 제외한다.
  const discontinued = new Set(['wr1', 'wr2', 'mfi']);
  const usesDiscontinued = s => [...(s.entry || []), ...(s.exit || [])].some(c => discontinued.has(c[0]) || discontinued.has(c[2]));
  const all = () => [...builtin.filter(s => !hiddenIds().includes(s.id)), ...mine().filter(s => !builtin.some(b => b.id === s.id))].filter(s => !usesDiscontinued(s));
  const blocked = s => source === 'excel' && LAB.needsVolume(s), current = () => all().find(s => s.id === $('strategy').value);
  const runs = () => { const v = load(KEY.runs, []); return Array.isArray(v) ? v : []; };

  // ---------- 데이터 ----------
  const cache = new Map();
  function series(symbol, tf) {
    const k = symbol + tf;
    if (!cache.has(k)) { const job = (async () => LAB.prepare(source === 'excel' ? await Hub.excel(symbol, tf) : Hub.aggregate(await Hub.fresh(symbol), tf), tf))(); cache.set(k, job); job.catch(() => cache.delete(k)); }
    return cache.get(k);
  }
  const cost = () => Math.max(0, Math.min(5, +$('cost').value || 0)) / 200; // 왕복 % → 편도 비율

  // ---------- 실험 진행 ----------
  let run = null, playing = false, last = 0, owed = 0, count = innerWidth < 760 ? 80 : 180, hover = null, look = null, ticket = 0, saved = false, shown = -1;
  async function start() {
    const st = current(), id = ++ticket; playing = false; run = null; paint(); refresh(); if (!st) { $('status').textContent = '전략이 없습니다. 전략 관리에서 추가하세요.'; return; }
    if (blocked(st)) { $('status').textContent = '이 전략은 거래량이 필요합니다. 위에서 바이낸스 실시간을 고르세요.'; return; }
    $('status').textContent = '데이터 여는 중'; let s; try { s = await series($('symbol').value, st.tf); } catch (e) { if (id === ticket) $('status').textContent = '데이터를 열지 못했습니다: ' + e.message; return; } if (id !== ticket) return;
    const len = Math.min(s.N - WARMUP - 2, Math.round((+$('days').value * 1440) / st.tf)), from = WARMUP + Math.floor(Math.random() * (s.N - WARMUP - len));
    run = new LAB.Run(s, st, { from, to: from + len - 1, cost: cost() }); run.symbol = $('symbol').value; saved = false; shown = -1; look = null; playing = true; last = 0; owed = 0; run.step(); refresh(); tick();
  }
  function tick(now = performance.now()) {
    if (!playing || !run) return; if (last) owed += Math.min(0.25, (now - last) / 1000) * +$('speed').value; last = now;
    let moved = false; while (owed >= 1 && !run.done) { run.step(); owed--; moved = true; } if (moved || run.done) refresh(); if (run.done) { playing = false; refresh(); return; } requestAnimationFrame(tick);
  }
  function record() {
    if (saved || !run?.done) return; saved = true; const m = LAB.summary(run);
    save(KEY.runs, [...runs(), { id: run.st.id, source, symbol: run.symbol, start: run.s.bars[run.from].time, bars: run.to - run.from + 1, cost: run.cost, trades: m.n, total: m.total, hold: m.hold }].slice(-500));
  }
  const stop = () => { playing = false; last = 0; };
  $('random').onclick = start; $('toggle').onclick = () => { if (!run || run.done) return; playing = !playing; last = 0; owed = 0; refresh(); if (playing) tick(); };
  $('one').onclick = () => { stop(); look = null; run?.step(); refresh(); }; $('end').onclick = () => { stop(); look = null; run?.finish(); refresh(); };
  $('next').onclick = () => { stop(); look = null; if (run) { const n = run.trades.length, p = run.pos; while (run.step() && run.trades.length === n && run.pos === p); } refresh(); };
  $('strategy').onchange = () => { save(KEY.ui, { strategy: $('strategy').value, symbol: $('symbol').value }); about(); start(); }; $('symbol').onchange = $('strategy').onchange; $('days').onchange = $('cost').onchange = () => start();

  // ---------- 오른쪽 설명과 결과 ----------
  function table(root, head, rows) { const t = el('table'), h = el('tr'); if (head) { head.forEach(c => h.append(el('th', c))); t.append(h); } for (const r of rows) { const tr = el('tr'); r.forEach(c => tr.append(Array.isArray(c) ? el('td', c[0], c[1]) : el('td', c))); t.append(tr); } root.replaceChildren(t); }
  function about() {
    const st = current(), box = $('about'); $('name').textContent = st ? st.name : ''; box.replaceChildren(); if (!st) return; const p = (label, text) => { if (!text) return; const e = el('p'); e.append(el('b', label + ' '), text); box.append(e); };
    if (st.idea) box.append(el('p', st.idea)); p('근거', st.why); p('약점', st.weak);
    const list = (title, items) => { box.append(el('p', title)); const u = el('ul'); items.forEach(t => u.append(el('li', t))); box.append(u); }, sd = LAB.sides(st), side = sd.long ? '매수' : '매도', c = sd.long || sd.short;
    list(`${side} 진입 (모두 만족, ${st.tf}분봉)`, c.entry.map(LAB.words)); list('청산 (하나라도)', [...c.exit.map(LAB.words), `손절: ATR의 ${st.stopAtr}배`, ...(st.targetAtr ? [`익절: ATR의 ${st.targetAtr}배`] : []), `최대 ${st.maxBars}봉 (${+((st.maxBars * st.tf) / 60).toFixed(1)}시간)`, '주말 휴장 전']);
    if (st.direction === 'both') box.append(el('p', '매도는 위 조건을 반대로 적용합니다. 다음 봉 시가에 체결하고 레버리지는 없습니다.', 'hint'));
  }
  const viewEnd = () => (look === null ? run.i : Math.max(Math.min(count, run.i + 1) - 1, Math.min(run.i, look)));
  function refresh() {
    if (playing) look = null; if (run?.done) record(); paint(); $('toggle').textContent = playing ? '일시정지' : '이어서 재생'; for (const id of ['toggle', 'one', 'next', 'end']) $(id).disabled = !run || run.done;
    const now = $('now'); now.replaceChildren(); if (!run) { $('stats').replaceChildren(); $('trades').replaceChildren(); $('record').textContent = ''; return; }
    const b = run.s.bars, i = run.i, m = LAB.summary(run), p = run.pos; $('status').textContent = `${NAME[run.symbol]} ${run.s.tf}분 · ${stamp(b[i].time)} · ${run.i - run.from + 1}/${run.to - run.from + 1}봉${run.done ? ' · 끝' : ''}`;
    now.append(el('b', signed(m.total), tone(m.total)), ` 그냥 보유 ${signed(m.hold)}`, el('br'), p ? `${p.dir > 0 ? '매수' : '매도'} 보유 중 · ${p.price.toFixed(2)} 진입 · 현재 ${signed(p.dir * (b[i].close / p.price - 1))}` : run.done ? '실험이 끝났습니다' : '신호를 기다리는 중');
    table($('stats'), null, [['거래', m.n + '번'], ['이긴 비율', m.n ? Math.round(100 * m.win) + '%' : '-'], ['거래당 평균 (비용 전)', signed(m.gross)], ['거래당 평균 (비용 후)', signed(m.net)], ['최대 낙폭', signed(m.mdd)]]);
    const past = runs().filter(r => r.id === run.st.id && r.source === source && r.symbol === run.symbol), avg = k => past.reduce((s, r) => s + r[k], 0) / past.length;
    $('record').textContent = past.length ? `이 전략 ${NAME[run.symbol]} 실험 ${past.length}번: 평균 ${signed(avg('total'))}, 그냥 보유 평균 ${signed(avg('hold'))}. 이익 ${past.filter(r => r.total > 0).length}번.` : '끝까지 돌린 실험은 여기에 모입니다.';
    if (shown === run.trades.length) return; shown = run.trades.length;
    if (!shown) $('trades').replaceChildren(el('p', '아직 거래가 없습니다.', 'hint'));
    else table($('trades'), ['진입', '방향', '진입가', '청산가', '비용 후', '진입 때 지표', '청산 이유'], run.trades.slice().reverse().map(t => [stamp(b[t.entry].time), t.dir > 0 ? '매수' : '매도', t.price.toFixed(2), t.exitPrice.toFixed(2), [signed(t.net), tone(t.net)], t.why.join(', '), t.reason]));
    [...$('trades').querySelectorAll('tr')].slice(1).forEach((tr, k) => { const t = run.trades[run.trades.length - 1 - k], b = el('button', tr.cells[0].textContent, 'link'); b.type = 'button'; b.title = '차트에서 보기'; b.onclick = () => { stop(); look = t.exit + Math.round(count / 6); refresh(); chart.scrollIntoView({ block: 'nearest' }); }; tr.cells[0].replaceChildren(b); });
  }

  // ---------- 차트 ----------
  const chart = $('chart'), L = 58, R = 12, COLORS = { ema20: '#ec8200', ema50: '#7a5cc2', ema100: '#c2621a', ema200: '#15803d', ema300: '#0e7490', ema400: '#6b665c' };
  const PANELS = { gap: ['EMA 100−200 (ATR 배수)', ['gap']], wr: ['Williams %R', ['wr1', 'wr2'], [-100, 0]], smi: ['SMI', ['smi1', 'smi2']], sum: ['SMI 합산', ['smiSum']], mfi: ['MFI', ['mfi'], [0, 100]], cvd: ['최근 20봉 매수 우위 (%) · 띠는 흡수 후보', ['cvd']] };
  let frame = 0; const paint = () => { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); };
  function draw() {
    const w = chart.clientWidth, h = chart.clientHeight, d = devicePixelRatio || 1; if (!w) return; chart.width = Math.round(w * d); chart.height = Math.round(h * d); const g = chart.getContext('2d'); g.scale(d, d); g.font = '11px "Segoe UI","Malgun Gothic",sans-serif'; if (!run) return;
    const { s, st } = run, now = viewEnd(), used = [...st.entry, ...(st.exit || [])], conds = [...used, ...(st.direction === 'both' ? LAB.mirror(used) : [])], ids = [...new Set(used.flatMap(c => [c[0], c[2]]).filter(k => METRICS[k]))], panels = [...new Set(ids.map(k => METRICS[k].panel).filter(Boolean))], emas = ids.filter(k => COLORS[k]);
    const a = Math.max(0, now - count + 1), dx = (w - L - R) / count, x = i => L + (i - a + 0.5) * dx, ph = Math.min(100, (h * 0.45) / (panels.length + 1)), ink = css('--text'), muted = css('--muted'), grid = 'rgba(91,101,114,.16)';
    // 한 칸: 눈금 → 내용. y 함수를 돌려준다.
    const box = (top, height, lo, hi, title, ticks) => { if (!(hi > lo)) { hi += 1; lo -= 1; } const y = v => top + 18 + ((hi - v) / (hi - lo)) * (height - 26); g.textAlign = 'right'; g.textBaseline = 'middle'; for (const t of ticks || [lo, (lo + hi) / 2, hi]) { if (t < lo || t > hi) continue; g.strokeStyle = grid; g.beginPath(); g.moveTo(L, y(t)); g.lineTo(w - R, y(t)); g.stroke(); g.fillStyle = muted; g.fillText(Math.abs(t) >= 1000 ? t.toFixed(0) : +t.toFixed(2), L - 6, y(t)); } g.textAlign = 'left'; g.fillStyle = muted; g.fillText(title, L + 2, top + 8); return y; };
    const line = (y, get, color, width = 1.4) => { g.strokeStyle = color; g.lineWidth = width; g.beginPath(); let on = false; for (let i = a; i <= now; i++) { const v = get(i); if (!Number.isFinite(v)) { on = false; continue; } on ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v)); on = true; } g.stroke(); g.lineWidth = 1; };
    const extent = (gets, base) => { let lo = Infinity, hi = -Infinity; for (let i = a; i <= now; i++) for (const f of gets) { const v = f(i); if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } } for (const v of base || []) { lo = Math.min(lo, v); hi = Math.max(hi, v); } return [lo, hi]; };
    const legend = (items, top, from) => { let q = from; for (const [t, c] of items) { g.fillStyle = c; g.fillRect(q, top + 7, 12, 3); g.fillStyle = muted; g.fillText(t, q + 16, top + 8); q += 30 + g.measureText(t).width; } };
    if (run.from > a) { g.fillStyle = 'rgba(91,101,114,.08)'; g.fillRect(L, 0, x(run.from) - dx / 2 - L, h); }
    // 가격
    const priceH = h - 16 - ph * (panels.length + 1), pos = now === run.i ? run.pos : null, [lo, hi] = extent([i => s.bars[i].low, i => s.bars[i].high], pos ? [pos.stop] : []), y = box(0, priceH, lo, hi, '가격'); legend(emas.map(k => [METRICS[k].name, COLORS[k]]), 0, L + 40);
    g.save(); g.beginPath(); g.rect(L, 0, w - L - R, priceH); g.clip();
    for (const k of emas) line(y, i => s.v[k][i], COLORS[k]);
    for (let i = a; i <= now; i++) { const q = s.bars[i]; g.strokeStyle = g.fillStyle = css(q.close >= q.open ? '--up' : '--down'); g.beginPath(); g.moveTo(x(i), y(q.high)); g.lineTo(x(i), y(q.low)); g.stroke(); const t = y(Math.max(q.open, q.close)), z = y(Math.min(q.open, q.close)); g.fillRect(x(i) - Math.max(1, dx * 0.7) / 2, t, Math.max(1, dx * 0.7), Math.max(1, z - t)); }
    const tag = (i, price, text, below) => { if (i < a) return; const tw = g.measureText(text).width + 8, cx = Math.max(L + tw / 2, Math.min(w - R - tw / 2, x(i))), cy = Math.max(26, Math.min(priceH - 10, y(price) + (below ? 20 : -20))); g.strokeStyle = ink; g.beginPath(); g.moveTo(x(i), y(price)); g.lineTo(cx, cy); g.stroke(); g.fillStyle = ink; g.fillRect(cx - tw / 2, cy - 8, tw, 16); g.fillStyle = css('--panel'); g.textAlign = 'center'; g.fillText(text, cx, cy + 0.5); };
    for (const t of [...run.trades, ...(pos ? [{ ...pos, exit: now, exitPrice: s.bars[now].close, open: true }] : [])]) { if (t.exit < a || t.entry > now) continue; g.strokeStyle = ink; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x(t.entry), y(t.price)); g.lineTo(x(t.exit), y(t.exitPrice)); g.stroke(); g.setLineDash([]); tag(t.entry, t.price, t.dir > 0 ? '매수' : '매도', t.dir > 0); if (!t.open) tag(t.exit, t.exitPrice, '청산 ' + signed(t.net), t.dir < 0); }
    if (pos) for (const [v, t] of [[pos.stop, '손절'], [pos.target, '익절']]) if (v !== null) { g.strokeStyle = muted; g.setLineDash([2, 4]); g.beginPath(); g.moveTo(L, y(v)); g.lineTo(w - R, y(v)); g.stroke(); g.setLineDash([]); g.fillStyle = muted; g.textAlign = 'left'; g.fillText(t, L + 4, y(v) - 7); }
    g.restore();
    // 이 전략이 쓰는 지표만. 점선 눈금은 전략의 기준값이다.
    panels.forEach((name, k) => {
      const [title, keys, fixed] = PANELS[name], top = priceH + k * ph, levels = [...new Set(conds.filter(c => METRICS[c[0]].panel === name && c[0] !== 'absorb' && typeof c[2] === 'number').flatMap(c => (c[0] === 'gapAbs' ? [c[2], -c[2]] : [c[2]])))], [l, u] = fixed || extent(keys.map(q => i => s.v[q][i]), levels.length ? levels : [0]), yy = box(top, ph, l, u, title, levels.length ? levels : [0]);
      if (name === 'cvd' && ids.includes('absorb')) for (let i = a; i <= now; i++) if (s.v.absorb[i]) { g.fillStyle = s.v.absorb[i] > 0 ? 'rgba(0,164,120,.3)' : 'rgba(238,111,43,.3)'; g.fillRect(x(i) - dx / 2, top + 16, Math.max(2, dx), ph - 22); }
      keys.forEach((q, n) => line(yy, i => s.v[q][i], n ? '#15803d' : '#c2621a')); if (keys.length > 1) legend(keys.map((q, n) => [METRICS[q].name, n ? '#15803d' : '#c2621a']), top, L + 90);
    });
    // 누적 수익
    const top = priceH + panels.length * ph, base = s.bars[run.from].open, eq = i => (i >= run.from ? run.curve[i - run.from] - 1 : NaN), hold = i => (i >= run.from ? s.bars[i].close / base - 1 : NaN), e = extent([eq, hold], [0]).map(v => v * 100), ye = box(top, ph, e[0], e[1], '누적 수익 (%)', [0, ...e.filter(v => Math.abs(v) > (e[1] - e[0]) * 0.2)]);
    line(ye, i => hold(i) * 100, '#9a9384'); line(ye, i => eq(i) * 100, '#235f9f', 2); legend([['전략', '#235f9f'], ['그냥 보유', '#9a9384']], top, L + 100);
    g.textAlign = 'center'; g.fillStyle = muted; let px = -99; for (let i = a + 1; i <= now; i++) if (stamp(s.bars[i].time).slice(0, 10) !== stamp(s.bars[i - 1].time).slice(0, 10) && x(i) - px > 60 && x(i) < w - R - 20) { px = x(i); g.fillText(stamp(s.bars[i].time).slice(5, 10), px, h - 8); }
    if (hover !== null && hover >= a && hover <= now) { g.strokeStyle = muted; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x(hover), 0); g.lineTo(x(hover), h - 16); g.stroke(); g.setLineDash([]); }
  }
  chart.addEventListener('pointermove', ev => {
    if (!run) return; const r = chart.getBoundingClientRect(), a = Math.max(0, viewEnd() - count + 1), i = a + Math.floor((ev.clientX - r.left - L) / ((r.width - L - R) / count)), tip = $('tip'); hover = i; tip.hidden = i < a || i > viewEnd(); paint(); if (tip.hidden) return;
    const q = run.s.bars[i], ids = [...new Set([...run.st.entry, ...(run.st.exit || [])].flatMap(c => [c[0], c[2]]).filter(k => METRICS[k] && k !== 'close'))]; tip.textContent = `${stamp(q.time)}\n시 ${q.open.toFixed(2)}  고 ${q.high.toFixed(2)}\n저 ${q.low.toFixed(2)}  종 ${q.close.toFixed(2)}` + ids.map(k => `\n${METRICS[k].name.split(' (')[0]} ${run.s.v[k][i].toFixed(2)}`).join('');
    const left = ev.clientX - r.left; tip.style.left = (left > r.width / 2 ? left - tip.offsetWidth - 14 : left + 14) + 'px'; tip.style.top = '24px';
  });
  chart.addEventListener('pointerleave', () => { hover = null; $('tip').hidden = true; paint(); }); $('zoomIn').onclick = () => { count = Math.max(60, Math.round(count / 1.5)); paint(); }; $('zoomOut').onclick = () => { count = Math.min(1200, Math.round(count * 1.5)); paint(); };
  chart.addEventListener('wheel', ev => { if (!run || playing) return; ev.preventDefault(); look = viewEnd() + Math.sign(ev.deltaY || ev.deltaX) * Math.ceil(count / 12); if (look >= run.i) look = null; paint(); }, { passive: false });
  new ResizeObserver(paint).observe(chart);

  // ---------- 전체 기간 ----------
  async function drawAll() {
    const root = $('allTable'); root.replaceChildren(el('p', '계산 중', 'hint')); const rows = [];
    try {
      for (const st of all()) for (const symbol of ['QQQUSDT', 'SPYUSDT']) {
        if (blocked(st)) { if (symbol === 'QQQUSDT') rows.push([st.name, '-', '거래량이 없는 자료라 계산하지 않음']); continue; }
        const s = await series(symbol, st.tf), m = LAB.summary(new LAB.Run(s, st, { from: WARMUP, to: s.N - 1, cost: cost() }).finish()), days = Math.round((s.bars[s.N - 1].time - s.bars[WARMUP].time) / 86400000);
        const verdict = !m.ci ? '거래가 적어 판단 불가' : m.ci[0] > 0 ? '이익 (새 자료로 재확인 필요)' : m.ci[1] < 0 ? '손실' : '우연과 구분 안 됨';
        rows.push([st.name, NAME[symbol], verdict, days + '일', m.n, m.n ? Math.round(100 * m.win) + '%' : '-', signed(m.gross, 3), [signed(m.net, 3), tone(m.net)], m.ci ? m.ci.map(v => signed(v, 2)).join(' ~ ') : '-', [signed(m.total, 1), tone(m.total)], signed(m.mdd, 1), signed(m.hold, 1)]);
      }
      table(root, ['전략', '종목', '판단', '기간', '거래', '이긴 비율', '거래당 비용 전', '거래당 비용 후', '95% 범위', '누적', '최대 낙폭', '그냥 보유'], rows);
    } catch (e) { root.replaceChildren(el('p', '계산하지 못했습니다: ' + e.message)); }
  }

  // ---------- 전략 관리 ----------
  let editing = null; const say = t => { $('message').textContent = t; };
  function fillSelect(id) { const sel = $('strategy'), want = id || sel.value; sel.replaceChildren(...all().map(s => new Option(`${s.name} (${s.tf}분)${blocked(s) ? ' · 거래량 필요' : ''}`, s.id))); if (all().some(s => s.id === want)) sel.value = want; about(); }
  function changed(id) { fillSelect(id); drawList(); stop(); run = null; refresh(); $('status').textContent = '전략 목록이 바뀌었습니다. 다시 시작하세요.'; }
  function drawList() {
    $('restore').disabled = !builtin.some(s => hiddenIds().includes(s.id)); const own = new Set(mine().map(s => s.id)); $('export').disabled = !own.size;
    $('list').replaceChildren(...all().map(s => {
      const row = el('div', undefined, 'item'), text = el('div'), isMine = own.has(s.id), btn = (t, f) => { const b = el('button', t); b.type = 'button'; b.onclick = f; row.append(b); }; text.append(el('b', s.name), el('small', `${s.tf}분봉 · ${isMine ? '내 전략' : '기본 전략'} · ${s.idea || s.why || ''}`)); row.append(text);
      btn('복사해서 만들기', () => edit({ ...structuredClone(s), id: '', name: (s.name + ' 복사').slice(0, 40), idea: '', weak: '' })); if (isMine) btn('고치기', () => edit(structuredClone(s)));
      btn('삭제', () => { if (isMine) { if (!confirm(`"${s.name}" 전략과 실험 기록을 삭제할까요? 되돌릴 수 없습니다.`)) return; save(KEY.mine, mine().filter(x => x.id !== s.id)); save(KEY.runs, runs().filter(r => r.id !== s.id)); } else save(KEY.hidden, [...new Set([...hiddenIds(), s.id])]); changed(); say(`"${s.name}"을(를) 삭제했습니다.${isMine ? '' : ' 기본 전략은 언제든 되살릴 수 있습니다.'}`); }); return row;
    }));
  }
  function condition(root, c = ['close', '>', 'ema200']) {
    const row = el('div', undefined, 'cond'), pick = (o, v, label) => { const s = el('select'); s.setAttribute('aria-label', label); for (const [k, t] of o) s.add(new Option(t, k)); s.value = v; row.append(s); return s; }, metrics = Object.entries(METRICS).filter(([k]) => !discontinued.has(k)).map(([k, m]) => [k, m.name]), isNum = typeof c[2] === 'number';
    const l = pick(metrics, c[0], '지표'), op = pick(Object.entries(OPS), c[1], '비교'), r = pick([['number', '숫자'], ...metrics], isNum ? 'number' : c[2], '비교 대상'), n = el('input'); n.type = 'number'; n.step = 'any'; n.value = isNum ? c[2] : 0; n.hidden = !isNum; n.setAttribute('aria-label', '숫자'); r.onchange = () => { n.hidden = r.value !== 'number'; };
    const x = el('button', '빼기'); x.type = 'button'; x.onclick = () => row.remove(); row.append(n, x); row.read = () => [l.value, op.value, r.value === 'number' ? (n.value === '' ? NaN : +n.value) : r.value]; $(root).append(row);
  }
  function edit(s) {
    editing = s.id; $('editTitle').textContent = s.id ? '전략 고치기' : '새 전략'; $('fName').value = s.name; $('fTf').value = s.tf; $('fDirection').value = s.direction; $('fStop').value = s.stopAtr; $('fTarget').value = s.targetAtr; $('fMax').value = s.maxBars; $('fWhy').value = s.why || '';
    for (const [id, list] of [['fEntry', s.entry], ['fExit', s.exit || []]]) { $(id).replaceChildren(); list.forEach(c => condition(id, c)); } $('editor').hidden = false; say(''); $('editor').scrollIntoView({ block: 'start' }); $('fName').focus();
  }
  for (const b of document.querySelectorAll('[data-add]')) b.onclick = () => condition(b.dataset.add);
  $('add').onclick = () => edit({ id: '', name: '', tf: 10, direction: 'both', entry: [['close', '>', 'ema200']], exit: [], stopAtr: 3, targetAtr: 0, maxBars: 144 }); $('cancel').onclick = () => { $('editor').hidden = true; };
  $('editor').onsubmit = e => {
    e.preventDefault(); const old = mine().find(s => s.id === editing), read = id => [...$(id).children].map(r => r.read()), st = { ...(old || {}), id: editing || 'my-' + Date.now().toString(36), name: $('fName').value.trim(), tf: +$('fTf').value, direction: $('fDirection').value, entry: read('fEntry'), exit: read('fExit'), stopAtr: +$('fStop').value, targetAtr: +$('fTarget').value, maxBars: +$('fMax').value, why: $('fWhy').value.trim() }, bad = LAB.validate(st);
    if (bad) { say(bad); $('message').scrollIntoView({ block: 'center' }); return; } if (!save(KEY.mine, old ? mine().map(s => (s.id === st.id ? st : s)) : [...mine(), st])) { say('브라우저 저장 공간이 부족해 저장하지 못했습니다.'); return; }
    if (old) save(KEY.runs, runs().filter(r => r.id !== st.id)); $('editor').hidden = true; changed(st.id); say(`"${st.name}" 전략을 저장했습니다.${old ? ' 규칙이 바뀌어 이전 실험 기록은 지웠습니다.' : ''}`);
  };
  $('restore').onclick = () => { save(KEY.hidden, []); changed(); say('기본 전략을 되살렸습니다.'); };
  $('export').onclick = () => { const u = URL.createObjectURL(new Blob([JSON.stringify({ format: 'nasdaq-lab-strategies', strategies: mine() }, null, 2)], { type: 'application/json' })), a = el('a'); a.href = u; a.download = '내-매매전략.json'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); };
  $('import').onclick = () => $('file').click();
  $('file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const d = JSON.parse(await f.text()), list = Array.isArray(d) ? d : d.strategies; if (!Array.isArray(list) || !list.length) throw Error('전략이 들어 있지 않습니다'); for (const s of list) { const bad = LAB.validate(s); if (bad) throw Error((s?.name || '이름 없음') + ': ' + bad); } const taken = new Set([...builtin, ...mine()].map(s => s.id)), fresh = list.map((s, k) => { const id = taken.has(s.id) ? 'my-' + Date.now().toString(36) + k : s.id; taken.add(id); return { ...s, id }; }); if (!save(KEY.mine, [...mine(), ...fresh])) throw Error('저장 공간이 부족합니다'); changed(); say(`전략 ${fresh.length}개를 불러왔습니다.`); } catch (x) { say('불러오지 못했습니다: ' + x.message); }
  };

  // ---------- 탭과 시작 ----------
  document.querySelector('.tabs').onclick = e => { const tab = e.target.dataset.tab; if (!tab) return; for (const b of e.currentTarget.children) b.setAttribute('aria-selected', String(b === e.target)); for (const id of ['play', 'all', 'manage']) $(id).hidden = id !== tab; if (tab !== 'play' && playing) { stop(); refresh(); } if (tab === 'all') drawAll(); if (tab === 'manage') drawList(); };
  const ui = load(KEY.ui, {}); if (NAME[ui.symbol]) $('symbol').value = ui.symbol; fillSelect(ui.strategy); if (blocked(current() || { entry: [] })) { const s = all().find(q => !blocked(q)); if (s) { $('strategy').value = s.id; about(); } } start();
  window.__lab = { get run() { return run; }, series };
})();
