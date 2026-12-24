// 확인 기간(2023-2026)을 시작해도 되는지 보는 곳. 조건은 여기 한 곳에만 둔다. run.js 의 --confirm 이 begin 을 부른다
// node pullback/gate.js         지금 어느 단계이고 무엇이 모자란지 본다. 아무것도 쓰지 않고 신호나 성과를 계산하지 않는다
// node pullback/gate.js --seal  전체 기간 보완본(data/history/full/)이 다 있고 정하지 못한 거래량이 없을 때, 쓸 자료를 모두 해시로 고정해 filled/FULL.json 을 만든다. 승인은 넣지 않는다
//
// 단계: none 자료 준비 전 → review 자료 검토 중 → volume 거래량 결정 완료 → data 자료 사용 승인 → ready 최종 실행 승인 → running 실행 중 → done 완료 / failed 실패
// FULL.json = { seal, rule {version, hash}, period {from, to}, node, args [], span {종목: [첫날, 마지막 날, 봉 수]}, left {국내 종목: {halt, unknown}}, files {경로: 해시}, approvals {volume, data, run} }
//   seal 은 approvals 를 뺀 나머지의 해시다. 자료, 규칙, 코드, 기간, 실행 프로그램의 판 가운데 하나라도 달라지면 seal 이 달라지고 앞의 승인은 모두 힘을 잃는다
//   approvals 의 각 칸은 { seal, at 승인한 시각, by, scope }. 사용자가 승인한 뒤에만 적는다. volume 불확실한 거래량의 원본을 최종 검증에 씀, data 이 자료를 최종 검증에 씀, run 한 번 실행함. 앞의 것 없이 뒤의 것만 있으면 인정하지 않는다
//   scope 는 그 칸의 이름(volume, data, run)과 똑같아야 한다. 자료의 승인을 실행의 승인으로 쓰지 못한다. by 는 빈칸이 아닌 글이다. at 은 시간대까지 적은 시각(2027-01-01T09:00:00+09:00)이고 지금보다 앞이다
//   시각은 volume → data → run 의 차례로 뒤여야 한다. 같은 시각도 인정하지 않는다. 세 승인은 따로 정하는 일이라, 시각이 같으면 하나를 베껴 적은 것과 가를 수 없기 때문이다
// RUN.json 은 시작한 순간에 만든다. 있으면 어떤 상태든 다시 시작하지 않는다. 도중에 꺼지거나 실패해도 결과의 일부를 보았을 수 있으므로 사용자가 정할 때까지 막는다
//   이 파일만 지워도 다시 돌지 않도록 git 의 이력에도 있었는지 본다. git 이 없거나 저장소를 읽지 못하거나 이력의 일부만 받은 복사본이면 「없었다」가 아니라 「모른다」이므로 막는다. 컴퓨터가 통째로 사라지면 알 수 없으므로, 실행하기 직전에 RUN.json 을 올리는 순서를 FILL.md 에 적어 두었다
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), PERIOD = { from: '2023-01-01', to: '2026-12-31' }, DESIGN = '2022-12-31', STEPS = ['volume', 'data', 'run'];
const H = 'data/history', FULL = H + '/filled/FULL.json', ODD = H + '/filled/ODD.json', LEDGER = H + '/filled/LEDGER.json', RUN = H + '/filled/RUN.json', fullOf = id => `${H}/full/${id}.json`;
const CODE = ['engine.js', 'account.js', 'load.js', 'run.js', 'gate.js', 'krx_fill.js'].map(f => 'pullback/' + f);
const FIXED = [ODD, LEDGER, 'data/closed-days.json', ...['index', 'USDKRW', 'PAYDATES', 'ENDS', 'GAPS', 'KRXDAYS', 'USDAYS', 'KRXCHECK', 'KRXSOURCE', 'KRXODD', 'KRXTHIRD'].map(f => `${H}/${f}.json`), ...CODE];
const doneOf = id => `${H}/filled/${id}.json`, K = ['o', 'h', 'l', 'c', 'v'], FXGAP = 7;
const sha = x => crypto.createHash('sha256').update(x).digest('hex'), MD = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], day = d => { if (typeof d !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d)) return false; const [y, m, x] = [+d.slice(0, 4), +d.slice(5, 7), +d.slice(8)]; return m >= 1 && m <= 12 && x >= 1 && x <= MD[m - 1] && (m !== 2 || x < 29 || (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))); }, STOP = '실행하지 않았습니다';
const at = (root, p) => path.join(root, p), has = (root, p) => fs.existsSync(at(root, p)), json = (root, p) => JSON.parse(fs.readFileSync(at(root, p), 'utf8'));
const plain = o => o && typeof o === 'object' && !Array.isArray(o);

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
  return { open, last, gap: json(root, H + '/GAPS.json'), end: json(root, H + '/ENDS.json').end || {}, pay: json(root, H + '/PAYDATES.json').pay || {}, index: json(root, H + '/index.json') };
}
const num = v => typeof v === 'number' && isFinite(v);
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
// 상장일부터 확인 기간의 마지막 거래일까지 연 날이 모두 있는가. 빠져도 되는 것은 GAPS.json 에 근거를 적은 거래 정지뿐이고, 상장폐지는 ENDS.json 에 적힌 날까지만 있으면 된다
function covers(f, X) {
  const id = f.id, ccy = f.ccy, x = X.index.tickers[id], since = x?.since; if (!X.open[ccy]) return `모르는 통화 (${ccy})`; if (!day(since)) return '상장일의 기록이 없음'; if (f.d[0] > since) return `상장일(${since})부터가 아님 (${f.d[0]}부터)`;
  const e = X.end[id], list = X.open[ccy], end = e ? list.filter(d => d <= e.d).at(-1) : X.last[ccy], halt = new Set(X.gap.halt?.[id] || []), shut = new Set(X.gap.closed?.[ccy] || []); if (e && !(day(e.d) && num(e.px) && e.px >= 0)) return '상장폐지 기록이 잘못됨';
  let q = f.d.at(-1); if (q > end) return `${e ? '상장폐지일' : '마지막 거래일'}(${end}) 뒤의 봉이 있음 (${q})`; const on = new Set(list), own = new Set(f.d), no = list.filter(d => d >= f.d[0] && d <= end && !own.has(d) && !halt.has(d)); if (no.length) return no[0] > q ? `확인 기간의 마지막 거래일(${end})까지 없음 (${q}까지)` : `거래일이 빠짐 (${no.slice(0, 3).join(', ')}${no.length > 3 ? ` 등 ${no.length}일` : ''})`;
  const odd = f.d.find(d => !on.has(d) && !shut.has(d)); return odd ? `거래소가 쉰 날의 봉이 있음 (${odd})` : null;
}
// 목록(index.json)에 적힌 것과 파일이 같은가. 배당과 분할은 시세와 함께 받으므로 받은 때가 마지막 거래일 뒤인지도 본다. 배당이 없는 것과 받지 못한 것은 파일만으로 가를 수 없어 목록의 건수와 견준다
function listed(f, X) {
  const x = X.index.tickers[f.id]; if (!(x.from === f.d[0] && x.to === f.d.at(-1) && x.n === f.d.length)) return `목록에 적힌 기간이나 개수와 다름 (${x.from}~${x.to} ${x.n}개)`; if (!plain(f.div) || !plain(f.split)) return '배당이나 분할의 기록이 없음';
  if (x.div !== Object.keys(f.div).length || JSON.stringify(x.split) !== JSON.stringify(f.split)) return '배당 건수나 분할이 목록과 다름'; const own = new Set(f.d), b = [...Object.entries(f.div), ...Object.entries(f.split)].find(([d, v]) => !own.has(d) || !(num(v) && v > 0)); if (b) return `배당이나 분할의 날짜 또는 값이 잘못됨 (${b[0]})`;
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
  for (const x of odd?.rows?.[id] || []) if (x.now && !same(A(x.d), x.now)) return wrap(`거래량 결정 기록의 봉과 다름 (${x.d})`); for (const x of odd?.volFixed?.[id] || []) if (A(x.d)?.[4] !== x.now) return wrap(`거래량 결정 기록의 거래량과 다름 (${x.d})`); return null;
}
function money(root, X) {
  const f = json(root, H + '/USDKRW.json'), b = f.bars, end = X.last.USD > X.last.KRW ? X.last.USD : X.last.KRW; if (!plain(b) || !Array.isArray(b.d) || !Array.isArray(b.c) || b.d.length !== b.c.length || !b.d.length || !b.d.every(day)) return '환율 자료의 모양이 잘못됨'; const i = b.d.findIndex((d, i) => i && d <= b.d[i - 1]); if (i > 0) return `환율의 날짜가 겹치거나 거꾸로임 (${b.d[i]})`; const v = b.c.findIndex(x => !(num(x) && x > 0)); if (v >= 0) return `환율이 아닌 값 (${b.d[v]})`;
  if (b.d.at(-1) < end) return `환율이 확인 기간의 끝(${end})까지 없음 (${b.d.at(-1)}까지)`; if (b.d[0] > PERIOD.from) return `환율이 확인 기간의 처음부터 없음 (${b.d[0]}부터)`; const g = b.d.findIndex((d, i) => i && Date.parse(d) - Date.parse(b.d[i - 1]) > FXGAP * 864e5); return g > 0 ? `환율이 ${FXGAP}일 넘게 빠짐 (${b.d[g - 1]}~${b.d[g]})` : null;
}
// 지금 자료로 만든 고정 기록. 승인은 들어 있지 않다. 모자란 것이 있으면 { why }
function measure(root, o = {}) {
  const lost = FIXED.filter(p => !has(root, p)); if (lost.length) return { why: `필요한 파일이 없음 (${lost.join(', ')})` };
  const ids = Object.keys(json(root, H + '/index.json').tickers), raw = ids.map(id => `${H}/${id}.json`), no = raw.filter(p => !has(root, p)); if (!ids.length || no.length) return { why: `종목 자료가 없음 (${no.join(', ') || '목록이 빔'})` };
  const T = Object.fromEntries(ids.map(id => [id, json(root, `${H}/${id}.json`)])), kr = ids.filter(id => T[id].ccy === 'KRW'), F = o.fill || require('./krx_fill.js'), gone = kr.filter(id => !has(root, fullOf(id))); if (gone.length) return { why: `전체 기간의 국내 보완본이 없음 (${gone.join(', ')})` };
  const bad = oddWrong(json(root, ODD), kr, JSON.parse(JSON.stringify(F.odds()))); if (bad) return { why: bad, step: 'review' };
  const hash = F.ruleHash(), led = json(root, LEDGER); if (led.rule?.hash !== hash) return { why: '보완 규칙이 고정한 판과 다름', step: 'review' };
  const lack = kr.filter(id => !has(root, doneOf(id))); if (lack.length) return { why: `확정한 국내 보완본이 없음 (${lack.join(', ')})` }; const X = context(root), odd = json(root, ODD), review = why => ({ why, step: 'review' }), span = {}, left = {};
  for (const id of ids) {
    const r = T[id], w = r.id !== id ? '종목 코드가 다름' : shape(r) || listed(r, X); if (w) return review(`원본이 잘못됨: ${w} (${id})`);
    if (kr.includes(id)) { const f = json(root, fullOf(id)), k = korean(id, f, r, X, json(root, doneOf(id)), odd); if (k) return review(k.includes(id) ? k : `${k} (${id})`); left[id] = f.left; span[id] = [f.d[0], f.d.at(-1), f.d.length]; continue; }
    const u = values(r) || covers(r, X); if (u) return review(`미국 자료가 잘못됨: ${u} (${id})`); const z = r.d.find((d, i) => r.v[i] === 0 && !X.index.tickers[id].zeroVol?.includes(d)); if (z) return review(`미국 자료가 잘못됨: 거래량이 0인 날의 기록이 없음 (${id} ${z})`); span[id] = [r.d[0], r.d.at(-1), r.d.length];
  }
  const fx = money(root, X); if (fx) return review(fx); const got = String(X.index.generated).slice(0, 10), end = X.last.USD > X.last.KRW ? X.last.USD : X.last.KRW; if (!day(got) || got < end) return review(`자료를 받은 날(${got})이 확인 기간의 끝(${end})보다 앞이라 배당이 빠졌을 수 있음`);
  const files = Object.fromEntries([...FIXED, ...raw, ...kr.map(fullOf), ...kr.map(doneOf)].sort().map(p => [p, sha(fs.readFileSync(at(root, p)))])), body = { rule: { version: F.VERSION, hash }, period: PERIOD, node: o.node || process.version, args: [], span, left, files };
  return { body, seal: sha(JSON.stringify(body)), kr, odd };
}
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
  let f; try { f = json(root, FULL); } catch { return no('volume', '고정 기록을 읽지 못했습니다'); } const { seal, approvals, ...body } = plain(f) ? f : {};
  if (JSON.stringify(body) !== JSON.stringify(m.body) || seal !== m.seal) { const was = body.files || {}, d = Object.keys({ ...was, ...m.body.files }).filter(p => was[p] !== m.body.files[p]); return no('volume', `자료나 규칙이 고정한 뒤에 바뀌었습니다 (${d.slice(0, 4).join(', ') || Object.keys(m.body).filter(k => JSON.stringify(body[k]) !== JSON.stringify(m.body[k])).join(', ') || 'seal'}). 앞의 승인은 쓸 수 없습니다`); }
  const when = v => { const q = typeof v === 'string' && v.match(/^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,3})?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/); return q && day(q[1]) ? Date.parse(v) : NaN; }, now = o.now || Date.now();
  let before = -Infinity; const good = k => { const a = approvals?.[k], t = when(a?.at); if (!(plain(a) && a.seal === m.seal && t <= now && t > before && typeof a.by === 'string' && a.by.trim() && a.scope === k)) return false; before = t; return true; };
  if (m.odd.unsure.length && !good('volume')) return no('volume', `거래량이 불확실한 봉 ${m.odd.unsure.length}개를 최종 검증에 쓰는 승인이 없습니다`);
  if (!good('data')) return no('volume', '이 자료를 최종 검증에 쓰는 승인이 없습니다'); if (!good('run')) return no('data', '최종 실행의 승인이 없습니다');
  return { step: 'ready', why: null, seal: m.seal, approved: approvals.run.at };
}
// 시작을 기록한다. 이미 있으면 만들지 못하므로 두 곳에서 한꺼번에 시작해도 하나만 된다. 돌려주는 값: { why } 또는 { end(state, why) }
function begin(root = ROOT, o = {}) {
  const s = status(root, o); if (s.why) return { why: s.why, step: s.step }; const rec = { state: 'running', seal: s.seal, approved: s.approved, at: new Date(o.now || Date.now()).toISOString(), pid: process.pid };
  try { fs.writeFileSync(at(root, RUN), JSON.stringify(rec), { flag: 'wx' }); } catch (e) { return { why: `${e.code === 'EEXIST' ? RAN.running : '시작 기록을 쓰지 못했습니다 (' + e.code + ')'}. ${STOP}`, step: 'running' }; }
  let over = false; return { seal: s.seal, end(state, why) { if (over) return; over = true; let now; try { now = measure(root, o).seal; } catch { now = null; } if (now !== s.seal) { state = 'failed'; why = '실행하는 동안 자료가 바뀜'; } fs.writeFileSync(at(root, RUN), JSON.stringify({ ...rec, state: state === 'done' ? 'done' : 'failed', ended: new Date().toISOString(), ...(why ? { why } : {}) })); } };
}
// 확인 기간에 쓰는 종목 자료. 국내는 전체 기간 보완본만 쓰고, 없거나 설계 기간까지만 있으면 원본으로 돌아가지 않고 멈춘다. 채우지 못한 날(miss)도 파일에 적힌 그대로 준다
function full(id, root = ROOT) {
  const r = json(root, `${H}/${id}.json`); if (r.ccy !== 'KRW') return r; if (!has(root, fullOf(id))) throw new Error(`전체 기간의 국내 보완본이 없습니다 (${id})`);
  const f = json(root, fullOf(id)), w = has(root, doneOf(id)) ? korean(id, f, r, context(root), json(root, doneOf(id)), json(root, ODD)) : '확정한 국내 보완본이 없음'; if (w) throw new Error(`${w} (${id})`); return f;
}
module.exports = { context, shape, values, covers, doneOf, ran, status, begin, measure, oddWrong, full, PERIOD, FIXED, CODE, FULL, ODD, LEDGER, RUN, fullOf, sha, STEPS };
if (require.main === module) {
  const s = status(); if (process.argv.includes('--seal')) {
    const m = ran(ROOT) ? { why: s.why } : measure(ROOT), why = m.why || (m.odd.pending.length ? s.why : null); if (why) { console.error('고정하지 않음: ' + why); process.exit(1); }
    fs.writeFileSync(at(ROOT, FULL), JSON.stringify({ seal: m.seal, ...m.body, approvals: {} })); console.log('고정함', m.seal, '파일', Object.keys(m.body.files).length, '| 승인은 비어 있음');
  } else console.log(`단계 ${s.step}: ${s.why || '시작할 수 있음'}`);
}
