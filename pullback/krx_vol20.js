// 거래량 규칙 판 6 의 독립 검증. 방법은 자료를 받기 전에 VOL20.md 에 적었고 여기서는 그대로 센다. 거래량만 읽는다. 가격, 신호, 성과는 읽지도 계산하지도 않고 어떤 자료도 고치지 않는다
// node pullback/krx_vol20.js [--json]    표를 보이거나 결과를 통째로 낸다
// 이 820건은 규칙을 고치는 데 이미 썼다. 17차부터는 바뀐 규칙이 전과 어떻게 다른지 보는 회귀시험으로만 쓰고, 새 규칙의 검증은 krx_vol20b.js 의 새 종목으로 한다
// 한국거래소의 공식 값은 data/history/VOL20KRX.json { at, src, base 세는 기준, market: {종목: 시장}, v: {종목: {날짜: 거래량}} } 에 있으면 읽는다. 없거나 시장과 기준을 확인하지 못했으면 정답을 모르는 것이고, 맞았다고 세지 않는다
const fs = require('fs'), path = require('path'), { volume, kind, unfit, unsureKrx } = require('./krx_rule6.js'), H = path.join(__dirname, '..', 'data', 'history'), EVERY = 6, F = ['2024-06-25', '2025-03-04', '2026-09-14'];
const shift = { '앞날의 값': (n, p) => p, '1000분의 1': n => Math.floor(n / 1000), '자리 하나 빠짐': n => Math.floor(n / 10), '1주 많음': n => n + 1, '1주 적음': n => n - 1, '0.05% 많음': n => Math.round(n * 1.0005), '다음의 값': (n, p, d) => d, '1의 자리 버림': n => Math.floor(n / 10) * 10 };
const add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; }, med = l => { const s = [...l].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
// 거래소가 연 날. 시세와 따로 만든 달력에서 온다
function open(from, to) {
  const a = JSON.parse(fs.readFileSync(path.join(H, 'KRXDAYS.json'))), b = JSON.parse(fs.readFileSync(path.join(H, '..', 'closed-days.json'))).KRW, off = new Set([...a.closed.filter(d => d <= a.to), ...b.filter(d => d > a.to)]), l = []; for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) { const q = new Date(t), d = q.toISOString().slice(0, 10); if (q.getUTCDay() % 6 && !off.has(d)) l.push(d); } return l;
}
const tally = (days, a, b) => { const o = { n: 0, exact: 0, cut: 0, offN: 0 }; for (const d of days) { const k = kind(a[d], b[d]); if (!['exact', 'cut', 'off'].includes(k)) continue; o.n++; o[k === 'off' ? 'offN' : k]++; } return o; };
// 한 종목의 공식 값 {날짜: { v, market, base }}
const officialOf = (K, code) => Object.fromEntries(Object.entries(K?.v?.[code] || {}).map(([d, v]) => [d, { v, market: K.market?.[code] || null, base: K.base || null }]));
// x 한 종목의 자료, all 거래일, official {날짜: { v, market, base }}, days 검증 날짜를 미리 정했으면 그 목록(없으면 6일마다 하루)
const MARKET = 'KOSPI';
function one(x, all, official = {}, days = null) {
  const nv = x.naver || {}, dm = x.daum || {}, sa = x.sa || {}, both = Object.keys(nv).filter(d => d in sa).sort(), test = days || both.filter((_, i) => i % EVERY === 0), on = new Set(test), fit = both.filter(d => !on.has(d)), vs = tally(fit, sa, nv), first = Object.keys(nv).sort()[0], list = all.filter(d => d >= first), at = new Map(all.map((d, i) => [d, i]));
  const near = (d, e, n) => { const i = at.get(d), j = all.findIndex(q => q >= e); return i >= j - n && i < j + n; }, sp = Object.keys(x.split || {}).filter(d => first <= d);
  const group = d => { const n = nv[d], m = dm[d], g = []; if (n === undefined || m === undefined || (d >= both[0] && sa[d] === undefined)) g.push('C'); else g.push(n === m ? 'A' : 'B'); if (n === undefined && m === undefined) g.push('C'); const i = list.indexOf(d), h = list.slice(Math.max(0, i - 20), i).map(q => nv[q]).filter(v => v > 0); if ([n, m, sa[d]].some(v => v !== undefined && !(v > 0 && Math.abs(v - Math.round(v)) < 1e-3)) || (h.length >= 5 && n > 0 && (n > 50 * med(h) || n < med(h) / 50))) g.push('D'); if (sp.some(e => near(d, e, 5))) g.push('E'); if (F.some(e => near(d, e, 20))) g.push('F'); if (official[d] != null) g.push('G'); return [...new Set(g)]; };
  const run = (d, n, m = dm[d]) => volume({ orig: 0, naver: n, daum: m, market: MARKET, krx: official[d] ?? null, third: [{ name: 'stockanalysis', v: sa[d], vs }] }), rows = test.map(d => { const r = run(d, nv[d]), t = run(d, nv[d], null), i = list.indexOf(d), wrong = {}; for (const [k, f] of Object.entries(shift)) { const v = f(nv[d], nv[list[i - 1]], dm[d]); if (v === undefined || v === nv[d]) continue; const q = run(d, v); wrong[k] = q.state === 'fix' ? q.grade : null; } const known = official[d] != null && !unsureKrx(official[d], MARKET); return { d, g: group(d), state: r.state, grade: r.grade || null, pair: nv[d] !== undefined && nv[d] === dm[d], why: r.why, third: t.state === 'fix' ? t.grade : t.why, known, truth: known && r.state === 'fix' ? r.use === official[d].v : null, wrong }; });
  const base = {}; for (const [n, o] of [['다음', dm], ['야후', x.yahoo || {}], ['StockAnalysis', sa]]) base[n] = tally(list, o, nv); base['StockAnalysis 대 야후'] = tally(list, sa, x.yahoo || {});
  const groups = {}, years = {}; for (const d of list) { for (const g of group(d)) add(groups, g); const y = d < '2024-06-25' ? '2024-01-02~06-24' : d < '2025-03-04' ? '2024-06-25~2025-02-28' : d < '2026-09-14' ? '2025-03-04~2026-09-11' : '2026-09-14~'; years[y] ??= { n: 0, exact: 0, cut: 0, offN: 0 }; const k = kind(dm[d], nv[d]); if (['exact', 'cut', 'off'].includes(k)) { years[y].n++; years[y][k === 'off' ? 'offN' : k]++; } }
  return { days: list.length, vs, unfit: unfit(vs), rows, base, groups, years, gone: list.filter(d => nv[d] === undefined), odd: list.filter(d => group(d).includes('D')), split: x.split || {} };
}
function all(V, K) { const days = open(V.from, V.to); return Object.fromEntries(V.pick.map(p => { const x = V.data[p.code] || {}; return [p.code, { name: p.name, rank: p.rank, lost: ['naver', 'daum', 'yahoo', 'sa'].filter(k => !x[k]), ...one(x, days, officialOf(K, p.code)) }]; })); }
// 네 비율은 서로 다른 것이다. 정한 비율과 미룬 비율은 전체로 나누고, 정확도와 오류율은 공식 값이 있고 규칙이 정한 날로만 나눈다. 그런 날이 없으면 0이나 100% 가 아니라 「미상」이다
const rates = o => { const p = (a, b) => b ? +(100 * a / b).toFixed(2) : '미상'; return { 정한비율: p(o.정함, o.대상), 미룬비율: p(o.미룸, o.대상), 정확도: p(o.맞음, o.공식값있고정함), 오류율: p(o.틀림, o.공식값있고정함) }; };
function sum(R) {
  const l = Object.values(R).flatMap(r => r.rows), o = { 대상: l.length, 정함: l.filter(r => r.state === 'fix').length, 미룸: l.filter(r => r.state !== 'fix').length, 같음: l.filter(r => r.pair).length, 공식값있음: l.filter(r => r.known).length, 기준모름: l.filter(r => r.g.includes('G') && !r.known).length, 공식값있고정함: l.filter(r => r.truth !== null).length, 맞음: l.filter(r => r.truth === true).length, 틀림: l.filter(r => r.truth === false).length, 등급: {}, 까닭: {}, 다음없이: {}, 집단: {}, 바꿈: {} };
  Object.assign(o, rates(o)); for (const r of l) { add(o.등급, r.grade || 'pending'); if (r.state !== 'fix') add(o.까닭, r.why.replace(/ \(.*/, '')); add(o.다음없이, ['exact', 'cut', 'krx'].includes(r.third) ? r.third : r.third.replace(/ \(.*/, '')); for (const g of r.g) { o.집단[g] ??= { n: 0, 정함: 0, 미룸: 0 }; o.집단[g].n++; o.집단[g][r.state === 'fix' ? '정함' : '미룸']++; } for (const [k, v] of Object.entries(r.wrong)) { o.바꿈[k] ??= { n: 0, 통과: 0 }; o.바꿈[k].n++; if (v) o.바꿈[k].통과++; } } return o;
}
module.exports = { MARKET, officialOf, rates, one, all, sum, show, open, shift, tally, EVERY };
if (require.main === module) {
  const V = JSON.parse(fs.readFileSync(path.join(H, 'VOL20.json'))), k = path.join(H, 'VOL20KRX.json'), R = all(V, fs.existsSync(k) ? JSON.parse(fs.readFileSync(k)) : null), S = sum(R); if (process.argv.includes('--json')) { process.stdout.write(JSON.stringify({ sum: S, each: R })); } else show(R, S);
}
function show(R, S) {
  console.log(JSON.stringify(S, null, 1)); const p = v => v.n ? (100 * (v.exact + v.cut) / v.n).toFixed(1) + '%' : '-'; console.log('종목 | 자격 날짜 exact cut off | 자격 | 정함/대상 | 다음 | 야후 | SA | SA=야후 | 집단'); for (const [c, r] of Object.entries(R)) console.log(c, r.name, '|', r.vs.n, r.vs.exact, r.vs.cut, r.vs.offN, '|', r.unfit || '있음', '|', r.rows.filter(x => x.state === 'fix').length + '/' + r.rows.length, '|', p(r.base.다음), '|', p(r.base.야후), '|', p(r.base.StockAnalysis), '|', p(r.base['StockAnalysis 대 야후']), '|', JSON.stringify(r.groups), JSON.stringify(r.split));
  const Y = {}; for (const r of Object.values(R)) for (const [y, v] of Object.entries(r.years)) { Y[y] ??= { n: 0, exact: 0, cut: 0, offN: 0 }; for (const k in v) Y[y][k] += v[k]; } console.log('네이버와 다음, 기간마다', JSON.stringify(Y, null, 1));
}
