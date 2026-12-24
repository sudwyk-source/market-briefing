// node pullback/krx_official_report.test.js   공식 거래량을 받은 뒤 나누어 세는 셈의 시험. 공식 값은 모두 지어낸 것이다
const assert = require('assert'), fs = require('fs'), path = require('path'), { report, moved, autoRows, by, pairDay, pairs, HOLD } = require('./krx_official_report.js'), B = require('./krx_vol20b.js'), A = require('./krx_vol20.js'), { BASE, BASE2, AFTER } = require('./krx_rule6.js'); let n = 0; const test = (name, f) => { try { f(); n++; } catch (e) { console.error('실패: ' + name); throw e; } };
const days = A.open('2025-06-02', '2026-12-23'), V = i => 100003 + i * 137, at = new Map(days.map((d, i) => [d, i])), col = f => Object.fromEntries(days.map((d, i) => [d, f(d, i)]).filter(x => x[1] !== undefined)), nv = col((d, i) => V(i)), CODES = ['a', 'b', 'c', 'd', 'e', 'f'];
// 여섯 종목. f 는 제3출처가 없어 모두 미룬다. K 는 공식 값: 네이버와 같게 두고 고른 곳만 바꾼다
const VV = { from: days[0], to: days.at(-1), pick: CODES.map((c, i) => ({ code: c, name: c, rank: i })), data: Object.fromEntries(CODES.map(c => [c, { naver: nv, daum: nv, sa: c === 'f' ? {} : col((d, i) => d >= '2025-09-01' ? V(i) : undefined), split: {} }])) };
const K = (odd = {}, x = {}) => ({ base: BASE, baseAfter: BASE2, market: Object.fromEntries(CODES.map(c => [c, 'KOSPI'])), v: Object.fromEntries(CODES.map(c => [c, Object.fromEntries(B.COMMON.map(d => [d, V(at.get(d)) + (odd[c + ' ' + d] || odd['* ' + d] || 0)]))])), ...x }), hold = { rows: autoRows(B.all(VV, null)) }, go = (k, two) => report({ b: B.all(VV, k), a: null, K: k, hold, two });
test('자동 결정은 공식 값이 무엇이든 고정한 것과 같다. 달라지면 드러난다', () => { for (const k of [null, K(), K({ '* 2026-06-10': 9 })]) assert.match(go(k).고정한자동결정, /모두 같음/); const l = hold.rows.map(q => [...q]); l[3][2] = 'pending'; assert.match(moved({ rows: l }, hold.rows), /고정한 자동 결정과 다름/); assert.match(moved({ rows: l.slice(1) }, hold.rows), /건/); assert.match(moved(null, hold.rows), /없음/); });
test('공식 값과 다른 자동 결정은 오류로, 미룬 것의 차이는 따로 센다. 넣은 뒤의 결정은 오류를 가리지 않는다', () => {
  const r = go(K({ 'a 2025-12-24': 1, 'f 2025-12-24': 1 })).신규.공통날짜280; assert.deepStrictEqual([r.대상, r.자동결정, r.자동보류, r.맞음, r.틀림, r.보류와견줌, r.보류의불일치], [84, 70, 14, 69, 1, 14, 1]); assert.deepStrictEqual([r.정확도, r.오류율], [98.57, 1.43]); assert.deepStrictEqual([r.공식값넣은뒤.정함, r.공식값넣은뒤.새로정함, r.공식값넣은뒤.보류로바뀜], [82, 13, 1]);
  const z = go(null).신규.공통날짜280; assert.deepStrictEqual([z.자동결정, z.정확도, z.오류율, z.공식값있음], [70, '미상', '미상', 0]);
});
test('2026-09-14 앞 10일과 그 뒤 4일을 나누고, 기준도 따로 확인한다', () => {
  assert.deepStrictEqual([B.COMMON.filter(d => d < AFTER).length, B.COMMON.filter(d => d >= AFTER).length], [10, 4]); const r = go(K({}, { baseAfter: null })).신규, p = r['공통 2026-09-14 앞'], q = r['공통 2026-09-14 부터']; assert.deepStrictEqual([p.대상, p.공식값있음, p.기준모름, p.정확도], [60, 60, 0, 100]); assert.deepStrictEqual([q.대상, q.공식값있음, q.기준모름, q.정확도], [24, 0, 24, '미상']); assert.strictEqual(go(K({}, { base: null })).신규['공통 2026-09-14 앞'].기준모름, 60);
});
test('한 종목의 오류와 그날 여러 종목이 함께 다른 것을 가른다', () => {
  const r = go(K({ 'a 2025-12-24': 1, 'a 2026-01-30': 1, '* 2026-06-10': -50 })); assert.deepStrictEqual([r.종목별.a.오류, r.종목별.b.오류, r.종목별.f.보류의불일치], [3, 1, 1]); const x = r.날짜별['2026-06-10'], y = r.날짜별['2025-12-24']; assert.deepStrictEqual([x.공통, x.오류, x.보류의불일치, x.네이버가많음, x.네이버가적음], [true, 5, 1, 6, 0]); assert.deepStrictEqual([y.공통, y.오류, y.네이버가적음], [false, 1, 1]); assert.strictEqual(r.날짜별['2026-03-11'].차이의가운데값, null);
  // 견준 종목이 다섯보다 적으면 모두 달라도 그날의 공통 오류라고 하지 않는다
  const few = K({ '* 2026-06-10': -50 }); for (const c of ['c', 'd', 'e', 'f']) few.v[c] = {}; const w = go(few).날짜별['2026-06-10']; assert.deepStrictEqual([w.견줌, w.오류, w.공통], [2, 2, false]);
});
test('두 종목의 날과 판 5 에서 정한 것이 보류로 바뀌는 것을 따로 본다', () => {
  const vs = { n: 230, exact: 230, cut: 0, offN: 0 }, T = v => [{ name: 's', v, vs }], two = [{ id: '005930', d: '2023-01-25', orig: 3, naver: 900, daum: 900, third: T(null), set: true }, { id: '000660', d: '2024-01-15', orig: 3, naver: 800, daum: 800, third: T(null), set: true }, { id: '000660', d: '2024-01-16', orig: 3, naver: 810, daum: 810, third: T(810), set: true }, { id: '005930', d: '2026-06-10', orig: 1, naver: 700, daum: 600, third: T(700) }, { id: '005930', d: '2026-09-15', orig: 500, naver: null, daum: null, third: T(510) }];
  const k = K(); for (const c of ['005930', '000660']) k.market[c] = 'KOSPI'; k.v['005930'] = { '2023-01-25': 900, '2026-06-10': 699, '2026-09-15': 510 }; k.v['000660'] = { '2024-01-15': 801 }; const r = go(k, two), v = r['판 6 이면 보류로 바뀌는 것']; assert.deepStrictEqual([v.건수, v.공식값이있는것, v.네이버가맞음, v.네이버가틀림, v.공식값을넣으면정함], [2, 2, 1, 1, 1]);
  const [x] = r['2026-06-10 삼성전자와 SK하이닉스']; assert.match(x.자동, /^fix/); assert.match(x.넣은뒤, /^pending/); assert.strictEqual(x.네이버맞음, false); const [y] = r['2026-09-15'].두종목; assert.deepStrictEqual([y.원본맞음, y.네이버맞음, y.제3출처맞음], [false, null, true]); assert.strictEqual(pairDay(two[0], null).공식, null);
});
const H = path.join(__dirname, '..', 'data', 'history'), two = pairs(); if (!fs.existsSync(path.join(H, 'VOL20B.json'))) console.log('건너뜀: 실제 자료로 고정한 511건. 2026년 거래량은 별도 묶음에 있다');
else test('공식 값을 받기 전에 고정한 511건은 지금의 규칙과 같고, 공통 날짜 280건 가운데 180건을 정했다', () => {
  const b = B.all(JSON.parse(fs.readFileSync(path.join(H, 'VOL20B.json'))), null), h = JSON.parse(fs.readFileSync(HOLD)); assert.strictEqual(moved(h, autoRows(b)), null); const s = h.rows.filter(q => B.COMMON.includes(q[1])); assert.deepStrictEqual([h.rows.length, h.rows.filter(q => q[2] === 'fix').length, s.length, s.filter(q => q[2] === 'fix').length], [511, 352, 280, 180]);
});
if (!two.length) console.log('건너뜀: 판 6 이면 보류로 바뀌는 48건. 두 종목의 자료에 2023년 이후의 가격이 있어 저장소에서만 본다');
else test('판 6 이면 보류로 바뀌는 것은 48건이다', () => { const r = go(null, two); assert.strictEqual(r['판 6 이면 보류로 바뀌는 것'].건수, 48); assert.strictEqual(r['2026-06-10 삼성전자와 SK하이닉스'].length, 2); for (const d of ['2025-09-19', '2026-09-15']) assert.strictEqual(r[d].두종목.length, 2); });
console.log(`공식 거래량 나누어 세기 시험 ${n}개 모두 통과`);
