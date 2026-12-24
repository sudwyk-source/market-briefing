// node pullback/gate.test.js   확인 기간을 막는 조건의 시험. 임시 폴더에 지어낸 파일만 만들어 gate.js 의 함수를 부른다. --confirm 은 실행하지 않고 신호나 성과를 계산하지 않는다
const G = require('./gate.js'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { spawn } = require('child_process'); let n = 0;
const test = (name, f) => { try { f(); n++; } catch (e) { console.error('실패: ' + name); throw e; } }, H = 'data/history/', K = ['K1', 'K2'], tmp = [];
const row = (d, state, now = [1]) => ({ d, now, vol: { state } }), odd = x => ({ rows: { K1: [row('2025-01-02', 'unsure'), row('2025-01-03', 'same')], K2: [] }, unsure: [['K1', '2025-01-02']], volFixed: { K1: [], K2: [] }, volBad: { K1: [], K2: [] }, review: { kept: { K1: ['2025-01-02'] } }, pending: [], ...x });
const bars = (id, ccy, x) => ({ id, ccy, d: ['2016-01-04', '2022-12-29', '2026-12-22'], c: [1, 2, 3], ...x }), BIG = { miss: [], left: { halt: ['2018-04-30'], unknown: [] } };
// 갖출 것을 모두 갖춘 가상 폴더. again 은 원천 자료에서 다시 만든 거래량 결정(여기서는 지어낸 값)
function make(x = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-')), q = x.odd || odd(), put = (p, o) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), typeof o === 'string' ? o : JSON.stringify(o)); }, get = p => JSON.parse(fs.readFileSync(path.join(root, p))), drop = p => fs.rmSync(path.join(root, p)); tmp.push(root);
  for (const p of G.FIXED) put(p, { p }); put(H + 'index.json', { tickers: { U: 1, K1: 1, K2: 1 } }); put(G.LEDGER, { rule: { hash: 'h' } }); put(G.ODD, q); put(H + 'U.json', bars('U', 'USD')); for (const id of K) { put(H + id + '.json', bars(id, 'KRW')); put(G.fullOf(id), bars(id, 'KRW', BIG)); }
  const o = { fill: { odds: () => x.again || q, ruleHash: () => 'h', VERSION: 5 }, git: () => '', now: Date.parse('2027-01-02T00:00:00Z') }, seal = () => { const m = G.measure(root, o); assert(!m.why, m.why); put(G.FULL, { seal: m.seal, ...m.body, approvals: {} }); return m.seal; }, ok = (seal, l = G.STEPS, y) => { const f = get(G.FULL); for (const k of l) f.approvals[k] = { seal, at: '2027-01-01T00:00:00Z', by: '사용자', scope: k, ...y }; put(G.FULL, f); };
  return { root, o, put, get, drop, seal, ok, at: () => G.status(root, o), begin: () => G.begin(root, o), all() { ok(seal()); return this; } };
}
const stops = (r, step, re) => { const s = r.at(); assert.strictEqual(s.step, step, s.why); assert.match(s.why, re); assert.match(s.why, /실행하지 않았습니다$/); assert(r.begin().why); };

test('모두 갖추고 세 승인이 있을 때만 시작할 수 있다. 단계는 차례대로 나아간다', () => {
  const r = make(); stops(r, 'volume', /FULL\.json/); const s = r.seal(); stops(r, 'volume', /불확실한 봉 1개/); r.ok(s, ['volume']); stops(r, 'volume', /자료를 최종 검증에 쓰는 승인/); r.ok(s, ['data']); stops(r, 'data', /최종 실행의 승인/); r.ok(s, ['run']); assert.deepStrictEqual([r.at().step, r.at().why], ['ready', null]);
  const q = make({ odd: odd({ rows: { K1: [], K2: [] }, unsure: [], review: { kept: {} } }) }), t = q.seal(); q.ok(t, ['data', 'run']); assert.strictEqual(q.at().step, 'ready');       // 불확실한 봉이 없으면 거래량 승인은 필요 없다
});
test('앞 단계 없이 뒤의 승인만 있거나 승인의 모양이 틀리면 막는다', () => {
  const go = (l, y) => { const r = make(); r.ok(r.seal(), l, y); return r.at().step; }; assert.deepStrictEqual([go(['run']), go(['data', 'run']), go(['volume', 'run'])], ['volume', 'volume', 'volume']);
  for (const y of [{ seal: 'x' }, { seal: undefined }, { at: '언젠가' }, { at: null }, { at: '2027-06-01T00:00:00Z' }, { by: '' }, { scope: '' }]) assert.strictEqual(go(G.STEPS, y), 'volume', JSON.stringify(y));
  const r = make().all(), f = r.get(G.FULL); r.put(G.FULL, { ...f, approvals: { volume: true, data: true, run: true } }); assert.strictEqual(r.at().step, 'volume'); r.put(G.FULL, { rule: 'h', approved: true, volumeReview: true }); assert(r.at().why);      // 옛 모양의 승인(true)은 인정하지 않는다
});
test('F01. 필요한 파일이 하나라도 없으면 막는다', () => {
  for (const p of [...G.FIXED, H + 'U.json', H + 'K1.json', ...K.map(G.fullOf)]) { const r = make().all(); assert.strictEqual(r.at().why, null); r.drop(p); assert(r.at().why, p); assert(r.begin().why, p); }
  const r = make().all(); r.drop(G.ODD); stops(r, 'none', /ODD\.json/); const u = make().all(); u.drop(H + 'U.json'); stops(u, 'none', /종목 자료가 없음/); const w = make().all(); w.drop(G.fullOf('K1')); stops(w, 'none', /전체 기간의 국내 보완본이 없음/); const f = make().all(); f.drop(G.FULL); stops(f, 'volume', /FULL\.json/); const j = make().all(); j.put(G.ODD, '{'); stops(j, 'review', /읽지 못/); const k = make().all(); k.put(G.FULL, '{'); stops(k, 'volume', /읽지 못/);
});
test('F02. 거래량 결정의 모양이 틀리거나 앞뒤가 맞지 않으면 막는다', () => {
  const w = x => G.oddWrong(odd(x), K, JSON.parse(JSON.stringify(odd(x)))); assert.strictEqual(w({}), null);
  for (const [x, re] of [[{ pending: '' }, /pending 가 배열/], [{ pending: undefined }, /pending 가 배열/], [{ pending: null }, /배열/], [{ pending: { length: 0 } }, /배열/], [{ unsure: '' }, /unsure 가 배열/], [{ pending: [['K1', '2025-01-02']] }, /항목/], [{ unsure: [{ 0: 'K1', 1: '2025-01-02' }] }, /항목/], [{ pending: [['없음', '2025-01-02', 'x']] }, /항목/], [{ pending: [['K1', '어제', 'x']] }, /항목/],
    [{ unsure: [['K1', '2025-01-02'], ['K1', '2025-01-02']] }, /두 번/], [{ volBad: { K1: [{ d: '2025-06-10', now: null }], K2: [] } }, /pending 에 없음/], [{ unsure: [] }, /unsure 에 없음/], [{ review: { kept: {} } }, /검토하지 않은/], [{ volBad: { K1: [] } }, /빠진 종목/], [{ rows: { K1: [] } }, /빠진 종목/], [{ rows: undefined }, /빠진 종목/]]) assert.match(w(x) || '', re, JSON.stringify(x));
  for (const x of [null, [], 'x', 3]) assert(G.oddWrong(x, K, x)); assert.match(G.oddWrong(odd(), K, odd({ pending: [['K1', '2025-01-02', '값이 달라짐']] })), /다시 만든 것과 다름/);                 // 저장된 목록을 비워 놓아도 원천에서 다시 만들어 견준다
  const r = make({ odd: odd({ volBad: { K1: [{ d: '2025-06-10', now: null }], K2: [] }, pending: [['K1', '2025-06-10', '정하지 못함']] }) }); stops(r, 'review', /정하지 못한 봉이 1개/); r.seal(); r.ok(r.get(G.FULL).seal); stops(r, 'review', /정하지 못한 봉이 1개/);      // 승인이 다 있어도 막는다
});
test('F03. 국내 보완본이 없거나 설계 기간까지만 있으면 원본으로 돌아가지 않고 멈춘다. 빠진 날의 기록은 지우지 않는다', () => {
  const r = make().all(), bad = (x, re) => { r.put(G.fullOf('K1'), bars('K1', 'KRW', { ...BIG, ...x })); assert(r.at().why); if (re) assert.throws(() => G.full('K1', r.root), re); }; assert.strictEqual(G.full('U', r.root).ccy, 'USD'); assert.deepStrictEqual(G.full('K1', r.root).left.halt, ['2018-04-30']);
  bad({ d: ['2016-01-04', '2022-12-29'], c: [1, 2] }, /기간이 원본과/); bad({ d: ['2016-01-04', '2022-12-29', '2026-12-21'] }, /기간이 원본과/); bad({ d: ['2017-01-04', '2022-12-29', '2026-12-22'] }, /기간이 원본과/); bad({ id: 'K2' }, /기간이 원본과/); bad({ miss: undefined }, /빠진 날의 기록/); bad({ left: undefined }); bad({ left: { halt: [], unknown: ['2025-01-07'] } }); bad({ miss: ['2025-01-07'] });
  const m = (x, re) => { const q = make(); q.put(G.fullOf('K1'), bars('K1', 'KRW', { ...BIG, ...x })); assert.match(G.measure(q.root, q.o).why || '', re, JSON.stringify(x)); };      // 처음 고정할 때도 같은 까닭으로 막는다
  for (const d of [['2016-01-04', '2022-12-28', '2022-12-29'], ['2016-01-04', '2022-12-29', '2026-12-21'], ['2017-01-04', '2022-12-29', '2026-12-22']]) m({ d }, /기간이 원본과 다름/); m({ miss: undefined }, /기록이 없음/); m({ left: { halt: [] } }, /기록이 없음/); m({ miss: ['2025-01-07'] }, /까닭을 모르는 빈 날/); m({ left: { halt: [], unknown: ['2025-01-07'] } }, /까닭을 모르는 빈 날/);
  assert.deepStrictEqual(G.full('K1', r.root).miss, ['2025-01-07']); r.drop(G.fullOf('K1')); assert.throws(() => G.full('K1', r.root), /보완본이 없습니다/);
});
test('F04. 고정한 뒤에 자료, 코드, 규칙, 달력, 환율, 실행 프로그램이 바뀌면 앞의 승인을 쓰지 않는다', () => {
  for (const p of [...G.FIXED.filter(p => ![G.ODD, G.LEDGER, H + 'index.json'].includes(p)), H + 'U.json']) { const r = make().all(), o = r.get(p); r.put(p, { ...o, more: 1 }); stops(r, 'volume', /고정한 뒤에 바뀌었습니다/); const s = r.seal(); assert.strictEqual(r.at().step, 'volume'); r.ok(s); assert.strictEqual(r.at().step, 'ready'); }      // 다시 고정하면 승인도 처음부터 받는다
  const r = make().all(); r.put(G.fullOf('K2'), bars('K2', 'KRW', { ...BIG, c: [1, 2, 9] })); stops(r, 'volume', /K2\.json/); const v = make().all(); v.o.node = 'v0'; stops(v, 'volume', /node/); const h = make().all(); h.o.fill = { ...h.o.fill, ruleHash: () => 'h2' }; stops(h, 'review', /규칙이 고정한 판/); const w = make().all(); w.o.fill = { ...w.o.fill, VERSION: 6 }; stops(w, 'volume', /rule/);
  const f = make().all(), x = f.get(G.FULL); f.put(G.FULL, { ...x, period: { from: '2022-01-01', to: '2026-12-31' } }); stops(f, 'volume', /period/); f.put(G.FULL, { ...x, files: {} }); assert(f.at().why); f.put(G.FULL, { ...x, seal: 'x' }); assert(f.at().why); const a = make().all(); a.o.args = ['--min', '0']; stops(a, 'none', /다른 선택 사항/);
  const old = make().all(), keep = old.get(G.FULL); old.put(H + 'U.json', bars('U', 'USD', { c: [1, 2, 4] })); old.ok(old.seal(), ['volume', 'data']); old.put(G.FULL, keep); assert(old.at().why);      // 앞 판의 승인 파일로 되돌려도 지금 자료와 맞지 않으면 막는다
});
test('F05. 한 번 시작하면 끝났든 꺼졌든 실패했든 다시 시작하지 않는다', () => {
  const r = make().all(), a = r.begin(); assert(!a.why); assert.strictEqual(r.get(G.RUN).state, 'running'); stops(r, 'running', /도중에 꺼졌을 수/); a.end('done'); assert.strictEqual(r.get(G.RUN).state, 'done'); stops(r, 'done', /이미 한 번/); a.end('failed'); assert.strictEqual(r.get(G.RUN).state, 'done');      // 끝을 두 번 적지 않는다
  const f = make().all(); f.begin().end('failed', '일부 결과만 나옴'); stops(f, 'failed', /일부 결과만 나옴/); const c = make().all(), b = c.begin(); c.put(H + 'U.json', bars('U', 'USD', { c: [9, 9, 9] })); b.end('done'); assert.deepStrictEqual([c.get(G.RUN).state, c.get(G.RUN).why], ['failed', '실행하는 동안 자료가 바뀜']);
  const k = make().all(); k.begin().end('done'); k.ok(k.get(G.FULL).seal); assert.strictEqual(k.at().step, 'done'); k.drop(G.RUN); k.o.git = () => 'abc123\n'; stops(k, 'failed', /지워짐/); const z = make().all(); z.put(G.RUN, '{'); stops(z, 'failed', /깨짐/); z.put(G.RUN, { state: 'ready' }); stops(z, 'failed', /깨짐/);
  assert(!make().begin().end); assert(make().begin().why);
});
test('실제 폴더는 막혀 있고, run.js 는 시작 조건을 지나야 자료를 읽는다', () => {
  assert.match(G.status().why, /실행하지 않았습니다/); const s = fs.readFileSync(path.join(__dirname, 'run.js'), 'utf8'), i = s.indexOf('gate.begin('); assert(i > 0 && i < s.indexOf('ids.map(') && s.includes('ids.map(sure ? confirmed :')); assert(s.trimEnd().endsWith('over = true;')); assert(!fs.existsSync(path.join(__dirname, '..', G.RUN)));
  const L = require('./load.js'); assert.throws(() => L.confirmed('005930'), /보완본이 없습니다/); assert.strictEqual(L.filled('005930').d.at(-1) <= '2022-12-31', true); assert.deepStrictEqual(L.confirmed('SPY').d.at(-1), L.read('SPY').d.at(-1));
});
// 두 곳에서 한꺼번에 시작한다. 하나만 되어야 한다. 끝을 적지 않고 꺼지면 running 이 남는다
(async () => {
  const r = make().all(), code = `const G=require(${JSON.stringify(path.join(__dirname, 'gate.js'))}),t=${JSON.stringify(r.root)},q=JSON.parse(require('fs').readFileSync(t+'/${G.ODD}'));while(Date.now()<+process.argv[1]);const a=G.begin(t,{fill:{odds:()=>q,ruleHash:()=>'h',VERSION:5},git:()=>'',now:Date.parse('2027-01-02')});console.log(a.why?'막힘':'시작')`, go = Date.now() + 700;
  const out = await Promise.all(Array.from({ length: 6 }, () => new Promise(f => { let o = ''; const p = spawn(process.execPath, ['-e', code, String(go)]); p.stdout.on('data', x => o += x); p.stderr.on('data', x => o += x); p.on('close', () => f(o.trim())); }))); assert.deepStrictEqual(out.sort(), ['막힘', '막힘', '막힘', '막힘', '막힘', '시작']); assert.strictEqual(r.at().step, 'running'); n++;
  for (const t of tmp) fs.rmSync(t, { recursive: true }); console.log(`확인 기간 차단 시험 ${n}개 모두 통과`);
})().catch(e => { console.error('실패: 동시에 두 번 시작', e); process.exit(1); });
