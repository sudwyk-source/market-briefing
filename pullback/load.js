// Node 에서 data/history 를 읽는다. 실행(run.js)과 시험(account.test.js)이 함께 쓴다.
const fs = require('fs'), path = require('path');
require('./engine.js'); require('./account.js');
const dir = path.join(__dirname, '..', 'data', 'history'), read = id => JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8'));
module.exports = { read, ids: Object.keys(read('index').tickers), Engine: globalThis.Engine, Account: globalThis.Account };
