import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../js/pattern.js', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('function makeOutcomeStats('), source.indexOf('function showOutcomeStats('));
assert.ok(code.startsWith('function makeOutcomeStats('));
const STEP = 300000;
function scenario(tf, removed = []) {
  const five = Array.from({ length: 160 }, (_, i) => ({ time: i * STEP, close: 100 + i }));
  const outcomeBars = five.filter((_, i) => !removed.includes(i));
  const bars = Array.from({ length: Math.floor(five.length / (tf / 5)) }, (_, i) => {
    const end = (i + 1) * tf / 5 - 1;
    return { time: i * tf * 60000, close: five[end].close };
  });
  const context = { bars, outcomeBars, STEP, $: () => ({ value: tf }) };
  vm.createContext(context);
  vm.runInContext(code, context);
  return { bars, calc: (picked, start, n = 2) => context.makeOutcomeStats(picked, start, n, 0, new Uint32Array(bars.length)) };
}

// 20-minute selected bars still use the close exactly 30 minutes later.
const s = scenario(20);
const candidate = { start: 0, end: 1 };
const result = s.calc([candidate], 12)[0];
assert.equal(result.similar.n, 1);
assert.equal(result.similar.up, 1);
assert.ok(Math.abs(result.similar.mean - (113 / 107 - 1) * 100) < 1e-10);
// The outcome ending at the reference start is observable; a later one is not.
assert.equal(s.calc([candidate], 3)[0].similar.n, 0);
assert.equal(s.calc([candidate], 4)[0].similar.n, 1);
// Search windows or their outcome periods may not overlap.
assert.equal(s.calc([candidate, { start: 2, end: 3 }], 12)[0].similar.n, 1);
// Missing five-minute candles invalidate the base or outcome, even if its endpoint exists.
assert.equal(scenario(20, [10]).calc([candidate], 12)[0].similar.n, 0);
assert.equal(scenario(20, [7]).calc([candidate], 12)[0].similar.n, 0);
console.log('통과 유사 구간 후속 통계: 20분봉·30분 경과·미래 차단·겹침·빈 봉');
