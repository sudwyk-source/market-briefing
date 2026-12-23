// Node 에서 data/history 를 읽는다. 실행(run.js)과 시험(account.test.js)이 함께 쓴다.
const fs = require('fs'), path = require('path');
require('./engine.js'); require('./account.js');
const A = globalThis.Account, dir = path.join(__dirname, '..', 'data', 'history'), json = id => JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8'));
// 실제 배당 지급일 {종목: {배당락일: 지급일}}. 수집(history.py)이 덮어쓰지 않도록 따로 둔 파일이다
const PAY = fs.existsSync(path.join(dir, 'PAYDATES.json')) ? json('PAYDATES').pay : {};
const read = id => { const f = json(id); return PAY[id] ? { ...f, pay: { ...f.pay, ...PAY[id] } } : f; };
// 환율은 원본 봉에서 만든다. 원본을 자른 시험과 실제 계산이 같은 길을 지나게 하기 위해서다
const bars = () => json('USDKRW').bars;
module.exports = { read, bars, fx: b => A.fxDaily(b || bars()), ids: Object.keys(json('index').tickers), Engine: globalThis.Engine, Account: A };
