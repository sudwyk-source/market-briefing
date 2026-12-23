// Node 에서 data/history 를 읽는다. 실행(run.js)과 시험(account.test.js)이 함께 쓴다.
const fs = require('fs'), path = require('path');
require('./engine.js'); require('./account.js');
const A = globalThis.Account, dir = path.join(__dirname, '..', 'data', 'history'), json = id => JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8'));
// 실제 배당 지급일 {종목: {배당락일: 지급일}}. 수집(history.py)이 덮어쓰지 않도록 따로 둔 파일이다
const PAY = fs.existsSync(path.join(dir, 'PAYDATES.json')) ? json('PAYDATES').pay : {};
// 상장폐지 · 현금 합병 {종목: {d: 확정일, px: 1주당 받은 금액}}. 같은 이유로 따로 둔다
const END = fs.existsSync(path.join(dir, 'ENDS.json')) ? json('ENDS').end : {};
const merge = (f, pay, end) => ({ ...f, ...(pay && { pay: { ...f.pay, ...pay } }), ...(end && { end }) }), read = id => merge(json(id), PAY[id], END[id]);
// 시장이 열린 날. 거래량이 0인 봉(거래 정지나 자료 누락)도 시장은 열린 날이므로 센다
const ids = Object.keys(json('index').tickers), calendar = files => { const c = {}; for (const f of files) (c[f.ccy] ??= new Set(), f.d.forEach(d => c[f.ccy].add(d))); return Object.fromEntries(Object.entries(c).map(([k, s]) => [k, [...s].sort()])); };
// 환율은 원본 봉에서 만든다. 원본을 자른 시험과 실제 계산이 같은 길을 지나게 하기 위해서다
const bars = () => json('USDKRW').bars;
module.exports = { read, merge, bars, fx: b => A.fxDaily(b || bars()), ids, calendar, Engine: globalThis.Engine, Account: A };
