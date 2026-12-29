// v1 저장소의 원본 데이터를 처음 한 번 변환할 때 쓴다. 평소 갱신은 update-data.mjs를 쓴다.
// 사용법: node scripts/pack-data.mjs <v1 저장소 경로>
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { pack } from './pack-lib.mjs';
const src = process.argv[2]; if (!src) throw new Error('v1 저장소 경로를 입력하세요.');
for (const symbol of ['QQQUSDT', 'SPYUSDT']) { const j = JSON.parse(zlib.gunzipSync(Buffer.from(fs.readFileSync(path.join(src, 'chart-history', symbol + '-delta.json.gz.b64'), 'utf8'), 'base64'))); pack(symbol, j.rows.map(r => r.map(Number)), { symbol, interval: 5 }); }
const w = {};
for (const name of ['NQ', 'ES']) for (const tf of [5, 10, 20]) { new Function('window', fs.readFileSync(path.join(src, 'xlsx-ver2-data', `${name}_${tf}.js`), 'utf8'))(w); pack(`${name}_${tf}`, w.EXCEL_BARS[`${name}_${tf}`].map(r => [r[0] * 60000, ...r.slice(1)]), { symbol: name, interval: tf }); }
