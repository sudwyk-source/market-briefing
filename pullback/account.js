// 공통 체결 방식의 계좌 계산. 종가로 판단하고 다음 거래일 시가에 체결한다.
// 원화 계좌 하나를 모든 종목이 나눠 쓴다. 지표와 조건은 engine.js 의 것을 그대로 쓴다.
//
// 하루의 순서: 국내 시가 → 국내 종가 판단 → 미국 시가 → 미국 종가 판단 → 하루 끝 평가.
// 각 시가에서는 배당락 → 지급된 배당 → 매도 → 추가 매수 → 새 매수 순이다. 국내에서 판 돈은 같은 날짜의 미국장에서,
// 미국에서 판 돈은 다음 국내장에서 쓸 수 있다.
// 어느 시점에서든 그때까지 나온 값만 쓴다(account.test.js 가 확인한다).
(function (root) {
  const E = root.Engine;

  const OPTIONS = {
    start: 100,        // 시작 금액. 비율만 보므로 100으로 둔다
    from: null, to: null,
    weight: 10,        // 종목당 계좌의 %
    maxPos: 10,        // 최대 종목 수
    fee: 0.1,          // 매수 · 매도 각각의 비용 %
    dividends: true,   // 배당락일에 미수배당금으로 적고 지급일에 현금으로 받는다(세금 제외)
    fillFx: 'prev',    // 체결 환율. 'prev' 는 전날까지 확정된 값, 'same' 은 그날 값(비교용. 시가 시점에는 아직 모르는 값이다)
    valueFx: 'same',   // 하루 끝 평가의 환율. 'same' 은 그날 끝 값, 'prev' 는 전날까지 확정된 값. 곡선에만 쓰이고 매매에는 영향이 없다
    calendar: null,    // 시장이 열린 날 {KRW:[날짜], USD:[날짜]}. 거래 정지를 셀 때 쓴다. 없으면 목록의 다른 종목이 거래한 날로 본다
    payNow: false,     // 배당을 배당락일에 바로 현금으로 받는 옛 방식(비교용)
    min: E.MIN,        // 최소 매수금액. {type:'pct', value:%} 또는 {type:'krw', value:금액}. 고정금액은 start 와 같은 단위다
    halt: 5,           // 같은 시장이 이만큼 열리는 동안 거래가 없으면 거래 정지로 본다
    marks: [5, 10]     // 계좌 고점 대비 하락 % 표시. 매매에는 영향이 없다
  };

  // data/history 의 종목 파일 → 계산용 종목.
  // 합병 전 스팩 가격(since 이전)과 거래가 없던 날(거래량 0)은 뺀다.
  // days 는 원본 봉이 있는 모든 날(거래량 0 포함)이다. 시장이 열렸고 상장해 있었다는 것을 알 수 있다.
  // miss 는 거래소가 열렸는데 시세 자료가 빠진 날이다. 거래 정지로 세지 않는다.
  // end {d, px} 는 상장폐지 · 현금 합병이 확정된 날과 1주당 받은 금액이다. 휴지가 됐으면 px 를 0으로 둔다.
  function prep(f) {
    const t = { id: f.id, name: f.name, ccy: f.ccy, sector: f.sector, div: f.div || {}, pay: f.pay || {}, end: f.end || null, miss: new Set(f.miss || []), days: f.d.filter(d => d >= (f.since || '')) };
    const keep = f.d.map((d, i) => i).filter(i => f.v[i] > 0 && f.d[i] >= (f.since || ''));
    for (const k of ['d', 'o', 'h', 'l', 'c', 'v']) t[k] = keep.map(i => f[k][i]);
    t.x = E.indicators(t);
    t.at = new Map(t.d.map((d, i) => [d, i]));
    return t;
  }

  // 날짜가 d 이하(strict 면 d 미만)인 마지막 값을 찾는 함수
  function lookup(dates, values) {
    return (d, strict) => {
      let a = 0, b = dates.length;
      while (a < b) { const m = (a + b) >> 1; if (strict ? dates[m] < d : dates[m] <= d) a = m + 1; else b = m; }
      return a ? values[a - 1] : null;
    };
  }

  // 날짜 d 까지의 마지막 봉 번호. 보유 기간은 그 종목이 실제로 거래된 날만 센다. 봉이 없는 날 정리돼도 그 뒤에 남은 시세는 세지 않는다
  const bars = (t, d) => lookup(t.d, t.d.map((x, i) => i))(d) ?? -1;

  // 전략 C (RULES.md). 시장 조건은 판단 시점에 나와 있는 마지막 종가로 본다.
  // 국내 종가 시점에는 같은 날짜의 미국 종가가 아직 없으므로 그 전날 것을 쓴다.
  function strategyC(R, market) {
    const g = lookup(market.d, market.c.map((c, i) => { const m = market.x.m[60][i]; return m != null && c > m; }));
    const C = {
      entry(t, i) {
        if (R.gate && !g(t.d[i], t.ccy === 'KRW')) return null;
        if (!E.entryOk(E.checks(t, t.x, i, R), R)) return null;
        const b = E.bands(t.x, i, R);
        return { score: t.c[i] / t.x.m[5][i] - 1, stop: b.stop, step: b.step, split: R.split };
      },
      manage(p, t, i) {
        const c = t.c[i];
        if (c <= p.avg * (1 - p.stop / 100)) return { sell: 1, why: '손절' };
        if (p.took === 0) {
          let n = 0;
          while (p.fills + n < p.split && c <= p.first * (1 - p.step * (p.fills + n) / 100)) n++;
          if (n) return { buy: n };
        }
        let took = p.took;
        if (took === 0 && c >= p.avg * (1 + R.t1 / 100)) took = 1;
        if (took === 1 && c >= p.avg * (1 + R.t2 / 100)) took = 2;
        if (took > 0 && c < t.x.m[20][i]) return { sell: 1, why: '20일선 이탈' };
        return took > p.took ? { sell: (took - p.took) / (3 - p.took), took, why: '익절' } : null;   // 처음 수량의 1/3씩
      },
      still: (p, t, i, k) => k ? t.c[i] <= p.first * (1 - p.step * k / 100) : !!C.entry(t, i)
    };
    return C;
  }

  // 야후 원/달러 봉(날짜, 종가 칸) → 날짜별 하루 끝 환율. 봉의 종가 칸에는 봉이 시작할 때의 값이 들어 있으므로
  // 봉 날짜의 바로 앞 평일이 끝날 때의 값으로 적는다. 봉이 빠진 날의 앞 평일은 값이 없는 채로 둔다.
  // 다음에 있는 봉으로 채우면 하루 이상 뒤의 환율을 미리 쓰게 된다.
  // d 의 값은 다음 평일 봉이 시작할 때(런던 0시) 확정된다. 금요일 값은 월요일 런던 0시이고, 월요일 국내 종가 판단과 미국 시가보다 앞선다.
  // 0 이하이거나 유한한 수가 아닌 값은 봉이 없는 것으로 본다.
  const okRate = v => Number.isFinite(v) && v > 0;
  function fxDaily(bars) {
    const d = [], c = [];
    bars.d.forEach((x, i) => {
      const t = Date.parse(x), w = new Date(t).getUTCDay(); if (!okRate(bars.c[i]) || w === 0 || w === 6) return;
      d.push(new Date(t - (w === 1 ? 3 : 1) * 864e5).toISOString().slice(0, 10)); c.push(bars.c[i]);
    });
    return { d, c };
  }

  // 날짜 d 에 쓸 원/달러. strict 면 d 전날까지 확정된 값, 아니면 d 의 값까지 쓴다.
  // 그때까지 확정된 환율이 없으면 뒤의 값을 끌어오지 않고 멈춘다.
  function fxTable(raw) {
    const keep = raw.d.map((d, i) => i).filter(i => okRate(raw.c[i])), fx = { d: keep.map(i => raw.d[i]), c: keep.map(i => raw.c[i]) };
    const at = lookup(fx.d, fx.d.map((d, i) => i));
    return (d, strict) => {
      const i = at(d, strict);
      if (i == null) throw new Error(`${d} ${strict ? '전에' : '까지'} 확정된 환율이 없습니다`);
      if (Date.parse(d) - Date.parse(fx.d[i]) > 10 * 864e5) throw new Error(`${d} 에 쓸 환율이 ${fx.d[i]} 것뿐입니다`);
      return fx.c[i];
    };
  }

  // 배당 지급일. 자료에 없거나 배당락일보다 이르면(잘못된 자료) 배당락일에서 늦은 쪽으로 어림한 날을 쓰고 est 로 표시한다.
  // 국내 결산 배당(12월 배당락)은 주주총회 뒤 4월에, 나머지는 한 달 반쯤 뒤에 나온다.
  function payDay(t, ex) {
    if (t.pay[ex] >= ex) return { pay: t.pay[ex], est: false };
    const lag = t.ccy !== 'KRW' ? 45 : ex.slice(5, 7) === '12' ? 120 : 55;
    return { pay: new Date(Date.parse(ex) + lag * 864e5).toISOString().slice(0, 10), est: true };
  }

  // 계좌를 날짜순으로 돌린다.
  // strat.entry(t,i)     → null 또는 {score, split, ...}. score 가 작은 순서로 산다
  // strat.manage(p,t,i)  → null, {buy: 새로 살 회수}, {sell: 남은 수량 중 팔 비율, 1이면 전부, why, took?}
  // strat.still(p,t,i,k) → k번째(0부터) 회차의 매수 조건이 아직 유지되는가. 현금이 모자라 덜 산 금액을 마저 살 때 묻는다
  // p 에는 평단 avg, 첫 매수가 first, 직전 매수가 lastPx, 회차별 첫 체결가 px[], 시작한 회차 fills, 산 회차 units(부분 체결은 소수),
  // 덜 산 금액 rest[{k,amt,why}], 회당 예산 unit(비용 포함), 익절 단계 took 이 있다
  function simulate(list, fx, strat, options) {
    const O = { ...OPTIONS, ...options }, fee = O.fee / 100, rate = fxTable(fx), min = E.checkMin(O.min), EPS = 1e-9;
    // 달력은 원본 봉(거래량 0 포함)이 시작한 날부터 쓴다. 첫 정상 거래일부터 쓰면 처음부터 멈춰 있던 종목의 정지 일수가 빠진다
    const cal = {}, first = list.map(t => t.days[0]).filter(Boolean).sort()[0]; for (const t of list) if (O.calendar?.[t.ccy]) cal[t.ccy] ??= new Set(O.calendar[t.ccy].filter(d => d >= first));
    const days = [...new Set([...list.flatMap(t => t.end ? [...t.d, t.end.d] : t.d), ...Object.values(cal).flatMap(s => [...s])])].sort().filter(d => (!O.from || d >= O.from) && (!O.to || d <= O.to));
    const pos = new Map(), orders = new Map(), last = new Map(), trades = [], fills = [], curve = [], marks = [], due = [], missed = [], idle = new Map(), halts = [];
    let cash = O.start, peak = O.start, hit = 0, fees = 0, divs = 0, divFx = 0, divEst = 0, divN = 0, divEstN = 0, short = 0, full = 0, used = 0;

    // 원화 종목은 환율을 찾지 않는다. 체결과 판단은 전날까지 확정된 환율, 하루 끝의 평가는 그날 환율이다
    const krw = (ccy, d, strict) => ccy === 'KRW' ? 1 : rate(d, strict);
    const value = (d, strict) => { let s = 0; for (const p of pos.values()) s += p.qty * last.get(p.t) * krw(p.t.ccy, d, strict); return s; };
    const owed = (d, strict) => due.reduce((s, q) => s + q.amt * krw(q.ccy, d, strict), 0);     // 미수배당금

    const late = O.valueFx === 'prev', id = (a, b) => a < b ? -1 : a > b ? 1 : 0;

    // list: [{k: 회차, amt: 비용까지 포함한 예산}]. 현금이 모자라면 앞 회차부터 되는 만큼 산다
    function buy(t, o, d, px, r) {
      let p = pos.get(t), left = Math.max(0, cash); const want = o.list.reduce((s, q) => s + q.amt, 0), pay = Math.min(want, left);
      const lack = pay < want * (1 - EPS), why = pay > want * EPS && pay < E.minBuy(min, want) * (1 - EPS) ? '최소 매수금액 미만' : lack ? '현금 부족' : null, none = why === '최소 매수금액 미만' || pay <= want * EPS;
      if (lack) short++;
      if (why) missed.push({ d, id: t.id, why, want, got: none ? 0 : pay, rest: none ? want : want - pay });
      if (none) { for (const q of p?.rest || []) if (o.list.some(x => x.k === q.k)) q.why = why; return; }
      if (!p) pos.set(t, p = { t, in: d, seen: d, i: t.at.get(d), qty: 0, avg: 0, basis: 0, cost: 0, spent: 0, real: 0, div: 0, fills: 0, units: 0, rest: [], px: [], took: 0, first: px, unit: o.unit, ...o.sig });
      left = pay;
      for (const { k, amt } of o.list) {
        const got = Math.min(amt, left); left -= got; p.rest = p.rest.filter(q => q.k !== k);
        if (k >= p.fills) { if (got <= amt * EPS) continue; p.fills = k + 1; p.px[k] = px; }        // 한 푼도 못 산 새 회차는 시작하지 않은 것으로 둔다
        if (amt - got > amt * EPS) p.rest.push({ k, amt: amt - got, why });
      }
      const amt = pay / (1 + fee), q = amt / (px * r);
      p.basis += q * px; p.qty += q; p.avg = p.basis / p.qty; p.units += pay / p.unit; p.lastPx = px;
      p.cost += pay; p.spent += pay; cash -= pay; fees += amt * fee;
      fills.push({ d, id: t.id, side: 'buy', px, amt });
    }
    function sell(t, o, d, px, r, fee = O.fee / 100) {
      const p = pos.get(t), all = o.sell >= 1 - EPS, part = all ? 1 : o.sell, q = p.qty * part, amt = q * px * r, gone = p.cost * part;
      p.qty -= q; p.basis = p.qty * p.avg; p.cost -= gone; p.real += amt * (1 - fee) - gone;     // 판 만큼의 원가를 덜어 낸다
      cash += amt * (1 - fee); fees += amt * fee; p.units *= 1 - part; p.took = o.took ?? p.took; p.rest = [];
      fills.push({ d, id: t.id, side: 'sell', px, amt, pnl: amt * (1 - fee) - gone, why: o.why });
      if (all) {
        const pnl = p.real + p.div;
        trades.push({ id: t.id, in: p.in, out: d, fills: p.fills, cost: p.spent, real: p.real, div: p.div, pnl, ret: pnl / p.spent * 100, why: o.why, hold: bars(t, d) - p.i });
        pos.delete(t);
      }
    }

    for (const { t, sig, weight } of O.initial || []) { const unit = O.start * weight / 100; orders.set(t, { list: [{ k: 0, amt: unit }], unit, sig }); }
    for (const d of days) {
      for (const ccy of ['KRW', 'USD']) {
        // 상장폐지가 확정된 날부터는 시세가 남아 있어도 거래하지 않는다
        const open = list.filter(t => t.ccy === ccy && t.at.has(d) && !(t.end && t.end.d <= d)), r = () => krw(ccy, d, O.fillFx !== 'same');
        // 배당락일 시가 전에 들고 있던 수량만큼 미수배당금으로 적는다. 그날 팔아도 받는다.
        // 거래가 멈춘 종목도 권리는 그대로라 배당락일에 적는다. p.seen 은 배당을 확인한 마지막 날이다(산 날의 배당은 받지 못한다)
        if (O.dividends) for (const p of pos.values()) {
          const t = p.t; if (t.ccy !== ccy) continue;
          for (const ex in t.div) if (ex > p.seen && ex <= d) {
            const amt = p.qty * t.div[ex], a = amt * r(), when = O.payNow ? { pay: ex, est: false } : payDay(t, ex);
            p.div += a; divs += a; divN++; if (when.est) { divEst += a; divEstN++; } due.push({ id: t.id, ccy, amt, krw: a, ex, ...when });
          }
          p.seen = d;
        }
        // 상장폐지 · 현금 합병이 확정된 종목은 그날 받은 금액으로 정리한다. 비용은 없다
        for (const t of list) if (t.ccy === ccy && t.end && t.end.d <= d && (pos.has(t) || orders.has(t))) {
          const o = orders.get(t); orders.delete(t);
          if (o?.list) { const want = o.list.reduce((s, q) => s + q.amt, 0); missed.push({ d, id: t.id, why: '상장폐지', want, got: 0, rest: want }); }
          if (pos.has(t)) { last.set(t, t.end.px); sell(t, { sell: 1, why: '상장폐지' }, d, t.end.px, r(), 0); }
        }
        if (!open.length && !cal[ccy]?.has(d)) continue;
        // 거래 정지: 시장이 열렸는데 거래가 없는 날을 센다. 길어지면 기다리던 매수는 취소하고, 매도는 거래가 재개될 때까지 남긴다.
        // 들고 있던 종목은 마지막 종가로 평가하고 자리도 그대로 차지한다. 그 시점에는 상장폐지될지 알 수 없기 때문이다
        for (const t of open) idle.set(t, 0);
        for (const t of list) if (t.ccy === ccy && !t.at.has(d) && !t.miss.has(d) && (pos.has(t) || orders.has(t))) {
          const n = (idle.get(t) || 0) + 1, o = orders.get(t); idle.set(t, n);
          if (n === O.halt && pos.has(t)) halts.push({ id: t.id, d });
          if (n >= O.halt && o?.list) { const want = o.list.reduce((s, q) => s + q.amt, 0); orders.delete(t); missed.push({ d, id: t.id, why: '거래 정지', want, got: 0, rest: want }); }
        }
        // 지급일이 된 배당금을 현금으로 바꾼다. 달러 배당은 같은 날짜의 국내장에서는 아직 받지 못했다.
        // 배당락일과 지급일이 같으면 위에서 적은 배당금이 여기서 바로 현금이 된다
        for (let i = due.length - 1; i >= 0; i--) {
          const q = due[i]; if (!(q.pay < d || (q.pay === d && (q.ccy === 'KRW' || ccy === 'USD')))) continue;
          const a = q.amt * krw(q.ccy, d, true); cash += a; divFx += a - q.krw; due.splice(i, 1);
        }
        // 매도를 먼저 체결하고, 그 현금과 빈자리로 같은 시장의 매수를 처리한다.
        // 추가 매수와 덜 산 금액이 새 매수보다 먼저이고, 새 매수는 score 가 작은 순이다.
        // score 가 같으면 종목 코드 순이다. 목록에 넣은 순서가 결과를 바꾸지 않게 하기 위해서다
        const ready = open.filter(t => orders.has(t)).map(t => [t, orders.get(t)]), px = t => t.o[t.at.get(d)];
        for (const [t, o] of ready) if (o.sell) { orders.delete(t); sell(t, o, d, px(t), r()); }
        for (const [t, o] of ready.filter(q => q[1].list).sort((a, b) => !!a[1].sig - !!b[1].sig || (a[1].sig ? a[1].sig.score - b[1].sig.score : 0) || id(a[0].id, b[0].id))) {
          orders.delete(t);
          if (o.sig && pos.size >= O.maxPos) { full++; missed.push({ d, id: t.id, why: '종목 한도', want: o.unit, got: 0, rest: o.unit }); continue; }
          buy(t, o, d, px(t), r());
        }
        for (const t of open) last.set(t, t.c[t.at.get(d)]);

        const equity = cash + value(d, true) + owed(d, true);
        for (const t of open) {
          const i = t.at.get(d), p = pos.get(t);
          if (!p) { const sig = strat.entry(t, i); if (sig) { const unit = equity * O.weight / 100 / sig.split; orders.set(t, { list: [{ k: 0, amt: unit }], unit, sig }); } continue; }
          const a = strat.manage(p, t, i);
          if (a?.sell) { orders.set(t, a); continue; }
          const more = p.rest.filter(q => { const ok = !!(strat.still ? strat.still(p, t, i, q.k) : q.k ? a?.buy : strat.entry(t, i)); q.wait = !ok; return ok; });
          for (let n = 0; n < (a?.buy || 0); n++) more.push({ k: p.fills + n, amt: p.unit });
          if (more.length) orders.set(t, { list: more, unit: p.unit });
        }
      }
      const held = value(d, late), eq = cash + held + owed(d, late);
      curve.push([d, eq]); used += eq > 0 ? held / eq : 0;
      if (eq >= peak) { peak = eq; hit = 0; }
      while (hit < O.marks.length && eq <= peak * (1 - O.marks[hit] / 100)) marks.push([d, -O.marks[hit++]]);
    }
    const end = curve.length ? curve.at(-1)[0] : null, pct = v => v / O.start * 100;
    const open = [...pos.values()].map(p => { const unreal = p.qty * last.get(p.t) * krw(p.t.ccy, end, late) - p.cost; return { id: p.t.id, in: p.in, fills: p.fills, cost: p.cost, rest: p.rest.reduce((s, q) => s + q.amt, 0), restWhy: [...new Set(p.rest.map(q => q.wait ? '매수 조건 대기' : q.why))].join(', ') || null, halted: (idle.get(p.t) || 0) >= O.halt, value: p.qty * last.get(p.t) * krw(p.t.ccy, end, late), real: p.real, div: p.div, unreal, pnl: p.real + p.div + unreal }; });
    if (due.length) divFx += due.reduce((s, q) => s + q.amt * krw(q.ccy, end, late) - q.krw, 0);
    // start + 모든 매매와 보유 종목의 pnl + divFx = 마지막 계좌 금액
    return { start: O.start, ...score(curve, O.start), trades, fills, open, curve, marks, cash, due, fees: pct(fees), divs: pct(divs), divFx, divEst: divs ? divEst / divs * 100 : 0, divN, divEstN,
      // missed 못 샀거나 덜 산 주문 {d, id, why, want 예정금액, got 산 금액, rest 잔여}. halts 보유 중 거래가 멈춘 기록
      // stuck 끝까지 거래가 멈춘 보유분의 비중 %. 이 돈을 모두 잃는다고 보면 마지막 계좌 금액이 이만큼 줄어든다
      missed, halts, stuck: curve.length && curve.at(-1)[1] > 0 ? open.filter(q => q.halted).reduce((s, q) => s + q.value, 0) / curve.at(-1)[1] * 100 : 0,
      short, full, used: curve.length ? used / curve.length * 100 : null,
      n: trades.length, win: trades.length ? trades.filter(q => q.pnl > flat(q)).length / trades.length * 100 : 0, avgRet: trades.length ? trades.reduce((s, q) => s + q.ret, 0) / trades.length : 0 };
  }
  const flat = q => 1e-9 * (q.cost || 1);          // 손익이 이보다 작으면 본전

  // 같은 금액씩 기간의 첫 거래일 시가에 사서 계속 보유. 그날 이미 상장해 있던 종목만 사고, 나머지는 skipped 에 적는다.
  // 대상은 첫 거래일까지 알 수 있는 것(상장일, 그 전의 상장폐지)으로만 고른다. 그 뒤에 거래가 있었는지는 보지 않는다.
  // 첫날 이미 멈춰 있던 종목도 몫을 받고, 5거래일 안에 재개되지 않으면 그 몫은 현금으로 남는다.
  // 산 뒤에 거래가 멈춘 종목은 simulate 의 거래 정지 · 상장폐지 처리를 따른다.
  // 첫 거래일은 시장이 열린 첫날이다. 그날 기존 종목이 모두 멈춰 있었어도 며칠 뒤 상장한 종목을 넣지 않는다.
  // 시작일이 없으면 목록에서 가장 이른 거래일부터 본다. 받은 배당금은 다시 투자하지 않는다.
  function hold(list, fx, options) {
    const O = { ...OPTIONS, ...options }, born = list.map(t => t.days[0]).filter(Boolean).sort()[0], a = [O.from || '', born || ''].sort()[1];
    const day = [...list.map(t => t.days), ...new Set(list.map(t => O.calendar?.[t.ccy] || []))].map(q => q.find(d => d >= a && (!O.to || d <= O.to))).filter(Boolean).sort()[0];
    const L = list.filter(t => t.days[0] <= day && !(t.end && t.end.d <= day)), idle = { entry: () => null, manage: () => null, still: () => false };
    const r = simulate(L, fx, idle, { ...O, maxPos: L.length, initial: L.map(t => ({ t, weight: 100 / L.length, sig: { score: 0, split: 1 } })) });
    return { ...r, skipped: list.filter(t => !r.fills.some(q => q.id === t.id)).map(t => t.id) };
  }

  // 장세: SPY 가 200일선 위이고 200일선이 오르면 상승, 아래이고 내리면 하락, 나머지는 횡보
  function regimes(spy) {
    const m = spy.x.m[200];
    return lookup(spy.d, spy.c.map((c, i) => !i || m[i - 1] == null ? null : c > m[i] && m[i] > m[i - 1] ? '상승' : c < m[i] && m[i] < m[i - 1] ? '하락' : '횡보'));
  }

  // 평가 항목. 금액은 모두 시작 금액 대비 %다.
  // 장세별 수익은 전날까지의 장세로 그날 수익을 나눠 곱한 값이다.
  // payoff 손익비 = 이긴 매매의 평균 수익률 ÷ 진 매매의 평균 손실률, pf(Profit Factor) = 이긴 금액 합 ÷ 진 금액 합.
  // 둘 다 끝난 매매만 센다. 본전 매매는 이긴 쪽에도 진 쪽에도 넣지 않고, 진 매매가 없으면 null 이다.
  function report(r, regime) {
    if (!(r.start > 0)) throw new Error('시작 금액(start)이 없습니다');
    const year = {}, state = {}, pnl = {}, pct = v => v / r.start * 100, sum = (a, k) => a.reduce((s, q) => s + q[k], 0);
    const W = r.trades.filter(q => q.pnl > flat(q)), L = r.trades.filter(q => q.pnl < -flat(q)), avg = a => sum(a, 'ret') / a.length;
    // 고점을 만든 날부터 그 고점을 다시 넘은 날까지. 넘지 못했으면 마지막 날까지이고 ended 가 false 다
    let prev = r.start, pk = r.start, since = r.curve[0]?.[0], low = false, under = { days: 0, from: null, to: null, ended: true }, now = null;
    const span = (to, ended) => { const days = Math.round((Date.parse(to) - Date.parse(since)) / 864e5), q = { days, from: since, to, ended }; if (days > under.days) under = q; return q; };
    for (const [d, v] of r.curve) {
      const g = prev > 0 ? v / prev : 1, y = d.slice(0, 4), s = regime(d, true);      // 전액을 잃은 뒤에는 수익률을 잴 수 없어 변화 없음으로 둔다
      year[y] = (year[y] ?? 1) * g; if (s) { state[s] ??= { days: 0, g: 1 }; state[s].days++; state[s].g *= g; }
      if (v >= pk * (1 - 1e-12)) { if (low) span(d, true); pk = Math.max(pk, v); since = d; low = false; } else low = true;
      prev = v;
    }
    if (low) now = span(r.curve.at(-1)[0], false);
    for (const q of [...r.trades, ...r.open]) pnl[q.id] = (pnl[q.id] || 0) + pct(q.pnl);
    const up = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (v - 1) * 100])), both = [...r.trades, ...r.open], part = f => r.mixed ? null : pct(f());
    return { year: up(year), state: Object.fromEntries(Object.entries(state).map(([k, v]) => [k, { days: v.days, ret: (v.g - 1) * 100 }])),
      wins: W.length, losses: L.length, even: r.trades.length - W.length - L.length,
      payoff: W.length && L.length ? avg(W) / -avg(L) : null, pf: L.length ? sum(W, 'pnl') / -sum(L, 'pnl') : null, worst: r.trades.length ? Math.min(...r.trades.map(q => q.ret)) : null,
      // real 실현손익(매도 체결분), div 배당, unreal 남은 보유분의 평가손익, divFx 배당락일과 지급일 사이의 환율 차이. 넷을 더하면 누적 수익이다
      // 여러 계좌를 섞은 결과(mixed)는 이렇게 나눌 수 없어 null 이다
      real: part(() => sum(both, 'real')), div: part(() => sum(both, 'div')), unreal: part(() => sum(r.open, 'unreal')), divFx: part(() => r.divFx),
      under, now, pnl: Object.entries(pnl).sort((a, b) => b[1] - a[1]) };
  }

  // 누적 수익률, 연평균 수익률, 최대 낙폭 (모두 %). 자료가 없으면 null
  function score(curve, start) {
    if (!curve.length) return { total: null, cagr: null, mdd: null };
    let pk = start, dd = 0; for (const [, v] of curve) { pk = Math.max(pk, v); dd = Math.min(dd, v / pk - 1); }
    const end = curve.at(-1)[1], years = (Date.parse(curve.at(-1)[0]) - Date.parse(curve[0][0])) / 864e5 / 365.25;
    return { total: (end / start - 1) * 100, cagr: years ? ((end / start) ** (1 / years) - 1) * 100 : 0, mdd: dd * 100 };
  }

  root.Account = { OPTIONS, prep, lookup, fxDaily, fxTable, payDay, strategyC, simulate, hold, score, regimes, report };
})(typeof window !== 'undefined' ? window : globalThis);
