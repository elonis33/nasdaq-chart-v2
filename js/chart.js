// 차트 패널 엔진. 지표 계산식은 v1과 같다.
// 전역 render/merge/drawPointers를 각 기능 블록이 감싸는 구조이므로 블록 순서를 바꾸지 않는다.

// ===== 기본 상태 =====
const query = new URLSearchParams(location.search),
  symbol = query.get('symbol') === 'SPYUSDT' ? 'SPYUSDT' : 'QQQUSDT',
  tf = [5, 10, 20].includes(+query.get('tf')) ? +query.get('tf') : 10,
  source = query.get('source') === 'excel' ? 'excel' : 'live',
  embedded = true,
  tfMs = tf * 60000,
  marketName = symbol === 'QQQUSDT' ? '나스닥' : 'S&P 500';
const bars = [],
  $ = (id) => document.getElementById(id),
  pc = $('price'),
  wc = $('will'),
  wrc = $('wratio'),
  slider = $('slider'),
  status = $('status'),
  tip = $('tooltip'),
  settingStorageKey = 'spy-dual-wr-smi-settings-' + symbol + '-' + tf,
  legacySettingStorageKey = 'spy-dual-wr-smi-settings-' + symbol;
document.body.dataset.source = source;
document.title = marketName + ' ' + tf + '분';
let viewCount = (() => {
    try {
      const n = Number(localStorage.getItem('spy-initial-visible-bars-v1'));
      return Number.isInteger(n) && n >= 30 && n <= 3000 ? n : 300;
    } catch {
      return 300;
    }
  })(),
  viewEnd = 0,
  superfast = 20,
  fast = 50,
  slow = 100,
  extra = 200,
  ultra = 300,
  maxema = 400,
  drag = null,
  pointer = null,
  calcCache = {};
window.chartCompressionEnabled = localStorage.getItem('spy-chart-compression-enabled-v1') !== '0';
window.priceChartMode = localStorage.getItem('spy-price-chart-mode-common') === 'line' ? 'line' : 'candle';
window.priceLineStyles = {
  maxColor: '#b235a0',
  maxWidth: 0,
  superFastColor: '#ec8200',
  superFastWidth: 0,
  fastColor: '#ffd166',
  fastWidth: 1,
  midColor: '#ff7777',
  midWidth: 4,
  slowColor: '#bd8cff',
  slowWidth: 4,
  ultraColor: '#15965f',
  ultraWidth: 1.5,
};
const kstParts = (t) => {
    const d = new Date(t + 9 * 3600000);
    return { day: d.getUTCDay(), hour: d.getUTCHours() };
  },
  isClosedWeekend = (t) => {
    const { day, hour } = kstParts(t);
    return (day === 6 && hour >= 7) || day === 0 || (day === 1 && hour < 7);
  };

// ===== 화면 좌표 =====
let chartRightPercent = 10;
try {
  const saved = localStorage.getItem('spy-chart-right-margin-v1');
  if (saved !== null) chartRightPercent = Math.max(0, Math.min(40, Number(saved) || 0));
} catch {}
function chartRight(width, left) {
  return 8 + (Math.max(0, width - left - 8) * (innerWidth < 430 ? Math.min(chartRightPercent, 6) : chartRightPercent)) / 100;
}
function publishStatus() {
  parent.postMessage({ type: 'linked-chart-status', symbol, tf, text: status.textContent.trim() }, '*');
}
function chartLeft() {
  return innerWidth < 430 ? 44 : 52;
}

// ===== 빈 봉 자리 =====
// 이웃한 두 봉의 시각 간격이 정확히 두 배(tfMs * 2)면 그 사이에 봉이 하나 빠진 것이다(예: 00:00 ET 봉).
// 저장 데이터는 그대로 두고, 화면 좌표에서만 빠진 봉 한 칸 폭의 빈자리를 둔다. 지표 계산에는 쓰지 않는다.
let gapCache = null;
function gapPrefix() {
  const last = bars.length ? bars[bars.length - 1].time : 0;
  if (gapCache && gapCache.len === bars.length && gapCache.last === last) return gapCache.prefix;
  const prefix = new Int32Array(bars.length);
  for (let k = 1; k < bars.length; k++) prefix[k] = prefix[k - 1] + (bars[k].time - bars[k - 1].time === tfMs * 2 ? 1 : 0);
  gapCache = { len: bars.length, last, prefix };
  return prefix;
}
function gapAfter(k) {
  return k >= 0 && k + 1 < bars.length && bars[k + 1].time - bars[k].time === tfMs * 2;
}
function slotSpan(v) {
  const p = gapPrefix(), base = p[v.a] ?? 0;
  return { p, base, span: v.b - v.a, total: Math.max(1, v.b - v.a + (p[v.b] ?? 0) - base) };
}
// view 안 상대 index i → 빈자리 단위 위치. 정수면 그 봉의 자리, 소수면 이웃 봉 사이를 같은 비율로 잇는다.
function slotD(i, v) {
  const { p, base, span } = slotSpan(v);
  if (i <= 0) return i;
  if (i >= span) return i + p[v.b] - base;
  const i0 = Math.floor(i), f = i - i0;
  const d0 = i0 + p[v.a + i0] - base;
  return f === 0 ? d0 : d0 + (1 + p[v.a + i0 + 1] - p[v.a + i0]) * f;
}
// view 안 상대 index → 가로 비율 q(0~1)
function slotQ(i, v) {
  return slotD(i, v) / slotSpan(v).total;
}
// 빈자리 단위 위치 → 가장 가까운 상대 index
function slotNearest(d, v) {
  const { p, base, span } = slotSpan(v);
  let lo = 0, hi = span;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (m + p[v.a + m] - base < d) lo = m + 1;
    else hi = m;
  }
  if (lo > 0 && d - (lo - 1 + p[v.a + lo - 1] - base) <= lo + p[v.a + lo] - base - d) return lo - 1;
  return lo;
}
// 화면 가로 비율 q(0~1) → 절대 봉 index. linear=true면 warp 압축을 풀지 않은 비율로 본다.
function indexFromQ(q, v, linear) {
  const { total } = slotSpan(v);
  return v.a + slotNearest((linear === true ? q : unwarp(q)) * total, v);
}
// 봉 i가 차지하는 칸의 좌우 픽셀
function slotCell(i, v, L, width) {
  const d = slotD(i, v), total = slotSpan(v).total;
  return [L + width * warp((d - 0.5) / total), L + width * warp((d + 0.5) / total)];
}

// ===== 연동 메시지 보내기 =====
function sendLinkedPointer(active, canvas, x, y) {
  const target = parent;
  if (!target) return;
  if (!active || !bars.length) {
    target.postMessage({ type: 'linked-chart-pointer', active: false }, '*');
    return;
  }
  const r = canvas.getBoundingClientRect(),
    v = view(),
    L = chartLeft(canvas),
    R = chartRight(r.width, L),
    barIndex = indexFromQ((x - r.left - L) / (r.width - L - R), v);
  target.postMessage(
    { type: 'linked-chart-pointer', active: true, time: bars[barIndex].time, chart: canvas.id, yRatio: Math.max(0, Math.min(1, (y - r.top) / r.height)) },
    '*',
  );
}
function nearestBar(t) {
  let l = 0,
    r = bars.length - 1;
  while (l < r) {
    const m = (l + r) >> 1;
    if (bars[m].time < t) l = m + 1;
    else r = m;
  }
  return l > 0 && Math.abs(bars[l - 1].time - t) < Math.abs(bars[l].time - t) ? l - 1 : l;
}
function publishView() {
  const target = parent;
  if (!target || !bars.length) return;
  const v = view();
  target.postMessage({ type: 'linked-chart-view', startTime: bars[v.a].time, endTime: bars[v.b].time }, '*');
}

// ===== 연동 메시지 받기 =====
addEventListener('message', (e) => {
  if (e.source !== parent) return;
  if (e.data?.type === 'linked-chart-view' && bars.length) {
    const a = nearestBar(e.data.startTime),
      b = nearestBar(e.data.endTime);
    viewCount = Math.max(1, b - a + 1);
    viewEnd = b;
    render();
    if (pointer) {
      const r = pointer.canvas.getBoundingClientRect(),
        v = view(),
        i = Math.max(v.a, Math.min(v.b, nearestBar(pointer.time ?? e.data.endTime)));
      pointer.x =
        r.left +
        chartLeft(pointer.canvas) +
        (r.width - chartLeft(pointer.canvas) - chartRight(r.width, chartLeft(pointer.canvas))) * warp(slotQ(i - v.a, v));
      drawPointers();
    }
    return;
  }
  if (e.data?.type !== 'linked-chart-pointer') return;
  if (!e.data.active) {
    pointer = null;
    drawPointers();
    return;
  }
  if (!bars.length) return;
  const canvas = $(e.data.chart);
  if (!canvas) return;
  const v = view(),
    i = Math.max(v.a, Math.min(v.b, nearestBar(e.data.time))),
    rect = canvas.getBoundingClientRect(),
    x = chartLeft(canvas) + (rect.width - chartLeft(canvas) - chartRight(rect.width, chartLeft(canvas))) * warp(slotQ(i - v.a, v)),
    y = rect.top + e.data.yRatio * rect.height;
  pointer = { canvas, x: rect.left + x, y, time: e.data.time, remote: true };
  drawPointers();
});

// ===== 지표 계산 =====
function ema(a, n) {
  let o = Array(a.length).fill(null),
    p = null,
    k = 2 / (n + 1);
  for (let i = 0; i < a.length; i++) {
    if (a[i] == null) continue;
    p = p == null ? a[i] : a[i] * k + p * (1 - k);
    o[i] = p;
  }
  return o;
}
function indicators() {
  const b = bars.at(-1),
    key = [bars.length, b?.time, b?.close, superfast, fast, slow, extra, ultra, maxema].join('|');
  if (calcCache.key === key) return calcCache;
  const close = bars.map((b) => b.close);
  return (calcCache = {
    key,
    close,
    eSuperFast: ema(close, superfast),
    eFast: fast ? ema(close, fast) : Array(close.length).fill(null),
    eMid: ema(close, slow),
    eSlow: ema(close, extra),
    eUltra: ema(close, ultra),
    eMax: ema(close, maxema),
  });
}

// ===== 그리기 공통 =====
function setup(canvas) {
  const r = canvas.getBoundingClientRect(),
    d = devicePixelRatio || 1,
    width = Math.max(1, Math.round(r.width * d)),
    height = Math.max(1, Math.round(r.height * d));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const c = canvas.getContext('2d');
  c.setTransform(d, 0, 0, d, 0, 0);
  return [c, r.width, r.height];
}
let zoomBoundary = 0.6;
try {
  const saved = localStorage.getItem('spy-zoom-boundary-v1');
  if (saved !== null && Number.isFinite(Number(saved))) zoomBoundary = Math.max(0.1, Math.min(0.9, Number(saved) / 100));
} catch {}
let pastDataRatio = 0.7;
try {
  const saved = localStorage.getItem('spy-past-data-ratio-v1');
  if (saved !== null && Number.isFinite(Number(saved))) pastDataRatio = Math.max(0.1, Math.min(0.99, Number(saved) / 100));
} catch {}
let middleDataRatio = 0.5,
  middlePosition = 0.35;
try {
  const saved = JSON.parse(localStorage.getItem('spy-middle-segment-v1') || 'null');
  if (saved) {
    if (Number.isFinite(saved.data)) middleDataRatio = Math.max(0.05, Math.min(0.95, saved.data / 100));
    if (Number.isFinite(saved.position)) middlePosition = Math.max(0.05, Math.min(0.95, saved.position / 100));
  }
} catch {}
function warp(q) {
  q = Math.max(0, Math.min(1, q));
  if (!window.chartCompressionEnabled) return q;
  const cut = pastDataRatio * middleDataRatio,
    screen = zoomBoundary * middlePosition;
  return q <= cut
    ? (q * screen) / cut
    : q <= pastDataRatio
      ? screen + ((q - cut) * (zoomBoundary - screen)) / (pastDataRatio - cut)
      : zoomBoundary + ((q - pastDataRatio) * (1 - zoomBoundary)) / (1 - pastDataRatio);
}
function unwarp(q) {
  q = Math.max(0, Math.min(1, q));
  if (!window.chartCompressionEnabled) return q;
  const cut = pastDataRatio * middleDataRatio,
    screen = zoomBoundary * middlePosition;
  return q <= screen
    ? (q * cut) / screen
    : q <= zoomBoundary
      ? cut + ((q - screen) * (pastDataRatio - cut)) / (zoomBoundary - screen)
      : pastDataRatio + ((q - zoomBoundary) * (1 - pastDataRatio)) / (1 - zoomBoundary);
}
function view() {
  viewEnd = Math.max(0, Math.min(viewEnd, Math.max(0, bars.length - 1)));
  return { a: Math.max(0, viewEnd - viewCount + 1), b: viewEnd };
}
function time(t) {
  const d = new Date(t),
    days = ['일', '월', '화', '수', '목', '금', '토'];
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}(${days[d.getDay()]})-${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function line(c, a, x, y, color, width = 1.6) {
  if (width <= 0) return;
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  a.forEach((v, i) => {
    if (v == null) return;
    i && a[i - 1] != null ? c.lineTo(x(i), y(v)) : c.moveTo(x(i), y(v));
  });
  c.stroke();
}
function timeAxisStep(span) {
  const choices = [1, 2, 3, 4, 6, 8, 12, 24],
    hours = Math.max(1, span / 3600000);
  return choices.find((n) => hours / n <= 7) || 24;
}
function drawTimeGrid(c, w, h, v, a, x, T, B) {
  const span = bars[v.b].time - bars[v.a].time,
    stepH = timeAxisStep(span),
    stepMs = stepH * 3600000,
    first = Math.ceil(bars[v.a].time / stepMs) * stepMs,
    last = bars[v.b].time;
  c.save();
  c.lineWidth = 1.25;
  c.strokeStyle = 'rgba(91,101,114,.38)';
  c.setLineDash([3, 4]);
  c.fillStyle = '#46515e';
  c.font = '10px system-ui';
  c.textAlign = 'center';
  let lastLabel = -99;
  for (let t = first; t <= last; t += stepMs) {
    const n = nearestBar(t),
      i = n - v.a;
    if (i < 0 || i >= a.length || Math.abs(bars[n].time - t) > tfMs) continue;
    const xx = x(i);
    c.beginPath();
    c.moveTo(xx, T);
    c.lineTo(xx, h - B);
    c.stroke();
    const d = new Date(t),
      label = `${String(d.getHours()).padStart(2, '0')}:00`;
    if (xx > w - 24) c.textAlign = 'right';
    else c.textAlign = 'center';
    if (xx - lastLabel >= 36) {
      c.fillText(label, xx, h - 5);
      lastLabel = xx;
    }
  }
  if (window.chartCompressionEnabled === false) {
    c.restore();
    return;
  }
  // 확대 구간 경계는 warp가 꺾이는 가로 비율 그대로에 그린다(빈자리와 무관).
  const x0 = x(0),
    xw = x(v.b - v.a) - x0,
    middle = x0 + xw * warp(pastDataRatio * middleDataRatio);
  c.setLineDash([3, 4]);
  c.lineWidth = 1.5;
  c.strokeStyle = '#7a62ad';
  c.beginPath();
  c.moveTo(middle, T);
  c.lineTo(middle, h - B);
  c.stroke();
  c.setLineDash([]);
  c.font = 'bold 10px system-ui';
  c.textAlign = 'left';
  c.fillStyle = '#62468f';
  if (c.canvas === pc) {
    c.textBaseline = 'top';
    [...'중간구간'].forEach((ch, i) => c.fillText(ch, Math.min(middle + 4, w - 12), T + 3 + i * 11));
  }
  const boundary = x0 + xw * warp(pastDataRatio);
  c.setLineDash([6, 4]);
  c.lineWidth = 2;
  c.strokeStyle = '#df5c10';
  c.beginPath();
  c.moveTo(boundary, T);
  c.lineTo(boundary, h - B);
  c.stroke();
  c.setLineDash([]);
  c.font = 'bold 10px system-ui';
  c.textAlign = 'left';
  c.fillStyle = '#a4430b';
  if (c.canvas === pc) {
    c.textBaseline = 'top';
    [...'확대시작'].forEach((ch, i) => c.fillText(ch, Math.min(boundary + 4, w - 12), T + 3 + i * 11));
  }
  c.restore();
}

// ===== 가격 차트 =====
function drawPrice() {
  const [c, w, h] = setup(pc);
  c.clearRect(0, 0, w, h);
  if (!bars.length) return;
  const v = view(),
    a = bars.slice(v.a, v.b + 1),
    ind = indicators(),
    e0 = ind.eSuperFast.slice(v.a, v.b + 1),
    e1 = ind.eFast.slice(v.a, v.b + 1),
    e2 = ind.eMid.slice(v.a, v.b + 1),
    e3 = ind.eSlow.slice(v.a, v.b + 1),
    e4 = ind.eUltra.slice(v.a, v.b + 1),
    e5 = ind.eMax.slice(v.a, v.b + 1),
    lo = Math.min(
      ...a.map((b) => b.low),
      ...e0.filter(Number.isFinite),
      ...e1.filter(Number.isFinite),
      ...e2.filter(Number.isFinite),
      ...e3.filter(Number.isFinite),
      ...e4.filter(Number.isFinite),
      ...e5.filter(Number.isFinite),
    ),
    hi = Math.max(
      ...a.map((b) => b.high),
      ...e0.filter(Number.isFinite),
      ...e1.filter(Number.isFinite),
      ...e2.filter(Number.isFinite),
      ...e3.filter(Number.isFinite),
      ...e4.filter(Number.isFinite),
      ...e5.filter(Number.isFinite),
    ),
    L = chartLeft(),
    R = chartRight(w, L),
    T = 14,
    B = 30,
    step = (w - L - R) / Math.max(1, a.length - 1),
    x = (i) => L + (w - L - R) * warp(slotQ(i, v)),
    y = (z) => T + ((hi - z) * (h - T - B)) / (hi - lo || 1),
    cw = Math.max(2, Math.min(11, step * 0.65));
  c.save();
  c.font = '10px system-ui';
  c.textAlign = 'right';
  c.textBaseline = 'middle';
  for (let k = 0; k <= 4; k++) {
    const p = lo + ((hi - lo) * k) / 4;
    c.strokeStyle = 'rgba(91,101,114,.14)';
    c.beginPath();
    c.moveTo(L, y(p));
    c.lineTo(w - R, y(p));
    c.stroke();
    c.fillStyle = '#5d6873';
    c.fillText(p >= 1000 ? p.toFixed(0) : p.toFixed(2), L - 6, y(p));
  }
  c.restore();
  if (window.priceChartMode === 'line')
    line(
      c,
      a.map((b) => b.close),
      x,
      y,
      priceLineStyles.priceColor || '#174f9e',
      priceLineStyles.priceWidth ?? 2,
    );
  line(c, e0, x, y, priceLineStyles.superFastColor, priceLineStyles.superFastWidth);
  line(c, e1, x, y, priceLineStyles.fastColor, priceLineStyles.fastWidth);
  line(c, e2, x, y, priceLineStyles.midColor, priceLineStyles.midWidth);
  line(c, e3, x, y, priceLineStyles.slowColor, priceLineStyles.slowWidth);
  line(c, e4, x, y, priceLineStyles.ultraColor, priceLineStyles.ultraWidth);
  line(c, e5, x, y, priceLineStyles.maxColor, priceLineStyles.maxWidth);
  // 캔들 폭은 빈자리를 건너뛴 이웃과의 보통 간격으로 정한다(빈자리 옆 봉이 두 배로 굵어지지 않게).
  const barSpace = (i) => {
    const right = i < a.length - 1 ? Math.abs(x(i + 1) - x(i)) / (gapAfter(v.a + i) ? 2 : 1) : 0,
      left = i > 0 ? Math.abs(x(i) - x(i - 1)) / (gapAfter(v.a + i - 1) ? 2 : 1) : 0;
    return right || left || step;
  };
  if (window.priceChartMode !== 'line')
    a.forEach((b, i) => {
      const X = x(i),
        o = y(b.open),
        cl = y(b.close),
        up = b.close >= b.open,
        cw = Math.max(1, Math.min(11, barSpace(i) * 0.65));
      c.strokeStyle = c.fillStyle = up ? '#d52b36' : '#2864d7';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(X, y(b.high));
      c.lineTo(X, y(b.low));
      c.stroke();
      c.fillRect(X - cw / 2, Math.min(o, cl), cw, Math.max(1, Math.abs(cl - o)));
    });
  c.strokeStyle = 'rgba(255,177,65,.95)';
  c.lineWidth = 2;
  for (let i = 1; i < a.length; i++)
    if (new Date(a[i].time).toDateString() !== new Date(a[i - 1].time).toDateString()) {
      c.beginPath();
      c.moveTo(x(i), T);
      c.lineTo(x(i), h - B);
      c.stroke();
      c.fillStyle = '#a86400';
      c.font = 'bold 10px system-ui';
      c.fillText(time(a[i].time).slice(0, 5), Math.min(x(i) + 3, w - 45), h - B + 12);
    }
  drawTimeGrid(c, w, h, v, a, x, T, B);
}

// ===== 전체 그리기 =====
let drawWill = () => {},
  drawWilliamsRatio = () => {};
function render() {
  if (!bars.length) return;
  const v = view();
  slider.min = String(Math.max(0, viewCount - 1));
  slider.max = String(Math.max(viewCount - 1, bars.length - 1));
  slider.value = String(viewEnd);
  drawPrice();
  drawWill();
  drawWilliamsRatio();
  if (drag) drawSelection();
}

// ===== 데이터 연결 =====
// rows 이후를 통째로 교체한다. 최신 위치를 보고 있을 때만 화면이 따라간다.
function merge(rows, from = 0) {
  const wasLatest = viewEnd >= bars.length - 2,
    oldTime = bars[viewEnd]?.time;
  while (bars.length && bars.at(-1).time >= from) bars.pop();
  for (const b of rows) bars.push(b);
  calcCache = {};
  gapCache = null;
  viewEnd = wasLatest || oldTime == null ? bars.length - 1 : nearestBar(oldTime);
  render();
}
function takeFromHub(from) {
  const raw = Hub.raw(symbol),
    start = Math.floor(from / tfMs) * tfMs,
    first = from ? Hub.lowerBound(raw, start) : 0;
  merge(
    Hub.aggregate(raw, tf, first).filter((b) => !isClosedWeekend(b.time)),
    from ? start : 0,
  );
}
async function load() {
  try {
    if (source === 'excel') {
      merge(await Hub.excel(symbol, tf));
      status.textContent = '엑셀 ' + bars.length.toLocaleString() + '봉';
    } else {
      const stop = await Hub.subscribe(symbol, (m) => {
        takeFromHub(m.from);
        status.textContent = '실시간 ' + time(Date.now());
      });
      addEventListener('pagehide', stop);
      takeFromHub(0);
      status.textContent = '저장 데이터 ' + bars.length.toLocaleString() + '봉';
    }
    document.body.classList.add('ready');
  } catch (e) {
    status.textContent = '데이터 오류: ' + e.message;
    console.error(e);
  }
  publishStatus();
}

// ===== 이동평균 설정 =====
const settingIds = ['superfast', 'fast', 'slow', 'extra', 'ultra', 'maxema'];
function savedSettings(sym) {
  try {
    return (
      JSON.parse(localStorage.getItem('spy-dual-wr-smi-settings-' + sym + '-' + tf) || localStorage.getItem('spy-dual-wr-smi-settings-' + sym) || 'null') || {}
    );
  } catch {
    return {};
  }
}
function readSettings() {
  const n = (id, d, min, max) => {
    const v = Math.floor(Number($(id).value));
    return Math.max(min, Math.min(max, Number.isFinite(v) && $(id).value !== '' ? v : d));
  };
  superfast = n('superfast', 20, 1, 3000);
  fast = $('fast').value === '' ? 0 : n('fast', 50, 0, 3000);
  slow = n('slow', 100, 2, 3000);
  extra = Math.max(slow + 1, n('extra', 200, 3, 3001));
  ultra = n('ultra', 300, 1, 3000);
  maxema = n('maxema', 400, 1, 3000);
  for (const [id, v] of Object.entries({ superfast, fast: fast || '', slow, extra, ultra, maxema })) $(id).value = String(v);
  calcCache = {};
  render();
}
function applySettings(values) {
  for (const id of settingIds) if (values[id] != null) $(id).value = String(values[id]);
  readSettings();
}
// 같은 시간봉의 두 종목에 함께 저장한다(v1의 연동 방식 유지, 저장 버튼 불필요).
for (const id of settingIds)
  $(id).addEventListener('change', () => {
    readSettings();
    const values = Object.fromEntries(settingIds.map((k) => [k, $(k).value]));
    for (const sym of ['QQQUSDT', 'SPYUSDT'])
      try {
        localStorage.setItem('spy-dual-wr-smi-settings-' + sym + '-' + tf, JSON.stringify({ ...savedSettings(sym), ...values }));
      } catch {}
    parent.postMessage({ type: 'linked-chart-settings', tf, settings: values }, '*');
  });
addEventListener('message', (e) => {
  if (e.source === parent && e.data?.type === 'linked-chart-settings' && e.data.tf === tf) applySettings(e.data.settings || {});
});
applySettings(savedSettings(symbol));

// ===== 마우스 조작 =====
slider.oninput = () => {
  viewEnd = +slider.value;
  render();
  publishView();
};
for (const canvas of [pc, wc, wrc]) {
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.deltaY > 0 ? -1 : 1) * Math.max(1, Math.floor(viewCount * 0.25))));
      render();
      publishView();
    },
    { passive: false },
  );
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    drag = { canvas, button: e.button, x: e.clientX, current: e.clientX };
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const d = Math.abs(e.clientX - drag.x);
    if (d > 20) {
      const old = viewCount,
        rect = drag.canvas.getBoundingClientRect(),
        center = indexFromQ((drag.x - rect.left - chartLeft(drag.canvas)) / Math.max(1, rect.width - chartLeft(drag.canvas) - chartRight(rect.width, chartLeft(drag.canvas))), view());
      if (drag.canvas === pc && drag.button === 0) {
        const v = view(),
          L = chartLeft(pc),
          width = Math.max(1, rect.width - L - chartRight(rect.width, L)),
          index = (x) => indexFromQ((x - rect.left - L) / width, v),
          a = index(drag.x),
          b = index(e.clientX);
        viewCount = Math.abs(b - a) + 1;
        viewEnd = Math.max(a, b);
      } else {
        viewCount = drag.button === 0 ? Math.max(30, Math.floor(old * 0.55)) : Math.min(bars.length, Math.ceil(old * 1.8));
        viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, center + Math.floor(viewCount / 2)));
      }
    }
    drag = null;
    render();
    if (d > 20) publishView();
  });
  canvas.addEventListener('pointerleave', () => {
    pointer = null;
    sendLinkedPointer(false);
    drawPointers();
  });
}
function drawSelection() {
  if (!drag) return;
  const r = drag.canvas.getBoundingClientRect(),
    d = devicePixelRatio || 1,
    c = drag.canvas.getContext('2d'),
    a = drag.x - r.left,
    b = drag.current - r.left,
    l = Math.min(a, b),
    w = Math.abs(a - b);
  c.setTransform(d, 0, 0, d, 0, 0);
  c.fillStyle = 'rgba(84,169,255,.16)';
  c.strokeStyle = 'rgba(130,195,255,.95)';
  c.lineWidth = 1.3;
  c.setLineDash([5, 3]);
  c.fillRect(l, 0, w, r.height);
  c.strokeRect(l + 0.5, 0.5, Math.max(1, w - 1), r.height - 1);
  c.setLineDash([]);
}

// ===== 십자선 =====
// 캔버스를 다시 그리지 않고 얇은 선 요소만 움직인다.
const crossLines = new Map();
function crossLine(canvas, cls) {
  const key = canvas.id + cls;
  let el = crossLines.get(key);
  if (!el) {
    el = document.createElement('i');
    el.className = 'cross ' + cls;
    canvas.parentElement.append(el);
    crossLines.set(key, el);
  }
  return el;
}
function drawPointers() {
  if (!pointer || !bars.length) {
    for (const el of crossLines.values()) el.hidden = true;
    return;
  }
  const v = view(),
    i = pointer.time == null ? v.b : Math.max(v.a, Math.min(v.b, nearestBar(pointer.time)));
  for (const canvas of document.querySelectorAll('section canvas')) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      el = crossLine(canvas, 'v');
    if (!w || !h) {
      el.hidden = true;
      continue;
    }
    const left = chartLeft(canvas),
      x = left + (w - left - chartRight(w, left)) * warp(slotQ(i - v.a, v));
    el.hidden = false;
    el.style.transform = 'translate(' + (canvas.offsetLeft + x) + 'px,' + canvas.offsetTop + 'px)';
    el.style.height = h + 'px';
    const hor = crossLine(canvas, 'h');
    hor.hidden = canvas !== pointer.canvas || !!pointer.remote;
    if (!hor.hidden) {
      hor.style.transform = 'translate(' + canvas.offsetLeft + 'px,' + (canvas.offsetTop + pointer.y - canvas.getBoundingClientRect().top) + 'px)';
      hor.style.width = w + 'px';
    }
  }
}

// ===== 키보드·크기 변경 =====
document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.key === 'ArrowLeft' ? -1 : 1) * Math.max(1, Math.floor(viewCount * 0.25))));
    render();
    publishView();
  }
});
addEventListener('resize', render);

// ===== 마우스 이동 =====
let dragMoveFrame = 0,
  latestDragMove = null;
for (const canvas of [pc, wc, wrc])
  canvas.addEventListener(
    'pointermove',
    (e) => {
      e.stopImmediatePropagation();
      latestDragMove = { canvas, x: e.clientX, y: e.clientY };
      if (dragMoveFrame) return;
      dragMoveFrame = requestAnimationFrame(() => {
        dragMoveFrame = 0;
        const move = latestDragMove;
        latestDragMove = null;
        if (!move) return;
        if (drag) {
          drag.current = move.x;
          render();
          return;
        }
        const r = move.canvas.getBoundingClientRect(),
          v = view(),
          left = chartLeft(move.canvas),
          index = indexFromQ((move.x - r.left - left) / (r.width - left - chartRight(r.width, left)), v);
        pointer = { canvas: move.canvas, x: move.x, y: move.y, time: bars[index]?.time };
        sendLinkedPointer(true, move.canvas, move.x, move.y);
        drawPointers();
      });
    },
    { capture: true },
  );

// ===== 공통 설정 받기 =====
const chartThemes = {
  ivory: {
    label: '아이보리',
    page: '#f4f0e6',
    panel: '#fffdf7',
    canvas: '#fffaf0',
    text: '#3b3a35',
    muted: '#6b665c',
    border: '#d8d0c0',
    input: '#fffdf7',
    button: '#e2e8ea',
  },
  cream: {
    label: '크림',
    page: '#f7f1df',
    panel: '#fffaf0',
    canvas: '#fffdf5',
    text: '#403a30',
    muted: '#746b5d',
    border: '#ded3bc',
    input: '#fffdf5',
    button: '#e6e0d2',
  },
  vanilla: {
    label: '바닐라',
    page: '#fff8dc',
    panel: '#fffdf0',
    canvas: '#fffbea',
    text: '#403b2d',
    muted: '#776e5b',
    border: '#e7d9ad',
    input: '#fffdf0',
    button: '#eee4bf',
  },
  pearl: {
    label: '펄 화이트',
    page: '#f3f4f0',
    panel: '#fcfcf8',
    canvas: '#f8faf6',
    text: '#343936',
    muted: '#68706b',
    border: '#d1d7d1',
    input: '#fcfcf8',
    button: '#e1e7e3',
  },
  sand: {
    label: '샌드 아이보리',
    page: '#efe7d4',
    panel: '#faf4e7',
    canvas: '#f7efdf',
    text: '#403a31',
    muted: '#74695b',
    border: '#d8c8ab',
    input: '#faf4e7',
    button: '#e4d8c1',
  },
};
function applyTheme(id) {
  for (const [name, value] of Object.entries(chartThemes[id] || chartThemes.ivory))
    if (name !== 'label') document.documentElement.style.setProperty('--tone-' + name, value);
}
applyTheme(localStorage.getItem('spy-dashboard-theme-v2'));
const clampNumber = (v, min, max, d) => (Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : d);
const shellMessages = {
  'linked-price-style'(m) {
    const s = m.styles || {};
    for (const key of ['price', 'superFast', 'fast', 'mid', 'slow', 'ultra', 'max']) {
      if (/^#[0-9a-f]{6}$/i.test(s[key + 'Color'] || '')) priceLineStyles[key + 'Color'] = s[key + 'Color'];
      if (s[key + 'Width'] != null) priceLineStyles[key + 'Width'] = clampNumber(s[key + 'Width'], 0, 5, 1);
    }
    updateLegend();
  },
  'linked-theme-palette'(m) {
    applyTheme(m.theme);
  },
  'linked-price-chart-mode'(m) {
    window.priceChartMode = m.mode === 'line' ? 'line' : 'candle';
  },
  'chart-right-margin'(m) {
    chartRightPercent = clampNumber(m.value, 0, 40, 10);
  },
  'zoom-boundary'(m) {
    zoomBoundary = clampNumber(m.value, 10, 90, 80) / 100;
  },
  'past-data-ratio'(m) {
    pastDataRatio = clampNumber(m.value, 10, 99, 94) / 100;
  },
  'middle-segment-settings'(m) {
    middleDataRatio = clampNumber(m.data, 5, 95, 85) / 100;
    middlePosition = clampNumber(m.position, 5, 95, 60) / 100;
  },
  'visible-bars-setting'(m) {
    viewCount = clampNumber(m.count, 30, 3000, 300);
    viewEnd = Math.max(0, Math.min(viewEnd, bars.length - 1));
  },
  'linked-compression-toggle'(m) {
    window.chartCompressionEnabled = !!m.enabled;
  },
  'go-latest'() {
    viewCount = Math.max(30, Number(localStorage.getItem('spy-initial-visible-bars-v1')) || 300);
    viewEnd = bars.length - 1;
  },
  'random-chart-range-request'(m) {
    parent.postMessage({ type: 'random-chart-range-response', requestId: m.requestId, times: bars.map((b) => b.time) }, '*');
  },
  'linked-scroll'(m) {
    const el = document.querySelector('.stack');
    scrollEcho = Math.round(m.ratio * (el.scrollHeight - el.clientHeight));
    el.scrollTop = scrollEcho;
  },
};
let scrollEcho = -1;
document.querySelector('.stack').addEventListener(
  'scroll',
  (e) => {
    const el = e.target;
    if (Math.abs(el.scrollTop - scrollEcho) < 2) {
      scrollEcho = -1;
      return;
    }
    parent.postMessage({ type: 'linked-scroll', ratio: el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight) }, '*');
  },
  { passive: true },
);
addEventListener('message', (e) => {
  if (e.source !== parent) return;
  const fn = shellMessages[e.data?.type];
  if (fn) {
    fn(e.data);
    render();
  }
});
function updateLegend() {
  const s = priceLineStyles;
  $('emaLegend').replaceChildren(
    ...[
      ['superFast', superfast],
      ['fast', fast],
      ['mid', slow],
      ['slow', extra],
      ['ultra', ultra],
      ['max', maxema],
    ]
      .filter(([k, n]) => n && s[k + 'Width'] > 0)
      .map(([k, n]) => {
        const el = document.createElement('span');
        el.textContent = n;
        el.style.setProperty('--c', s[k + 'Color']);
        return el;
      }),
  );
}
$('priceTitle').textContent = marketName + ' ' + tf + '분';
$('settingsToggle').addEventListener('click', () => {
  const open = document.body.classList.toggle('settings-open');
  $('settingsToggle').setAttribute('aria-expanded', String(open));
});
$('settingsClose').addEventListener('click', () => $('settingsToggle').click());

// ===== 터치 조작 =====
(() => {
  for (const canvas of [pc, wc, wrc]) {
    let touchId = null,
      multiple = false;
    const touches = new Set();
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType !== 'touch') return;
        touches.add(e.pointerId);
        if (touches.size === 1) {
          touchId = e.pointerId;
          multiple = false;
          return;
        }
        multiple = true;
        drag = null;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      { capture: true },
    );
    canvas.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerType !== 'touch') return;
        touches.delete(e.pointerId);
        if (multiple || e.pointerId !== touchId) {
          drag = null;
          e.preventDefault();
          e.stopImmediatePropagation();
          if (!touches.size) {
            multiple = false;
            touchId = null;
          }
          return;
        }
        if (drag && drag.canvas === canvas) drag.button = e.clientX < drag.x ? 2 : 0;
        touchId = null;
      },
      { capture: true },
    );
    canvas.addEventListener(
      'pointercancel',
      (e) => {
        if (e.pointerType !== 'touch') return;
        touches.delete(e.pointerId);
        drag = null;
        if (!touches.size) {
          touchId = null;
          multiple = false;
        }
      },
      { capture: true },
    );
  }
})();

// ===== EMA 100 − 200 =====
(() => {
  const section = document.createElement('section');
  section.className = 'small';
  section.style.order = '6';
  section.innerHTML = '<h2>EMA 100 − 200</h2><canvas id="signedER" aria-label="EMA 100 − EMA 200 차트"></canvas>';
  wrc.closest('section').after(section);
  const canvas = section.querySelector('canvas');
  let cache = null;
  function series() {
    const last = bars.at(-1)?.close;
    if (cache && cache.length === bars.length && cache.last === last) return cache.values;
    const closes = bars.map((b) => b.close),
      e100 = ema(closes, 100),
      e200 = ema(closes, 200),
      values = e100.map((v, i) => (Number.isFinite(v) && Number.isFinite(e200[i]) ? v - e200[i] : null));
    cache = { length: bars.length, last, values };
    return values;
  }
  window.__emaGapExport = () => ({ values: series() });
  function draw() {
    const [c, w, h] = setup(canvas);
    c.clearRect(0, 0, w, h);
    if (!bars.length) return;
    const v = view(),
      L = chartLeft(),
      R = chartRight(w, L),
      T = 14,
      B = 18,
      step = (w - L - R) / Math.max(1, v.b - v.a),
      x = (i) => L + (w - L - R) * warp(slotQ(i, v)),
      values = series().slice(v.a, v.b + 1),
      finite = values.filter(Number.isFinite),
      magnitude = Math.max(0.0001, ...finite.map(Math.abs)) * 1.1,
      rawStep = magnitude / 2,
      power = Math.pow(10, Math.floor(Math.log10(rawStep))),
      ratio = rawStep / power,
      tick = (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * power,
      limit = tick * 2,
      decimals = Math.max(0, Math.min(6, -Math.floor(Math.log10(tick)))),
      y = (value) => T + ((limit - value) * (h - T - B)) / (2 * limit);
    c.save();
    c.font = '10px system-ui';
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    for (const value of [-2 * tick, -tick, 0, tick, 2 * tick]) {
      const yy = y(value);
      c.beginPath();
      c.strokeStyle = value === 0 ? 'rgba(40,55,70,.65)' : 'rgba(91,101,114,.24)';
      c.moveTo(L, yy);
      c.lineTo(w - R, yy);
      c.stroke();
      c.fillStyle = '#46515e';
      c.fillText(value.toFixed(decimals), L - 8, yy);
    }
    c.restore();
    c.save();
    c.lineJoin = 'round';
    c.lineCap = 'round';
    const zero = y(0);
    c.save();
    c.beginPath();
    c.rect(0, 0, w, Math.max(0, zero));
    c.clip();
    line(c, values, x, y, '#e23e48', 1.5);
    c.restore();
    c.save();
    c.beginPath();
    c.rect(0, zero, w, Math.max(0, h - zero));
    c.clip();
    line(c, values, x, y, '#2587e8', 1.5);
    c.restore();
    c.restore();
    drawTimeGrid(c, w, h, v, bars.slice(v.a, v.b + 1), x, T, B);
  }
  const oldRender = render;
  render = () => {
    oldRender();
    draw();
    if (drag?.canvas === canvas) drawSelection();
  };
  const oldMerge = merge;
  merge = (...a) => {
    cache = null;
    oldMerge(...a);
  };
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.deltaY > 0 ? -1 : 1) * Math.max(1, Math.floor(viewCount * 0.25))));
      render();
      publishView();
    },
    { passive: false },
  );
  let start = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    start = { x: e.clientX, button: e.button, touch: e.pointerType === 'touch' };
    drag = { canvas, button: e.button, x: e.clientX, current: e.clientX };
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!start) return;
    const delta = e.clientX - start.x;
    drag = null;
    if (Math.abs(delta) > 20) {
      const old = viewCount,
        rect = canvas.getBoundingClientRect(),
        center = indexFromQ((start.x - rect.left - chartLeft()) / Math.max(1, rect.width - chartLeft() - chartRight(rect.width, chartLeft())), view(), true),
        zoomIn = start.touch ? delta > 0 : start.button === 0;
      viewCount = zoomIn ? Math.max(30, Math.floor(old * 0.55)) : Math.min(bars.length, Math.ceil(old * 1.8));
      viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, center + Math.floor(viewCount / 2)));
      render();
      publishView();
    } else render();
    start = null;
  });
  canvas.addEventListener('pointercancel', () => {
    start = null;
    drag = null;
    render();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!bars.length) return;
    if (start && drag?.canvas === canvas) {
      drag.current = e.clientX;
      render();
      return;
    }
    const r = canvas.getBoundingClientRect(),
      v = view(),
      index = indexFromQ((e.clientX - r.left - chartLeft()) / Math.max(1, r.width - chartLeft() - chartRight(r.width, chartLeft())), v),
      value = series()[index];
    pointer = { canvas, x: e.clientX, y: e.clientY, time: bars[index].time };
    sendLinkedPointer(true, canvas, e.clientX, e.clientY);
    drawPointers();
  });
  canvas.addEventListener('pointerleave', () => {
    pointer = null;
    sendLinkedPointer(false);
    drawPointers();
  });
  render();
})();

// ===== 일봉 EMA(CSV 저장용) =====
(() => {
  if (source === 'excel') return;
  const periods = [20, 50, 100, 200, 300, 400, 500];
  let rows = [];
  const update = () =>
    Hub.daily(symbol)
      .then((r) => {
        rows = r;
      })
      .catch(() => {});
  function nearest() {
    if (!rows.length || !bars.length) return null;
    const last = bars.at(-1),
      price = last.close,
      day = Math.floor(last.time / 86400000) * 86400000,
      list = rows.slice();
    if (day === list.at(-1).time) list[list.length - 1] = { time: day, close: price };
    const choices = [];
    for (const n of periods) {
      if (list.length < n) continue;
      const value = ema(
        list.map((r) => r.close),
        n,
      ).at(-1);
      if (Number.isFinite(value)) choices.push({ n, value, diff: Math.abs(price - value) });
    }
    choices.sort((a, b) => a.diff - b.diff || a.n - b.n);
    return choices[0] || null;
  }
  window.__dailyEMAExport = () => ({ nearest: nearest(), count: rows.length });
  update();
  setInterval(update, 3600000);
})();

// ===== Williams · SMI 두 기간 =====
(() => {
  if (!embedded) return;
  const wsNode = wc.closest('section'),
    smiNode = wrc.closest('section');
  const ui = document.createElement('div');
  ui.className = 'dual-settings';
  ui.innerHTML =
    '<label>Williams 기간1<input id="dualWp1" type="number" min="2" max="3000" value="100"></label><label>Williams 기간2<input id="dualWp2" type="number" min="2" max="3000" value="200"></label><label>Williams smooth<input id="dualWs" type="number" min="1" max="500" value="9"></label><label>Williams 일치(%)<input id="dualWrMatch" type="number" min="0" max="100" step="0.1" value="99"></label><label>SMI 기간1<input id="dualSp1" type="number" min="2" max="3000" value="100"></label><label>SMI 기간2<input id="dualSp2" type="number" min="2" max="3000" value="200"></label><label>SMI 일치(%)<input id="dualSmiMatch" type="number" min="0" max="100" step="0.1" value="99"></label>';
  $('dualSettings').append(...ui.children);
  for (const id of ['dualWp1', 'dualWp2', 'dualWs', 'dualWrMatch']) $(id).closest('label').style.display = 'none';
  wsNode.style.display = 'none';
  const note = document.createElement('div');
  note.className = 'dual-note';
  note.hidden = true;
  wsNode.append(note);
  const smiNote = document.createElement('div');
  smiNote.className = 'dual-note';
  const smiLevels = document.createElement('div');
  smiLevels.className = 'dual-settings';
  smiLevels.innerHTML =
    '<label>SMI 과매수<input id="dualSmiOver" type="number" min="-100" max="100" step="1" value="40"></label><label>SMI 과매도<input id="dualSmiUnder" type="number" min="-100" max="100" step="1" value="-40"></label>';
  $('levelSettings').append(...smiLevels.children);
  const defaults = {
      dualWp1: 100,
      dualWp2: 200,
      dualWs: 9,
      dualWrMatch: 99,
      dualSp1: 100,
      dualSp2: 200,
      dualSmiMatch: 99,
      dualSmiOver: tf === 20 ? 75 : 40,
      dualSmiUnder: tf === 20 ? -75 : -40,
    },
    key = 'dual-wr-smi-v1-' + tf;
  let values = { ...defaults },
    memo = null;
  try {
    values = { ...values, ...JSON.parse(localStorage.getItem(key) || '{}') };
  } catch {}
  if (tf === 20) {
    try {
      const migration = 'dual-smi-20-levels-75-v1';
      if (localStorage.getItem(migration) !== '1') {
        values.dualSmiOver = 75;
        values.dualSmiUnder = -75;
        localStorage.setItem(key, JSON.stringify(values));
        localStorage.setItem(migration, '1');
      }
    } catch {
      values.dualSmiOver = 75;
      values.dualSmiUnder = -75;
    }
  }
  const read = () => {
    for (const [id, def] of Object.entries(defaults)) {
      const isLevel = id === 'dualSmiOver' || id === 'dualSmiUnder',
        max = isLevel ? 100 : id.includes('Match') ? 100 : id === 'dualWs' ? 500 : 3000,
        min = isLevel ? -100 : id.includes('Match') ? 0 : id === 'dualWs' ? 1 : 2;
      let n = Number($(id).value);
      values[id] = Math.max(min, Math.min(max, Number.isFinite(n) ? n : def));
      $(id).value = values[id];
    }
    if (values.dualSmiUnder >= values.dualSmiOver) {
      values.dualSmiUnder = Math.max(-100, values.dualSmiOver - 1);
      if (values.dualSmiUnder >= values.dualSmiOver) values.dualSmiOver = -99;
      $('dualSmiUnder').value = values.dualSmiUnder;
      $('dualSmiOver').value = values.dualSmiOver;
    }
    note.textContent = `주황: ${values.dualWp1}기간 · 검정: ${values.dualWp2}기간 | 노랑 배경: Williams ${values.dualWrMatch}% 이상 일치`;
    smiNote.textContent = `주황: ${values.dualSp1}기간 · 검정: ${values.dualSp2}기간 | 파랑 배경: SMI ${values.dualSmiMatch}% 이상 일치`;
    memo = null;
  };
  for (const id of Object.keys(defaults)) $(id).value = values[id];
  read();
  for (const id of Object.keys(defaults))
    $(id).addEventListener('change', () => {
      read();
      try {
        localStorage.setItem(key, JSON.stringify(values));
      } catch {}
      parent.postMessage({ type: 'dual-wr-smi-settings', tf, values }, '*');
      render();
    });
  addEventListener('message', (e) => {
    if (e.source !== parent || e.data?.type !== 'dual-wr-smi-settings' || e.data.tf !== tf) return;
    for (const id of Object.keys(defaults)) if (e.data.values?.[id] != null) $(id).value = e.data.values[id];
    read();
    try {
      localStorage.setItem(key, JSON.stringify(values));
    } catch {}
    render();
  });
  function ranges(n) {
    let highs = [],
      lows = [],
      hh = 0,
      ll = 0,
      outH = Array(bars.length).fill(null),
      outL = Array(bars.length).fill(null);
    for (let i = 0; i < bars.length; i++) {
      while (highs.length > hh && bars[highs.at(-1)].high <= bars[i].high) highs.pop();
      highs.push(i);
      while (lows.length > ll && bars[lows.at(-1)].low >= bars[i].low) lows.pop();
      lows.push(i);
      while (highs[hh] <= i - n) hh++;
      while (lows[ll] <= i - n) ll++;
      if (i >= n - 1) {
        outH[i] = bars[highs[hh]].high;
        outL[i] = bars[lows[ll]].low;
      }
    }
    return [outH, outL];
  }
  function seedEma(a, n) {
    const out = Array(a.length).fill(null),
      start = a.findIndex(Number.isFinite);
    if (start < 0 || start + n > a.length) return out;
    let p = 0;
    for (let i = start; i < start + n; i++) {
      if (!Number.isFinite(a[i])) return out;
      p += a[i];
    }
    p /= n;
    out[start + n - 1] = p;
    const k = 2 / (n + 1);
    for (let i = start + n; i < a.length; i++)
      if (Number.isFinite(a[i])) {
        p = a[i] * k + p * (1 - k);
        out[i] = p;
      }
    return out;
  }
  function makeWr(n) {
    const [high, low] = ranges(n);
    return ema(
      bars.map((b, i) => (high[i] == null ? null : high[i] === low[i] ? 0 : (-100 * (high[i] - b.close)) / (high[i] - low[i]))),
      values.dualWs,
    );
  }
  function makeSmi(n) {
    const [high, low] = ranges(n),
      mom = bars.map((b, i) => (high[i] == null ? null : b.close - (high[i] + low[i]) / 2)),
      range = bars.map((b, i) => (high[i] == null ? null : high[i] - low[i])),
      num = seedEma(seedEma(mom, 25), 2),
      den = seedEma(seedEma(range, 25), 2);
    return num.map((v, i) => (Number.isFinite(v) && Number.isFinite(den[i]) ? (den[i] === 0 ? 0 : (200 * v) / den[i]) : null));
  }
  function data() {
    const b = bars.at(-1),
      k = [bars.length, b?.time, b?.open, b?.high, b?.low, b?.close, ...Object.values(values)].join('|');
    if (memo?.key === k) return memo;
    return (memo = { key: k, wr1: makeWr(values.dualWp1), wr2: makeWr(values.dualWp2), s1: makeSmi(values.dualSp1), s2: makeSmi(values.dualSp2) });
  }
  function same(a, b, limit) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    const scale = Math.max(Math.abs(a), Math.abs(b));
    return scale === 0 || 100 * (1 - Math.abs(a - b) / scale) >= limit;
  }
  window.__dualIndicatorData = () => data();
  window.__dualIndicatorSettings = () => values;
  function chart(canvas, which) {
    const [c, w, h] = setup(canvas);
    c.clearRect(0, 0, w, h);
    if (!bars.length) return;
    const v = view(),
      d = data(),
      first = (which === 'wr' ? d.wr1 : d.s1).slice(v.a, v.b + 1),
      second = (which === 'wr' ? d.wr2 : d.s2).slice(v.a, v.b + 1),
      L = chartLeft(),
      R = chartRight(w, L),
      T = 14,
      B = 18,
      step = (w - L - R) / Math.max(1, v.b - v.a),
      x = (i) => L + (w - L - R) * warp(slotQ(i, v)),
      top = which === 'wr' ? 0 : 100,
      bottom = -100,
      y = (z) => T + ((top - z) * (h - T - B)) / (top - bottom);
    c.fillStyle = '#fff';
    c.fillRect(L, T, w - L - R, h - T - B);
    for (let i = 0; i < first.length; i++) {
      if (same(first[i], second[i], which === 'wr' ? values.dualWrMatch : values.dualSmiMatch)) {
        c.fillStyle = which === 'wr' ? 'rgba(255,196,0,.24)' : 'rgba(54,145,255,.22)';
        const [cx0, cx1] = slotCell(i, v, L, w - L - R);
        c.fillRect(Math.max(L, cx0), T, Math.max(1, cx1 - Math.max(L, cx0)), h - T - B);
      }
    }
    const over = which === 'wr' ? -20 : values.dualSmiOver,
      under = which === 'wr' ? -80 : values.dualSmiUnder;
    c.save();
    c.beginPath();
    c.rect(L, T, w - L - R, h - T - B);
    c.clip();
    for (const series of [first, second])
      for (let i = 1; i < series.length; i++) {
        const a = series[i - 1],
          b = series[i];
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        for (const [limit, isOver, color] of [
          [over, true, 'rgba(224,38,48,.34)'],
          [under, false, 'rgba(24,100,225,.34)'],
        ]) {
          let u = 0,
            vv = 1;
          if (isOver ? a < limit && b < limit : a > limit && b > limit) continue;
          if ((a - limit) * (b - limit) < 0) {
            const cross = (limit - a) / (b - a);
            if (isOver ? a < limit : a > limit) u = cross;
            else vv = cross;
          }
          const xa = x(i - 1) + (x(i) - x(i - 1)) * u,
            xb = x(i - 1) + (x(i) - x(i - 1)) * vv,
            ya = y(a + (b - a) * u),
            yb = y(a + (b - a) * vv);
          c.beginPath();
          c.moveTo(xa, y(limit));
          c.lineTo(xa, ya);
          c.lineTo(xb, yb);
          c.lineTo(xb, y(limit));
          c.closePath();
          c.fillStyle = color;
          c.fill();
        }
      }
    c.restore();
    c.strokeStyle = '#98a3ad';
    c.setLineDash([2, 3]);
    for (const value of which === 'wr' ? [0, -50, -100] : [100, 0, -100]) {
      c.beginPath();
      c.moveTo(L, y(value));
      c.lineTo(w - R, y(value));
      c.stroke();
      c.fillStyle = '#37404b';
      c.font = '10px system-ui';
      c.textAlign = 'right';
      c.fillText(String(value), L - 5, y(value) + 3);
    }
    c.setLineDash([]);
    for (const [level, color] of [
      [over, '#c52231'],
      [under, '#155bc0'],
    ]) {
      const yy = y(level);
      c.strokeStyle = color;
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(L, yy);
      c.lineTo(w - R, yy);
      c.stroke();
      c.font = 'bold 10px system-ui';
      c.textAlign = 'right';
      c.fillStyle = color;
      c.fillText(String(level), L - 5, yy + 3);
    }
    line(c, first, x, y, '#f26522', 1.8);
    line(c, second, x, y, '#151515', 1.6);
    drawTimeGrid(c, w, h, v, bars.slice(v.a, v.b + 1), x, T, B);
  }
  window.exportDisplayedRawData = async function (returnOnly = false) {
    const ind = indicators(),
      d = data(),
      er = window.__emaGapExport?.(),
      daily = window.__dailyEMAExport?.(),
      visible = view(),
      headers = [
        'symbol',
        'timeframe_min',
        'time_utc',
        'time_kst',
        'open',
        'high',
        'low',
        'close',
        'candle_closed',
        'ema_superfast_period',
        'ema_superfast',
        'ema_fast_period',
        'ema_fast',
        'ema_mid_period',
        'ema_mid',
        'ema_long_period',
        'ema_long',
        'ema_ultra_period',
        'ema_ultra',
        'ema_max_period',
        'ema_max',
        'williams_period1',
        'williams_period2',
        'williams_smooth',
        'williams_1',
        'williams_2',
        'williams_match_threshold_pct',
        'williams_match',
        'williams_1_overbought',
        'williams_1_oversold',
        'williams_2_overbought',
        'williams_2_oversold',
        'smi_period1',
        'smi_period2',
        'smi_smoothing_r',
        'smi_smoothing_s',
        'smi_1',
        'smi_2',
        'smi_match_threshold_pct',
        'smi_match',
        'smi_overbought_threshold',
        'smi_oversold_threshold',
        'smi_1_overbought',
        'smi_1_oversold',
        'smi_2_overbought',
        'smi_2_oversold',
        'ema_100_minus_200',
        'daily_ema_snapshot_period',
        'daily_ema_snapshot_value',
        'daily_ema_available_bars',
        'visible_in_chart',
      ],
      rows = [headers.filter((h) => !h.startsWith('williams_')).join(',')];
    const flag = (n, fn) => (Number.isFinite(n) ? fn(n) : null);
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i],
        w1 = d.wr1[i],
        w2 = d.wr2[i],
        s1 = d.s1[i],
        s2 = d.s2[i],
        fields = [
          symbol,
          tf,
          new Date(b.time).toISOString(),
          new Date(b.time).toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }),
          b.open,
          b.high,
          b.low,
          b.close,
          b.closed,
          superfast,
          ind.eSuperFast[i],
          fast || null,
          ind.eFast[i],
          slow,
          ind.eMid[i],
          extra,
          ind.eSlow[i],
          ultra,
          ind.eUltra[i],
          maxema,
          ind.eMax[i],
          values.dualWp1,
          values.dualWp2,
          values.dualWs,
          w1,
          w2,
          values.dualWrMatch,
          Number.isFinite(w1) && Number.isFinite(w2) ? same(w1, w2, values.dualWrMatch) : null,
          flag(w1, (x) => x >= -20),
          flag(w1, (x) => x <= -80),
          flag(w2, (x) => x >= -20),
          flag(w2, (x) => x <= -80),
          values.dualSp1,
          values.dualSp2,
          25,
          2,
          s1,
          s2,
          values.dualSmiMatch,
          Number.isFinite(s1) && Number.isFinite(s2) ? same(s1, s2, values.dualSmiMatch) : null,
          values.dualSmiOver,
          values.dualSmiUnder,
          flag(s1, (x) => x >= values.dualSmiOver),
          flag(s1, (x) => x <= values.dualSmiUnder),
          flag(s2, (x) => x >= values.dualSmiOver),
          flag(s2, (x) => x <= values.dualSmiUnder),
          er?.values[i],
          i === bars.length - 1 ? daily?.nearest?.n : null,
          i === bars.length - 1 ? daily?.nearest?.value : null,
          i === bars.length - 1 ? daily?.count : null,
          i >= visible.a && i <= visible.b,
        ];
      rows.push(fields.filter((_, column) => !headers[column].startsWith('williams_')).map((x) => (x == null || (typeof x === 'number' && !Number.isFinite(x)) ? '' : String(x))).join(','));
    }
    const csv = '\ufeff' + rows.join('\r\n'),
      name = symbol + '-' + tf + 'm-smi-' + new Date().toISOString().slice(0, 10) + '.csv';
    if (returnOnly) return { csv, rows: bars.length, name };
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })),
      link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { rows: bars.length, name };
  };
  drawWill = () => chart(wc, 'wr');
  drawWilliamsRatio = () => chart(wrc, 'smi');
  render();
  parent.postMessage({ type: 'linked-chart-height', height: document.body.scrollHeight }, '*');
})();

// ===== MFI =====
(() => {
  return; // MFI 표시와 경고 기능을 사용하지 않는다.
  if (source === 'excel') return; // 엑셀 자료에는 거래량이 없다
  const box = document.createElement('div');
  box.className = 'dual-settings';
  box.innerHTML =
    '<label>MFI 기간<input id="mfiPeriod" type="number" min="1" max="3000" step="1" value="14"></label><label>MFI 과매수<input id="mfiOver" type="number" min="0" max="100" step="1" value="80"></label><label>MFI 과매도<input id="mfiUnder" type="number" min="0" max="100" step="1" value="20"></label>';
  $('levelSettings').append(...box.children);
  const section = document.createElement('section');
  section.className = 'small';
  section.style.order = '7';
  section.innerHTML = '<h2>MFI</h2><canvas id="mfiChart" aria-label="MFI 차트"></canvas><div class="legend mfi-note"></div>';
  document.getElementById('signedER').closest('section').after(section);
  const canvas = section.querySelector('canvas'),
    note = section.querySelector('.mfi-note'),
    key = 'spy-mfi-settings-' + tf,
    defaults = { mfiPeriod: 14, mfiOver: 80, mfiUnder: 20 };
  const priceSection = pc.closest('section'),
    alert = document.createElement('span');
  alert.className = 'mfi-alert';
  alert.hidden = true;
  alert.setAttribute('role', 'status');
  $('priceBadges').append(alert);
  let settings = { ...defaults },
    memo = null;
  try {
    settings = { ...settings, ...JSON.parse(localStorage.getItem(key) || '{}') };
  } catch {}
  function setSettings(next) {
    for (const [id, def] of Object.entries(defaults)) {
      let n = Number(next[id]);
      if (!Number.isFinite(n)) n = def;
      settings[id] = Math.round(Math.max(id === 'mfiPeriod' ? 1 : 0, Math.min(id === 'mfiPeriod' ? 3000 : 100, n)));
      $(id).value = settings[id];
    }
    if (settings.mfiUnder >= settings.mfiOver) {
      settings.mfiUnder = Math.max(0, settings.mfiOver - 1);
      if (settings.mfiUnder >= settings.mfiOver) settings.mfiOver = 1;
      $('mfiUnder').value = settings.mfiUnder;
      $('mfiOver').value = settings.mfiOver;
    }
    memo = null;
    try {
      localStorage.setItem(key, JSON.stringify(settings));
    } catch {}
  }
  setSettings(settings);
  for (const id of Object.keys(defaults))
    $(id).addEventListener('change', () => {
      setSettings(Object.fromEntries(Object.keys(defaults).map((k) => [k, $(k).value])));
      parent.postMessage({ type: 'mfi-settings', tf, settings }, '*');
      render();
    });
  addEventListener('message', (e) => {
    if (e.source === parent && e.data?.type === 'mfi-settings' && e.data.tf === tf) {
      setSettings(e.data.settings);
      render();
    }
  });
  function series() {
    const last = bars.at(-1),
      k = [bars.length, last?.time, last?.high, last?.low, last?.close, last?.volume, settings.mfiPeriod].join('|');
    if (memo?.key === k) return memo.values;
    const out = Array(bars.length).fill(null),
      pos = Array(bars.length).fill(0),
      neg = Array(bars.length).fill(0),
      bad = Array(bars.length).fill(0);
    let p = 0,
      n = 0,
      missing = 0;
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i],
        prev = bars[i - 1],
        tp = (b.high + b.low + b.close) / 3,
        previous = (prev.high + prev.low + prev.close) / 3;
      if (!Number.isFinite(b.volume) || b.volume < 0) bad[i] = 1;
      else if (tp > previous) pos[i] = tp * b.volume;
      else if (tp < previous) neg[i] = tp * b.volume;
      p += pos[i];
      n += neg[i];
      missing += bad[i];
      if (i > settings.mfiPeriod) {
        p -= pos[i - settings.mfiPeriod];
        n -= neg[i - settings.mfiPeriod];
        missing -= bad[i - settings.mfiPeriod];
      }
      if (i >= settings.mfiPeriod && !missing) out[i] = p + n === 0 ? 50 : n === 0 ? 100 : 100 - 100 / (1 + p / n);
    }
    memo = { key: k, values: out };
    return out;
  }
  window.__mfiIndicatorData = () => series();
  window.__mfiIndicatorSettings = () => settings;
  function draw() {
    const [c, w, h] = setup(canvas);
    c.clearRect(0, 0, w, h);
    if (!bars.length) {
      note.textContent = '데이터 대기 중';
      alert.hidden = true;
      return;
    }
    const v = view(),
      values = series().slice(v.a, v.b + 1),
      current = values.at(-1),
      state = Number.isFinite(current) ? (current >= settings.mfiOver ? 'over' : current <= settings.mfiUnder ? 'under' : '') : '';
    alert.hidden = !state;
    if (state) {
      const message = state === 'over' ? 'MFI 과매수 상태!' : 'MFI 과매도 상태!';
      if (alert.textContent !== message) alert.textContent = message;
      alert.dataset.state = state;
      alert.title = '화면 마지막 봉 MFI ' + current.toFixed(2);
    }
    const L = chartLeft(),
      R = chartRight(w, L),
      T = 14,
      B = 18,
      step = (w - L - R) / Math.max(1, v.b - v.a),
      x = (i) => L + (w - L - R) * warp(slotQ(i, v)),
      y = (z) => T + ((100 - z) * (h - T - B)) / 100;
    c.fillStyle = 'rgba(226,62,72,.08)';
    c.fillRect(L, T, w - L - R, y(settings.mfiOver) - T);
    c.fillStyle = 'rgba(37,135,232,.08)';
    c.fillRect(L, y(settings.mfiUnder), w - L - R, h - B - y(settings.mfiUnder));
    for (const [limit, color, over] of [
      [settings.mfiOver, 'rgba(220,38,48,.55)', true],
      [settings.mfiUnder, 'rgba(20,100,220,.55)', false],
    ]) {
      c.fillStyle = color;
      for (let i = 1; i < values.length; i++) {
        const a = values[i - 1],
          b = values[i];
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        const inside = (z) => (over ? z >= limit : z <= limit),
          aa = inside(a),
          bb = inside(b);
        if (!aa && !bb) continue;
        let x0 = x(i - 1),
          x1 = x(i),
          y0 = y(a),
          y1 = y(b);
        if (aa !== bb) {
          const cross = x0 + ((x1 - x0) * (limit - a)) / (b - a);
          if (!aa) {
            x0 = cross;
            y0 = y(limit);
          } else {
            x1 = cross;
            y1 = y(limit);
          }
        }
        c.beginPath();
        c.moveTo(x0, y(limit));
        c.lineTo(x0, y0);
        c.lineTo(x1, y1);
        c.lineTo(x1, y(limit));
        c.closePath();
        c.fill();
      }
    }
    c.font = '10px system-ui';
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    for (const z of [...new Set([0, settings.mfiUnder, 50, settings.mfiOver, 100])].sort((a, b) => a - b)) {
      c.strokeStyle = z === settings.mfiOver ? '#d25b62' : z === settings.mfiUnder ? '#438bc1' : 'rgba(91,101,114,.24)';
      c.beginPath();
      c.moveTo(L, y(z));
      c.lineTo(w - R, y(z));
      c.stroke();
      c.fillStyle = '#46515e';
      c.fillText(String(z), L - 8, y(z));
    }
    line(c, values, x, y, '#b453d5', 1.5);
    drawTimeGrid(c, w, h, v, bars.slice(v.a, v.b + 1), x, T, B);
    note.textContent = values.some(Number.isFinite)
      ? '기간 ' + settings.mfiPeriod + ' · 과매수 ' + settings.mfiOver + ' · 과매도 ' + settings.mfiUnder
      : '거래량이 포함된 봉을 불러오는 중입니다.';
  }
  const previousRender = render;
  render = () => {
    previousRender();
    draw();
    if (drag?.canvas === canvas) drawSelection();
  };
  const previousMerge = merge;
  merge = (...a) => {
    memo = null;
    previousMerge(...a);
  };
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.deltaY > 0 ? -1 : 1) * Math.max(1, Math.floor(viewCount * 0.25))));
      render();
      publishView();
    },
    { passive: false },
  );
  let start = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    start = { x: e.clientX, button: e.button, touch: e.pointerType === 'touch' };
    drag = { canvas, button: e.button, x: e.clientX, current: e.clientX };
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!start) return;
    const delta = e.clientX - start.x;
    drag = null;
    if (Math.abs(delta) > 20) {
      const old = viewCount,
        rect = canvas.getBoundingClientRect(),
        center = indexFromQ((start.x - rect.left - chartLeft()) / Math.max(1, rect.width - chartLeft() - chartRight(rect.width, chartLeft())), view(), true),
        zoomIn = start.touch ? delta > 0 : start.button === 0;
      viewCount = zoomIn ? Math.max(30, Math.floor(old * 0.55)) : Math.min(bars.length, Math.ceil(old * 1.8));
      viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, center + Math.floor(viewCount / 2)));
      render();
      publishView();
    } else render();
    start = null;
  });
  canvas.addEventListener('pointercancel', () => {
    start = null;
    drag = null;
    render();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!bars.length) return;
    if (start && drag?.canvas === canvas) {
      drag.current = e.clientX;
      render();
      return;
    }
    const r = canvas.getBoundingClientRect(),
      v = view(),
      index = indexFromQ((e.clientX - r.left - chartLeft()) / Math.max(1, r.width - chartLeft() - chartRight(r.width, chartLeft())), v),
      value = series()[index];
    pointer = { canvas, x: e.clientX, y: e.clientY, time: bars[index].time };
    sendLinkedPointer(true, canvas, e.clientX, e.clientY);
    drawPointers();
  });
  canvas.addEventListener('pointerleave', () => {
    pointer = null;
    sendLinkedPointer(false);
    drawPointers();
  });
  render();
  parent.postMessage({ type: 'linked-chart-height', height: document.body.scrollHeight }, '*');
})();

// ===== SMI 합산 =====
(() => {
  if (!embedded) return;
  const section = document.createElement('section');
  section.className = 'small chart-visibility-section';
  section.innerHTML = '<h2>SMI 합산</h2><canvas id="smiSumChart" aria-label="SMI 합산 차트"></canvas>';
  wrc.closest('section').after(section);
  const sumCanvas = section.querySelector('canvas'),
    visibilityButton = document.createElement('button'),
    visibilityKey = 'spy-dashboard-chart-visibility-v1';
  visibilityButton.type = 'button';
  visibilityButton.className = 'chart-visibility-button';
  visibilityButton.setAttribute('aria-label', 'SMI 합산 차트 숨김 또는 표시');
  section.prepend(visibilityButton);
  function setHidden(hidden) {
    section.classList.toggle('chart-collapsed', hidden);
    visibilityButton.textContent = hidden ? '표시' : '숨김';
    visibilityButton.setAttribute('aria-expanded', String(!hidden));
    try {
      const saved = JSON.parse(localStorage.getItem(visibilityKey) || '{}') || {};
      saved['smi-sum'] = hidden;
      localStorage.setItem(visibilityKey, JSON.stringify(saved));
    } catch {}
    requestAnimationFrame(() => {
      render();
      parent.postMessage({ type: 'linked-chart-height', height: document.body.scrollHeight }, '*');
    });
  }
  let hidden = false;
  try {
    hidden = JSON.parse(localStorage.getItem(visibilityKey) || '{}')?.['smi-sum'] === true;
  } catch {}
  setHidden(hidden);
  visibilityButton.addEventListener('click', () => {
    const next = !section.classList.contains('chart-collapsed');
    setHidden(next);
    parent.postMessage({ type: 'linked-chart-visibility', chart: 'smi-sum', hidden: next }, '*');
  });
  addEventListener('message', (e) => {
    if (e.source === parent && e.data?.type === 'linked-chart-visibility' && e.data.chart === 'smi-sum' && typeof e.data.hidden === 'boolean')
      setHidden(e.data.hidden);
  });
  function draw() {
    if (section.classList.contains('chart-collapsed')) return;
    const [c, w, h] = setup(sumCanvas);
    c.clearRect(0, 0, w, h);
    if (!bars.length) return;
    const v = view(),
      d = window.__dualIndicatorData?.();
    if (!d) return;
    const L = chartLeft(sumCanvas),
      R = chartRight(w, L),
      T = 14,
      B = 18,
      x = (i) => L + (w - L - R) * warp(slotQ(i, v)),
      y = (z) => T + ((200 - z) * (h - T - B)) / 400,
      values = [];
    for (let i = v.a; i <= v.b; i++) values.push(Number.isFinite(d.s1[i]) && Number.isFinite(d.s2[i]) ? d.s1[i] + d.s2[i] : null);
    c.fillStyle = '#fff';
    c.fillRect(L, T, w - L - R, h - T - B);
    c.strokeStyle = '#98a3ad';
    c.setLineDash([2, 3]);
    for (const n of [200, 100, 0, -100, -200]) {
      c.strokeStyle = n === 0 ? '#46515e' : '#98a3ad';
      c.lineWidth = n === 0 ? 1.5 : 1;
      c.setLineDash(n === 0 ? [] : [2, 3]);
      c.beginPath();
      c.moveTo(L, y(n));
      c.lineTo(w - R, y(n));
      c.stroke();
      c.fillStyle = '#37404b';
      c.font = '10px system-ui';
      c.textAlign = 'right';
      c.fillText(String(n), L - 5, y(n) + 3);
    }
    c.setLineDash([]);
    c.lineWidth = 1;
    line(c, values, x, y, '#7952a2', 1.8);
    drawTimeGrid(c, w, h, v, bars.slice(v.a, v.b + 1), x, T, B);
  }
  const oldRender = render;
  render = () => {
    oldRender();
    draw();
    if (drag?.canvas === sumCanvas) drawSelection();
  };
  for (const canvas of [sumCanvas]) {
    canvas.tabIndex = 0;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!bars.length || !e.deltaY) return;
        e.preventDefault();
        viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.deltaY > 0 ? -1 : 1) * Math.max(1, Math.floor(viewCount * 0.25))));
        render();
        publishView();
      },
      { passive: false },
    );
    let start = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (!bars.length || (e.button !== 0 && e.button !== 2)) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      start = { id: e.pointerId, x: e.clientX, button: e.button, touch: e.pointerType === 'touch' };
      drag = { canvas, button: e.button, x: e.clientX, current: e.clientX };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!bars.length) return;
      if (start && drag?.canvas === canvas) {
        drag.current = e.clientX;
        render();
        return;
      }
      const rect = canvas.getBoundingClientRect(),
        v = view(),
        L = chartLeft(canvas),
        width = Math.max(1, rect.width - L - chartRight(rect.width, L)),
        index = indexFromQ((e.clientX - rect.left - L) / width, v);
      pointer = { canvas, x: e.clientX, y: e.clientY, time: bars[index].time };
      sendLinkedPointer(true, canvas, e.clientX, e.clientY);
      drawPointers();
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!start || start.id !== e.pointerId) return;
      const move = e.clientX - start.x,
        rect = canvas.getBoundingClientRect(),
        v = view(),
        L = chartLeft(canvas),
        width = Math.max(1, rect.width - L - chartRight(rect.width, L)),
        index = (x) => indexFromQ((x - rect.left - L) / width, v);
      if (Math.abs(move) > 20) {
        const zoomIn = start.touch ? move > 0 : start.button === 0;
        if (zoomIn) {
          const a = index(start.x),
            b = index(e.clientX);
          viewCount = Math.max(2, Math.abs(b - a) + 1);
          viewEnd = Math.max(a, b);
        } else {
          const center = index(start.x);
          viewCount = Math.min(bars.length, Math.ceil(viewCount * 1.8));
          viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, center + Math.floor(viewCount / 2)));
        }
      }
      drag = null;
      start = null;
      render();
      if (Math.abs(move) > 20) publishView();
    });
    canvas.addEventListener('pointercancel', () => {
      start = null;
      drag = null;
      render();
    });
    canvas.addEventListener('pointerleave', () => {
      if (start) return;
      pointer = null;
      sendLinkedPointer(false);
      drawPointers();
    });
    canvas.addEventListener('keydown', (e) => {
      if (!bars.length || !['ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.key === 'ArrowLeft' ? -1 : 1)));
      render();
      publishView();
    });
  }
  addEventListener('resize', draw);
  draw();
  parent.postMessage({ type: 'linked-chart-height', height: document.body.scrollHeight }, '*');
})();

// ===== 체결 델타 · CVD =====
(() => {
  if (source === 'excel') return;
  const anchor = document.getElementById('mfiChart')?.closest('section') || document.getElementById('signedER')?.closest('section');
  if (!anchor) return;
  const section = document.createElement('section');
  section.className = 'small trade-flow-card chart-visibility-section';
  section.style.order = '15';
  section.innerHTML =
    '<h2>체결 델타</h2><canvas id="tradeDeltaChart" aria-label="봉별 공격적 매수량과 매도량의 차이"></canvas><h2>CVD <span class="trade-cvd-origin"></span></h2><canvas id="tradeCvdChart" aria-label="공격적 체결 델타 누적 차트"></canvas><div class="absorption-legend" title="■ 매도 흡수 후보 ■ 매수 흡수 후보 · 5봉 거래량 대비 델타 ±20% 이상 · 가격 변화 ±0.5 ATR20 이내 · 직전 20봉 고저 근접·돌파(0.25 ATR20) · 진행 봉은 변동 가능 · 거래량 단위 · 데이터가 없는 구간에서는 누적을 다시 시작합니다."><b class="absorption-sell">■ 매도 흡수</b> <b class="absorption-buy">■ 매수 흡수</b> 후보 ⓘ</div>';
  anchor.after(section);
  const delta = section.querySelector('#tradeDeltaChart'),
    cvd = section.querySelector('#tradeCvdChart');
  const visibilityKey = 'spy-dashboard-chart-visibility-v1',
    visibilityButton = document.createElement('button');
  visibilityButton.type = 'button';
  visibilityButton.className = 'chart-visibility-button';
  visibilityButton.setAttribute('aria-label', '체결 델타와 CVD 차트 숨김 또는 표시');
  section.prepend(visibilityButton);
  function setFlowHidden(hidden) {
    section.classList.toggle('chart-collapsed', hidden);
    visibilityButton.textContent = hidden ? '표시' : '숨김';
    visibilityButton.setAttribute('aria-expanded', String(!hidden));
    try {
      const saved = JSON.parse(localStorage.getItem(visibilityKey) || '{}') || {};
      saved['trade-flow'] = hidden;
      localStorage.setItem(visibilityKey, JSON.stringify(saved));
    } catch {}
    requestAnimationFrame(() => {
      render();
      parent.postMessage({ type: 'linked-chart-height', height: document.body.scrollHeight }, '*');
    });
  }
  let initialHidden = false;
  try {
    initialHidden = JSON.parse(localStorage.getItem(visibilityKey) || '{}')?.['trade-flow'] === true;
  } catch {}
  setFlowHidden(initialHidden);
  visibilityButton.addEventListener('click', () => {
    const hidden = !section.classList.contains('chart-collapsed');
    setFlowHidden(hidden);
    parent.postMessage({ type: 'linked-chart-visibility', chart: 'trade-flow', hidden }, '*');
  });
  addEventListener('message', (e) => {
    if (e.source === parent && e.data?.type === 'linked-chart-visibility' && e.data.chart === 'trade-flow' && typeof e.data.hidden === 'boolean')
      setFlowHidden(e.data.hidden);
  });
  let flowMemo = null;
  function tradeFlowValues() {
    const first = bars[0],
      last = bars.at(-1);
    if (flowMemo && flowMemo.length === bars.length && flowMemo.first === first && flowMemo.last === last) return flowMemo;
    const deltas = new Array(bars.length),
      cumulative = new Array(bars.length),
      breaks = new Array(bars.length).fill(false),
      origins = new Array(bars.length).fill(-1);
    let sum = 0,
      origin = -1;
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i];
      if (i > 0) {
        const previous = bars[i - 1].time,
          span = tf * 60000,
          diff = bar.time - previous,
          weekend = diff <= 2 * 86400000 + span && isClosedWeekend(previous + span) && isClosedWeekend(bar.time - span);
        if (diff !== span && !weekend) {
          sum = 0;
          origin = -1;
          breaks[i] = true;
        }
      }
      if (!Number.isFinite(bar.volume) || !Number.isFinite(bar.takerBuy) || bar.takerBuy < 0 || bar.takerBuy > bar.volume + 1e-7) {
        deltas[i] = cumulative[i] = null;
        sum = 0;
        origin = -1;
        continue;
      }
      if (origin < 0) origin = i;
      origins[i] = origin;
      deltas[i] = 2 * bar.takerBuy - bar.volume;
      sum += deltas[i];
      cumulative[i] = sum;
    }
    // Candidate at the current bar only. CVD and delta come from the same trades.
    const absorption = new Int8Array(bars.length),
      windowSize = 5,
      lookback = 20;
    for (let i = windowSize + lookback; i < bars.length; i++) {
      if (origins[i] < 0 || origins[i] !== origins[i - windowSize - lookback]) continue;
      let volume = 0,
        windowLow = Infinity,
        windowHigh = -Infinity;
      for (let j = i - windowSize + 1; j <= i; j++) {
        volume += bars[j].volume;
        windowLow = Math.min(windowLow, bars[j].low);
        windowHigh = Math.max(windowHigh, bars[j].high);
      }
      if (!(volume > 0)) continue;
      const net = cumulative[i] - cumulative[i - windowSize];
      if (Math.abs(net) < volume * 0.2) continue;
      let atr = 0,
        priorLow = Infinity,
        priorHigh = -Infinity;
      for (let j = i - windowSize - lookback + 1; j <= i - windowSize; j++) {
        const b = bars[j],
          prev = bars[j - 1].close;
        atr += Math.max(b.high - b.low, Math.abs(b.high - prev), Math.abs(b.low - prev));
        priorLow = Math.min(priorLow, b.low);
        priorHigh = Math.max(priorHigh, b.high);
      }
      atr /= lookback;
      if (!(atr > 0) || Math.abs(bars[i].close - bars[i - windowSize].close) > atr * 0.5) continue;
      if (net < 0 && windowLow <= priorLow + atr * 0.25) absorption[i] = 1;
      else if (net > 0 && windowHigh >= priorHigh - atr * 0.25) absorption[i] = -1;
    }
    flowMemo = { length: bars.length, first, last, delta: deltas, cvd: cumulative, breaks, origins, absorption };
    return flowMemo;
  }
  window.__tradeFlowData = () => tradeFlowValues();
  function paintAbsorption(canvas, visible, absorption, top, bottom) {
    const [ctx, w, h] = setup(canvas),
      left = chartLeft(canvas),
      right = chartRight(w, left),
      width = w - left - right;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, width, Math.max(0, h - top - bottom));
    ctx.clip();
    for (let i = visible.a; i <= visible.b; i++) {
      const type = absorption[i];
      if (!type) continue;
      const [x0, x1] = slotCell(i - visible.a, visible, left, width);
      ctx.fillStyle = type > 0 ? 'rgba(0,164,120,.30)' : 'rgba(238,111,43,.30)';
      ctx.fillRect(x0, top, Math.max(5, x1 - x0), h - top - bottom);
    }
    ctx.restore();
  }
  function drawTradeFlow() {
    if (!bars.length || section.classList.contains('chart-collapsed')) return;
    const visible = view(),
      { delta: deltas, cvd: cumulative, breaks, origins, absorption } = tradeFlowValues(),
      origin = origins[visible.b];
    section.querySelector('.trade-cvd-origin').textContent = origin >= 0 ? '· ' + time(bars[origin].time) + '부터 누적' : '· 체결 데이터 대기';
    for (const [canvas, values, histogram] of [
      [delta, deltas, true],
      [cvd, cumulative, false],
    ]) {
      const [ctx, w, h] = setup(canvas),
        left = chartLeft(canvas),
        right = chartRight(w, left),
        top = 12,
        bottom = 16;
      ctx.clearRect(0, 0, w, h);
      paintAbsorption(canvas, visible, absorption, top, bottom);
      const slice = values.slice(visible.a, visible.b + 1).filter(Number.isFinite);
      if (!slice.length) {
        ctx.fillStyle = '#6a7480';
        ctx.fillText('체결 데이터 불러오는 중', left, top + 20);
        continue;
      }
      let lo = Math.min(...slice),
        hi = Math.max(...slice);
      if (histogram) {
        lo = Math.min(0, lo);
        hi = Math.max(0, hi);
      }
      if (hi === lo) {
        hi += 1;
        lo -= 1;
      }
      const pad = (hi - lo) * 0.08;
      hi += pad;
      lo -= pad;
      const x = (i) => left + (w - left - right) * warp(slotQ(i - visible.a, visible)),
        y = (v) => top + ((hi - v) / (hi - lo)) * (h - top - bottom);
      ctx.strokeStyle = '#c4cad0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (lo <= 0 && hi >= 0) {
        ctx.moveTo(left, y(0));
        ctx.lineTo(w - right, y(0));
      }
      ctx.stroke();
      ctx.font = '10px system-ui';
      ctx.fillStyle = '#5f6a74';
      ctx.textAlign = 'right';
      ctx.fillText(hi.toFixed(1), left - 4, top + 4);
      ctx.fillText(lo.toFixed(1), left - 4, h - bottom);
      if (histogram) {
        const width = Math.max(1, Math.min(8, ((w - left - right) / Math.max(1, slice.length)) * 0.7));
        for (let i = visible.a; i <= visible.b; i++) {
          const value = values[i];
          if (!Number.isFinite(value)) continue;
          ctx.fillStyle = value >= 0 ? '#e04a53' : '#3281cc';
          ctx.fillRect(x(i) - width / 2, Math.min(y(value), y(0)), width, Math.max(1, Math.abs(y(value) - y(0))));
        }
      } else {
        ctx.strokeStyle = '#7650ba';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let active = false;
        for (let i = visible.a; i <= visible.b; i++) {
          const value = values[i];
          if (!Number.isFinite(value)) {
            active = false;
            continue;
          }
          if (active && !breaks[i]) ctx.lineTo(x(i), y(value));
          else {
            ctx.moveTo(x(i), y(value));
            active = true;
          }
        }
        ctx.stroke();
      }
    }
  }
  const previousMerge = merge;
  merge = (...a) => {
    flowMemo = null;
    previousMerge(...a);
  };
  const previousRender = render;
  render = () => {
    previousRender();
    if (bars.length) paintAbsorption(pc, view(), tradeFlowValues().absorption, 14, 30);
    drawTradeFlow();
    if (drag && (drag.canvas === delta || drag.canvas === cvd)) drawSelection();
  };
  for (const canvas of [delta, cvd]) {
    canvas.tabIndex = 0;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!bars.length || !e.deltaY) return;
        e.preventDefault();
        viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.deltaY > 0 ? -1 : 1) * Math.max(1, Math.floor(viewCount * 0.25))));
        render();
        publishView();
      },
      { passive: false },
    );
    let start = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (!bars.length || (e.button !== 0 && e.button !== 2)) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      start = { id: e.pointerId, x: e.clientX, button: e.button, touch: e.pointerType === 'touch' };
      drag = { canvas, button: e.button, x: e.clientX, current: e.clientX };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!bars.length) return;
      if (start && drag?.canvas === canvas) {
        drag.current = e.clientX;
        render();
        return;
      }
      const rect = canvas.getBoundingClientRect(),
        v = view(),
        L = chartLeft(canvas),
        width = Math.max(1, rect.width - L - chartRight(rect.width, L)),
        index = indexFromQ((e.clientX - rect.left - L) / width, v);
      pointer = { canvas, x: e.clientX, y: e.clientY, time: bars[index].time };
      sendLinkedPointer(true, canvas, e.clientX, e.clientY);
      drawPointers();
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!start || start.id !== e.pointerId) return;
      const move = e.clientX - start.x,
        rect = canvas.getBoundingClientRect(),
        v = view(),
        L = chartLeft(canvas),
        width = Math.max(1, rect.width - L - chartRight(rect.width, L)),
        index = (x) => indexFromQ((x - rect.left - L) / width, v);
      if (Math.abs(move) > 20) {
        const zoomIn = start.touch ? move > 0 : start.button === 0;
        if (zoomIn) {
          const a = index(start.x),
            b = index(e.clientX);
          viewCount = Math.max(2, Math.abs(b - a) + 1);
          viewEnd = Math.max(a, b);
        } else {
          const center = index(start.x);
          viewCount = Math.min(bars.length, Math.ceil(viewCount * 1.8));
          viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, center + Math.floor(viewCount / 2)));
        }
      }
      drag = null;
      start = null;
      render();
      if (Math.abs(move) > 20) publishView();
    });
    canvas.addEventListener('pointercancel', () => {
      start = null;
      drag = null;
      render();
    });
    canvas.addEventListener('pointerleave', () => {
      if (start) return;
      pointer = null;
      sendLinkedPointer(false);
      drawPointers();
    });
    canvas.addEventListener('keydown', (e) => {
      if (!bars.length || !['ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.key === 'ArrowLeft' ? -1 : 1)));
      render();
      publishView();
    });
  }
  addEventListener('resize', drawTradeFlow);
  drawTradeFlow();
})();

// ===== RSI (수정이동평균) =====
(() => {
  const margin = () => { try { const n = Number(localStorage.getItem('spy-rsi-margin-v1')); return Number.isFinite(n) ? Math.max(0, Math.min(19.9, n)) : 0; } catch { return 0; } };
  const section = document.createElement('section');
  section.className = 'small';
  section.innerHTML = '<h2>RSI · 14</h2><canvas id="rsiChart" aria-label="RSI 차트"></canvas>';
  document.getElementById('signedER').closest('section').after(section);
  const canvas = section.querySelector('canvas');
  let cachedBars = null, cachedLength = 0, cachedClose = null, cached = [];
  const previousMerge = merge;
  merge = (...args) => { cachedBars = null; return previousMerge(...args); };
  function values() {
    if (cachedBars === bars && cachedLength === bars.length && cachedClose === bars.at(-1)?.close) return cached;
    cachedBars = bars; cachedLength = bars.length; cachedClose = bars.at(-1)?.close;
    cached = Array(bars.length).fill(null);
    let gain = 0, loss = 0;
    for (let i = 1; i < bars.length; i++) {
      const delta = bars[i].close - bars[i - 1].close;
      if (i <= 14) { gain += Math.max(delta, 0); loss += Math.max(-delta, 0); }
      else { gain = (gain * 13 + Math.max(delta, 0)) / 14; loss = (loss * 13 + Math.max(-delta, 0)) / 14; }
      if (i === 14) { gain /= 14; loss /= 14; }
      if (i >= 14) cached[i] = gain + loss === 0 ? 50 : loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
    return cached;
  }
  function smoothValues() {
    const raw = values(), n = Number(localStorage.getItem('spy-rsi-smooth-v1')) || 1;
    const alpha = 2 / (Math.max(1, Math.min(50, n)) + 1);
    let previous = null;
    return raw.map(v => { if (!Number.isFinite(v)) return null; previous = previous === null ? v : previous + alpha * (v - previous); return previous; });
  }
  function draw() {
    if (section.classList.contains('chart-collapsed') || !bars.length) return;
    const [c, w, h] = setup(canvas), v = view(), L = chartLeft(canvas), R = chartRight(w, L), T = 14, B = 18;
    const x = i => L + (w - L - R) * warp(slotQ(i, v));
    const y = z => T + (100 - z) * (h - T - B) / 100;
    const visible = smoothValues().slice(v.a, v.b + 1), m = margin();
    c.clearRect(0, 0, w, h); c.fillStyle = '#fff'; c.fillRect(L, T, w - L - R, h - T - B);
    c.save();
    c.beginPath(); c.rect(L, T, w - L - R, h - T - B); c.clip();
    for (let i = 0; i < visible.length; i++) {
      const value = visible[i];
      if (!Number.isFinite(value) || (value > 30 + m && value < 70 - m)) continue;
      c.fillStyle = value <= 30 + m ? 'rgba(24,100,225,.22)' : 'rgba(224,38,48,.22)';
      const [cx0, cx1] = slotCell(i, v, L, w - L - R);
      const left = i ? cx0 : L;
      const right = i + 1 < visible.length ? cx1 : w - R;
      c.fillRect(left, T, Math.max(1, right - left), h - T - B);
    }
    c.restore();
    c.strokeStyle = '#98a3ad'; c.setLineDash([2, 3]);
    for (const n of [0, 50, 100]) { c.beginPath(); c.moveTo(L, y(n)); c.lineTo(w - R, y(n)); c.stroke(); c.fillStyle = '#37404b'; c.font = '10px system-ui'; c.textAlign = 'right'; c.fillText(String(n), L - 5, y(n) + 3); }
    c.setLineDash([]);
    for (const [level, color] of [[70, '#c52231'], [30, '#155bc0']]) {
      c.strokeStyle = color; c.lineWidth = 1.5; c.beginPath(); c.moveTo(L, y(level)); c.lineTo(w - R, y(level)); c.stroke();
      c.fillStyle = color; c.font = 'bold 10px system-ui'; c.textAlign = 'right'; c.fillText(String(level), L - 5, y(level) + 3);
    }
    line(c, visible, x, y, '#7952a2', 1.8);
    drawTimeGrid(c, w, h, v, bars.slice(v.a, v.b + 1), x, T, B);
  }
  window.__rsiIndicatorData = values;
  window.__rsiSmoothData = smoothValues;
  window.__rsiMargin = margin;
  addEventListener('storage', e => { if (e.key === 'spy-rsi-margin-v1' || e.key === 'spy-rsi-smooth-v1') render(); });
  const previous = render;
  render = () => { previous(); draw(); if (drag?.canvas === canvas) drawSelection(); };
  for (const targetCanvas of [canvas]) {
    const canvas = targetCanvas;
    canvas.tabIndex = 0;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!bars.length || !e.deltaY) return;
        e.preventDefault();
        viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.deltaY > 0 ? -1 : 1) * Math.max(1, Math.floor(viewCount * 0.25))));
        render();
        publishView();
      },
      { passive: false },
    );
    let start = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (!bars.length || (e.button !== 0 && e.button !== 2)) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      start = { id: e.pointerId, x: e.clientX, button: e.button, touch: e.pointerType === 'touch' };
      drag = { canvas, button: e.button, x: e.clientX, current: e.clientX };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!bars.length) return;
      if (start && drag?.canvas === canvas) {
        drag.current = e.clientX;
        render();
        return;
      }
      const rect = canvas.getBoundingClientRect(),
        v = view(),
        L = chartLeft(canvas),
        width = Math.max(1, rect.width - L - chartRight(rect.width, L)),
        index = indexFromQ((e.clientX - rect.left - L) / width, v);
      pointer = { canvas, x: e.clientX, y: e.clientY, time: bars[index].time };
      sendLinkedPointer(true, canvas, e.clientX, e.clientY);
      drawPointers();
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!start || start.id !== e.pointerId) return;
      const move = e.clientX - start.x,
        rect = canvas.getBoundingClientRect(),
        v = view(),
        L = chartLeft(canvas),
        width = Math.max(1, rect.width - L - chartRight(rect.width, L)),
        index = (x) => indexFromQ((x - rect.left - L) / width, v);
      if (Math.abs(move) > 20) {
        const zoomIn = start.touch ? move > 0 : start.button === 0;
        if (zoomIn) {
          const a = index(start.x),
            b = index(e.clientX);
          viewCount = Math.max(2, Math.abs(b - a) + 1);
          viewEnd = Math.max(a, b);
        } else {
          const center = index(start.x);
          viewCount = Math.min(bars.length, Math.ceil(viewCount * 1.8));
          viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, center + Math.floor(viewCount / 2)));
        }
      }
      drag = null;
      start = null;
      render();
      if (Math.abs(move) > 20) publishView();
    });
    canvas.addEventListener('pointercancel', () => {
      start = null;
      drag = null;
      render();
    });
    canvas.addEventListener('pointerleave', () => {
      if (start) return;
      pointer = null;
      sendLinkedPointer(false);
      drawPointers();
    });
    canvas.addEventListener('keydown', (e) => {
      if (!bars.length || !['ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      viewEnd = Math.max(viewCount - 1, Math.min(bars.length - 1, viewEnd + (e.key === 'ArrowLeft' ? -1 : 1)));
      render();
      publishView();
    });
  }

})();

// ===== 시점 표시선(클릭) =====
(() => {
  if (!embedded) return;
  const markers = new Set();
  const chartCanvases = [
    pc,
    wc,
    wrc,
    document.getElementById('signedER'),
    document.getElementById('mfiChart'),
    document.getElementById('tradeDeltaChart'),
    document.getElementById('tradeCvdChart'),
    document.getElementById('smiSumChart'),
    document.getElementById('rsiChart'),
  ].filter(Boolean);
  function xForTime(t, v, w, L) {
    if (!bars.length || t < bars[v.a].time || t > bars[v.b].time) return null;
    let i = nearestBar(t);
    if (bars[i].time > t && i > v.a) i--;
    let position = i;
    if (i < v.b && bars[i].time < t) {
      const span = bars[i + 1].time - bars[i].time;
      if (span > tfMs * 2) return null;
      position += (t - bars[i].time) / span;
    }
    return L + (w - L - chartRight(w, L)) * warp(slotQ(position - v.a, v));
  }
  function paintMarkers() {
    if (!bars.length || !markers.size) return;
    const v = view();
    for (const canvas of chartCanvases) {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const [c, w, h] = setup(canvas),
        L = chartLeft(canvas),
        bottom = canvas === pc ? 30 : 18;
      c.save();
      c.setLineDash([]);
      for (const t of markers) {
        const x = xForTime(t, v, w, L);
        if (x === null) continue;
        c.strokeStyle = 'rgba(255,255,255,.9)';
        c.lineWidth = 5;
        c.beginPath();
        c.moveTo(x, 14);
        c.lineTo(x, h - bottom);
        c.stroke();
        c.strokeStyle = '#d826a5';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(x, 14);
        c.lineTo(x, h - bottom);
        c.stroke();
        if (innerWidth < 430) {
          const label = time(t);
          c.font = 'bold 10px system-ui';
          c.textBaseline = 'middle';
          c.textAlign = 'left';
          const boxWidth = c.measureText(label).width + 10,
            boxX = Math.max(1, Math.min(w - boxWidth - 1, x - boxWidth / 2));
          c.fillStyle = 'rgba(255,253,247,.97)';
          c.fillRect(boxX, 16, boxWidth, 18);
          c.strokeStyle = '#a71781';
          c.lineWidth = 1;
          c.strokeRect(boxX + 0.5, 16.5, boxWidth - 1, 17);
          c.fillStyle = '#7c155f';
          c.fillText(label, boxX + 5, 25);
        }
      }
      c.restore();
    }
  }
  const previousRender = render;
  render = () => {
    previousRender();
    paintMarkers();
  };
  for (const canvas of chartCanvases) {
    let press = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0 && e.isPrimary !== false) press = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointercancel', () => {
      press = null;
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!press || press.id !== e.pointerId) return;
      const start = press;
      press = null;
      if (e.button !== 0 || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5 || !bars.length) return;
      const rect = canvas.getBoundingClientRect(),
        x = e.clientX - rect.left,
        v = view(),
        L = chartLeft(canvas),
        bottom = canvas === pc ? 30 : 18;
      if (x < L || x > rect.width - chartRight(rect.width, L) || e.clientY - rect.top < 14 || e.clientY - rect.top > rect.height - bottom) return;
      let nearest = null,
        distance = 8;
      for (const t of markers) {
        const px = xForTime(t, v, rect.width, L);
        if (px !== null && Math.abs(px - x) < distance) {
          nearest = t;
          distance = Math.abs(px - x);
        }
      }
      let action, t;
      if (nearest !== null) {
        t = nearest;
        action = 'remove';
        markers.delete(t);
      } else {
        const index = indexFromQ((x - L) / Math.max(1, rect.width - L - chartRight(rect.width, L)), v);
        t = bars[index].time;
        action = 'add';
        markers.add(t);
      }
      render();
      parent.postMessage({ type: 'linked-price-marker', action, time: t }, '*');
    });
  }
  addEventListener('message', (e) => {
    if (e.source !== parent || e.data?.type !== 'linked-price-marker' || !Number.isFinite(e.data.time)) return;
    if (e.data.action === 'add') markers.add(e.data.time);
    else if (e.data.action === 'remove') markers.delete(e.data.time);
    else return;
    render();
  });
})();

// ===== 30봉 확대 보기 =====
(() => {
  if (!embedded) return;
  const lens = document.createElement('canvas');
  lens.setAttribute('aria-label', '주변 30봉 확대');
  Object.assign(lens.style, {
    position: 'fixed',
    zIndex: '6',
    display: 'none',
    width: '260px',
    height: '145px',
    background: 'var(--tone-panel,#fffdf7)',
    border: '1px solid var(--tone-border,#aab4be)',
    borderRadius: '5px',
    boxShadow: '0 3px 10px rgba(0,0,0,.25)',
    pointerEvents: 'none',
  });
  document.body.append(lens);
  let lensEnabled = true;
  try { lensEnabled = localStorage.getItem('spy-chart-lens-v1') !== 'false'; } catch {}
  addEventListener('message', e => {
    if (e.source !== parent || e.data?.type !== 'chart-lens-setting') return;
    lensEnabled = e.data.enabled;
    if (!lensEnabled) lens.style.display = 'none';
  });
  const original = drawPointers,
    targets = [
      pc,
      wc,
      wrc,
      document.getElementById('signedER'),
      document.getElementById('mfiChart'),
      document.getElementById('tradeDeltaChart'),
      document.getElementById('tradeCvdChart'),
      document.getElementById('smiSumChart'),
      document.getElementById('rsiChart'),
    ].filter(Boolean);
  drawPointers = () => {
    original();
    if (!lensEnabled || !pointer || pointer.remote || !targets.includes(pointer.canvas) || !bars.length || drag) {
      lens.style.display = 'none';
      return;
    }
    const target = pointer.canvas,
      rect = target.getBoundingClientRect(),
      leftChart = chartLeft(target),
      px = pointer.x - rect.left,
      py = pointer.y - rect.top,
      bottomChart = target === pc ? 30 : 18;
    if (px < leftChart || px > rect.width - chartRight(rect.width, leftChart) || py < 14 || py > rect.height - bottomChart) {
      lens.style.display = 'none';
      return;
    }
    tip.style.display = 'none';
    queueMicrotask(() => {
      if (pointer && !pointer.remote && targets.includes(pointer.canvas)) tip.style.display = 'none';
    });
    const selected = nearestBar(pointer.time),
      start = Math.max(0, Math.min(selected - 15, bars.length - 30)),
      subset = bars.slice(start, start + 30),
      d = devicePixelRatio || 1,
      w = 260,
      h = 145;
    lens.width = Math.round(w * d);
    lens.height = Math.round(h * d);
    const c = lens.getContext('2d');
    c.setTransform(d, 0, 0, d, 0, 0);
    c.clearRect(0, 0, w, h);
    c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--tone-text').trim() || '#202a35';
    c.font = 'bold 11px system-ui';
    c.textAlign = 'left';
    c.textBaseline = 'top';
    c.fillText(time(bars[selected].time), 10, 6);
    const gp = gapPrefix(),
      left = target === pc ? 12 : 38,
      right = 10,
      top = 25,
      bottom = 12,
      step = (w - left - right) / Math.max(1, subset.length + gp[start + subset.length - 1] - gp[start]),
      xl = (j) => left + (j + gp[start + j] - gp[start] + 0.5) * step,
      mark = xl(selected - start);
    c.fillStyle = 'rgba(245,193,55,.23)';
    c.fillRect(mark - step / 2, top, step, h - top - bottom);
    if (target === pc) {
      const lo = Math.min(...subset.map((b) => b.low)),
        hi = Math.max(...subset.map((b) => b.high)),
        range = hi - lo || Math.max(Math.abs(hi) * 0.001, 1e-8),
        y = (value) => top + ((hi - value) * (h - top - bottom)) / range;
      for (let j = 0; j < subset.length; j++) {
        const b = subset[j],
          x = xl(j);
        c.strokeStyle = c.fillStyle = b.close >= b.open ? '#d52b36' : '#2864d7';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(x, y(b.high));
        c.lineTo(x, y(b.low));
        c.stroke();
        c.fillRect(x - Math.min(4, step * 0.32), Math.min(y(b.open), y(b.close)), Math.min(8, step * 0.64), Math.max(1, Math.abs(y(b.open) - y(b.close))));
      }
    } else {
      const dual = window.__dualIndicatorData?.(),
        arrays =
          target === wc
            ? [dual?.wr1, dual?.wr2]
            : target === wrc
              ? [dual?.s1, dual?.s2]
              : target.id === 'signedER'
                ? [window.__emaGapExport?.().values]
                : target.id === 'tradeDeltaChart'
                  ? [window.__tradeFlowData?.().delta]
                  : target.id === 'tradeCvdChart'
                    ? [window.__tradeFlowData?.().cvd]
                    : target.id === 'rsiChart' ? [window.__rsiSmoothData?.()] : [window.__mfiIndicatorData?.()],
        parts =
          target.id === 'smiSumChart'
            ? [
                dual.s1
                  .slice(start, start + subset.length)
                  .map((v, i) => (Number.isFinite(v) && Number.isFinite(dual.s2[start + i]) ? v + dual.s2[start + i] : null)),
              ]
            : arrays.map((a) => a?.slice(start, start + subset.length) || []),
        finite = parts.flat().filter(Number.isFinite);
      if (finite.length) {
        const opts = window.__dualIndicatorSettings?.() || {},
          mfi = window.__mfiIndicatorSettings?.() || {},
          isWr = target === wc,
          isSmi = target === wrc,
          isMfi = target.id === 'mfiChart' || target.id === 'rsiChart',
          isEr = target.id === 'signedER',
          levels = isWr
            ? [
                [-20, '#c52231'],
                [-50, '#9a8c65'],
                [-80, '#155bc0'],
              ]
            : isSmi
              ? [
                  [opts.dualSmiOver, '#c52231'],
                  [0, '#6c7280'],
                  [opts.dualSmiUnder, '#155bc0'],
                ]
              : isMfi
                ? [
                    [target.id === 'rsiChart' ? 70 : mfi.mfiOver, '#c52231'],
                    [50, '#9a8c65'],
                    [target.id === 'rsiChart' ? 30 : mfi.mfiUnder, '#155bc0'],
                  ]
                : [[0, '#6c7280']],
          lo = target.id === 'smiSumChart' ? -200 : isWr ? -100 : isSmi ? -100 : isMfi ? 0 : Math.min(0, ...finite),
          hi = target.id === 'smiSumChart' ? 200 : isWr ? 0 : isSmi || isMfi ? 100 : Math.max(0, ...finite),
          range = hi - lo || 1,
          y = (z) => top + ((hi - z) * (h - top - bottom)) / range,
          x = xl;
        if (target.id === 'rsiChart') {
          c.save();
          c.beginPath(); c.rect(left, top, w - left - right, h - top - bottom); c.clip();
          const a = parts[0], margin = window.__rsiMargin?.() || 0;
          for (let i = 0; i < a.length; i++) {
            const value = a[i];
            if (!Number.isFinite(value) || (value > 30 + margin && value < 70 - margin)) continue;
            c.fillStyle = value <= 30 + margin ? 'rgba(24,100,225,.22)' : 'rgba(224,38,48,.22)';
            c.fillRect(xl(i) - step / 2, top, step, h - top - bottom);
          }
          c.restore();
        }
        c.save();
        c.font = '10px system-ui';
        c.textAlign = 'right';
        c.textBaseline = 'middle';
        for (const [value, color] of levels) {
          if (!Number.isFinite(value) || value < lo || value > hi) continue;
          const yy = y(value);
          c.strokeStyle = color;
          c.globalAlpha = 0.65;
          c.setLineDash(value === 0 ? [] : [4, 3]);
          c.beginPath();
          c.moveTo(left, yy);
          c.lineTo(w - right, yy);
          c.stroke();
          c.globalAlpha = 1;
          c.fillStyle = color;
          c.fillText(isEr ? value.toFixed(2) : String(value), left - 4, yy);
        }
        c.restore();
        c.save();
        c.beginPath();
        c.rect(left, top, w - left - right, h - top - bottom);
        c.clip();
        parts.forEach((a, i) => {
          if (target.id === 'signedER') {
            for (let j = 1; j < a.length; j++) {
              if (!Number.isFinite(a[j - 1]) || !Number.isFinite(a[j])) continue;
              c.strokeStyle = a[j] >= 0 ? '#e23e48' : '#2587e8';
              c.lineWidth = 1.5;
              c.beginPath();
              c.moveTo(x(j - 1), y(a[j - 1]));
              c.lineTo(x(j), y(a[j]));
              c.stroke();
            }
          } else line(c, target.id === 'rsiChart' ? (window.__rsiSmoothData?.().slice(start, start + subset.length) || a) : a, x, y, target.id === 'rsiChart' ? '#7952a2' : target.id === 'mfiChart' || target.id === 'smiSumChart' ? '#b453d5' : i ? '#151515' : '#f26522', 1.5);
        });
        c.restore();
        const selectedValues = parts.map((a) => a[selected - start]).filter(Number.isFinite);
        if (selectedValues.length) {
          c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--tone-text').trim() || '#202a35';
          c.font = '10px system-ui';
          c.textAlign = 'right';
          c.textBaseline = 'top';
          c.fillText(selectedValues.map((v) => v.toFixed(2)).join(' / '), w - 8, 6);
        }
      } else {
        c.fillStyle = '#777';
        c.fillText('데이터 없음', left, top + 8);
      }
    }
    lens.style.left = Math.max(0, Math.min(innerWidth - w - 4, pointer.x + 14)) + 'px';
    lens.style.top = Math.max(0, Math.min(innerHeight - h - 4, pointer.y + 14)) + 'px';
    lens.style.display = 'block';
  };
  for (const target of targets) {
    target.addEventListener('pointerleave', () => {
      lens.style.display = 'none';
    });
    target.addEventListener('pointerdown', () => {
      lens.style.display = 'none';
    });
  }
})();

// ===== 차트 숨김/표시 =====
(() => {
  const key = 'spy-dashboard-chart-visibility-v1',
    items = [
      ['price', pc],
      ['rsi', document.getElementById('rsiChart')],
      ['gap', wrc],
      ['ema-gap', document.getElementById('signedER')],
    ];
  let hidden = {};
  try {
    hidden = JSON.parse(localStorage.getItem(key) || '{}') || {};
  } catch {}
  const controls = new Map();
  const apply = (name, isHidden) => {
    const item = controls.get(name);
    if (!item) return;
    item.section.classList.toggle('chart-collapsed', isHidden);
    item.button.textContent = isHidden ? '표시' : '숨김';
    item.button.setAttribute('aria-expanded', String(!isHidden));
    hidden[name] = isHidden;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}') || {};
      saved[name] = isHidden;
      localStorage.setItem(key, JSON.stringify(saved));
    } catch {}
    requestAnimationFrame(() => {
      render();
      parent.postMessage({ type: 'linked-chart-height', height: document.body.scrollHeight }, '*');
    });
  };
  for (const [name, canvas] of items) {
    const section = canvas?.closest('section');
    if (!section) continue;
    section.classList.add('chart-visibility-section');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chart-visibility-button';
    button.setAttribute(
      'aria-label',
      { price: '가격', rsi: 'RSI', gap: 'SMI', 'ema-gap': 'EMA 100 − EMA 200' }[name] + ' 차트 숨김 또는 표시',
    );
    section.prepend(button);
    controls.set(name, { section, button });
    button.addEventListener('click', () => {
      const isHidden = !section.classList.contains('chart-collapsed');
      apply(name, isHidden);
      parent.postMessage({ type: 'linked-chart-visibility', chart: name, hidden: isHidden }, '*');
    });
    apply(name, hidden[name] === true);
  }
  addEventListener('message', (e) => {
    if (e.source === parent && e.data?.type === 'linked-chart-visibility' && typeof e.data.hidden === 'boolean') apply(e.data.chart, e.data.hidden);
  });
})();

// ===== 제목 줄 =====
(() => {
  const latest = $('latestTime'),
    price = $('latestPrice'),
    previous = render;
  render = () => {
    previous();
    const v = bars.length ? view() : null,
      bar = v ? bars[v.b] : null;
    latest.textContent = bar ? time(bar.time) : '';
    if (bar) {
      const before = (bars[nearestBar(bar.time - 86400000)] ?? bar).close, // 24시간 전 종가와 비교
        diff = (bar.close / before - 1) * 100;
      price.textContent =
        bar.close.toLocaleString('ko-KR', { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + ' (' + (diff >= 0 ? '+' : '') + diff.toFixed(2) + '%)';
      price.className = diff >= 0 ? 'up' : 'down';
    }
    updateLegend();
  };
})();

// ===== 가격 차트 클릭 시 시간 이동 막대로 =====
(() => {
  if (!embedded) return;
  const section = pc.closest('section');
  section.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const rect = pc.getBoundingClientRect(),
      box = section.getBoundingClientRect(),
      inBox = e.clientY >= box.top && e.clientY <= box.bottom,
      inSideMargin = e.clientX < rect.left || e.clientX > rect.right;
    if (inBox && inSideMargin) {
      e.preventDefault();
      slider.focus({ preventScroll: true });
    }
  });
})();
(() => {
  if (!embedded) return;
  pc.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || !bars.length) return;
      const rect = pc.getBoundingClientRect(),
        v = view(),
        L = chartLeft(pc),
        width = rect.width - L - chartRight(rect.width, L),
        x = e.clientX - rect.left,
        y = e.clientY - rect.top;
      if (x < L || x > rect.width - chartRight(rect.width, L) || y < 14 || y > rect.height - 30) {
        slider.focus({ preventScroll: true });
        return;
      }
      const idx = indexFromQ((x - L) / Math.max(1, width), v),
        a = bars.slice(v.a, v.b + 1),
        ind = indicators(),
        series = [ind.eSuperFast, ind.eFast, ind.eMid, ind.eSlow, ind.eUltra, ind.eMax],
        values = series.flatMap((z) => z.slice(v.a, v.b + 1).filter(Number.isFinite)),
        lo = Math.min(...a.map((b) => b.low), ...values),
        hi = Math.max(...a.map((b) => b.high), ...values),
        bar = bars[idx],
        scale = (z) => 14 + ((hi - z) * (rect.height - 44)) / (hi - lo || 1),
        step = width / Math.max(1, v.b - v.a),
        barX = L + width * warp(slotQ(idx - v.a, v)),
        hit = Math.abs(x - barX) <= Math.max(4, Math.min(8, step * 0.4)) && y >= scale(bar.high) - 5 && y <= scale(bar.low) + 5;
      if (!hit) slider.focus({ preventScroll: true });
    },
    { capture: true },
  );
})();

// ===== 이전/다음 봉 버튼 =====
(() => {
  if (!embedded) return;
  const row = document.createElement('div');
  row.className = 'price-timeline-row';
  slider.before(row);
  const left = document.createElement('button'),
    right = document.createElement('button');
  for (const [button, direction, label] of [
    [left, -1, '이전 봉'],
    [right, 1, '다음 봉'],
  ]) {
    button.type = 'button';
    button.className = 'price-timeline-step';
    button.textContent = direction < 0 ? '◀' : '▶';
    button.setAttribute('aria-label', label);
    let delay = null,
      repeat = null,
      pointerId = null;
    const stop = () => {
      clearTimeout(delay);
      clearInterval(repeat);
      delay = repeat = null;
      pointerId = null;
    };
    const move = () => {
      if (!bars.length) return;
      const next = Math.max(Number(slider.min), Math.min(Number(slider.max), Number(slider.value) + direction));
      if (next === Number(slider.value)) return;
      slider.value = String(next);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    };
    button.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || pointerId !== null) return;
      e.preventDefault();
      pointerId = e.pointerId;
      button.setPointerCapture(e.pointerId);
      move();
      delay = setTimeout(() => {
        repeat = setInterval(move, 180);
      }, 350);
    });
    button.addEventListener('pointerup', stop);
    button.addEventListener('pointercancel', stop);
    button.addEventListener('lostpointercapture', stop);
    button.addEventListener('keydown', (e) => {
      if (e.repeat || !['Enter', ' '].includes(e.key)) return;
      e.preventDefault();
      move();
    });
    button.addEventListener('contextmenu', (e) => e.preventDefault());
    button.addEventListener('dragstart', (e) => e.preventDefault());
  }
  row.append(left, slider, right);
})();

// ===== 차트 순서 =====
(() => {
  if (!embedded) return;
  const ids = ['price', 'wratio', 'smiSumChart', 'signedER', 'rsiChart', 'tradeDeltaChart'].filter((id) => document.getElementById(id)),
    storage = source === 'excel' ? 'spy-williams-card-order-excel-v2' : 'spy-williams-card-order-v1',
    cards = new Map(ids.map((id) => [id, document.getElementById(id)?.closest('section')]).filter(([, section]) => section));
  if (cards.size !== ids.length) return;
  function valid(a) {
    return Array.isArray(a) && a.length === ids.length && new Set(a).size === ids.length && a.every((id) => cards.has(id));
  }
  let order = ids.slice();
  try {
    const saved = JSON.parse(localStorage.getItem(storage) || 'null');
    if (valid(saved)) order = saved;
    else if (Array.isArray(saved)) {
      const existing = [...new Set(saved.filter((id) => cards.has(id)))];
      const next = [...existing, ...ids.filter((id) => !existing.includes(id))];
      if (valid(next)) order = next;
    }
  } catch {}
  function apply(next) {
    if (!valid(next)) return;
    order = next.slice();
    order.forEach((id, i) => cards.get(id).style.setProperty('order', String(10 + i), 'important'));
    try {
      localStorage.setItem(storage, JSON.stringify(order));
    } catch {}
    requestAnimationFrame(() => {
      render();
      parent.postMessage({ type: 'linked-chart-height', height: document.body.scrollHeight }, '*');
    });
  }
  function move(id, target, after) {
    if (id === target) return;
    const next = order.filter((x) => x !== id),
      i = next.indexOf(target);
    if (i < 0) return;
    next.splice(i + (after ? 1 : 0), 0, id);
    apply(next);
    parent.postMessage({ type: 'linked-chart-card-order', order: next }, '*');
  }
  for (const [id, section] of cards) {
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'chart-reorder-handle';
    handle.textContent = '↕';
    handle.title = '차트 순서 이동: 드래그 또는 방향키';
    handle.setAttribute(
      'aria-label',
      {
        price: '가격',
        will: 'Williams',
        wratio: 'SMI',
        smiSumChart: 'SMI 합산',
        signedER: 'EMA 100 − EMA 200',
        rsiChart: 'RSI',
        tradeDeltaChart: '체결 델타·CVD',
      }[id] + ' 차트 순서 이동',
    );
    section.prepend(handle);
    let target = null;
    const clear = () => {
      section.classList.remove('chart-reorder-dragging');
      for (const card of cards.values()) card.classList.remove('chart-reorder-target');
      target = null;
    };
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      handle.setPointerCapture(e.pointerId);
      section.classList.add('chart-reorder-dragging');
    });
    handle.addEventListener('pointermove', (e) => {
      if (!handle.hasPointerCapture(e.pointerId)) return;
      for (const card of cards.values()) card.classList.remove('chart-reorder-target');
      target = null;
      for (const [key, card] of cards) {
        if (key === id) continue;
        const r = card.getBoundingClientRect();
        if (e.clientY >= r.top && e.clientY <= r.bottom && e.clientX >= r.left && e.clientX <= r.right) {
          target = { key, after: e.clientY > r.top + r.height / 2 };
          card.classList.add('chart-reorder-target');
          break;
        }
      }
    });
    handle.addEventListener('pointerup', (e) => {
      if (!handle.hasPointerCapture(e.pointerId)) return;
      const dest = target;
      clear();
      if (dest) move(id, dest.key, dest.after);
    });
    handle.addEventListener('pointercancel', clear);
    handle.addEventListener('keydown', (e) => {
      if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const i = order.indexOf(id),
        j = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (j >= 0 && j < order.length) move(id, order[j], j > i);
    });
  }
  addEventListener('message', (e) => {
    if (e.source === parent && e.data?.type === 'linked-chart-card-order' && valid(e.data.order)) apply(e.data.order);
  });
  apply(order);
})();

// ===== Williams 일치 알림 =====
(() => {
  return; // Williams 알림은 사용하지 않는다.
  if (!embedded) return;
  const section = pc.closest('section');
  section.style.position = 'relative';
  const alert = document.createElement('button');
  alert.type = 'button';
  alert.className = 'williams-match-alert';
  alert.textContent = '100=200일치, 과매수/과매도 매매';
  alert.title = '누르면 닫기';
  alert.hidden = true;
  let dismissed = false;
  alert.addEventListener('click', () => {
    dismissed = true;
    alert.hidden = true;
  });
  section.append(alert);
  const previous = render;
  render = () => {
    previous();
    if (!bars.length) {
      alert.hidden = true;
      return;
    }
    const data = window.__dualIndicatorData?.(),
      settings = window.__dualIndicatorSettings?.(),
      i = view().b,
      a = data?.wr1?.[i],
      b = data?.wr2?.[i],
      scale = Math.max(Math.abs(a), Math.abs(b));
    const matched =
      Number.isFinite(a) &&
      Number.isFinite(b) &&
      Number.isFinite(settings?.dualWrMatch) &&
      (scale === 0 || 100 * (1 - Math.abs(a - b) / scale) >= settings.dualWrMatch);
    if (!matched) dismissed = false;
    alert.hidden = !matched || dismissed;
  };
  render();
})();

// ===== 텔레그램 전송 표시(MFI) =====
(() => {
  if (source === 'excel') return;
  const canvas = document.getElementById('mfiChart');
  if (!canvas) return;
  let events = [],
    fingerprint = '';
  const note = document.createElement('div');
  note.textContent = '텔레그램: O 전송 성공 · X 전송 실패';
  note.style.cssText = 'font-size:10px;color:#56616b;text-align:right';
  const oldRender = render;
  render = () => {
    oldRender();
    if (!bars.length || !events.length) return;
    const v = view(),
      rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const [c, w, h] = setup(canvas),
      L = chartLeft(canvas),
      groups = new Map();
    for (const e of events) {
      if (!Number.isFinite(e.time) || !['sent', 'failed'].includes(e.status) || e.time < bars[v.a].time || e.time >= bars[v.b].time + tfMs) continue;
      let i = nearestBar(e.time);
      if (bars[i].time > e.time && i > 0) i--;
      if (i < v.a || i > v.b) continue;
      const key = bars[i].time,
        group = groups.get(key) || { i, events: [] };
      group.events.push(e);
      groups.set(key, group);
    }
    c.save();
    c.font = 'bold 10px system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'bottom';
    for (const group of groups.values()) {
      const x = L + (w - L - chartRight(w, L)) * warp(slotQ(group.i - v.a, v)),
        recent = group.events.slice(-5);
      recent.forEach((e, j) => {
        c.fillStyle = e.status === 'sent' ? '#107345' : '#c11729';
        c.fillText(e.status === 'sent' ? 'O' : 'X', x + (j - (recent.length - 1) / 2) * 3, h - 20 - j * 2);
      });
    }
    c.restore();
  };
  Hub.onAlerts((list) => {
    const next = JSON.stringify(list);
    if (next !== fingerprint) {
      fingerprint = next;
      events = list;
      render();
    }
  });
})();

// ===== MFI 조건 알림 표시 =====
(() => {
  return; // MFI 알림 서버를 구독하지 않는다.
  if (source === 'excel') return;
  const section = pc.closest('section');
  section.style.position = 'relative';
  const active = new Map(),
    seen = new Set();
  function update() {
    const now = Date.now(),
      v = bars.length ? view() : null,
      rect = pc.getBoundingClientRect(),
      box = section.getBoundingClientRect();
    for (const [id, item] of active) {
      if (now >= item.until) {
        item.line.remove();
        item.notice.remove();
        active.delete(id);
        continue;
      }
      let i = v ? nearestBar(item.time) : -1;
      if (i > 0 && bars[i].time > item.time) i--;
      const visible = v && i >= v.a && i <= v.b && bars[i].time <= item.time && item.time < bars[i].time + tfMs && rect.width > 0;
      item.line.hidden = !visible;
      if (visible) {
        const L = chartLeft(pc),
          x = L + (rect.width - L - chartRight(rect.width, L)) * warp(slotQ(i - v.a, v));
        item.line.style.left = rect.left - box.left + x + 'px';
        item.line.style.top = rect.top - box.top + 'px';
        item.line.style.height = rect.height + 'px';
      }
    }
  }
  function show(e, id) {
    const line = document.createElement('div'),
      notice = document.createElement('button');
    line.className = 'mfi-price-alert-line';
    line.dataset.direction = e.direction;
    notice.type = 'button';
    notice.className = 'mfi-price-alert-notice';
    notice.dataset.direction = e.direction;
    notice.textContent = 'MFI ' + (e.direction === 'over' ? '과매수' : '과매도') + ' 조건';
    notice.title = '클릭하여 닫기';
    const item = { time: e.time, until: e.time + 30000, line, notice };
    notice.addEventListener('click', () => {
      line.remove();
      notice.remove();
      active.delete(id);
    });
    section.append(line, notice);
    active.set(id, item);
    update();
  }
  const previous = render;
  render = () => {
    previous();
    update();
  };
  Hub.onAlerts((events) => {
    const now = Date.now();
    for (const e of events) {
      if (e.status !== 'sent' || !['over', 'under'].includes(e.direction) || !Number.isFinite(e.time) || e.time > now + 5000 || now - e.time >= 30000) continue;
      if (!Array.isArray(e.mfiMatches) || !e.mfiMatches.some((m) => m.key === symbol + '-' + tf)) continue;
      const id = e.time + ':' + e.direction;
      if (seen.has(id)) continue;
      seen.add(id);
      show(e, id);
    }
  });
  setInterval(update, 1000);
})();

// ===== 분기 만기 롤 세로선 (엑셀 NQ·ES) =====
// 엑셀 NQ·ES 연속 자료는 분기 만기 주간 월요일 개장 봉부터 다음 계약으로 바뀐다(2025~2026년 자료에서 확인).
// 그 자리에만 가는 점선을 긋고, 맨 아래 시간축에 아주 작게 ROLL 이라고 적는다.
(() => {
  if (source !== 'excel') return;
  const ROLL_KEY = 'spy-excel-roll-mark-v1',
    ROLL_DATES = [
      '2025-03-17',
      '2025-06-16',
      '2025-09-15',
      '2025-12-15',
      '2026-03-16',
      '2026-06-15',
      '2026-09-14',
      '2026-12-14',
      '2027-03-15',
      '2027-06-14',
      '2027-09-13',
      '2027-12-13',
    ],
    rolls = ROLL_DATES.map((d) => Date.parse(d + 'T00:00:00+09:00'));
  let enabled = true;
  try {
    enabled = localStorage.getItem(ROLL_KEY) !== '0';
  } catch {}
  // 롤 날의 첫 봉(개장 봉) 위치. 그 날 자료가 없으면 건너뛴다.
  function rollBars() {
    const out = [];
    for (const t of rolls) {
      let l = 0,
        r = bars.length;
      while (l < r) {
        const m = (l + r) >> 1;
        if (bars[m].time < t) l = m + 1;
        else r = m;
      }
      if (l < bars.length && bars[l].time - t < 12 * 3600000) out.push(l);
    }
    return out;
  }
  function drawRollMarks() {
    if (!enabled || !bars.length) return;
    const rect = pc.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const v = view(),
      hits = rollBars().filter((i) => i >= v.a && i <= v.b);
    if (!hits.length) return;
    const [c, w, h] = setup(pc),
      L = chartLeft(),
      R = chartRight(w, L),
      T = 14,
      B = 30;
    c.save();
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(104,112,120,.42)';
    for (const i of hits) {
      const x = L + (w - L - R) * warp(slotQ(i - v.a, v));
      c.setLineDash([3, 4]);
      c.beginPath();
      c.moveTo(x, T);
      c.lineTo(x, h - B);
      c.stroke();
      c.setLineDash([]);
      c.strokeStyle = 'rgba(104,112,120,.55)';
      c.beginPath();
      c.moveTo(x, h - B);
      c.lineTo(x, h - B + 3);
      c.stroke();
      // 맨 아래 시간축에만 작은 ROLL 표시(그 자리에 겹치는 시간 글자는 가린다).
      c.clearRect(x - 12, h - 14, 24, 13);
      c.font = 'bold 8px system-ui';
      c.textAlign = 'center';
      c.textBaseline = 'bottom';
      c.fillStyle = 'rgba(84,92,100,.9)';
      c.fillText('ROLL', x, h - 1);
      c.strokeStyle = 'rgba(104,112,120,.42)';
      c.textBaseline = 'alphabetic';
    }
    c.restore();
  }
  const previousRollRender = render;
  render = () => {
    previousRollRender();
    drawRollMarks();
  };
  // ⚙ 설정 시트에서 표시 여부를 바꾼다(이 브라우저의 모든 차트에 적용).
  const sheet = $('settingsSheet');
  if (sheet) {
    const head = document.createElement('h3'),
      label = document.createElement('label'),
      box = document.createElement('input');
    head.textContent = '분기 만기 롤';
    label.className = 'roll-setting';
    box.type = 'checkbox';
    box.id = 'rollMark';
    box.checked = enabled;
    label.append(box, ' 엑셀 NQ·ES 차트에 분기 롤 세로선 표시');
    sheet.append(head, label);
    box.addEventListener('change', () => {
      enabled = box.checked;
      try {
        localStorage.setItem(ROLL_KEY, enabled ? '1' : '0');
      } catch {}
      render();
    });
    addEventListener('storage', (e) => {
      if (e.key !== ROLL_KEY) return;
      try {
        enabled = localStorage.getItem(ROLL_KEY) !== '0';
      } catch {}
      box.checked = enabled;
      render();
    });
  }
})();

// ===== 시작 =====
// 한 화면 갱신당 한 번만 그린다. 숨겨진 패널은 다시 보일 때 그린다.
(() => {
  const draw = render;
  let frame = 0;
  render = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (!innerWidth) return;
      draw();
      drawPointers();
    });
  };
  window.__renderNow = draw;
})();
new ResizeObserver(() => render()).observe(document.querySelector('.stack'));
parent.postMessage({ type: 'frame-ready', symbol, tf, source }, '*');
load();
