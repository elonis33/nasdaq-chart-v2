// v1 데이터(chart-history/*.b64, xlsx-ver2-data/*.js)를 작은 gzip 파일로 변환하고 원본과 일치하는지 검사한다.
// 사용법: node tools/pack-data.mjs <v1 저장소 경로>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src) throw new Error('v1 저장소 경로를 입력하세요.');
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const FIELDS = ['time', 'open', 'high', 'low', 'close', 'volume', 'takerBuy'];

function scaleOf(values) {
  for (let s = 1; s <= 1e6; s *= 10) if (values.every(v => Math.round(v * s) / s === v)) return s;
  throw new Error('소수 자릿수를 정수로 바꿀 수 없습니다.');
}
export function unpack(p) {
  const cols = p.columns.map(c => { let n = 0; return c.d.map(d => (n += d) / c.s * (c.m || 1)); });
  return cols[0].map((_, i) => cols.map(c => c[i]));
}
function pack(name, rows, meta) {
  const columns = rows[0].map((_, k) => {
    const m = k === 0 ? 60000 : 1, values = rows.map(r => r[k] / m), s = scaleOf(values);
    let prev = 0;
    const d = values.map(v => { const n = Math.round(v * s), x = n - prev; prev = n; return x; });
    return { s, m, d };
  });
  const packed = { format: 2, ...meta, fields: FIELDS.slice(0, columns.length), columns };
  const back = unpack(JSON.parse(JSON.stringify(packed)));
  for (let i = 0; i < rows.length; i++) for (let k = 0; k < rows[i].length; k++)
    if (back[i][k] !== rows[i][k]) throw new Error(`${name} ${i}행 ${k}열 불일치: ${back[i][k]} / ${rows[i][k]}`);
  const gz = zlib.gzipSync(JSON.stringify(packed), { level: 9 });
  fs.writeFileSync(path.join(out, name + '.json.gz'), gz);
  console.log(name, rows.length + '행', (gz.length / 1024).toFixed(0) + 'KB', '원본과 일치');
}
for (const symbol of ['QQQUSDT', 'SPYUSDT']) {
  const b64 = fs.readFileSync(path.join(src, 'chart-history', symbol + '-delta.json.gz.b64'), 'utf8');
  const j = JSON.parse(zlib.gunzipSync(Buffer.from(b64, 'base64')));
  pack(symbol, j.rows.map(r => r.map(Number)), { symbol, interval: 5 });
}
const w = {};
for (const name of ['NQ', 'ES']) for (const tf of [5, 10, 20]) {
  new Function('window', fs.readFileSync(path.join(src, 'xlsx-ver2-data', `${name}_${tf}.js`), 'utf8'))(w);
  pack(`${name}_${tf}`, w.EXCEL_BARS[`${name}_${tf}`].map(r => [r[0] * 60000, ...r.slice(1)]), { symbol: name, interval: tf });
}
