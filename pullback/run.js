// node pullback/run.js                   규칙 설계 기간 2016-2022
// node pullback/run.js --with 파일.js    저장소에 두지 않는 전략을 함께 비교 (pullback/private/ 는 커밋되지 않는다)
// node pullback/run.js --json 폴더       화면에 넣을 자료를 묶음마다 한 파일로 쓴다
// node pullback/run.js --confirm         확인 기간 2023-2026. 규칙을 확정한 뒤 한 번만 쓴다
//
// 전략 파일은 (ctx) => [{ name, run(list) }] 를 내보낸다. run 은 simulate 와 같은 모양을 돌려준다.
const fs = require('fs'), path = require('path'), { read, ids, Engine: E, Account: A } = require('./load.js');
const arg = process.argv, O = arg.includes('--confirm') ? { from: '2023-01-01', to: '2026-12-31' } : { from: '2016-01-01', to: '2022-12-31' };
const all = ids.map(read).map(A.prep), fx = read('USDKRW'), by = id => all.find(t => t.id === id), R = E.DEFAULTS;
const sets = {
  '관심 종목 (레버리지 제외)': all.filter(t => t.sector !== '레버리지' && t.id !== 'SPY'),
  '지수 ETF (SPY · QQQ · SOXX)': ['SPY', 'QQQ', 'SOXX'].map(by),
  '레버리지': all.filter(t => t.sector === '레버리지')
};
const opt = k => arg.includes(k) ? path.resolve(arg[arg.indexOf(k) + 1]) : null, extra = opt('--with') && require(opt('--with'));
function build(O) {
  const ctx = { Engine: E, Account: A, R, O, fx, by, sim: (list, strat, o) => A.simulate(list, fx, strat, { ...O, ...o }) };
  return [...(extra ? extra(ctx) : []), { name: 'C', run: l => ctx.sim(l, A.strategyC(R, by('SPYM'))) }].sort((a, b) => a.name < b.name ? -1 : 1)
    .concat({ name: '같은 종목 보유', run: l => A.hold(l, fx, O) }, { name: 'SPY 보유', run: () => A.hold([by('SPY')], fx, O) });
}
const plans = build(O), HIGH = 0.25, costly = build({ ...O, fee: HIGH });   // 비용을 높였을 때

// C 의 기존 체결 방식. 종목마다 기간 시작 120거래일 앞부터 잘라 engine.js 에 그대로 넣는다
function legacy(list) {
  const cut = t => {
    const s = Math.max(0, t.d.findIndex(d => d >= O.from) - 120), e = t.d.filter(d => d <= O.to).length, g = { id: t.id, name: t.name };
    for (const k of ['d', 'h', 'l', 'c', 'v']) g[k] = t[k].slice(s, e); return g;
  };
  const r = E.backtest(list.filter(t => t.d[0] <= O.to).map(cut), 'SPYM', R);
  return { ...A.score(r.curve.map(([d, v]) => [d, 100 + v]), 100), n: r.n, win: r.win, avgRet: r.avgRet };
}
const f = (v, d = 1) => v == null || !isFinite(v) ? '-' : v.toFixed(d), regime = A.regimes(by('SPY'));
const table = (rows, cols) => console.table(Object.fromEntries(rows.map(([k, r, q]) => [k, cols(r, q)])));
console.log(`${O.from} ~ ${O.to}  원화 기준`);
for (const [name, list] of Object.entries(sets)) {
  const rows = plans.map(p => { const r = p.run(list); return [p.name, r, A.report(r, regime)]; });
  if (opt('--json')) write(name, rows, costly.map(p => p.run(list).total));
  console.log(`\n■ ${name}`);
  table(rows, (r, q) => ({ '누적%': f(r.total), '연평균%': f(r.cagr), 'MDD%': f(r.mdd), '연/MDD': f(r.cagr / -r.mdd, 2), '투입%': f(r.used, 0), 매매: r.n, '승률%': r.n ? f(r.win) : '-', 손익비: f(q.payoff, 2), '최악%': f(q.worst), '비용%': f(r.fees), '미청산손익': f(q.open), '회복일': q.under.days + (q.under.ended ? '' : '+') }));
  table(rows, (r, q) => ({ ...Object.fromEntries(Object.entries(q.year).map(([k, v]) => [k, f(v)])), ...Object.fromEntries(['상승', '횡보', '하락'].map(k => [k + '장', f(q.state[k]?.ret)])) }));
  if (arg.includes('--detail')) for (const [k, r, q] of rows) console.log(k, '| 기여', q.pnl.slice(0, 5).map(([i, v]) => `${i} ${f(v)}`).join(', '), '...', q.pnl.slice(-3).map(([i, v]) => `${i} ${f(v)}`).join(', '), '| 표시', r.marks?.map(m => m.join(' ')).join(', ') || '없음', '| 줄인 매수', r.short ?? '-');
}
// 곡선은 한 주에 한 점. v 는 그 주 마지막 수익률, w 는 그 주에 고점보다 가장 많이 내려간 폭
function weekly(curve) {
  const d = [], v = [], w = []; let pk = 100, key = null;
  for (const [day, x] of curve) {
    pk = Math.max(pk, x); const k = Math.floor((Date.parse(day) / 864e5 + 3) / 7), dd = (x / pk - 1) * 100;
    if (k !== key) { key = k; d.push(day); v.push(0); w.push(0); }
    d[d.length - 1] = day; v[v.length - 1] = +(x - 100).toFixed(2); w[w.length - 1] = +Math.min(w[w.length - 1], dd).toFixed(2);
  }
  return { d, v, w };
}
function write(name, rows, high) {
  const n4 = v => v == null || !isFinite(v) ? null : +v.toFixed(4), map = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, n4(v)]));
  const out = { name, from: O.from, to: O.to, fee: A.OPTIONS.fee, high: HIGH, days: Object.fromEntries(Object.entries(rows.at(-1)[2].state).map(([k, v]) => [k, v.days])), rows: rows.map(([key, r, q], i) => {
    const c = weekly(r.curve), trade = r.n > 0;
    return { key, total: n4(r.total), cagr: n4(r.cagr), mdd: n4(r.mdd), used: n4(r.used), fees: n4(r.fees), high: n4(high[i]), n: r.n, win: trade ? n4(r.win) : null, payoff: n4(q.payoff), worst: n4(q.worst), open: n4(q.open),
      under: q.under, year: map(q.year), state: map(Object.fromEntries(Object.entries(q.state).map(([k, v]) => [k, v.ret]))), pnl: q.pnl.map(([id, v]) => [id, n4(v)]), ...c };
  }) };
  fs.mkdirSync(opt('--json'), { recursive: true });
  fs.writeFileSync(path.join(opt('--json'), Object.keys(sets).indexOf(name) + '.json'), JSON.stringify(out));
}
const g = legacy(sets['관심 종목 (레버리지 제외)']);
console.log(`\nC 기존 체결(환율 · 배당 제외, 종목별 배정): 누적 ${f(g.total)}%, 연평균 ${f(g.cagr)}%, MDD ${f(g.mdd)}%, 매매 ${g.n}, 승률 ${f(g.win)}%`);
