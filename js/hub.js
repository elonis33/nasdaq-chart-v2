'use strict';
// 데이터 허브: 종목별 5분봉을 한 번만 받아 모든 화면이 함께 쓴다.
// 순서: 저장 파일(data/*.json.gz) → 이 브라우저에 저장된 이후 봉 → 바이낸스에서 빈 구간 → 웹소켓 1개로 실시간
(() => {
  try {
    if (window.parent !== window && window.parent.Hub) { window.Hub = window.parent.Hub; document.documentElement.classList.add('in-shell'); return; }
  } catch { /* 다른 출처의 페이지 안에서 열린 경우 */ }

  const M5 = 300000, REST = 'https://fapi.binance.com/fapi/v1/klines?';
  const STREAM = 'wss://fstream.binance.com/market/stream?streams=';
  const DATA = new URL('../data/', document.currentScript.src).href, DATA_VERSION = '202701021119';
  const LOCK_KEY = 'dual-wr-smi-binance-backoff', DAILY_KEY = 'dual-daily-ema-v1-';
  const states = new Map(), excelCache = new Map(), sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---------- 저장 파일 ----------
  async function readPacked(name) {
    const r = await fetch(DATA + name + '.json.gz?v=' + DATA_VERSION);
    if (!r.ok) throw Error(name + ' 저장 데이터 HTTP ' + r.status);
    let bytes = new Uint8Array(await r.arrayBuffer()), text;
    if (bytes[0] === 0x1f && bytes[1] === 0x8b)
      text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    else text = new TextDecoder().decode(bytes); // 서버가 이미 압축을 푼 경우
    const cols = JSON.parse(text).columns.map(({ d, s, m }) => {
      const out = new Float64Array(d.length);
      for (let i = 0, n = 0; i < d.length; i++) out[i] = (n += d[i]) / s * m;
      return out;
    });
    const [t, o, h, l, c, v, b] = cols, rows = new Array(t.length);
    for (let i = 0; i < t.length; i++) rows[i] = { time: t[i], open: o[i], high: h[i], low: l[i], close: c[i], volume: v ? v[i] : null, takerBuy: b ? b[i] : null, closed: true };
    return rows;
  }

  // ---------- 브라우저 저장소 ----------
  function db() {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open('nasdaq-chart-v2', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('tail');
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
  }
  async function tailRead(symbol) {
    try {
      const d = await db();
      return await new Promise(resolve => {
        const q = d.transaction('tail').objectStore('tail').get(symbol);
        q.onsuccess = () => { d.close(); resolve(q.result || []); }; q.onerror = () => { d.close(); resolve([]); };
      });
    } catch { return []; }
  }
  async function tailWrite(st) {
    try {
      const d = await db(), rows = st.raw.slice(lowerBound(st.raw, st.snapshotEnd)).filter(b => b.closed);
      const tx = d.transaction('tail', 'readwrite'); tx.objectStore('tail').put(rows, st.symbol);
      tx.oncomplete = tx.onerror = tx.onabort = () => d.close();
    } catch (e) { console.warn('최근 봉 저장 실패', e); }
  }

  // ---------- 바이낸스 ----------
  const lockUntil = () => { try { return Number(localStorage.getItem(LOCK_KEY)) || 0; } catch { return 0; } };
  async function klines(params) {
    if (Date.now() < lockUntil()) throw Error('바이낸스 요청 제한 · ' + new Date(lockUntil()).toLocaleTimeString('ko-KR') + ' 이후 재시도');
    const r = await fetch(REST + new URLSearchParams(params), { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (r.status === 418 || r.status === 429) {
      const body = await r.text().catch(() => ''), banned = body.match(/until\s+(\d{13})/i);
      const until = Math.max(Date.now() + (Number(r.headers.get('Retry-After')) || 900) * 1000, banned ? Number(banned[1]) : 0);
      try { localStorage.setItem(LOCK_KEY, String(until)); } catch {}
      throw Error('바이낸스 요청 제한 (HTTP ' + r.status + ')');
    }
    if (!r.ok) throw Error('바이낸스 HTTP ' + r.status);
    return r.json();
  }
  const fromRest = k => ({ time: +k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], takerBuy: +k[9], closed: +k[6] < Date.now() });

  // ---------- 봉 배열 ----------
  function lowerBound(rows, t) { let l = 0, r = rows.length; while (l < r) { const m = (l + r) >> 1; if (rows[m].time < t) l = m + 1; else r = m; } return l; }
  function upsert(raw, b) {
    const last = raw.at(-1);
    if (!last || b.time > last.time) { raw.push(b); return; }
    const i = lowerBound(raw, b.time);
    if (raw[i]?.time === b.time) raw[i] = b; else raw.splice(i, 0, b);
  }
  // 정렬된 5분봉을 10분·20분봉으로 합친다. 중간이 빈 묶음은 버리고, 진행 중인 묶음만 일부 봉으로 표시한다.
  function aggregate(raw, tf, from = 0) {
    if (tf === 5) return raw.slice(from);
    const span = tf * 60000, need = tf / 5, now = Date.now(), active = Math.floor(now / span) * span, out = [];
    for (let i = from; i < raw.length;) {
      const t = Math.floor(raw[i].time / span) * span; let j = i;
      while (j < raw.length && raw[j].time < t + span) j++;
      const n = j - i; let ok = n === need || t === active;
      for (let k = 0; ok && k < n; k++) if (raw[i + k].time !== t + k * M5) ok = false;
      if (ok) {
        const x = { time: t, open: raw[i].open, high: -Infinity, low: Infinity, close: raw[j - 1].close, volume: 0, takerBuy: 0, closed: n === need && now >= t + span };
        for (let k = i; k < j; k++) {
          const b = raw[k];
          if (b.high > x.high) x.high = b.high; if (b.low < x.low) x.low = b.low;
          x.volume = x.volume === null || !Number.isFinite(b.volume) ? null : x.volume + b.volume;
          x.takerBuy = x.takerBuy === null || !Number.isFinite(b.takerBuy) ? null : x.takerBuy + b.takerBuy;
          if (!b.closed) x.closed = false;
        }
        out.push(x);
      }
      i = j;
    }
    return out;
  }

  // ---------- 종목 상태 ----------
  function send(st, msg) { for (const fn of [...st.subs]) try { fn(msg); } catch (e) { console.error(e); st.subs.delete(fn); } }
  const statusSubs = new Set();
  function setStatus(st, level, text) {
    st.status = { symbol: st.symbol, level, text, at: Date.now() };
    for (const fn of [...statusSubs]) try { fn(st.status); } catch { statusSubs.delete(fn); }
  }
  function getState(symbol) {
    if (!states.has(symbol)) states.set(symbol, { symbol, raw: [], subs: new Set(), pending: [], busy: false, dirty: Infinity, timer: 0, snapshotEnd: 0, retry: 0, ready: null, status: null });
    const st = states.get(symbol);
    st.ready ||= start(st);
    return st;
  }
  async function start(st) {
    setStatus(st, 'wait', '저장 데이터 여는 중');
    const [snapshot, tail] = await Promise.all([readPacked(st.symbol).catch(e => { console.warn(e); return []; }), tailRead(st.symbol)]);
    st.raw = snapshot; st.snapshotEnd = snapshot.at(-1)?.time ?? 0;
    // 저장 파일 끝과 이어지는 경우에만 사용한다(중간이 비면 거래소에서 다시 받는다).
    for (const b of tail) { const last = st.raw.at(-1); if (last && b.time > last.time + M5) break; if (last) upsert(st.raw, b); }
    openStream();
    const first = catchUp(st);
    if (!st.raw.length) await first;
    if (!st.raw.length) { st.ready = null; throw Error(st.status?.text || '데이터를 불러오지 못했습니다'); }
  }
  async function catchUp(st) {
    if (st.busy) return; st.busy = true;
    try {
      let cursor = st.raw.at(-1)?.time ?? 0, changed = Infinity;
      for (;;) {
        const rows = (await klines({ symbol: st.symbol, interval: '5m', startTime: cursor, limit: 1500 })).map(fromRest);
        for (const b of rows) { upsert(st.raw, b); changed = Math.min(changed, b.time); }
        if (rows.length < 1500) break;
        cursor = rows.at(-1).time + M5; setStatus(st, 'wait', '최근 봉 보충 중'); await sleep(250);
      }
      for (const b of st.pending.splice(0)) { upsert(st.raw, b); changed = Math.min(changed, b.time); }
      st.retry = 0; tailWrite(st);
      if (changed < Infinity) send(st, { type: 'bars', from: changed });
      setStatus(st, 'live', '실시간');
    } catch (e) {
      setStatus(st, 'error', e.message);
      clearTimeout(st.retryTimer);
      st.retryTimer = setTimeout(() => catchUp(st), Math.max(lockUntil() - Date.now() + 5000, Math.min(120000, 10000 * 2 ** st.retry++)));
    } finally { st.busy = false; }
  }
  function live(st, b) {
    const last = st.raw.at(-1);
    if (st.busy || !last || b.time > last.time + M5) { const i = st.pending.findIndex(x => x.time === b.time); if (i < 0) st.pending.push(b); else st.pending[i] = b; if (!st.busy && !(st.status?.level === 'error')) catchUp(st); return; }
    upsert(st.raw, b); st.dirty = Math.min(st.dirty, b.time);
    if (b.closed) tailWrite(st);
    st.timer ||= setTimeout(() => { st.timer = 0; const from = st.dirty; st.dirty = Infinity; send(st, { type: 'bars', from }); setStatus(st, 'live', '실시간'); }, 1000);
  }

  // ---------- 웹소켓 1개 ----------
  let socket = null, socketKey = '', socketRetry = 0, socketTimer = 0, lastMessage = 0, opened = false;
  function openStream() {
    const key = [...states.keys()].sort().map(s => s.toLowerCase() + '@kline_5m').join('/');
    if (!key || (socket && socketKey === key && socket.readyState <= 1)) return;
    const old = socket, ws = socket = new WebSocket(STREAM + key); socketKey = key; lastMessage = Date.now(); old?.close();
    ws.onopen = () => { if (ws !== socket) return; socketRetry = 0; if (opened) for (const st of states.values()) catchUp(st); opened = true; };
    ws.onmessage = e => {
      if (ws !== socket) return; lastMessage = Date.now();
      let k; try { const m = JSON.parse(e.data); k = (m.data || m).k; } catch { return; }
      const st = k && states.get(k.s); if (!st) return;
      const b = { time: +k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, takerBuy: +k.V, closed: !!k.x };
      if ([b.time, b.open, b.high, b.low, b.close].every(Number.isFinite)) live(st, b);
    };
    ws.onclose = () => {
      if (ws !== socket) return; socket = null;
      for (const st of states.values()) setStatus(st, 'error', '실시간 연결 끊김 · 재연결 중');
      clearTimeout(socketTimer); socketTimer = setTimeout(openStream, Math.min(60000, 2000 * 2 ** socketRetry++) + Math.random() * 1000);
    };
  }
  // 절전 복귀 등으로 연결이 조용히 끊긴 경우를 감지한다.
  setInterval(() => { if (socket && Date.now() - lastMessage > 90000) { socketKey = ''; openStream(); } }, 30000);
  addEventListener('online', () => { socketKey = ''; if (states.size) openStream(); });

  // ---------- 일봉 ----------
  const dailyJobs = new Map();
  async function loadDaily(symbol) {
    try { const c = JSON.parse(localStorage.getItem(DAILY_KEY + symbol) || 'null'); if (c?.rows?.length && Date.now() - c.saved < 3600000) return c.rows; } catch {}
    const rows = (await klines({ symbol, interval: '1d', limit: 1000 })).map(x => ({ time: +x[0], close: +x[4] }));
    try { localStorage.setItem(DAILY_KEY + symbol, JSON.stringify({ rows, saved: Date.now() })); } catch {}
    return rows;
  }

  // ---------- 이 PC의 MFI·텔레그램 알림 서버(선택) ----------
  const alertSubs = new Set(); let alertTimer = 0;
  async function pollAlerts() {
    let wait = 300000; // 서버가 없으면 5분에 한 번만 확인
    try {
      const r = await fetch('http://127.0.0.1:3014/', { cache: 'no-store', signal: AbortSignal.timeout(2500) }), d = await r.json();
      if (Array.isArray(d.events)) { wait = 2000; for (const fn of [...alertSubs]) try { fn(d.events); } catch { alertSubs.delete(fn); } }
    } catch {}
    alertTimer = setTimeout(pollAlerts, wait);
  }

  window.Hub = {
    aggregate, lowerBound,
    // fn({type:'bars', from}) : from 시각 이후의 봉이 바뀌었다. 돌려주는 함수를 부르면 구독을 끝낸다.
    async subscribe(symbol, fn) { const st = getState(symbol); await st.ready; st.subs.add(fn); return () => st.subs.delete(fn); },
    async history(symbol) { const st = getState(symbol); await st.ready; return st.raw; },
    async fresh(symbol) { const st = getState(symbol); await st.ready; for (let i = 0; st.busy && i < 100; i++) await sleep(100); return st.raw; },
    raw: symbol => states.get(symbol)?.raw || [],
    status: symbol => states.get(symbol)?.status || null,
    onStatus(fn) { statusSubs.add(fn); for (const st of states.values()) if (st.status) fn(st.status); return () => statusSubs.delete(fn); },
    refresh() { for (const st of states.values()) catchUp(st); openStream(); },
    excel(symbol, tf) {
      const name = (symbol === 'QQQUSDT' ? 'NQ' : 'ES') + '_' + tf;
      if (!excelCache.has(name)) { const job = readPacked(name); excelCache.set(name, job); job.catch(() => excelCache.delete(name)); }
      return excelCache.get(name);
    },
    daily(symbol) { if (!dailyJobs.has(symbol)) { const job = loadDaily(symbol); dailyJobs.set(symbol, job); job.catch(() => {}).finally(() => dailyJobs.delete(symbol)); } return dailyJobs.get(symbol); },
    onAlerts(fn) { alertSubs.add(fn); if (!alertTimer) { alertTimer = 1; pollAlerts(); } return () => alertSubs.delete(fn); }
  };
})();
