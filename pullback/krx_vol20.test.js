// node pullback/krx_vol20.test.js   거래량 규칙의 독립 검증을 세는 법의 시험. 지어낸 거래량만 쓴다
const { one, sum, tally, shift, EVERY } = require('./krx_vol20.js'), assert = require('assert'), { execFileSync } = require('child_process'), path = require('path'); let n = 0; const test = (name, f) => { try { f(); n++; } catch (e) { console.error('실패: ' + name); throw e; } };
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
  const d = days[10], a = one(make(), days, { [d]: V(10) }), b = one(make({ daum: col(V) }), days, { [d]: V(10) + 9 }), t = r => r.rows[0].truth; assert.strictEqual(t(a), true); assert.strictEqual(t(b), false); const s = sum({ a, b }); assert.deepStrictEqual([s.공식값있음, s.맞음, s.틀림, s.대상], [2, 1, 1, 84]); const c = one(make(), days, { [d]: V(10) + 9 }); assert.strictEqual(c.rows[0].state, 'pending'); assert.strictEqual(t(c), null);
});
test('일부러 틀리게 한 값은 원래 값과 다를 때만 세고, 통과하면 그대로 드러난다', () => {
  assert.deepStrictEqual(Object.values(shift).map(f => f(123456, 111, 222)), [111, 123, 12345, 123457, 123455, 123518, 222, 123450]); const s = sum({ a: one(make(), days) }).바꿈; assert.strictEqual(s['다음의 값'].통과, s['다음의 값'].n); for (const k of Object.keys(shift)) if (k !== '다음의 값') assert.strictEqual(s[k].통과, 0, k); assert(!('다음의 값' in sum({ a: one(make({ daum: col(V) }), days) }).바꿈));
});
test('한국거래소에서 내려받은 CSV 를 읽는다. 종목이 모자라거나 수가 아니면 받지 않는다', () => {
  const py = `import sys; sys.path.insert(0, ${JSON.stringify(__dirname)})
from krx_official import read
h = '"종목코드","종목명","종가","거래량"\\n'; a = h + '"000660","가","1,000","1,234"\\n"005930","나","5","0"\\n"111111","다","5","7"\\n'
for e in ("cp949", "utf-8-sig"): assert read(a.encode(e), ["000660", "005930"]) == {"000660": 1234, "005930": 0}
for t, c in ((a, ["000660", "222222"]), (h + '"000660","가","1","-"\\n', ["000660"]), (h + '"000660","가","1","1"\\n' * 2, ["000660"]), ("<html>", ["000660"])):
    try: read(t.encode("cp949"), c)
    except ValueError: continue
    raise AssertionError(t)
print("ok")`; assert.strictEqual(execFileSync(process.platform === 'win32' ? 'py' : 'python3', ['-c', py], { encoding: 'utf8' }).trim(), 'ok');
});
console.log(`거래량 독립 검증 시험 ${n}개 모두 통과`);
