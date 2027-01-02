// 바이낸스에서 새로 마감된 5분봉을 받아 data/QQQUSDT·SPYUSDT.json.gz에 이어 붙인다.
// 사용법: node scripts/update-data.mjs          (한 달에 한 번이면 충분하다. 그 사이 봉은 브라우저가 직접 받는다)
//         node scripts/update-data.mjs --dry    (저장하지 않고 확인만)
import fs from 'node:fs'; import path from 'node:path'; import { ROOT, pack, readRows } from './pack-lib.mjs';
const M5 = 300000, dry = process.argv.includes('--dry'), sleep = ms => new Promise(r => setTimeout(r, ms)), result = [];
for (const symbol of ['QQQUSDT', 'SPYUSDT']) {
  const rows = readRows(symbol), before = rows.length, now = Date.now(); let cursor = rows.at(-1)[0] + M5;
  // 저장된 마지막 봉을 다시 받아 값이 같은지 본다. 다르면 종목 조건이 바뀐 것이므로 멈춘다.
  for (let first = true; ; first = false) {
    const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=5m&startTime=${first ? cursor - M5 : cursor}&limit=1500`, r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`${symbol} HTTP ${r.status}. 429/418이면 15분 이상 기다렸다가 다시 실행하세요. 451이면 이 지역에서 바이낸스 접속이 막힌 것입니다.`);
    let k = await r.json(); const got = k.length;
    if (first) { const a = rows.at(-1), b = k.shift(); if (!b || +b[0] !== a[0] || +b[4] !== a[4]) throw new Error(`${symbol} 저장된 마지막 봉과 거래소 값이 다릅니다: ${a} / ${b}`); }
    for (const x of k) if (+x[6] < now) { if (+x[0] !== rows.at(-1)[0] + M5) throw new Error(`${symbol} 봉이 빠져 있습니다: ${new Date(rows.at(-1)[0]).toISOString()} 다음 ${new Date(+x[0]).toISOString()}`); rows.push([+x[0], +x[1], +x[2], +x[3], +x[4], +x[5], +x[9]]); }
    if (got < 1500) break; cursor = rows.at(-1)[0] + M5; await sleep(300);
  }
  console.log(symbol, `${before} → ${rows.length}행, 마지막 ${new Date(rows.at(-1)[0]).toISOString()}`); result.push([symbol, rows]);
}
if (dry) console.log('확인만 했습니다. 저장하지 않았습니다.');
else {
  for (const [symbol, rows] of result) pack(symbol, rows, { symbol, interval: 5 });
  const hub = path.join(ROOT, 'js/hub.js'), text = fs.readFileSync(hub, 'utf8'), v = new Date().toISOString().slice(0, 16).replace(/\D/g, ''), next = text.replace(/DATA_VERSION = '\d+'/, `DATA_VERSION = '${v}'`);
  if (next === text) throw new Error('hub.js의 DATA_VERSION을 찾지 못했습니다.'); fs.writeFileSync(hub, next);
  // HTML이 부르는 hub.js 주소의 ?v=도 같은 값으로 맞춘다. 그래야 다음에 데이터를 갱신해도 브라우저가 새 hub.js를 받는다.
  for (const f of ['index.html', 'chart.html', ...fs.readdirSync(path.join(ROOT, 'pages')).filter(n => n.endsWith('.html')).map(n => 'pages/' + n)]) {
    const p = path.join(ROOT, f), html = fs.readFileSync(p, 'utf8'), changed = html.replace(/((?:\.\.\/)?js\/hub\.js)(?:\?v=\d+)?/g, `$1?v=${v}`);
    if (changed !== html) fs.writeFileSync(p, changed);
  }
  console.log('DATA_VERSION', v, '· 이제 node scripts/check.mjs 를 실행하세요.');
}
