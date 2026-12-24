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
// 국내 누락일 보완본. 국내 종목인데 보완본이 없으면 원본으로 돌아가지 않고 멈춘다. 2022-12-31 까지만 있으므로 그 뒤를 보는 계산에는 쓸 수 없다. 채우지 못한 날(miss)은 파일에 적힌 것을 그대로 쓴다
const filled = id => { const r = json(id); if (r.ccy !== 'KRW') return read(id); if (!fs.existsSync(path.join(dir, 'filled', id + '.json'))) throw new Error(`국내 보완본이 없습니다 (${id})`); const f = json('filled/' + id); if (!Array.isArray(f.miss)) throw new Error(`국내 보완본에 빠진 날의 기록이 없습니다 (${id})`); return merge(f, PAY[id], END[id], f.miss); };
// 확인 기간(2023-2026)의 자료와 시작 조건은 gate.js 에 있다. confirmed 는 전체 기간 보완본만 주고 없으면 멈춘다
const gate = require('./gate.js'), confirmed = id => { const f = gate.full(id); return merge(f, PAY[id], END[id], f.ccy === 'KRW' ? f.miss : GAP.missing?.[id]); };
// 환율은 원본 봉에서 만든다. 원본을 자른 시험과 실제 계산이 같은 길을 지나게 하기 위해서다
const bars = () => json('USDKRW').bars;
module.exports = { read, filled, confirmed, gate, merge, bars, fx: b => A.fxDaily(b || bars()), ids, calendar, GAP, Engine: globalThis.Engine, Account: A };
