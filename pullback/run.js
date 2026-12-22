// node pullback/run.js                   규칙 설계 기간 2016-2022
// node pullback/run.js --with 파일.js    저장소에 두지 않는 전략을 함께 비교 (pullback/private/ 는 커밋되지 않는다)
// node pullback/run.js --confirm         확인 기간 2023-2026. 규칙을 확정한 뒤 한 번만 쓴다
//
// 전략 파일은 (ctx) => [{ name, run(list) }] 를 내보낸다. run 은 simulate 와 같은 모양을 돌려준다.
const path = require('path'), { read, ids, Engine: E, Account: A } = require('./load.js');
const arg = process.argv, O = arg.includes('--confirm') ? { from: '2023-01-01', to: '2026-12-31' } : { from: '2016-01-01', to: '2022-12-31' };
const all = ids.map(read).map(A.prep), fx = read('USDKRW'), by = id => all.find(t => t.id === id), R = E.DEFAULTS;
const sets = {
  '관심 종목 (레버리지 제외)': all.filter(t => t.sector !== '레버리지' && t.id !== 'SPY'),
  'SPY · QQQ · SOXX': ['SPY', 'QQQ', 'SOXX'].map(by),
  '레버리지': all.filter(t => t.sector === '레버리지')
};
const ctx = { Engine: E, Account: A, R, O, fx, by, sim: (list, strat, o) => A.simulate(list, fx, strat, { ...O, ...o }) };
const extra = arg.includes('--with') ? require(path.resolve(arg[arg.indexOf('--with') + 1]))(ctx) : [];
const plans = [...extra, { name: 'C', run: l => ctx.sim(l, A.strategyC(R, by('SPYM'))) }, { name: '같은 종목 보유', run: l => A.hold(l, fx, O) }].sort((a, b) => (a.name > b.name) - (a.name < b.name));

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
  if (list.some(t => t.id === 'SPYM')) { const s = A.hold([by('SPY')], fx, O); rows.push(['SPY 보유', s, A.report(s, regime)]); }
  console.log(`\n■ ${name}`);
  table(rows, (r, q) => ({ '누적%': f(r.total), '연평균%': f(r.cagr), 'MDD%': f(r.mdd), '연/MDD': f(r.cagr / -r.mdd, 2), '투입%': f(r.used, 0), 매매: r.n, '승률%': r.n ? f(r.win) : '-', 손익비: f(q.payoff, 2), '최악%': f(q.worst), '비용%': f(r.fees), '미청산손익': f(q.open), '회복일': q.under.days + (q.under.ended ? '' : '+') }));
  table(rows, (r, q) => ({ ...Object.fromEntries(Object.entries(q.year).map(([k, v]) => [k, f(v)])), ...Object.fromEntries(['상승', '횡보', '하락'].map(k => [k + '장', f(q.state[k]?.ret)])) }));
  if (arg.includes('--detail')) for (const [k, r, q] of rows) console.log(k, '| 기여', q.pnl.slice(0, 5).map(([i, v]) => `${i} ${f(v)}`).join(', '), '...', q.pnl.slice(-3).map(([i, v]) => `${i} ${f(v)}`).join(', '), '| 표시', r.marks?.map(m => m.join(' ')).join(', ') || '없음', '| 줄인 매수', r.short ?? '-');
}
const g = legacy(sets['관심 종목 (레버리지 제외)']);
console.log(`\nC 기존 체결(환율 · 배당 제외, 종목별 배정): 누적 ${f(g.total)}%, 연평균 ${f(g.cagr)}%, MDD ${f(g.mdd)}%, 매매 ${g.n}, 승률 ${f(g.win)}%`);
