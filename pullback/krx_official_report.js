// 거래소 공식 거래량을 받은 뒤 판 6(제안)의 정확도를 나누어 세는 곳. 거래량만 읽는다. 아무 자료도 고치지 않고 판 6 을 적용하지 않는다
// node pullback/krx_official_report.js [공식 값 파일] [--json]     파일을 주지 않으면 data/history/VOL20KRX.json. 없으면 정답을 모르는 것이고 모든 정확도가 「미상」으로 나온다
// node pullback/krx_official_report.js --freeze    공식 값을 받기 전의 자동 결정을 VOL20B-AUTO.json 에 고정한다. 이미 있거나 공식 값이 있으면 쓰지 않는다
// node pullback/krx_official_report.js --freeze-values    그 결정이 고른 거래량까지 VOL20B-VALUES.json 에 고정한다(19차). 앞의 고정본은 고치지 않고 그 해시를 적는다. 거래량이 들어 있어 거래량 자료와 함께 둔다
// 고정한 것과 지금의 규칙, 자료, 결정, 거래량 가운데 하나라도 다르면 정확도를 세지 않고 멈춘다. 공식 값을 본 뒤에 고친 규칙의 성적이 고정한 규칙의 성적처럼 보이지 않게 하기 위해서다
//
// 세는 차례. 1 공식 값을 보지 않고 정한다(auto). 2 그것이 고정해 둔 결정과 한 건도 다르지 않은지 본다. 3 공식 값과 견주어 맞음과 틀림을 센다. 4 공식 값을 넣고 다시 정한 결과는 따로 센다
// 공식 값은 시장과 세는 기준을 확인한 것만 정답으로 쓴다. 2026-09-14 앞과 뒤는 기준이 다르다(krx_rule6.js 의 baseOf)
const fs = require('fs'), path = require('path'), crypto = require('crypto'), H = path.join(__dirname, '..', 'data', 'history'), HOLD = path.join(__dirname, 'VOL20B-AUTO.json'), VALUES = path.join(H, 'VOL20B-VALUES.json');
const R6 = require('./krx_rule6.js'), A = require('./krx_vol20.js'), B = require('./krx_vol20b.js'), sha = x => crypto.createHash('sha256').update(x).digest('hex').slice(0, 16), TWO = ['005930', '000660'], LOOK = ['2025-09-19', '2026-09-15'];
const only = (R, f) => Object.fromEntries(Object.entries(R).map(([c, r]) => [c, { ...r, rows: r.rows.filter(q => f(q, c)) }])), rowsOf = R => Object.entries(R).flatMap(([c, r]) => r.rows.map(q => ({ ...q, code: c, name: r.name }))), med = l => { const s = [...l].sort((a, b) => a - b), n = s.length; return n ? n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2 : null; };
// 고정해 둔 자동 결정. [종목, 날짜, 상태, 등급]
const autoRows = R => rowsOf(R).map(q => [q.code, q.d, q.state, q.grade]), ruleOf = () => sha([R6.auto, R6.volume, R6.unfit, R6.kind, A.core, B.daysOf].map(String).join('\n').replace(/\r\n/g, '\n'));
// 고정한 것과 지금 다시 정한 것이 다른 첫 줄. 같으면 null
const moved = (hold, rows) => !hold || !Array.isArray(hold.rows) ? '고정한 자동 결정(VOL20B-AUTO.json)이 없음' : hold.rows.length !== rows.length ? `고정한 것은 ${hold.rows.length}건, 지금은 ${rows.length}건임` : (i => i < 0 ? null : `고정한 자동 결정과 다름 (${hold.rows[i].join(' ')} → ${rows[i].join(' ')})`)(rows.findIndex((q, i) => q.join() !== hold.rows[i].join()));
// 결정이 고른 거래량까지 넣은 줄. [종목, 날짜, 상태, 등급, 거래량]. 공식 값은 보지 않는다. 정하지 않은 날의 거래량은 null
const valueRows = (V, R) => rowsOf(R).map(q => { const x = V.data[q.code] || {}, r = R6.auto({ d: q.d, orig: 0, naver: x.naver?.[q.d], daum: x.daum?.[q.d], market: A.MARKET, krx: null, third: [{ name: 'stockanalysis', v: x.sa?.[q.d], vs: R[q.code].vs }] }); return [q.code, q.d, r.state, r.grade || null, r.state === 'fix' ? r.use : null]; });
// 지금의 규칙과 자료를 가리키는 해시. file 은 규칙 파일 전체다. ruleOf 는 함수의 글만 보아 숫자 기준(200일, 99%, 30일)이 바뀐 것을 모른다
const nowOf = raw => ({ rule: ruleOf(), file: sha(fs.readFileSync(path.join(__dirname, 'krx_rule6.js'), 'utf8').replace(/\r\n/g, '\n')), data: sha(raw) });
// 정확도를 세어도 되는가. 되면 null, 안 되면 까닭. hold 앞의 고정본, held 그 파일의 해시, vals 거래량까지의 고정본, now 지금의 해시, rows 지금 다시 정한 줄(거래량까지)
function halt({ hold, held, vals, now, rows }) {
  const w = moved(hold, rows.map(q => q.slice(0, 4))); if (w) return w; for (const [k, n] of [['rule', '규칙'], ['data', '자료']]) if (!now || hold[k] !== now[k]) return `${n}의 해시가 고정한 때와 다름`;
  if (!vals || !Array.isArray(vals.rows)) return '결정한 거래량을 고정한 기록(VOL20B-VALUES.json)이 없음'; if (vals.prev !== held) return '거래량을 고정한 기록이 다른 고정본을 가리킴'; for (const [k, n] of [['rule', '규칙'], ['file', '규칙 파일'], ['data', '자료']]) if (vals[k] !== now[k]) return `${n}의 해시가 거래량을 고정한 때와 다름`;
  if (vals.rows.length !== rows.length) return `거래량을 고정한 것은 ${vals.rows.length}건, 지금은 ${rows.length}건임`; const i = rows.findIndex((q, i) => JSON.stringify(q) !== JSON.stringify(vals.rows[i])); return i < 0 ? null : `고정한 거래량과 다름 (${rows[i].slice(0, 2).join(' ')})`;
}
// 세는 범위가 다른 공식 값과의 비교. 정확도의 맞음과 틀림 어디에도 넣지 않는다
function apart(rows) { const l = rows.filter(q => q.apart), r = l.filter(q => !q.apart.same && q.apart.ratio); return { 견줌: l.length, 자동결정한것: l.filter(q => q.state === 'fix').length, 숫자가같음: l.filter(q => q.apart.same).length, 네이버가많음: r.filter(q => q.apart.ratio > 1).length, 네이버가적음: r.filter(q => q.apart.ratio < 1).length, 차이의가운데값: r.length ? +(100 * (med(r.map(q => q.apart.ratio)) - 1)).toFixed(3) + '%' : null, 날짜: [...new Set(l.map(q => q.d))].sort() }; }
const brief = s => ({ 대상: s.대상, 자동결정: s.정함, 자동보류: s.미룸, 자동결정률: s.정한비율, 공식값있음: s.공식값있음, 기준모름: s.기준모름, 잘못된공식값: s.잘못된공식값, 범위가달라뺌: s.범위가다름, 자동결정과견줌: s.공식값있고정함, 맞음: s.맞음, 틀림: s.틀림, 정확도: s.정확도, 오류율: s.오류율, 보류와견줌: s.공식값있고미룸, 보류의불일치: s.미룬것중네이버가다름, 공식값넣은뒤: s.넣은뒤 });
// 종목마다, 날짜마다. bad 는 공식 값과 네이버가 다른 것(자동 결정의 오류와 보류의 불일치를 나누어 센다). 날짜의 「공통」은 견준 종목이 다섯 이상이고 그 절반 이상이 같은 쪽으로 다른 것이다
function by(rows, k) {
  const o = {}; for (const q of rows) { if (!q.known) continue; const x = o[q[k]] ??= { 견줌: 0, 자동결정: 0, 오류: 0, 보류: 0, 보류의불일치: 0, up: 0, down: 0, r: [] }; x.견줌++; if (q.state === 'fix') { x.자동결정++; if (q.truth === false) x.오류++; } else { x.보류++; if (q.off) x.보류의불일치++; } if (q.off && q.ratio) { x[q.ratio > 1 ? 'up' : 'down']++; x.r.push(q.ratio); } }
  return Object.fromEntries(Object.entries(o).sort().map(([n, { up, down, r, ...x }]) => [n, { ...x, 네이버가많음: up, 네이버가적음: down, 차이의가운데값: r.length ? +(100 * (med(r) - 1)).toFixed(3) + '%' : null, 공통: x.견줌 >= 5 && Math.max(up, down) * 2 >= x.견줌 }]));
}
// 삼성전자와 SK하이닉스의 한 날. 원본, 네이버, 다음, 제3출처와 두 결정
function pairDay(x, K) { const krx = A.officialOf(K, x.id)[x.d] ?? null, q = { d: x.d, orig: x.orig, naver: x.naver, daum: x.daum, market: 'KOSPI', third: x.third }, a = R6.auto(q), z = R6.volume({ ...q, krx: krx && A.badKrx(krx.v) ? null : krx }), wrong = krx && A.badKrx(krx.v), known = !!krx && !wrong && !R6.unsureKrx(krx, 'KOSPI', x.d); return { 종목: x.id, 날짜: x.d, 원본: x.orig, 네이버: x.naver, 다음: x.daum, 제3출처: x.third.map(t => t.v), 공식: krx?.v ?? null, 공식값의기준: wrong ? `잘못된 공식 값 (${wrong})` : krx && A.narrow(krx, x.d) ? '애프터마켓을 뺀 값이라 견주지 않음' : krx ? R6.unsureKrx(krx, 'KOSPI', x.d) || '확인함' : '없음', 자동: `${a.state} (${a.why})`, 넣은뒤: `${z.state} (${z.why})`, ...Object.fromEntries([['원본', x.orig], ['네이버', x.naver], ['다음', x.daum], ['제3출처', x.third.find(t => t.v != null)?.v]].map(([n, v]) => [n + '맞음', known && v != null ? R6.kind(v, krx.v) === 'exact' : null])) }; }
// b 새 511건, a 앞의 820건(krx_vol20b, krx_vol20 의 all 이 낸 것), K 공식 값, hold 고정한 자동 결정, two 000660 · 005930 의 날 [{ id, d, orig, naver, daum, third, set 판 5 가 정했는가 }]
// vals, held, now, V 는 halt 와 valueRows 를 본다. 멈출 까닭이 있으면 정확도를 하나도 내지 않는다
function report({ b, a, K, hold, held, vals, now, V, two = [] }) {
  const no = halt({ hold, held, vals, now, rows: valueRows(V, b) }); if (no) return { 고정한자동결정: no, 정확도검증: '중지. 고정한 규칙과 자료로 되돌리거나, 바뀐 규칙은 새 이름으로 다시 고정하고 새 표본으로 검증해야 함' };
  const s = R => brief(A.sum(R)), common = only(b, q => B.COMMON.includes(q.d)), rows = rowsOf(b), pick = l => l.map(x => pairDay(x, K)), v48 = pick(two.filter(x => x.set)).filter(x => x.자동.startsWith('pending'));
  return { 고정한자동결정: `${hold.rows.length}건의 결정과 거래량이 모두 같음`, 신규: { 전체511: s(b), 공통날짜280: s(common), '공통 2026-09-14 앞': s(only(common, q => q.d < R6.AFTER)), '공통 2026-09-14 부터': s(only(common, q => q.d >= R6.AFTER)), 종목마다날짜231: s(only(b, q => !B.COMMON.includes(q.d))) }, '회귀(규칙을 고치는 데 쓴 820건)': a ? s(a) : null, '2026-09-14 부터의 별도 비교(정확도에 넣지 않음)': apart(rows), 잘못된공식값: rows.filter(q => q.bad).map(q => `${q.code} ${q.d} ${q.bad}`), 종목별: by(rows, 'code'), 날짜별: by(rows, 'd'),
    '2026-06-10 삼성전자와 SK하이닉스': pick(two.filter(x => x.d === '2026-06-10')), ...Object.fromEntries(LOOK.map(d => [d, { 신규20종목: s(only(b, q => q.d === d)), 두종목: pick(two.filter(x => x.d === d)) }])), '판 6 이면 보류로 바뀌는 것': { 건수: v48.length, 공식값이있는것: v48.filter(x => x.공식 !== null).length, 네이버가맞음: v48.filter(x => x.네이버맞음 === true).length, 네이버가틀림: v48.filter(x => x.네이버맞음 === false).length, 공식값을넣으면정함: v48.filter(x => x.넣은뒤.startsWith('fix')).length, 날: v48.map(x => `${x.종목} ${x.날짜}`) } };
}
// 저장소의 자료에서 두 종목의 날을 모은다. 판 5 가 두 출처가 같다고 고친 날과, 따로 볼 날
// 그 자료(KRXODD, KRXTHIRD, 두 종목의 시세)에는 2023년 이후의 가격이 있어 거래량만 나누어 준 묶음에는 없다. 없으면 빈 목록이다
function pairs() {
  if (!['KRXODD', 'KRXTHIRD', 'filled/ODD', ...TWO].every(n => fs.existsSync(path.join(H, n + '.json')))) return [];
  const J = n => JSON.parse(fs.readFileSync(path.join(H, n + '.json'), 'utf8')), Q = J('KRXODD'), T = J('KRXTHIRD').tickers, O = JSON.parse(fs.readFileSync(path.join(H, 'filled', 'ODD.json'), 'utf8')), out = [];
  for (const id of TWO) { const f = J(id), mine = new Map(Q.vol[id].mine.map(m => [m[0], m])), set = new Set(O.volFixed[id].map(x => x.d).filter(d => d > '2022-12-31')), at = new Map(f.d.map((d, i) => [d, f.v[i]])); for (const d of [...new Set([...set, '2026-06-10', ...LOOK])].sort()) { const m = mine.get(d), x = Q.days[id][d] || Q.lost?.[id]?.[d] || {}, third = Object.entries(T[id]).flatMap(([day, q]) => Object.entries(q.third).filter(([n, o]) => o.vs && n !== 'yahoo').map(([name, o]) => ({ name, v: d === day ? o.that?.[0] : o.raw?.[d] ?? null, vs: o.vs.naver }))); out.push({ id, d, set: set.has(d), orig: at.get(d) ?? null, naver: m?.[2] ?? x.naver?.[4] ?? null, daum: m?.[3] ?? x.daum?.[4] ?? null, third }); } }
  return out;
}
module.exports = { halt, nowOf, valueRows, apart, VALUES, sha, report, moved, autoRows, by, pairDay, pairs, ruleOf, HOLD };
if (require.main === module) {
  const arg = process.argv.slice(2), file = arg.find(x => !x.startsWith('--')) || path.join(H, 'VOL20KRX.json'), K = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : null, raw = n => fs.readFileSync(path.join(H, n + '.json')), V = JSON.parse(raw('VOL20B')), b = B.all(V, K), now = nowOf(raw('VOL20B')), text = p => fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null, h0 = text(HOLD);
  if (arg.includes('--freeze-values')) { const rows = valueRows(V, b), l = h0 && JSON.parse(h0), w = K ? '공식 값이 이미 있어 고정하지 않음' : fs.existsSync(VALUES) ? '이미 고정한 것이 있어 다시 쓰지 않음' : halt({ hold: l, held: 'x', vals: { rows, ...now, prev: 'x' }, now, rows }); if (w) { console.error(w); process.exit(1); } fs.writeFileSync(VALUES, JSON.stringify({ note: '공식 값을 받기 전에 판 6 제안의 자동 결정이 고른 거래량. [종목, 날짜, 상태, 등급, 거래량]. prev 는 결정만 고정해 둔 VOL20B-AUTO.json 의 해시다', on: new Date().toISOString(), ...now, prev: sha(h0), rows }).replace(/\],\[/g, '],\n[')); console.log('고정함', rows.length, '건'); process.exit(0); }
  if (arg.includes('--freeze')) { if (K || fs.existsSync(HOLD)) { console.error(K ? '공식 값이 이미 있어 고정하지 않음' : '이미 고정한 것이 있어 다시 쓰지 않음'); process.exit(1); } const l = autoRows(b); fs.writeFileSync(HOLD, JSON.stringify({ note: '공식 값을 받기 전에 고정한 판 6 제안의 자동 결정. [종목, 날짜, 상태, 등급]. 거래량은 넣지 않는다', on: new Date().toISOString(), rule: ruleOf(), data: sha(raw('VOL20B')), rows: l }).replace(/\],\[/g, '],\n[')); console.log('고정함', l.length, '건'); process.exit(0); }
  const two = pairs(); if (!two.length) console.error('두 종목의 자료가 없어 2026-06-10 의 두 종목과 48건은 세지 않습니다'); const v0 = text(VALUES), r = report({ b, a: A.all(JSON.parse(raw('VOL20')), K), K, hold: h0 && JSON.parse(h0), held: h0 && sha(h0), vals: v0 && JSON.parse(v0), now, V, two }); if (arg.includes('--json')) process.stdout.write(JSON.stringify(r)); else console.log(K ? '' : '공식 값이 아직 없습니다. 정확도와 오류율은 미상입니다', JSON.stringify(r, null, 1));
}
