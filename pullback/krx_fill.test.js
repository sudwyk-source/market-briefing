// node pullback/krx_fill.test.js      국내 누락일 보완본을 만드는 규칙과 저장된 보완본을 확인한다
const assert = require('assert'), fs = require('fs'), path = require('path'), F = require('./krx_fill.js'), DIR = path.join(__dirname, '..', 'data', 'history'), J = p => JSON.parse(fs.readFileSync(path.join(DIR, p), 'utf8')); let n = 0;
const test = (name, f) => { try { f(); n++; } catch (e) { console.error('실패: ' + name); throw e; } };
const base = () => ({ id: '000660', ccy: 'KRW', src: 'x', split: {}, d: ['2020-03-05', '2020-03-06', '2020-03-10'], o: [100, 100, 100], h: [110, 110, 110], l: [90, 90, 90], c: [100, 100, 100], v: [5, 5, 5] }), D = '2020-03-09';
test('빠진 날을 채우고 원본은 그대로 둔다', () => { const f = base(), s = JSON.stringify(f), { g, log } = F.fill(f, { [D]: [101, 105, 99, 102, 7] }); assert.strictEqual(JSON.stringify(f), s); assert.deepStrictEqual(g.d, ['2020-03-05', '2020-03-06', D, '2020-03-10']); assert.deepStrictEqual([g.o[2], g.h[2], g.l[2], g.c[2], g.v[2]], [101, 105, 99, 102, 7]); assert.deepStrictEqual([log[0].src, log[0].was, log[0].raw, g.fill, g.miss], ['naver', null, [101, 105, 99, 102, 7], [D], []]); });
test('거래량이 0인 봉은 바꾸고 원래 값을 적는다', () => { const f = base(); f.v[1] = 0; const { g, log } = F.fill(f, { '2020-03-06': [101, 105, 99, 102, 7] }); assert.strictEqual(g.d.length, 3); assert.strictEqual(g.c[1], 102); assert.deepStrictEqual(log[0].was, [100, 110, 90, 100, 0]); });
for (const [name, day, bar, want] of [['거래가 있는 날', '2020-03-06', [101, 105, 99, 102, 7], /거래가 있는 날/], ['고가가 종가보다 낮음', D, [101, 101, 99, 102, 7], /범위/], ['저가가 시가보다 높음', D, [101, 105, 101.5, 102, 7], /범위/], ['30% 넘게 다름', D, [131, 140, 130, 131, 7], /30%/], ['거래량 0', D, [101, 105, 99, 102, 0], /빈 값/], ['값이 없음', D, [null, 105, 99, 102, 5], /빈 값/], ['휴장일', '2015-08-14', [101, 105, 99, 102, 7], /휴장일/]])
  test('채우지 않는다: ' + name, () => { const f = base(), { g, log } = F.fill(f, { [day]: bar }); assert(want.test(log[0].refused + ''), log[0].refused + ''); assert.strictEqual(log[0].now, null); assert.deepStrictEqual([g.d.length, g.miss], [3, [day]]); });
test('정확히 30%는 채운다', () => assert.strictEqual(F.fill(base(), { [D]: [130, 130, 125, 130, 7] }).g.d.length, 4));
test('거래 정지일은 채우지 않는다', () => { const f = { ...base(), id: '005930', d: ['2018-04-26', '2018-04-27', '2018-05-04'] }; assert(/거래 정지일/.test(F.fill(f, { '2018-05-02': [101, 105, 99, 102, 7] }).log[0].refused + '')); });
test('분할 전 거래량은 뒤에 일어난 분할을 모두 곱한다', () => { const f = { ...base(), split: { '2020-03-10': 5, '2021-01-04': 10 } }; assert.strictEqual(F.fill(f, { [D]: [101, 105, 99, 102, 7] }).g.v[2], 350); assert.strictEqual(F.ratio(f, '2020-03-10'), 10); assert.strictEqual(F.ratio(f, '2021-01-04'), 1); });
test('2023년 이후는 담지 않는다', () => { const f = { ...base(), d: ['2022-12-29', '2022-12-30', '2023-01-02'] }; assert.strictEqual(F.fill(F.cut(f), { '2023-01-03': [101, 105, 99, 102, 7] }).g.d.length, 2); for (const id of ['000660', '005930']) { const g = J(`filled/${id}.json`); assert(g.d.at(-1) <= '2022-12-31'); assert(Object.keys(g.div).length && Object.keys(g.div).every(d => d <= '2022-12-31')); } const x = J('filled/LEDGER.json'); assert(!JSON.stringify(x).match(/202[3-6]-\d\d-\d\d/)); });
test('저장된 보완본이 원본에서 다시 만든 것과 같고, 채운 날만 다르다', () => {
  const { made, led } = F.build(); assert.strictEqual(JSON.stringify(led), JSON.stringify(J('filled/LEDGER.json')));
  for (const id of Object.keys(made)) { const g = J(`filled/${id}.json`), f = F.cut(J(id + '.json')), at = new Map(f.d.map((d, i) => [d, i])); assert.strictEqual(JSON.stringify(g), JSON.stringify(made[id])); g.d.forEach((d, i) => { if (g.fill.includes(d)) return; assert.deepStrictEqual(['o', 'h', 'l', 'c', 'v'].map(k => g[k][i]), ['o', 'h', 'l', 'c', 'v'].map(k => f[k][at.get(d)])); }); assert.strictEqual(new Set(g.d).size, g.d.length); for (const d of f.d) assert(g.d.includes(d)); }
});
// ── GPT 11차 검토 N08 ~ N10 ──
const G1 = () => { const f = base(); for (const k of ['o', 'h', 'l', 'c', 'v']) f[k] = [100, 100, 100].map(v => k === 'v' ? 1 : v); return f; }, flat = p => [p, p, p, p, 1], why = (f, x, cal) => F.fill(f, x, cal).log.map(q => q.refused ? q.refused.join() : '추가');
test('12차 N08. 주말과 휴장일, 달력에 없는 날은 채우지 않는다. 특별히 열린 날은 채운다', () => {
  for (const [d, w] of [['2020-03-07', '주말'], ['2020-03-08', '주말'], ['2020-01-24', '휴장일'], ['2020-12-31', '휴장일'], ['2020-08-17', '휴장일'], ['2015-08-14', '휴장일'], ['2020-02-30', '날짜가 아님'], ['2014-12-30', '달력에 없는 기간'], ['2020-03-09', null], ['2017-09-22', null], ['2026-07-17', '휴장일'], ['2026-12-23', null]]) assert.strictEqual(F.shut(d), w, d);
  assert.deepStrictEqual(why(G1(), { '2020-03-07': flat(100) }), ['주말']); assert.deepStrictEqual(why(G1(), { '2020-03-07': flat(100) }, { ...F.calendar, open: new Set(['2020-03-07']) }), ['추가']); assert.deepStrictEqual(why(G1(), { '2020-03-09': flat(100) }, { ...F.calendar, closed: new Set(['2020-03-09']) }), ['휴장일']);
  for (const id of ['000660', '005930']) { const g = J(`filled/${id}.json`); assert(g.fill.every(d => F.shut(d) === null)); assert.deepStrictEqual(g.d.filter((d, i) => g.v[i] > 0 && d >= '2015-01-01' && F.shut(d)), [], '휴장일인데 거래가 있는 봉'); }
});
test('12차 N09. 마지막 날짜 뒤, 첫 날짜 앞, 연속으로 빠진 날도 가장 가까운 정상 종가와 30% 를 견준다', () => {
  assert.match(why(G1(), { '2020-03-11': flat(300) })[0], /2020-03-10 종가와 30%/); assert.deepStrictEqual(why(G1(), { '2020-03-11': flat(130) }), ['추가']); assert.match(why(G1(), { '2020-03-11': flat(130.1) })[0], /30%/); assert.match(why(G1(), { '2020-03-04': flat(300) })[0], /2020-03-05/); assert.deepStrictEqual(why(G1(), { '2020-03-04': flat(71) }), ['추가']); assert.match(why(G1(), { '2020-03-11': flat(69) })[0], /30%/);
  assert.deepStrictEqual(why(G1(), { '2020-03-12': flat(150), '2020-03-11': flat(125) }), ['추가', '추가']);                                 // 넣은 순서와 상관없이 날짜순으로, 채운 종가가 다음 날의 기준이 된다
  const a = F.fill(G1(), { '2020-03-11': flat(300), '2020-03-12': flat(300) }); assert(a.log.every(x => /2020-03-10 종가와 30%/.test(x.refused + ''))); assert.deepStrictEqual(a.g.miss, ['2020-03-11', '2020-03-12']);                 // 거부한 봉은 기준이 되지 않는다
  const z = G1(); z.v[1] = 0; z.c[1] = 9999; assert.deepStrictEqual(why(z, { '2020-03-06': flat(100), '2020-03-09': flat(100) }), ['추가', '추가']);                      // 거래량이 0인 봉의 종가는 기준으로 쓰지 않는다
  const e = G1(); e.v = [0, 0, 0]; assert.match(why(e, { '2020-03-09': flat(100) })[0], /견줄 종가가 없음/); const m = G1(); m.c[2] = m.h[2] = 200; assert.match(why(m, { '2020-03-09': flat(120) })[0], /2020-03-10/);                              // 뒤의 종가와도 견준다
});
test('12차 N10. 보완 규칙과 원본, 결과가 해시로 고정돼 있고 38건 모두 다른 출처와 맞는다', () => {
  const l = J('filled/LEDGER.json'), rows = Object.entries(l.rows).flatMap(([id, r]) => r.map(x => ({ id, ...x }))); assert.deepStrictEqual(l.rule, { version: 3, hash: F.ruleHash(), limit: .3 }); assert.strictEqual(F.VERSION, 3); assert.strictEqual(rows.length, 38); assert(rows.every(x => x.now && x.src && x.why && x.raw));
  for (const x of rows) { assert(x.also.daum.px <= 1 && x.also.daum.vol && x.also.fchart.px === 0 && x.also.fchart.vol, x.id + x.d); assert.strictEqual(Object.values(x.split).reduce((s, k) => s * k, 1), x.volK); }
  assert.deepStrictEqual(rows.filter(x => x.volK === 50).map(x => [x.id, x.d]), [['005930', '2017-09-22'], ['005930', '2017-09-26'], ['005930', '2017-12-20']]); assert.deepStrictEqual(l.left, { '000660': { halt: [], unknown: [] }, '005930': { halt: ['2018-04-30', '2018-05-02', '2018-05-03'], unknown: [] } });
  assert(rows.every(x => !x.was || x.was[4] === 0), '거래가 있던 봉을 바꿈');
});
test('12차 N10. 확인 기간까지 보완한 자료와 승인 기록이 없으면 확인을 시작하지 않는다', () => {
  const L = require('./load.js'), os = require('os'), at = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fill-')), 'FULL.json'), put = o => { fs.writeFileSync(at, JSON.stringify(o)); return L.confirmGap(at); }; assert.match(L.confirmGap(), /실행하지 않았습니다/);      // 실제 폴더에는 아직 없다
  assert.match(put({ rule: 'x', approved: true }), /다르거나/); assert.match(put({ rule: F.ruleHash() }), /다르거나/); assert.strictEqual(put({ rule: F.ruleHash(), approved: true }), null); assert.strictEqual(L.filled('005930').d.at(-1), '2022-12-29'); assert.strictEqual(JSON.stringify(L.filled('NVDA')), JSON.stringify(L.read('NVDA')));
});
// ── 사용자 결정(2026-12-24): 시가나 종가가 고가 · 저가 밖인 봉은 네이버와 다음의 값이 같을 때만 바꾼다 ──
const OD = '2020-03-06', OB = [101, 105, 99, 104, 70], bad = () => { const f = base(); f.c[1] = 80; return f; }, swap = (n, d, f = bad(), found = {}) => F.fill(f, found, F.calendar, { [OD]: { naver: n, daum: d } });
test('판 3. 두 출처의 다섯 값이 모두 같으면 봉 전체를 바꾸고 원래 봉을 적는다. 원본은 그대로다', () => {
  const f = bad(), s = JSON.stringify(f), { g, log } = swap(OB, [...OB], f); assert.strictEqual(JSON.stringify(f), s); assert.deepStrictEqual(['o', 'h', 'l', 'c', 'v'].map(k => g[k][1]), OB); assert.strictEqual(g.d.length, 3); assert.deepStrictEqual([g.swap, g.fill, g.miss], [[OD], [], []]);
  assert.deepStrictEqual([log[0].was, log[0].raw, log[0].daum, log[0].now, log[0].why], [[100, 110, 90, 80, 5], OB, OB, OB, '원본의 시가나 종가가 고가 · 저가 밖']);
});
test('판 3. 하나라도 다르거나 받지 못했거나 받은 값도 이상하면 원본을 그대로 둔다', () => {
  for (let i = 0; i < 5; i++) { const q = [...OB]; q[i] += 1; const { g, log } = swap(OB, q); assert.match(log[0].refused + '', /두 출처의 값이 다름/); assert.strictEqual(log[0].now, null); assert.deepStrictEqual([g.c[1], g.v[1], g.swap, g.miss], [80, 5, undefined, []]); }
  for (const [a, b] of [[OB, null], [null, OB], [null, null]]) assert.match(swap(a, b).log[0].refused + '', /받지 못한 출처/); assert.match(F.fill(bad(), {}).log[0].refused + '', /받지 못한 출처/);
  const low = [101, 105, 99, 98, 70], far = [140, 141, 139, 140, 70]; assert.match(swap(low, low).log[0].refused + '', /범위/); assert.match(swap(far, far).log[0].refused + '', /30%/); const z = [101, 105, 99, 104, 0]; assert.match(swap(z, z).log[0].refused + '', /빈 값/);
});
test('판 3. 정상 봉과 거래가 없는 봉은 두 출처가 같아도 이 규칙으로 바꾸지 않는다. 시가가 벗어난 봉과 경계값도 가른다', () => {
  assert.deepStrictEqual(swap(OB, OB, base()).log, []); const z = bad(); z.v[1] = 0; assert.deepStrictEqual(swap(OB, OB, z).log, []); const o = base(); o.o[1] = 111; assert.deepStrictEqual(swap(OB, OB, o).g.swap, [OD]); const e = base(); e.c[1] = 90; e.o[1] = 110; assert.deepStrictEqual(swap(OB, OB, e).log, []);
});
test('판 3. 범위를 벗어난 종가는 옆날을 채울 때의 기준이 되지 않고, 바꾼 종가는 기준이 된다', () => {
  const f = bad(); f.c[1] = 200; f.c[2] = 130; f.h[2] = 130; assert.deepStrictEqual(F.fill(f, { [D]: [101, 105, 99, 102, 7] }).log.map(x => [x.d, !!x.now]), [[OD, false], [D, true]]);
  const u = [120, 121, 119, 120, 7], q = [150, 151, 149, 150, 7]; f.c[2] = 125; assert.deepStrictEqual(swap(u, u, f, { [D]: q }).log.map(x => [x.d, !!x.now]), [[OD, true], [D, true]]); assert.deepStrictEqual(F.fill(f, { [D]: q }).log.map(x => !!x.now), [false, false]);
});
test('판 3. 2022년까지는 바뀌는 봉이 없고, 전 기간에서 찾은 봉과 결정 기록이 원본에서 다시 만든 것과 같다', () => {
  for (const id of ['000660', '005930']) assert.deepStrictEqual([F.odd(F.cut(J(id + '.json'))), J(`filled/${id}.json`).swap], [[], undefined]);
  if (!fs.existsSync(path.join(DIR, 'filled', 'ODD.json'))) return;      // 검토용 자료에는 2023년 뒤의 시세가 없어 이 파일도 없다
  const o = J('filled/ODD.json'), k = J('KRXODD.json').days; assert.deepStrictEqual(o, F.odds()); assert.strictEqual(o.rule, F.ruleHash()); for (const id of Object.keys(k)) { assert.deepStrictEqual(o.rows[id].map(x => x.d), F.odd(J(id + '.json'))); for (const x of o.rows[id]) assert.strictEqual(!!x.now, JSON.stringify(k[id][x.d].naver) === JSON.stringify(k[id][x.d].daum) && !!k[id][x.d].naver && !x.refused); }
});
console.log(`국내 누락일 보완본 시험 ${n}개 모두 통과`);
