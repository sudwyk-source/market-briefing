// node pullback/krx_fill.js           국내 누락일을 네이버 일봉으로 채운 보완본을 따로 만든다. 원본 종목 파일은 고치지 않고, 검증도 원본을 계속 쓴다
// node pullback/krx_fill.js --check   저장된 보완본이 지금 원본과 KRXCHECK 로 다시 만든 것과 같은지만 본다
// 보완본 data/history/filled/<종목>.json 은 2022-12-31 까지만 담는다. 바뀐 신호와 체결은 filled/LEDGER.json 에 적는다
const fs = require('fs'), path = require('path'), L = require('./load.js'), A = L.Account, E = L.Engine, R = E.DEFAULTS;
const DIR = path.join(__dirname, '..', 'data', 'history'), OUT = path.join(DIR, 'filled'), TO = '2022-12-31', O = { from: '2016-01-01', to: TO }, K = ['o', 'h', 'l', 'c', 'v'];
const raw = id => JSON.parse(fs.readFileSync(path.join(DIR, id + '.json'), 'utf8')), CHECK = raw('KRXCHECK').tickers, GAP = raw('GAPS');
const cut = f => { const n = f.d.filter(d => d <= TO).length, g = { ...f }; for (const k of ['d', ...K, 'a']) if (g[k]) g[k] = f[k].slice(0, n); if (g.div) g.div = Object.fromEntries(Object.entries(g.div).filter(([d]) => d <= TO)); return g; };      // 분할은 남긴다. 뒤의 분할이 앞의 가격과 거래량에 이미 들어 있다
// 네이버의 가격은 분할을 반영했지만 거래량은 그때의 주식 수 그대로다. d 뒤에 일어난 분할의 비율을 곱한다
const ratio = (f, d) => Object.entries(f.split || {}).reduce((s, [x, r]) => d < x ? s * r : s, 1);
// 채운 봉이 믿을 만한지 본다. 문제를 적어 돌려주고, 하나라도 있으면 채우지 않는다
function wrong(f, d, [o, h, l, c, v]) {
  const e = [], i = f.d.findIndex(x => x > d), near = [f.d[i - 1], f.d[i]].filter(Boolean).filter(x => x !== d), at = x => f.c[f.d.indexOf(x)];
  if (![o, h, l, c, v].every(x => x > 0 && isFinite(x))) e.push('빈 값');
  if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) e.push('고가 · 저가 범위');
  for (const x of near) if (Math.abs(c / at(x) - 1) > .3 + 1e-9) e.push(`${x} 종가와 30% 넘게 차이`);
  if (GAP.closed.KRW.includes(d)) e.push('휴장일');
  if (GAP.halt[f.id]?.includes(d)) e.push('거래 정지일');
  return e;
}
function fill(f, found) {
  const g = { ...f, miss: [] }, rows = new Map(f.d.map((d, i) => [d, K.map(k => f[k][i])])), log = [];
  for (const [d, x] of Object.entries(found)) {
    if (d > TO) continue;
    const k = ratio(f, d), y = [...x.slice(0, 4), Math.round(x[4] * k)], e = wrong(f, d, y), old = rows.get(d) || null;
    if (old && old[4] > 0) e.push('원본에 거래가 있는 날');
    log.push({ d, src: 'naver', was: old, raw: x, volK: k, now: e.length ? null : y, why: old ? '원본의 거래량이 0' : '원본에 봉이 없음', ...(e.length && { refused: e }) });
    if (!e.length) rows.set(d, y); else g.miss.push(d);
  }
  const all = [...rows].sort((a, b) => a[0] < b[0] ? -1 : 1); g.d = all.map(x => x[0]); K.forEach((k, j) => g[k] = all.map(x => x[1][j])); delete g.a;      // a(배당 조정 종가)는 야후만의 값이고 계산에 쓰지 않는다
  g.fill = log.filter(x => x.now).map(x => x.d); g.src = `${f.src} + naver ${g.fill.length}일`; return { g, log };
}
// 전략 C 의 신호. 새 매수 조건이 참인 날과, 그 조건을 가른 이유
function signals(all, id) { const t = all.find(x => x.id === id), S = A.strategyC(R, all.find(x => x.id === 'SPYM')), s = {}; t.d.forEach((d, i) => { if (d >= O.from && d <= TO && S.entry(t, i)) s[d] = 1; }); return s; }
function play(files) { const all = files.map(A.prep), list = all.filter(t => t.sector !== '레버리지' && t.id !== 'SPY'); return { all, r: A.simulate(list, L.fx(), A.strategyC(R, all.find(t => t.id === 'SPYM')), { ...O, calendar: L.calendar(files) }) }; }
function build() {
  const files = L.ids.map(L.read).map(cut).filter(f => f.d.length), made = {}, logs = {};
  for (const id of Object.keys(CHECK)) { const { g, log } = fill(files.find(f => f.id === id), CHECK[id].found); made[id] = g; logs[id] = log; }
  const a = play(files), b = play(files.map(f => made[f.id] || f)), key = q => [q.d, q.id, q.side].join(' '), map = r => new Map(r.fills.map(q => [key(q), q])), x = map(a.r), y = map(b.r), n = v => +v.toFixed(2);
  const sum = r => ({ total: n(r.total), mdd: n(r.mdd), n: r.trades.length }), sig = {};
  for (const id of Object.keys(CHECK)) { const p = signals(a.all, id), q = signals(b.all, id); sig[id] = { gone: Object.keys(p).filter(d => !q[d]), born: Object.keys(q).filter(d => !p[d]), was: Object.keys(p).length, now: Object.keys(q).length }; }
  const px = q => ({ px: +q.px.toFixed(4), amt: n(q.amt) }), both = [...x.keys()].filter(k => y.has(k));
  return { made, led: { note: '보완본은 검증에 아직 쓰지 않는다. 사용자가 확정하면 쓴다', from: O.from, to: TO, src: 'https://api.finance.naver.com/siseJson.naver', cols: K, rows: logs, C: { was: sum(a.r), now: sum(b.r) }, signals: sig, fills: {
    gone: [...x.keys()].filter(k => !y.has(k)).map(k => ({ k, ...px(x.get(k)) })), born: [...y.keys()].filter(k => !x.has(k)).map(k => ({ k, ...px(y.get(k)) })), moved: both.filter(k => Math.abs(x.get(k).px / y.get(k).px - 1) > 1e-9).map(k => ({ k, was: px(x.get(k)), now: px(y.get(k)) })), resized: both.filter(k => Math.abs(x.get(k).amt - y.get(k).amt) > .005).length } } };
}
module.exports = { fill, wrong, ratio, build, cut };
if (require.main === module) {
  const { made, led } = build(), out = { ...Object.fromEntries(Object.entries(made).map(([k, v]) => [k, v])), LEDGER: led };
  if (process.argv.includes('--check')) { const bad = Object.keys(out).filter(k => fs.readFileSync(path.join(OUT, k + '.json'), 'utf8') !== JSON.stringify(out[k])); if (bad.length) { console.error('다름: ' + bad); process.exit(1); } console.log('보완본이 원본에서 다시 만든 것과 같음'); }
  else { fs.mkdirSync(OUT, { recursive: true }); for (const [k, v] of Object.entries(out)) fs.writeFileSync(path.join(OUT, k + '.json'), JSON.stringify(v)); }
  for (const [id, l] of Object.entries(led.rows)) console.log(id, '채움', l.filter(x => x.now).length, '거부', l.filter(x => x.refused).map(x => x.d + ' ' + x.refused).join('; ') || '없음', '| 신호', JSON.stringify(led.signals[id]));
  console.log('C', JSON.stringify(led.C), '| 체결', JSON.stringify(led.fills));
}
