'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
  let saveFailed = false;
  const set = (k, v) => { try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch { saveFailed = true; } };
  const json = (k, d) => { try { return JSON.parse(get(k)) ?? d; } catch { return d; } };
  const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v))));

  // 처음 쓰는 브라우저의 기본값(v1과 같은 저장 키를 쓰므로 v1 설정이 있으면 그대로 이어진다)
  if (get('spy-mobile-pc-preset-20261214-v1') !== '1') {
    const put = (k, v) => { if (get(k) === null) set(k, v); };
    for (const tf of [5, 10]) {
      const match = tf === 5 ? 95 : 90;
      put('dual-wr-smi-v1-' + tf, { dualWp1: 100, dualWp2: 200, dualWs: 2, dualWrMatch: match, dualSp1: 100, dualSp2: 200, dualSmiMatch: match, dualSmiOver: 75, dualSmiUnder: -75 });
      put('spy-mfi-settings-' + tf, { mfiPeriod: 14, mfiOver: 75, mfiUnder: 25 });
    }
  }

  const ui = { view: 'chart', source: 'live', symbol: 'QQQUSDT', tfs: [5, 10, 20], ...json('nq2-ui', {}) };
  const saveUi = () => set('nq2-ui', ui);
  const names = { QQQUSDT: '나스닥', SPYUSDT: 'S&P 500' };
  const narrow = matchMedia('(max-width:760px),(max-width:950px) and (max-height:500px)');

  function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 3500); }
  function press(root, attr, test) { for (const b of root.children) b.setAttribute('aria-pressed', String(test(b.dataset[attr]))); }
  function download(name, text, type) { const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000); }

  // ---------- 차트 보드 ----------
  const frames = new Map();
  // 폰에서는 패널 안쪽 여백과 최소 높이도 달라진다(css/chart.css의 .phone).
  function markPhone(f) { const mark = () => f.contentDocument?.documentElement.classList.toggle('phone', narrow.matches); mark(); f.onload = mark; }
  const visibleFrames = () => [...frames.values()].filter(f => !f.hidden);
  const post = (f, m) => f.contentWindow?.postMessage(m, location.origin === 'null' ? '*' : location.origin);
  const broadcast = (m, except) => { for (const f of frames.values()) if (f !== except) post(f, m); };

  function layout() {
    const symbols = ui.symbol === 'both' ? ['QQQUSDT', 'SPYUSDT'] : [ui.symbol], tfs = [5, 10, 20].filter(t => ui.tfs.includes(t));
    const wanted = symbols.flatMap(s => (narrow.matches ? tfs.slice(0, 1) : tfs).map(tf => `${ui.source}-${s}-${tf}`));
    for (const [key, f] of frames) f.hidden = !wanted.includes(key);
    for (const key of wanted) {
      let f = frames.get(key);
      if (!f) {
        const [source, symbol, tf] = key.split('-'); f = document.createElement('iframe');
        f.title = `${names[symbol]} ${tf}분`; f.src = `chart.html?symbol=${symbol}&tf=${tf}&source=${source}`; f.dataset.tf = tf;
        frames.set(key, f); $('board').append(f);
      }
      f.style.order = String(wanted.indexOf(key)); markPhone(f);
    }
    $('board').style.setProperty('--cols', narrow.matches ? 1 : tfs.length === 1 ? symbols.length : tfs.length);
    press($('symbolSeg'), 'symbol', v => v === ui.symbol); press($('tfSeg'), 'tf', v => (narrow.matches ? tfs[0] === +v : ui.tfs.includes(+v))); press($('sourceSeg'), 'source', v => v === ui.source);
    // 거래량이 필요한 지표는 엑셀 자료에서 고를 수 없다.
    for (const b of $('chips').children) if (['mfi', 'trade-flow'].includes(b.dataset.chart)) b.hidden = ui.source === 'excel';
    $('symbolPick').value = ui.symbol; showConnection();
  }
  $('symbolPick').onchange = e => { ui.symbol = e.target.value; saveUi(); layout(); };
  $('symbolSeg').onclick = e => { const v = e.target.dataset.symbol; if (v) { ui.symbol = v; saveUi(); layout(); } };
  $('tfSeg').onclick = e => {
    const v = +e.target.dataset.tf; if (!v) return;
    if (narrow.matches) ui.tfs = [v]; else { const next = ui.tfs.includes(v) ? ui.tfs.filter(t => t !== v) : [...ui.tfs, v]; if (!next.length) return; ui.tfs = next; }
    saveUi(); layout();
  };
  $('sourceSeg').onclick = e => { const v = e.target.dataset.source; if (v && v !== ui.source) { ui.source = v; saveUi(); layout(); if (ui.view !== 'chart') route(); } };
  // ---------- 폰: 한 줄 메뉴 + 더보기 ----------
  const top = document.querySelector('.top'), actions = document.querySelector('.actions');
  function more(open) { $('morePanel').hidden = $('moreBack').hidden = !open; $('more').setAttribute('aria-expanded', String(open)); }
  function arrange() {
    more(false);
    if (narrow.matches) { top.insertBefore($('tfSeg'), $('more')); $('morePanel').append($('sourceSeg'), $('connection'), $('chips'), actions, $('openSettings')); }
    else { $('chartBar').append($('tfSeg'), $('chips'), actions); $('views').after($('sourceSeg'), $('connection'), $('openSettings')); }
  }
  for (const a of $('views').children) $('viewPick').add(new Option(a.textContent, a.hash));
  $('viewPick').onchange = e => { location.hash = e.target.value; };
  $('more').onclick = () => more($('morePanel').hidden); $('moreBack').onclick = () => more(false);
  addEventListener('keydown', e => { if (e.key === 'Escape') more(false); });
  $('morePanel').addEventListener('click', e => { if (e.target.closest('.actions, #openSettings, #sourceSeg')) more(false); });
  arrange(); narrow.addEventListener('change', () => { arrange(); layout(); route(); });

  // ---------- 다른 화면 ----------
  const pages = { pattern: 'pages/pattern.html', game: 'pages/game.html', history: 'pages/history.html', smi: 'pages/smi.html', predict: 'pages/predict.html', lab: 'pages/lab.html' };
  const sourced = new Set(['pattern', 'game', 'predict', 'lab']); let pageFrames = new Map();
  function route() {
    const view = location.hash.slice(1); ui.view = pages[view] ? view : 'chart'; saveUi();
    for (const a of $('views').children) { if (a.hash === '#' + ui.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    const chart = ui.view === 'chart'; $('board').hidden = $('chartBar').hidden = !chart; $('page').hidden = chart; more(false); $('viewPick').value = '#' + ui.view;
    $('symbolPick').hidden = $('tfSeg').hidden = $('chips').hidden = actions.hidden = !chart;
    $('sourceSeg').hidden = !chart && !sourced.has(ui.view);
    if (chart) { layout(); return; }
    press($('sourceSeg'), 'source', v => v === ui.source);
    const key = sourced.has(ui.view) ? ui.view + '-' + ui.source : ui.view;
    for (const [k, f] of pageFrames) f.hidden = k !== key;
    if (!pageFrames.has(key)) { const f = document.createElement('iframe'); f.title = [...$('views').children].find(a => a.hash === '#' + ui.view)?.textContent || ''; f.src = pages[ui.view] + '?source=' + ui.source; pageFrames.set(key, f); $('page').append(f); }
    else if (ui.view === 'history') pageFrames.get(key).contentWindow?.dispatchEvent(new Event('focus'));
    showConnection();
  }
  addEventListener('hashchange', route);

  // ---------- 연결 상태 ----------
  function showConnection() {
    const el = $('connection'), usesLive = ui.source === 'live' || (ui.view !== 'chart' && !sourced.has(ui.view));
    $('more').dataset.level = '';
    if (!usesLive) { el.dataset.level = ''; el.textContent = '저장된 엑셀 데이터'; return; }
    const list = ['QQQUSDT', 'SPYUSDT'].map(s => Hub.status(s)).filter(Boolean), worst = list.find(s => s.level === 'error') || list.find(s => s.level === 'wait') || list[0];
    if (!worst) { el.textContent = '연결 준비 중'; return; }
    el.dataset.level = $('more').dataset.level = worst.level; el.title = worst.text;
    el.textContent = worst.level === 'live' ? '실시간 ' + new Date(Math.max(...list.map(s => s.at))).toLocaleTimeString('ko-KR', { hour12: false }) : worst.text;
  }
  Hub.onStatus(showConnection);

  // ---------- 지표 표시/숨김 ----------
  const HIDE = 'spy-dashboard-chart-visibility-v1', charts = [['gap', 'SMI'], ['smi-sum', 'SMI 합산'], ['ema-gap', 'EMA 차이'], ['rsi', 'RSI'], ['trade-flow', '델타·CVD']];
  function drawChips() { const h = json(HIDE, {}); for (const b of $('chips').children) b.setAttribute('aria-pressed', String(h[b.dataset.chart] !== true)); }
  for (const [id, label] of charts) { const b = document.createElement('button'); b.type = 'button'; b.dataset.chart = id; b.textContent = label; $('chips').append(b); }
  $('chips').onclick = e => { const chart = e.target.dataset.chart; if (!chart) return; const h = json(HIDE, {}); h[chart] = h[chart] !== true; set(HIDE, h); broadcast({ type: 'linked-chart-visibility', chart, hidden: h[chart] }); drawChips(); };

  // ---------- 공통 설정 ----------
  const lines = [['price', '가격선', '#174f9e', 0], ['superFast', '초단기', '#ec8200', 0], ['fast', '단기', '#ffd166', 1], ['mid', '중기', '#ff7777', 4], ['slow', '장기', '#bd8cff', 4], ['ultra', '초장기', '#15965f', 1.5], ['max', '초초장기', '#b235a0', 0]];
  const styles = { ...Object.fromEntries(lines.flatMap(([k, , c, w]) => [[k + 'Color', c], [k + 'Width', w]])), ...json('spy-copy-price-line-style', {}) };
  const middle = { position: 60, data: 85, ...json('spy-middle-segment-v1', {}) };
  const num = (k, d) => { const v = get(k); return v !== null && Number.isFinite(+v) ? +v : d; };
  const themes = { ivory: ['아이보리', '#f4f0e6', '#fffdf7', '#3b3a35', '#6b665c', '#d8d0c0', '#e2e8ea'], cream: ['크림', '#f7f1df', '#fffaf0', '#403a30', '#746b5d', '#ded3bc', '#e6e0d2'], vanilla: ['바닐라', '#fff8dc', '#fffdf0', '#403b2d', '#776e5b', '#e7d9ad', '#eee4bf'], pearl: ['펄 화이트', '#f3f4f0', '#fcfcf8', '#343936', '#68706b', '#d1d7d1', '#e1e7e3'], sand: ['샌드 아이보리', '#efe7d4', '#faf4e7', '#403a31', '#74695b', '#d8c8ab', '#e4d8c1'] };
  function theme(id) { const t = themes[id] || themes.ivory; ['page', 'panel', 'text', 'muted', 'border', 'button'].forEach((k, i) => document.documentElement.style.setProperty('--tone-' + k, t[i + 1])); $('theme').value = themes[id] ? id : 'ivory'; }
  for (const [id, [label]] of Object.entries(themes)) $('theme').add(new Option(label, id));
  theme(get('spy-dashboard-theme-v2'));
  $('theme').onchange = e => { theme(e.target.value); set('spy-dashboard-theme-v2', e.target.value); broadcast({ type: 'linked-theme-palette', theme: e.target.value }); };
  $('priceMode').value = get('spy-price-chart-mode-common') === 'line' ? 'line' : 'candle';
  $('priceMode').onchange = e => {
    set('spy-price-chart-mode-common', e.target.value);
    if (e.target.value === 'line' && !(Number(styles.priceWidth) > 0)) { styles.priceWidth = 2; $('w-price').value = 2; saveStyles(); } // 굵기 0이면 선이 보이지 않는다
    broadcast({ type: 'linked-price-chart-mode', mode: e.target.value });
  };
  function saveStyles() { set('spy-copy-price-line-style', styles); broadcast({ type: 'linked-price-style', styles }); }
  for (const [k, label] of lines) {
    const row = document.createElement('div'); row.className = 'row'; row.innerHTML = `<span>${label}</span><span class="pair"><input type="color" id="c-${k}" aria-label="${label} 색"><input type="number" id="w-${k}" min="0" max="5" step="0.5" aria-label="${label} 굵기"></span>`; $('lineStyles').append(row);
    $('c-' + k).value = styles[k + 'Color']; $('w-' + k).value = styles[k + 'Width'];
    $('c-' + k).oninput = e => { styles[k + 'Color'] = e.target.value; saveStyles(); };
    $('w-' + k).onchange = e => { e.target.value = styles[k + 'Width'] = Math.max(0, Math.min(5, Number(e.target.value) || 0)); saveStyles(); };
  }
  function numeric(id, value, apply) { const el = $(id); el.value = value; el.onchange = () => { el.value = Number.isFinite(parseFloat(el.value)) ? clamp(el.value, +el.min, +el.max) : value; value = +el.value; apply(value); }; }
  numeric('visibleBars', num('spy-initial-visible-bars-v1', 300), v => { set('spy-initial-visible-bars-v1', String(v)); broadcast({ type: 'visible-bars-setting', count: v }); });
  numeric('rightMargin', num('spy-chart-right-margin-v1', 10), v => { set('spy-chart-right-margin-v1', String(v)); broadcast({ type: 'chart-right-margin', value: v }); });
  numeric('zoomBoundary', num('spy-zoom-boundary-v1', 80), v => { set('spy-zoom-boundary-v1', String(v)); broadcast({ type: 'zoom-boundary', value: v }); });
  numeric('pastRatio', num('spy-past-data-ratio-v1', 94), v => { set('spy-past-data-ratio-v1', String(v)); broadcast({ type: 'past-data-ratio', value: v }); });
  const saveMiddle = () => { set('spy-middle-segment-v1', middle); broadcast({ type: 'middle-segment-settings', ...middle }); };
  numeric('middlePosition', middle.position, v => { middle.position = v; saveMiddle(); }); numeric('middleData', middle.data, v => { middle.data = v; saveMiddle(); });
  // 저장값이 없던 항목도 화면에 보이는 값과 같게 맞춘다.
  for (const [k, v] of [['spy-initial-visible-bars-v1', '300'], ['spy-chart-right-margin-v1', '10'], ['spy-zoom-boundary-v1', '80'], ['spy-past-data-ratio-v1', '94'], ['spy-middle-segment-v1', middle], ['spy-copy-price-line-style', styles]]) if (get(k) === null) set(k, v);

  const COMP = 'spy-chart-compression-enabled-v1';
  function drawCompression() { const on = get(COMP) !== '0'; $('compression').textContent = on ? '압축 끄기' : '압축 켜기'; }
  $('compression').onclick = () => { const on = get(COMP) === '0'; set(COMP, on ? '1' : '0'); broadcast({ type: 'linked-compression-toggle', enabled: on }); drawCompression(); };
  $('latest').onclick = () => broadcast({ type: 'go-latest' });
  $('refresh').onclick = () => { Hub.refresh(); toast('최신 데이터를 다시 받습니다.'); };

  const drawer = open => { $('drawer').hidden = !open; $('openSettings').setAttribute('aria-expanded', String(open)); if (open) $('closeSettings').focus(); else $('openSettings').focus(); };
  $('openSettings').onclick = () => drawer($('drawer').hidden); $('closeSettings').onclick = () => drawer(false);
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('drawer').hidden) drawer(false); });

  // ---------- 랜덤 시점: 보이는 차트에 공통으로 있는 4일 구간 ----------
  let job = null;
  $('random').onclick = () => { const list = visibleFrames(); if (job || !list.length) return; job = { id: String(Math.random()), list, got: new Map(), timer: setTimeout(() => { job = null; toast('아직 데이터를 읽는 중입니다. 잠시 후 다시 눌러 주세요.'); }, 5000) }; for (const f of list) post(f, { type: 'random-chart-range-request', requestId: job.id }); };
  function randomReply(f, times) {
    job.got.set(f, times); if (job.got.size < job.list.length) return;
    clearTimeout(job.timer); const all = [...job.got.values()]; job = null; if (all.some(t => !t.length)) return toast('데이터가 준비된 후 다시 눌러 주세요.');
    const sets = all.slice(1).map(t => new Set(t)), span = 4 * 86400000, first = Math.max(...all.map(t => t[0]));
    const ok = all[0].filter(t => { const h = ((t + 32400000) % 86400000) / 3600000; return t - span >= first && h >= 5 && h < 19 && sets.every(s => s.has(t)); });
    if (!ok.length) return toast('이동할 수 있는 공통 구간이 없습니다.');
    const endTime = ok[Math.floor(Math.random() * ok.length)]; for (const f of visibleFrames()) post(f, { type: 'linked-chart-view', startTime: endTime - span, endTime });
  }

  // ---------- 패널 사이 연동 ----------
  const relay = new Set(['linked-chart-pointer', 'linked-chart-view', 'linked-price-marker', 'linked-chart-card-order', 'linked-scroll']), byTf = new Set(['linked-chart-settings', 'dual-wr-smi-settings', 'mfi-settings']);
  addEventListener('message', e => {
    const f = [...frames.values()].find(x => x.contentWindow === e.source), m = e.data; if (!f || !m) return;
    if (relay.has(m.type)) { for (const x of visibleFrames()) if (x !== f) post(x, m); }
    else if (byTf.has(m.type)) { for (const x of frames.values()) if (x !== f && x.dataset.tf === String(m.tf)) post(x, m); }
    else if (m.type === 'linked-chart-visibility') { broadcast(m, f); drawChips(); }
    else if (m.type === 'random-chart-range-response') { if (job && m.requestId === job.id) randomReply(f, m.times); }
    else if (m.type === 'frame-ready') post(f, { type: 'linked-price-style', styles });
  });

  // ---------- CSV ----------
  $('exportCsv').onclick = async () => { let n = 0; for (const f of visibleFrames()) { try { const r = await f.contentWindow.exportDisplayedRawData(true); if (!r.rows) continue; download(r.name, r.csv, 'text/csv;charset=utf-8'); n++; await new Promise(r => setTimeout(r, 400)); } catch (e) { console.error(e); } } toast(n ? `CSV ${n}개를 저장했습니다.` : '저장할 차트가 없습니다. 차트 화면에서 다시 눌러 주세요.'); };

  // ---------- 돋보기와 설정 저장 ----------
  $('chartLens').checked = get('spy-chart-lens-v1') !== 'false';
  $('chartLens').onchange = () => {
    const enabled = $('chartLens').checked;
    set('spy-chart-lens-v1', String(enabled));
    broadcast({ type: 'chart-lens-setting', enabled });
  };
  const rsiMarginKey = 'spy-rsi-margin-v1';
  const readRsiMargin = () => { const n = Number(get(rsiMarginKey)); return Number.isFinite(n) ? Math.max(0, Math.min(19.9, n)) : 0; };
  $('rsiMargin').value = readRsiMargin();
  addEventListener('storage', e => { if (e.key === rsiMarginKey) $('rsiMargin').value = readRsiMargin(); });
  $('rsiMargin').oninput = () => {
    const raw = $('rsiMargin').value.trim(), n = Number(raw);
    if (raw && Number.isFinite(n) && n >= 0 && n <= 19.9) set(rsiMarginKey, String(n));
  };
  $('rsiMargin').onchange = () => {
    const raw = $('rsiMargin').value.trim(), n = Number(raw);
    const margin = raw && Number.isFinite(n) ? Math.max(0, Math.min(19.9, Math.round(n * 10) / 10)) : 0;
    $('rsiMargin').value = margin;
    set(rsiMarginKey, String(margin));
  };
  const rsiSmoothKey = 'spy-rsi-smooth-v1';
  const readRsiSmooth = () => { const n = Number(get(rsiSmoothKey)); return Number.isInteger(n) && n >= 1 && n <= 50 ? n : 1; };
  $('rsiSmooth').value = readRsiSmooth();
  addEventListener('storage', e => { if (e.key === rsiSmoothKey) $('rsiSmooth').value = readRsiSmooth(); });
  $('rsiSmooth').oninput = () => { const n = Number($('rsiSmooth').value); if (Number.isInteger(n) && n >= 1 && n <= 50) set(rsiSmoothKey, String(n)); };
  $('rsiSmooth').onchange = () => { const n = Number($('rsiSmooth').value); $('rsiSmooth').value = Number.isFinite(n) ? Math.max(1, Math.min(50, Math.round(n))) : 1; set(rsiSmoothKey, $('rsiSmooth').value); };
  $('saveSettings').onclick = () => {
    saveFailed = false;
    $('chartLens').onchange();
    $('rsiMargin').onchange();
    $('rsiSmooth').onchange();
    for (const id of ['visibleBars', 'rightMargin', 'zoomBoundary', 'pastRatio', 'middlePosition', 'middleData']) $(id).dispatchEvent(new Event('change'));
    set('spy-dashboard-theme-v2', $('theme').value);
    set('spy-price-chart-mode-common', $('priceMode').value);
    set('spy-copy-half-hour-voice', String($('voice').checked));
    for (const [k] of lines) { $('c-' + k).dispatchEvent(new Event('input')); $('w-' + k).dispatchEvent(new Event('change')); }
    toast(saveFailed ? '설정을 저장하지 못했습니다. 브라우저 저장 공간을 확인해 주세요.' : '설정을 이 브라우저에 저장했습니다.');
  };
  // ---------- 음성 알림 ----------
  $('voice').checked = get('spy-copy-half-hour-voice') === 'true'; $('voice').onchange = e => set('spy-copy-half-hour-voice', String(e.target.checked));
  function speak(text) { if (!window.speechSynthesis) return toast('이 브라우저는 음성을 지원하지 않습니다.'); speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'ko-KR'; speechSynthesis.speak(u); }
  $('voiceTest').onclick = () => speak('30분봉 마감 1분 전입니다'); let spoken = '';
  setInterval(() => { if (!$('voice').checked) return; const now = Date.now(), end = Math.ceil(now / 1800000) * 1800000, min = Math.ceil((end - now) / 60000), key = end + ':' + min; if ((min === 1 || min === 2) && key !== spoken) { spoken = key; speak(`30분봉 마감 ${min}분 전입니다`); } }, 5000);

  // ---------- 백업 ----------
  const backupKey = k => /^(spy-(?!history-incomplete)|dual-wr-smi-(?!binance-backoff)|smi-slider-|trade-simulation-|nq2-)/.test(k), histories = ['trade-simulation-v1-history', 'trade-simulation-excel-v2-history'];
  $('backup').onclick = () => { const settings = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (backupKey(k)) settings[k] = localStorage.getItem(k); } download('차트-백업-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify({ format: 'nasdaq-chart-backup', version: 2, settings }, null, 1), 'application/json'); };
  $('restore').onclick = () => $('restoreFile').click();
  $('restoreFile').onchange = async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try {
      const d = JSON.parse(await file.text()); if (!['nasdaq-chart-backup', 'spy-qqq-dashboard-settings'].includes(d.format) || !d.settings || typeof d.settings !== 'object') throw Error('이 페이지에서 만든 백업 파일이 아닙니다.');
      const entries = Object.entries(d.settings).filter(([k, v]) => backupKey(k) && typeof v === 'string');
      if (!confirm(`설정 ${entries.length}개를 불러옵니다. 현재 차트 설정은 바뀌고, 게임 기록은 합쳐집니다. 계속할까요?`)) return;
      for (const [k, v] of entries) {
        if (!histories.includes(k)) { localStorage.setItem(k, v); continue; }
        const merged = new Map([...json(k, []), ...JSON.parse(v)].map(r => [(r.startedAt || '') + ':' + r.start + ':' + r.cursorTime, r])); localStorage.setItem(k, JSON.stringify([...merged.values()].slice(-100)));
      }
      location.reload();
    } catch (err) { toast('불러오지 못했습니다: ' + err.message); }
  };

  drawChips(); drawCompression(); if (!location.hash && ui.view !== 'chart' && pages[ui.view]) location.hash = ui.view; route();
})();
