// 거래량 규칙 판 6 보완안의 두 번째 독립 검증. 방법은 자료를 받기 전에 VOL20B.md 에 적었고 여기서는 그대로 센다. 거래량만 읽는다. 신호나 성과는 계산하지 않고 어떤 자료도 고치지 않는다
// node pullback/krx_vol20b.js [--json]
const fs = require('fs'), path = require('path'), { one, sum, show, open, officialOf } = require('./krx_vol20.js'), H = path.join(__dirname, '..', 'data', 'history');
// 모든 종목이 함께 보는 날. 사용자가 한국거래소에서 내려받을 14일과 같다. 스무 종목의 답을 한 파일로 한꺼번에 맞춰 볼 수 있다
const COMMON = ['2025-09-19', '2025-12-24', '2026-01-30', '2026-03-11', '2026-04-14', '2026-05-20', '2026-06-10', '2026-06-25', '2026-07-30', '2026-09-03', '2026-09-15', '2026-10-13', '2026-11-16', '2026-12-18'], OWN = ['2025-12-26', '2026-12-23'], N = 20;
// k 번째 종목만 보는 날. 두 종목이 같은 날을 갖지 않는다
const own = k => open(...OWN).filter(d => !COMMON.includes(d)).filter((_, i) => i % N === k), daysOf = k => [...COMMON, ...own(k)].sort();
function all(V, K) { const days = open(V.from, V.to); return Object.fromEntries(V.pick.map((p, k) => { const x = V.data[p.code] || {}, r = one(x, days, officialOf(K, p.code), daysOf(k)); for (const q of r.rows) q.common = COMMON.includes(q.d); return [p.code, { name: p.name, rank: p.rank, lost: ['naver', 'daum', 'yahoo', 'sa'].filter(s => !x[s]), ...r }]; })); }
// 공통 날짜와 종목마다의 날짜, 네이버와 다음이 같은 날과 다른 날, 제3출처의 자격이 있는 종목과 없는 종목을 따로 센다
const part = (R, f) => sum(Object.fromEntries(Object.entries(R).map(([c, r]) => [c, { ...r, rows: r.rows.filter(q => f(q, r)) }]))), parts = R => ({ 전체: sum(R), 공통날짜: part(R, q => q.common), 종목마다날짜: part(R, q => !q.common), 둘이같은날: part(R, q => q.pair), 둘이다른날: part(R, q => !q.pair), 자격있는종목: part(R, (_, r) => !r.unfit), 자격없는종목: part(R, (_, r) => !!r.unfit) });
module.exports = { COMMON, OWN, own, daysOf, all, parts };
if (require.main === module) {
  const k = path.join(H, 'VOL20KRX.json'), R = all(JSON.parse(fs.readFileSync(path.join(H, 'VOL20B.json'))), fs.existsSync(k) ? JSON.parse(fs.readFileSync(k)) : null), P = parts(R); if (process.argv.includes('--json')) process.stdout.write(JSON.stringify({ parts: P, each: R })); else { show(R, P.전체); for (const [n, s] of Object.entries(P)) console.log(n, `대상 ${s.대상}, 정함 ${s.정함} (${s.정한비율}%), 미룸 ${s.미룸} (${s.미룬비율}%), 정확도 ${s.정확도}, 오류율 ${s.오류율}`); }
}
