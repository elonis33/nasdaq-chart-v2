'use strict';
const $ = (id) => document.getElementById(id),
  keys = [
    ['trade-simulation-v1-history', 1],
    ['trade-simulation-excel-v2-history', 2],
  ];
let selected = null;
function stats(record) {
  const initial = Number(record.initial),
    cash = Number(record.cash),
    pnl = Number.isFinite(initial) && Number.isFinite(cash) ? cash - initial : null,
    trades = Array.isArray(record.trades) ? record.trades : [],
    closed = trades.filter((t) => t.action === '청산'),
    wins = closed.filter((t) => Number.isFinite(t.net) && t.net > 0).length;
  return {
    pnl,
    returnPct: pnl !== null && initial > 0 ? (pnl / initial) * 100 : null,
    closed: closed.length,
    wins,
    winPct: closed.length ? (wins / closed.length) * 100 : null,
  };
}
function stamp(t) {
  return Number.isFinite(t) ? new Date(t + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : '—';
}
function number(v, d = 2) {
  return Number.isFinite(v) ? v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
}
function cell(row, value, cls) {
  const td = document.createElement('td');
  td.textContent = value;
  if (cls) td.className = cls;
  row.append(td);
  return td;
}
// 거래 기록에 남긴 진입 이유·메모를 한 줄 글자로 만든다.
function reasonText(t) {
  const parts = [];
  if (t.reason) parts.push(t.reason);
  if (t.memo) parts.push(t.memo);
  if (t.exitMemo) parts.push('청산: ' + t.exitMemo);
  return parts.join(' · ');
}
function recordReasonCell(row, record) {
  const td = document.createElement('td'),
    trades = Array.isArray(record.trades) ? record.trades : [],
    closed = trades.filter((t) => t.action === '청산'),
    counted = new Map(),
    memos = [];
  td.className = 'reason-cell';
  for (const t of closed.length ? closed : trades) if (t.reason) counted.set(t.reason, (counted.get(t.reason) || 0) + 1);
  for (const t of trades) for (const m of [t.memo, t.exitMemo]) if (m && !memos.includes(m)) memos.push(m);
  const tags = [...counted].map(([tag, n]) => (n > 1 ? `${tag} ×${n}` : tag));
  if (!tags.length && !memos.length) td.textContent = '—';
  else {
    if (tags.length) {
      const line = document.createElement('div');
      line.className = 'reason-tags';
      line.textContent = tags.join(' · ');
      td.append(line);
    }
    for (const m of memos.slice(0, 4)) {
      const line = document.createElement('div');
      line.className = 'reason-memo';
      line.textContent = '“' + m + '”';
      td.append(line);
    }
    if (memos.length > 4) {
      const line = document.createElement('div');
      line.className = 'reason-memo';
      line.textContent = `외 ${memos.length - 4}개`;
      td.append(line);
    }
  }
  row.append(td);
  return td;
}
// 청산 거래를 진입 이유별로 묶어 횟수·승률·평균 수익률·평균 손익을 낸다.
function reasonStats(items) {
  const groups = new Map();
  for (const item of items) {
    const trades = Array.isArray(item.record.trades) ? item.record.trades : [];
    for (const t of trades) {
      if (t.action !== '청산' || !Number.isFinite(Number(t.net))) continue;
      const tag = t.reason || t.positionBefore?.reason || '',
        notional = Number(t.positionBefore?.notional) || Number(t.notional) || Number(t.price) * Number(t.quantity),
        g = groups.get(tag) || { tag, n: 0, wins: 0, sumNet: 0, returns: [] };
      g.n++;
      if (Number(t.net) > 0) g.wins++;
      g.sumNet += Number(t.net);
      if (Number.isFinite(notional) && notional > 0) g.returns.push((Number(t.net) / notional) * 100);
      groups.set(tag, g);
    }
  }
  return [...groups.values()]
    .map((g) => ({
      tag: g.tag,
      n: g.n,
      winPct: (g.wins / g.n) * 100,
      avgPnl: g.sumNet / g.n,
      avgReturn: g.returns.length ? g.returns.reduce((a, b) => a + b, 0) / g.returns.length : null,
    }))
    .sort((a, b) => (a.tag === '' ? 1 : 0) - (b.tag === '' ? 1 : 0) || b.n - a.n || b.winPct - a.winPct);
}
function renderReasonStats(items) {
  const box = $('reasonStats'),
    body = $('reasonRows'),
    note = $('reasonNote'),
    groups = reasonStats(items);
  body.replaceChildren();
  box.hidden = !groups.length;
  if (!groups.length) return;
  for (const g of groups) {
    const row = document.createElement('tr'),
      small = g.n < 5;
    cell(row, g.tag || '태그 없음');
    const count = cell(row, String(g.n));
    if (small) {
      const mark = document.createElement('small');
      mark.className = 'small-sample';
      mark.textContent = ' 표본 적음';
      count.append(mark);
    }
    cell(row, number(g.winPct, 1) + '%');
    cell(row, g.avgReturn == null ? '—' : (g.avgReturn >= 0 ? '+' : '') + number(g.avgReturn) + '%', g.avgReturn == null ? '' : g.avgReturn >= 0 ? 'positive' : 'negative');
    cell(row, (g.avgPnl >= 0 ? '+' : '') + number(g.avgPnl), g.avgPnl >= 0 ? 'positive' : 'negative');
    body.append(row);
  }
  const tagged = groups.some((g) => g.tag);
  note.textContent =
    (tagged ? '' : '아직 진입 이유를 남긴 거래가 없어 전체를 ‘태그 없음’으로 묶었습니다. 게임 중 매수·매도 전에 이유를 고르면 여기에 이유별로 쌓입니다. ') +
    '청산 5건 미만인 이유는 ‘표본 적음’으로 표시했습니다. 우연에 따른 결과일 수 있고 과거 결과가 미래 수익을 보장하지 않습니다.';
}
function list() {
  const all = [];
  for (const [key, version] of keys) {
    try {
      const r = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(r))
        r.forEach((record, index) => {
          if (record && typeof record === 'object') all.push({ record, version, index, stats: stats(record) });
        });
    } catch {}
  }
  const selectedVersion = $('version').value,
    items = all.filter((x) => selectedVersion === 'all' || String(x.version) === selectedVersion),
    sort = $('sort').value;
  items.sort((a, b) =>
    sort === 'recent'
      ? (Number.isFinite(b.record.startedAt) ? b.record.startedAt : 0) - (Number.isFinite(a.record.startedAt) ? a.record.startedAt : 0)
      : sort === 'low'
        ? (a.stats.returnPct ?? Infinity) - (b.stats.returnPct ?? Infinity)
        : (b.stats.returnPct ?? -Infinity) - (a.stats.returnPct ?? -Infinity),
  );
  const root = $('rows');
  root.replaceChildren();
  items.forEach((item, i) => {
    const row = document.createElement('tr'),
      p = item.stats.returnPct;
    cell(row, String(i + 1));
    cell(row, item.version === 2 ? '엑셀' : '바이낸스');
    cell(row, Number.isFinite(item.record.startedAt) ? stamp(item.record.startedAt) : '기록 없음');
    cell(row, stamp(item.record.start));
    cell(row, p == null ? '—' : number(p) + '%', p == null ? '' : p >= 0 ? 'positive' : 'negative');
    cell(row, number(item.stats.pnl));
    cell(row, item.stats.winPct == null ? '—' : number(item.stats.winPct) + '%');
    cell(row, String(item.stats.closed));
    recordReasonCell(row, item.record);
    const target = cell(row, ''),
      button = document.createElement('button');
    button.type = 'button';
    button.textContent = '상세보기';
    button.addEventListener('click', () => detail(item));
    target.append(button);
    const replay = document.createElement('a');
    replay.textContent = '복기';
    replay.className = 'replay-link';
    replay.href = 'replay.html?version=' + item.version + '&index=' + item.index;
    target.append(replay);
    root.append(row);
  });
  $('status').textContent = items.length ? `저장된 게임 ${items.length}개 · 시간은 한국시간` : '이 브라우저에 표시할 게임 결과가 없습니다.';
  renderReasonStats(items);
  return items;
}
function detail(item) {
  selected = item;
  const r = item.record,
    st = item.stats;
  $('detail').hidden = false;
  $('detail-summary').textContent =
    `${item.version === 2 ? '엑셀' : '바이낸스'} · 게임 시작 ${Number.isFinite(r.startedAt) ? stamp(r.startedAt) : '기록 없음'} · 차트 시작 ${stamp(r.start)} · 수익률 ${st.returnPct == null ? '—' : number(st.returnPct) + '%'} · 손익 ${number(st.pnl)} · 승률 ${st.winPct == null ? '—' : number(st.winPct) + '%'} · 청산 ${st.closed}회`;
  const trades = Array.isArray(r.trades) ? r.trades : [],
    snapshots = trades.filter((t) => t.context?.available).length;
  $('detail-note').textContent =
    `거래 ${trades.length}건 중 당시 지표 기록 ${snapshots}건. 이전 게임에서 저장하지 않은 정보는 복원하지 않습니다. 이 페이지의 JSON에는 게임에 저장된 거래·지표 기록이 포함되며 전체 차트 봉은 포함되지 않습니다.`;
  const root = $('trades');
  root.replaceChildren();
  for (const t of trades) {
    const row = document.createElement('tr');
    cell(row, stamp(t.time));
    cell(row, (t.symbol === 'QQQUSDT' ? '나스닥' : t.symbol === 'SPYUSDT' ? '에센피' : String(t.symbol || '')) + ' ' + String(t.action || ''));
    cell(row, t.side === 'long' ? '롱' : t.side === 'short' ? '숏' : '—');
    const inferred = t.side === 'long' ? (t.action === '청산' ? '매도' : '매수') : t.side === 'short' ? (t.action === '청산' ? '매수' : '매도') : '—';
    cell(row, t.orderSide || (t.side ? inferred + ' (추정)' : '—'));
    cell(row, number(t.price));
    cell(row, number(t.quantity, 4));
    cell(row, number(t.fee));
    cell(row, number(t.net));
    const target = cell(row, t.context?.available ? '' : '기록 없음');
    if (t.context?.available) {
      const details = document.createElement('details'),
        summary = document.createElement('summary'),
        pre = document.createElement('pre');
      summary.textContent = '지표 보기';
      pre.textContent = JSON.stringify(t.context, (key, value) => /^(mfi|williams|wr)(?:$|[A-Z_])/i.test(key) ? undefined : value, 2);
      details.append(summary, pre);
      target.append(details);
    }
    const reasonCellEl = document.createElement('td');
    reasonCellEl.className = 'reason-cell';
    reasonCellEl.textContent = reasonText(t) || '—';
    row.append(reasonCellEl);
    root.append(row);
  }
  $('detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('version').addEventListener('change', list);
$('sort').addEventListener('change', list);
$('refresh').addEventListener('click', list);
$('close-detail').addEventListener('click', () => {
  $('detail').hidden = true;
});
$('download').addEventListener('click', () => {
  if (selected) SimulationExport.download(selected.record, selected.version, null);
});
list();
window.BackupReminder?.banner($('backupNotice'));

addEventListener('focus', list);
