// node pullback/run.js                   규칙 설계 기간 2016-2022
// node pullback/run.js --with 파일.js    저장소에 두지 않는 전략을 함께 비교 (pullback/private/ 는 커밋되지 않는다)
// node pullback/run.js --fx              환율을 쓰는 세 방식으로 돌려 비교
// node pullback/run.js --sensitivity     새 매수의 우선순위를 무작위로 바꿔 결과가 얼마나 달라지는지 본다(민감도)
// node pullback/run.js --min 0           최소 매수금액. 5% 는 예정 금액의 비율, 50000원 은 고정금액(--start 필요), 0 은 제한 없음
// node pullback/run.js --start 금액      시작 금액(원). 기본 100
// node pullback/run.js --json 폴더       화면에 넣을 자료를 묶음마다 한 파일로 쓴다
// node pullback/run.js --filled          국내 누락일 보완본(data/history/filled/)으로 2016-2022 를 본다
// node pullback/run.js --confirm         확인 기간 2023-2026. 사용자가 승인한 뒤 한 번만 쓴다. 조건은 gate.js 에 있고 다른 선택 사항과 함께 쓸 수 없다
//
// 전략 파일은 (ctx) => [{ name, run(list) }] 를 내보낸다. run 은 simulate 와 같은 모양을 돌려준다.
const fs = require('fs'), path = require('path'), { read, fx: rates, ids, calendar, filled, confirmed, gate, Engine: E, Account: A } = require('./load.js');
const arg = process.argv, O = arg.includes('--confirm') ? { from: '2023-01-01', to: '2026-12-31' } : { from: '2016-01-01', to: '2022-12-31' };
// 확인 기간은 gate.js 의 조건을 모두 채웠을 때 한 번만 돈다. 시작한 순간을 기록하고, 끝까지 가지 못하면 실패로 남겨 다시 돌지 않게 한다
const sure = arg.includes('--confirm') ? gate.begin(undefined, { args: arg.slice(2).filter(x => x !== '--confirm') }) : null; let over = false;
if (sure?.why) { console.error(sure.why); process.exit(1); } if (sure) process.on('exit', code => sure.end(over && !code ? 'done' : 'failed', over ? null : '끝까지 돌지 못함'));
const word = k => arg.includes(k) ? arg[arg.indexOf(k) + 1] : null;
if (word('--start')) O.start = +word('--start').replace(/,/g, '');
if (word('--min')) {
  const w = word('--min').replace(/,/g, ''), krw = w.endsWith('원');
  O.min = E.checkMin({ type: krw ? 'krw' : 'pct', value: parseFloat(w) });
  if (krw && O.min.value && !O.start) throw new Error('고정금액은 --start 로 시작 금액을 함께 넣어야 합니다');
}
const files = ids.map(sure ? confirmed : arg.includes('--filled') ? filled : read), all = files.map(A.prep), fx = rates(), by = id => all.find(t => t.id === id), R = E.DEFAULTS;
const sets = {
  '관심 종목 (레버리지 제외)': all.filter(t => t.sector !== '레버리지' && t.id !== 'SPY'),
  '지수 ETF (SPY · QQQ · SOXX)': ['SPY', 'QQQ', 'SOXX'].map(by),
  '레버리지': all.filter(t => t.sector === '레버리지')
};
const opt = k => arg.includes(k) ? path.resolve(arg[arg.indexOf(k) + 1]) : null, extra = opt('--with') && require(opt('--with'));
// 새 매수의 우선순위(score)를 정해진 순서의 무작위 값으로 바꾼다. 규칙은 그대로이고 자리가 모자랄 때 고르는 종목만 달라진다
function shuffled(strat, seed) {
  let x = seed; const rnd = () => (x = x * 16807 % 2147483647) / 2147483647;
  return { ...strat, entry: (t, i) => { const e = strat.entry(t, i); return e && { ...e, score: rnd() }; } };
}
function build(O, fx = rates()) {
  const ctx = { Engine: E, Account: A, R, O, fx, by, sim: (list, strat, o) => A.simulate(list, fx, O.seed ? shuffled(strat, O.seed) : strat, { ...O, ...o }) };
  return [...(extra ? extra(ctx) : []), { name: 'C', run: l => ctx.sim(l, A.strategyC(R, by('SPYM'))) }].sort((a, b) => a.name < b.name ? -1 : 1)
    .concat({ name: '같은 종목 보유', run: l => A.hold(l, fx, O) }, { name: 'SPY 보유', run: () => A.hold([by('SPY')], fx, O) });
}
O.calendar = calendar(files);      // 묶음에 종목이 하나뿐이어도 시장이 열린 날을 안다
const plans = build(O), HIGH = 0.25, costly = build({ ...O, fee: HIGH });   // 비용을 높였을 때

// C 의 기존 체결 방식. 종목마다 기간 시작 120거래일 앞부터 잘라 engine.js 에 그대로 넣는다
function legacy(list) {
  const cut = t => {
    const s = Math.max(0, t.d.findIndex(d => d >= O.from) - 120), e = t.d.filter(d => d <= O.to).length, g = { id: t.id, name: t.name, ccy: t.ccy };
    for (const k of ['d', 'h', 'l', 'c', 'v']) g[k] = t[k].slice(s, e); return g;
  };
  const r = E.backtest(list.filter(t => t.d[0] <= O.to).map(cut), 'SPYM', R);
  return { ...A.score(r.curve.map(([d, v]) => [d, 100 + v]), 100), n: r.n, win: r.win, avgRet: r.avgRet };
}
// 환율 방식 비교. 원본은 야후 봉의 날짜를 그대로 믿는 것이고, 보정은 fx_check.py 로 확인한 실제 날짜로 옮긴 것이다
if (arg.includes('--fx')) {
  const w = read('FXCHECK').daily, raw = { d: w.t.map(t => new Date(t * 1e3 + 36e5).toISOString().slice(0, 10)), c: w.c };
  const ways = [['원본, 그날 값', raw, 'same'], ['보정, 그날 값 (시가에는 모르는 값)', fx, 'same'], ['보정, 직전 확정 값 (채택)', fx, 'prev']];
  for (const [name, list] of Object.entries(sets)) {
    const rows = ways.map(([k, x, fillFx]) => [k, build({ ...O, fillFx }, x).map(p => [p.name, p.run(list)])]);
    console.log(`\n■ ${name}: 누적% / MDD%`);
    console.table(Object.fromEntries(rows.map(([k, r]) => [k, Object.fromEntries(r.map(([n, q]) => [n, `${q.total.toFixed(1)} / ${q.mdd.toFixed(1)}`]))])));
  }
  process.exit();
}
if (arg.includes('--sensitivity')) {
  // 자리가 모자랄 때 어느 종목을 고르는지라는 가정 하나만 바꾼 결과다. 자료나 기간이 달라질 때의 불확실성은 들어 있지 않다
  const N = 60, list = Object.values(sets)[0], got = {};
  for (let i = 0; i < N; i++) for (const p of build({ ...O, seed: 1000 + i * 7919 }, fx)) if (!p.name.includes('보유')) (got[p.name] ??= []).push(p.run(list).total);
  console.log(`새 매수 우선순위에 대한 민감도: 무작위 ${N}회, 누적% (통계적 오차나 신뢰구간이 아니다)`);
  console.table(Object.fromEntries(plans.filter(p => got[p.name]).map(p => { const a = got[p.name].sort((x, y) => x - y), q = k => a[Math.round(k * (N - 1))].toFixed(1), mid = ((a[(N - 1) >> 1] + a[N >> 1]) / 2).toFixed(1); return [p.name, { '정한 순서': p.run(list).total.toFixed(1), 최저: q(0), '10%': q(.1), 중앙: mid, '90%': q(.9), 최고: q(1) }]; })));
  process.exit();
}
const f = (v, d = 1) => v == null || !isFinite(v) ? '-' : v.toFixed(d), regime = A.regimes(by('SPY'));
const table = (rows, cols) => console.table(Object.fromEntries(rows.map(([k, r, q]) => [k, cols(r, q)])));
console.log(`${O.from} ~ ${O.to}  원화 기준`);
for (const [name, list] of Object.entries(sets)) {
  const rows = plans.map(p => { const r = p.run(list); return [p.name, r, A.report(r, regime)]; });
  if (opt('--json')) write(name, rows, costly.map(p => p.run(list).total));
  console.log(`\n■ ${name}`);
  table(rows, (r, q) => ({ '누적%': f(r.total), '연평균%': f(r.cagr), 'MDD%': f(r.mdd), '연/MDD': f(r.cagr / -r.mdd, 2), '투입%': f(r.used, 0), 매매: r.n, '승률%': r.n ? f(r.win) : '-', 손익비: f(q.payoff, 2), PF: f(q.pf, 2), '최악%': f(q.worst), '비용%': f(r.fees), '회복일': q.under.days + (q.under.ended ? '' : ' 미회복') }));
  table(rows, (r, q) => ({ '누적%': f(r.total), 실현: f(q.real), 배당: f(q.div), 미실현: f(q.unreal), '배당 환차': f(q.divFx, 2), 이김: q.wins, 짐: q.losses, 본전: q.even, '지급일 추정%': f(r.divEst, 0), '추정 건수': `${r.divEstN}/${r.divN}`, '지금 고점 아래': q.now ? `${q.now.from}부터 ${q.now.days}일` : '아님' }));
  table(rows, r => { const n = w => r.missed.filter(q => q.why === w).length, left = r.open.filter(q => q.rest > 0); return { '현금 부족': n('현금 부족'), '최소 금액 미만': n('최소 매수금액 미만'), '종목 한도': n('종목 한도'), '거래 정지 취소': n('거래 정지'), '끝에 남은 잔여%': f(left.reduce((s, q) => s + q.rest, 0) / r.start * 100, 2), '잔여 사유': [...new Set(left.map(q => q.restWhy))].join(', ') || '-', '보유 중 정지': r.halts.length, '정지 비중%': f(r.stuck) }; });
  table(rows, (r, q) => ({ ...Object.fromEntries(Object.entries(q.year).map(([k, v]) => [k, f(v)])), ...Object.fromEntries(['상승', '횡보', '하락'].map(k => [k + '장', f(q.state[k]?.ret)])) }));
  if (arg.includes('--detail')) for (const [k, r, q] of rows) console.log(k, '| 기여', q.pnl.slice(0, 5).map(([i, v]) => `${i} ${f(v)}`).join(', '), '...', q.pnl.slice(-3).map(([i, v]) => `${i} ${f(v)}`).join(', '), '| 표시', r.marks?.map(m => m.join(' ')).join(', ') || '없음', '| 줄인 매수', r.short ?? '-');
}
// 곡선은 한 주에 한 점. v 는 그 주 마지막 수익률, w 는 그 주에 고점보다 가장 많이 내려간 폭
function weekly(curve, start) {
  const d = [], v = [], w = []; let pk = 100, key = null;
  for (const [day, eq] of curve) {
    const x = eq / start * 100;
    pk = Math.max(pk, x); const k = Math.floor((Date.parse(day) / 864e5 + 3) / 7), dd = (x / pk - 1) * 100;
    if (k !== key) { key = k; d.push(day); v.push(0); w.push(0); }
    d[d.length - 1] = day; v[v.length - 1] = +(x - 100).toFixed(2); w[w.length - 1] = +Math.min(w[w.length - 1], dd).toFixed(2);
  }
  return { d, v, w };
}
function write(name, rows, high) {
  const n4 = v => v == null || !isFinite(v) ? null : +v.toFixed(4), map = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, n4(v)]));
  const out = { name, from: O.from, to: O.to, fee: A.OPTIONS.fee, high: HIGH, days: Object.fromEntries(Object.entries(rows.at(-1)[2].state).map(([k, v]) => [k, v.days])), rows: rows.map(([key, r, q], i) => {
    const c = weekly(r.curve, r.start), trade = r.n > 0;
    return { key, total: n4(r.total), cagr: n4(r.cagr), mdd: n4(r.mdd), used: n4(r.used), fees: n4(r.fees), high: n4(high[i]), n: r.n, win: trade ? n4(r.win) : null, payoff: n4(q.payoff), pf: n4(q.pf), worst: n4(q.worst), divEst: n4(r.divEst), real: n4(q.real), div: n4(q.div), open: n4(q.unreal), even: q.even,
      under: q.under, year: map(q.year), state: map(Object.fromEntries(Object.entries(q.state).map(([k, v]) => [k, v.ret]))), pnl: q.pnl.map(([id, v]) => [id, n4(v)]), ...c };
  }) };
  fs.mkdirSync(opt('--json'), { recursive: true });
  fs.writeFileSync(path.join(opt('--json'), Object.keys(sets).indexOf(name) + '.json'), JSON.stringify(out));
}
const g = legacy(sets['관심 종목 (레버리지 제외)']);
console.log(`\nC 기존 체결(환율 · 배당 제외, 종목별 배정): 누적 ${f(g.total)}%, 연평균 ${f(g.cagr)}%, MDD ${f(g.mdd)}%, 매매 ${g.n}, 승률 ${f(g.win)}%`);
over = true;
