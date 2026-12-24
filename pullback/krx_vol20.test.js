// node pullback/krx_vol20.test.js   거래량 규칙의 독립 검증을 세는 법의 시험. 지어낸 거래량만 쓴다
const { one, sum, rates, officialOf, tally, shift, EVERY } = require('./krx_vol20.js'), assert = require('assert'), { execFileSync } = require('child_process'), path = require('path'), { BASE, BASE2 } = require('./krx_rule6.js'); let n = 0; const test = (name, f) => { try { f(); n++; } catch (e) { console.error('실패: ' + name); throw e; } };
const days = []; for (let t = Date.parse('2025-12-01'); days.length < 260; t += 864e5) { const q = new Date(t); if (q.getUTCDay() % 6) days.push(q.toISOString().slice(0, 10)); } const V = i => 100003 + i * 137, col = f => Object.fromEntries(days.map((d, i) => [d, f(i, d)]).filter(x => x[1] !== undefined));
const make = (o = {}) => ({ naver: col(V), daum: col(i => V(i) - 500), yahoo: col(V), sa: col(i => i >= 10 ? V(i) : undefined), split: {}, ...o });
test('검증 날짜는 6일마다 하루이고 자격 날짜와 겹치지 않는다. 자격은 검증 날짜의 값에 흔들리지 않는다', () => {
  const r = one(make(), days); assert.strictEqual(EVERY, 6); assert.strictEqual(r.rows.length, Math.ceil(250 / 6)); assert.strictEqual(r.vs.n + r.rows.length, 250); assert.deepStrictEqual(r.rows.slice(0, 2).map(x => x.d), [days[10], days[16]]); assert(r.rows.every(x => x.state === 'fix' && x.grade === 'exact' && x.truth === null));
  const test1 = new Set(r.rows.map(x => x.d)), bad = one(make({ sa: col((i, d) => i < 10 ? undefined : test1.has(d) ? 7 : V(i)) }), days); assert.deepStrictEqual(bad.vs, r.vs); assert(bad.rows.every(x => x.state === 'pending'));
});
test('집단을 나누고, 자료가 없는 날을 같은 날로 세지 않는다', () => {
  const e = days[40], r = one(make({ daum: col((i, d) => i === 22 ? undefined : i === 28 ? V(i) : V(i) - 500), naver: col((i, d) => i === 100 ? undefined : i === 34 ? 9e6 : V(i)), split: { [e]: '2:1' } }), days), g = d => r.rows.find(x => x.d === days[d]).g; assert.deepStrictEqual(g(22), ['C']); assert(g(28).includes('A')); assert.deepStrictEqual(g(34).sort(), ['B', 'D']); assert(g(40).includes('E')); assert(g(10).includes('B')); assert.deepStrictEqual(r.gone, [days[100]]); assert.strictEqual(r.groups.E, 10); assert.deepStrictEqual(tally([days[0]], {}, col(V)), { n: 0, exact: 0, cut: 0, offN: 0 });
});
test('공식 값이 있을 때만 맞고 틀림을 센다. 없으면 모른다고 둔다', () => {
  const d = days[10], K = (v, x = {}) => officialOf({ base: BASE, market: { x: 'KOSPI' }, v: { x: { [d]: v } }, ...x }, 'x'), a = one(make(), days, K(V(10))), t = r => r.rows[0].truth; assert.strictEqual(t(a), true); const b = one(make({ daum: col(V) }), days, K(V(10) + 9)); assert.deepStrictEqual([b.rows[0].state, b.rows[0].after.state], ['fix', 'pending'], '공식 값을 보기 전에는 정하고 본 뒤에는 미룬다'); assert.strictEqual(t(b), false); const o = officialOf({ base: BASE, baseAfter: BASE2, market: { x: 'KOSPI' }, v: { x: { '2026-09-11': 1, '2026-09-14': 2 } } }, 'x'); assert.deepStrictEqual([o['2026-09-11'].base, o['2026-09-14'].base], [BASE, BASE2]);
  let s = sum({ a, b }); assert.deepStrictEqual([s.공식값있음, s.공식값있고정함, s.맞음, s.틀림, s.대상, s.정확도, s.오류율, s.넣은뒤.보류로바뀜], [2, 2, 1, 1, 84, 50, 50, 1]); s = sum({ b }); assert.deepStrictEqual([s.정확도, s.오류율, s.미룬비율, s.넣은뒤.미룸], [0, 100, 0, 1]);      // 17차까지는 이 틀린 결정이 「미룸」으로 바뀌어 오류로 세어지지 않았다
  const w = one(make({ sa: {} }), days.slice(0, 260), K(V(6) + 9)), y = one(make({ sa: col(i => i >= 10 && i % 9 ? V(i) : i >= 10 ? 7 : undefined) }), days, K(V(10) + 9)); assert.strictEqual(w.rows.length, 0); s = sum({ y }); assert.deepStrictEqual([s.공식값있고정함, s.정확도, s.공식값있고미룸, s.미룬것중네이버가다름], [0, '미상', 1, 1]);      // 미룬 날만 있으면 정확도는 미상이고, 그 불일치는 따로 센다
  for (const x of [{ base: null }, { market: {} }, { market: { x: 'KOSDAQ' } }]) { const u = one(make(), days, K(V(10), x)); s = sum({ u }); assert.deepStrictEqual([s.공식값있음, s.기준모름, s.정확도, u.rows[0].grade], [0, 1, '미상', 'exact'], JSON.stringify(x)); }      // 기준을 모르는 공식 값으로 맞았다고 세지 않는다
  assert.deepStrictEqual(rates({ 대상: 10, 정함: 7, 미룸: 3, 맞음: 3, 틀림: 1, 공식값있고정함: 4 }), { 정한비율: 70, 미룬비율: 30, 정확도: 75, 오류율: 25 });
});
test('일부러 틀리게 한 값은 원래 값과 다를 때만 세고, 통과하면 그대로 드러난다', () => {
  assert.deepStrictEqual(Object.values(shift).map(f => f(123456, 111, 222)), [111, 123, 12345, 123457, 123455, 123518, 222, 123450]); const s = sum({ a: one(make(), days) }).바꿈; for (const k of Object.keys(shift)) assert.deepStrictEqual([s[k].n, s[k].통과 ], [k === '1의 자리 버림' ? s[k].n : 42, 0], k);      // 16차까지는 네이버 값을 다음의 값으로 바꿔도 「둘이 같다」며 42건을 모두 통과시켰다
  assert(!('다음의 값' in sum({ a: one(make({ daum: col(V) }), days) }).바꿈));
});
test('한국거래소에서 내려받은 CSV 를 읽는다. 종목이 모자라거나 수가 아니면 받지 않는다', () => {
  const py = `import sys; sys.path.insert(0, ${JSON.stringify(__dirname)})
from krx_official import read, markets, BASE, BASE2
h = '"종목코드","종목명","종가","거래량"\\n'; a = h + '"000660","가","1,000","1,234"\\n"005930","나","5","0"\\n"111111","다","5","7"\\n'
for e in ("cp949", "utf-8-sig"): assert read(a.encode(e), ["000660", "005930"]) == {"000660": 1234, "005930": 0}
for t, c in ((a, ["000660", "222222"]), (h + '"000660","가","1","-"\\n', ["000660"]), (h + '"000660","가","1","1"\\n' * 2, ["000660"]), ("<html>", ["000660"])):
    try: read(t.encode("cp949"), c)
    except ValueError: continue
    raise AssertionError(t)
k = '"종목코드","종목명","시장구분","거래량"\\n"000660","가","KOSPI","1"\\n"111111","나","KOSDAQ","2"\\n'.encode("cp949")
assert markets(k, ["000660", "111111"]) == {"000660": "KOSPI", "111111": "KOSDAQ"} and markets(a.encode("cp949"), ["000660"]) == {}
assert BASE == ${JSON.stringify(BASE)} and BASE2 == ${JSON.stringify(BASE2)}
print("ok")`; assert.strictEqual(execFileSync(process.platform === 'win32' ? 'py' : 'python3', ['-c', py], { encoding: 'utf8' }).trim(), 'ok');
});
// 규칙을 고치는 데 쓴 820건. 새 규칙의 검증이 아니라, 고친 것이 무엇을 바꾸는지 지키는 회귀시험이다. 네이버와 다음만 보고 정하던 127건 가운데 120건은 제3출처가 확인했고 7건은 자격이 있는 제3출처가 없어 미룬다
const FILE = require('path').join(__dirname, '../data/history/VOL20.json');
if (!require('fs').existsSync(FILE)) console.log('건너뜀: 820건 회귀. 2026년 거래량은 별도 묶음(review-18_volume.zip)에 있다');
else test('첫 검증의 820건 회귀. 정함 738건, 미룸 82건이고 제3출처 없이 정한 것은 없다', () => {
  const V20 = require('../data/history/VOL20.json'), R = require('./krx_vol20.js').all(V20, null), s = sum(R); assert.deepStrictEqual([s.대상, s.정함, s.미룸, s.같음, s.등급], [820, 738, 82, 127, { exact: 738, pending: 82 }]); assert.deepStrictEqual([s.집단.A, s.까닭, s.정확도], [{ n: 127, 정함: 120, 미룸: 7 }, { '자격이 있는 제3출처가 없음': 82 }, '미상']); assert(Object.values(R).every(r => r.rows.every(q => q.state !== 'fix' || !r.unfit)));
});
console.log(`거래량 독립 검증 시험 ${n}개 모두 통과`);
