// 확인 기간(2023-2026)을 시작해도 되는지 보는 곳. 조건은 여기 한 곳에만 둔다. run.js 의 --confirm 이 begin 을 부른다
// node pullback/gate.js         지금 어느 단계이고 무엇이 모자란지 본다. 아무것도 쓰지 않고 신호나 성과를 계산하지 않는다
// node pullback/gate.js --seal  전체 기간 보완본(data/history/full/)이 다 있고 정하지 못한 거래량이 없을 때, 쓸 자료를 모두 해시로 고정해 filled/FULL.json 을 만든다. 승인은 넣지 않는다
//
// 단계: none 자료 준비 전 → review 자료 검토 중 → volume 거래량 결정 완료 → data 자료 사용 승인 → ready 최종 실행 승인 → running 실행 중 → done 완료 / failed 실패
// FULL.json = { seal, rule {version, hash}, period {from, to}, node, args [], span {종목: [첫날, 마지막 날, 봉 수]}, left {국내 종목: {halt, unknown}}, files {경로: 해시}, approvals {volume, data, run} }
//   seal 은 approvals 를 뺀 나머지의 해시다. 자료, 규칙, 코드, 기간, 실행 프로그램의 판 가운데 하나라도 달라지면 seal 이 달라지고 앞의 승인은 모두 힘을 잃는다
//   approvals 의 각 칸은 { seal, at 승인한 시각, by, scope }. 사용자가 승인한 뒤에만 적는다. volume 불확실한 거래량의 원본을 최종 검증에 씀, data 이 자료를 최종 검증에 씀, run 한 번 실행함. 앞의 것 없이 뒤의 것만 있으면 인정하지 않는다
// RUN.json 은 시작한 순간에 만든다. 있으면 어떤 상태든 다시 시작하지 않는다. 도중에 꺼지거나 실패해도 결과의 일부를 보았을 수 있으므로 사용자가 정할 때까지 막는다
//   이 파일만 지워도 다시 돌지 않도록 git 의 이력에도 있었는지 본다. 컴퓨터가 통째로 사라지면 알 수 없으므로, 실행하기 직전에 RUN.json 을 올리는 순서를 FILL.md 에 적어 두었다
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), PERIOD = { from: '2023-01-01', to: '2026-12-31' }, DESIGN = '2022-12-31', STEPS = ['volume', 'data', 'run'];
const H = 'data/history', FULL = H + '/filled/FULL.json', ODD = H + '/filled/ODD.json', LEDGER = H + '/filled/LEDGER.json', RUN = H + '/filled/RUN.json', fullOf = id => `${H}/full/${id}.json`;
const CODE = ['engine.js', 'account.js', 'load.js', 'run.js', 'gate.js', 'krx_fill.js'].map(f => 'pullback/' + f);
const FIXED = [ODD, LEDGER, 'data/closed-days.json', ...['index', 'USDKRW', 'PAYDATES', 'ENDS', 'GAPS', 'KRXDAYS', 'KRXCHECK', 'KRXSOURCE', 'KRXODD', 'KRXTHIRD'].map(f => `${H}/${f}.json`), ...CODE];
const sha = x => crypto.createHash('sha256').update(x).digest('hex'), day = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d), STOP = '실행하지 않았습니다';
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
// 지금 자료로 만든 고정 기록. 승인은 들어 있지 않다. 모자란 것이 있으면 { why }
function measure(root, o = {}) {
  const lost = FIXED.filter(p => !has(root, p)); if (lost.length) return { why: `필요한 파일이 없음 (${lost.join(', ')})` };
  const ids = Object.keys(json(root, H + '/index.json').tickers), raw = ids.map(id => `${H}/${id}.json`), no = raw.filter(p => !has(root, p)); if (!ids.length || no.length) return { why: `종목 자료가 없음 (${no.join(', ') || '목록이 빔'})` };
  const T = Object.fromEntries(ids.map(id => [id, json(root, `${H}/${id}.json`)])), kr = ids.filter(id => T[id].ccy === 'KRW'), F = o.fill || require('./krx_fill.js'), gone = kr.filter(id => !has(root, fullOf(id))); if (gone.length) return { why: `전체 기간의 국내 보완본이 없음 (${gone.join(', ')})` };
  const bad = oddWrong(json(root, ODD), kr, JSON.parse(JSON.stringify(F.odds()))); if (bad) return { why: bad, step: 'review' };
  const hash = F.ruleHash(), led = json(root, LEDGER); if (led.rule?.hash !== hash) return { why: '보완 규칙이 고정한 판과 다름', step: 'review' };
  const span = {}, left = {}; for (const id of ids) {
    const f = kr.includes(id) ? json(root, fullOf(id)) : T[id], r = T[id]; span[id] = [f.d[0], f.d.at(-1), f.d.length]; if (!kr.includes(id)) continue;
    if (f.id !== id || f.ccy !== 'KRW' || !(f.d.at(-1) > DESIGN) || f.d.at(-1) !== r.d.at(-1) || f.d[0] !== r.d[0]) return { why: `국내 보완본의 기간이 원본과 다름 (${id} ${f.d[0]}~${f.d.at(-1)}, 원본 ${r.d[0]}~${r.d.at(-1)})`, step: 'review' };
    if (!Array.isArray(f.miss) || !plain(f.left) || !['halt', 'unknown'].every(k => Array.isArray(f.left[k]))) return { why: `국내 보완본에 채우지 못한 날과 거래 정지일의 기록이 없음 (${id})`, step: 'review' }; left[id] = f.left;
    if (f.miss.length || f.left.unknown.length) return { why: `국내 보완본에 까닭을 모르는 빈 날이 있음 (${id} ${[...f.miss, ...f.left.unknown].slice(0, 3)})`, step: 'review' };
  }
  const files = Object.fromEntries([...FIXED, ...raw, ...kr.map(fullOf)].sort().map(p => [p, sha(fs.readFileSync(at(root, p)))])), body = { rule: { version: F.VERSION, hash }, period: PERIOD, node: o.node || process.version, args: [], span, left, files };
  return { body, seal: sha(JSON.stringify(body)), kr, odd: json(root, ODD) };
}
// 지난 실행의 흔적. 파일이 지워졌어도 git 이력에 있었으면 찾는다
const ran = (root, o = {}) => { if (has(root, RUN)) { try { const r = json(root, RUN); return ['running', 'done', 'failed'].includes(r.state) ? r : { state: 'failed', why: '실행 기록이 깨짐' }; } catch { return { state: 'failed', why: '실행 기록이 깨짐' }; } }
  try { return (o.git || (() => execFileSync('git', ['log', '--all', '--format=%h', '-1', '--', RUN], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })))().trim() ? { state: 'failed', why: '실행 기록이 지워짐' } : null; } catch { return null; } };
const RAN = { running: '이미 시작했고 끝난 기록이 없습니다. 도중에 꺼졌을 수 있습니다', done: '이미 한 번 실행했습니다', failed: '앞의 실행이 실패로 남아 있습니다' };
// 지금 단계와 막는 까닭. why 가 null 일 때만 시작할 수 있다
function status(root = ROOT, o = {}) {
  const no = (step, why) => ({ step, why: `${why}. ${STOP}` }), r = ran(root, o); if (r) return no(r.state, `${RAN[r.state]}${r.why ? ` (${r.why})` : ''}. 결과를 보았을 수 있으므로 사용자가 정해야 합니다`);
  if (o.args?.length) return no('none', `--confirm 은 다른 선택 사항과 함께 쓸 수 없습니다 (${o.args.join(' ')})`);
  let m; try { m = measure(root, o); } catch (e) { return no('review', `자료를 읽지 못했습니다 (${e.message.slice(0, 120)})`); } if (m.why) return no(m.step || 'none', m.why);
  if (m.odd.pending.length) return no('review', `거래량을 정하지 못한 봉이 ${m.odd.pending.length}개 있습니다`);
  if (!has(root, FULL)) return no('volume', '확인 기간의 자료를 고정한 기록(FULL.json)이 없습니다. 규칙은 pullback/FILL.md 에 있습니다');
  let f; try { f = json(root, FULL); } catch { return no('volume', '고정 기록을 읽지 못했습니다'); } const { seal, approvals, ...body } = plain(f) ? f : {};
  if (JSON.stringify(body) !== JSON.stringify(m.body) || seal !== m.seal) { const was = body.files || {}, d = Object.keys({ ...was, ...m.body.files }).filter(p => was[p] !== m.body.files[p]); return no('volume', `자료나 규칙이 고정한 뒤에 바뀌었습니다 (${d.slice(0, 4).join(', ') || Object.keys(m.body).filter(k => JSON.stringify(body[k]) !== JSON.stringify(m.body[k])).join(', ') || 'seal'}). 앞의 승인은 쓸 수 없습니다`); }
  const good = k => { const a = approvals?.[k]; return plain(a) && a.seal === m.seal && !isNaN(Date.parse(a.at)) && typeof a.at === 'string' && Date.parse(a.at) <= (o.now || Date.now()) && !!a.by && !!a.scope; };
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
  const f = json(root, fullOf(id)); if (f.id !== id || !(f.d.at(-1) > DESIGN) || f.d.at(-1) !== r.d.at(-1) || f.d[0] !== r.d[0]) throw new Error(`국내 보완본의 기간이 원본과 다릅니다 (${id})`); if (!Array.isArray(f.miss)) throw new Error(`국내 보완본에 빠진 날의 기록이 없습니다 (${id})`); return f;
}
module.exports = { status, begin, measure, oddWrong, full, PERIOD, FIXED, CODE, FULL, ODD, LEDGER, RUN, fullOf, sha, STEPS };
if (require.main === module) {
  const s = status(); if (process.argv.includes('--seal')) {
    const m = ran(ROOT) ? { why: s.why } : measure(ROOT), why = m.why || (m.odd.pending.length ? s.why : null); if (why) { console.error('고정하지 않음: ' + why); process.exit(1); }
    fs.writeFileSync(at(ROOT, FULL), JSON.stringify({ seal: m.seal, ...m.body, approvals: {} })); console.log('고정함', m.seal, '파일', Object.keys(m.body.files).length, '| 승인은 비어 있음');
  } else console.log(`단계 ${s.step}: ${s.why || '시작할 수 있음'}`);
}
