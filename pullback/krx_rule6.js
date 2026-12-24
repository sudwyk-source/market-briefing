// 보완 규칙 판 6 의 제안. 아직 쓰지 않는다. krx_fill.js 의 규칙은 판 5 그대로이고 pending 도 그대로다. 사용자가 받아들이면 그때 krx_fill.js 로 옮긴다
// node pullback/krx_rule6.js    받은 자료(KRXODD.json, KRXTHIRD.json)에 제안을 대어 보고 결과만 보인다. 아무것도 쓰지 않는다
//
// 판 5 와 다른 점은 하나다. 원본의 거래량이 틀렸거나 비었으면, 네이버와 다음이 같든 다르든 자격이 있는 제3출처가 네이버를 확인할 때만 네이버 값을 쓴다. 값을 보기 전에 정해 둘 것은 아래와 같다
//   16차까지의 제안은 네이버와 다음이 같으면 제3출처를 보지 않고 정했다. 두 곳은 같은 값을 받아 함께 틀릴 수 있으므로 17차에 고쳤다
//   1. 가격과 거래량은 따로 정한다. 하나가 통과했다고 다른 것도 통과한 것으로 보지 않는다
//   2. 원본의 거래량이 정상이면(네이버와 2% 안) 원본을 둔다. 다음이 다르면 불확실 표시를 단다. 다만 한국거래소 값이 있고 원본과 다르면 두지 않고 미룬다(18차). 17차까지는 원본이 정상이면 공식 값을 보지 않았다
//   3. 네이버와 다음이 똑같은 것만으로는 정하지 않는다. 같았는지는 pair 로 적기만 한다
//   4. 한국거래소 값을 먼저 본다. 그 값의 시장(market)이 종목의 시장과 같고 세는 기준(base)이 BASE 임을 확인한 것만 공식 값이다. 네이버와 정확히 같을 때만 네이버를 쓰고, 다르면 정하지 않는다
//      BASE 는 날짜에 따라 다르다. 2026-09-14 에 애프터마켓(16시~20시)이 열렸고 네이버는 그 거래를 더한다. 그날부터는 애프터마켓을 넣고 대체거래소(NXT)를 뺀 값임을 확인해야 공식 값으로 본다. 날짜(d)를 주지 않으면 확인하지 못한 것이다
//      시장이나 기준을 확인하지 못한 값은 네이버를 확인하는 데 쓰지 않는다. 그 값이 네이버와 다르면 어느 쪽 기준이 다른지 모르므로 정하지 않고, 같으면 없는 것으로 보고 5 로 간다
//   5. 한국거래소 값이 없으면 자격이 있는 제3출처를 모두 본다. 자격은 그날을 뺀 200일 이상을 네이버와 견주어 100일에 99일 이상이 같고(버린 값 포함), 1의 자리를 버린 값을 준다면 그런 날이 30일 이상 있는 것이다. 견준 집계에 빈칸이 있거나 합이 맞지 않으면 자격이 없는 것으로 본다
//      14차까지 이 자리에 「다른 날이 0.5% 이하」라고도 적혀 있었으나 만든 적이 없는 조건이었다. 99% 하나로 통일할지, 99.5% 로 올릴지는 FILL.md 의 비교를 보고 사용자가 정한다
//   6. 자격이 있는 출처가 모두 네이버와 같거나(exact) 1의 자리만 버린 값(cut)이어야 한다. 하나라도 다르거나 없으면 정하지 않는다. 제3출처의 값을 대신 넣지 않고, 평균을 내지 않고, 맞는 출처만 고르지 않는다
//   7. 정하지 못한 날은 pending 이고, 하나라도 남으면 최종 검증을 막는다
//   8. 하루 30% 는 늘 앞날의 종가로 나눈다. 판 5 는 뒷날과 견줄 때 뒷날의 종가로 나누어, 앞 100 · 그날 100 · 뒤 70 처럼 실제로는 -30% 인 정상 움직임을 42.86% 로 보고 거부한다
const AFTER = '2026-09-14', BASE = '한국거래소의 정규장과 시간외. 대체거래소 제외', BASE2 = '한국거래소의 정규장과 시간외와 애프터마켓. 대체거래소 제외', baseOf = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) ? d < AFTER ? BASE : BASE2 : null, VOL = .02, NEED = { days: 200, same: .99, cut: 30 }, num = v => typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && isFinite(v.replace(/,/g, '')) ? +v.replace(/,/g, '') : null, tidy = v => { v = num(v); return v !== null && Math.abs(v - Math.round(v)) < 1e-3 ? Math.round(v) : null; };
// krx_third.py 의 kind 와 같은 나눔. a 제3출처, b 기준 출처
function kind(a, b) { for (const [x, who] of [[a, '제3출처'], [b, '기준']]) { const v = num(x); if (v === null) return who + ' 자료 없음'; if (v < 0) return who + ' 음수'; if (v === 0) return who + ' 0'; if (tidy(v) === null) return who + ' 정수가 아님'; } a = tidy(a); b = tidy(b); return a === b ? 'exact' : a === Math.floor(b / 10) * 10 ? 'cut' : 'off'; }
const wide = (a, b) => Math.abs(a / b - 1) > VOL + 1e-9, ok = v => tidy(v) > 0;
// vs 는 krx_third.py 의 same 이 낸 집계. 자격이 있으면 null, 없으면 까닭
// 넷(n, exact, cut, offN)이 모두 0 이상의 유한한 정수이고 exact + cut + offN = n 이어야 한다. 하나라도 빠지면 나누기의 결과가 NaN 이 되어 「99% 보다 작다」가 거짓이 되므로 비율보다 먼저 본다
const COUNTS = ['n', 'exact', 'cut', 'offN'], unfit = vs => { if (!vs || typeof vs !== 'object') return '견준 집계가 없음'; const k = COUNTS.find(k => !Number.isSafeInteger(vs[k]) || vs[k] < 0); if (k) return `견준 집계의 ${k} 가 0 이상의 정수가 아님`; if (vs.exact + vs.cut + vs.offN !== vs.n) return `견준 집계의 합이 맞지 않음 (${vs.exact} + ${vs.cut} + ${vs.offN}, n ${vs.n})`;
  return vs.n < NEED.days ? `견준 날이 ${vs.n}일뿐임` : (vs.exact + vs.cut) / vs.n < NEED.same ? `${vs.offN}일이 네이버와 다름` : vs.cut && vs.cut < NEED.cut ? '1의 자리를 버린다고 볼 날이 모자람' : null; };
// 공식 값인가. krx = { v, market, base }, market 은 종목의 시장, d 는 거래일. 공식 값이면 null, 아니면 까닭
const unsureKrx = (krx, market, d) => !krx || typeof krx !== 'object' ? '시장과 기준의 기록이 없음' : !market || krx.market !== market ? `시장이 다름 (${krx.market || '모름'}, 종목 ${market || '모름'})` : !baseOf(d) ? '거래일을 모름' : krx.base !== baseOf(d) ? d >= AFTER && krx.base ? '애프터마켓을 넣고 대체거래소를 뺀 값인지 확인하지 못함' : '세는 기준을 확인하지 못함' : null;
// x = { d 거래일, orig, naver, daum, market, krx: { v, market, base }, third: [{ name, v, vs }] } → { state: keep | fix | pending, use, grade krx | exact | cut, pair 다음도 같은가, why }
function volume(x) {
  if (!ok(x.naver)) return { state: 'pending', use: null, why: '네이버 거래량이 없음' }; const n = tidy(x.naver), given = x.krx?.v ?? (typeof x.krx === 'object' ? null : x.krx), pair = ok(x.daum) && tidy(x.daum) === n, fix = (grade, why) => ({ state: 'fix', use: n, grade, pair, why }), wait = why => ({ state: 'pending', use: null, why });
  if (ok(x.orig) && !wide(x.orig, n)) { const k = x.krx != null ? kind(given, x.orig) : 'exact'; if (k !== 'exact') { const bad = unsureKrx(x.krx, x.market, x.d); return wait(bad ? `확인하지 못한 공식 값이 원본과 다름 (${bad})` : `원본이 한국거래소와 다름 (${k})`); } return { state: 'keep', use: x.orig, unsure: !(tidy(x.orig) === n && pair), why: '원본이 정상' }; }
  if (x.krx != null) { const bad = unsureKrx(x.krx, x.market, x.d), k = kind(given, n); if (!bad) return k === 'exact' ? fix('krx', '한국거래소와 같음') : wait(`한국거래소와 다름 (${k})`); if (k !== 'exact') return wait(`확인하지 못한 공식 값이 네이버와 다름 (${bad})`); }
  const all = (x.third || []).map(t => ({ name: t.name, bad: unfit(t.vs), k: kind(t.v, n), cut: t.vs?.cut > 0 })), fit = all.filter(t => !t.bad); if (!fit.length) return wait('자격이 있는 제3출처가 없음' + (all.length ? ` (${all.map(t => t.name + ' ' + t.bad).join(', ')})` : ''));
  const no = fit.filter(t => !(t.k === 'exact' || (t.k === 'cut' && t.cut))); if (no.length) return wait(`제3출처가 확인하지 못함 (${no.map(t => t.name + ' ' + t.k).join(', ')})`);
  return fix(fit.every(t => t.k === 'exact') ? 'exact' : 'cut', `${fit.map(t => t.name).join(', ')} 로 네이버를 확인`);
}
// 공식 값을 보지 않은 결정. 정확도는 이것을 공식 값과 견주어 센다. 공식 값을 넣고 정하면 틀린 결정이 「미룸」으로 바뀌어 오류에서 빠진다
const auto = x => volume({ ...x, krx: null });
// 빠진 날의 가격. 네이버와 다음의 네 가격이 0.05% 안에서 같아야 하고, 앞뒤 거래일에서 원본 · 네이버 · 다음의 네 가격이 똑같아야 한다. 종가가 틀린 것으로 이미 찾은 날은 견주는 날에서 뺀다(판 5 와 같음). near 는 [[날짜, 원본, 네이버, 다음]]
// 네 가격은 시가, 고가, 저가, 종가의 차례다. 넷이 모두 0보다 큰 유한한 수이고 저가 <= 시가, 종가 <= 고가여야 한다. 빈 배열은 「모두 같다」가 참이 되므로 개수를 먼저 본다
const quad = a => { if (!Array.isArray(a) || a.length < 4) return '네 가격이 없음'; const [o, h, l, c] = a; return [0, 1, 2, 3].some(i => !(typeof a[i] === 'number' && isFinite(a[i]) && a[i] > 0)) ? '가격이 아닌 값이 있음' : h < Math.max(o, c, l) || l > Math.min(o, c) ? '시가나 종가가 고가 · 저가 밖' : null; };
function price(d, naver, daum, near) {
  const close = (a, b, e) => a.slice(0, 4).every((v, i) => Math.abs(v / b[i] - 1) <= e), wait = why => ({ state: 'pending', use: null, why }); if (!naver || !daum) return wait('받지 못한 출처가 있음'); for (const [n, q] of [['네이버', naver], ['다음', daum]]) { const w = quad(q); if (w) return wait(`${n}의 ${w}`); } if (!close(naver, daum, 5e-4)) return wait('두 출처의 가격이 다름');
  if (!Array.isArray(near) || !near.some(x => x?.[0] < d) || !near.some(x => x?.[0] > d) || !near.every(x => x.length >= 4 && [1, 2, 3].every(i => !quad(x[i])) && close(x[1], x[2], 1e-12) && close(x[1], x[3], 1e-12))) return wait('가격 조정 기준이 같은지 확인하지 못함'); return { state: 'fix', use: naver.slice(0, 4), why: '두 출처가 같음' };
}
// 앞날의 종가 prev, 그날의 종가 c, 뒷날의 종가 next. 시간 순서대로 하루에 30% 를 넘게 움직이면 그 까닭. 앞뒤 가운데 하나만 있어도 된다
function swing(prev, c, next) { const ok = v => typeof v === 'number' && isFinite(v) && v > 0, far = (a, b) => !(Math.abs(b - a) <= a * .3 * (1 + 1e-9)), got = v => v != null; if (![prev, c, next].filter(got).every(ok) || !ok(c)) return '가격이 아님'; return !got(prev) && !got(next) ? '견줄 종가가 없음' : got(prev) && far(prev, c) ? '앞날보다 30% 넘게 움직임' : got(next) && far(c, next) ? '뒷날에 30% 넘게 움직임' : null; }
module.exports = { AFTER, BASE, BASE2, baseOf, auto, unsureKrx, swing, kind, wide, quad, unfit, volume, price, NEED, VOL };
if (require.main === module) {
  const fs = require('fs'), path = require('path'), J = n => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'history', n + '.json'), 'utf8')), Q = J('KRXODD'), T = J('KRXTHIRD').tickers, AFTER = '2022-12-31';
  for (const id of Object.keys(T)) {
    const f = J(id), at = d => f.d.indexOf(d), third = d => Object.entries(T[id]).flatMap(([day, q]) => Object.entries(q.third).filter(([n, o]) => o.vs && n !== 'yahoo').map(([name, o]) => ({ name, v: d === day ? o.that?.[0] : o.raw?.[d] ?? null, vs: o.vs.naver }))), apart = new Set(Q.apart[id].days.map(x => x[0]));
    const l = Q.vol[id].mine.filter(m => m[0] > AFTER).map(([d, orig, naver, daum]) => [d, volume({ orig, naver, daum: apart.has(d) ? null : daum, third: third(d) })]), n = l.reduce((o, [, r]) => (o[r.grade || r.state] = (o[r.grade || r.state] || 0) + 1, o), {}); console.log(id, '틀린 거래량', l.length, JSON.stringify(n)); for (const [d, r] of l) if (r.state !== 'fix' || !r.pair) console.log('  ', d, JSON.stringify(r));
    for (const [d, x] of Object.entries(Q.lost?.[id] || {})) if (d > AFTER) { const near = Object.entries(x.near).filter(([k]) => !Q.days[id][k]).map(([k, n]) => [k, ['o', 'h', 'l', 'c'].map(c => f[c][at(k)]), n.naver, n.daum]); console.log('   빠진 날', d, '가격', JSON.stringify(price(d, x.naver, x.daum, near)), '거래량', JSON.stringify(volume({ orig: 0, naver: x.naver?.[4], daum: x.daum?.[4], third: third(d) }))); }
  }
}
