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
  const l = J('filled/LEDGER.json'), rows = Object.entries(l.rows).flatMap(([id, r]) => r.map(x => ({ id, ...x }))); assert.deepStrictEqual(l.rule, { version: 5, hash: F.ruleHash(), limit: .3 }); assert.strictEqual(F.VERSION, 5); assert.strictEqual(rows.length, 38); assert(rows.every(x => x.now && x.src && x.why && x.raw));
  for (const x of rows) { assert(x.also.daum.px <= 1 && x.also.daum.vol && x.also.fchart.px === 0 && x.also.fchart.vol, x.id + x.d); assert.strictEqual(Object.values(x.split).reduce((s, k) => s * k, 1), x.volK); }
  assert.deepStrictEqual(rows.filter(x => x.volK === 50).map(x => [x.id, x.d]), [['005930', '2017-09-22'], ['005930', '2017-09-26'], ['005930', '2017-12-20']]); assert.deepStrictEqual(l.left, { '000660': { halt: [], unknown: [] }, '005930': { halt: ['2018-04-30', '2018-05-02', '2018-05-03'], unknown: [] } });
  assert(rows.every(x => !x.was || x.was[4] === 0), '거래가 있던 봉을 바꿈');
});
test('12차 N10. 확인 기간까지 보완한 자료와 승인 기록이 없으면 확인을 시작하지 않는다', () => {
  const L = require('./load.js'), os = require('os'), at = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fill-')), 'FULL.json'), put = o => { fs.writeFileSync(at, JSON.stringify(o)); return L.confirmGap(at, at + 'x'); }; assert.match(L.confirmGap(), /실행하지 않았습니다/);      // 실제 폴더에는 아직 없다
  assert.match(put({ rule: 'x', approved: true }), /다르거나/); assert.match(put({ rule: F.ruleHash() }), /다르거나/); assert.strictEqual(put({ rule: F.ruleHash(), approved: true }), null); assert.strictEqual(L.filled('005930').d.at(-1), '2022-12-29'); assert.strictEqual(JSON.stringify(L.filled('NVDA')), JSON.stringify(L.read('NVDA')));
});
// ── 사용자 결정(2026-12-24): 시가나 종가가 고가 · 저가 밖인 봉은 두 출처의 네 가격과 조정 기준이 같을 때만 종가를 바꾼다. 거래량은 고르거나 평균을 내지 않는다 ──
const OD = '2020-03-06', OB = [100, 110, 90, 104, 70], NB = [100, 110, 90, 100, 9], ND = { '2020-03-05': { naver: NB, daum: NB }, '2020-03-10': { naver: NB, daum: NB } }, bad = () => { const f = base(); f.c[1] = 80; return f; }, swap = (n, d, f = bad(), found = {}, near = ND) => F.fill(f, found, F.calendar, { [OD]: { naver: n, daum: d, near } }), no = (r, w) => { assert.match(r.log[0].refused + '', w); assert.strictEqual(r.log[0].now, null); assert.deepStrictEqual([r.g.c[1], r.g.v[1], r.g.swap, r.g.miss], [80, 5, undefined, []]); };
test('판 4. 네 가격과 조정 기준이 같으면 종가만 바꾸고 고치기 전과 뒤, 두 출처의 값을 모두 적는다. 원본은 그대로다', () => {
  const f = bad(), s = JSON.stringify(f), { g, log } = swap(OB, [...OB], f); assert.strictEqual(JSON.stringify(f), s); assert.deepStrictEqual(['o', 'h', 'l', 'c', 'v'].map(k => g[k][1]), [100, 110, 90, 104, 5]); assert.deepStrictEqual([g.d.length, g.swap, g.fill, g.miss], [3, [OD], [], []]);
  assert.deepStrictEqual([log[0].was, log[0].now, log[0].naver, log[0].daum, log[0].vol, log[0].why], [[100, 110, 90, 80, 5], [100, 110, 90, 104, 5], OB, OB, { state: 'unsure', used: 5, naver: 70, daum: 70 }, '원본의 시가나 종가가 고가 · 저가 밖']);
});
const vol = (v, f = base()) => F.fill(f, {}, F.calendar, {}, undefined, v), V = '2020-03-06';
test('판 5. 거래량이 두 출처와 크게 다르고 두 출처끼리 같은 날만 그 값으로 바꾼다. 가격과 원본은 그대로다', () => {
  const f = base(), s = JSON.stringify(f), { g, vlog } = vol({ [V]: [70, 70] }, f); assert.strictEqual(JSON.stringify(f), s); assert.deepStrictEqual([g.v, g.c, g.vol], [[5, 70, 5], [100, 100, 100], [V]]); assert.deepStrictEqual(vlog, [{ d: V, was: 5, now: 70, naver: 70, daum: 70 }]);
  for (const [v, w] of [[[70, 67], /거래량이 서로 다름/], [[70, 71], /거래량이 서로 다름/], [[70, null], /받지 못한/], [[null, 70], /받지 못한/], [[0, 0], /받지 못한/]]) { const r = vol({ [V]: v }); assert.match(r.vlog[0].refused + '', w); assert.deepStrictEqual([r.vlog[0].now, r.g.v, r.g.vol], [null, [5, 5, 5], undefined]); }
  const h = base(); h.v[1] = 98; assert.deepStrictEqual(vol({ [V]: [100, 100] }, h).vlog, []); h.v[1] = 97; assert.strictEqual(vol({ [V]: [100, 100] }, h).g.v[1], 100); h.v[1] = 103; assert.strictEqual(vol({ [V]: [100, 100] }, h).g.v[1], 100);      // 2% 까지는 같은 것으로 본다. 많은 쪽도 본다
});
test('판 5. 거래가 없는 날, 원본에 없는 날, 뒤에 분할이 있는 날의 거래량은 이 규칙으로 바꾸지 않는다', () => {
  const z = base(); z.v[1] = 0; assert.deepStrictEqual(vol({ [V]: [70, 70] }, z).vlog, []); assert.deepStrictEqual(vol({ [D]: [70, 70] }).vlog, []); const s = { ...base(), split: { '2020-03-10': 5 } }; assert.match(vol({ [V]: [70, 70] }, s).vlog[0].refused + '', /분할/); assert.deepStrictEqual(vol({ '2023-01-25': [70, 70] }, { ...base(), d: ['2020-03-05', '2020-03-06', '2023-01-25'] }).vlog, []);
});
test('판 5. 종가와 거래량이 함께 틀린 봉은 둘 다 고치고 거래량 상태를 fixed 로 적는다', () => {
  const r = F.fill(bad(), {}, F.calendar, { [OD]: { naver: OB, daum: OB, near: ND } }, undefined, { [OD]: [70, 70] }); assert.deepStrictEqual([r.g.c[1], r.g.v[1], r.g.swap, r.g.vol, r.log[0].now], [104, 70, [OD], [OD], OB]); assert.deepStrictEqual(r.log[0].vol, { state: 'fixed', used: 70, naver: 70, daum: 70 }); assert.deepStrictEqual(r.log[0].was, [100, 110, 90, 80, 5]);
  const q = [...OB.slice(0, 4), 67], n = F.fill(bad(), {}, F.calendar, { [OD]: { naver: OB, daum: q, near: ND } }, undefined, { [OD]: [70, 67] }); assert.deepStrictEqual([n.g.c[1], n.g.v[1], n.log[0].vol.state], [104, 5, 'unsure']);
});
test('판 4. 종가를 바꿀 때 거래량은 건드리지 않는다. 원본과 두 출처가 모두 같을 때만 확실하다고 적는다', () => {
  for (const [a, b, w] of [[5, 5, 'same'], [70, 70, 'unsure'], [5, 67, 'unsure'], [70, 5, 'unsure'], [70, 67, 'unsure']]) { const { g, log } = swap([...OB.slice(0, 4), a], [...OB.slice(0, 4), b]); assert.deepStrictEqual([g.c[1], g.v[1], g.swap, log[0].vol], [104, 5, [OD], { state: w, used: 5, naver: a, daum: b }]); }
});
test('판 4. 종가가 범위 안에 있어도 시가 · 고가 · 저가가 두 출처와 같고 종가만 다르면 같은 규칙으로 바꾼다', () => {
  const f = base(); f.c[1] = 95; const { g, log } = swap(OB, OB, f); assert.deepStrictEqual([g.c[1], g.v[1], g.swap, log[0].why], [104, 5, [OD], '원본의 종가만 두 출처와 다름']); const h = base(); h.c[1] = 95; h.l[1] = 91; assert.match(swap(OB, OB, h).log[0].refused + '', /다른 가격도/); const z = base(); z.c[1] = 95; const q = [...OB]; q[3] = 103; assert.match(swap(OB, q, z).log[0].refused + '', /두 출처의 가격이 다름/);
  const k = base(); k.c = [100, 60, 60]; k.l = [90, 50, 50]; k.h = [110, 110, 110]; const u = [100, 110, 50, 100, 5], n = { '2020-03-05': ND['2020-03-05'], '2020-03-10': { naver: u, daum: u } }, w = F.fill(k, { [D]: [101, 105, 99, 102, 7] }, F.calendar, { '2020-03-10': { naver: u, daum: u, near: n } }); assert.strictEqual(w.log.find(x => x.d === D).now, null);      // 틀린 것으로 찾은 종가는 옆날을 견주는 기준에서 뺀다. 여기서는 남은 60 과 달라 거부된다
});
test('판 4. 가격이 하나라도 다르거나 받지 못했거나 받은 값도 이상하면 원본을 그대로 둔다', () => {
  for (let i = 0; i < 4; i++) { const q = [...OB]; q[i] += 1; no(swap(OB, q), /두 출처의 가격이 다름/); no(swap(q, OB), /두 출처의 가격이 다름/); if (i < 3) no(swap(q, q), /다른 가격도 원본과 다름/); }
  for (const [a, b] of [[OB, null], [null, OB], [null, null]]) no(swap(a, b), /받지 못한 출처/); no(F.fill(bad(), {}), /받지 못한 출처/);
  const z = [...OB.slice(0, 4), 0]; no(swap(z, z), /거래량이 빈/); no(swap(OB, z), /거래량이 빈/); const low = [100, 110, 90, 89, 70]; no(swap(low, low), /범위/); const f = bad(); f.h[1] = 150; const far = [100, 150, 90, 140, 70]; no(swap(far, far, f), /30%/);
});
test('판 4. 앞뒤 거래일의 가격이 원본과 두 출처에서 모두 같지 않으면 조정 기준이 다를 수 있어 바꾸지 않는다', () => {
  const half = NB.map((v, i) => i < 4 ? v / 2 : v), w = /조정 기준/, put = (k, o) => ({ ...ND, [k]: { ...ND[k], ...o } }); for (const n of [{}, undefined, { '2020-03-05': ND['2020-03-05'] }, { '2020-03-10': ND['2020-03-10'] }, put('2020-03-05', { daum: half }), put('2020-03-10', { naver: half }), put('2020-03-10', { daum: null })]) no(n === undefined ? F.fill(bad(), {}, F.calendar, { [OD]: { naver: OB, daum: OB } }) : swap(OB, OB, bad(), {}, n), w);
  assert.deepStrictEqual(swap(OB, OB, bad(), {}, put('2020-03-10', { daum: [100, 110, 90, 100, 1] })).g.swap, [OD]);      // 옆날의 거래량은 가격 조정 기준과 상관없다
  const z = bad(); z.v[2] = 0; no(swap(OB, OB, z), w); const o = bad(); o.c[2] = 80; assert(swap(OB, OB, o).log.every(x => w.test(x.refused + '') || /받지 못한/.test(x.refused + '')));      // 거래가 없거나 스스로 틀린 옆날은 확인에 쓰지 않는다
  const m = { ...base(), d: ['2020-03-04', '2020-03-05', OD, '2020-03-10'], o: [100, 100, 100, 100], h: [110, 110, 110, 110], l: [90, 90, 90, 90], c: [100, 95, 80, 100], v: [5, 5, 5, 5] }, b = { naver: NB, daum: NB }, N = { '2020-03-04': b, '2020-03-05': b, '2020-03-10': b, [OD]: { naver: OB, daum: OB } }; assert.deepStrictEqual(F.fill(m, {}, F.calendar, { '2020-03-05': { ...b, near: N }, [OD]: { naver: OB, daum: OB, near: N } }).g.swap, ['2020-03-05', OD]);      // 잇달아 틀린 두 날이 서로를 막지 않는다
});
test('판 3. 정상 봉과 거래가 없는 봉은 두 출처가 같아도 이 규칙으로 바꾸지 않는다. 경계값도 정상이다', () => {
  assert.match(swap([100, 110, 90, 100, 5], [100, 110, 90, 100, 5], base()).log[0].refused + '', /종가가 두 출처와 같음/); const z = bad(); z.v[1] = 0; assert.deepStrictEqual(swap(OB, OB, z).log, []); const e = base(); e.c[1] = 90; e.o[1] = 110; assert.deepStrictEqual(F.odd(e), []); const o = base(); o.o[1] = 111; assert.deepStrictEqual(F.odd(o), [OD]); assert.match(swap(OB, OB, o).log[0].refused + '', /다른 가격도/);
});
test('판 3. 범위를 벗어난 종가는 옆날을 채울 때의 기준이 되지 않고, 바꾼 종가는 기준이 된다', () => {
  const f = bad(); f.c[1] = 200; f.c[2] = f.h[2] = 130; assert.deepStrictEqual(F.fill(f, { [D]: [101, 105, 99, 102, 7] }).log.map(x => [x.d, !!x.now]), [[OD, false], [D, true]]);
  f.h[1] = 125; f.c[2] = 125; const u = [100, 125, 90, 120, 7], q = [150, 151, 149, 150, 7], n = { ...ND, '2020-03-10': { naver: [100, 130, 90, 125, 1], daum: [100, 130, 90, 125, 1] } }; assert.deepStrictEqual(swap(u, u, f, { [D]: q }, n).log.map(x => [x.d, !!x.now]), [[OD, true], [D, true]]); assert.deepStrictEqual(F.fill(f, { [D]: q }).log.map(x => !!x.now), [false, false]);
});
test('거래량의 검토가 끝나지 않은 봉이 하나라도 있으면 승인이 있어도 확인 기간을 시작하지 않는다', () => {
  const L = require('./load.js'), t = fs.mkdtempSync(path.join(require('os').tmpdir(), 'odd-')), a = path.join(t, 'FULL.json'), b = path.join(t, 'ODD.json'), put = (o, q) => { fs.writeFileSync(a, JSON.stringify({ rule: F.ruleHash(), approved: true, ...o })); fs.writeFileSync(b, JSON.stringify(q)); return L.confirmGap(a, b); };
  assert.match(put({}, { pending: [['x', OD, '보류']] }), /검토가 끝나지 않은/); assert.match(put({ volumeReview: true }, { pending: [['x', OD, '보류']], unsure: [] }), /검토가 끝나지 않은/); assert.match(put({}, {}), /검토가 끝나지 않은/); assert.match(put({ volumeReview: true }, { unsure: [] }), /검토가 끝나지 않은/); assert.strictEqual(put({}, { pending: [], unsure: [] }), null);
  // 원본을 그대로 쓰기로 했어도 불확실한 봉을 최종 검증에 쓰는 승인은 따로 받는다
  const u = { pending: [], unsure: [['x', OD]] }; assert.match(put({}, u), /불확실한 봉 1개/); assert.match(put({ volumeReview: 'true' }, u), /불확실한 봉 1개/); assert.strictEqual(put({ volumeReview: true }, u), null); assert.match(put({ volumeReview: true, approved: false }, u), /승인/); assert.match(put({ volumeReview: true }, { pending: [] }), /검토가 끝나지 않은/); assert.match(L.confirmGap(path.join(t, 'none'), b), /./); assert.match(put({ approved: false }, { pending: [], unsure: [] }), /승인/);
});
test('불확실한 거래량의 검토는 적힌 봉에만, 원본과 네이버의 거래량이 같을 때만 통한다', () => {
  const r = { kept: { x: [OD] } }, row = (o = {}) => ({ id: 'x', d: OD, was: [1, 1, 1, 1, 70], naver: [1, 1, 1, 1, 70], daum: [1, 1, 1, 1, 67], vol: { state: 'unsure' }, ...o }), left = (l, v = []) => F.pending(l, v, r).map(x => x[2]);
  assert.deepStrictEqual(left([row()]), []); assert.deepStrictEqual(left([row({ d: V + 'x' })]), ['검토하지 않음']); assert.deepStrictEqual(left([row({ id: 'y' })]), ['검토하지 않음']); assert.deepStrictEqual(left([row({ naver: [1, 1, 1, 1, 71] })]), ['검토한 뒤 값이 달라짐']); assert.deepStrictEqual(left([row({ id: 'y', vol: { state: 'same' } }), row({ id: 'y', vol: { state: 'fixed' } })]), []); assert.deepStrictEqual(left([], [{ id: 'x', d: OD, was: 1, naver: 9, daum: 8, refused: ['q'] }]), ['거래량을 정하지 못함']);
});
test('판 4. 2022년까지는 바뀌는 봉이 없고, 전 기간에서 찾은 봉과 결정 기록이 원본에서 다시 만든 것과 같다', () => {
  for (const id of ['000660', '005930']) assert.deepStrictEqual([F.odd(F.cut(J(id + '.json'))), J(`filled/${id}.json`).swap], [[], undefined]);
  if (!fs.existsSync(path.join(DIR, 'filled', 'ODD.json'))) return;      // 검토용 자료에는 2023년 뒤의 시세가 없어 이 파일도 없다
  const o = J('filled/ODD.json'), k = J('KRXODD.json').days; assert.deepStrictEqual(o, JSON.parse(JSON.stringify(F.odds()))); assert.deepStrictEqual(o.rule, { version: 5, hash: F.ruleHash() }); assert.deepStrictEqual(o.pending.map(x => x.slice(0, 2)), [['000660', '2026-06-10'], ['005930', '2026-06-10']]); assert.strictEqual(o.unsure.length, 12); assert.deepStrictEqual(Object.entries(o.review.kept).flatMap(([i, l]) => l.map(d => [i, d])), o.unsure); for (const [id, l] of Object.entries(o.volFixed)) { const f = J(id + '.json'); for (const x of l) { assert(x.d > '2022-12-31' && x.naver === x.daum && x.now === x.naver && x.was === f.v[f.d.indexOf(x.d)]); } assert(o.volBad[id].every(x => x.d > '2022-12-31' && x.refused && x.now === null)); assert.strictEqual(l.length + o.volBad[id].length, J('KRXODD.json').vol[id].mine.filter(m => m[0] > '2022-12-31').length); } assert(Object.values(k).every(v => Object.keys(v).every(d => d > '2022-12-31')), '확정한 구간에 틀린 종가가 있음');
  for (const id of Object.keys(k)) { const f = J(id + '.json'); assert.deepStrictEqual(o.rows[id].map(x => x.d), Object.keys(k[id]).sort()); assert(F.odd(f).every(d => k[id][d])); for (const x of o.rows[id]) { const i = f.d.indexOf(x.d), [n, d] = [k[id][x.d].naver, k[id][x.d].daum]; assert.deepStrictEqual(x.was, ['o', 'h', 'l', 'c', 'v'].map(c => f[c][i])); const fx = o.volFixed[id].find(v => v.d === x.d); if (x.now) assert.deepStrictEqual(x.now, [...x.was.slice(0, 3), n[3], fx ? fx.now : x.was[4]]); assert.strictEqual(!!x.now, !x.refused); assert.strictEqual(o.unsure.some(u => u[0] === id && u[1] === x.d), !fx && (n[4] !== x.was[4] || d[4] !== x.was[4])); } }
});
console.log(`국내 누락일 보완본 시험 ${n}개 모두 통과`);
