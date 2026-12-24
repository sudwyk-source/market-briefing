// node pullback/krx_fill.js           국내 누락일을 네이버 일봉으로 채운 보완본을 따로 만든다. 원본 종목 파일은 고치지 않는다. 규칙과 확인 기간까지 넓히는 순서는 FILL.md 에 있다
// node pullback/krx_fill.js --check   저장된 보완본이 지금 원본과 KRXCHECK 로 다시 만든 것과 같은지만 본다
// node pullback/krx_fill.js --odd     시가나 종가가 고가 · 저가 밖인 봉을 규칙대로 바꿀지 정해 filled/ODD.json 에 적는다. 신호와 성과는 계산하지 않는다
// 보완본 data/history/filled/<종목>.json 은 2022-12-31 까지만 담는다. 바뀐 신호와 체결은 filled/LEDGER.json 에 적는다
const fs = require('fs'), path = require('path'), crypto = require('crypto'), L = require('./load.js'), A = L.Account, E = L.Engine, R = E.DEFAULTS;
const DIR = path.join(__dirname, '..', 'data', 'history'), OUT = path.join(DIR, 'filled'), TO = '2022-12-31', O = { from: '2016-01-01', to: TO }, K = ['o', 'h', 'l', 'c', 'v'];
const raw = id => JSON.parse(fs.readFileSync(path.join(DIR, id + '.json'), 'utf8')), CHECK = raw('KRXCHECK').tickers, GAP = raw('GAPS'), SOURCE = raw('KRXSOURCE');
const cut = f => { const n = f.d.filter(d => d <= TO).length, g = { ...f }; for (const k of ['d', ...K, 'a']) if (g[k]) g[k] = f[k].slice(0, n); if (g.div) g.div = Object.fromEntries(Object.entries(g.div).filter(([d]) => d <= TO)); return g; };      // 분할은 남긴다. 뒤의 분할이 앞의 가격과 거래량에 이미 들어 있다
// 네이버의 가격은 분할을 반영했지만 거래량은 그때의 주식 수 그대로다. d 뒤에 일어난 분할의 비율을 곱한다
const ratio = (f, d) => Object.entries(f.split || {}).reduce((s, [x, r]) => d < x ? s * r : s, 1);
// 한국거래소가 열린 날. 2024년까지는 KRXDAYS.json, 그 뒤는 closed-days.json 의 휴장일을 쓴다. open 은 주말이나 휴일에 특별히 열린 날이다
const DAYS = raw('KRXDAYS'), CLOSED = JSON.parse(fs.readFileSync(path.join(DIR, '..', 'closed-days.json'), 'utf8'));
const calendar = { from: DAYS.from, to: CLOSED.to, closed: new Set([...DAYS.closed, ...GAP.closed.KRW, ...CLOSED.KRW]), open: new Set(DAYS.open) };
const weekend = d => [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay());
// 그날 시장이 열렸는가. 열렸으면 null, 아니면 까닭. 달력이 다루지 않는 기간은 열렸다고 보지 않는다
const shut = (d, cal = calendar) => !/^\d{4}-\d\d-\d\d$/.test(d) || new Date(d + 'T00:00:00Z').toJSON()?.slice(0, 10) !== d ? '날짜가 아님' : d < cal.from || d > cal.to ? '달력에 없는 기간' : cal.open.has(d) ? null : weekend(d) ? '주말' : cal.closed.has(d) ? '휴장일' : null;
// 채운 봉이 믿을 만한지 본다. 문제를 적어 돌려주고, 하나라도 있으면 채우지 않는다
// good 은 지금까지 받아들인 봉 [날짜, 종가] 를 날짜순으로 둔 것이다. 거래량이 0 인 봉은 넣지 않는다. 바로 앞과 바로 뒤의 종가에 견주어 각각 30% 까지 받는다
// 마지막 날짜 뒤와 연속으로 빠진 날은 앞의 종가만으로, 첫 날짜 앞은 뒤의 종가만으로 견준다. 견줄 종가가 하나도 없으면 채우지 않는다
const LIMIT = .3;
function wrong(f, d, [o, h, l, c, v], good, cal) {
  const e = [], near = [good.filter(x => x[0] < d).at(-1), good.find(x => x[0] > d)].filter(Boolean), off = shut(d, cal);
  if (![o, h, l, c, v].every(x => x > 0 && isFinite(x))) e.push('빈 값');
  if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) e.push('고가 · 저가 범위');
  if (!near.length) e.push('견줄 종가가 없음');
  for (const [x, p] of near) if (!(Math.abs(c - p) <= p * LIMIT * (1 + 1e-9))) e.push(`${x} 종가와 30% 넘게 차이`);
  if (off) e.push(off);
  if (GAP.halt[f.id]?.includes(d)) e.push('거래 정지일');
  return e;
}
// 거래가 있는데 시가나 종가가 그날의 고가와 저가 밖에 있는 봉의 날짜. 원본의 종가가 틀린 봉이다
const odd = f => f.d.filter((d, i) => f.v[i] > 0 && !(f.l[i] <= Math.min(f.o[i], f.c[i]) && Math.max(f.o[i], f.c[i]) <= f.h[i]));
// found 는 빠진 날의 네이버 봉, two 는 범위를 벗어난 날의 {naver, daum} 봉이다. 벗어난 봉은 swapWhy 와 아래 검사를 모두 통과할 때만 종가를 바꾼다. 아니면 원본을 그대로 둔다
// 종가가 범위 안에 있어도 시가 · 고가 · 저가는 두 출처와 같고 종가만 다르면 같은 오류로 보고 같은 규칙을 쓴다. 그런 날은 krx_odd.py 가 찾아 two 에 넣는다
// 거래량은 vols {날짜: [네이버, 다음]} 에 있고, 원본이 네이버와 2% 넘게 다르고, 두 출처가 서로 같은 날만 그 값으로 바꾼다. 두 출처가 다르면 원본을 둔다. 평균을 내거나 한쪽을 고르지 않는다. 바꾸지 않았는데 셋이 모두 같지 않으면 vol.state 에 unsure 를 적는다
// 바꿀 수 없는 까닭. 두 출처의 네 가격이 같고, 원본의 시가 · 고가 · 저가도 그와 같고, 앞뒤 거래일의 네 가격이 원본과 두 출처에서 모두 같아야 한다(가격 조정 기준이 같다는 확인). 앞과 뒤에 견준 날이 하나씩은 있어야 한다
function swapWhy(f, d, was, q, out) {
  const same = (a, b, n = 4) => a && b && a.slice(0, n).every((v, j) => v === b[j]), x = q.naver, y = q.daum, e = [];
  if (!x || !y) return ['받지 못한 출처가 있음'];
  if (!same(x, y)) e.push('두 출처의 가격이 다름'); else if (!same(x, was, 3)) e.push('종가 말고 다른 가격도 원본과 다름'); else if (x[3] === was[3]) e.push('원본의 종가가 두 출처와 같음');
  if (!(x[4] > 0 && y[4] > 0)) e.push('거래량이 빈 출처가 있음');
  const near = Object.entries(q.near || {}).filter(([k]) => !out.has(k) && f.v[f.d.indexOf(k)] > 0), at = k => { const i = f.d.indexOf(k); return ['o', 'h', 'l', 'c'].map(c => f[c][i]); };
  if (!near.some(([k]) => k < d) || !near.some(([k]) => k > d) || !near.every(([k, n]) => same(at(k), n.naver) && same(at(k), n.daum))) e.push('가격 조정 기준이 같은지 확인하지 못함');
  return e;
}
const VOL = .02;
function fill(f, found, cal = calendar, two = {}, to = TO, vols = {}) {
  const g = { ...f, miss: [] }, rows = new Map(f.d.map((d, i) => [d, K.map(k => f[k][i])])), log = [], range = new Set(odd(f)), out = new Set([...range, ...Object.keys(two).filter(d => rows.get(d)?.[4] > 0)]), swap = [], good = f.d.map((d, i) => [d, f.c[i], f.v[i]]).filter(x => x[2] > 0 && x[1] > 0 && !shut(x[0], cal) && !out.has(x[0]));
  // 날짜순으로 본다. 앞날을 채웠으면 그 종가가 다음 날의 기준이 된다
  for (const [d, x, q] of [...Object.entries(found).filter(([d]) => !out.has(d)), ...[...out].map(d => [d, null, two[d] || {}])].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    if (d > to) continue;
    if (q) {
      const was = rows.get(d), e = swapWhy(f, d, was, q, out), y = e.length ? null : [...was.slice(0, 3), q.naver[3], was[4]];
      if (y) e.push(...wrong(f, d, y, good, cal));
      log.push({ d, was, now: e.length ? null : y, naver: q.naver || null, daum: q.daum || null, vol: { state: q.naver?.[4] === was[4] && q.daum?.[4] === was[4] ? 'same' : 'unsure', used: was[4], naver: q.naver?.[4] ?? null, daum: q.daum?.[4] ?? null }, why: range.has(d) ? '원본의 시가나 종가가 고가 · 저가 밖' : '원본의 종가만 두 출처와 다름', ...(e.length && { refused: e }) });
      if (!e.length) { rows.set(d, y); swap.push(d); good.push([d, y[3]]); good.sort((a, b) => a[0] < b[0] ? -1 : 1); }
      continue;
    }
    const k = ratio(f, d), y = [...x.slice(0, 4), Math.round(x[4] * k)], e = wrong(f, d, y, good, cal), old = rows.get(d) || null;
    if (old && old[4] > 0) e.push('원본에 거래가 있는 날');
    log.push({ d, src: 'naver', was: old, raw: x, volK: k, now: e.length ? null : y, split: Object.fromEntries(Object.entries(f.split || {}).filter(([q]) => d < q && q <= to)), why: old ? '원본의 거래량이 0' : '원본에 봉이 없음', ...(e.length && { refused: e }) });
    if (!e.length) { rows.set(d, y); good.push([d, y[3]]); good.sort((a, b) => a[0] < b[0] ? -1 : 1); } else g.miss.push(d);
  }
  const vlog = []; for (const [d, [a, b]] of Object.entries(vols).sort((x, y) => x[0] < y[0] ? -1 : 1)) {
    const x = rows.get(d), base = f.v[f.d.indexOf(d)]; if (d > to || !(base > 0) || (a > 0 && Math.abs(base / a - 1) <= VOL + 1e-9)) continue;
    const why = !(a > 0 && b > 0) ? '받지 못한 출처가 있음' : a !== b ? '두 출처의 거래량이 서로 다름' : ratio(f, d) !== 1 ? '뒤에 분할이 있어 견줄 수 없음' : null; vlog.push({ d, was: base, now: why ? null : a, naver: a, daum: b, ...(why && { refused: [why] }) });
    if (why) continue; rows.set(d, [...x.slice(0, 4), a]); const p = log.find(q => q.d === d && q.vol && q.now); if (p) { p.now = [...p.now.slice(0, 4), a]; p.vol = { ...p.vol, state: 'fixed', used: a }; }
  }
  const all = [...rows].sort((a, b) => a[0] < b[0] ? -1 : 1); g.d = all.map(x => x[0]); K.forEach((k, j) => g[k] = all.map(x => x[1][j])); delete g.a;      // a(배당 조정 종가)는 야후만의 값이고 계산에 쓰지 않는다
  g.fill = log.filter(x => x.now && !swap.includes(x.d)).map(x => x.d); if (swap.length) g.swap = swap; if (vlog.some(x => x.now)) g.vol = vlog.filter(x => x.now).map(x => x.d); g.src = `${f.src} + naver ${g.fill.length}일`; return { g, log, vlog };
}
// 보완 규칙의 판. 규칙을 고치면 VERSION 을 올리고 보완본을 다시 만든다. 아래 함수의 글이나 한도가 바뀌면 해시가 달라져 시험이 알린다
// 판 1 은 12차 검토 전의 규칙이다. 판 2 는 주말과 휴장일을 달력으로 막고, 마지막 날짜 뒤와 연속으로 빠진 날도 직전 정상 종가와 견준다
// 판 3 은 시가나 종가가 고가 · 저가 밖인 봉을 두 출처가 같을 때만 바꾸고(2026-12-24 사용자 결정), 그런 종가를 견주는 기준에서 뺀다. 2022년까지는 해당하는 봉이 없어 결과가 판 2 와 같다
// 판 4 는 두 출처의 네 가격과 조정 기준이 같으면 종가만 바꾼다(2026-12-24 사용자 결정). 거래량은 바꾸지 않고, 원본과 두 출처가 모두 같지 않으면 불확실로 적는다. 종가만 틀리고 범위 안에 있는 봉에도 같은 규칙을 쓴다
// 판 5 는 원본의 거래량이 틀린 날도 두 출처가 서로 같을 때만 고친다(2026-12-24 사용자 결정). 확정한 2022년까지의 보완본에는 쓰지 않는다
const VERSION = 5, sha = x => crypto.createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex').slice(0, 16);
const ruleHash = () => sha([ratio, weekend, shut, wrong, odd, swapWhy, fill].map(f => String(f).replace(/\r/g, '')).join('\n') + `|${LIMIT}|${VOL}|${TO}|${K}`);
const pure = f => ({ id: f.id, ccy: f.ccy, split: Object.fromEntries(Object.entries(f.split || {}).filter(([d]) => d <= TO)), d: f.d, ...Object.fromEntries(K.map(k => [k, f[k]])) });      // 원본의 해시는 계산에 쓰는 칸만으로 낸다
// 다른 출처(KRXSOURCE.json)와 견준 결과. px 는 시가 · 고가 · 저가 · 종가 가운데 가장 큰 차이(원), vol 은 거래량이 같은가. 다음은 분할 전 가격을 그때 값으로 주므로 비율로 나눈다
function second(id, x) {
  const o = {}; for (const [n, q] of Object.entries(SOURCE.src)) { const b = q[id]?.days?.[x.d]; if (!b || !x.now || n === 'yahoo') continue; const k = x.volK > 1 && b[3] / x.now[3] > x.volK / 2 ? x.volK : 1; o[n] = { px: +Math.max(...b.slice(0, 4).map((v, i) => Math.abs(v / k - x.now[i]))).toFixed(2), vol: Math.abs(b[4] - x.raw[4]) < 1 }; } return o;
}
// 보완한 뒤에도 거래가 없는 거래일. 거래 정지(halt)와 아직 모르는 날(unknown)을 가른다
function rest(g) { const v = new Map(g.d.map((d, i) => [d, g.v[i]])), o = { halt: [], unknown: [] }; for (let t = Date.parse(g.d[0]), d; (d = new Date(t).toISOString().slice(0, 10)) <= TO; t += 864e5) if (!shut(d) && !(v.get(d) > 0)) (GAP.halt[g.id]?.includes(d) ? o.halt : o.unknown).push(d); return o; }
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
  for (const id of Object.keys(CHECK)) for (const x of logs[id]) x.also = second(id, x);
  return { made, led: { note: '사용자가 사용을 확정한 보완본(12차 검토). 최종 검증을 실행해도 된다는 뜻은 아니다. 원본은 그대로 둔다. 결과를 보고 고르지 않도록 규칙과 자료의 해시를 함께 고정한다',
    rule: { version: VERSION, hash: ruleHash(), limit: LIMIT }, input: Object.fromEntries([...Object.keys(CHECK).map(id => [id, sha(pure(files.find(f => f.id === id)))]), ['KRXCHECK', sha(Object.fromEntries(Object.entries(CHECK).map(([k, v]) => [k, v.found])))], ['GAPS', sha(GAP)], ['KRXDAYS', sha(DAYS)]]), output: Object.fromEntries(Object.entries(made).map(([k, v]) => [k, sha(v)])),
    left: Object.fromEntries(Object.entries(made).map(([k, g]) => [k, rest(g)])), from: O.from, to: TO, src: 'https://api.finance.naver.com/siseJson.naver', cols: K, rows: logs, C: { was: sum(a.r), now: sum(b.r) }, signals: sig, fills: {
    gone: [...x.keys()].filter(k => !y.has(k)).map(k => ({ k, ...px(x.get(k)) })), born: [...y.keys()].filter(k => !x.has(k)).map(k => ({ k, ...px(y.get(k)) })), moved: both.filter(k => Math.abs(x.get(k).px / y.get(k).px - 1) > 1e-9).map(k => ({ k, was: px(x.get(k)), now: px(y.get(k)) })), resized: both.filter(k => Math.abs(x.get(k).amt - y.get(k).amt) > .005).length } } };
}
// 전 기간에서 범위를 벗어난 봉마다 바꿀지 정한 기록. 봉의 값만 본다
// data = 자료의 판(원본과 받은 값의 해시), unsure = 종가를 고친 봉 가운데 거래량이 불확실한 것, volFixed = 거래량을 고친 날, volBad = 거래량이 틀렸지만 두 출처가 달라 고치지 못한 날. review = 사용자의 결정, pending = 아직 정하지 못한 봉. pending 이 하나라도 있으면 load.js 의 confirmGap 이 확인 기간을 막는다. history = 규칙마다의 결정
const HISTORY = [{ version: 3, at: '2026-12-24', rule: '네 가격과 거래량이 모두 같을 때만 봉을 바꿈', commit: '3c96420', swapped: 2, kept: 2 }, { version: 4, at: '2026-12-24', rule: '네 가격과 조정 기준이 같으면 종가만 바꿈. 거래량은 원본을 두고, 원본과 두 출처가 모두 같지 않으면 불확실로 적음. 범위 안에서 종가만 틀린 봉도 같게 다룸', commit: '65bfb64', swapped: 25, kept: 0 }, { version: 5, at: '2026-12-24', rule: '판 4 에 더해, 원본의 거래량이 네이버와 2% 넘게 다른 날은 두 출처의 거래량이 서로 같을 때만 그 값으로 바꿈' }];
// 거래량의 검토 기록. kept 는 다음의 거래량이 다르지만 원본과 네이버가 같아 원본을 그대로 두기로 한 봉이다. 불확실 표시는 남고, 최종 검증에 쓰는 승인은 따로 받는다
const REVIEW = { at: '2026-12-24', by: '사용자 결정 (GPT 12차 검토)', note: '출처 사이의 차이는 rows 의 naver, daum, vol 에 남긴다', kept: { '000660': ['2024-10-14', '2024-11-07', '2025-09-18', '2026-03-27', '2026-04-01', '2026-06-24'], '005930': ['2024-10-14', '2024-11-07', '2025-09-18', '2025-10-02', '2026-03-27', '2026-04-01'] }, held: { days: ['2026-06-10'], why: '제3출처를 확인하고 사용자가 정할 때까지 보류. 네이버 값으로 바꾸지 않는다' } };
// 검토한 뒤에 받은 값이 달라졌으면 다시 정해야 한다
const pending = (rows, bad, review = REVIEW) => [...rows.filter(x => x.vol.state === 'unsure').map(x => [x.id, x.d, !review.kept[x.id]?.includes(x.d) ? '검토하지 않음' : x.was[4] !== x.naver?.[4] ? '검토한 뒤 값이 달라짐' : null]), ...bad.map(x => [x.id, x.d, '거래량을 정하지 못함'])].filter(x => x[2]);
const odds = () => { const q = raw('KRXODD'), vols = id => { const off = new Set(q.apart[id].days.map(x => x[0])); return Object.fromEntries(q.vol[id].mine.filter(m => m[0] > TO).map(m => [m[0], [m[2], off.has(m[0]) ? null : m[3]]])); };      // 두 출처의 가격이 서로 다른 날의 거래량은 견주지 않는다
  const done = Object.fromEntries(Object.entries(q.days).map(([id, two]) => [id, fill(raw(id), {}, calendar, two, '9999-12-31', vols(id))])), rows = Object.fromEntries(Object.entries(done).map(([id, x]) => [id, x.log])), pick = f => Object.fromEntries(Object.entries(done).map(([id, x]) => [id, x.vlog.filter(f)])), all = Object.entries(rows).flatMap(([id, l]) => l.map(x => ({ id, ...x })));
  return { note: '원본은 고치지 않는다. was 는 원본, now 는 고친 봉이다. 전체 기간의 보완본을 만들 때 now 를 쓴다', rule: { version: VERSION, hash: ruleHash() }, data: { input: Object.fromEntries(Object.keys(rows).map(id => [id, sha(pure(raw(id)))])), source: sha([q.days, q.vol, q.apart]), at: q.at }, cols: K, rows, unsure: all.filter(x => x.vol.state === 'unsure').map(x => [x.id, x.d]), volFixed: pick(x => x.now), volBad: pick(x => !x.now), review: REVIEW, pending: pending(all, Object.entries(done).flatMap(([id, x]) => x.vlog.filter(v => !v.now).map(v => ({ id, ...v })))), history: HISTORY.map(h => h.version === VERSION ? { ...h, swapped: all.filter(x => x.now).length, kept: all.filter(x => !x.now).length, volume: Object.values(done).flatMap(x => x.vlog).filter(x => x.now).length, volumeKept: Object.values(done).flatMap(x => x.vlog).filter(x => !x.now).length } : h) }; };
module.exports = { odd, odds, pending, swapWhy, fill, wrong, ratio, build, cut, shut, calendar, rest, ruleHash, VERSION };
if (require.main === module && process.argv.includes('--odd')) {
  const o = odds(); fs.writeFileSync(path.join(OUT, 'ODD.json'), JSON.stringify(o)); for (const [id, l] of Object.entries(o.rows)) console.log(id, '바꿈', l.filter(x => x.now).length, '그대로', l.filter(x => x.refused).map(x => x.d + ' ' + x.refused).join('; ') || '없음', '| 거래량 불확실', l.filter(x => x.vol.state === 'unsure').map(x => x.d).join() || '없음', '| 정할 것', o.pending.filter(x => x[0] === id).map(x => x[1]).join() || '없음', '| 거래량 고침', o.volFixed[id].length, '못 고침', o.volBad[id].map(x => x.d + ' ' + x.refused).join('; ') || '없음');
} else if (require.main === module) {
  const { made, led } = build(), out = { ...Object.fromEntries(Object.entries(made).map(([k, v]) => [k, v])), LEDGER: led };
  if (process.argv.includes('--check')) { const bad = Object.keys(out).filter(k => fs.readFileSync(path.join(OUT, k + '.json'), 'utf8') !== JSON.stringify(out[k])); if (bad.length) { console.error('다름: ' + bad); process.exit(1); } console.log('보완본이 원본에서 다시 만든 것과 같음'); }
  else { fs.mkdirSync(OUT, { recursive: true }); for (const [k, v] of Object.entries(out)) fs.writeFileSync(path.join(OUT, k + '.json'), JSON.stringify(v)); }
  for (const [id, l] of Object.entries(led.rows)) console.log(id, '채움', l.filter(x => x.now).length, '거부', l.filter(x => x.refused).map(x => x.d + ' ' + x.refused).join('; ') || '없음', '| 신호', JSON.stringify(led.signals[id]));
  console.log('C', JSON.stringify(led.C), '| 체결', JSON.stringify(led.fills));
}
