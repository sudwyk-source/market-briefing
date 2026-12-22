// 공통 체결 방식의 계좌 계산. 종가로 판단하고 다음 거래일 시가에 체결한다.
// 원화 계좌 하나를 모든 종목이 나눠 쓴다. 지표와 조건은 engine.js 의 것을 그대로 쓴다.
//
// 하루의 순서: 국내 시가 → 국내 종가 판단 → 미국 시가 → 미국 종가 판단.
// 어느 시점에서든 그때까지 나온 값만 쓴다(account.test.js 가 확인한다).
(function (root) {
  const E = root.Engine;

  const OPTIONS = {
    start: 100,        // 시작 금액. 비율만 보므로 100으로 둔다
    from: null, to: null,
    weight: 10,        // 종목당 계좌의 %
    maxPos: 10,        // 최대 종목 수
    fee: 0.1,          // 매수 · 매도 각각의 비용 %
    dividends: true,   // 배당락일에 배당금을 현금으로 받는다(세금 제외)
    marks: [5, 10]     // 계좌 고점 대비 하락 % 표시. 매매에는 영향이 없다
  };

  // data/history 의 종목 파일 → 계산용 종목.
  // 합병 전 스팩 가격(since 이전)과 거래가 없던 날(거래량 0)은 뺀다.
  function prep(f) {
    const t = { id: f.id, name: f.name, ccy: f.ccy, sector: f.sector, div: f.div || {} };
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
    return {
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
      }
    };
  }

  // 계좌를 날짜순으로 돌린다.
  // strat.entry(t,i)    → null 또는 {score, split, ...}. score 가 작은 순서로 산다
  // strat.manage(p,t,i) → null, {buy: 회수}, {sell: 남은 수량 중 팔 비율, 1이면 전부, why, took?}
  // p 에는 평단 avg, 첫 매수가 first, 직전 매수가 lastPx, 매수 회수 fills, 남은 회차 units, 익절 단계 took 이 있다
  function simulate(list, fx, strat, options) {
    const O = { ...OPTIONS, ...options }, fee = O.fee / 100, rate = lookup(fx.d, fx.c);
    const days = [...new Set(list.flatMap(t => t.d))].sort().filter(d => (!O.from || d >= O.from) && (!O.to || d <= O.to));
    const pos = new Map(), orders = new Map(), last = new Map(), trades = [], fills = [], curve = [], marks = [];
    let cash = O.start, peak = O.start, hit = 0, fees = 0, divs = 0, short = 0, used = 0;

    const krw = (t, r) => t.ccy === 'KRW' ? 1 : r;
    const value = r => { let s = 0; for (const p of pos.values()) s += p.qty * last.get(p.t) * krw(p.t, r); return s; };

    function buy(t, o, d, px, r) {
      let p = pos.get(t); const want = o.unit * o.buy, amt = Math.min(want, cash / (1 + fee));
      if (amt < want * 0.999) short++;
      if (amt < want * 0.01) return;                       // 현금이 없으면 사지 않는다
      if (!p) pos.set(t, p = { t, in: d, i: t.at.get(d), qty: 0, avg: 0, basis: 0, cost: 0, got: 0, fills: 0, units: 0, took: 0, first: px, unit: o.unit, ...o.sig });
      const q = amt / (px * r);
      p.basis = p.qty * p.avg + q * px; p.qty += q; p.avg = p.basis / p.qty; p.fills += o.buy; p.units += o.buy; p.lastPx = px;
      p.cost += amt * (1 + fee); cash -= amt * (1 + fee); fees += amt * fee;
      fills.push({ d, id: t.id, side: 'buy', px, amt });
    }
    function sell(t, o, d, px, r) {
      const p = pos.get(t), all = o.sell >= 1 - 1e-9, q = all ? p.qty : p.qty * o.sell, amt = q * px * r;
      p.qty -= q; p.got += amt * (1 - fee); cash += amt * (1 - fee); fees += amt * fee; p.units *= 1 - o.sell; p.took = o.took ?? p.took;
      fills.push({ d, id: t.id, side: 'sell', px, amt, why: o.why });
      if (all) {
        trades.push({ id: t.id, in: p.in, out: d, fills: p.fills, cost: p.cost, pnl: p.got - p.cost, ret: (p.got / p.cost - 1) * 100, why: o.why, hold: t.at.get(d) - p.i });
        pos.delete(t);
      }
    }

    let prev = '';
    for (const d of days) {
      for (const ccy of ['KRW', 'USD']) {
        const open = list.filter(t => t.ccy === ccy && t.at.has(d)); if (!open.length) continue;
        const r = rate(d, ccy === 'KRW') ?? rate(fx.d[0]);
        for (const t of open) {
          const p = pos.get(t); if (!p || !O.dividends) continue;
          const i = t.at.get(d), before = t.d[i - 1];
          for (const k in t.div) if (k > before && k <= d) { const a = p.qty * t.div[k] * krw(t, r); p.got += a; cash += a; divs += a; }
        }
        const due = open.filter(t => orders.has(t)).map(t => [t, orders.get(t)]);
        for (const [t, o] of due) if (o.sell) { orders.delete(t); sell(t, o, d, t.o[t.at.get(d)], krw(t, r)); }
        // 이미 산 종목의 추가 매수를 새 매수보다 먼저, 새 매수는 5일선 아래로 더 벌어진 순
        for (const [t, o] of due.filter(q => q[1].buy).sort((a, b) => !!a[1].sig - !!b[1].sig || (a[1].sig ? a[1].sig.score - b[1].sig.score : 0))) {
          orders.delete(t); buy(t, o, d, t.o[t.at.get(d)], krw(t, r));
        }
        for (const t of open) last.set(t, t.c[t.at.get(d)]);

        const equity = cash + value(r), want = [];
        for (const t of open) {
          const i = t.at.get(d), p = pos.get(t);
          if (p) { const a = strat.manage(p, t, i); if (a) orders.set(t, a.buy ? { ...a, unit: p.unit } : a); }
          else { const sig = strat.entry(t, i); if (sig) want.push([t, sig]); }
        }
        let room = O.maxPos - pos.size - [...orders.values()].filter(o => o.sig).length;
        for (const [t, sig] of want.sort((a, b) => a[1].score - b[1].score)) {
          if (room-- <= 0) break;
          orders.set(t, { buy: 1, unit: equity * O.weight / 100 / sig.split, sig });
        }
      }
      const held = value(rate(d) ?? fx.c[0]), eq = cash + held;
      curve.push([d, eq]); used += held / eq;
      if (eq >= peak) { peak = eq; hit = 0; }
      while (hit < O.marks.length && eq <= peak * (1 - O.marks[hit] / 100)) marks.push([d, -O.marks[hit++]]);
      prev = d;
    }
    const r = rate(prev) ?? fx.c[0];
    const open = [...pos.values()].map(p => ({ id: p.t.id, in: p.in, fills: p.fills, pnl: p.got + p.qty * last.get(p.t) * krw(p.t, r) - p.cost }));
    return { ...score(curve, O.start), trades, fills, open, curve, marks, cash, fees: fees / O.start * 100, divs: divs / O.start * 100, short, used: used / curve.length * 100,
      n: trades.length, win: trades.length ? trades.filter(q => q.pnl > 0).length / trades.length * 100 : 0, avgRet: trades.length ? trades.reduce((s, q) => s + q.ret, 0) / trades.length : 0 };
  }

  // 같은 금액씩 첫 거래일 시가에 사서 계속 보유. 기간 첫날에 거래되는 종목만 산다.
  function hold(list, fx, options) {
    const O = { ...OPTIONS, ...options }, first = d => list.filter(t => t.d[0] <= d);
    const L = first(O.from), strat = { entry: () => ({ score: 0, split: 1 }), manage: () => null };
    return simulate(L, fx, strat, { ...O, weight: 100 / L.length / (1 + O.fee / 100), maxPos: L.length });
  }

  // 장세: SPY 가 200일선 위이고 200일선이 오르면 상승, 아래이고 내리면 하락, 나머지는 횡보
  function regimes(spy) {
    const m = spy.x.m[200];
    return lookup(spy.d, spy.c.map((c, i) => !i || m[i - 1] == null ? null : c > m[i] && m[i] > m[i - 1] ? '상승' : c < m[i] && m[i] < m[i - 1] ? '하락' : '횡보'));
  }

  // 평가 항목. 장세별 수익은 전날까지의 장세로 그날 수익을 나눠 곱한 값이다
  function report(r, regime) {
    const year = {}, state = {}, pnl = {}, W = r.trades.filter(q => q.pnl > 0), L = r.trades.filter(q => q.pnl <= 0), avg = a => a.length ? a.reduce((s, q) => s + q.ret, 0) / a.length : null;
    let prev = r.start ?? 100, pk = prev, since = null, under = { days: 0 };
    for (const [d, v] of r.curve) {
      const g = v / prev, y = d.slice(0, 4), s = regime(d, true);
      year[y] = (year[y] ?? 1) * g; if (s) { state[s] ??= { days: 0, g: 1 }; state[s].days++; state[s].g *= g; }
      since ??= d; if (v >= pk) { pk = v; since = d; }
      const days = Math.round((Date.parse(d) - Date.parse(since)) / 864e5); if (days > under.days) under = { days, from: since, to: d };
      prev = v;
    }
    for (const q of [...r.trades, ...r.open]) pnl[q.id] = (pnl[q.id] || 0) + q.pnl;
    const pct = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (v - 1) * 100]));
    return { year: pct(year), state: Object.fromEntries(Object.entries(state).map(([k, v]) => [k, { days: v.days, ret: (v.g - 1) * 100 }])),
      payoff: W.length && L.length ? avg(W) / -avg(L) : null, worst: r.trades.length ? Math.min(...r.trades.map(q => q.ret)) : null,
      // 고점을 다시 넘기까지 가장 오래 걸린 기간. ended 가 false 면 기간 끝까지 회복하지 못했다
      under: { ...under, ended: under.to !== r.curve.at(-1)?.[0] }, open: r.open.reduce((s, q) => s + q.pnl, 0),
      pnl: Object.entries(pnl).sort((a, b) => b[1] - a[1]) };
  }

  // 누적 수익률, 연평균 수익률, 최대 낙폭 (모두 %)
  function score(curve, start) {
    let pk = start, dd = 0; for (const [, v] of curve) { pk = Math.max(pk, v); dd = Math.min(dd, v / pk - 1); }
    const end = curve.length ? curve[curve.length - 1][1] : start;
    const years = curve.length > 1 ? (Date.parse(curve[curve.length - 1][0]) - Date.parse(curve[0][0])) / 864e5 / 365.25 : 0;
    return { total: (end / start - 1) * 100, cagr: years ? ((end / start) ** (1 / years) - 1) * 100 : 0, mdd: dd * 100 };
  }

  root.Account = { OPTIONS, prep, lookup, strategyC, simulate, hold, score, regimes, report };
})(typeof window !== 'undefined' ? window : globalThis);
