// 공통 체결 방식의 계좌 계산. 종가로 판단하고 다음 거래일 시가에 체결한다.
// 원화 계좌 하나를 모든 종목이 나눠 쓴다. 지표와 조건은 engine.js 의 것을 그대로 쓴다.
//
// 하루의 순서: 국내 시가 → 국내 종가 판단 → 미국 시가 → 미국 종가 판단 → 하루 끝 평가.
// 각 시가에서는 지급된 배당 → 배당락 → 매도 → 추가 매수 → 새 매수 순이다. 국내에서 판 돈은 같은 날짜의 미국장에서,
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
    payNow: false,     // 배당을 배당락일에 바로 현금으로 받는 옛 방식(비교용)
    marks: [5, 10]     // 계좌 고점 대비 하락 % 표시. 매매에는 영향이 없다
  };

  // data/history 의 종목 파일 → 계산용 종목.
  // 합병 전 스팩 가격(since 이전)과 거래가 없던 날(거래량 0)은 뺀다.
  function prep(f) {
    const t = { id: f.id, name: f.name, ccy: f.ccy, sector: f.sector, div: f.div || {}, pay: f.pay || {} };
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

  // 날짜 d 에 쓸 원/달러. strict 면 d 전날까지 확정된 값, 아니면 d 의 값까지 쓴다.
  // 그때까지 확정된 환율이 없으면 뒤의 값을 끌어오지 않고 멈춘다.
  function fxTable(fx) {
    const at = lookup(fx.d, fx.d.map((d, i) => i));
    return (d, strict) => {
      const i = at(d, strict);
      if (i == null) throw new Error(`${d} ${strict ? '전에' : '까지'} 확정된 환율이 없습니다`);
      if (Date.parse(d) - Date.parse(fx.d[i]) > 10 * 864e5) throw new Error(`${d} 에 쓸 환율이 ${fx.d[i]} 것뿐입니다`);
      return fx.c[i];
    };
  }

  // 배당 지급일. 자료에 없으면 배당락일에서 늦은 쪽으로 어림한 날을 쓰고 est 로 표시한다.
  // 국내 결산 배당(12월 배당락)은 주주총회 뒤 4월에, 나머지는 한 달 반쯤 뒤에 나온다.
  function payDay(t, ex) {
    if (t.pay[ex]) return { pay: t.pay[ex], est: false };
    const lag = t.ccy !== 'KRW' ? 45 : ex.slice(5, 7) === '12' ? 120 : 55;
    return { pay: new Date(Date.parse(ex) + lag * 864e5).toISOString().slice(0, 10), est: true };
  }

  // 계좌를 날짜순으로 돌린다.
  // strat.entry(t,i)     → null 또는 {score, split, ...}. score 가 작은 순서로 산다
  // strat.manage(p,t,i)  → null, {buy: 새로 살 회수}, {sell: 남은 수량 중 팔 비율, 1이면 전부, why, took?}
  // strat.still(p,t,i,k) → k번째(0부터) 회차의 매수 조건이 아직 유지되는가. 현금이 모자라 덜 산 금액을 마저 살 때 묻는다
  // p 에는 평단 avg, 첫 매수가 first, 직전 매수가 lastPx, 회차별 첫 체결가 px[], 시작한 회차 fills, 산 회차 units(부분 체결은 소수),
  // 덜 산 금액 rest[{k,amt}], 회당 예산 unit(비용 포함), 익절 단계 took 이 있다
  function simulate(list, fx, strat, options) {
    const O = { ...OPTIONS, ...options }, fee = O.fee / 100, rate = fxTable(fx), DUST = 0.01, EPS = 1e-9;
    const days = [...new Set(list.flatMap(t => t.d))].sort().filter(d => (!O.from || d >= O.from) && (!O.to || d <= O.to));
    const pos = new Map(), orders = new Map(), last = new Map(), trades = [], fills = [], curve = [], marks = [], due = [];
    let cash = O.start, peak = O.start, hit = 0, fees = 0, divs = 0, divFx = 0, divEst = 0, short = 0, full = 0, used = 0;

    // 원화 종목은 환율을 찾지 않는다. 체결과 판단은 전날까지 확정된 환율, 하루 끝의 평가는 그날 환율이다
    const krw = (ccy, d, strict) => ccy === 'KRW' ? 1 : rate(d, strict);
    const value = (d, strict) => { let s = 0; for (const p of pos.values()) s += p.qty * last.get(p.t) * krw(p.t.ccy, d, strict); return s; };
    const owed = (d, strict) => due.reduce((s, q) => s + q.amt * krw(q.ccy, d, strict), 0);     // 미수배당금

    // list: [{k: 회차, amt: 비용까지 포함한 예산}]. 현금이 모자라면 앞 회차부터 되는 만큼 산다
    function buy(t, o, d, px, r) {
      let p = pos.get(t), left = Math.max(0, cash); const want = o.list.reduce((s, q) => s + q.amt, 0), pay = Math.min(want, left);
      if (pay < want * (1 - EPS)) short++;
      if (pay < want * DUST) return;                       // 1%도 못 사면 사지 않는다
      if (!p) pos.set(t, p = { t, in: d, i: t.at.get(d), qty: 0, avg: 0, basis: 0, cost: 0, spent: 0, real: 0, div: 0, fills: 0, units: 0, rest: [], px: [], took: 0, first: px, unit: o.unit, ...o.sig });
      left = pay;
      for (const { k, amt } of o.list) {
        const got = Math.min(amt, left); left -= got; p.rest = p.rest.filter(q => q.k !== k);
        if (k >= p.fills) { if (got <= amt * EPS) continue; p.fills = k + 1; p.px[k] = px; }        // 한 푼도 못 산 새 회차는 시작하지 않은 것으로 둔다
        if (amt - got > amt * EPS) p.rest.push({ k, amt: amt - got });
      }
      const amt = pay / (1 + fee), q = amt / (px * r);
      p.basis += q * px; p.qty += q; p.avg = p.basis / p.qty; p.units += pay / p.unit; p.lastPx = px;
      p.cost += pay; p.spent += pay; cash -= pay; fees += amt * fee;
      fills.push({ d, id: t.id, side: 'buy', px, amt });
    }
    function sell(t, o, d, px, r) {
      const p = pos.get(t), all = o.sell >= 1 - EPS, part = all ? 1 : o.sell, q = p.qty * part, amt = q * px * r, gone = p.cost * part;
      p.qty -= q; p.basis = p.qty * p.avg; p.cost -= gone; p.real += amt * (1 - fee) - gone;     // 판 만큼의 원가를 덜어 낸다
      cash += amt * (1 - fee); fees += amt * fee; p.units *= 1 - part; p.took = o.took ?? p.took; p.rest = [];
      fills.push({ d, id: t.id, side: 'sell', px, amt, pnl: amt * (1 - fee) - gone, why: o.why });
      if (all) {
        const pnl = p.real + p.div;
        trades.push({ id: t.id, in: p.in, out: d, fills: p.fills, cost: p.spent, real: p.real, div: p.div, pnl, ret: pnl / p.spent * 100, why: o.why, hold: t.at.get(d) - p.i });
        pos.delete(t);
      }
    }

    for (const { t, sig, weight } of O.initial || []) { const unit = O.start * weight / 100; orders.set(t, { list: [{ k: 0, amt: unit }], unit, sig }); }
    for (const d of days) {
      for (const ccy of ['KRW', 'USD']) {
        const open = list.filter(t => t.ccy === ccy && t.at.has(d)); if (!open.length) continue;
        const r = () => krw(ccy, d, O.fillFx !== 'same');
        // 지급일이 된 배당금을 현금으로 바꾼다. 달러 배당은 같은 날짜의 국내장에서는 아직 받지 못했다
        for (let i = due.length - 1; i >= 0; i--) {
          const q = due[i]; if (!(q.pay < d || (q.pay === d && (q.ccy === 'KRW' || ccy === 'USD')))) continue;
          const a = q.amt * krw(q.ccy, d, true); cash += a; divFx += a - q.krw; due.splice(i, 1);
        }
        // 배당락일 시가 전에 들고 있던 수량만큼 미수배당금으로 적는다. 그날 팔아도 받는다
        for (const t of open) {
          const p = pos.get(t); if (!p || !O.dividends) continue;
          const before = t.d[t.at.get(d) - 1];
          for (const ex in t.div) if (ex > before && ex <= d) {
            const amt = p.qty * t.div[ex], a = amt * r(), when = O.payNow ? { pay: ex, est: false } : payDay(t, ex);
            p.div += a; divs += a; if (when.est) divEst += a; due.push({ id: t.id, ccy, amt, krw: a, ex, ...when });
          }
        }
        // 매도를 먼저 체결하고, 그 현금과 빈자리로 같은 시장의 매수를 처리한다.
        // 추가 매수와 덜 산 금액이 새 매수보다 먼저이고, 새 매수는 score 가 작은 순이다
        const ready = open.filter(t => orders.has(t)).map(t => [t, orders.get(t)]), px = t => t.o[t.at.get(d)];
        for (const [t, o] of ready) if (o.sell) { orders.delete(t); sell(t, o, d, px(t), r()); }
        for (const [t, o] of ready.filter(q => q[1].list).sort((a, b) => !!a[1].sig - !!b[1].sig || (a[1].sig ? a[1].sig.score - b[1].sig.score : 0))) {
          orders.delete(t);
          if (o.sig && pos.size >= O.maxPos) { full++; continue; }
          buy(t, o, d, px(t), r());
        }
        for (const t of open) last.set(t, t.c[t.at.get(d)]);

        const equity = cash + value(d, true) + owed(d, true);
        for (const t of open) {
          const i = t.at.get(d), p = pos.get(t);
          if (!p) { const sig = strat.entry(t, i); if (sig) { const unit = equity * O.weight / 100 / sig.split; orders.set(t, { list: [{ k: 0, amt: unit }], unit, sig }); } continue; }
          const a = strat.manage(p, t, i);
          if (a?.sell) { orders.set(t, a); continue; }
          const more = p.rest.filter(q => strat.still ? strat.still(p, t, i, q.k) : q.k ? a?.buy : strat.entry(t, i));
          for (let n = 0; n < (a?.buy || 0); n++) more.push({ k: p.fills + n, amt: p.unit });
          if (more.length) orders.set(t, { list: more, unit: p.unit });
        }
      }
      const held = value(d), eq = cash + held + owed(d);
      curve.push([d, eq]); used += held / eq;
      if (eq >= peak) { peak = eq; hit = 0; }
      while (hit < O.marks.length && eq <= peak * (1 - O.marks[hit] / 100)) marks.push([d, -O.marks[hit++]]);
    }
    const end = curve.length ? curve.at(-1)[0] : null, pct = v => v / O.start * 100;
    const open = [...pos.values()].map(p => { const unreal = p.qty * last.get(p.t) * krw(p.t.ccy, end) - p.cost; return { id: p.t.id, in: p.in, fills: p.fills, cost: p.cost, rest: p.rest.reduce((s, q) => s + q.amt, 0), real: p.real, div: p.div, unreal, pnl: p.real + p.div + unreal }; });
    if (due.length) divFx += due.reduce((s, q) => s + q.amt * krw(q.ccy, end) - q.krw, 0);
    // start + 모든 매매와 보유 종목의 pnl + divFx = 마지막 계좌 금액
    return { start: O.start, ...score(curve, O.start), trades, fills, open, curve, marks, cash, due, fees: pct(fees), divs: pct(divs), divFx, divEst: divs ? divEst / divs * 100 : 0,
      short, full, used: curve.length ? used / curve.length * 100 : null,
      n: trades.length, win: trades.length ? trades.filter(q => q.pnl > flat(q)).length / trades.length * 100 : 0, avgRet: trades.length ? trades.reduce((s, q) => s + q.ret, 0) / trades.length : 0 };
  }
  const flat = q => 1e-9 * (q.cost || 1);          // 손익이 이보다 작으면 본전

  // 같은 금액씩 기간의 첫 거래일 시가에 사서 계속 보유. 그날 이미 상장해 있던 종목만 사고, 나머지는 skipped 에 적는다.
  // 시작일이 없으면 목록에서 가장 이른 거래일부터 본다. 받은 배당금은 다시 투자하지 않는다.
  function hold(list, fx, options) {
    const O = { ...OPTIONS, ...options }, firsts = list.map(t => t.d.find(d => (!O.from || d >= O.from) && (!O.to || d <= O.to))).filter(Boolean).sort();
    const L = list.filter(t => t.d[0] <= firsts[0] && t.d.at(-1) >= firsts[0]), idle = { entry: () => null, manage: () => null, still: () => false };
    const r = simulate(L, fx, idle, { ...O, maxPos: L.length, initial: L.map(t => ({ t, weight: 100 / L.length, sig: { score: 0, split: 1 } })) });
    return { ...r, skipped: list.filter(t => !L.includes(t)).map(t => t.id) };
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
      const g = v / prev, y = d.slice(0, 4), s = regime(d, true);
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

  root.Account = { OPTIONS, prep, lookup, fxTable, payDay, strategyC, simulate, hold, score, regimes, report };
})(typeof window !== 'undefined' ? window : globalThis);
