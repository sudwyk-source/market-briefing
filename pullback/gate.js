// 확인 기간(2023-2026)을 시작해도 되는지 보는 곳. 조건은 여기 한 곳에만 둔다. run.js 의 --confirm 이 begin 을 부른다
// node pullback/gate.js         지금 어느 단계이고 무엇이 모자란지 본다. 아무것도 쓰지 않고 신호나 성과를 계산하지 않는다
// node pullback/gate.js --seal  전체 기간 보완본(data/history/full/)이 다 있고 정하지 못한 거래량이 없을 때, 쓸 자료를 모두 해시로 고정해 filled/FULL.json 을 만든다. 승인은 넣지 않는다
//
// 단계: none 자료 준비 전 → review 자료 검토 중 → volume 거래량 결정 완료 → data 자료 사용 승인 → ready 최종 실행 승인 → running 실행 중 → done 완료 / failed 실패
// FULL.json = { seal, made 고정한 시각, rule {version, hash}, period {from, to}, node, args [], span {종목: [첫날, 마지막 날, 봉 수]}, left {국내 종목: {halt, unknown}}, files {경로: 해시}, approvals {volume, data, run} }
//   seal 은 approvals 를 뺀 나머지의 해시다. 자료, 규칙, 코드, 기간, 실행 프로그램의 판 가운데 하나라도 달라지면 seal 이 달라지고 앞의 승인은 모두 힘을 잃는다
//   approvals 의 각 칸은 { seal, at 승인한 시각, by, scope }. 사용자가 승인한 뒤에만 적는다. volume 불확실한 거래량의 원본을 최종 검증에 씀, data 이 자료를 최종 검증에 씀, run 한 번 실행함. 앞의 것 없이 뒤의 것만 있으면 인정하지 않는다
//   scope 는 그 칸의 이름(volume, data, run)과 똑같아야 한다. 자료의 승인을 실행의 승인으로 쓰지 못한다. at 은 시간대까지 적은 시각(2027-01-01T09:00:00+09:00)이고 지금보다 앞이며, 자료를 받은 때보다 뒤다
//   「자료를 받은 때」는 쓰는 자료 가운데 가장 늦게 받은 것의 때다. 목록(index.json)을 받은 때만 보면, 그 뒤에 새로 받은 거래량 대조를 보지 않고 한 승인이 지나간다(TIMED, latest)
//   승인은 자료를 고정한 때(made)보다도 뒤여야 한다. 받은 때를 적지 않는 자료(달력, 환율, 지급일, 폐지일, 정지일, 예외)가 바뀌면 다시 고정해야 하고, 그때 made 가 새로 적히므로 앞의 승인 시각을 옮겨 적어도 통하지 않는다
//   by 는 WHO 에 적은 글과 똑같아야 한다. 승인하는 사람은 사용자 한 명이고, 비슷해 보이거나 보이지 않는 글자를 하나씩 막는 것보다 정한 글 하나만 받는 쪽이 빈틈이 없다
//   시각은 volume → data → run 의 차례로 뒤여야 한다. 같은 시각도 인정하지 않는다. 세 승인은 따로 정하는 일이라, 시각이 같으면 하나를 베껴 적은 것과 가를 수 없기 때문이다
// RUN.json 은 시작한 순간에 만든다. 있으면 어떤 상태든 다시 시작하지 않는다. 도중에 꺼지거나 실패해도 결과의 일부를 보았을 수 있으므로 사용자가 정할 때까지 막는다
//   이 파일만 지워도 다시 돌지 않도록 git 의 이력에도 있었는지 본다. git 이 없거나 저장소를 읽지 못하거나 이력의 일부만 받은 복사본이면 「없었다」가 아니라 「모른다」이므로 막는다. 컴퓨터가 통째로 사라지면 알 수 없으므로, 실행하기 직전에 RUN.json 을 올리는 순서를 FILL.md 에 적어 두었다
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), PERIOD = { from: '2023-01-01', to: '2026-12-31' }, DESIGN = '2022-12-31', STEPS = ['volume', 'data', 'run'], WHO = ['사용자'];
const H = 'data/history', FULL = H + '/filled/FULL.json', ODD = H + '/filled/ODD.json', LEDGER = H + '/filled/LEDGER.json', UNI = H + '/UNIVERSE.json', RUN = H + '/filled/RUN.json', EXC = H + '/EXCEPT.json', fullOf = id => `${H}/full/${id}.json`;
const CODE = ['engine.js', 'account.js', 'load.js', 'run.js', 'gate.js', 'krx_fill.js'].map(f => 'pullback/' + f);
// 쓸 종목의 고정 목록(UNIVERSE.json)의 해시와, 계산이 이름으로 찾는 지수. 목록을 바꾸려면 이 줄도 함께 고쳐야 한다. 시험에서는 o.list, o.need 로 가상 목록의 것을 준다
const LIST = 'aeebb683a5e3818c26a8ad8687baf6484c2463a6b367e7fc7bbb7a0245ea5a8d', NEED = ['SPYM', 'SPY', 'QQQ', 'SOXX'];
const FIXED = [UNI, ODD, LEDGER, 'data/closed-days.json', ...['index', 'USDKRW', 'PAYDATES', 'ENDS', 'GAPS', 'KRXDAYS', 'USDAYS', 'KRXCHECK', 'KRXSOURCE', 'KRXODD', 'KRXTHIRD'].map(f => `${H}/${f}.json`), ...CODE];
// 받은 때를 스스로 적어야 하는 자료와 그 칸. at(generated)은 받기 시작한 때, done 은 다 받은 때다. 둘 다 있어야 한다. 시작한 때만 있으면 받는 도중이거나 도중에 꺼진 것과 가를 수 없고, 다 받기 전의 승인이 지나간다
// 받은 때가 없는 나머지(환율은 index 와 함께 받음, 달력, 지급일, 폐지일, 정지일, 목록, 보완본, 거래량 결정)는 seal 과 고정한 때(made)가 지킨다. 한 글자라도 바뀌면 seal 이 달라지고, 다시 고정하면 made 가 그 뒤가 되어 앞의 승인 시각을 쓸 수 없다. 그런 파일이 나중에 받은 때를 적기 시작하면 그것도 센다
const TIMED = { index: 'generated', KRXODD: 'at', KRXSOURCE: 'at', KRXTHIRD: 'at' }, STAMP = ['generated', 'at', 'done'];
// 더 조사해서 사용자가 확인해야 하는 예외의 크기. 이보다 짧아도 까닭과 출처는 있어야 한다. LONG 이어서 멈춘 거래일, MANY 상장한 뒤로 멈춘 거래일의 합. 지금 자료에서 확인된 정지는 삼성전자의 액면분할 때 3거래일이 가장 길다
const LONG = 5, MANY = 20, KINDS = ['cash', 'trade', 'none'];
const doneOf = id => `${H}/filled/${id}.json`, K = ['o', 'h', 'l', 'c', 'v'], FXGAP = 7;
const sha = x => crypto.createHash('sha256').update(x).digest('hex'), MD = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], day = d => { if (typeof d !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d)) return false; const [y, m, x] = [+d.slice(0, 4), +d.slice(5, 7), +d.slice(8)]; return m >= 1 && m <= 12 && x >= 1 && x <= MD[m - 1] && (m !== 2 || x < 29 || (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))); }, STOP = '실행하지 않았습니다';
const at = (root, p) => path.join(root, p), has = (root, p) => fs.existsSync(at(root, p)), json = (root, p) => JSON.parse(fs.readFileSync(at(root, p), 'utf8'));
const plain = o => o && typeof o === 'object' && !Array.isArray(o);
// 시간대까지 적은 시각을 밀리초로. 없는 날짜나 모양이 다른 글은 NaN
const when = v => { const q = typeof v === 'string' && v.match(/^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/); return q && day(q[1]) ? Date.parse(v) : NaN; };
// 그 시장의 현지 날짜와 시각(HH:MM)을 밀리초로. 서머타임은 그날의 시간대 차이로 저절로 들어간다
const ZONE = { USD: 'America/New_York', KRW: 'Asia/Seoul' }, local = (ccy, d, hm) => { const u = Date.parse(`${d}T${hm}:00Z`), z = t => { const q = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONE[ccy], hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(t).map(x => [x.type, x.value])); return Date.parse(`${q.year}-${q.month}-${q.day}T${q.hour}:${q.minute}:00Z`) - t; }; return u - z(u - z(u)); };
// 정한 목록과 실제 자료가 같은가. 목록(index.json)과 시세 파일에서 함께 빼면 서로는 맞아 보이므로, 따로 고정한 목록과 견준다
function roster(u, X, o = {}) {
  if (!plain(u) || !plain(u.tickers) || !plain(u.out) || !plain(u.need)) return '종목의 고정 목록(UNIVERSE.json)의 모양이 잘못됨'; const need = o.need || NEED, all = Object.keys(u.tickers), out = Object.keys(u.out), ids = Object.keys(X), text = v => typeof v === 'string' && v.trim();
  for (const id of need) { if (!u.tickers[id] || !text(u.need[id])) return `필수 지수가 고정 목록에 없음 (${id})`; if (u.out[id]) return `필수 지수는 뺄 수 없음 (${id})`; }
  for (const id of all) { const x = u.tickers[id]; if (!text(x?.why) || !text(x.use) || !day(x.since)) return `넣은 까닭이나 쓰임의 기록이 없음 (${id})`; } for (const id of out) if (!u.tickers[id] || !day(u.out[id]?.on) || !text(u.out[id].why)) return `뺀 까닭의 기록이 없음 (${id})`;
  const want = all.filter(id => !u.out[id]), no = want.filter(id => !ids.includes(id)), more = ids.filter(id => !want.includes(id)); if (no.length) return `고정한 종목이 자료에 없음 (${no.join(', ')})`; if (more.length) return `고정 목록에 없는 종목이 자료에 있음 (${more.join(', ')})`;
  const w = want.find(id => ['ccy', 'sector', 'since'].some(k => u.tickers[id][k] !== X[id][k])); return w ? `고정 목록과 통화, 분류, 상장일이 다름 (${w})` : null;
}

// 거래량 결정 기록(ODD.json)이 스스로 맞는가. 문제를 적은 글, 없으면 null. again 은 원천 자료에서 지금 다시 만든 기록이고, 저장된 것과 한 글자라도 다르면 받지 않는다
function oddWrong(q, kr, again) {
  if (!plain(q)) return '거래량 결정 기록의 모양이 잘못됨';
  for (const k of ['pending', 'unsure']) {
    if (!Array.isArray(q[k])) return `${k} 가 배열이 아님`;
    const seen = new Set(); for (const x of q[k]) { if (!Array.isArray(x) || !kr.includes(x[0]) || !day(x[1]) || (k === 'pending' && !(typeof x[2] === 'string' && x[2]))) return `${k} 의 항목이 잘못됨 (${JSON.stringify(x)})`; const id = x[0] + x[1]; if (seen.has(id)) return `${k} 에 같은 날이 두 번 있음 (${x[0]} ${x[1]})`; seen.add(id); }
  }
  for (const k of ['rows', 'volBad', 'volFixed']) if (!plain(q[k]) || !kr.every(id => Array.isArray(q[k][id]))) return `${k} 에 빠진 종목이 있음`;
  const on = (k, id, d) => q[k].some(x => x[0] === id && x[1] === d);
  for (const id of kr) {
    for (const x of q.volBad[id]) if (!x.now && !on('pending', id, x.d)) return `정하지 못한 거래량이 pending 에 없음 (${id} ${x.d})`;
    for (const x of q.rows[id]) if (x.vol?.state === 'unsure') { if (!on('unsure', id, x.d)) return `불확실한 거래량이 unsure 에 없음 (${id} ${x.d})`; if (!q.review?.kept?.[id]?.includes(x.d) && !on('pending', id, x.d)) return `검토하지 않은 불확실한 거래량 (${id} ${x.d})`; }
  }
  if (JSON.stringify(again) !== JSON.stringify(q)) return '저장된 거래량 결정이 지금 원천 자료에서 다시 만든 것과 다름';
  return null;
}
// 자료가 확인 기간을 빠짐없이 덮는가. 첫날과 마지막 날만 보면 가운데가 비어도 모르므로, 거래소가 연 날의 목록과 날마다 견준다. 값의 크기와 앞뒤만 보고 신호나 성과는 계산하지 않는다
// 거래소가 연 날은 시세와 따로 만든 달력(KRXDAYS, USDAYS 는 2024년까지, 그 뒤는 closed-days.json)에서 온다. 시세에서 달력을 만들면 모두 함께 빠진 날을 찾지 못한다
const step = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function context(root) {
  const cl = json(root, 'data/closed-days.json'), old = { KRW: json(root, H + '/KRXDAYS.json'), USD: json(root, H + '/USDAYS.json') }, open = {}, last = {};
  for (const c of ['KRW', 'USD']) {
    const a = old[c]; if (![a.from, a.to, cl.from, cl.to].every(day) || !Array.isArray(a.closed) || !Array.isArray(cl[c]) || cl.from > step(a.to, 1) || cl.to < PERIOD.to) throw new Error(`거래일 달력이 확인 기간을 덮지 않음 (${c})`);
    const off = new Set([...a.closed.filter(d => d <= a.to), ...cl[c].filter(d => d > a.to)]), on = new Set(a.open || []); open[c] = []; for (let t = Date.parse(a.from), z = Date.parse(PERIOD.to); t <= z; t += 864e5) { const q = new Date(t), w = q.getUTCDay(), d = q.toISOString().slice(0, 10); if (on.has(d) || (w && w < 6 && !off.has(d))) open[c].push(d); } last[c] = open[c].at(-1);
  }
  const shut = {}; for (const c of ['KRW', 'USD']) { const hm = cl.hours?.[c]?.[last[c]]?.[1] || cl.usual?.[c]?.[1], w = cl.wait?.[c]; if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hm || '') || !(Number.isInteger(w) && w >= 0)) throw new Error(`달력에 마감 시각이 없음 (${c})`); shut[c] = local(c, last[c], hm) + w * 6e4; }
  return { open, last, shut, night: local('KRW', step(last.KRW, 1), '00:00'), gap: json(root, H + '/GAPS.json'), end: json(root, H + '/ENDS.json').end || {}, pay: json(root, H + '/PAYDATES.json').pay || {}, index: json(root, H + '/index.json'), exc: has(root, EXC) ? json(root, EXC) : {} };
}
const num = v => typeof v === 'number' && isFinite(v);
// 자료를 받은 때. 마지막 거래일의 마감 뒤(확정을 기다리는 시간까지 지난 뒤)이고 지금보다 앞이어야 한다. 날짜만 보면 마감 전에 받은 것도 지나간다
// 다른 파일의 때가 지금보다 뒤인지는 latest 가 모두 본다. 국내 거래량 대조(KRXODD)는 애프터마켓의 거래가 더해지므로 마지막 거래일의 자정이 지난 뒤에 받은 것이어야 한다
function fresh(root, X, now) {
  const t = when(X.index.generated), g = `자료를 받은 때(${String(X.index.generated).slice(0, 40)})`, c = X.shut.USD > X.shut.KRW ? 'USD' : 'KRW'; if (!(t > 0)) return `${g}가 시간대까지 적은 바른 시각이 아님`; if (t > now) return `${g}가 지금보다 뒤임`; if (t < X.shut[c]) return `${g}가 마지막 거래일(${X.last[c]})의 종가가 확정되는 때(${new Date(X.shut[c]).toISOString()})보다 앞임`;
  for (const k of ['KRXODD', 'KRXSOURCE', 'KRXTHIRD']) { const v = json(root, `${H}/${k}.json`).at, q = when(v); if (!(q > 0)) return `${k} 를 받은 때가 바른 시각이 아님 (${String(v).slice(0, 40)})`; if (k === 'KRXODD' && q < X.night) return `국내 거래량 대조가 마지막 거래일(${X.last.KRW})이 끝나기 전의 것임 (${v})`; } return null;
}
// 국내 대조 자료 세 개가 필요한 날을 실제로 담고 있는가. 받은 때와 다 받은 때가 바른 모양이어도, 그 안에 견주어야 할 날이 없으면 확인한 것이 아니다. 거래량 결정(ODD.json)을 다시 만드는 함수는 KRXODD 만 읽으므로 나머지 둘이 오래되거나 비어 있어도 알아채지 못한다
// KRXODD    국내 종목마다 원본에 거래가 있던 날을 네이버 · 다음과 빠짐없이 견주었어야 한다. both 견준 날의 수, from 견준 첫날(분할 전은 가격 기준이 달라 뺀다), blind 한쪽 출처에 봉이 없던 날
// KRXSOURCE 2022년까지 채운 봉(KRXCHECK 의 found)마다 네이버와 다른 회사의 값(다음 또는 거래소)이 있어야 한다. fchart 는 같은 회사, yahoo 는 원본과 같은 출처라 세지 않는다
// KRXTHIRD  두 출처의 거래량이 달랐던 날(volBad)마다 제3출처의 값이 있어야 하고, 그때 본 세 값이 지금 자료와 같아야 한다. 볼 날의 목록은 KRXODD 에서 나오므로 KRXODD 를 다 받은 뒤에 받은 것이어야 한다
const seoul = t => new Date(t + 9 * 36e5).toISOString().slice(0, 10), INDEP = ['daum', 'krx'];
function sources(root, X, odd, kr, T) {
  const O = json(root, H + '/KRXODD.json'), S = json(root, H + '/KRXSOURCE.json'), Q = json(root, H + '/KRXTHIRD.json'), C = json(root, H + '/KRXCHECK.json'), bad = (k, w) => `${k} 가 필요한 날을 담고 있지 않음: ${w}`, late = (q, l) => { const z = seoul(when(q.done ?? q.at)), d = l.filter(day).sort().at(-1); return d > z ? d : null; };
  if (!plain(O.days) || !plain(O.vol) || !plain(O.apart)) return bad('KRXODD', '대조한 내용이 없음'); if (O.err !== undefined && !plain(O.err)) return bad('KRXODD', '받지 못한 출처의 기록이 잘못됨');
  for (const id of kr) { const v = O.vol[id], e = ['naver', 'daum'].find(n => O.err?.[`${n} ${id}`]); if (!plain(O.days[id]) || !plain(v) || !Array.isArray(v.mine) || !Array.isArray(O.apart[id]?.days)) return bad('KRXODD', `${id} 의 대조가 없음`); if (e) return bad('KRXODD', `${id} 를 ${e} 에서 받지 못했음 (${String(O.err[`${e} ${id}`]).slice(0, 60)})`);
    const f = T[id], cut = Object.keys(f.split || {}).filter(day).sort().at(-1) || f.d[0], on = new Map(f.d.map((d, i) => [d, f.v[i]])); if (!day(v.from) || v.from > cut) return bad('KRXODD', `${id} 를 ${v.from} 부터만 견줌 (${cut}부터 견주어야 함)`);
    const none = new Set(['네이버에 봉이 없음', '다음에 봉이 없음'].flatMap(k => O.blind?.[id]?.[k] || []).filter(d => on.get(d) > 0 && d >= v.from)), n = f.d.filter((d, i) => d >= v.from && f.v[i] > 0).length; if (none.size) return bad('KRXODD', `${id} 를 견주지 못한 날이 있음 (${[...none].slice(0, 3)})`); if (v.both !== n) return bad('KRXODD', `${id} 를 견준 날이 ${v.both}일인데 원본에 거래가 있는 날은 ${n}일임`); }
  const a = late(O, [...Object.values(O.days).flatMap(x => Object.keys(x)), ...Object.values(O.vol).flatMap(x => (x.mine || []).map(m => m[0]))]); if (a) return `KRXODD 에 받은 때보다 뒤의 날이 있음 (${a})`;
  if (!day(S.to) || S.to < DESIGN || !plain(S.src)) return bad('KRXSOURCE', `${DESIGN} 까지 견준 기록이 없음`); if (seoul(when(S.at)) <= S.to) return `KRXSOURCE 를 받은 때(${S.at})가 견준 기간의 끝(${S.to})보다 앞임`;
  for (const id of kr) { const no = Object.keys(C.tickers?.[id]?.found || {}).filter(d => !INDEP.some(n => Array.isArray(S.src[n]?.[id]?.days?.[d]))); if (no.length) return bad('KRXSOURCE', `${id} 의 채운 봉을 다른 회사의 출처와 견주지 않음 (${no.slice(0, 3)}${no.length > 3 ? ` 등 ${no.length}일` : ''})`); }
  if (!plain(Q.tickers)) return bad('KRXTHIRD', '대조한 내용이 없음'); if (when(Q.at) < when(O.done ?? O.at)) return `KRXTHIRD 를 받은 때(${Q.at})가 KRXODD 를 다 받은 때(${O.done ?? O.at})보다 앞임. 제3출처에서 볼 날이 정해지기 전의 것이므로 다시 받아야 함`;
  for (const id of kr) for (const x of odd.volBad[id]) { const q = Q.tickers[id]?.[x.d], got = Object.values(q?.third || {}).filter(y => Array.isArray(y?.that) && num(y.that[0]) && y.that[0] > 0); if (!plain(q)) return bad('KRXTHIRD', `두 출처의 거래량이 다른 날이 없음 (${id} ${x.d})`); if (!got.length) return bad('KRXTHIRD', `제3출처에서 받은 값이 없음 (${id} ${x.d})`); const w = ['was', 'naver', 'daum'].find(k => q[k] !== x[k]); if (w) return bad('KRXTHIRD', `그때 본 ${w} 값이 지금 자료와 다름 (${id} ${x.d})`); }
  const b = late(Q, Object.values(Q.tickers).flatMap(x => Object.keys(x))); return b ? `KRXTHIRD 에 받은 때보다 뒤의 날이 있음 (${b})` : null;
}
// 종목 코드를 칸 이름으로 쓰는 자료에 모르는 종목이 있는가. 코드를 잘못 적은 예외는 아무 일도 하지 않으므로, 적은 사람은 처리한 줄 알고 계산은 모르는 채로 지나간다
function strangers(root, X, ids) {
  const l = [['GAPS.json 의 거래 정지 기록', X.gap.halt], ['GAPS.json 의 자료 누락 기록', X.gap.missing], ['배당 지급일 기록', X.pay], ['KRXCHECK', json(root, H + '/KRXCHECK.json').tickers], ['KRXODD', json(root, H + '/KRXODD.json').days], ['KRXTHIRD', json(root, H + '/KRXTHIRD.json').tickers]]; for (const [n, o] of l) { if (o !== undefined && !plain(o)) return `${n}의 모양이 잘못됨`; const id = Object.keys(o || {}).find(k => !ids.includes(k)); if (id) return `${n}이 모르는 종목을 가리킴 (${id})`; }
  for (const k of ['closed', 'absent']) { const c = Object.keys(X.gap[k] || {}).find(c => !X.open[c]); if (c) return `GAPS.json 의 ${k} 가 모르는 시장을 가리킴 (${c})`; } return null;
}
// 거래가 없던 날의 가격. 거래가 없으면 새 가격도 없으므로 네 가격이 모두 앞날의 종가와 같아야 한다(지금 자료의 거래 없는 날은 모두 그렇다). 이 자료의 가격은 분할을 반영한 값이라, 정지 동안 분할이 있어도 봉에는 변화가 없는 것이 맞다
// 분할 비율만큼 바뀌었으면 분할이 반영되지 않은 구간이 섞인 것이라 받지 않는다. 권리락처럼 거래소가 기준가격을 새로 정한 날은 예외 기록에 base { on 그날, was 앞날의 종가, now 그날의 값, src, why } 를 따로 적은 것만 받는다. 정지의 까닭과 가격이 바뀐 까닭은 다른 일이다
function still(f, since, notes) {
  for (let i = 0; i < f.d.length; i++) { const d = f.d[i]; if (d < since || f.v[i] !== 0) continue; const [o, h, l, c] = K.map(k => f[k][i]), p = i ? f.c[i - 1] : null, eq = (a, b) => Math.abs(a / b - 1) <= 1e-9; if (!eq(h, l) || !eq(o, l) || !eq(c, l)) return `거래가 없는 날에 가격이 움직임 (${d}, 시가 ${o} 고가 ${h} 저가 ${l} 종가 ${c})`; if (p === null || eq(c, p)) continue;
    const cut = Object.entries(f.split || {}).find(([x, r]) => Math.abs(Date.parse(x) - Date.parse(d)) <= 31 * 864e5 && [r, 1 / r].some(r => Math.abs(c / p / r - 1) <= .02)); if (cut) return `거래가 없는 날의 가격이 분할 비율(${cut[0]}, ${cut[1]}배)만큼 바뀜. 분할이 반영되지 않은 가격이 섞임 (${d}, ${p} → ${c})`;
    const n = notes.find(x => x?.from <= d && d <= x?.to && plain(x.base) && x.base.on === d)?.base; if (!n) return `거래가 없는 날에 가격이 바뀐 근거(base)가 없음 (${d}, ${p} → ${c})`; const w = n.was !== p || n.now !== c ? '적은 값이 실제 봉과 다름' : source(n); if (w) return `거래가 없는 날에 가격이 바뀐 근거가 잘못됨: ${w} (${d})`; }
  for (const x of notes) if (x?.base !== undefined) { const i = plain(x.base) ? f.d.indexOf(x.base.on) : -1; if (i < 1 || f.v[i] !== 0 || f.c[i] === f.c[i - 1] || !(x.from <= x.base.on && x.base.on <= x.to)) return `가격이 바뀐 근거(base)가 자료에 없는 일을 가리킴 (${x.base?.on})`; }
  return null;
}
// 쓰는 자료를 받은 때 가운데 가장 늦은 것. 읽은 파일마다 맨 위 칸의 generated, at, done 을 모두 본다. { at } 또는 { why }
function latest(root, files, now) {
  let at0 = -Infinity, from = null; for (const p of files) { if (!p.endsWith('.json')) continue; const f = json(root, p); if (!plain(f)) continue; const id = path.basename(p, '.json'), need = p === `${H}/${id}.json` ? TIMED[id] : null; for (const k of STAMP) { if (!(k in f) && k !== need && !(need && k === 'done')) continue; const t = when(f[k]); if (!(t > 0)) return { why: k === 'done' && !(k in f) ? `${id} 를 다 받은 때(done)가 없음. 받는 도중에 멈춘 자료일 수 있으므로 다시 받아야 함` : `${id} 를 받은 때(${k})가 시간대까지 적은 바른 시각이 아님 (${String(f[k]).slice(0, 40)})` }; if (t > now) return { why: `${id} 를 받은 때(${k})가 지금보다 뒤임 (${f[k]})` }; if (k === 'done' && need && t < when(f[need])) return { why: `${id} 를 다 받은 때가 받기 시작한 때보다 앞임 (${f.done})` }; if (t > at0) { at0 = t; from = `${id}.${k}`; } } }
  return { at: at0, from };
}
// 예외의 근거. EXCEPT.json = { early {종목: {from 첫 시세, since 상장일}}, halt {종목: [{from, to}]}, cause {종목: [{from, to}]} } 이고 칸마다 src 원문의 주소, why 까닭, by 확인한 사람(WHO), on 확인한 날이 있어야 한다. 날짜는 자료와 똑같아야 한다
// halt 는 길거나 많거나 마지막 날까지 이어진 것, cause 는 그보다 짧은 것이다. cause 에는 까닭과 출처까지만 있으면 되고 by 와 on 은 없어도 된다. 거래 정지가 아니라 그날 거래가 한 건도 없었던 것도 까닭과 출처를 적는다
// 사용자가 원문을 보고 확인한 뒤에만 적는다. ask 는 아직 확인하지 않은 후보이고 여기서는 읽지 않는다
const source = x => !/^https?:\/\/[^\s/]+\.[^\s/]+/.test(x.src || '') ? '확인한 기록에 원문의 주소(src)가 없음' : !(typeof x.why === 'string' && x.why.trim()) ? '확인한 기록에 까닭(why)이 없음' : null, person = (x, b, now) => !WHO.includes(x.by) ? '확인한 사람(by)이 잘못됨' : !day(x.on) || x.on < b || now && Date.parse(x.on + 'T00:00:00+09:00') > now ? `확인한 날(on)이 잘못됨 (${x.on})` : null;
const proof = (x, k, a, b, now, brief) => !plain(x) ? `확인한 기록이 EXCEPT.json 에 없음` : x.from !== a || x[k] !== b ? `확인한 기록의 날짜가 자료와 다름 (${x.from}~${x[k]})` : source(x) || (brief ? null : person(x, b, now));
// 상장폐지(현금 합병 포함)의 기록. ENDS.json 의 end 는 { 종목: { d 정리한 날, last 마지막으로 거래한 날, px 1주에 받은 금액, kind, src, why, by, on } }. 계산은 d 에 px 로 정리하므로 둘이 틀리면 성과가 그대로 틀린다
// kind 는 px 를 무엇으로 정했는지다. cash 받은 현금(0보다 큼), trade 마지막으로 거래된 값(그날의 종가와 같음), none 받은 것이 없음(0). last 는 실제 봉에서 거래량이 있는 마지막 날과 같아야 한다. 시세가 끊긴 것을 폐지라고 적는 것과 가르기 위해서다
function ended(f, e, now) {
  if (!plain(e) || !day(e.d) || !(num(e.px) && e.px >= 0)) return '상장폐지 기록이 잘못됨'; const no = w => `상장폐지의 근거가 모자람: ${w}`, i = f.v.findLastIndex(v => v > 0); if (!day(e.last)) return no('마지막으로 거래한 날(last)이 없음'); if (e.last > e.d) return no(`마지막으로 거래한 날(${e.last})이 정리한 날(${e.d})보다 뒤임`); if (e.last !== f.d[i]) return no(`마지막으로 거래한 날(${e.last})이 실제 시세(${f.d[i] || '없음'})와 다름`);
  if (!KINDS.includes(e.kind)) return no('1주에 받은 금액을 무엇으로 정했는지(kind)가 없음'); if (e.kind === 'none' ? e.px !== 0 : e.px === 0) return no(e.px ? `받은 것이 없다고 적었는데 금액이 있음 (${e.px})` : '금액이 0인데 받은 것이 없다는 기록(kind none)이 아님'); if (e.kind === 'trade' && Math.abs(e.px - f.c[i]) > 1e-9 * f.c[i]) return no(`마지막으로 거래된 값(${f.c[i]})과 다름 (${e.px})`); const w = source(e) || person(e, e.d, now); return w ? no(w) : null;
}
// 상장 전 시세와 오래 멈춘 거래. 계산은 상장일 전의 봉과 거래가 없던 날을 저절로 빼므로, 상장일이나 정지일을 틀리게 적으면 자료가 조용히 줄어든다. 그래서 근거를 따로 확인한 것만 받는다
function odder(f, X, end) {
  const id = f.id, since = X.index.tickers[id].since, E = plain(X.exc) ? X.exc : {}, bad = ['early', 'halt', 'cause'].find(k => E[k] !== undefined && !plain(E[k])); if (bad) return `EXCEPT.json 의 ${bad} 모양이 잘못됨`;
  const early = E.early?.[id]; if (f.d[0] < since) { const w = proof(early, 'since', f.d[0], since, X.now); if (w) return `상장일(${since})보다 앞선 시세가 있음 (${f.d[0]}부터). ${w}`; } else if (early) return '상장 전 시세가 없는데 확인한 기록이 있음';
  const list = X.open[f.ccy].filter(d => d >= since && d >= f.d[0] && d <= end), at = new Map(f.d.map((d, i) => [d, i])), runs = []; let run = null, sum = 0; for (const d of list) { if (at.has(d) && f.v[at.get(d)] > 0) { run = null; continue; } sum++; if (run) { run.to = d; run.n++; } else runs.push(run = { from: d, to: d, n: 1 }); }
  // 거래 정지라고 적은 날이 실제 봉과 맞는가. 거래가 있던 날을 정지라고 적으면 그 기록 전체를 믿을 수 없다
  const H0 = X.gap.halt?.[id] ?? [], yes = H0.filter(d => at.has(d) && f.v[at.get(d)] > 0); if (yes.length) return `거래 정지로 적은 날에 실제 거래가 있음 (${yes.slice(0, 3).join(', ')}${yes.length > 3 ? ` 등 ${yes.length}일` : ''})`; const off = H0.find(d => !list.includes(d)); if (off) return `거래 정지로 적은 날이 거래일이 아니거나 상장한 동안이 아님 (${off})`;
  const l = E.halt?.[id] ?? [], s0 = E.cause?.[id] ?? []; if (!Array.isArray(l) || !Array.isArray(s0)) return 'EXCEPT.json 의 거래 정지 기록이 배열이 아님'; const used = new Set();
  for (const q of runs) { const last = q.to === list.at(-1), x = l.find(y => y?.from === q.from) ?? l.find(y => y?.to === q.to); if (x) used.add(x);
    if (!x && q.n <= LONG && !last && sum <= MANY) { const y = s0.find(y => y?.from === q.from) ?? s0.find(y => y?.to === q.to), w = proof(y, 'to', q.from, q.to, X.now, true); if (y) used.add(y); if (w) return `거래가 없는 날의 까닭과 출처가 없음 (${q.from}~${q.to}, ${q.n}거래일). ${w}`; continue; }
    const w = proof(x, 'to', q.from, q.to, X.now); if (w) return `${last ? `거래가 없는 날이 ${X.end[id] ? '상장폐지일' : '마지막 거래일'}까지 이어짐` : q.n > LONG ? `거래가 ${LONG}거래일 넘게 멈춤` : `거래가 없는 날이 모두 ${sum}일임`} (${q.from}~${q.to}, ${q.n}거래일). ${w}`; }
  return [...l, ...s0].some(x => !used.has(x)) ? '거래 정지를 확인한 기록이 자료에 없는 때를 가리키거나 겹침' : still(f, since, [...l, ...s0]);
}
// 날짜의 모양과 차례, 값의 개수. 원본에도 쓴다
function shape(f) {
  if (!plain(f) || !Array.isArray(f.d) || !f.d.length) return '날짜가 없음'; const e = f.d.findIndex(d => !day(d)); if (e >= 0) return `날짜가 아닌 값 (${f.d[e]})`;
  for (let i = 1; i < f.d.length; i++) if (f.d[i] <= f.d[i - 1]) return `${f.d[i] === f.d[i - 1] ? '같은 날이 두 번 있음' : '날짜의 차례가 거꾸로임'} (${f.d[i]})`;
  const k = K.find(k => !Array.isArray(f[k]) || f[k].length !== f.d.length); return k ? `${k} 의 개수가 날짜와 다름` : null;
}
// 하루하루의 값. 네 가격은 0보다 큰 유한한 수이고 저가 <= 시가, 종가 <= 고가. 거래량은 0 이상의 정수
function values(f) {
  for (let i = 0; i < f.d.length; i++) { const [o, h, l, c, v] = K.map(k => f[k][i]), t = 1e-9; if (![o, h, l, c].every(x => num(x) && x > 0)) return `가격이 아닌 값 (${f.d[i]})`; if (h < Math.max(o, c, l) * (1 - t) || l > Math.min(o, c) * (1 + t)) return `시가나 종가가 고가 · 저가 밖 (${f.d[i]})`; if (!Number.isInteger(v) || v < 0) return `거래량이 아닌 값 (${f.d[i]})`; } return null;
}
// 상장일부터 확인 기간의 마지막 거래일까지 연 날이 모두 있는가. 빠져도 되는 것은 GAPS.json 에 적은 거래 정지뿐이고(까닭과 출처, 실제 봉과 맞는지는 odder 가 본다), 상장폐지는 ENDS.json 에 적힌 날까지만 있으면 된다
function covers(f, X) {
  const id = f.id, ccy = f.ccy, x = X.index.tickers[id], since = x?.since; if (!X.open[ccy]) return `모르는 통화 (${ccy})`; if (!day(since)) return '상장일의 기록이 없음'; if (f.d[0] > since) return `상장일(${since})부터가 아님 (${f.d[0]}부터)`;
  const H0 = X.gap.halt?.[id] ?? []; if (!Array.isArray(H0) || H0.some((d, i) => !day(d) || H0.indexOf(d) !== i)) return 'GAPS.json 의 거래 정지일이 날짜의 배열이 아니거나 겹침';
  const e = X.end[id], list = X.open[ccy], end = e ? list.filter(d => d <= e.d).at(-1) : X.last[ccy], halt = new Set(H0), shut = new Set(X.gap.closed?.[ccy] || []); if (e !== undefined && !(plain(e) && day(e.d) && num(e.px) && e.px >= 0)) return '상장폐지 기록이 잘못됨';
  if (e && e.d < since) return `상장폐지일(${e.d})이 상장일(${since})보다 앞임`; if (e && e.d < f.d[0]) return `상장폐지일(${e.d})이 첫 시세(${f.d[0]})보다 앞임`; if (!end || !list.some(d => d >= since && d <= end)) return `상장일(${since})부터 ${e ? `상장폐지일(${e.d})` : '마지막 거래일'}까지 거래일이 없음`;
  let q = f.d.at(-1); if (q > end) return `${e ? '상장폐지일' : '마지막 거래일'}(${end}) 뒤의 봉이 있음 (${q})`; const on = new Set(list), own = new Set(f.d), no = list.filter(d => d >= f.d[0] && d <= end && !own.has(d) && !halt.has(d)); if (no.length) return no[0] > q ? `확인 기간의 마지막 거래일(${end})까지 없음 (${q}까지)` : `거래일이 빠짐 (${no.slice(0, 3).join(', ')}${no.length > 3 ? ` 등 ${no.length}일` : ''})`;
  const odd = f.d.find((d, i) => !on.has(d) && (!shut.has(d) || f.v[i] > 0)); return odd ? `거래소가 쉰 날의 봉이 있음 (${odd})` : odder(f, X, end) || (e ? ended(f, e, X.now) : null);
}
// 목록(index.json)에 적힌 것과 파일이 같은가. 배당과 분할은 시세와 함께 받으므로 받은 때가 마지막 거래일 뒤인지도 본다. 배당이 없는 것과 받지 못한 것은 파일만으로 가를 수 없어 목록의 건수와 견준다
function listed(f, X) {
  const x = X.index.tickers[f.id], q = ['ccy', 'sector', 'since'].find(k => f[k] !== x[k]); if (q) return `${q} 가 목록과 다름 (${f[q]}, 목록 ${x[q]})`; const w = ['pay', 'end', 'miss'].find(k => k in f); if (w) return `종목 파일에 있으면 안 되는 칸이 있음 (${w}). 따로 적은 파일에서만 읽음`; if (!(x.from === f.d[0] && x.to === f.d.at(-1) && x.n === f.d.length)) return `목록에 적힌 기간이나 개수와 다름 (${x.from}~${x.to} ${x.n}개)`; if (!plain(f.div) || !plain(f.split)) return '배당이나 분할의 기록이 없음';
  if (x.div !== Object.keys(f.div).length || JSON.stringify(x.split) !== JSON.stringify(f.split)) return '배당 건수나 분할이 목록과 다름'; const own = new Set(f.d), b = [...Object.entries(f.div), ...Object.entries(f.split)].find(([d, v]) => !own.has(d) || !(num(v) && v > 0)); if (b) return `배당이나 분할의 날짜 또는 값이 잘못됨 (${b[0]})`;
  // 거래량이 0인 날의 목록은 시세와 함께 만든다. 목록에만 있거나 시세에만 있으면 둘 가운데 하나가 다른 때의 것이다
  const zero = f.d.filter((d, i) => f.v[i] === 0); if (!Array.isArray(x.zeroVol)) return '거래량이 0인 날의 목록(zeroVol)이 없음'; const z = zero.find(d => !x.zeroVol.includes(d)) || x.zeroVol.find((d, i) => !zero.includes(d) || x.zeroVol.indexOf(d) !== i); if (z !== undefined) return zero.includes(z) && x.zeroVol.includes(z) ? `거래량이 0인 날의 목록에 같은 날이 두 번 있음 (${z})` : `거래량이 0인 날의 목록이 시세와 다름 (${z}, ${zero.includes(z) ? '시세에만 있음' : '목록에만 있음'})`;
  const p = Object.entries(X.pay[f.id] || {}).find(([d, q]) => !(d in f.div) || !day(q) || q < d); return p ? `배당 지급일이 잘못됨 (${p[0]})` : null;
}
// 국내 전체 기간 보완본. 원본과 다른 날마다 log 에 { d, was 원본의 봉(없으면 null), now 고친 봉, src 출처, why 까닭 }이 있어야 하고, 2022년까지는 사용자가 확정한 보완본과 똑같아야 한다
function korean(id, f, r, X, done, odd) {
  const wrap = w => w && `국내 보완본이 잘못됨: ${w}`; if (!plain(f) || f.id !== id || f.ccy !== 'KRW' || !Array.isArray(f.d) || !(f.d.at(-1) > DESIGN) || f.d.at(-1) !== r.d.at(-1) || f.d[0] !== r.d[0]) return `국내 보완본의 기간이 원본과 다름 (${id} ${f?.d?.[0]}~${f?.d?.at?.(-1)}, 원본 ${r.d[0]}~${r.d.at(-1)})`;
  if (!Array.isArray(f.miss) || !plain(f.left) || !['halt', 'unknown'].every(k => Array.isArray(f.left[k]))) return `국내 보완본에 채우지 못한 날과 거래 정지일의 기록이 없음 (빠진 날의 기록)`; if (f.miss.length || f.left.unknown.length) return `국내 보완본에 까닭을 모르는 빈 날이 있음 (${[...f.miss, ...f.left.unknown].slice(0, 3)})`;
  const w = shape(f) || values(f) || covers(f, X); if (w) return wrap(w); const open = new Set(X.open.KRW), none = f.d.filter((d, i) => open.has(d) && f.v[i] === 0), halt = f.left.halt; if (none.join() !== [...halt].sort().join()) return wrap(`거래량이 0인 날과 거래 정지일의 기록이 다름 (${none.filter(d => !halt.includes(d)).concat(halt.filter(d => !none.includes(d)))[0]})`); const h = halt.find(d => !X.gap.halt?.[id]?.includes(d)); if (h) return wrap(`거래 정지의 근거가 GAPS.json 에 없음 (${h})`);
  const bar = q => { const m = new Map(q.d.map((d, i) => [d, i])); return d => m.has(d) ? K.map(k => q[k][m.get(d)]) : null; }, A = bar(f), B = bar(r), same = (a, b) => JSON.stringify(a) === JSON.stringify(b); if (!Array.isArray(f.log)) return wrap('원본과 다른 까닭의 기록(log)이 없음');
  const log = new Map(f.log.map(x => [x?.d, x])), all = [...new Set([...f.d, ...r.d])].sort(); for (const d of all) { const x = log.get(d), a = A(d), b = B(d); if (same(a, b) ? x : !(x && same(x.was ?? null, b) && same(x.now ?? null, a) && x.src && x.why)) return wrap(same(a, b) ? `고치지 않은 날에 고친 기록이 있음 (${d})` : `원본과 다른데 까닭의 기록이 없거나 맞지 않음 (${d})`); } if (log.size !== f.log.length || f.log.some(x => !all.includes(x?.d))) return wrap('고친 기록이 겹치거나 없는 날을 가리킴');
  const g = shape(done) ? null : bar(done); if (!g) return wrap('확정한 보완본을 읽지 못함'); const z = [...new Set([...f.d.filter(d => d <= DESIGN), ...done.d])].find(d => !same(A(d), g(d))); if (z) return wrap(`2022년까지가 확정한 보완본과 다름 (${z})`);
  // 계산은 이 파일의 배당, 분할, 상장일, 분류를 쓴다(load.js 의 confirmed → account.js 의 prep). 원본과 다른 배당과 분할은 fix 에 { kind div 또는 split, d, was, now, src, why } 로 적은 것만 받는다
  const q = ['ccy', 'sector', 'since', 'name'].find(k => f[k] !== r[k]); if (q) return wrap(`${q} 가 원본과 다름 (${f[q]}, 원본 ${r[q]})`); const y = ['pay', 'end'].find(k => k in f); if (y) return wrap(`있으면 안 되는 칸이 있음 (${y})`); if (f.fix !== undefined && !Array.isArray(f.fix)) return wrap('배당과 분할을 고친 기록(fix)이 배열이 아님');
  const why = new Map((f.fix || []).map(x => [`${x?.kind} ${x?.d}`, x])), own = new Set(f.d); let used = 0; for (const [kind, name] of [['div', '배당'], ['split', '분할']]) { if (!plain(f[kind]) || !plain(done[kind])) return wrap(`${name} 기록이 없음`);
    for (const d of [...new Set([...Object.keys(r[kind]), ...Object.keys(f[kind])])].sort()) { const a = f[kind][d], b = r[kind][d], x = why.get(`${kind} ${d}`); if (a !== undefined && !(day(d) && own.has(d) && num(a) && a > 0)) return wrap(`${name}의 날짜 또는 값이 잘못됨 (${d} ${a})`); if (a === b ? x : !(x && (x.was ?? null) === (b ?? null) && (x.now ?? null) === (a ?? null) && x.src && x.why)) return wrap(a === b ? `고치지 않은 ${name}에 고친 기록이 있음 (${d})` : `${name}이 원본과 다른데 까닭의 기록이 없거나 맞지 않음 (${d}, 원본 ${b ?? '없음'}, 보완본 ${a ?? '없음'})`); if (x) used++; }
    const old = o => JSON.stringify(Object.entries(o).filter(([d]) => d <= DESIGN).sort()); if (old(f[kind]) !== old(done[kind])) return wrap(`2022년까지의 ${name}이 확정한 보완본과 다름`); } if (used !== (f.fix || []).length) return wrap('배당과 분할을 고친 기록이 겹치거나 없는 것을 가리킴');
  for (const x of odd?.rows?.[id] || []) if (x.now && !same(A(x.d), x.now)) return wrap(`거래량 결정 기록의 봉과 다름 (${x.d})`); for (const x of odd?.volFixed?.[id] || []) if (A(x.d)?.[4] !== x.now) return wrap(`거래량 결정 기록의 거래량과 다름 (${x.d})`); return null;
}
function money(root, X) {
  const f = json(root, H + '/USDKRW.json'), b = f.bars, end = X.last.USD > X.last.KRW ? X.last.USD : X.last.KRW; if (!plain(b) || !Array.isArray(b.d) || !Array.isArray(b.c) || b.d.length !== b.c.length || !b.d.length || !b.d.every(day)) return '환율 자료의 모양이 잘못됨'; const i = b.d.findIndex((d, i) => i && d <= b.d[i - 1]); if (i > 0) return `환율의 날짜가 겹치거나 거꾸로임 (${b.d[i]})`; const v = b.c.findIndex(x => !(num(x) && x > 0)); if (v >= 0) return `환율이 아닌 값 (${b.d[v]})`;
  if (b.d.at(-1) < end) return `환율이 확인 기간의 끝(${end})까지 없음 (${b.d.at(-1)}까지)`; if (b.d[0] > PERIOD.from) return `환율이 확인 기간의 처음부터 없음 (${b.d[0]}부터)`; const g = b.d.findIndex((d, i) => i && Date.parse(d) - Date.parse(b.d[i - 1]) > FXGAP * 864e5); return g > 0 ? `환율이 ${FXGAP}일 넘게 빠짐 (${b.d[g - 1]}~${b.d[g]})` : null;
}
// 지금 자료로 만든 고정 기록. 승인과 고정한 때는 들어 있지 않다. 모자란 것이 있으면 { why }. seal 은 내용만의 해시이고, 승인이 가리키는 것은 고정한 때까지 넣은 pack 의 seal 이다
function measure(root, o = {}) {
  const now = o.now || Date.now();
  const lost = FIXED.filter(p => !has(root, p)); if (lost.length) return { why: `필요한 파일이 없음 (${lost.join(', ')})` };
  if (sha(fs.readFileSync(at(root, UNI))) !== (o.list || LIST)) return { why: '종목의 고정 목록(UNIVERSE.json)이 정해 둔 것과 다름' }; const uni = json(root, UNI), miss = roster(uni, json(root, H + '/index.json').tickers, o); if (miss) return { why: miss };
  const ids = Object.keys(json(root, H + '/index.json').tickers), raw = ids.map(id => `${H}/${id}.json`), no = raw.filter(p => !has(root, p)); if (!ids.length || no.length) return { why: `종목 자료가 없음 (${no.join(', ') || '목록이 빔'})` };
  const T = Object.fromEntries(ids.map(id => [id, json(root, `${H}/${id}.json`)])), kr = ids.filter(id => T[id].ccy === 'KRW'), F = o.fill || require('./krx_fill.js'), gone = kr.filter(id => !has(root, fullOf(id))); if (gone.length) return { why: `전체 기간의 국내 보완본이 없음 (${gone.join(', ')})` };
  const bad = oddWrong(json(root, ODD), kr, JSON.parse(JSON.stringify(F.odds()))); if (bad) return { why: bad, step: 'review' };
  const hash = F.ruleHash(), led = json(root, LEDGER); if (led.rule?.hash !== hash) return { why: '보완 규칙이 고정한 판과 다름', step: 'review' };
  const lack = kr.filter(id => !has(root, doneOf(id))); if (lack.length) return { why: `확정한 국내 보완본이 없음 (${lack.join(', ')})` }; const X = { ...context(root), now }, stray = ['early', 'halt', 'cause'].flatMap(k => Object.keys(plain(X.exc) && plain(X.exc[k]) ? X.exc[k] : {})).find(id => !ids.includes(id)), alien = Object.keys(X.end).find(id => !ids.includes(id)); if (stray) return { why: `예외를 확인한 기록이 모르는 종목을 가리킴 (${stray})`, step: 'review' }; if (alien) return { why: `상장폐지 기록이 모르는 종목을 가리킴 (${alien})`, step: 'review' }; const other = strangers(root, X, ids); if (other) return { why: other, step: 'review' }; const odd = json(root, ODD), review = why => ({ why, step: 'review' }), span = {}, left = {};
  for (const id of ids) {
    const r = T[id], w = r.id !== id ? '종목 코드가 다름' : shape(r) || listed(r, X); if (w) return review(`원본이 잘못됨: ${w} (${id})`);
    if (kr.includes(id)) { const f = json(root, fullOf(id)), k = korean(id, f, r, X, json(root, doneOf(id)), odd); if (k) return review(k.includes(id) ? k : `${k} (${id})`); left[id] = f.left; span[id] = [f.d[0], f.d.at(-1), f.d.length]; continue; }
    const u = values(r) || covers(r, X); if (u) return review(`미국 자료가 잘못됨: ${u} (${id})`); span[id] = [r.d[0], r.d.at(-1), r.d.length];
  }
  const fx = money(root, X); if (fx) return review(fx); const old = fresh(root, X, now); if (old) return review(old);
  const all = [...FIXED, ...(has(root, EXC) ? [EXC] : []), ...raw, ...kr.map(fullOf), ...kr.map(doneOf)].sort(), got = latest(root, all, now); if (got.why) return review(got.why); const thin = sources(root, X, odd, kr, T); if (thin) return review(thin); const seen = [...['early', 'halt', 'cause'].flatMap(k => Object.values(X.exc[k] || {}).flat()), ...Object.values(X.end)].filter(x => x.on).map(x => Date.parse(x.on + 'T00:00:00+09:00'));
  const files = Object.fromEntries(all.map(p => [p, sha(fs.readFileSync(at(root, p)))])), body = { rule: { version: F.VERSION, hash }, period: PERIOD, node: o.node || process.version, args: [], span, left, files };
  return { body, seal: sha(JSON.stringify(body)), kr, odd, got: Math.max(got.at, ...seen), from: got.from };
}
// FULL.json 에 적을 글. made 는 고정한 때이고 seal 에 들어간다. 내용이 같아도 다시 고정하면 seal 이 달라져 앞의 승인을 쓸 수 없다
const pack = (m, made) => ({ seal: sha(JSON.stringify({ made, ...m.body })), made, ...m.body, approvals: {} });
// 지난 실행의 흔적. 파일이 지워졌어도 git 이력에 있었으면 찾는다
const ran = (root, o = {}) => { if (has(root, RUN)) { try { const r = json(root, RUN); return ['running', 'done', 'failed'].includes(r.state) ? r : { state: 'failed', why: '실행 기록이 깨짐' }; } catch { return { state: 'failed', why: '실행 기록이 깨짐' }; } }
  const git = o.git || (l => execFileSync('git', l, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 })), unknown = why => ({ state: 'unknown', why });
  try { const s = git(['rev-parse', '--is-shallow-repository']).trim(); if (s !== 'false') return unknown(s === 'true' ? '이력의 일부만 받은 복사본임. git fetch --unshallow 로 모두 받은 뒤 다시 확인' : 'git 이 이력을 모두 받았는지 답하지 않음'); return git(['log', '--all', '--format=%h', '-1', '--', RUN]).trim() ? { state: 'failed', why: '실행 기록이 지워짐' } : null; }
  catch (e) { return unknown(e.code === 'ENOENT' ? 'git 을 찾지 못함. 설치되어 있는지 확인' : e.code === 'ETIMEDOUT' ? 'git 이 20초 안에 답하지 않음' : `git 이 저장소를 읽지 못함 (${String(e.stderr || e.message || e).trim().split('\n')[0].slice(0, 120)})`); } };
const RAN = { running: '이미 시작했고 끝난 기록이 없습니다. 도중에 꺼졌을 수 있습니다', done: '이미 한 번 실행했습니다', failed: '앞의 실행이 실패로 남아 있습니다' };
// 지금 단계와 막는 까닭. why 가 null 일 때만 시작할 수 있다
function status(root = ROOT, o = {}) {
  const no = (step, why) => ({ step, why: `${why}. ${STOP}` }), r = ran(root, o); if (r && r.state !== 'unknown') return no(r.state, `${RAN[r.state]}${r.why ? ` (${r.why})` : ''}. 결과를 보았을 수 있으므로 사용자가 정해야 합니다`);
  if (o.args?.length) return no('none', `--confirm 은 다른 선택 사항과 함께 쓸 수 없습니다 (${o.args.join(' ')})`);
  let m; try { m = measure(root, o); } catch (e) { return no('review', `자료를 읽지 못했습니다 (${e.message.slice(0, 120)})`); } if (m.why) return no(m.step || 'none', m.why);
  if (r) return no('review', `지난 실행이 있었는지 확인하지 못했습니다. ${r.why}`);
  if (m.odd.pending.length) return no('review', `거래량을 정하지 못한 봉이 ${m.odd.pending.length}개 있습니다`);
  if (!has(root, FULL)) return no('volume', '확인 기간의 자료를 고정한 기록(FULL.json)이 없습니다. 규칙은 pullback/FILL.md 에 있습니다');
  let f; try { f = json(root, FULL); } catch { return no('volume', '고정 기록을 읽지 못했습니다'); } const { seal, made, approvals, ...body } = plain(f) ? f : {}, fixed = when(made);
  if (JSON.stringify(body) !== JSON.stringify(m.body) || seal !== pack(m, made).seal) { const was = body.files || {}, d = Object.keys({ ...was, ...m.body.files }).filter(p => was[p] !== m.body.files[p]); return no('volume', `자료나 규칙이 고정한 뒤에 바뀌었습니다 (${d.slice(0, 4).join(', ') || Object.keys(m.body).filter(k => JSON.stringify(body[k]) !== JSON.stringify(m.body[k])).join(', ') || 'seal'}). 앞의 승인은 쓸 수 없습니다`); }
  const now = o.now || Date.now(); if (!(fixed > 0) || fixed > now) return no('volume', `자료를 고정한 때(made)가 ${fixed > now ? '지금보다 뒤임' : '바른 시각이 아님'} (${String(made).slice(0, 40)})`); if (fixed < m.got) return no('volume', `자료를 고정한 때(${made})가 자료를 마지막으로 받은 때(${new Date(m.got).toISOString()}, ${m.from})보다 앞임`);
  let before = Math.max(m.got, fixed); const late = () => { const t = when((approvals?.volume || approvals?.data)?.at); return t <= m.got ? ` 자료를 마지막으로 받은 때(${new Date(m.got).toISOString()}, ${m.from})보다 앞선 승인은 쓸 수 없습니다` : t <= fixed ? ` 자료를 고정한 때(${new Date(fixed).toISOString()})보다 앞선 승인은 쓸 수 없습니다` : ''; }, good = k => { const a = approvals?.[k], t = when(a?.at); if (!(plain(a) && a.seal === seal && t <= now && t > before && WHO.includes(a.by) && a.scope === k)) return false; before = t; return true; };
  if (m.odd.unsure.length && !good('volume')) return no('volume', `거래량이 불확실한 봉 ${m.odd.unsure.length}개를 최종 검증에 쓰는 승인이 없습니다.${late()}`.replace(/\.$/, ''));
  if (!good('data')) return no('volume', `이 자료를 최종 검증에 쓰는 승인이 없습니다.${late()}`.replace(/\.$/, '')); if (!good('run')) return no('data', '최종 실행의 승인이 없습니다');
  return { step: 'ready', why: null, seal, core: m.seal, approved: approvals.run.at };
}
// 시작을 기록한다. 이미 있으면 만들지 못하므로 두 곳에서 한꺼번에 시작해도 하나만 된다. 돌려주는 값: { why } 또는 { end(state, why) }
function begin(root = ROOT, o = {}) {
  const s = status(root, o); if (s.why) return { why: s.why, step: s.step }; const rec = { state: 'running', seal: s.seal, approved: s.approved, at: new Date(o.now || Date.now()).toISOString(), pid: process.pid };
  try { fs.writeFileSync(at(root, RUN), JSON.stringify(rec), { flag: 'wx' }); } catch (e) { return { why: `${e.code === 'EEXIST' ? RAN.running : '시작 기록을 쓰지 못했습니다 (' + e.code + ')'}. ${STOP}`, step: 'running' }; }
  let over = false; return { seal: s.seal, end(state, why) { if (over) return; over = true; let now; try { now = measure(root, o).seal; } catch { now = null; } if (now !== s.core) { state = 'failed'; why = '실행하는 동안 자료가 바뀜'; } fs.writeFileSync(at(root, RUN), JSON.stringify({ ...rec, state: state === 'done' ? 'done' : 'failed', ended: new Date().toISOString(), ...(why ? { why } : {}) })); } };
}
// 확인 기간에 쓰는 종목 자료. 국내는 전체 기간 보완본만 쓰고, 없거나 설계 기간까지만 있으면 원본으로 돌아가지 않고 멈춘다. 채우지 못한 날(miss)도 파일에 적힌 그대로 준다
function full(id, root = ROOT) {
  const r = json(root, `${H}/${id}.json`); if (r.ccy !== 'KRW') return r; if (!has(root, fullOf(id))) throw new Error(`전체 기간의 국내 보완본이 없습니다 (${id})`);
  const f = json(root, fullOf(id)), w = has(root, doneOf(id)) ? korean(id, f, r, context(root), json(root, doneOf(id)), json(root, ODD)) : '확정한 국내 보완본이 없음'; if (w) throw new Error(`${w} (${id})`); return f;
}
module.exports = { still, sources, strangers, pack, KINDS, ended, EXC, LONG, MANY, TIMED, latest, context, roster, fresh, when, local, UNI, LIST, NEED, WHO, shape, values, covers, doneOf, ran, status, begin, measure, oddWrong, full, PERIOD, FIXED, CODE, FULL, ODD, LEDGER, RUN, fullOf, sha, STEPS };
if (require.main === module) {
  const s = status(); if (process.argv.includes('--seal')) {
    const m = ran(ROOT) ? { why: s.why } : measure(ROOT), why = m.why || (m.odd.pending.length ? s.why : null); if (why) { console.error('고정하지 않음: ' + why); process.exit(1); }
    const p = pack(m, new Date().toISOString()); fs.writeFileSync(at(ROOT, FULL), JSON.stringify(p)); console.log('고정함', p.seal, p.made, '파일', Object.keys(m.body.files).length, '| 승인은 비어 있음');
  } else console.log(`단계 ${s.step}: ${s.why || '시작할 수 있음'}`);
}
