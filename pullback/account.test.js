// node pullback/account.test.js
const assert = require('assert'), { read, merge, bars, fx: rates, ids, calendar, GAP, Engine: E, Account: A } = require('./load.js');
const near = (a, b, e = 1e-9) => assert(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const day = i => new Date(Date.UTC(2020, 0, 1) + i * 864e5).toISOString().slice(0, 10);
const mk = (id, ccy, o, c, more = {}) => A.prep({ id, name: id, ccy, sector: '', d: c.map((_, i) => day(i)), o, h: c.map((x, i) => Math.max(x, o[i])), l: c.map((x, i) => Math.min(x, o[i])), c, v: c.map(() => 100), ...more });
const script = m => ({ entry: (t, i) => m[t.id]?.[i]?.in ? { score: 0, split: 1, ...m[t.id][i].in } : null, manage: (p, t, i) => m[t.id]?.[i]?.do || null });
const flatDays = n => Array(n).fill(10);
const fx = { d: [0, 1, 2, 3, 4, 5].map(day), c: [1000, 1000, 1100, 1200, 1300, 1400] };

const total = r => r.start + [...r.trades, ...r.open].reduce((s, q) => s + q.pnl, 0) + r.divFx;      // 손익 합계로 되짚은 계좌 금액
const at = (r, i) => r.curve.find(q => q[0] === day(i))[1];
let count = 0; const test = (name, f) => { try { f(); count++; } catch (e) { console.error('실패:', name); throw e; } };

// ── simulate: 체결과 환율 ──
test('다음 날 시가에 체결하고, 환율은 전날까지 확정된 값을 쓴다', () => {
  const t = mk('U', 'USD', [10, 11, 12, 20, 9, 9], [10, 11, 12, 13, 14, 15]);
  const s = script({ U: { 0: { in: {} }, 2: { do: { sell: 1, why: 'x' } } } }), r = A.simulate([t], fx, s, { weight: 50 });
  assert.deepStrictEqual(r.fills.map(f => [f.d, f.side, f.px]), [[day(1), 'buy', 11], [day(3), 'sell', 20]]);
  const paid = 50 / 1.001, got = paid / (11 * 1000) * 20 * 1100;            // 1일 매수는 0일 환율, 3일 매도는 2일 환율
  near(r.cash, 50 + got * 0.999); near(r.trades[0].pnl, got * 0.999 - 50);
  near(at(r, 1), 50 + paid / 11000 * 11 * 1000); near(at(r, 2), 50 + paid / 11000 * 12 * 1100);   // 하루 끝 평가는 그날 환율
});
test('그날과 그 뒤의 환율을 바꿔도 그날 체결은 같다', () => {
  const t = mk('U', 'USD', flatDays(6), flatDays(6)), s = () => script({ U: { 0: { in: {} }, 2: { do: { sell: .5, why: 'x' } } } });
  const late = { d: fx.d, c: fx.c.map((x, i) => i >= 3 ? x * 9 : x) }, a = A.simulate([t], fx, s()), b = A.simulate([t], late, s());
  assert.deepStrictEqual(a.fills, b.fills); assert.deepStrictEqual(a.curve.slice(0, 3), b.curve.slice(0, 3)); assert.notDeepStrictEqual(a.curve[3], b.curve[3]);
});
test('확정된 환율이 없으면 뒤의 환율을 쓰지 않고 멈춘다. 원화 종목만 있으면 환율이 필요 없다', () => {
  const f = flatDays(4), late = { d: [day(2), day(3)], c: [1000, 1000] }, s = () => script({ U: { 0: { in: {} } }, K: { 0: { in: {} } } });
  assert.throws(() => A.simulate([mk('U', 'USD', f, f)], late, s()), /확정된 환율이 없습니다/);
  assert.strictEqual(A.simulate([mk('K', 'KRW', f, f)], late, s()).fills.length, 1);
  assert.throws(() => A.fxTable({ d: [day(0)], c: [1000] })(day(30)), /것뿐입니다/);
});
test('시작 금액을 돌려주고, 금액이 달라도 비율이 같다', () => {
  const t = mk('U', 'USD', [10, 11, 12, 20, 9, 9], [10, 11, 12, 13, 14, 15], { div: { [day(2)]: 1 }, pay: { [day(2)]: day(4) } }), k = mk('K', 'KRW', [5, 6, 7, 8, 6, 5], [5, 6, 7, 8, 6, 5]);
  const go = start => A.simulate([t, k], fx, script({ U: { 0: { in: {} }, 2: { do: { sell: .5, why: 'x' } } }, K: { 0: { in: {} }, 3: { do: { sell: 1, why: 'x' } } } }), { start }), a = go(100), b = go(1e8), g = () => '상승';
  assert(a.start === 100 && b.start === 1e8); near(a.total, b.total); near(a.fees, b.fees); near(a.divs, b.divs);
  const x = A.report(a, g), y = A.report(b, g);
  near(x.year[2020], y.year[2020]); near(x.state['상승'].ret, y.state['상승'].ret); near(x.year[2020], a.total);
  for (const k of ['real', 'div', 'unreal', 'divFx', 'payoff']) if (x[k] != null) near(x[k], y[k]);
  x.pnl.forEach(([id, v], i) => near(v, y.pnl[i][1])); assert.throws(() => A.report({ ...a, start: undefined }, g), /시작 금액/);
});

// ── 환율 원본 봉 ──
test('봉이 빠진 평일의 앞날은 비워 두고, 뒤의 봉으로 채우지 않는다', () => {
  // 7월 11일(화) 봉이 없다. 10일 끝 값은 11일 봉이 와야 알 수 있으므로 비어야 하고, 12일 봉은 11일 끝 값이다
  const q = A.fxDaily({ d: ['2017-07-07', '2017-07-10', '2017-07-12', '2017-07-13'], c: [1, 2, 3, 4] }), r = A.fxTable(q);
  assert.deepStrictEqual(q, { d: ['2017-07-06', '2017-07-07', '2017-07-11', '2017-07-12'], c: [1, 2, 3, 4] });
  assert.strictEqual(r('2017-07-11', true), 2); assert.strictEqual(r('2017-07-10'), 2); assert.strictEqual(r('2017-07-12', true), 3);
});
test('월요일 봉은 금요일 끝 값이다. 주말 봉과 빈 봉은 쓰지 않는다', () => {
  assert.deepStrictEqual(A.fxDaily({ d: ['2021-01-04', '2021-01-05', '2021-01-09', '2021-01-11'], c: [1, null, 9, 2] }), { d: ['2021-01-01', '2021-01-08'], c: [1, 2] });
});
test('실제 원본 봉: 모든 값이 자기 날짜보다 뒤의 첫 평일 봉에서 왔고, 수집 파일의 값과 같다', () => {
  const b = bars(), q = rates(b), f = read('USDKRW'), have = new Set(b.d), val = new Map(b.d.map((d, i) => [d, b.c[i]])), got = new Map(q.d.map((d, i) => [d, q.c[i]]));
  assert.deepStrictEqual([q.d, q.c], [f.d, f.c]); let gaps = 0;
  for (let t = Date.parse(b.d[0]); t < Date.parse(b.d.at(-1)); t += 864e5) {
    const w = new Date(t).getUTCDay(), iso = x => new Date(x).toISOString().slice(0, 10); if (w === 0 || w === 6) continue;
    const next = iso(t + (w === 5 ? 3 : 1) * 864e5); if (!have.has(next)) gaps++;
    assert.strictEqual(got.get(iso(t)), have.has(next) ? val.get(next) : undefined);
  }
  assert(gaps >= 3);
});

// ── buy: 예산, 부분 체결 ──
test('매수 예산에 비용이 들어 있다', () => {
  const f = flatDays(3), r = A.simulate([mk('K', 'KRW', f, f)], fx, script({ K: { 0: { in: {} } } }), { weight: 100, fee: 1 });
  near(r.fills[0].amt, 100 / 1.01); near(r.cash, 0); assert(r.short === 0 && r.open[0].rest === 0); near(r.open[0].cost, 100);
});
test('현금 한도: 모자라면 되는 만큼만 사고 음수가 되지 않는다. 더 벌어진 쪽을 먼저 산다', () => {
  const f = flatDays(4), a = mk('a', 'KRW', f, f), b = mk('b', 'KRW', f, f), s = script({ a: { 0: { in: { score: -.01 } } }, b: { 0: { in: { score: -.05 } } } });
  const r = A.simulate([a, b], fx, s, { weight: 100 }); assert.deepStrictEqual(r.fills.map(q => q.id), ['b']); assert(r.cash > -1e-9 && r.short === 1);
  const h = A.simulate([a, b], fx, s, { weight: 70, fee: 0 }); assert.deepStrictEqual(h.fills.map(q => [q.id, Math.round(q.amt)]), [['b', 70], ['a', 30]]); near(h.open.find(q => q.id === 'a').rest, 40);
  const one = A.simulate([a, b], fx, s, { maxPos: 1 }); assert.deepStrictEqual(one.fills.map(q => q.id), ['b']); assert(one.full === 1);
});
test('덜 산 금액은 조건이 유지되고 현금이 생기면 마저 산다. 회차는 그대로 남는다', () => {
  const f = flatDays(8), a = mk('a', 'KRW', f, f), b = mk('b', 'KRW', f, f), log = [];
  const s = { entry: (t, i) => i ? null : t.id === 'a' ? { score: -2, split: 1 } : { score: -1, split: 2 },      // a 가 80을 먼저 쓰고, b 는 회당 40 중 20만 산다
    manage: (p, t, i) => { if (t.id === 'b') log.push([i, +p.units.toFixed(4), p.fills, Math.round(p.rest.reduce((x, q) => x + q.amt, 0))]); return t.id === 'a' && i === 2 ? { sell: 1, why: 'x' } : t.id === 'b' && i === 5 ? { buy: 1 } : null; },
    still: (p, t, i, k) => { assert.strictEqual(k, 0); return i !== 3; } };                                          // 3일 종가에는 조건이 깨져 있다
  const r = A.simulate([a, b], fx, s, { weight: 80, fee: 0 });
  assert.deepStrictEqual(r.fills.map(q => [q.d, q.id, q.side, Math.round(q.amt)]), [[day(1), 'a', 'buy', 80], [day(1), 'b', 'buy', 20], [day(3), 'a', 'sell', 80], [day(3), 'b', 'buy', 20], [day(6), 'b', 'buy', 40]]);
  assert.deepStrictEqual(log.filter(q => [1, 3, 6].includes(q[0])), [[1, .5, 1, 20], [3, 1, 1, 0], [6, 2, 2, 0]]);
});
test('조건이 깨진 날에는 덜 산 금액을 사지 않고, 다시 맞으면 산다. 판 뒤에는 남은 예정 금액을 지운다', () => {
  const f = flatDays(8), a = mk('a', 'KRW', f, f), b = mk('b', 'KRW', f, f), base = (ok, sellB) => ({ entry: (t, i) => i ? null : { score: t.id === 'a' ? -2 : -1, split: 1 }, manage: (p, t, i) => t.id === 'a' && i === 1 ? { sell: 1, why: 'x' } : t.id === 'b' && i === sellB ? { sell: .5, why: 'x' } : null, still: (p, t, i) => ok(i) });
  const go = (ok, sellB) => A.simulate([a, b], fx, base(ok, sellB), { weight: 60, fee: 0 }).fills.filter(q => q.id === 'b').map(q => [q.d, q.side, Math.round(q.amt)]);
  assert.deepStrictEqual(go(i => i >= 4), [[day(1), 'buy', 40], [day(5), 'buy', 20]]);
  assert.deepStrictEqual(go(i => i >= 4, 2), [[day(1), 'buy', 40], [day(3), 'sell', 20]]);
});
test('여러 회차를 한 번에 살 때 현금이 모자라면 앞 회차부터 채우고, 못 산 회차는 시작하지 않은 것으로 둔다', () => {
  const f = flatDays(4), seen = [], s = { entry: (t, i) => i ? null : { score: 0, split: 3 }, manage: (p, t, i) => { seen.push([p.fills, +p.units.toFixed(3)]); return i === 1 ? { buy: 2 } : null; }, still: () => false };
  A.simulate([mk('k', 'KRW', f, f)], fx, s, { weight: 180, fee: 0 }); assert.deepStrictEqual(seen, [[1, 1], [2, 1.667], [2, 1.667]]);   // 회당 60, 현금 40
});


// ── 최소 매수금액 ──
const two = (o, more = {}) => { const f = flatDays(6), a = mk('a', 'KRW', f, f), b = mk('b', 'KRW', f, f);     // a 가 먼저 사고 남은 현금으로 b 를 산다
  return A.simulate([a, b], fx, { entry: (t, i) => i ? null : { score: t.id === 'a' ? -2 : -1, split: 1 }, manage: (p, t, i) => t.id === 'a' && i === 2 && more.sell ? { sell: 1, why: 'x' } : null, still: () => true }, { fee: 0, ...o }); };
const bought = r => r.fills.filter(q => q.id === 'b').map(q => +q.amt.toFixed(6));
test('최소 매수금액은 기본이 예정 금액의 1%이고, 비율 · 고정금액 · 0(제한 없음)으로 바꿀 수 있다', () => {
  const w = { weight: 99.4 };                                               // b 는 99.4 중 0.6만 살 수 있다
  assert.deepStrictEqual(A.OPTIONS.min, { type: 'pct', value: 1 });
  assert.deepStrictEqual(bought(two(w)), []); assert.deepStrictEqual(bought(two({ ...w, min: { type: 'pct', value: .5 } })), [.6]); assert.deepStrictEqual(bought(two({ ...w, min: { type: 'pct', value: 0 } })), [.6]);
  assert.deepStrictEqual(bought(two({ ...w, min: { type: 'krw', value: .7 } })), []); assert.deepStrictEqual(bought(two({ ...w, min: { type: 'krw', value: .6 } })), [.6]);
  assert.deepStrictEqual(bought(two({ ...w, min: { type: 'krw', value: 0 } })), [.6]);
  for (const k of [{ type: 'pct', value: -1 }, { type: 'pct', value: 101 }, { type: 'krw', value: NaN }, { type: 'x', value: 1 }]) assert.throws(() => two({ min: k }), /최소 매수금액/);
});
test('제한을 풀어도 현금이 없으면 사지 않고 자리도 차지하지 않는다', () => {
  const r = two({ weight: 100, min: { type: 'pct', value: 0 } }); assert.deepStrictEqual(bought(r), []); assert(r.open.length === 1); assert.deepStrictEqual(r.missed.map(q => [q.id, q.why, q.got]), [['b', '현금 부족', 0]]);
});
test('고정금액은 모자란 현금뿐 아니라 예정 금액이 작은 주문에도 적용하고, 시작 금액과 같은 단위로 본다', () => {
  assert.strictEqual(two({ weight: 10, min: { type: 'krw', value: 11 } }).fills.length, 0); assert.strictEqual(two({ weight: 10, min: { type: 'krw', value: 10 } }).fills.length, 2);
  assert.strictEqual(two({ start: 1e6, weight: 10, min: { type: 'krw', value: 50000 } }).fills.length, 2);
});
test('못 샀거나 덜 산 주문마다 이유와 잔여 금액을 남긴다', () => {
  const r = two({ weight: 60 }), m = r.missed[0]; assert.deepStrictEqual([m.d, m.id, m.why, m.want, m.got, m.rest], [day(1), 'b', '현금 부족', 60, 40, 20]);
  const o = r.open.find(q => q.id === 'b'); near(o.rest, 20); assert.strictEqual(o.restWhy, '현금 부족'); assert.strictEqual(r.open.find(q => q.id === 'a').restWhy, null);
  const s = two({ weight: 99.4 }).missed[0]; assert.strictEqual(s.why, '최소 매수금액 미만'); near(s.got, 0); near(s.rest, 99.4);
  assert.deepStrictEqual(two({ maxPos: 1 }).missed.map(q => [q.id, q.why]), [['b', '종목 한도']]);
  for (const q of [...r.missed, s]) near(q.want, q.got + q.rest);
});
test('잔여분도 최소 매수금액을 지키고, 현금이 충분해지면 산다. 조건이 깨져 있으면 이유가 조건 대기다', () => {
  assert.deepStrictEqual(bought(two({ weight: 60 }, { sell: true })), [40, 20]); assert.deepStrictEqual(bought(two({ weight: 60, min: { type: 'krw', value: 25 } }, { sell: true })), [40]);
  const f = flatDays(4), r = A.simulate(['a', 'b'].map(k => mk(k, 'KRW', f, f)), fx, { entry: (t, i) => i ? null : { score: t.id === 'a' ? -2 : -1, split: 1 }, manage: () => null, still: () => false }, { weight: 60, fee: 0 }); assert.strictEqual(r.open.find(q => q.id === 'b').restWhy, '매수 조건 대기');
});

// ── 거래 정지와 상장폐지 ──
const stop = (n, from, to) => ({ v: [...Array(n)].map((_, i) => i >= from && i < to ? 0 : 100) });
test('거래가 멈춘 동안 매도는 재개될 때까지 기다리고, 매수는 5거래일이 지나면 취소한다', () => {
  const n = 14, f = flatDays(n), k = mk('k', 'KRW', f, f), a = mk('a', 'KRW', f, f, stop(n, 3, 10)), b = mk('b', 'KRW', f, f, stop(n, 3, 10)), c = mk('c', 'KRW', f, f, stop(n, 3, 6));
  const s = { entry: (t, i) => t.id === 'k' ? null : t.id === 'a' ? (i ? null : { score: 0, split: 1 }) : i === 2 ? { score: 0, split: 1 } : null, manage: (p, t, i) => t.id === 'a' && i === 2 ? { sell: 1, why: 'x' } : null };
  const r = A.simulate([k, a, b, c], fx, s, { fee: 0 }); assert.deepStrictEqual(r.fills.map(q => [q.d, q.id, q.side]), [[day(1), 'a', 'buy'], [day(6), 'c', 'buy'], [day(10), 'a', 'sell']]);
  assert.deepStrictEqual(r.missed.map(q => [q.d, q.id, q.why]), [[day(7), 'b', '거래 정지']]); assert.deepStrictEqual(r.halts, [{ id: 'a', d: day(7) }]); assert.strictEqual(r.stuck, 0);
});
test('보유 중 거래가 끝까지 멈추면 마지막 종가로 평가하고, 자리를 차지한 채 정지 비중을 알린다', () => {
  const n = 12, f = flatDays(n), up = f.map((x, i) => i < 3 ? 10 : 20), k = mk('k', 'KRW', f, f), a = mk('a', 'KRW', up, up, stop(n, 4, n)), s = { entry: (t, i) => (t.id === 'a' ? i === 0 : i >= 5) ? { score: 0, split: 1 } : null, manage: () => null };
  const r = A.simulate([k, a], fx, s, { weight: 50, maxPos: 1, fee: 0 }), o = r.open[0]; assert(r.open.length === 1 && o.id === 'a' && o.halted); near(o.value, 100); near(r.curve.at(-1)[1], 150); near(r.stuck, 100 / 150 * 100); assert(r.full > 0);
  const early = A.simulate([k, a], fx, s, { weight: 50, maxPos: 1, fee: 0, to: day(5) }); assert(!early.open[0].halted); assert.deepStrictEqual(early.curve, r.curve.slice(0, 6));       // 멈출 것을 미리 알지 못한다
});
test('취소된 주문 뒤에 거래가 재개되면 정지 일수를 처음부터 센다', () => {
  const n = 16, f = flatDays(n), v = f.map((_, i) => i >= 1 && i < 8 || i === 10 ? 0 : 100), r = A.simulate([mk('k', 'KRW', f, f), mk('b', 'KRW', f, f, { v })], fx, { entry: (t, i) => t.id === 'b' && [0, 2].includes(i) ? { score: 0, split: 1 } : null, manage: () => null });
  assert.deepStrictEqual([r.missed.map(q => q.why), r.fills.map(q => q.d)], [['거래 정지'], [day(11)]]);
});
test('상장폐지 · 현금 합병은 확정된 날 받은 금액으로 정리한다', () => {
  const n = 8, f = flatDays(n), k = mk('k', 'KRW', f, f), go = px => A.simulate([k, mk('a', 'KRW', f.slice(0, 3), f.slice(0, 3), { end: { d: day(5), px } })], fx, script({ a: { 0: { in: {} } } }), { weight: 50, fee: 0 });
  for (const [px, cash] of [[0, 50], [12, 110]]) { const r = go(px); near(r.cash, cash); assert(r.open.length === 0 && r.stuck === 0); const t = r.trades[0]; assert.deepStrictEqual([t.out, t.why, t.hold], [day(5), '상장폐지', 1]); near(at(r, 4), 100); near(at(r, 5), cash); near(total(r), cash); assert(Number.isFinite(t.ret)); }
});
test('보유 비교도 중간에 멈추거나 상장폐지된 종목을 처리하고, 사지 못한 종목은 skipped 에 적는다', () => {
  const n = 12, f = flatDays(n), k = mk('k', 'KRW', f, f), a = mk('a', 'KRW', f, f, stop(n, 4, n)), b = mk('b', 'KRW', f.slice(0, 3), f.slice(0, 3), { end: { d: day(6), px: 0 } }), r = A.hold([k, a, b], fx, { fee: 0 });
  near(r.curve.at(-1)[1], 200 / 3); near(r.stuck, 50); assert.deepStrictEqual(r.skipped, []); assert.strictEqual(r.trades[0].id, 'b');
  const w = A.hold([k, mk('z', 'KRW', f, f, { d: f.map((_, i) => i ? day(i + 20) : day(0)), ...stop(n, 0, 1) })], fx, { fee: 0 }); assert.deepStrictEqual(w.skipped, ['z']);
  const y = A.hold([k, mk('y', 'KRW', f, f, stop(n, 2, 9))], fx, { fee: 0, from: day(2) }); assert.deepStrictEqual([y.skipped, y.missed.map(q => q.why)], [['y'], ['거래 정지']]);       // 첫날부터 멈춰 있어 끝내 사지 못했다
});

// ── 매도 먼저, 새 매수는 그다음 ──
test('같은 날 매도와 새 매수가 겹치면 판 돈과 빈자리로 산다', () => {
  const f = flatDays(5), a = mk('a', 'KRW', f, f), b = mk('b', 'KRW', f, f), s = script({ a: { 0: { in: {} }, 1: { do: { sell: 1, why: 'x' } } }, b: { 1: { in: {} } } });
  const r = A.simulate([a, b], fx, s, { weight: 100, maxPos: 1, fee: 0 }); assert.deepStrictEqual(r.fills.map(q => [q.d, q.id, q.side]), [[day(1), 'a', 'buy'], [day(2), 'a', 'sell'], [day(2), 'b', 'buy']]);
});
test('시장 순서: 국내에서 판 돈은 같은 날 미국장에서, 미국에서 판 돈은 다음 국내장에서 쓴다', () => {
  const f = flatDays(6), k = mk('k', 'KRW', f, f), u = mk('u', 'USD', f, f), one = { weight: 100, maxPos: 1, fee: 0 };
  const go = (x, y) => A.simulate([k, u], fx, { entry: (t, i) => t.id === x && !i || t.id === y && i >= 1 && i < 4 ? { score: 0, split: 1 } : null, manage: (p, t, i) => t.id === x && i === 1 ? { sell: 1, why: 'x' } : null }, one).fills.slice(1, 3).map(q => [q.d, q.id, q.side]);
  assert.deepStrictEqual(go('k', 'u'), [[day(2), 'k', 'sell'], [day(2), 'u', 'buy']]); assert.deepStrictEqual(go('u', 'k'), [[day(2), 'u', 'sell'], [day(3), 'k', 'buy']]);
});
test('매도할 종목이 거래되지 않으면 빈자리가 생기지 않는다', () => {
  const f = flatDays(5), a = mk('a', 'KRW', f, f, { v: [1, 1, 0, 1, 1] }), b = mk('b', 'KRW', f, f), s = script({ a: { 0: { in: {} }, 1: { do: { sell: 1, why: 'x' } } }, b: { 1: { in: {} }, 2: { in: {} } } });
  assert.deepStrictEqual(A.simulate([a, b], fx, s, { maxPos: 1 }).fills.map(q => [q.d, q.id, q.side]), [[day(1), 'a', 'buy'], [day(3), 'a', 'sell'], [day(3), 'b', 'buy']]);
});

// ── 배당 ──
test('배당락일에는 미수배당금, 지급일부터 현금이다. 그 전에는 매수에 쓸 수 없다', () => {
  const f = flatDays(6), a = mk('a', 'KRW', f, f, { div: { [day(2)]: 5 }, pay: { [day(2)]: day(4) } }), b = mk('b', 'KRW', f, f);
  const s = { entry: (t, i) => t.id === 'a' ? (i ? null : { score: 0, split: 1 }) : i >= 1 ? { score: 0, split: 1 } : null, manage: () => null, still: () => false };
  const r = A.simulate([a, b], fx, s, { weight: 100, fee: 0 }); near(at(r, 2), 150); near(at(r, 3), 150);
  assert.deepStrictEqual(r.fills.map(q => [q.d, q.id, Math.round(q.amt)]), [[day(1), 'a', 100], [day(4), 'b', 50]]); assert(r.divEst === 0); near(r.divs, 50);
});
test('배당락일 시가에 팔아도 배당을 받고, 그날 사면 받지 못한다', () => {
  const f = flatDays(6), more = { div: { [day(2)]: 5 }, pay: { [day(2)]: day(4) } }, a = mk('a', 'KRW', f, f, more), b = mk('b', 'KRW', f, f, more);
  const r = A.simulate([a, b], fx, script({ a: { 0: { in: {} }, 1: { do: { sell: 1, why: 'x' } } }, b: { 1: { in: {} } } }), { fee: 0 });
  near(r.trades[0].div, 5); near(r.trades[0].pnl, 5); near(r.open[0].div, 0); near(total(r), r.curve.at(-1)[1]);
});
test('배당락일과 지급일이 같으면 그날 시가부터 현금으로 쓴다', () => {
  for (const ccy of ['KRW', 'USD']) {
    const f = flatDays(5), a = mk('a', ccy, f, f, { div: { [day(2)]: 5 }, pay: { [day(2)]: day(2) } }), b = mk('b', ccy, f, f), g = { d: ['2019-12-31', ...fx.d], c: Array(7).fill(1000) };
    const r = A.simulate([a, b], g, { entry: (t, i) => t.id === 'a' ? (i ? null : { score: 0, split: 1 }) : i === 1 ? { score: 0, split: 1 } : null, manage: () => null, still: () => false }, { weight: 100, fee: 0 });
    assert.deepStrictEqual(r.fills.map(q => [q.d, q.id, Math.round(q.amt)]), [[day(1), 'a', 100], [day(2), 'b', 50]]); assert(r.due.length === 0 && r.divEst === 0); near(total(r), r.curve.at(-1)[1]);
  }
});
test('거래가 멈춘 동안에도 배당락일에 미수배당금을 적고 지급일에 현금으로 받는다', () => {
  const f = flatDays(8), a = mk('a', 'KRW', f, f, { v: [1, 1, 0, 0, 0, 0, 1, 1], div: { [day(3)]: 5 }, pay: { [day(3)]: day(4) } }), go = to => A.simulate([a, mk('k', 'KRW', f, f)], fx, script({ a: { 0: { in: {} } } }), { weight: 100, fee: 0, to });
  const r = go(day(7)); assert.deepStrictEqual([2, 3, 4, 7].map(i => Math.round(at(r, i))), [100, 150, 150, 150]); near(r.cash, 50); assert(r.due.length === 0 && r.divN === 1);
  assert.deepStrictEqual([go(day(3)).cash, go(day(3)).due.length, go(day(4)).cash], [0, 1, 50]);      // 3일에는 미수, 4일에 현금
});
test('거래 정지 뒤 상장폐지돼도 그 전에 확정된 배당은 받는다. 폐지일 뒤의 배당은 없다', () => {
  const f = flatDays(9), a = mk('a', 'KRW', f.slice(0, 2), f.slice(0, 2), { div: { [day(3)]: 1, [day(6)]: 9 }, pay: { [day(3)]: day(7) }, end: { d: day(5), px: 0 } });
  const r = A.simulate([a, mk('k', 'KRW', f, f)], fx, script({ a: { 0: { in: {} } } }), { weight: 100, fee: 0 });
  assert.deepStrictEqual([4, 5, 6, 7].map(i => Math.round(at(r, i))), [110, 10, 10, 10]); near(r.cash, 10); near(r.trades[0].div, 10); near(r.trades[0].pnl, -90); near(total(r), 10);
});
test('추정 비율은 실제 지급일을 아는 배당과 섞였을 때도 금액과 건수로 나온다. 지급일이 배당락일보다 이르면 추정으로 본다', () => {
  const f = flatDays(6), r = A.simulate([mk('a', 'KRW', f, f, { div: { [day(2)]: 3, [day(3)]: 1 }, pay: { [day(2)]: day(4), [day(3)]: day(1) } })], fx, script({ a: { 0: { in: {} } } }), { fee: 0 });
  near(r.divEst, 25); assert(r.divN === 2 && r.divEstN === 1); near(r.divs, 4);
});
test('실제 지급일 파일의 날짜는 배당락일 자료에 있고 배당락일보다 이르지 않다', () => {
  const P = require('../data/history/PAYDATES.json'); for (const id in P.pay) { const t = read(id); assert(P.src[id], id + ' 출처 없음'); for (const ex in P.pay[id]) { assert(t.div[ex], `${id} ${ex}`); assert(t.pay[ex] >= ex && t.pay[ex] === P.pay[id][ex]); } }
});
test('달러 배당은 지급일 전날까지 확정된 환율로 바뀌고, 그 차이는 divFx 에 남는다', () => {
  const f = flatDays(6), r = A.simulate([mk('u', 'USD', f, f, { div: { [day(2)]: 1 }, pay: { [day(2)]: day(4) } })], fx, script({ u: { 0: { in: {} } } }), { weight: 100, fee: 0 });
  near(r.open[0].div, 100 / 10000 * 1000); near(r.cash, 100 / 10000 * 1200); near(r.divFx, r.cash - r.open[0].div); near(total(r), r.curve.at(-1)[1]);
});
test('같은 날짜에 지급된 달러 배당은 그날 국내장에서는 쓸 수 없고 미국장부터 쓴다', () => {
  const f = flatDays(6), u = mk('u', 'USD', f, f, { div: { [day(2)]: 5 }, pay: { [day(2)]: day(3) } }), k = mk('k', 'KRW', f, f), g = { d: fx.d, c: fx.c.map(() => 1000) };
  const s = { entry: (t, i) => t.id === 'u' ? (i ? null : { score: 0, split: 1 }) : i >= 1 ? { score: 0, split: 1 } : null, manage: () => null, still: () => false };
  assert.deepStrictEqual(A.simulate([u, k], g, s, { weight: 100, fee: 0 }).fills.map(q => [q.d, q.id]), [[day(1), 'u'], [day(4), 'k']]);
});
test('지급일 자료가 없으면 늦은 쪽으로 어림하고 근사임을 표시한다', () => {
  const t = c => ({ ccy: c, pay: {} }); assert.deepStrictEqual(A.payDay(t('KRW'), '2021-12-29').est, true); assert(A.payDay(t('KRW'), '2021-12-29').pay > '2022-04-20' && A.payDay(t('KRW'), '2021-03-30').pay < '2021-06-01');
  assert.deepStrictEqual(A.payDay({ ccy: 'USD', pay: { '2021-03-01': '2021-03-15' } }, '2021-03-01'), { pay: '2021-03-15', est: false });
  const f = flatDays(6), r = A.simulate([mk('k', 'KRW', f, f, { div: { [day(2)]: 1 } })], fx, script({ k: { 0: { in: {} } } }), { fee: 0 }); near(r.divEst, 100); assert(r.due.length === 1 && r.due[0].est); near(r.curve.at(-1)[1], 101);
});

// ── sell, 자료 정리 ──
test('부분 매도 뒤 남은 원가가 줄고, 손익이 실현과 미실현으로 나뉜다', () => {
  const t = mk('g', 'KRW', [10, 10, 10, 20, 30, 30], [10, 10, 10, 20, 30, 30]), seen = [], s = script({ g: { 0: { in: {} }, 2: { do: { sell: .25, why: 'x' } } } }), m = s.manage;
  s.manage = (p, t, i) => { seen.push([p.cost, p.basis, p.real].map(v => +v.toFixed(6))); return m(p, t, i); };
  const r = A.simulate([t], fx, s, { fee: 0, weight: 40 }), o = r.open[0], q = A.report(r, () => null);
  assert.deepStrictEqual(seen, [[40, 40, 0], [40, 40, 0], [30, 30, 10], [30, 30, 10], [30, 30, 10]]);
  near(o.real, 10); near(o.unreal, 60); near(o.pnl, 70); near(q.real, 10); near(q.unreal, 60); near(q.real + q.div + q.unreal + q.divFx, r.total);
});
test('나눠 팔고 다시 사면 회차와 평단이 남은 수량을 따라간다', () => {
  const f = [10, 10, 20, 30, 30, 30], t = mk('g', 'KRW', f, f), seen = [], s = script({ g: { 0: { in: { split: 2 } }, 1: { do: { buy: 1 } }, 2: { do: { sell: .5 } }, 3: { do: { buy: 1 } } } }), m = s.manage;
  s.manage = (p, t, i) => { seen.push([p.units, +p.avg.toFixed(4), p.lastPx, p.fills]); return m(p, t, i); };
  A.simulate([t], fx, s, { fee: 0, weight: 60 }); const last = [2, +((2.25 * 40 / 3 + 30) / 3.25).toFixed(4), 30, 3];       // 회당 30: 10원에 3주, 20원에 1.5주
  assert.deepStrictEqual(seen, [[1, 10, 10, 1], [2, 13.3333, 20, 2], [1, 13.3333, 20, 2], last, last]);
});
test('거래량 0인 날에는 체결하지 않고 다음 거래일로 넘긴다. since 이전은 뺀다', () => {
  const r = A.simulate([mk('k', 'KRW', [10, 10, 12, 12], [10, 10, 12, 12], { v: [1, 0, 1, 1] })], fx, script({ k: { 0: { in: {} } } }));
  assert.deepStrictEqual(r.fills.map(f => [f.d, f.px]), [[day(2), 12]]); assert.strictEqual(mk('s', 'KRW', [1, 2], [1, 2], { since: day(1) }).d.length, 1);
});

// ── report ──
const rep = (curve, trades = [], start = 100) => A.report({ start, curve, open: [], divFx: 0, trades: trades.map((q, i) => ({ id: 't' + i, cost: 10, real: q[0], div: 0, pnl: q[0], ret: q[1] })) }, d => d < '2021' ? '상승' : '하락');
test('연도별 · 장세별 수익은 시작 금액에서 출발한다', () => {
  for (const k of [1, 1e6]) { const q = rep([['2020-12-30', 110 * k], ['2020-12-31', 99 * k], ['2021-01-04', 104.5 * k], ['2021-01-05', 121 * k]], [], 100 * k); near(q.year[2020], -1); near(q.year[2021], (121 / 99 - 1) * 100); near(q.state['상승'].ret, -1); assert(q.state['하락'].days === 2); }
});
test('본전 매매는 이긴 쪽에도 진 쪽에도 넣지 않는다. 손익비와 Profit Factor 는 다른 값이다', () => {
  const q = rep([[day(0), 100]], [[4, 10], [2, 30], [-1, -5], [0, 0], [1e-12, 1e-11]]);
  assert.deepStrictEqual([q.wins, q.losses, q.even], [2, 1, 2]); near(q.payoff, 20 / 5); near(q.pf, 6 / 1);
  const w = rep([[day(0), 100]], [[4, 10]]); assert(w.payoff === null && w.pf === null);
  const f = flatDays(4), r = A.simulate([mk('k', 'KRW', f, f)], fx, script({ k: { 0: { in: {} }, 1: { do: { sell: 1, why: 'x' } } } }), { fee: 0 }); assert(r.n === 1 && r.win === 0 && A.report(r, () => null).even === 1);
});
test('회복 기간은 고점을 만든 날부터 다시 넘은 날까지다. 못 넘었으면 미회복이다', () => {
  const c = v => v.map((x, i) => [day(i), x]);
  assert.deepStrictEqual(rep(c([100, 110, 90, 95, 110, 111])).under, { days: 3, from: day(1), to: day(4), ended: true }); assert.strictEqual(rep(c([100, 110, 90, 95, 110, 111])).now, null);
  const q = rep(c([100, 110, 90, 110, 105, 104, 103])); assert.deepStrictEqual(q.under, { days: 3, from: day(3), to: day(6), ended: false }); assert.deepStrictEqual(q.now, q.under);
  const z = rep(c([110, 90, 91, 92, 111, 100])); assert(z.under.days === 4 && z.under.ended && z.now.days === 1 && !z.now.ended);       // 가장 긴 기간은 회복했지만 지금은 고점 아래
  assert.deepStrictEqual(rep(c([100, 101, 102])).under, { days: 0, from: null, to: null, ended: true }); assert(rep(c([90, 95])).under.ended === false);   // 첫날부터 시작 금액 아래
});

// ── hold ──
test('보유는 첫 거래일 시가에 사고 현금을 남기지 않는다', () => {
  const t = mk('k', 'KRW', [8, 10, 10], [10, 10, 12]), u = mk('u', 'USD', [5, 5, 5, 5], [5, 5, 5, 10]), late = mk('n', 'USD', [1, 1], [1, 1], { d: [day(2), day(3)] }), f0 = { d: ['2019-12-31', ...fx.d], c: [1000, ...fx.c] };
  const r = A.hold([t, u, late], f0, { from: '2019-12-25' }); assert.deepStrictEqual(r.fills.map(q => [q.d, q.id, q.px]), [[day(0), 'k', 8], [day(0), 'u', 5]]);
  near(r.cash, 0); assert(r.short === 0); assert.deepStrictEqual(r.skipped, ['n']); near(r.open[0].cost, 50); near(r.open[1].cost, 50);
  assert.deepStrictEqual(A.hold([t, u, late], f0).fills, r.fills); assert.strictEqual(A.hold([t], f0, { from: day(1) }).fills[0].px, 10);          // 시작일을 안 주면 가장 이른 거래일
});
test('대상이 없으면 오류나 NaN 대신 빈 결과를 낸다', () => {
  for (const r of [A.hold([], fx), A.hold([mk('k', 'KRW', [1], [1])], fx, { from: '2030-01-01' })]) { assert(r.curve.length === 0 && r.total === null && r.cagr === null && r.mdd === null && r.used === null && r.start === 100); const q = A.report(r, () => null); assert(q.under.days === 0 && q.real === 0 && q.now === null); }
});

// ── engine.js: 기존 체결 방식 ──
test('기존 방식: 국내 종목의 시장 조건은 전날 미국 종가를 쓴다', () => {
  const n = 160, up = [...Array(n)].map((_, i) => 100 + i), d = up.map((_, i) => day(i)), v = up.map(() => 1), dip = up.map((x, i) => i === 150 ? x - 4 : x), g = (id, ccy, c) => ({ id, name: id, ccy, d, h: c, l: c, c, v });
  const spy = g('SPYM', 'USD', up.map((x, i) => i === 150 ? 1 : x)), R = { ...E.DEFAULTS, split: 1 }, first = ccy => E.backtest([spy, g('t', ccy, dip)], 'SPYM', R).trades.concat(E.runOne(g('t', ccy, dip), E.indicators(g('t', ccy, dip)), E.gateMap(spy), R, 120).open || []).filter(q => q.in === d[150]).length;
  assert(first('USD') === 0 && first('KRW') >= 1);
});
test('기존 방식: 시장 시세나 대상 종목이 없을 때, 본전 매매, 같은 시각 기록', () => {
  const g = { id: 'a', name: 'a', d: [day(0)], h: [1], l: [1], c: [1], v: [1] }; assert.throws(() => E.backtest([g], 'SPYM', E.DEFAULTS), /시세가 없습니다/);
  const r = E.backtest([g], 'SPYM', { ...E.DEFAULTS, gate: false }); assert(r.n === 0 && r.hold === 0 && r.total === 0);
  const same = [{ side: 'buy', qty: 1, px: 10, date: day(0) }, { side: 'sell', qty: 1, px: 12, date: day(0) }]; near(E.position(same).real, 2); assert(!E.position(same).bad);
});

test('매매 기록: 같은 회차를 나눠 사면 한 번으로 세고 잔여 금액과 이유를 보여준다. 옛 기록은 그대로다', () => {
  const b = (px, qty, more = {}) => ({ side: 'buy', px, qty, date: day(0), ...more }), p = E.position([b(10, 6, { k: 0, want: 100, miss: '현금 부족' }), b(10, 1, { k: 0, date: day(1), miss: '1주 미만' })]);
  assert(p.buys === 1 && p.qty === 7); assert.deepStrictEqual(p.rounds, [{ k: 0, amt: 70, want: 100, why: '1주 미만', rest: 30 }]);
  assert.strictEqual(E.position([b(10, 6, { k: 0, want: 100 }), { side: 'sell', px: 11, qty: 2, date: day(1) }]).rounds[0].rest, 0);
  assert.strictEqual(E.position([b(1, 50, { k: 0, want: 100000, fx: 1000 })]).rounds[0].rest, 50000);
  const old = E.position([b(10, 1), b(9, 1, { date: day(1) })]); assert(old.buys === 2 && old.rounds.every(q => q.rest === 0)); assert.strictEqual(E.position([b(10, 1), b(9, 1, { date: day(1), k: 1, want: 20 })]).buys, 2);
});

// ── 전략 C ──
test('전략 C 의 매도 · 추가 매수 판단과 덜 산 금액의 조건', () => {
  const R = { ...E.DEFAULTS }, t = mk('m', 'USD', [1], [1]), s = A.strategyC(R, t), T = (c, ma) => ({ c: [c], x: { m: { 20: [ma] } } });
  const p = { avg: 100, first: 100, stop: 10, step: 4, split: 3, fills: 1, took: 0 };
  assert.deepStrictEqual(s.manage(p, T(97, 0), 0), null);
  assert.deepStrictEqual(s.manage(p, T(96, 0), 0), { buy: 1 });
  assert.deepStrictEqual(s.manage(p, T(91, 0), 0), { buy: 2 });
  assert.deepStrictEqual(s.manage(p, T(90, 0), 0), { sell: 1, why: '손절' });
  assert.deepStrictEqual(s.manage(p, T(105, 0), 0), { sell: 1 / 3, took: 1, why: '익절' });
  assert.deepStrictEqual(s.manage(p, T(111, 0), 0), { sell: 2 / 3, took: 2, why: '익절' });
  assert.deepStrictEqual(s.manage({ ...p, took: 1 }, T(96, 0), 0), null);
  assert.deepStrictEqual(s.manage({ ...p, took: 1 }, T(101, 102), 0), { sell: 1, why: '20일선 이탈' });
  assert(s.still(p, T(96, 0), 0, 1) && !s.still(p, T(97, 0), 0, 1) && !s.still(p, T(96, 0), 0, 2) && s.still(p, T(92, 0), 0, 2));
});
test('시장 조건: 마지막 날 미국이 급락하면 미국 종목은 그날, 국내 종목은 다음 판단부터 막힌다', () => {
  const n = 90, up = [...Array(n)].map((_, i) => 100 + i), drop = [...up.slice(0, -1), 50], dip = [...up.slice(0, -1), up[n - 2] - 3];
  const s = A.strategyC({ ...E.DEFAULTS }, mk('SPYM', 'USD', drop, drop)), us = mk('u', 'USD', dip, dip), kr = mk('k', 'KRW', dip, dip);
  assert.strictEqual(s.entry(us, n - 1), null); assert(s.entry(kr, n - 1).score < 0);
});

// ── 실제 자료 ──
test('뒤를 잘라도 그 전 결과가 같다(미래 참조 없음). 손익 합계와 최대 종목 수도 맞다', () => {
  const raw = ids.map(read), FX = bars(), O = { from: '2016-01-01', to: '2022-12-31' };
  const cut = (f, d) => { const n = f.d.filter(x => x <= d).length, g = { ...f }; for (const k of ['d', 'o', 'h', 'l', 'c', 'a', 'v']) if (f[k]) g[k] = f[k].slice(0, n); return g; };
  const run = end => { const l = raw.map(f => cut(f, end)).filter(f => f.d.length).map(A.prep); return A.simulate(l.filter(t => t.sector !== '레버리지' && t.id !== 'SPY'), rates({ d: FX.d.filter(x => x <= end), c: FX.c.slice(0, FX.d.filter(x => x <= end).length) }), A.strategyC(E.DEFAULTS, l.find(t => t.id === 'SPYM')), O); };
  const full = run('2022-12-31');
  // 환율은 변환 전의 원본 봉을 자른다. 봉이 빠진 날의 앞뒤도 본다. 자른 날의 하루 끝 평가는 다음 봉이 와야 정해지므로 그 전날까지 비교한다
  for (const end of ['2017-07-10', '2017-07-11', '2017-07-12', '2017-11-15', '2017-11-16', '2018-02-05', '2019-05-21', '2019-05-22', '2020-03-12', '2021-11-19']) {
    const part = run(end), n = part.curve.length - 1;
    assert.deepStrictEqual(part.curve.slice(0, n), full.curve.slice(0, n)); assert.deepStrictEqual(part.fills, full.fills.slice(0, part.fills.length)); assert(part.fills.length > 50 && part.fills.length === full.fills.filter(f => f.d <= end).length);
  }
  near(full.curve.at(-1)[1], total(full), 1e-9); const q = A.report(full, () => null); near(q.real + q.div + q.unreal + q.divFx, full.total, 1e-9);
  let n = 0, most = 0; const held = {}; for (const f of full.fills) { held[f.id] ??= 0; if (f.side === 'buy' && !held[f.id]) { held[f.id] = 1; n++; } else if (f.side === 'sell' && full.trades.some(q => q.id === f.id && q.out === f.d)) { held[f.id] = 0; n--; } most = Math.max(most, n); }
  assert(most <= 10, `최대 ${most}종목`);
});
// 실제 자료를 end 까지만 남겨 전략 C 를 돌린다
const real = (end, o = {}, order = l => l) => {
  const cut = f => { const n = f.d.filter(x => x <= end).length, g = { ...f }; for (const k of ['d', 'o', 'h', 'l', 'c', 'v']) g[k] = f[k].slice(0, n); return g; };
  const files = ids.map(read).map(cut).filter(f => f.d.length), l = files.map(A.prep), b = bars(), n = b.d.filter(x => x <= (o.valueFx === 'prev' || end < '2022' ? end : '2023-01-02')).length;
  return A.simulate(order(l.filter(t => t.sector !== '레버리지' && t.id !== 'SPY')), rates({ d: b.d.slice(0, n), c: b.c.slice(0, n) }), A.strategyC(E.DEFAULTS, l.find(t => t.id === 'SPYM')), { from: '2016-01-01', to: '2022-12-31', calendar: calendar(files), ...o });
};
let whole = null; const cutSame = end => { whole ??= real('2022-12-31'); const p = real(end); assert(p.fills.length > 50); assert.deepStrictEqual(p.fills, whole.fills.filter(f => f.d <= end)); };
// ── GPT 5차 검토의 추가 시험 14개 ──  12번(수집 뒤 지급일 보존)은 history_test.py 에 있다
const wk = i => new Date(Date.UTC(2021, 0, 4) + i * 864e5).toISOString().slice(0, 10);       // 0 = 월요일
const on = (id, ccy, ds, px, more = {}) => mk(id, ccy, px, px, { d: ds.map(wk), v: ds.map(() => 100), ...more });
const buyAt = (days, w = {}) => ({ entry: (t, i) => days.includes(t.d[i]) && (!w.only || w.only.includes(t.id)) ? { score: 0, split: 1 } : null, manage: () => null, still: () => true });
test('추가 1. 화요일 환율 봉이 빠져도 화요일 시가에 수요일 봉의 값을 쓰지 않는다', () => {
  const b = { d: [wk(-3), wk(0), wk(2), wk(3)], c: [1200, 1300, 1400, 1500] }, q = A.fxDaily(b), r = A.fxTable(q);
  assert.strictEqual(r(wk(1), true), 1300); assert.strictEqual(r(wk(2), true), 1400);          // 화요일 시가에는 월요일 봉까지, 수요일 시가에는 수요일 봉(화요일 끝 값)까지
  const go = z => A.simulate([on('u', 'USD', [0, 1, 2], [10, 10, 10])], A.fxDaily({ d: b.d, c: [1200, 1300, z, 1500] }), buyAt([wk(0)]), { fee: 0 }).cash; assert.strictEqual(go(1400), go(9999));
});
test('추가 2. 2017-07-11 부터의 주가와 환율을 지워도 그 전 체결이 같다', () => { cutSame('2017-07-10'); });
test('추가 3. 금요일 시가에는 월요일 봉의 환율을 쓰지 않는다. 월요일 시가부터 쓴다', () => {
  const go = (z, when) => { const s = on('u', 'USD', [3, 4, 7], [10, 10, 10]), g = A.fxDaily({ d: [wk(3), wk(4), wk(7), wk(8)], c: [1290, 1300, z, 1360] }), r = A.simulate([s], g, buyAt([when]), { fee: 0, weight: 10, from: wk(3) }); return A.fxTable(g)(r.fills[0].d, true); };
  assert.strictEqual(go(1350, wk(3)), 1300); assert.strictEqual(go(9999, wk(3)), 1300); assert.strictEqual(go(1350, wk(4)), 1350);
});
const ten = (o, more, s) => { const f = flatDays(8); return A.simulate([mk('a', 'KRW', f, f, { div: { [day(2)]: 1 }, ...more })], fx, s || script({ a: { 0: { in: {} } } }), { weight: 100, fee: 0, ...o }); };     // 10원에 10주
test('추가 4. 10주, 주당 1, 배당락일 = 지급일이면 그날 현금 +10, 미수 0', () => { const r = ten({ to: day(2) }, { pay: { [day(2)]: day(2) } }); near(r.cash, 10); assert.strictEqual(r.due.length, 0); });
test('추가 5. payNow 면 실제 지급일이 30일 뒤여도 배당락일에 현금 +10', () => {
  const m = { pay: { [day(2)]: day(32) } }, r = ten({ to: day(2), payNow: true }, m); near(r.cash, 10); assert.strictEqual(r.due.length, 0); const q = ten({ to: day(2) }, m); near(q.cash, 0); near(q.due[0].amt, 10);
});
test('추가 6. 예정 100만원, 현금 5000원: 기본 1%면 사지 않고, 최소 0이면 5000원어치 산다', () => {
  const f = flatDays(4), go = min => A.simulate(['a', 'b'].map(k => mk(k, 'KRW', f, f)), fx, { entry: (t, i) => i ? null : { score: t.id === 'a' ? -1 : 0, split: 1 }, manage: () => null }, { start: 1005000, weight: 1e8 / 1005000, fee: 0, ...(min && { min }) });
  const r = go(); assert.strictEqual(r.fills.length, 1); near(r.missed[0].want, 1e6); assert.strictEqual(r.missed[0].why, '최소 매수금액 미만'); near(r.cash, 5000); near(go({ type: 'pct', value: 0 }).fills[1].amt, 5000);
});
test('추가 7. 잔여 20만원과 새 회차 100만원에 현금 50만원이면 잔여부터 채우고 새 회차는 30만원, 잔여 70만원이다', () => {
  // a 가 먼저 사고 남은 80만원으로 b 의 1회차(100만원)를 산다. a 를 절반쯤 팔아 50만원이 생긴 날 b 의 2회차가 나온다
  const f = flatDays(6), seen = [], s = { entry: (t, i) => i ? null : { score: t.id === 'a' ? -1 : 0, split: t.id === 'a' ? 1 : 2 }, manage: (p, t, i) => { if (t.id === 'b') seen.push([p.fills, Math.round(p.units * 100) / 100, p.rest.map(q => [q.k, Math.round(q.amt)])]); return t.id === 'a' && i === 2 ? { sell: .25, why: 'x' } : t.id === 'b' && i === 2 ? { buy: 1 } : null; }, still: () => true };
  const r = A.simulate(['a', 'b'].map(k => mk(k, 'KRW', f, f)), fx, s, { start: 2800000, weight: 2e8 / 2800000, fee: 0, to: day(3) }); near(r.fills.at(-1).amt, 500000);
  assert.deepStrictEqual(seen, [[1, .8, [[0, 200000]]], [1, .8, [[0, 200000]]], [2, 1.3, [[1, 700000]]]]);
});
test('추가 8. 보유 비교에서 멈춘 종목이 기간이 끝난 뒤 재개되는지는 다른 종목의 투자금을 바꾸지 않는다', () => {
  const f = flatDays(14), go = v => A.hold([mk('a', 'KRW', f, f), mk('b', 'KRW', f, f, { v })], fx, { fee: 0, from: day(3), to: day(10) }), x = go(f.map((_, i) => i < 2 ? 1 : 0)), y = go(f.map((_, i) => i < 2 || i > 11 ? 1 : 0));
  assert.deepStrictEqual(x.fills, y.fills); assert.deepStrictEqual(x.curve, y.curve); near(x.fills[0].amt, 50); assert.deepStrictEqual([x.skipped, y.skipped], [['b'], ['b']]);
  const gone = A.hold([mk('a', 'KRW', f, f), mk('b', 'KRW', f.slice(0, 2), f.slice(0, 2), { end: { d: day(2), px: 1 } })], fx, { fee: 0, from: day(3) }); near(gone.fills[0].amt, 100);    // 시작 전에 이미 없어진 종목은 대상이 아니다
});
test('추가 9. 10종목 보유 중 3종목을 팔고 새 신호가 5개면 3개만 사고 10종목을 넘지 않는다', () => {
  const f = flatDays(6), L = [...Array(15)].map((_, k) => mk('t' + String(k).padStart(2, '0'), 'KRW', f, f)), n = t => +t.id.slice(1);
  const r = A.simulate(L, fx, { entry: (t, i) => n(t) < 10 ? (i ? null : { score: 0, split: 1 }) : i === 2 ? { score: 0, split: 1 } : null, manage: (p, t, i) => n(t) < 3 && i === 2 ? { sell: 1, why: 'x' } : null }, { weight: 10, fee: 0 });
  assert.deepStrictEqual(r.fills.filter(q => q.d === day(3)).map(q => [q.id, q.side]), [['t00', 'sell'], ['t01', 'sell'], ['t02', 'sell'], ['t10', 'buy'], ['t11', 'buy'], ['t12', 'buy']]); assert.strictEqual(r.open.length, 10); assert.deepStrictEqual(r.missed.map(q => q.id), ['t13', 't14']);
});
test('추가 10. 배당락 뒤 전부 팔고 20주를 다시 사도 처음 10주의 배당 10만 받는다', () => {
  const f = [10, 10, 10, 10, 5, 5, 5, 5], a = mk('a', 'KRW', f, f, { div: { [day(2)]: 1 }, pay: { [day(2)]: day(6) } });
  const r = A.simulate([a], fx, script({ a: { 0: { in: {} }, 2: { do: { sell: 1, why: 'x' } }, 3: { in: {} } } }), { weight: 100, fee: 0, to: day(7) });       // 3일에 팔고 4일에 5원에 다시 산다
  assert.deepStrictEqual(r.fills.map(q => [q.d, q.side, Math.round(q.amt / q.px)]), [[day(1), 'buy', 10], [day(3), 'sell', 10], [day(4), 'buy', 20]]); near(r.divs, 10); assert.strictEqual(r.divN, 1); near(r.trades[0].div, 10); near(r.open[0].div, 0); near(r.cash, 10 - (r.open[0].cost - 100));
});
test('추가 11. 휴장일이 다르면 열린 시장만 체결하고, 아직 팔지 못한 돈은 쓰지 않는다', () => {
  // 화요일(1)은 국내만, 수요일(2)은 미국만 연다. 월요일에 미국 매도와 국내 매수 신호가 함께 나온다
  const u = on('u', 'USD', [-4, -3, 0, 2, 3], flatDays(5)), k = on('k', 'KRW', [-4, -3, 0, 1, 3], flatDays(5)), g = { d: [-7, -6, -5, -4, -3, 0, 1, 2, 3].map(wk), c: Array(9).fill(1000) };
  const r = A.simulate([u, k], g, { entry: (t, i) => t.id === 'u' ? (i ? null : { score: 0, split: 1 }) : t.d[i] >= wk(0) ? { score: 0, split: 1 } : null, manage: (p, t, i) => t.id === 'u' && t.d[i] === wk(0) ? { sell: 1, why: 'x' } : null }, { weight: 100, fee: 0 });
  assert.deepStrictEqual(r.fills.map(q => [q.d, q.id, q.side]), [[wk(-3), 'u', 'buy'], [wk(2), 'u', 'sell'], [wk(3), 'k', 'buy']]); assert.deepStrictEqual(r.missed.map(q => [q.d, q.why]), [[wk(1), '현금 부족']]);
});
test('추가 13. 0, 음수, null, NaN, Infinity 환율로는 체결도 평가도 하지 않는다', () => {
  for (const bad of [0, -1300, null, undefined, NaN, Infinity, '1300']) {
    assert.deepStrictEqual(A.fxDaily({ d: [wk(0), wk(1), wk(2)], c: [1300, bad, 1310] }), { d: [wk(-3), wk(1)], c: [1300, 1310] });
    const r = A.fxTable({ d: [day(0), day(1), day(2)], c: [1000, bad, 1200] }); assert.deepStrictEqual([r(day(1)), r(day(2), true), r(day(2))], [1000, 1000, 1200]);
    assert.throws(() => A.fxTable({ d: [day(0)], c: [bad] })(day(1), true), /확정된 환율이 없습니다/); const f = flatDays(3), q = A.simulate([mk('u', 'USD', f, f)], { d: [day(-1), day(0), day(1), day(2)], c: [1000, bad, bad, bad] }, script({ u: { 0: { in: {} } } }), {}); assert(q.fills.length === 1 && Number.isFinite(q.total));
  }
});
test('추가 14. 점수가 같으면 입력 순서와 상관없이 종목 코드 순으로 산다. 추가 매수도 같다', () => {
  const f = flatDays(5), go = (ids, o, s) => A.simulate(ids.map(k => mk(k, 'KRW', f, f)), fx, s, { fee: 0, ...o }).fills.map(q => [q.d, q.id, Math.round(q.amt)]), one = { entry: () => ({ score: 0, split: 1 }), manage: () => null };
  assert.deepStrictEqual(go(['a', 'b'], { maxPos: 1 }, one), [[day(1), 'a', 10]]); assert.deepStrictEqual(go(['b', 'a'], { maxPos: 1 }, one), [[day(1), 'a', 10]]);
  const add = { entry: (t, i) => i ? null : { score: 0, split: 2 }, manage: (p, t, i) => i === 1 ? { buy: 1 } : null, still: () => false }; assert.deepStrictEqual(go(['a', 'b'], { weight: 60 }, add), go(['b', 'a'], { weight: 60 }, add));
});

// ── GPT 5차 지적의 회귀 시험 ──
test('전액을 잃어도 결과와 보고에 NaN 이나 Infinity 가 없다', () => {
  const f = flatDays(8), r = A.simulate([mk('a', 'KRW', f.slice(0, 3), f.slice(0, 3), { end: { d: day(3), px: 0 } }), mk('k', 'KRW', f, f)], fx, script({ a: { 0: { in: {} } }, k: { 4: { in: {} } } }), { weight: 100, fee: 0 }), q = A.report(r, () => '상승');
  const walk = (v, k) => { if (typeof v === 'number') assert(Number.isFinite(v), k); else if (v && typeof v === 'object') for (const x in v) walk(v[x], k + '.' + x); }; walk({ ...r, open: r.open }, 'r'); walk(q, 'q');
  near(r.total, -100); near(r.mdd, -100); near(r.cagr, -100); near(q.year[2020], -100); near(q.state['상승'].ret, -100); assert(r.used > 0 && r.stuck === 0 && r.n === 1);
});
test('시장 달력을 주면 종목이 하나뿐이어도 거래 정지를 센다. 휴장일은 세지 않는다', () => {
  const n = 14, f = flatDays(n), a = mk('a', 'KRW', f, f, stop(n, 2, 12)), s = script({ a: { 0: { in: {} } } }), all = f.map((_, i) => day(i));
  assert.strictEqual(A.simulate([a], fx, s).halts.length, 0); const r = A.simulate([a], fx, s, { calendar: { KRW: all } }); assert.deepStrictEqual(r.halts, [{ id: 'a', d: day(6) }]); assert.strictEqual(r.curve.length, n);
  assert.deepStrictEqual(A.simulate([a], fx, s, { calendar: { KRW: all.filter(d => d !== day(4)) } }).halts, [{ id: 'a', d: day(7) }]);
});
test('하루 끝 평가의 환율 방식은 곡선만 바꾸고 체결은 바꾸지 않는다. prev 면 마지막 날까지 뒤의 자료와 무관하다', () => {
  const x = real('2019-12-31', { valueFx: 'same' }), y = real('2019-12-31', { valueFx: 'prev' }); assert.deepStrictEqual(x.fills, y.fills); assert.notDeepStrictEqual(x.curve, y.curve);
  const z = real('2017-07-07', { valueFx: 'prev' }); assert.deepStrictEqual(z.curve, y.curve.slice(0, z.curve.length));
});
test('종목을 넣는 순서를 뒤집어도 결과가 같다', () => { const x = real('2022-12-31'), y = real('2022-12-31', {}, l => l.reverse()); assert.deepStrictEqual(x.trades.map(q => [q.id, q.in, q.out]).sort(), y.trades.map(q => [q.id, q.in, q.out]).sort()); near(x.total, y.total, 1e-9); });
test('자료 읽기: 상장폐지 정보와 시장 달력. 달력에는 거래량이 0인 날도 들어간다', () => {
  const P = require('../data/history/ENDS.json'); for (const id in P.end) { assert(P.src[id] && ids.includes(id) && P.end[id].px >= 0 && /^\d{4}-\d\d-\d\d$/.test(P.end[id].d), id); assert.deepStrictEqual(read(id).end, P.end[id]); }
  assert.deepStrictEqual(merge({ id: 'a', pay: { x: 1 } }, { y: 2 }, { d: 'z', px: 0 }), { id: 'a', pay: { x: 1, y: 2 }, end: { d: 'z', px: 0 } }); assert.deepStrictEqual(merge({ id: 'a' }), { id: 'a' });
  const c = calendar(ids.map(read)); assert(c.KRW.includes('2018-04-30') && !c.KRW.includes('2018-05-01') && c.USD.includes('2018-05-01')); assert.deepStrictEqual(c.USD, [...c.USD].sort());
});

// ── GPT 6차 지적의 회귀 시험 ──
test('6차 ①. 시장 첫날 기존 종목이 모두 멈춰 있어도 며칠 뒤 상장한 종목은 첫 투자 대상이 아니다', () => {
  const n = 10, f = flatDays(n), z = { v: f.map((_, i) => i < 2 ? 0 : 100) }, N = mk('n', 'KRW', f.slice(3), f.slice(3), { d: f.slice(3).map((_, i) => day(i + 3)) }), old = ['a', 'b'].map(k => mk(k, 'KRW', f, f, { v: f.map((_, i) => i < 4 ? 0 : 100) }));
  const r = A.hold([...old, N], fx, { fee: 0 }); assert.deepStrictEqual(r.skipped, ['n']); assert.deepStrictEqual(r.fills.map(q => [q.d, q.id, Math.round(q.amt)]), [[day(4), 'a', 50], [day(4), 'b', 50]]);
  // 원본에 봉이 아예 없고 시장 달력만 있어도 같다
  const gone = f.slice(4), late = ['a', 'b'].map(k => mk(k, 'KRW', [10, ...gone], [10, ...gone], { d: [day(-5), ...gone.map((_, i) => day(i + 4))] })), cal = { KRW: [day(-5), ...f.map((_, i) => day(i))] };
  assert.deepStrictEqual(A.hold([...late, N], fx, { fee: 0, from: day(0), calendar: cal }).skipped, ['n']); assert.deepStrictEqual(A.hold([mk('a', 'KRW', f, f, z), mk('b', 'KRW', f, f)], fx, { fee: 0 }).skipped, []);
});
test('6차 ②. 상장폐지일에 봉이 없고 그 뒤 시세가 남아 있어도 보유 기간은 폐지일까지만 센다', () => {
  const n = 12, f = flatDays(n), k = mk('k', 'KRW', f, f), d = [0, 1, 2, 3, 6, 7, 8, 9].map(day), g = flatDays(8), go = (days, e) => A.simulate([k, mk('a', 'KRW', g.slice(0, days.length), g.slice(0, days.length), { d: days, end: { d: day(e), px: 10 } })], fx, script({ a: { 0: { in: {} } } }), { fee: 0 }).trades[0];
  assert.deepStrictEqual([go(d, 5).out, go(d, 5).hold], [day(5), 2]); assert.strictEqual(go(d.slice(0, 4), 5).hold, 2); assert.strictEqual(go(d, 6).hold, 3);
});
test('6차 ③. 상장폐지 뒤에 시세가 남아 있어도 새로 사거나 다시 사지 않고, 주문도 내지 않는다', () => {
  const n = 10, f = flatDays(n), always = { entry: () => ({ score: 0, split: 1 }), manage: () => null, still: () => true }, go = e => A.simulate([mk('a', 'KRW', f, f, { end: { d: day(e), px: 10 } })], fx, always, { fee: 0 });
  const r = go(4); assert.deepStrictEqual(r.fills.map(q => [q.d, q.side]), [[day(1), 'buy'], [day(4), 'sell']]); assert.deepStrictEqual([r.missed.length, r.open.length, r.trades.length], [0, 0, 1]);
  const z = go(0); assert.deepStrictEqual([z.fills.length, z.missed.length], [0, 0]);
});
test('6차 ④. 자료 누락은 거래 정지로 세지 않고, 거래소가 쉰 날의 봉은 달력에서 뺀다', () => {
  const n = 14, f = flatDays(n), all = { KRW: f.map((_, i) => day(i)) }, s = script({ a: { 0: { in: {} } } }), go = miss => A.simulate([mk('a', 'KRW', f, f, { ...stop(n, 2, 12), miss })], fx, s, { calendar: all }).halts;
  assert.deepStrictEqual(go([]), [{ id: 'a', d: day(6) }]); assert.deepStrictEqual(go([day(3), day(5)]), [{ id: 'a', d: day(8) }]); assert.deepStrictEqual(go(f.map((_, i) => day(i))), []);
  assert(!calendar(ids.map(read)).KRW.includes('2015-08-14')); assert.deepStrictEqual(calendar([{ ccy: 'KRW', d: ['2015-08-13', '2015-08-14'] }, { ccy: 'USD', d: ['2015-08-14'] }]), { KRW: ['2015-08-13'], USD: ['2015-08-14'] });
});
test('6차 ④. 2022년까지 국내 종목의 거래량 0인 날은 모두 휴장, 거래 정지, 자료 누락 가운데 하나로 갈라져 있다', () => {
  for (const f of ids.map(read).filter(f => f.ccy === 'KRW')) {
    const zero = f.d.filter((d, i) => !f.v[i] && d <= GAP.to), box = [GAP.closed.KRW, GAP.halt[f.id] || [], GAP.missing[f.id] || []]; for (const d of zero) assert.strictEqual(box.filter(b => b.includes(d)).length, 1, f.id + d);
    assert.strictEqual(box.flat().length, zero.length, f.id); for (const d of GAP.absent.KRW) assert(!f.d.includes(d)); assert.deepStrictEqual([...A.prep(f).miss], GAP.missing[f.id]);
  }
});
test('7차 ⑤. 첫날부터 멈춰 있던 종목도 시장이 열린 날부터 정지 일수를 센다', () => {
  const d = ['2020-01-02', '2020-01-03', '2020-01-06', '2020-01-07', '2020-01-08', '2020-01-09', '2020-01-10'], f = d.map(() => 10), go = (v, o = {}) => A.hold([A.prep({ id: 'a', name: 'a', ccy: 'KRW', sector: '', d, o: f, h: f, l: f, c: f, v })], fx, { fee: 0, calendar: { KRW: d }, ...o });
  const r = go([0, 0, 0, 0, 0, 9, 9]); assert.strictEqual(r.fills.length, 0); assert.deepStrictEqual(r.missed.map(q => [q.d, q.why]), [['2020-01-08', '거래 정지']]); near(r.curve.at(-1)[1], r.start);
  assert.deepStrictEqual(go([0, 0, 0, 0, 9, 9, 9]).fills.map(q => q.d), ['2020-01-08']);                                                       // 4거래일 멈춘 것은 재개된 날 산다
  assert.deepStrictEqual(go([0, 0, 0, 0, 0, 9, 9], { calendar: { KRW: d.filter(x => x !== '2020-01-06') } }).fills.map(q => q.d), ['2020-01-09']);      // 휴장일은 세지 않는다
  assert.deepStrictEqual(go([0, 0, 0, 0, 0, 9, 9], { from: '2020-01-03' }).fills.map(q => q.d), ['2020-01-09']);                                  // 기간 앞의 정지는 세지 않는다
});
console.log(`시험 ${count}개 모두 통과`);
