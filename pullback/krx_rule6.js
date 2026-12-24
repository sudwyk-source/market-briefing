// 보완 규칙 판 6 의 제안. 아직 쓰지 않는다. krx_fill.js 의 규칙은 판 5 그대로이고 pending 도 그대로다. 사용자가 받아들이면 그때 krx_fill.js 로 옮긴다
// node pullback/krx_rule6.js    받은 자료(KRXODD.json, KRXTHIRD.json)에 제안을 대어 보고 결과만 보인다. 아무것도 쓰지 않는다
//
// 판 5 와 다른 점은 하나다. 네이버와 다음의 거래량이 다를 때, 제3출처로 네이버를 확인할 수 있으면 네이버 값을 쓴다. 값을 보기 전에 정해 둘 것은 아래와 같다
//   1. 가격과 거래량은 따로 정한다. 하나가 통과했다고 다른 것도 통과한 것으로 보지 않는다
//   2. 원본의 거래량이 정상이면(네이버와 2% 안) 원본을 둔다. 다음이 다르면 불확실 표시를 단다
//   3. 원본이 틀렸거나 비었으면 네이버와 다음이 똑같을 때 그 값을 쓴다(판 5)
//   4. 둘이 다르면 한국거래소 값을 먼저 본다. 있으면 네이버와 정확히 같을 때만 네이버를 쓰고, 다르면 정하지 않는다
//   5. 한국거래소 값이 없으면 자격이 있는 제3출처를 모두 본다. 자격은 그날을 뺀 200일 이상을 네이버와 견주어 100일에 99일 이상이 같고, 다른 날이 비율로 0.5% 이하이며, 1의 자리를 버린 값을 준다면 그런 날이 30일 이상 있는 것이다
//   6. 자격이 있는 출처가 모두 네이버와 같거나(exact) 1의 자리만 버린 값(cut)이어야 한다. 하나라도 다르거나 없으면 정하지 않는다. 제3출처의 값을 대신 넣지 않고, 평균을 내지 않고, 맞는 출처만 고르지 않는다
//   7. 정하지 못한 날은 pending 이고, 하나라도 남으면 최종 검증을 막는다
//   8. 하루 30% 는 늘 앞날의 종가로 나눈다. 판 5 는 뒷날과 견줄 때 뒷날의 종가로 나누어, 앞 100 · 그날 100 · 뒤 70 처럼 실제로는 -30% 인 정상 움직임을 42.86% 로 보고 거부한다
const VOL = .02, NEED = { days: 200, same: .99, cut: 30 }, num = v => typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && isFinite(v.replace(/,/g, '')) ? +v.replace(/,/g, '') : null, tidy = v => { v = num(v); return v !== null && Math.abs(v - Math.round(v)) < 1e-3 ? Math.round(v) : null; };
// krx_third.py 의 kind 와 같은 나눔. a 제3출처, b 기준 출처
function kind(a, b) { for (const [x, who] of [[a, '제3출처'], [b, '기준']]) { const v = num(x); if (v === null) return who + ' 자료 없음'; if (v < 0) return who + ' 음수'; if (v === 0) return who + ' 0'; if (tidy(v) === null) return who + ' 정수가 아님'; } a = tidy(a); b = tidy(b); return a === b ? 'exact' : a === Math.floor(b / 10) * 10 ? 'cut' : 'off'; }
const wide = (a, b) => Math.abs(a / b - 1) > VOL + 1e-9, ok = v => tidy(v) > 0;
// vs 는 krx_third.py 의 same 이 낸 집계. 자격이 있으면 null, 없으면 까닭
const unfit = vs => !vs || !(vs.n >= NEED.days) ? `견준 날이 ${vs?.n || 0}일뿐임` : (vs.exact + vs.cut) / vs.n < NEED.same ? `${vs.offN}일이 네이버와 다름` : vs.cut && vs.cut < NEED.cut ? '1의 자리를 버린다고 볼 날이 모자람' : null;
// x = { orig, naver, daum, krx, third: [{ name, v, vs }] } → { state: keep | fix | pending, use, grade, why }
function volume(x) {
  if (!ok(x.naver)) return { state: 'pending', use: null, why: '네이버 거래량이 없음' }; const n = tidy(x.naver), fix = (grade, why) => ({ state: 'fix', use: n, grade, why }), wait = why => ({ state: 'pending', use: null, why });
  if (ok(x.orig) && !wide(x.orig, n)) return { state: 'keep', use: x.orig, unsure: !(tidy(x.orig) === n && ok(x.daum) && tidy(x.daum) === n), why: '원본이 정상' };
  if (ok(x.daum) && tidy(x.daum) === n) return fix('two', '네이버와 다음이 같음'); if (x.krx != null) { const k = kind(x.krx, n); return k === 'exact' ? fix('krx', '한국거래소와 같음') : wait(`한국거래소와 다름 (${k})`); }
  const all = (x.third || []).map(t => ({ name: t.name, bad: unfit(t.vs), k: kind(t.v, n), cut: t.vs?.cut > 0 })), fit = all.filter(t => !t.bad); if (!fit.length) return wait('자격이 있는 제3출처가 없음' + (all.length ? ` (${all.map(t => t.name + ' ' + t.bad).join(', ')})` : ''));
  const no = fit.filter(t => !(t.k === 'exact' || (t.k === 'cut' && t.cut))); if (no.length) return wait(`제3출처가 확인하지 못함 (${no.map(t => t.name + ' ' + t.k).join(', ')})`);
  return fix(fit.every(t => t.k === 'exact') ? 'exact' : 'cut', `${fit.map(t => t.name).join(', ')} 로 네이버를 확인`);
}
// 빠진 날의 가격. 네이버와 다음의 네 가격이 0.05% 안에서 같아야 하고, 앞뒤 거래일에서 원본 · 네이버 · 다음의 네 가격이 똑같아야 한다. 종가가 틀린 것으로 이미 찾은 날은 견주는 날에서 뺀다(판 5 와 같음). near 는 [[날짜, 원본, 네이버, 다음]]
function price(d, naver, daum, near) {
  const close = (a, b, e) => a && b && a.slice(0, 4).every((v, i) => v > 0 && b[i] > 0 && Math.abs(v / b[i] - 1) <= e), wait = why => ({ state: 'pending', use: null, why }); if (!naver || !daum) return wait('받지 못한 출처가 있음'); if (!close(naver, daum, 5e-4)) return wait('두 출처의 가격이 다름');
  if (!near.some(x => x[0] < d) || !near.some(x => x[0] > d) || !near.every(x => close(x[1], x[2], 1e-12) && close(x[1], x[3], 1e-12))) return wait('가격 조정 기준이 같은지 확인하지 못함'); return { state: 'fix', use: naver.slice(0, 4), why: '두 출처가 같음' };
}
// 앞날의 종가 prev, 그날의 종가 c, 뒷날의 종가 next. 시간 순서대로 하루에 30% 를 넘게 움직이면 그 까닭. 앞뒤 가운데 하나만 있어도 된다
function swing(prev, c, next) { const ok = v => typeof v === 'number' && isFinite(v) && v > 0, far = (a, b) => !(Math.abs(b - a) <= a * .3 * (1 + 1e-9)), got = v => v != null; if (![prev, c, next].filter(got).every(ok) || !ok(c)) return '가격이 아님'; return !got(prev) && !got(next) ? '견줄 종가가 없음' : got(prev) && far(prev, c) ? '앞날보다 30% 넘게 움직임' : got(next) && far(c, next) ? '뒷날에 30% 넘게 움직임' : null; }
module.exports = { swing, kind, wide, unfit, volume, price, NEED, VOL };
if (require.main === module) {
  const fs = require('fs'), path = require('path'), J = n => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'history', n + '.json'), 'utf8')), Q = J('KRXODD'), T = J('KRXTHIRD').tickers, AFTER = '2022-12-31';
  for (const id of Object.keys(T)) {
    const f = J(id), at = d => f.d.indexOf(d), third = d => Object.entries(T[id]).flatMap(([day, q]) => Object.entries(q.third).filter(([n, o]) => o.vs && n !== 'yahoo').map(([name, o]) => ({ name, v: d === day ? o.that?.[0] : o.raw?.[d] ?? null, vs: o.vs.naver }))), apart = new Set(Q.apart[id].days.map(x => x[0]));
    const l = Q.vol[id].mine.filter(m => m[0] > AFTER).map(([d, orig, naver, daum]) => [d, volume({ orig, naver, daum: apart.has(d) ? null : daum, third: third(d) })]), n = l.reduce((o, [, r]) => (o[r.grade || r.state] = (o[r.grade || r.state] || 0) + 1, o), {}); console.log(id, '틀린 거래량', l.length, JSON.stringify(n)); for (const [d, r] of l) if (r.grade !== 'two') console.log('  ', d, JSON.stringify(r));
    for (const [d, x] of Object.entries(Q.lost?.[id] || {})) if (d > AFTER) { const near = Object.entries(x.near).filter(([k]) => !Q.days[id][k]).map(([k, n]) => [k, ['o', 'h', 'l', 'c'].map(c => f[c][at(k)]), n.naver, n.daum]); console.log('   빠진 날', d, '가격', JSON.stringify(price(d, x.naver, x.daum, near)), '거래량', JSON.stringify(volume({ orig: 0, naver: x.naver?.[4], daum: x.daum?.[4], third: third(d) }))); }
  }
}
