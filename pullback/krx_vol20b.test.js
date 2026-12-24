// node pullback/krx_vol20b.test.js   두 번째 독립 검증을 세는 법의 시험. 고른 종목과 날짜가 계획(VOL20B.md)과 같은지, 세는 셈이 맞는지 본다
const B = require('./krx_vol20b.js'), { open } = require('./krx_vol20.js'), fs = require('fs'), path = require('path'), assert = require('assert'), { execFileSync } = require('child_process'); let n = 0; const test = (name, f) => { try { f(); n++; } catch (e) { console.error('실패: ' + name); throw e; } };
const PLAN = fs.readFileSync(path.join(__dirname, 'VOL20B.md'), 'utf8'), FILE = path.join(__dirname, '../data/history/VOL20.json'), V20 = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE)) : null;
if (!V20) console.log('건너뜀: 종목이 순위표에서 나왔는가. 2026년 거래량은 별도 묶음(review-18_volume.zip)에 있다');
else test('종목은 계획에 적은 20개이고 이미 본 22종목과 겹치지 않는다', () => {
  const py = `import sys, json; sys.path.insert(0, ${JSON.stringify(__dirname)}); import types\ntry:\n    import requests\nexcept ImportError:\n    sys.modules['requests'] = types.ModuleType('requests')\nimport krx_vol20b as b\nprint(json.dumps([p['code'] for p in b.choose(json.load(open(b.V.OUT, encoding='utf-8')))]))`, l = JSON.parse(execFileSync(process.platform === 'win32' ? 'py' : 'python3', ['-c', py], { encoding: 'utf8' })), seen = new Set(['000660', '005930', ...V20.pick.map(p => p.code)]);
  assert.strictEqual(new Set(l).size, 20); assert(l.every(c => !seen.has(c))); assert.deepStrictEqual(PLAN.match(/^\d{6} .*$/m)[0].split(', ').map(x => x.slice(0, 6)), l); const f = path.join(__dirname, '..', 'data', 'history', 'VOL20B.json'); if (fs.existsSync(f)) assert.deepStrictEqual(JSON.parse(fs.readFileSync(f)).pick.map(p => p.code), l);
});
test('공통 날짜 14일은 계획과 같고, 종목마다의 날짜는 서로 겹치지 않으며 모두 거래일이다', () => {
  assert.deepStrictEqual(PLAN.match(/공통 날짜 \| 14일\. (.*?) \|/)[1].split(', '), B.COMMON); const on = new Set(open('2025-01-02', '2026-12-23')), all = [...Array(20)].map((_, k) => B.own(k)); assert(B.COMMON.every(d => on.has(d))); assert.strictEqual(new Set(all.flat()).size, 231); assert.strictEqual(all.flat().length, 231); assert(all.flat().every(d => on.has(d) && !B.COMMON.includes(d))); assert(all.every(l => l.length === 11 || l.length === 12)); assert.strictEqual([...Array(20)].reduce((s, _, k) => s + B.daysOf(k).length, 0), 511);
});
const days = open('2025-06-02', '2026-12-23'), V = i => 100003 + i * 137, col = f => Object.fromEntries(days.map((d, i) => [d, f(d, i)]).filter(x => x[1] !== undefined)), nv = col((d, i) => V(i)), make = (o = {}) => ({ naver: nv, daum: nv, sa: col((d, i) => d >= '2025-12-24' ? V(i) : undefined), split: {}, ...o }), go = (x, K) => B.all({ from: days[0], to: days.at(-1), pick: [{ code: 'x', name: 'x', rank: 1 }], data: { x } }, K);
test('자격 날짜는 검증 날짜와 겹치지 않는다. 값이 없는 날도 대상에 남기고 미룬다', () => {
  const r = go(make()).x, T = B.daysOf(0); assert.deepStrictEqual(r.rows.map(q => q.d), T); assert.strictEqual(r.vs.n, days.filter(d => d >= '2025-12-24' && !T.includes(d)).length); assert(r.vs.n >= 200); assert.deepStrictEqual(r.rows.filter(q => q.state !== 'fix').map(q => q.d), ['2025-09-19']);
  const g = go(make({ naver: col((d, i) => d === T[3] ? undefined : V(i)) })).x; assert.strictEqual(g.rows.length, T.length); assert.strictEqual(g.rows[3].state, 'pending'); const e = B.parts(go({})); assert.deepStrictEqual([e.전체.대상, e.전체.정함, e.전체.정확도], [T.length, 0, '미상']);
});
test('네이버와 다음이 함께 틀린 날을 제3출처가 걸러 낸다. 집단을 나누어 센 것의 합이 전체와 같다', () => {
  const T = B.daysOf(0), bad = col((d, i) => d === T[5] ? V(i) + 1 : V(i)), R = go(make({ naver: bad, daum: bad })), q = R.x.rows[5], P = B.parts(R); assert.deepStrictEqual([q.pair, q.state], [true, 'pending']); for (const [a, b] of [['공통날짜', '종목마다날짜'], ['둘이같은날', '둘이다른날'], ['자격있는종목', '자격없는종목']]) for (const k of ['대상', '정함', '미룸']) assert.strictEqual(P[a][k] + P[b][k], P.전체[k]); assert.strictEqual(P.공통날짜.대상, 14);
});
console.log(`두 번째 거래량 검증 시험 ${n}개 모두 통과`);
