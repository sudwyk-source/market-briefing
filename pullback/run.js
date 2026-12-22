// node pullback/run.js            규칙 설계 기간 2016-2022
// node pullback/run.js --confirm  확인 기간 2023-2026. 규칙을 확정한 뒤 한 번만 쓴다
const { read, ids, Engine: E, Account: A } = require('./load.js');
const confirm = process.argv.includes('--confirm');
const O = confirm ? { from: '2023-01-01', to: '2026-12-31' } : { from: '2016-01-01', to: '2022-12-31' };
const all = ids.map(read).map(A.prep), fx = read('USDKRW'), by = id => all.find(t => t.id === id), R = E.DEFAULTS;
const main = all.filter(t => t.sector !== '레버리지' && t.id !== 'SPY'), etf = ['SPY', 'QQQ', 'SOXX'].map(by), lev = all.filter(t => t.sector === '레버리지');

// 기존 체결 방식. 종목마다 기간 시작 120거래일 앞부터 잘라 engine.js 에 그대로 넣는다
function legacy(list) {
  const cut = t => {
    const s = Math.max(0, t.d.findIndex(d => d >= O.from) - 120), e = t.d.filter(d => d <= O.to).length, g = { id: t.id, name: t.name };
    for (const k of ['d', 'h', 'l', 'c', 'v']) g[k] = t[k].slice(s, e); return g;
  };
  const l = list.filter(t => t.d[0] <= O.to).map(cut); if (!l.some(t => t.id === 'SPYM')) return null;
  const r = E.backtest(l, 'SPYM', R); return { ...A.score(r.curve.map(([d, v]) => [d, 100 + v]), 100), n: r.n, win: r.win, avgRet: r.avgRet };
}
const C = list => A.simulate(list, fx, A.strategyC(R, by('SPYM')), O), f = (v, d = 1) => v == null ? '-' : v.toFixed(d);
const rows = [
  ['C 기존 체결', legacy(main)], ['C 공통 체결', C(main)], ['C 공통 체결, SPY · QQQ · SOXX만', C(etf)], ['C 공통 체결, 레버리지만', C(lev)],
  ['SPY 보유', A.hold([by('SPY')], fx, O)], ['SPY · QQQ · SOXX 보유', A.hold(etf, fx, O)], ['같은 종목 보유', A.hold(main, fx, O)]
];
console.log(`${O.from} ~ ${O.to}  수익은 원화 기준(기존 체결은 환율 제외)`);
console.table(Object.fromEntries(rows.map(([k, r]) => [k, { '누적%': f(r.total), '연평균%': f(r.cagr), 'MDD%': f(r.mdd), 매매: r.n, '승률%': r.n ? f(r.win) : '-', '한번%': r.n ? f(r.avgRet, 2) : '-', '투입%': f(r.used, 0), '비용%': f(r.fees), '배당%': f(r.divs) }])));
const c = rows[1][1], y = {}; let p = 100; for (const [d, v] of c.curve) y[d.slice(0, 4)] = v; for (const k in y) { const v = y[k]; y[k] = f((v / p - 1) * 100); p = v; }
console.log('C 공통 체결 연도별 %', y, '\n고점 대비 표시', c.marks.map(q => q.join(' ')).join(', ') || '없음', '\n현금 부족으로 줄인 매수', c.short);
