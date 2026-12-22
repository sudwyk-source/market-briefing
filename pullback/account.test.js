// node pullback/account.test.js
const assert = require('assert'), { read, ids, Engine: E, Account: A } = require('./load.js');
const near = (a, b, e = 1e-9) => assert(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const day = i => new Date(Date.UTC(2020, 0, 1) + i * 864e5).toISOString().slice(0, 10);
const mk = (id, ccy, o, c, more = {}) => A.prep({ id, name: id, ccy, sector: '', d: c.map((_, i) => day(i)), o, h: c.map((x, i) => Math.max(x, o[i])), l: c.map((x, i) => Math.min(x, o[i])), c, v: c.map(() => 100), ...more });
const script = m => ({ entry: (t, i) => m[t.id]?.[i]?.in ? { score: 0, split: 1, ...m[t.id][i].in } : null, manage: (p, t, i) => m[t.id]?.[i]?.do || null });
const fx = { d: [0, 1, 2, 3, 4, 5].map(day), c: [1000, 1000, 1100, 1200, 1300, 1400] };

{ // 다음 날 시가 체결, 매수일과 매도일 환율, 양쪽 비용
  const t = mk('U', 'USD', [10, 11, 12, 20, 9, 9], [10, 11, 12, 13, 14, 15]);
  const r = A.simulate([t], fx, script({ U: { 0: { in: {} }, 2: { do: { sell: 1, why: 'x' } } } }), { weight: 50 });
  assert.deepStrictEqual(r.fills.map(f => [f.d, f.side, f.px]), [[day(1), 'buy', 11], [day(3), 'sell', 20]]);
  const got = 50 / (11 * 1000) * 20 * 1200;
  near(r.cash, 100 - 50 * 1.001 + got * 0.999); near(r.trades[0].pnl, got * 0.999 - 50 * 1.001);
}
{ // 현금 한도: 100% 짜리 두 신호면 하나만 사고, 현금은 음수가 되지 않는다. 더 벌어진 쪽을 먼저 산다
  const f = [10, 10, 10, 10], a = mk('a', 'KRW', f, f), b = mk('b', 'KRW', f, f);
  const r = A.simulate([a, b], fx, script({ a: { 0: { in: { score: -.01 } } }, b: { 0: { in: { score: -.05 } } } }), { weight: 100 });
  assert.deepStrictEqual(r.fills.map(q => q.id), ['b']); assert(r.cash > -1e-9 && r.short === 1);
  assert.deepStrictEqual(A.simulate([a, b], fx, script({ a: { 0: { in: { score: -.01 } } }, b: { 0: { in: { score: -.05 } } } }), { maxPos: 1 }).fills.map(q => q.id), ['b']);
}
{ // 거래량 0인 날에는 체결하지 않고 다음 거래일로 넘긴다. since 이전은 뺀다. 배당은 보유 중일 때만 받는다
  const t = mk('k', 'KRW', [10, 10, 12, 12, 12], [10, 10, 12, 12, 12], { v: [1, 0, 1, 1, 1], div: { [day(2)]: 5, [day(3)]: 1 } });
  const r = A.simulate([t], fx, script({ k: { 0: { in: {} } } }), { fee: 0 });
  assert.deepStrictEqual(r.fills.map(f => [f.d, f.px]), [[day(2), 12]]); near(r.cash, 90 + 10 / 12);
  assert.strictEqual(mk('s', 'KRW', [1, 2], [1, 2], { since: day(1) }).d.length, 1);
}
{ // 나눠 팔고 다시 사기: 회차와 평단이 남은 수량을 따라간다
  const f = [10, 10, 20, 30, 30, 30], t = mk('g', 'KRW', f, f), seen = [];
  const s = script({ g: { 0: { in: { split: 2 } }, 1: { do: { buy: 1 } }, 2: { do: { sell: .5 } }, 3: { do: { buy: 1 } } } }), m = s.manage;
  s.manage = (p, t, i) => { seen.push([p.units, +p.avg.toFixed(4), p.lastPx, p.fills]); return m(p, t, i); };
  A.simulate([t], fx, s, { fee: 0, weight: 60 });          // 회당 30: 10원에 3주, 20원에 1.5주
  assert.deepStrictEqual(seen, [[1, 10, 10, 1], [2, 13.3333, 20, 2], [1, 13.3333, 20, 2], [2, +((2.25 * 40 / 3 + 30) / 3.25).toFixed(4), 30, 3], [2, +((2.25 * 40 / 3 + 30) / 3.25).toFixed(4), 30, 3]]);
}
{ // 평가 항목
  const r = { trades: [{ id: 'a', pnl: 4, ret: 10 }, { id: 'b', pnl: -1, ret: -5 }], open: [{ id: 'a', pnl: 1 }], curve: [['2020-12-30', 110], ['2020-12-31', 99], ['2021-01-04', 104.5], ['2021-01-05', 121]] };
  const q = A.report(r, d => d < '2021' ? '상승' : '하락');
  near(q.year[2020], -1); near(q.year[2021], (121 / 99 - 1) * 100); assert(q.payoff === 2 && q.open === 1); assert.deepStrictEqual(q.pnl, [['a', 5], ['b', -1]]);
  assert.deepStrictEqual(q.under, { days: 5, from: '2020-12-30', to: '2021-01-04', ended: true }); near(q.state['상승'].ret, -1); assert(q.state['하락'].days === 2);
}
{ // 전략 C 의 매도 · 추가 매수 판단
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
}
{ // 시장 조건: 마지막 날 미국이 급락하면 미국 종목은 그날, 국내 종목은 다음 판단부터 막힌다
  const n = 90, up = [...Array(n)].map((_, i) => 100 + i), drop = [...up.slice(0, -1), 50], dip = [...up.slice(0, -1), up[n - 2] - 3];
  const s = A.strategyC({ ...E.DEFAULTS }, mk('SPYM', 'USD', drop, drop)), us = mk('u', 'USD', dip, dip), kr = mk('k', 'KRW', dip, dip);
  assert.strictEqual(s.entry(us, n - 1), null); assert(s.entry(kr, n - 1).score < 0);
}
{ // 실제 자료: 뒤를 잘라도 그 전 결과가 같아야 한다(미래 참조 없음). 계좌 합계도 맞아야 한다
  const raw = ids.map(read), FX = read('USDKRW'), O = { from: '2016-01-01', to: '2022-12-31' };
  const cut = (f, d) => { const n = f.d.filter(x => x <= d).length, g = { ...f }; for (const k of ['d', 'o', 'h', 'l', 'c', 'a', 'v']) if (f[k]) g[k] = f[k].slice(0, n); return g; };
  const run = end => { const l = raw.map(f => cut(f, end)).filter(f => f.d.length).map(A.prep); return A.simulate(l.filter(t => t.sector !== '레버리지' && t.id !== 'SPY'), cut(FX, end), A.strategyC(E.DEFAULTS, l.find(t => t.id === 'SPYM')), O); };
  const full = run('2022-12-31');
  for (const end of ['2018-02-05', '2020-03-12', '2021-11-19']) {
    const part = run(end), n = part.curve.length;
    assert.deepStrictEqual(part.curve, full.curve.slice(0, n)); assert.deepStrictEqual(part.fills, full.fills.slice(0, part.fills.length)); assert(part.fills.length > 50);
  }
  near(full.curve.at(-1)[1], 100 + [...full.trades, ...full.open].reduce((s, q) => s + q.pnl, 0), 1e-9);
  let n = 0, most = 0; const held = {}; for (const f of full.fills) { held[f.id] ??= 0; if (f.side === 'buy' && !held[f.id]) { held[f.id] = 1; n++; } else if (f.side === 'sell' && full.trades.some(q => q.id === f.id && q.out === f.d)) { held[f.id] = 0; n--; } most = Math.max(most, n); }
  assert(most <= 10, `최대 ${most}종목`);
}
console.log('모두 통과');
