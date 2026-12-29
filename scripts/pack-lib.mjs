// data/*.json.gz 읽기·쓰기. 열마다 차이값(delta)만 정수로 저장하고, 쓴 뒤 원본과 한 값씩 대조한다.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), DATA = path.join(ROOT, 'data');
const FIELDS = ['time', 'open', 'high', 'low', 'close', 'volume', 'takerBuy'];
const scaleOf = values => { for (let s = 1; s <= 1e6; s *= 10) if (values.every(v => Math.round(v * s) / s === v)) return s; throw new Error('소수 자릿수를 정수로 바꿀 수 없습니다.'); };
export function unpack(p) { const cols = p.columns.map(c => { let n = 0; return c.d.map(d => ((n += d) / c.s) * (c.m || 1)); }); return cols[0].map((_, i) => cols.map(c => c[i])); }
export const readRows = name => unpack(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DATA, name + '.json.gz')))));
export function pack(name, rows, meta, dir = DATA) {
  const columns = rows[0].map((_, k) => { const m = k === 0 ? 60000 : 1, values = rows.map(r => r[k] / m), s = scaleOf(values); let prev = 0; return { s, m, d: values.map(v => { const n = Math.round(v * s), x = n - prev; prev = n; return x; }) }; });
  const packed = { format: 2, ...meta, fields: FIELDS.slice(0, columns.length), columns }, back = unpack(JSON.parse(JSON.stringify(packed)));
  for (let i = 0; i < rows.length; i++) for (let k = 0; k < rows[i].length; k++) if (back[i][k] !== rows[i][k]) throw new Error(`${name} ${i}행 ${k}열 불일치: ${back[i][k]} / ${rows[i][k]}`);
  const gz = zlib.gzipSync(JSON.stringify(packed), { level: 9 }); fs.writeFileSync(path.join(dir, name + '.json.gz'), gz); console.log(name, rows.length + '행', (gz.length / 1024).toFixed(0) + 'KB', '원본과 일치');
}
