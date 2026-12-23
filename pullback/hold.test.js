// node pullback/hold.test.js      점검 · 최종 검토 뒤 계속 보유한 기록의 계산을 확인한다
require('./engine.js');
const assert = require('assert'), E = globalThis.Engine; let n = 0;
const test = (name, f) => { try { f(); n++; } catch (e) { console.error('실패: ' + name); throw e; } }, near = (a, b, e = 1e-9) => assert(Math.abs(a - b) <= e, `${a} != ${b}`);
const day = i => new Date(Date.UTC(2020, 0, 1) + i * 864e5).toISOString().slice(0, 10), T = c => ({ d: c.map((_, i) => day(i)), c });
const buy = (i, qty, px) => ({ side: 'buy', date: day(i), qty, px }), sell = (i, qty, px, at) => ({ side: 'sell', date: day(i), qty, px, at });
// 100원에 10주를 사고 2일 종가 90원에서 보유하기로 했다
const H = { date: day(2), ref: 90, qty: 10, avg: 100, sellPx: 90, fee: 0 }, B = [buy(0, 10, 100)];

test('단계: 점검, 최종 검토, 손절폭이 좁은 종목', () => {
  assert.deepStrictEqual([-4.9, -5, -9.9, -10, -20].map(v => E.lossLevel(v, 10, 5)), [null, 'check', 'check', 'final', 'final']);
  assert.deepStrictEqual([-4.9, -5].map(v => E.lossLevel(v, 5, 5)), [null, 'final']);
  assert.strictEqual(E.lossLevel((90 / 100 - 1) * 100, 10, 5), 'final'); assert.strictEqual(E.lossLevel((95 / 100 - 1) * 100, 10, 5), 'check');      // 컴퓨터 계산 오차로 놓치지 않는다
});
test('원칙대로 판 손익, 계속 보유한 손익, 현금으로 둔 것과의 차이', () => {
  const r = E.holdReport(H, T([100, 95, 90, 85, 99]), B); near(r.sell.pnl, -100); near(r.sell.ret, -10); near(r.sell.cash, 900); near(r.now.pnl, -10); near(r.now.diff, 90); near(r.now.pnl - r.sell.pnl, r.now.diff);
});
test('비용과 다음 날 시가로 고친 매도 가정 가격', () => {
  const r = E.holdReport({ ...H, sellPx: 88, fee: 1 }, T([100, 95, 90, 80]), B); near(r.sell.cash, 10 * 88 * .99); near(r.sell.pnl, 871.2 - 1000); near(r.now.diff, 792 - 871.2);
});
test('이후 최대 추가 하락은 결정한 날의 종가에서 잰다. 더 내려간 적이 없으면 0이다', () => {
  const r = E.holdReport(H, T([100, 95, 90, 81, 95, 85]), B); near(r.drop, -10); assert.strictEqual(r.low.d, day(3)); near(E.holdReport(H, T([100, 95, 90, 93]), B).drop, 0);
  assert.strictEqual(E.holdReport(H, T([100, 95, 90]), B).drop, null);
});
test('원금 회복은 종가가 평단 이상인 첫날이다. 회복하지 못했으면 며칠째인지만 나온다', () => {
  const r = E.holdReport(H, T([100, 95, 90, 99.9, 100, 80]), B); assert.deepStrictEqual(r.back, { d: day(4), days: 2 }); const q = E.holdReport(H, T([100, 95, 90, 99, 98]), B); assert.strictEqual(q.back, null); assert.strictEqual(q.days, 2);
});
test('5 · 20 · 60 · 120거래일 결과는 그날이 지나야 나온다. 뒤의 자료가 앞의 결과를 바꾸지 않는다', () => {
  const c = [100, 95, 90, ...Array.from({ length: 130 }, (_, i) => 90 + i / 10)], go = k => E.holdReport(H, T(c.slice(0, k)), B).marks;
  assert.deepStrictEqual(go(3), { 5: { wait: 5 }, 20: { wait: 20 }, 60: { wait: 60 }, 120: { wait: 120 } }); assert.deepStrictEqual(go(7)[5], { wait: 1 });
  const m = go(8); near(m[5].c, 90.4); assert.strictEqual(m[5].d, day(7)); near(m[5].diff, 4); assert.deepStrictEqual(m[20], { wait: 15 });
  const all = go(133); assert.deepStrictEqual(all[5], m[5]); assert.deepStrictEqual(go(23)[20], all[20]); assert.strictEqual(all[120].d, day(122)); assert.deepStrictEqual(go(122)[120], { wait: 1 });
});
test('나중에 일부를 팔면 판 가격으로, 남은 것은 종가로 본다. 그 뒤에 더 산 수량은 넣지 않는다', () => {
  const t = T([100, 95, 90, 80, 95, 70, 60]), r = E.holdReport(H, t, [...B, sell(4, 5, 95)]); near(r.left, .5); near(r.now.pnl, 475 + 300 - 1000); assert.strictEqual(r.end, null);
  const q = E.holdReport(H, t, [...B, buy(3, 10, 80), sell(4, 10, 95)]); near(q.left, .5); near(q.now.pnl, r.now.pnl);        // 20주 가운데 10주를 팔았으니 처음 10주도 절반을 판 셈이다
  near(E.holdReport(H, t, [...B, buy(3, 10, 80)]).now.pnl, 600 - 1000);
});
test('일부 매도에도 비용을 뺀다. 나중에 판 것은 그 전의 결과를 바꾸지 않는다', () => {
  const c = [100, 95, 90, 80, 81, 82, 83, 84, 85, 70], r = E.holdReport({ ...H, fee: 1 }, T(c), [...B, sell(8, 5, 85)]); near(r.now.pnl, (5 * 85 + 5 * 70) * .99 - 1000);
  near(r.marks[5].pnl, 10 * 84 * .99 - 1000);
});
test('다 팔면 결과가 그 값에서 멈추고, 판 뒤의 가격은 하락률과 회복에 넣지 않는다', () => {
  const r = E.holdReport(H, T([100, 95, 90, 85, 88, 50, 120]), [...B, sell(4, 10, 88)]); assert.strictEqual(r.left, 0); assert.strictEqual(r.end, day(4)); near(r.now.pnl, -120); near(r.drop, (85 / 90 - 1) * 100); assert.strictEqual(r.back, null);
});
test('결정하기 전의 매도는 세지 않고, 같은 날은 저장한 시각으로 가른다', () => {
  const t = T([100, 95, 90, 80]), l = [buy(0, 20, 100), sell(2, 10, 91, '2020-01-03T01:00:00Z')]; near(E.holdReport({ ...H, at: '2020-01-03T02:00:00Z' }, t, l).left, 1); near(E.holdReport({ ...H, at: '2020-01-03T00:00:00Z' }, t, l).left, .5);
});
test('시세 보관 기간이 지나도 저장해 둔 결과를 잇는다', () => {
  const c = [100, 95, 90, 70, ...Array.from({ length: 160 }, (_, i) => 80 + i / 5)], t = T(c), full = E.holdReport(H, t, B), early = E.holdReport(H, T(c.slice(0, 130)), B), cut = { d: t.d.slice(40), c: t.c.slice(40) };
  const r = E.holdReport({ ...H, snap: JSON.parse(JSON.stringify(early.snap)) }, cut, B); for (const k of ['sell', 'now', 'marks', 'drop', 'low', 'back', 'days']) assert.deepStrictEqual(r[k], full[k], k);
  const none = E.holdReport(H, cut, B); assert.strictEqual(none.marks[5], null);
});
test('액면분할로 과거 가격이 바뀌면 틀린 값을 내지 않고 이유를 알린다. 잘못된 기록도 마찬가지다', () => {
  assert(/액면분할/.test(E.holdReport(H, T([50, 47.5, 45, 44]), B).error)); assert(/잘못/.test(E.holdReport({ ...H, sellPx: 0 }, T([100, 95, 90]), B).error)); assert(/시세가 없/.test(E.holdReport({ ...H, date: day(9) + 'x' }, T([100, 95, 90]), B).error));
});
console.log(`시험 ${n}개 모두 통과`);
