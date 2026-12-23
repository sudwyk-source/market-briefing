// Node 에서 data/history 를 읽는다. 실행(run.js)과 시험(account.test.js)이 함께 쓴다.
const fs = require('fs'), path = require('path');
require('./engine.js'); require('./account.js');
const A = globalThis.Account, dir = path.join(__dirname, '..', 'data', 'history'), json = id => JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8'));
// 실제 배당 지급일 {종목: {배당락일: 지급일}}. 수집(history.py)이 덮어쓰지 않도록 따로 둔 파일이다
const PAY = fs.existsSync(path.join(dir, 'PAYDATES.json')) ? json('PAYDATES').pay : {};
// 상장폐지 · 현금 합병 {종목: {d: 확정일, px: 1주당 받은 금액}}. 같은 이유로 따로 둔다
const END = fs.existsSync(path.join(dir, 'ENDS.json')) ? json('ENDS').end : {};
// 거래량이 0이거나 빠진 날을 가른 표 {closed 휴장, halt 거래 정지, missing 자료 누락}. 사람이 확인해 적은 파일이라 수집이 덮어쓰지 않는다
const GAP = fs.existsSync(path.join(dir, 'GAPS.json')) ? json('GAPS') : {};
const merge = (f, pay, end, miss) => ({ ...f, ...(miss && { miss }), ...(pay && { pay: { ...f.pay, ...pay } }), ...(end && { end }) }), read = id => merge(json(id), PAY[id], END[id], GAP.missing?.[id]);
// 시장이 열린 날. 거래량이 0인 봉도 거래 정지나 자료 누락이면 시장은 열린 날이므로 센다. 거래소가 쉰 날에 들어온 봉은 뺀다
const ids = Object.keys(json('index').tickers), calendar = files => { const c = {}; for (const f of files) (c[f.ccy] ??= new Set(), f.d.forEach(d => GAP.closed?.[f.ccy]?.includes(d) || c[f.ccy].add(d))); return Object.fromEntries(Object.entries(c).map(([k, s]) => [k, [...s].sort()])); };
// 국내 누락일 보완본이 있으면 그것을, 없으면 원본을 준다. 보완본은 2022-12-31 까지만 있으므로 그 뒤를 보는 계산에는 쓸 수 없다
const filled = id => fs.existsSync(path.join(dir, 'filled', id + '.json')) ? merge(json('filled/' + id), PAY[id], END[id], []) : read(id);
// 확인 기간(2023-2026)을 돌리기 전에 갖춰야 하는 것. 전체 기간을 같은 규칙으로 보완한 자료의 기록(filled/FULL.json)이 없으면 그 까닭을 돌려준다
// 거래량이 불확실한 봉이 남아 있으면 그 자료를 써도 되는지 사용자가 검토한 기록(FULL.json 의 volumeReview)도 있어야 한다
const confirmGap = (at = path.join(dir, 'filled', 'FULL.json'), odd = path.join(dir, 'filled', 'ODD.json')) => { if (!fs.existsSync(at)) return '확인 기간까지 보완한 자료가 없습니다. 규칙은 pullback/FILL.md 에 있습니다. 실행하지 않았습니다'; const f = JSON.parse(fs.readFileSync(at, 'utf8')), l = json('filled/LEDGER'); const q = fs.existsSync(odd) ? JSON.parse(fs.readFileSync(odd, 'utf8')) : { unsure: [], volBad: {} }; if ((q.unsure.length || Object.values(q.volBad).flat().length) && f.volumeReview !== true) return '거래량이 불확실한 봉이 있고 그 자료를 쓸지 검토한 기록이 없습니다. 실행하지 않았습니다'; return f.rule === l.rule.hash && f.approved === true ? null : '보완 규칙이 고정한 판과 다르거나 사용자의 실행 승인이 적혀 있지 않습니다. 실행하지 않았습니다'; };
// 환율은 원본 봉에서 만든다. 원본을 자른 시험과 실제 계산이 같은 길을 지나게 하기 위해서다
const bars = () => json('USDKRW').bars;
module.exports = { read, filled, confirmGap, merge, bars, fx: b => A.fxDaily(b || bars()), ids, calendar, GAP, Engine: globalThis.Engine, Account: A };
