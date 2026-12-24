// node pullback/hold.test.js      점검 · 최종 검토 뒤 계속 보유한 기록의 계산을 확인한다
require('./engine.js');
// 10차부터 달력 없이 부르면 확정하지 않는다. 시험 자료의 달력을 기본으로 넘긴다. 통화가 있는 자료는 주말을 건너뛰고, 없는 자료는 날마다 거래일이다
const RAW = globalThis.Engine, plus = (d, wk) => { do d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10); while (wk && [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())); return d; };
const assert = require('assert'), E = { ...RAW, holdReport: (h, t, l, o = {}) => RAW.holdReport(h, t, l, { next: d => plus(d, !!t.ccy), ...o }) }; let n = 0;
const test = (name, f) => { try { f(); n++; } catch (e) { console.error('실패: ' + name); throw e; } }, near = (a, b, e = 1e-9) => assert(Math.abs(a - b) <= e, `${a} != ${b}`);
const day = i => new Date(Date.UTC(2020, 0, 1) + i * 864e5).toISOString().slice(0, 10), T = c => ({ d: c.map((_, i) => day(i)), c });
const buy = (i, qty, px) => ({ side: 'buy', date: day(i), qty, px }), sell = (i, qty, px, at) => ({ side: 'sell', date: day(i), qty, px, at });
// 100원에 10주를 사고 2일 종가 90원에서 보유하기로 했다
// 다음 거래일 시가 o 가 있는 시세
const O = (c, o) => ({ ...T(c), o: c.map((v, i) => i === 3 ? o : v) });
const H = { date: day(2), ref: 90, qty: 10, avg: 100, fee: 0 }, B = [buy(0, 10, 100)];

test('단계: 점검, 최종 검토, 손절폭이 좁은 종목', () => {
  assert.deepStrictEqual([-4.9, -5, -9.9, -10, -20].map(v => E.lossLevel(v, 10, 5)), [null, 'check', 'check', 'final', 'final']);
  assert.deepStrictEqual([-4.9, -5].map(v => E.lossLevel(v, 5, 5)), [null, 'final']);
  assert.strictEqual(E.lossLevel((90 / 100 - 1) * 100, 10, 5), 'final'); assert.strictEqual(E.lossLevel((95 / 100 - 1) * 100, 10, 5), 'check');      // 컴퓨터 계산 오차로 놓치지 않는다
});
test('원칙대로 판 손익, 계속 보유한 손익, 현금으로 둔 것과의 차이', () => {
  const r = E.holdReport(H, T([100, 95, 90, 85, 99]), B); near(r.sell.pnl, -100); near(r.sell.ret, -10); near(r.sell.cash, 900); near(r.now.pnl, -10); near(r.now.diff, 90); near(r.now.pnl - r.sell.pnl, r.now.diff);
});
test('비용과 다음 거래일 시가로 정한 매도 가정 가격', () => {
  const r = E.holdReport({ ...H, fee: 1 }, O([100, 95, 90, 80], 88), B); near(r.sell.cash, 10 * 88 * .99); near(r.sell.pnl, 871.2 - 1000); near(r.now.diff, 792 - 871.2);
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
  const t = T([100, 95, 90, 80]), l = [buy(0, 20, 100), sell(2, 10, 91, '2020-01-03T01:00:00Z')]; near(E.holdReport({ ...H, at: '2020-01-03T02:00:00Z' }, t, l).left, 1); near(E.holdReport({ ...H, qty: 20, at: '2020-01-03T00:00:00Z' }, t, l).left, .5);
  // 판단 기준일보다 늦은 거래일의 매수는 먼저 저장했더라도 결정할 때의 수량에 넣지 않는다
  const b = [buy(0, 10, 100), { ...buy(3, 5, 100), at: '2020-01-04T01:00:00Z' }]; near(E.holdReport({ ...H, at: '2020-01-04T02:00:00Z', on: day(3) }, T([100, 95, 90]), b).now.pnl, -100);
});
test('시세 보관 기간이 지나도 저장해 둔 결과를 잇는다', () => {
  const c = [100, 95, 90, 70, ...Array.from({ length: 160 }, (_, i) => 80 + i / 5)], t = T(c), full = E.holdReport(H, t, B), early = E.holdReport(H, T(c.slice(0, 130)), B), cut = { d: t.d.slice(40), c: t.c.slice(40) };
  const r = E.holdReport({ ...H, snap: JSON.parse(JSON.stringify(early.snap)) }, cut, B); for (const k of ['sell', 'now', 'marks', 'drop', 'low', 'back', 'days']) assert.deepStrictEqual(r[k], full[k], k);
  assert(/저장해 둔 종가가 없어/.test(E.holdReport(H, cut, B).error));
});
test('액면분할로 과거 가격이 바뀌면 틀린 값을 내지 않고 이유를 알린다. 잘못된 기록도 마찬가지다', () => {
  assert(/액면분할/.test(E.holdReport(H, T([50, 47.5, 45, 44]), B).error)); assert(/잘못/.test(E.holdReport({ ...H, sellPx: 0 }, T([100, 95, 90]), B).error)); assert(/시세가 없/.test(E.holdReport({ ...H, date: day(9) + 'x' }, T([100, 95, 90]), B).error));
});

// ── GPT 6차 지적의 회귀 시험 ──
test('6차 ①. 기준일 뒤의 매매 기록은 수량, 매도일, 손익 어디에도 넣지 않고 건수만 알린다', () => {
  const t = T([100, 95, 90, 85]), r = E.holdReport(H, t, [...B, sell(9, 10, 70)]); near(r.now.pnl, -150); assert.deepStrictEqual([r.left, r.end, r.state, r.later, r.asof], [1, null, 'open', 1, day(3)]);
  const { later, ...a } = r, { later: z, ...b } = E.holdReport(H, t, B); assert.deepStrictEqual(a, b); assert.strictEqual(z, 0);
  const q = E.holdReport(H, T([100, 95, 90, 85, 80, 80, 80, 80, 80, 75]), [...B, sell(9, 10, 70)]); assert.deepStrictEqual([q.left, q.end, q.later], [0, day(9), 0]); near(q.now.pnl, -300);       // 그날 시세가 들어오면 반영한다
});
test('6차 ②. 전량 매도한 날 종가가 평단을 넘어도 원금 회복이 아니라 손실 확정이다', () => {
  const r = E.holdReport(H, T([100, 95, 90, 105, 130]), [...B, sell(3, 10, 80)]); near(r.now.pnl, -200); assert.deepStrictEqual([r.state, r.back, r.price, r.need], ['loss', null, { d: day(3), days: 1 }, null]);
  assert.strictEqual(E.holdReport(H, T([100, 95, 90, 105]), [...B, sell(3, 10, 104)]).state, 'done');
  const once = E.holdReport(H, T([100, 95, 90, 101, 85]), [...B, sell(4, 10, 85)]); assert.strictEqual(once.state, 'loss'); assert.strictEqual(once.back.d, day(3));       // 한때 회복했어도 마지막은 손실 확정이다
});
test('6차 ③. 부분 매도 뒤에는 순매도대금과 남은 평가 금액의 합으로 원금 회복을 본다', () => {
  const go = (c, fee = 0) => E.holdReport({ ...H, fee }, T([100, 95, 90, 85, c]), [...B, sell(3, 5, 80)]), r = go(100); near(r.now.pnl, -100); assert.deepStrictEqual([r.state, r.back, r.price.d], ['open', null, day(4)]); near(r.need, 120);
  assert.strictEqual(go(119.9).back, null); assert.strictEqual(go(120).back.d, day(4)); assert.strictEqual(go(120).state, 'back'); assert.strictEqual(go(120, 1).back, null); near(go(120, 1).need, (1000 - 396) / (5 * .99));
});
test('6차 ④. 보관 기간이 지난 뒤 매도 가정 가격, 비용, 매매 기록을 고쳐도 처음부터 계산한 것과 같다', () => {
  const t = T([100, 95, 90, 88, 87, 86, 85.5, 85, 84, 83, 82]), snap = JSON.parse(JSON.stringify(E.holdReport(H, t, B).snap)), cut = { d: t.d.slice(5), c: t.c.slice(5) };
  near(E.holdReport({ ...H, snap }, cut, B).marks[5].diff, -50); near(E.holdReport({ ...H, what: 80, snap }, cut, B).what.marks[5].diff, 50);
  for (const [h, l] of [[{ what: 80 }, B], [{ fee: 1 }, B], [{}, [...B, sell(4, 5, 87)]], [{}, [...B, sell(4, 10, 87)]]]) assert.deepStrictEqual(E.holdReport({ ...H, ...h, snap }, cut, l), E.holdReport({ ...H, ...h }, t, l));
});
test('6차 ④. 다시 계산할 자료가 없거나 어긋나면 결과를 내지 않고 이유를 알린다', () => {
  const t = T([100, 95, 90, 88, 87, 86, 85.5, 85, 84, 83, 82]), snap = E.holdReport(H, t, B).snap, cut = { d: t.d.slice(5), c: t.c.slice(5) }, err = (s, x = cut) => E.holdReport({ ...H, snap: s }, x, B).error;
  assert(/온전하지/.test(err({ upto: day(9), marks: { 5: { diff: -50 } } }))); assert(/온전하지/.test(err({ ...snap, c: snap.c.slice(1) }))); assert(/온전하지/.test(err({ ...snap, c: snap.c.map((v, i) => i === 2 ? null : v) }))); assert(/온전하지/.test(err({ ...snap, d: snap.d.map((d, i) => i ? d : day(1)) })));
  assert(/액면분할/.test(err(snap, { d: cut.d, c: cut.c.map(v => v / 2) }))); assert(/액면분할/.test(err({ ...snap, c: snap.c.map(v => v / 2) })));
  assert(/온전하지/.test(err({ ...snap, d: [snap.d[0], snap.d[2], snap.d[1], ...snap.d.slice(3)] }))); assert(/시세가 없/.test(err(snap, { d: t.d.filter((_, i) => i !== 2), c: t.c.filter((_, i) => i !== 2) })));       // 날짜 순서가 뒤바뀜, 결정한 날만 시세에서 빠짐
  // 저장한 날과 지금 시세 사이가 비면 저장한 날까지만 계산한다
  const gap = E.holdReport({ ...H, snap: { d: snap.d.slice(0, 7), c: snap.c.slice(0, 7), o: null } }, { d: [day(20), day(21)], c: [50, 50] }, [...B, sell(21, 10, 50)]); assert.deepStrictEqual([gap.asof, gap.cut, gap.left, gap.marks[20], gap.later], [day(8), true, 1, null, 1]); near(gap.marks[5].diff, -50);
});
test('6차 ④. 결정하기 전의 매매 기록이 바뀌면 옛 수량으로 계산하지 않고 바뀐 수량과 평단을 알려준다', () => {
  const t = T([100, 95, 90, 85]); assert(/매매 기록이 바뀌어/.test(E.holdReport(H, t, []).error)); assert.strictEqual(E.holdReport(H, t, []).fix, null);
  const r = E.holdReport(H, t, [buy(0, 10, 110)]); assert(/매매 기록이 바뀌어/.test(r.error)); assert.deepStrictEqual(r.fix, { qty: 10, avg: 110 }); near(E.holdReport({ ...H, ...r.fix }, t, [buy(0, 10, 110)]).now.pnl, -250);
  assert(E.holdReport(H, t, [...B, { ...buy(1, 5, 95), at: '2020-02-01' }]).error);        // 결정하기 전 날짜의 매수를 뒤늦게 넣었다
});
test('6차 ⑤. 다음 거래일이 지나고 그 시가를 알아야 확정이다. 그 전에는 임시다', () => {
  const t = T([100, 95, 90, 85]), o = O([100, 95, 90, 85], 88), go = (h, x) => { const r = E.holdReport({ ...H, ...h }, x, B); return [r.fixed, r.sellPx, r.noOpen]; };
  assert.deepStrictEqual(go({}, t), [false, 90, true]); assert.deepStrictEqual(go({}, o), [true, 88, false]); assert.deepStrictEqual(go({}, { ...T([100, 95, 90]), o: [99, 96, 93] }), [false, 90, false]);
  const s = E.holdReport(H, o, B).snap; assert.deepStrictEqual([s.o, s.od], [88, day(3)]); assert.deepStrictEqual(go({ snap: s }, { d: [day(3)], c: [85] }), [true, 88, false]);       // 저장해 둔 시가도 쓴다
});
test('6차 ⑤. 통계는 확정과 임시를 섞지 않고, 계산하지 못한 기록은 건수만 센다', () => {
  const c = [100, 95, 90, 90, 90, 90, 90, 95], go = o => E.holdReport(H, O(c, o), B), s = E.holdStats([go(90), go(99), go(null), { error: 'x' }]);
  assert.deepStrictEqual([s.fixed.n, s.temp.n, s.bad], [2, 1, 1]); assert.deepStrictEqual([s.fixed.marks[5].n, s.fixed.marks[5].better, s.fixed.marks[20].n, s.fixed.marks[20].avg], [2, 1, 0, null]); near(s.fixed.marks[5].avg, .5); near(s.temp.marks[5].avg, 5);
});
test('6차 보강. 저장한 첫 종가만 어긋난 경우, 평단은 같고 수량만 바뀐 경우, 미리 적어 둔 뒷날의 매도, 거의 전부 판 경우', () => {
  const t = T([100, 95, 90, 88, 87, 86, 85.5, 85, 84, 83, 82]), snap = E.holdReport(H, t, B).snap, cut = { d: t.d.slice(5), c: t.c.slice(5) };
  assert(/액면분할/.test(E.holdReport({ ...H, snap: { ...snap, c: [45, ...snap.c.slice(1)] } }, cut, B).error)); assert.deepStrictEqual(E.holdReport(H, t, [buy(0, 20, 100)]).fix, { qty: 20, avg: 100 });
  const l = [...B, { ...sell(9, 10, 70), at: '2020-01-02' }], h = { ...H, at: '2020-01-03T05:00:00Z', on: day(2) }; assert.deepStrictEqual([E.holdReport(h, { d: t.d.slice(0, 5), c: t.c.slice(0, 5) }, l).later, E.holdReport(h, t, l).end], [1, day(9)]);
  assert.strictEqual(E.holdReport(H, t, [...B, sell(4, 10 - 1e-8, 87)]).end, day(4)); assert.strictEqual(E.holdReport({ ...H, snap: { ...snap, o: 88, od: day(3) } }, t, B).sellPx, 88);
});

// ── GPT 7차 지적의 회귀 시험 ──
// 2020-01-03 금요일 종가 90원에 보유를 정했다. 거래일은 주말을 건너뛴다
const D = ['2020-01-02', '2020-01-03', '2020-01-06', '2020-01-07', '2020-01-08', '2020-01-09', '2020-01-10', '2020-01-13'], W = (n, c, x = {}) => ({ ccy: 'USD', d: D.slice(0, n), c: c.slice(0, n), ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, Array.isArray(v) ? v.slice(0, n) : v])) });
const G = { date: '2020-01-03', ref: 90, qty: 10, avg: 100, fee: 0, at: '2020-01-04T01:00:00Z' }, GB = [{ id: 'a', side: 'buy', date: '2020-01-02', qty: 10, px: 100, at: '2020-01-02T20:00:00Z' }], C = [95, 90, 89, 88, 87, 86, 85, 84];
test('7차 ①. 저장된 미래 시가는 그날이 오기 전에 쓰지 않는다. 날짜가 다르거나 없는 시가도 쓰지 않는다', () => {
  const go = (snap, n) => { const r = E.holdReport({ ...G, snap }, W(n, C), GB); return [r.fixed, r.sellPx, r.now.diff]; }, s = { d: ['2020-01-03'], c: [90], o: 80, od: '2020-01-06' };
  assert.deepStrictEqual(go(s, 2), [false, 90, 0]); assert.deepStrictEqual(go({ ...s, od: undefined }, 3), [false, 90, -10]); assert.deepStrictEqual(go({ ...s, od: undefined }, 2), [false, 90, 0]); assert.deepStrictEqual(go({ ...s, od: '2020-01-07' }, 3), [false, 90, -10]); assert.deepStrictEqual(go(s, 3), [true, 80, 90]);
  // 시세를 뒤로 돌려 보아도 저장 기록에 뒷날이 남아 있다고 달라지지 않는다
  const full = E.holdReport(G, W(8, C, { o: C.map(v => v + 1), l: C.map(v => v - 2) }), GB).snap; for (let n = 2; n <= 8; n++) { const t = W(n, C, { o: C.map(v => v + 1), l: C.map(v => v - 2) }); assert.deepStrictEqual(E.holdReport({ ...G, snap: full }, t, GB), E.holdReport(G, t, GB), n + '일'); }
});
test('7차 ②. 저장한 종가가 시세보다 길어도 평가 기준일까지만 쓴다', () => {
  const snap = { d: D.slice(1, 7), c: C.slice(1, 7), l: C.slice(1, 7), o: 89, od: '2020-01-06' }, cut = { ccy: 'USD', d: D.slice(2, 4), c: C.slice(2, 4) }, r = E.holdReport({ ...G, snap }, cut, GB);
  assert.deepStrictEqual([r.asof, r.marks[5], r.cut, r.now.c], ['2020-01-07', { wait: 3 }, false, 88]); assert.strictEqual(E.holdReport({ ...G, snap }, { ccy: 'USD', d: D.slice(2, 7), c: C.slice(2, 7) }, GB).marks[5].d, '2020-01-10');
});
test('7차 ②. 평가 기준일을 주면 그날까지의 시세, 저장 기록, 매매, 환율, 배당만 쓴다', () => {
  const x = { o: C.map(v => v + 1), l: C.map(v => v - 2) }, full = W(8, C, x), snap = E.holdReport(G, full, GB).snap, l = [{ ...GB[0], fx: 1100 }, { id: 's', side: 'sell', date: '2020-01-08', qty: 5, px: 87, fx: 1250 }], opt = { fx: { d: D, c: [1100, 1110, 1120, 1130, 1200, 1210, 1220, 1230] }, div: [['2020-01-07', 1], ['2020-01-10', 3]] };
  for (let n = 2; n <= 8; n++) assert.deepStrictEqual(E.holdReport({ ...G, snap }, full, l, { ...opt, asof: D[n - 1] }), E.holdReport(G, W(n, C, x), l, opt), D[n - 1]);
  assert(/앞섭니다/.test(E.holdReport(G, full, GB, { asof: '2020-01-02' }).error)); assert.strictEqual(E.holdReport(G, full, GB, { asof: '2020-01-05' }).asof, '2020-01-03');       // 쉬는 날을 주면 그 전 거래일이다
});
test('7차 ③. 거래일이 판단 기준일보다 늦으면 먼저 저장했더라도 결정 때의 수량과 평단을 바꾸지 않는다', () => {
  const h = { ...G, at: '2020-01-06T02:00:00+09:00', on: '2020-01-06' }, s = { id: 'b', side: 'sell', date: '2020-01-06', qty: 5, px: 88, at: '2020-01-06T01:00:00+09:00' }, l = [...GB, s];
  const a = E.holdReport(h, W(2, C), l); assert.deepStrictEqual([a.error, a.left, a.later, a.unsure, a.now.pnl], [undefined, 1, 1, 0, -100]); const b = E.holdReport(h, W(3, C), l); assert.deepStrictEqual([b.left, b.later, b.now.pnl], [.5, 0, 5 * 88 + 5 * 89 - 1000]);
  assert.deepStrictEqual(E.heldOn(h, [...l, { id: 'c', side: 'buy', date: '2020-01-06', qty: 7, px: 50, at: '2020-01-05T00:00:00Z' }], 'USD'), { qty: 10, avg: 100, ids: [] });
});
test('7차 ③. 같은 날의 매매는 고유번호, 체결 시각, 저장 시각 순으로 가르고, 알 수 없으면 표시한다', () => {
  const s = { id: 'b', side: 'sell', date: '2020-01-03', qty: 10, px: 91, at: '2020-01-04T05:00:00Z' }, big = [{ ...GB[0], qty: 20 }], go = (x, h = {}, q = 10) => { const r = E.holdReport({ ...G, qty: q, ...h }, W(2, C), [...big, { ...s, ...x }]); return r.error ? 'x' : [r.left, r.unsure]; };
  assert.deepStrictEqual(go({}, { ids: ['b'] }), [1, 1]); assert.deepStrictEqual(go({ tm: '15:59' }, { ids: ['b'] }), [1, 0]); assert.deepStrictEqual(go({ tm: '15:59' }), [1, 0]); assert.deepStrictEqual(go({ tm: '17:30' }, {}, 20), [.5, 0]);         // 정규장 마감(16:00) 뒤의 매도는 결정한 뒤다
  assert.deepStrictEqual(go({}, {}, 20), [.5, 1]); assert.deepStrictEqual(go({ at: undefined }), [1, 1]); assert.deepStrictEqual(go({ at: '2020-01-03T21:00:00Z' }), [1, 1]);      // 10차: 저장 시각이나 고유번호는 체결 시각이 아니다
  const kr = E.holdReport({ ...G, qty: 20 }, { ...W(2, C), ccy: 'KRW' }, [...big, { ...s, tm: '15:40' }]); assert.strictEqual(kr.left, .5);
});
test('7차 ③. 미국 주식의 거래일은 한국 날짜가 아니라 미국 날짜다. 서머타임도 따른다', () => {
  assert.deepStrictEqual(E.tradeDay('USD', '2020-01-07T05:30:00+09:00'), { date: '2020-01-06', time: '15:30' }); assert.deepStrictEqual(E.tradeDay('USD', '2020-07-07T04:30:00+09:00'), { date: '2020-07-06', time: '15:30' }); assert.deepStrictEqual(E.tradeDay('KRW', '2020-01-06T23:30:00Z'), { date: '2020-01-07', time: '08:30' });
});
test('7차 ④. 직접 넣은 가격은 임시와 확정 어디에도 섞이지 않고 가정 결과로만 나온다', () => {
  const go = (n, h, o) => E.holdReport({ ...G, ...h }, W(n, C, o ? { o } : {}), GB), a = go(2, { what: 70 }), b = go(2, {}); assert.deepStrictEqual([a.fixed, a.sellPx, a.now.diff, a.what.px, a.what.now.diff], [false, 90, 0, 70, 200]);
  const { what, ...x } = a, { what: none, ...y } = b; assert.deepStrictEqual(x, y); assert.strictEqual(none, null); assert.strictEqual(go(2, { sellPx: 70, est: false }).what.px, 70); assert.strictEqual(go(2, { sellPx: 70, est: true }).what, null);
  const o = C.map(v => v + 1), f = go(7, { what: 70 }, o); assert.deepStrictEqual([f.fixed, f.sellPx], [true, 90]); near(f.marks[5].diff, -50); near(f.what.marks[5].diff, 150);
  assert.strictEqual(E.holdStats([f]).fixed.marks[5].avg, -5); assert.deepStrictEqual([go(7, { what: 70 }).fixed, go(7, { what: 70 }).noOpen], [false, true]); assert(/잘못/.test(go(2, { what: -1 }).error));       // 시가 자료가 없으면 직접 넣어도 확정이 아니다
});
test('7차 [3]. 종가 하락률, 장중 최저가 하락률, 일부 매도를 반영한 자산 하락률은 서로 다르다', () => {
  const c = [95, 90, 81, 85, 72, 88, 95, 95], l = [94, 89, 80, 63, 70, 87, 90, 90], s = { side: 'sell', date: '2020-01-06', qty: 5, px: 81 }, r = E.holdReport(G, W(6, c, { l }), [...GB, s]);
  near(r.drop, -20); assert.strictEqual(r.low.d, '2020-01-08'); near(r.dipDrop, -30); assert.strictEqual(r.dip.d, '2020-01-07'); near(r.loss, ((5 * 81 + 5 * 72) / 900 - 1) * 100); assert.strictEqual(r.lossAt, '2020-01-08'); near(E.holdReport(G, W(6, c, { l }), GB).loss, -20);
  assert.strictEqual(E.holdReport(G, W(2, c, { l }), GB).loss, null); const q = E.holdReport(G, W(6, c, { l: l.map((v, i) => i === 3 ? null : v) }), GB); assert.deepStrictEqual([q.dip, q.dipDrop, q.blank], [null, null, 1]); assert.strictEqual(E.holdReport(G, W(6, c), GB).blank, 4);
  const e = E.holdReport(G, W(6, c, { l }), [...GB, { ...s, qty: 10 }]); near(e.dipDrop, (80 / 90 - 1) * 100); near(e.loss, -10);         // 다 판 뒤의 가격은 넣지 않는다
});
test('7차 [3]. 원화 손익은 산 날, 판 날, 평가하는 날의 환율로 따로 계산한다. 환율이 빠지면 내지 않는다', () => {
  const fx = { d: D, c: [1000, 1000, 1100, 1200, 1200, 1200, 1200, 1200] }, b = [{ ...GB[0], fx: 1000 }], r = E.holdReport(G, W(4, C, { o: C }), b, { fx }), w = r.won; near(w.sell.pnl, 10 * 89 * 1100 - 1e6); near(w.now.pnl, 10 * 88 * 1200 - 1e6); near(w.now.diff, 10 * 88 * 1200 - 10 * 89 * 1100); near(r.now.pnl, -120);
  const s = { side: 'sell', date: '2020-01-06', qty: 5, px: 89, fx: 1150 }; near(E.holdReport(G, W(4, C), [...b, s], { fx }).won.now.pnl, 5 * 89 * 1150 + 5 * 88 * 1200 - 1e6); assert.strictEqual(E.holdReport(G, W(4, C), GB, { fx }).won, null); assert.strictEqual(E.holdReport(G, W(4, C), b).won, null);
  near(E.holdReport(G, W(4, C), [{ ...GB[0], fx: 900 }], { fx }).won.now.pnl, 10 * 88 * 1200 - 9e5);        // 산 값은 산 날의 환율이다
  const k = E.holdReport(G, { ...W(4, C), ccy: 'KRW' }, GB); near(k.won.now.pnl, k.now.pnl);
});
test('7차 [3]. 결정한 뒤의 배당은 배당락일 전까지 들고 있던 수량만큼 세금을 빼고 더한다', () => {
  const go = (div, l = [], x = {}) => E.holdReport(G, W(6, C), [...GB, ...l], { div, tax: 0, ...x }); near(go([['2020-01-03', 9], ['2020-01-07', 2], ['2020-01-10', 9]]).div, 20); near(go([['2020-01-07', 2]]).now.pnl, -140 + 20); near(go([['2020-01-07', 2]], [], { tax: 15 }).div, 17); near(E.holdReport(G, W(6, C), GB, { div: [['2020-01-07', 2]] }).div, 17);
  const s = d => [{ side: 'sell', date: d, qty: 5, px: 88 }]; near(go([['2020-01-07', 2]], s('2020-01-07')).div, 20); near(go([['2020-01-07', 2]], s('2020-01-06')).div, 10); near(go([['2020-01-07', 2]]).sell.pnl, -100);
});
test('7차 ⑦. 신뢰도: 빠진 날이 어느 계산에 드는지 알리고, 최근 자료가 비면 판단을 보류한다', () => {
  const cal = Array.from({ length: 300 }, (_, i) => day(i)), mk = f => { const d = cal.filter((_, i) => !f(i)); return { d, c: d.map(() => 10), v: d.map(() => 5) }; }, go = (f, as) => E.quality(mk(f), cal, as), hit = q => q.items.filter(x => x.miss.length).map(x => x.k);
  assert.strictEqual(go(() => 0).state, 'ok'); const a = go(i => i === 200); assert.strictEqual(a.state, 'warn'); assert.deepStrictEqual(hit(a), ['ma120', 'pivot', 'ma200', 'rs']); assert.deepStrictEqual(a.miss, [day(200)]);
  assert.strictEqual(go(i => i === 297).state, 'bad'); const b = go(i => i > 297); assert.deepStrictEqual([b.state, b.late, b.last], ['bad', 2, day(297)]); assert.strictEqual(go(i => i > 297, day(297)).state, 'ok');
  const z = mk(() => 0); z.v[250] = 0; assert.deepStrictEqual(E.quality(z, cal).miss, [day(250)]); const n = go(i => i < 270); assert.strictEqual(n.state, 'bad'); assert.deepStrictEqual(n.miss, []); assert.strictEqual(go(i => i < 150).state, 'warn');       // 상장 전은 누락이 아니다
});
const cal = JSON.parse(require('fs').readFileSync(__dirname + '/../data/closed-days.json')), openOn = (c, d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6 && !cal[c].includes(d); }, nx = (c = 'USD') => d => { do d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10); while (!openOn(c, d)); return d; };
const HN = { date: '2026-12-01', ref: 90, qty: 10, avg: 100, fee: 0 }, BN = [{ id: 'b', side: 'buy', date: '2026-11-30', qty: 10, px: 100, fx: 1000 }], run = (k, from = '2026-11-30') => { const o = [from]; while (o.length < k) o.push(nx()(o.at(-1))); return o; }, TN = (d, c, x) => ({ ccy: 'USD', d, c, o: c, ...x });
test('9차 4-1. 다음 거래일이 배당락일이면 그날 시가에 파는 가정에도 배당을 넣는다', () => {
  const t = TN(run(5), [100, 90, 88, 88, 88]), go = (div, x, h) => E.holdReport({ ...HN, ...h }, t, BN, { div, tax: 0, next: nx(), ...x }), r = go([['2026-12-02', 2]]); near(r.sell.pnl, -100); near(r.now.pnl, -100); near(r.now.diff, 0); near(go([['2026-12-02', 2]], { tax: 15 }).sell.cash, 880 + 17);
  const q = go([['2026-12-03', 2]]); near(q.sell.pnl, -120); near(q.now.diff, 20);                                                                                                     // 판 뒤의 배당은 받지 못한다
  near(go([['2026-12-01', 2]]).sell.pnl, -120); near(go([['2026-12-02', 2]], { asof: '2026-12-01' }).sell.pnl, -100);                                                                     // 결정한 날이 배당락일이면 둘 다 이미 받았다
  near(go([['2026-12-02', 2]], {}, { what: 95 }).what.sell.pnl, -30); near(go([['2026-12-02', 2]], { fx: { d: run(5), c: [1000, 1000, 1100, 1200, 1200] } }).won.sell.cash, 900 * 1100);
  const noOpen = E.holdReport(HN, { ...t, o: t.o.map((v, i) => i === 2 ? null : v) }, BN, { div: [['2026-12-02', 2]], tax: 0, next: nx() }); assert.strictEqual(noOpen.sure, false); near(noOpen.sell.pnl, -100);   // 결정한 날 종가 90에는 배당이 들어 있다
});
test('9차 4-2. 다음 거래일의 시세가 빠지면 뒷날의 시가로 확정하지 않는다. 거래일은 달력으로 센다', () => {
  const D = run(9), c = [100, 90, 80, 81, 82, 83, 84, 85, 86], cut = (...k) => { const f = (_, i) => !k.includes(i); return TN(D.filter(f), c.filter(f)); }, go = t => E.holdReport(HN, t, BN, { next: nx() });
  const r = go(cut(2)); assert.deepStrictEqual([r.fixed, r.sure, r.gap, r.sellPx, r.noOpen, r.snap.o, r.snap.od], [false, false, D[2], 90, true, null, null]); assert.strictEqual(E.holdStats([r]).fixed.n, 0);
  const f = go(cut()); assert.deepStrictEqual([f.fixed, f.gap, f.sellPx, f.marks[5].d], [true, null, 80, D[6]]); assert.strictEqual(go(cut(3)).marks[5].d, D[6]); assert.strictEqual(go(cut(6)).marks[5], null);   // 5거래일째가 비면 자료 없음이다
  assert.deepStrictEqual(go({ ...cut(), d: D.slice(0, 5), c: c.slice(0, 5), o: c.slice(0, 5) }).marks[5], { wait: 2 }); assert.deepStrictEqual(E.holdReport({ ...HN, snap: r.snap }, cut(), BN, { next: nx() }).sellPx, 80);      // 빠졌던 날이 들어오면 확정된다
  const halt = go({ ...cut(), v: c.map((_, i) => i === 2 ? 0 : 5) }); assert.deepStrictEqual([halt.fixed, halt.gap, halt.noOpen], [false, null, true]);                                 // 거래가 없던 날에는 팔 수 없다
});
test('9차 4-5. 같은 날의 기록은 넣은 순서와 상관없이 같은 결과가 나온다. 사기 전에 판 것으로 세지 않는다', () => {
  const x = (id, side, qty, px, k = {}) => ({ id, side, date: day(0), qty, px, ...k }), all = l => l.length < 2 ? [l] : l.flatMap((v, i) => all([...l.slice(0, i), ...l.slice(i + 1)]).map(r => [v, ...r])), one = l => new Set(all(l).map(o => JSON.stringify([E.position(o).qty, E.position(o).real, E.position(o).bad, E.order(o).map(q => q.id)])));
  const a = [x('s', 'sell', 10, 110, { at: '1' }), x('b', 'buy', 10, 100, { at: '2' })]; assert.strictEqual(one(a).size, 1); let p = E.position(a); assert.deepStrictEqual([p.qty, p.real, p.bad], [0, 100, false]);
  const m = [x('x', 'buy', 10, 100, { at: '3', tm: '10:00' }), x('y', 'sell', 10, 110, { at: '1', tm: '11:00' }), x('z', 'buy', 5, 120, { at: '2' })]; assert.strictEqual(one(m).size, 1); assert(!E.position(m).bad);
  const q = [x('a', 'buy', 1, 10, { at: '1' }), x('b', 'sell', 1, 12, { at: '1' }), x('c', 'buy', 2, 11, { at: '1' }), x('d', 'sell', 1, 9, { tm: '09:40', at: '0' })]; assert.strictEqual(one(q).size, 1);
  p = E.position([x('s', 'sell', 10, 110, { tm: '09:30' }), x('b', 'buy', 10, 100, { tm: '09:40' })]); assert(p.bad);                                                                 // 시각이 모두 있으면 그대로 두고 잘못된 기록이라고 알린다
  assert.deepStrictEqual(E.order([{ ...x('n', 'sell', 5, 1, { at: '1' }), date: day(1) }, x('m', 'buy', 5, 1, { at: '9' })]).map(v => v.id), ['m', 'n']);
});
test('9차 4-6. 순서를 알 수 없는 매매가 낀 결과는 확정으로 세지 않는다. 고유번호가 겹치면 계산하지 않는다', () => {
  const t = TN(run(4), [100, 90, 95, 95]), h = { ...HN, qty: 5, at: '2026-12-01T22:00:00Z' }, s = k => ({ id: 's', side: 'sell', date: '2026-12-01', qty: 5, px: 91, ...k }), go = (l, x) => E.holdReport({ ...h, ...x }, t, [...BN, ...l], { next: nx() });
  let r = go([s()]); assert.deepStrictEqual([r.fixed, r.sure, r.unsure], [true, false, 1]); assert.deepStrictEqual([E.holdStats([r]).fixed.n, E.holdStats([r]).temp.n], [0, 1]); assert(go([s({ tm: '10:00' })]).sure);
  r = go([s({ tm: '17:00' })], { ids: ['s'] }); assert.deepStrictEqual([r.sure, r.unsure], [false, 1]);                                                                                  // 결정에 들어갔다는데 체결 시각은 마감 뒤다
  assert(/고유번호/.test(go([s({ tm: '10:00' }), s({ tm: '17:00', px: 80 })], { ids: ['s'] }).error));
});
test('9차 ⑦. 조기 폐장일과 지연 마감일에는 그날의 마감 시각으로 결정 앞뒤를 가른다. 달력 파일과 같은 값이다', () => {
  assert.deepStrictEqual(E.SPECIAL, cal.hours); assert.deepStrictEqual([E.OFF, E.CAL], [{ USD: cal.USD, KRW: cal.KRW }, { from: cal.from, to: cal.to }]);
  assert.deepStrictEqual([E.nextOpen('USD', '2026-12-24'), E.nextOpen('KRW', '2026-12-30'), E.nextOpen('USD', '2027-12-31'), E.nextOpen('USD', '2020-01-03')], ['2026-12-28', '2027-01-04', null, null]); assert.deepStrictEqual([E.closeOf('USD', '2026-12-24'), E.closeOf('USD', '2026-12-23'), E.closeOf('KRW', '2026-11-19'), E.closeOf('KRW', '2026-11-20')], ['13:00', '16:00', '16:30', '15:30']);
  const q = (ccy, date, tm) => E.heldOn({ date }, [{ side: 'buy', date, tm, qty: 1, px: 1 }], ccy).qty; assert.deepStrictEqual([q('USD', '2026-12-24', '13:00'), q('USD', '2026-12-24', '14:00'), q('USD', '2026-12-23', '14:00'), q('KRW', '2026-11-19', '16:20'), q('KRW', '2026-11-20', '16:20')], [1, 0, 1, 1, 0]);
});

// ── GPT 9차 지적의 회귀 시험 (10차에 고침) ──
const S1 = { id: 'x', side: 'sell', date: '2020-01-06', qty: 10, px: 88, tm: '10:00', at: '2020-01-06T15:00:00Z' }, B1 = { id: 'y', side: 'buy', date: '2020-01-06', qty: 10, px: 87, at: '2020-01-06T16:00:00Z' };
const perms = l => l.length < 2 ? [l] : l.flatMap((v, i) => perms([...l.slice(0, i), ...l.slice(i + 1)]).map(r => [v, ...r])), brief = r => [r.left, r.end, r.sure, r.unsure], P8 = W(8, C, { o: C });
test('10차 5-1. 체결 시각이 없으면 저장 시각이 앞서도 순서 불명이다. 수량은 어림하고 확정 통계에서 뺀다', () => {
  const s = { id: 'x', side: 'sell', date: '2020-01-03', qty: 2, px: 91, at: '2020-01-03T21:00:00Z' }, h = { ...G, qty: 8 }, go = (x, k = {}) => E.holdReport({ ...h, ...k }, P8, [...GB, { ...s, ...x }]);
  assert.strictEqual(E.heldOn(h, [...GB, s], 'USD').qty, 8); for (const r of [go({}), go({}, { ids: ['x'] })]) { assert.deepStrictEqual([r.fixed, r.sure, r.unsure, r.left, r.doubt], [true, false, 1, 1, ['2020-01-03']]); assert.deepStrictEqual([E.holdStats([r]).fixed.n, E.holdStats([r]).temp.n], [0, 1]); }
  const t = go({ tm: '15:00' }); assert.deepStrictEqual([t.sure, t.unsure], [true, 0]);                                   // 시각을 적으면 확정이다
});
test('10차 5-2. 결정에 든 매도가 마감 뒤 체결로 고쳐지면 원래 결정은 그대로 두고 실제 시각으로 본 수량을 알린다', () => {
  const s = { id: 'x', side: 'sell', date: '2020-01-03', qty: 2, px: 91, tm: '17:00', at: '2020-01-03T21:00:00Z' }, h = { ...G, qty: 8, ids: ['x'] }, l = [...GB, s], r = E.holdReport(h, P8, l);
  assert.deepStrictEqual([r.error, r.sure, r.clash.was, r.clash.qty, r.clash.ids, r.clash.dates], [undefined, false, 8, 10, [], ['2020-01-03 17:00']]); assert.strictEqual(h.qty, 8); near(r.now.pnl, 2 * (91 - 100) + 8 * (84 - 100));      // 11차 P01: 계산은 다시 센 10주로 한다
  const { qty, avg, ids } = E.heldOn(h, l, 'USD'), q = E.holdReport({ ...h, qty, avg, ids }, P8, l); assert.deepStrictEqual([q.clash, q.sure, q.left], [null, true, .8]);      // 사용자가 받아들이면 그 매도는 결정 뒤의 일부 매도가 된다
  assert.strictEqual(E.holdReport(h, P8, [...GB, { ...s, tm: '15:59' }]).clash, null);
});
test('10차 5-3. 같은 체결 시각의 매수와 매도는 고유번호로 순서를 정하지 않는다. 순번이나 초를 적으면 정해진다', () => {
  const go = (x, y, bx = {}, sx = {}) => { const p = E.position([{ id: '0', side: 'buy', date: day(0), qty: 1, px: 100, tm: '10:00' }, { id: x, side: 'buy', date: day(1), qty: 1, px: 200, tm: '10:00', ...bx }, { id: y, side: 'sell', date: day(1), qty: 1, px: 150, tm: '10:00', ...sx }]); return [p.real, p.doubt]; };
  assert.deepStrictEqual(go('a', 'b'), go('b', 'a')); assert.deepStrictEqual(go('a', 'b')[1], [day(1)]); assert.deepStrictEqual(go('a', 'b', { seq: 1 }, { seq: 2 }), [0, []]); assert.deepStrictEqual(go('a', 'b', { seq: 2 }, { seq: 1 }), [50, []]);
  assert.deepStrictEqual(go('a', 'b', { tm: '10:00:40' }, { tm: '10:00:05' }), [50, []]); assert.deepStrictEqual(go('b', 'a', { tm: '10:00:05' }, { tm: '10:00:40' }), [0, []]); assert.deepStrictEqual(go('a', 'b', { tm: '10:00:05' }, { tm: '10:00:05' })[1], [day(1)]);
  assert.deepStrictEqual(go('a', 'b', { tm: '10:00:40' })[1], [day(1)]);                                                  // 한쪽에만 초가 있으면 알 수 없다
  assert.deepStrictEqual(go('a', 'b', { tm: '09:00', seq: 2 }, { tm: '11:00', seq: 1 }), [0, [day(1)]]);                  // 순번과 시각이 어긋나면 시각을 따르고 알린다
  assert.deepStrictEqual(go('a', 'b', { tm: '', seq: 2 }, { tm: '11:00', seq: 1 }), [50, []]); assert.deepStrictEqual(go('a', 'b', { seq: 1 }, { seq: 1 })[1], [day(1)]);
  const h = { ...G, date: '2020-01-03' }, tie = E.holdReport(h, P8, [...GB, { ...S1, qty: 5 }, { ...B1, qty: 5, tm: '10:00' }]); assert.deepStrictEqual([tie.sure, tie.unsure, tie.doubt], [false, 1, ['2020-01-06']]);
});
test('10차 5-4. 전량 매도 뒤 재매수: 기존 보유분은 0%이고 추적을 끝낸다. 재매수 시각이 없으면 확정하지 않는다', () => {
  const l = [...GB, S1, B1], r = E.holdReport(G, P8, l); assert.deepStrictEqual(brief(r), [0, '2020-01-06', false, 1]); assert.strictEqual(E.order(l).at(-1).id, 'y');
  assert.deepStrictEqual(brief(E.holdReport(G, P8, [...GB, S1, { ...B1, tm: '11:00' }])), [0, '2020-01-06', true, 0]); assert.deepStrictEqual(brief(E.holdReport(G, P8, [...GB, S1, { ...B1, tm: '09:40' }])), [.5, null, true, 0]);
  assert.strictEqual(E.position([...GB, S1, { ...B1, tm: '11:00' }]).start, '2020-01-06');                                 // 재매수는 새 보유다. 앞의 보유 결정은 여기에 이어지지 않는다
  near(r.now.pnl, -120); const later = E.holdReport(G, P8, [...GB, S1, { ...B1, tm: '11:00' }, { ...S1, id: 'z', date: '2020-01-07', px: 10, tm: '' }, { ...B1, id: 'w', date: '2020-01-07', at: '2020-01-07T10:00:00Z' }]); assert.deepStrictEqual(brief(later), [0, '2020-01-06', true, 0]); near(later.now.pnl, -120);     // 끝난 뒤의 매매는 앞의 결과를 흔들지 않는다
});
test('10차 5-4. 부분 매도 뒤 재매수, 여러 번 반복, 같은 시각: 장부와 같은 순서로 따라간다', () => {
  const x = (id, side, d, tm, qty, k = {}) => ({ id, side, date: d, tm, qty, px: 88, at: d + 'T20:00:00Z', ...k }), d1 = '2020-01-06', d2 = '2020-01-07', go = l => brief(E.holdReport(G, P8, [...GB, ...l]));
  assert.deepStrictEqual(go([x('1', 'sell', d1, '10:00', 4), x('2', 'buy', d1, '11:00', 4)]), [.6, null, true, 0]); assert.deepStrictEqual(go([x('1', 'sell', d1, '10:00', 4), x('2', 'buy', d1, '09:40', 10)]).slice(0, 3), [.8, null, true]);
  const rep = go([x('1', 'sell', d1, '10:00', 5), x('2', 'buy', d1, '11:00', 5), x('3', 'sell', d1, '12:00', 5), x('4', 'buy', d2, '10:00', 5), x('5', 'sell', d2, '11:00', 5)]); near(rep[0], .125); assert.deepStrictEqual(rep.slice(1), [null, true, 0]);
  assert.deepStrictEqual(go([x('1', 'sell', d1, '10:00', 10), x('2', 'buy', d1, '11:00', 10), x('3', 'sell', d1, '12:00', 10), x('4', 'buy', d1, '13:00', 10)]), [0, d1, true, 0]);
  assert.deepStrictEqual(go([x('1', 'sell', d1, '10:00', 10), x('2', 'buy', d1, '10:00', 10)]).slice(2), [false, 1]); assert.deepStrictEqual(go([x('1', 'sell', d1, '10:00', 10, { seq: 1 }), x('2', 'buy', d1, '10:00', 10, { seq: 2 })]), [0, d1, true, 0]);
});
test('10차 5-4. 무작위 매매 300묶음: 시각이 모두 있으면 손으로 따라간 값과 같고, 넣은 순서와 고유번호를 바꿔도 같다', () => {
  let z = 7; const rnd = k => (z = z * 48271 % 2147483647) % k; for (let t = 0; t < 300; t++) {
    const l = []; let q = 10, left = 1; for (const d of ['2020-01-06', '2020-01-07', '2020-01-08']) for (let i = 0, m = rnd(4); i < m; i++) { const buy = !(q > 0) || rnd(2), k = buy ? 1 + rnd(9) : 1 + rnd(q); if (!buy) left *= 1 - k / q; q += buy ? k : -k; l.push({ id: 'i' + rnd(1e6), side: buy ? 'buy' : 'sell', date: d, tm: `1${i}:00`, qty: k, px: 80 + rnd(20) }); }
    if (new Set(l.map(x => x.id)).size < l.length) continue; const a = E.holdReport(G, P8, [...GB, ...l]), r = E.holdReport(G, P8, [...l.map((x, i) => ({ ...x, id: 'r' + (99 - i) })).reverse(), ...GB]); near(a.left, left < 1e-6 ? 0 : left); assert.strictEqual(a.sure, true); assert.deepStrictEqual(brief(r), brief(a)); near(r.now.pnl, a.now.pnl); near(E.position([...GB, ...l]).qty, q);
  }
});
test('10차 5-3. 무작위 하루 매매: 확실하다고 한 날은 가능한 모든 순서에서 결과가 같다', () => {
  let z = 11; const rnd = k => (z = z * 48271 % 2147483647) % k; let open = 0; for (let t = 0; t < 400; t++) {
    const l = [...Array(2 + rnd(2))].map((_, i) => ({ id: 'k' + rnd(1e6) + i, side: rnd(2) ? 'buy' : 'sell', date: day(1), qty: 1 + rnd(3), px: 90 + rnd(20), tm: ['', '10:00', '11:00', '10:00:20'][rnd(4)], at: String(rnd(3)), ...(rnd(2) ? { seq: 1 + rnd(4) } : {}) })), base = { id: '0', side: 'buy', date: day(0), qty: 20, px: 100, tm: '10:00' }, p = E.position([base, ...l]);
    for (const o of perms(l)) { const q = E.position([base, ...o.map((x, i) => ({ ...x, id: 'n' + i }))]); near(q.real, p.real); assert.deepStrictEqual(q.doubt, p.doubt); }
    if (p.doubt.length) { open++; continue; } const timed = o => o.every((x, i) => o.slice(0, i).every(y => !x.tm || !y.tm || y.tm.slice(0, 5) <= x.tm.slice(0, 5))), real = o => { let q = 20, c = 2000, r = 0; for (const x of o) if (x.side === 'buy') { q += x.qty; c += x.qty * x.px; } else { const a = c / q; r += x.qty * (x.px - a); c -= x.qty * a; q -= x.qty; } return r; };
    const full = l.every(x => x.seq) && new Set(l.map(x => x.seq)).size === l.length, ok = perms(l).filter(o => timed(o) && (!full || o.every((x, i) => !i || o[i - 1].seq < x.seq)) && (full || o.every((x, i) => o.slice(0, i).every(y => !(x.tm && y.tm && x.tm.slice(0, 5) === y.tm.slice(0, 5) && x.seq && y.seq && y.seq > x.seq && l.filter(w => w.tm.slice(0, 5) === x.tm.slice(0, 5)).every(w => w.seq)))))); for (const o of ok) near(real(o), p.real, 1e-6);
  } assert(open > 50 && open < 350, String(open));
});
test('10차 5-5. 달력 없이 부르면 확정하지 않는다. 달력이 있으면 휴장은 건너뛰고 시세 누락은 임시로 둔다', () => {
  const t = { ccy: 'USD', d: ['2020-01-02', '2020-01-03', '2020-01-07'], c: [100, 90, 88], o: [100, 90, 88] }, a = RAW.holdReport(G, t, GB), b = E.holdReport(G, t, GB); assert.deepStrictEqual([a.fixed, a.sure, a.noCal, a.sellPx, RAW.holdStats([a]).fixed.n], [false, false, true, 90, 0]); assert.deepStrictEqual([b.fixed, b.noCal, b.gap, b.sellPx], [false, false, '2020-01-06', 90]);
  const off = E.holdReport(G, t, GB, { next: d => d === '2020-01-03' ? '2020-01-07' : plus(d, true) }); assert.deepStrictEqual([off.fixed, off.gap, off.sellPx], [true, null, 88]);           // 1월 6일이 휴장일이었다면 7일 시가가 맞다
  assert.deepStrictEqual([E.holdReport(G, t, GB, { next: d => E.nextOpen('USD', d) }).noCal], [true]);              // 달력에 없는 기간
  const full = W(4, C, { o: C }); assert.strictEqual(RAW.holdReport(G, full, GB).sure, false); near(RAW.holdReport(G, full, GB, { div: [['2020-01-06', 2]], tax: 0 }).sell.pnl, -100);
});
// ── GPT 10차 검토 P01 ~ P03 ──
const FLAT = c => ({ ...W(4, c, { o: c }), l: c }), AFT = { id: 'x', side: 'sell', date: '2020-01-03', qty: 2, px: 110, tm: '17:00', at: '2020-01-03T21:00:00Z' };
test('11차 P01. 결정에 든 매도가 마감 뒤 체결로 고쳐지면 다시 센 수량으로 비교하고, 확인 전에는 통계에서 뺀다', () => {
  const h = { ...G, qty: 8, avg: 100, ids: ['x'] }, l = [...GB, AFT], r = E.holdReport(h, FLAT([100, 90, 90, 90]), l);
  near(r.sell.cash, 900); near(r.sell.pnl, -100); near(r.now.pnl, -60); near(r.now.diff, 40); near(r.left, .8); assert.deepStrictEqual([r.sure, r.clash.was, r.clash.qty, h.qty, E.holdStats([r]).fixed.n], [false, 8, 10, 8, 0]);
  const { qty, avg, ids } = E.heldOn(h, l, 'USD'), q = E.holdReport({ ...h, qty, avg, ids }, FLAT([100, 90, 90, 90]), l); near(q.now.pnl, r.now.pnl); near(q.sell.cash, r.sell.cash); assert.strictEqual(q.sure, true);      // 사용자가 고친 뒤와 같은 값이다
});
test('11차 P01. 평단도 다시 센다. 결정에 든 매수가 마감 뒤 체결이면 그 매수를 뺀 평단을 쓰고, 보유가 없어지면 계산하지 않는다', () => {
  const add = { id: 'y', side: 'buy', date: '2020-01-03', qty: 10, px: 90, tm: '17:00', at: '2020-01-03T21:00:00Z' }, h = { ...G, qty: 20, avg: 95, ids: ['y'] }, r = E.holdReport(h, FLAT([100, 90, 90, 90]), [...GB, add]); near(r.clash.avg, 100); near(r.sell.cash, 900); near(r.sell.pnl, -100); near(r.now.pnl, -100); near(r.left, 1);
  const no = E.holdReport({ ...G, qty: 10, avg: 90, ids: ['y'] }, FLAT([100, 90, 90, 90]), [add]); assert(no.error && no.clash.qty === 0); assert.strictEqual(E.holdStats([no]).bad, 1);
  const W2 = E.holdReport({ ...G, qty: 8, ids: ['x'] }, FLAT([100, 90, 90, 90]), [{ ...GB[0], fx: 1000 }, { ...AFT, fx: 1100 }], { fx: { d: D.slice(0, 4), c: [1000, 1000, 1000, 1000] } }); near(W2.won.sell.pnl, -1e5); near(W2.won.now.pnl, 2 * 110 * 1100 + 8 * 90 * 1000 - 1e6);      // 원화 결과도 같은 수량이다
});
test('11차 P02. 순번과 체결 시각은 그날 기록 전체를 서로 견준다. 붙어 있지 않은 두 건이 어긋나도 알아챈다', () => {
  const x = (id, side, px, seq, tm, k = {}) => ({ id, side, date: day(1), qty: 1, px, ...(seq ? { seq } : {}), tm, ...k }), go = (...l) => E.position([{ id: '0', side: 'buy', date: day(0), qty: 1, px: 100, tm: '10:00' }, ...l]).doubt;
  const a = x('1', 'sell', 150, 1, '10:00:50'), b = x('2', 'buy', 200, 2, '10:00'), c = x('3', 'buy', 120, 3, '10:00:05'); for (const l of perms([a, b, c])) assert.deepStrictEqual(go(...l), [day(1)]);
  assert.deepStrictEqual(go(a, b, { ...c, tm: '10:00:55' }), []); assert.deepStrictEqual(go(a, { ...b, tm: '' }, c), [day(1)]);                    // 가운데가 초 없는 시각이든 시각이 없든 같다
  assert.deepStrictEqual(go(a, b, c, x('4', 'sell', 130, 0, '11:00')), [day(1)]);                                                                     // 순번이 없는 기록이 섞여 있어도 순번이 있는 것끼리 견준다
  assert.deepStrictEqual(go(x('1', 'sell', 150, 2, '10:00'), x('2', 'buy', 200, 1, '11:00'), x('3', 'buy', 120, 0, '12:00')), [day(1)]);
  assert.deepStrictEqual(go(x('1', 'buy', 150, 2, '10:00'), x('2', 'buy', 200, 1, '11:00')), []);                                                     // 산 것만 있으면 순서가 결과를 바꾸지 않는다
});
const HOLE = { ccy: 'USD', d: ['2020-01-02', '2020-01-03', '2020-01-06', '2020-01-09', '2020-01-10'], c: [100, 90, 85, 105, 103], o: [100, 90, 88, 104, 105], l: [99, 89, 84, 103, 102] };
test('11차 P03. 경과 거래일은 달력으로, 관측일은 시세로 센다. 중간이 비면 회복일과 최저점을 확정하지 않는다', () => {
  const r = E.holdReport(G, HOLE, GB); assert.deepStrictEqual([r.days, r.seen, r.miss, r.path], [5, 3, ['2020-01-07', '2020-01-08'], false]); assert.deepStrictEqual(r.price, { d: '2020-01-09', days: 4, from: '2020-01-07' }); assert.deepStrictEqual(r.back, r.price);
  near(r.now.pnl, 30); near(r.sell.pnl, -120); assert.strictEqual(r.sure, true); assert.strictEqual(E.holdStats([r]).fixed.n, 1);                    // 다음 거래일 시가와 마지막 종가는 확인된 값이라 평가 손익은 확정이다
  assert.deepStrictEqual(E.holdStats([r]).back, { n: 0, days: null, open: 0, vague: 1 });
});
test('11차 P03. 회복한 뒤에 비면 회복일은 확실하고, 회복하지 못했는데 비면 회복 여부를 모른다. 다 판 뒤에 빈 날은 상관없다', () => {
  const cut = (c, gone) => { const t = W(5, c, { o: c }), i = t.d.map((d, k) => gone.includes(k) ? -1 : k).filter(k => k >= 0); return { ccy: 'USD', ...Object.fromEntries(['d', 'c', 'o', 'l'].filter(k => t[k]).map(k => [k, i.map(j => t[k][j])])) }; };
  const a = E.holdReport(G, cut([100, 90, 101, 95, 96], [3]), GB); assert.deepStrictEqual([a.price, a.path, a.days, a.seen], [{ d: '2020-01-06', days: 1 }, false, 3, 2]);
  const b = E.holdReport(G, cut([100, 90, 91, 95, 96], [3]), GB); assert.deepStrictEqual([b.price, b.miss.length, E.holdStats([b]).back], [null, 1, { n: 0, days: null, open: 0, vague: 1 }]);
  const c = E.holdReport(G, cut([100, 90, 91, 95, 96], [3]), [...GB, { ...S1, px: 91 }]); assert.deepStrictEqual([c.end, c.miss, c.path, c.days], ['2020-01-06', [], true, 1]);
  const d = E.holdReport(G, cut([100, 90, 91, 100, 96], []), GB); assert.deepStrictEqual([d.price, d.path, E.holdStats([d]).back], [{ d: '2020-01-07', days: 2 }, true, { n: 1, days: 2, open: 0, vague: 0 }]);
  const e = RAW.holdReport(G, HOLE, GB); assert.deepStrictEqual([e.days, e.seen, e.path, e.price.days], [null, 3, false, null]);                       // 달력이 없으면 경과 거래일을 말하지 않는다
});
test('11차 P08. 확인 대기 배당은 손익에 넣지 않고, 그 배당이 결과를 바꿀 수 있으면 확정하지 않는다', () => {
  const t = FLAT([100, 90, 90, 90]), go = (w, l = GB) => E.holdReport(G, t, l, { divWait: w, tax: 0 }), r = go([['2020-01-07', 1]]); near(r.now.pnl, -100); assert.deepStrictEqual([r.sure, r.divWait], [false, 1]); assert.deepStrictEqual([go([['2020-01-02', 1]]).sure, go([['2020-01-03', 1]]).divWait, go([['2020-02-03', 1]]).sure], [true, 0, true]);
  assert.strictEqual(go([['2020-01-07', 1]], [...GB, S1]).sure, true);                                                                                 // 배당락일 전에 다 팔았으면 상관없다
});
// ── GPT 11차 검토 N01, N04 ──
test('12차 N01. 체결 시각은 마감 시각과 초까지 견준다. 16:00:01 은 마감 뒤이고, 분까지만 적은 16:00 은 마감 때다', () => {
  const h = { ...G, qty: 8, avg: 100, ids: ['x'] }, go = tm => E.holdReport(h, FLAT([100, 90, 90, 90]), [...GB, { ...AFT, tm }]);
  for (const tm of ['16:00:01', '16:00:59', '16:01', '16:01:00']) { const r = go(tm); near(r.sell.cash, 900); near(r.sell.pnl, -100); near(r.now.pnl, -60); near(r.now.diff, 40); near(r.left, .8); assert.deepStrictEqual([r.clash.qty, r.sure], [10, false], tm); }
  for (const tm of ['15:59:59', '16:00', '16:00:00']) { const r = go(tm); assert.deepStrictEqual([r.clash, r.sure, r.left], [null, true, 1], tm); near(r.sell.cash, 720); }
  const q = (ccy, date, tm) => E.heldOn({ date }, [{ side: 'buy', date, tm, qty: 1, px: 1 }], ccy).qty; for (const [c, d, m] of [['USD', '2026-12-23', '16:00'], ['USD', '2026-12-24', '13:00'], ['USD', '2026-11-27', '13:00'], ['KRW', '2026-12-23', '15:30'], ['KRW', '2026-11-19', '16:30']]) assert.deepStrictEqual([m, m + ':00', m + ':01', m + ':59'].map(tm => q(c, d, tm)), [1, 1, 0, 0], d);
  const own = tm => E.holdReport(G, FLAT([100, 90, 90, 90]), [...GB, { ...AFT, tm }]); near(own('16:00:01').left, .8); assert(own('16:00:00').error);      // 결정에 들지 않은 매매도 같은 기준이다
});
test('12차 N04. 확인 대기 배당이 앞당길 수 있으면 투자원금 회복일을 확정하지 않는다. 주가가 평단을 되찾은 날은 그대로다', () => {
  const t = c => FLAT([100, 90, ...c]), go = (c, o, l = GB) => E.holdReport(G, t(c), l, { tax: 0, ...o }), S = r => E.holdStats([r]).back, NO = { n: 0, days: null, open: 0, vague: 1 }, d = ['2020-01-06', '2020-01-07'];
  const a = go([99, 101], { divWait: [[d[0], 2]] }); assert.deepStrictEqual([a.price, a.back, a.backSure, a.sure, S(a)], [{ d: d[1], days: 2 }, { d: d[1], days: 2, from: d[0], wait: true }, false, false, NO]);
  const b = go([99, 101], { div: [[d[0], 2]] }); assert.deepStrictEqual([b.price, b.back, b.backSure, S(b)], [a.price, { d: d[0], days: 1 }, true, { n: 1, days: 1, open: 0, vague: 0 }]);                                       // 배당이 확정되면 하루 만에 되찾은 것이다
  const z = go([99, 101], {}); assert.deepStrictEqual([z.back, z.backSure, S(z).days], [{ d: d[1], days: 2 }, true, 2]);                                                                                                            // 정정으로 사라지면 이틀째다
  for (const w of [[[d[1], 2]], [[d[0], .5]]]) { const r = go([99, 101], { divWait: w }); assert.deepStrictEqual([r.back, r.backSure, S(r), r.sure], [{ d: d[1], days: 2 }, true, { n: 1, days: 2, open: 0, vague: 0 }, false]); }      // 넣어도 회복일이 같으면 확정이다. 평가 손익만 임시다
  const e = go([95, 99], { divWait: [[d[1], 2]] }); assert.deepStrictEqual([e.back, e.maybe, e.backSure, S(e)], [null, { d: d[1], days: 2 }, false, NO]); const f = go([95, 96], { divWait: [[d[0], 1]] }); assert.deepStrictEqual([f.back, f.maybe, f.backSure, S(f)], [null, null, true, { n: 0, days: null, open: 1, vague: 0 }]);
  const g = go([99, 101], { divWait: [[d[0], .6], [d[0], .5]] }); assert.strictEqual(g.back.from, d[0]); const all = go([99, 101], { divWait: [[d[1], 2]] }, [...GB, { ...S1, px: 99 }]); assert.deepStrictEqual([all.divWait, all.back, all.backSure], [0, null, true]);      // 여러 건은 합쳐서 보고, 다 판 뒤의 배당은 상관없다
  const l = go([80, 85], { divWait: [[d[0], 3]] }); assert.strictEqual(l.lossWait, true); assert.strictEqual(go([80, 85], { divWait: [[d[1], 3]] }).lossWait, false); const k = E.holdStats([a, b, z]).back; assert.deepStrictEqual(k, { n: 2, days: 1.5, open: 0, vague: 1 });
});
test('14차 R07. 한 배당의 앞뒤 기록은 한쪽만 지급된 것으로도 셈한다. 서로 다른 배당일 때만 되는 회복은 따로 적는다', () => {
  const t = c => FLAT([100, 90, ...c]), go = (c, w, o) => E.holdReport(G, t(c), GB, { tax: 0, divWait: w, ...o }), d = ['2020-01-06', '2020-01-07'], S = r => E.holdStats([r]).back;
  const a = go([97, 97], [[d[0], 2], [d[1], 2]]), b = go([97, 97], [[d[0], 2, 'g', 'was'], [d[1], 2, 'g', 'now']]); assert.deepStrictEqual(a.maybe, { d: d[1], days: 2 }); assert.deepStrictEqual(b.maybe, { d: d[1], days: 2, both: true }); assert.deepStrictEqual([S(a), S(b)], [{ n: 0, days: null, open: 0, vague: 1 }, { n: 0, days: null, open: 0, vague: 1 }]);
  const c = go([97, 98.5], [[d[0], 2, 'g', 'was'], [d[1], 2, 'g', 'now']]); assert.deepStrictEqual(c.maybe, { d: d[1], days: 2 }); assert.deepStrictEqual([go([97, 97], [], { div: [[d[1], 2]] }).maybe, go([97, 97], [], { div: [[d[1], 2]] }).backSure], [null, true]);      // 한쪽만으로도 되면 표시가 없고, 정정으로 고르면 회복하지 못한 것으로 확정이다
  const m = go([97, 97], [[d[0], .2, 'g', 'was'], [d[1], 3, 'g', 'was'], [d[0], 3, 'g', 'now']]); assert.deepStrictEqual(m.maybe, { d: d[0], days: 1 }); const e = go([96, 96], [[d[0], .5, 'g', 'was'], [d[1], 3, 'g', 'was'], [d[0], 3, 'g', 'now']]); assert.deepStrictEqual(e.maybe, { d: d[1], days: 2, both: true });      // 같은 날의 두 금액은 더하지 않는다
  assert.strictEqual(go([96, 96], [[d[0], .5, 'g', 'was'], [d[0], 3, 'g', 'now']]).maybe, null); assert.deepStrictEqual(go([97, 97], [[d[0], 2, 'g', 'was'], [d[0], 2, 'h', 'was']]).maybe, { d: d[0], days: 1 });                                             // 다른 묶음끼리는 독립이다
  const f = go([97, 101], [[d[0], 2, 'g', 'was'], [d[0], 2, 'g', '2020-01-06']]); assert.deepStrictEqual(f.back, { d: d[1], days: 2 });
});
// ── GPT 12차 검토 12-1-01 의 추가 시험 ──
test('14차 12-1. 체결 시각이 없으면 저장한 시각으로 어림하고 확정하지 않는다. 같은 초의 매수와 매도는 순서를 모른다고 적는다', () => {
  const none = E.holdReport({ ...G, qty: 8, ids: ['x'] }, FLAT([100, 90, 90, 90]), [...GB, { ...AFT, tm: undefined }]); assert.deepStrictEqual([none.sure, none.unsure > 0], [false, true]);
  const d = '2020-01-06', l = (tm1, tm2, o = {}) => [{ id: 'a', side: 'buy', date: '2020-01-02', tm: '10:00', qty: 5, px: 100 }, { id: 'b', side: 'buy', date: d, tm: tm1, qty: 5, px: 80, ...o }, { id: 'c', side: 'sell', date: d, tm: tm2, qty: 5, px: 90 }];
  assert.deepStrictEqual(E.arrange(l('10:00:01', '10:00:01')).doubt, [d]); assert.deepStrictEqual(E.arrange(l('10:00:01', '10:00:02')).doubt, []); const p = E.position(l('10:00:01', '10:00:02')), q = E.position(l('10:00:02', '10:00:01')); assert.deepStrictEqual([p.qty, p.avg, q.qty, q.avg], [5, 90, 5, 80]);
});
test('14차 12-1. 달력 밖의 날짜와 휴장일은 거래일로 지어내지 않는다', () => {
  assert.strictEqual(E.nextOpen('USD', '2027-12-31'), null); assert.strictEqual(E.nextOpen('KRW', '2030-01-02'), null); const r = RAW.holdReport({ ...H, date: '2030-01-02' }, { ccy: 'USD', d: ['2030-01-02', '2030-01-03'], c: [90, 95], o: [90, 95] }, [{ side: 'buy', date: '2030-01-01', tm: '10:00', qty: 10, px: 100 }], { next: x => E.nextOpen('USD', x) }); assert(r.error || r.sure === false);
});
console.log(`시험 ${n}개 모두 통과`);
