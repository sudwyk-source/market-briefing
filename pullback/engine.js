// 5일선 눌림 매매 규칙 계산. 화면(index.html)과 검증이 같은 함수를 쓴다.
// 종목 하나 = {id,name,ccy,sector,d[],h[],l[],c[],v[]}  (오래된 날 → 최근 날)
(function (root) {
  const DEFAULTS = {
    gate: true,          // 시장(SPYM) 60일선 조건
    trend: 'ma',         // 'ma' 60일선 위 + 20일선 상승, 'cloud' 구름 위, 'none' 없음
    align: false,        // 20 > 60 > 120 정배열
    rsi: false,          // RSI 40~50
    brk: false,          // 고점 돌파 뒤 눌림
    volx: 2,             // 하락일 거래량이 평균의 몇 배면 제외
    split: 3,            // 분할 횟수 (1 또는 3)
    step: 4,             // 분할 간격 %
    stop: 10,            // 손절 %
    check: 5,            // 점검 %
    calmStop: 5,         // 덜 움직이는 종목의 손절 %
    calmMove: 2,         // 하루 평균 변동이 이 % 미만이면 덜 움직이는 종목
    t1: 5, t2: 10,       // 익절 %
    fee: 0.1             // 매수 · 매도 각각의 비용 %
  };

  // 최소 매수금액. 기본은 예정 매수금액의 1%, 0이면 제한이 없다. 화면(실제 · 가상 따로)과 계좌 계산이 함께 쓴다
  const MIN = { type: 'pct', value: 1 };
  function checkMin(m) {
    m = m || MIN;
    if (!['pct', 'krw'].includes(m.type) || typeof m.value !== 'number' || !(m.value >= 0 && m.value < Infinity) || (m.type === 'pct' && m.value > 100)) throw new Error('최소 매수금액 설정이 잘못됐습니다');
    return m;
  }
  // 예정 매수금액 want 인 주문에서 이보다 적게 살 수 있으면 사지 않는다
  const minBuy = (m, want) => m.type === 'krw' ? m.value : want * m.value / 100;

  const sma = (a, n) => {
    const out = new Array(a.length).fill(null); let s = 0;
    for (let i = 0; i < a.length; i++) {
      s += a[i]; if (i >= n) s -= a[i - n];
      if (i >= n - 1) out[i] = s / n;
    }
    return out;
  };
  function rsi(c, n) {
    const out = new Array(c.length).fill(null); let g = 0, l = 0;
    for (let i = 1; i < c.length; i++) {
      const x = c[i] - c[i - 1], u = Math.max(x, 0), d = Math.max(-x, 0);
      if (i <= n) { g += u / n; l += d / n; } else { g = (g * (n - 1) + u) / n; l = (l * (n - 1) + d) / n; }
      if (i >= n) out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return out;
  }
  const mid = (h, l, i, n) => {
    if (i < n - 1) return null;
    let a = -Infinity, b = Infinity;
    for (let k = i - n + 1; k <= i; k++) { if (h[k] > a) a = h[k]; if (l[k] < b) b = l[k]; }
    return (a + b) / 2;
  };

  // 지표 전체를 한 번에 계산한다. spanA/spanB 는 26일 앞으로 밀린 값까지 담아 길이가 더 길다.
  function indicators(t) {
    const { h, l, c, v } = t, n = c.length;
    const m = {}; for (const k of [5, 20, 50, 60, 120, 200]) m[k] = sma(c, k);
    const SH = 25, spanA = new Array(n + SH).fill(null), spanB = new Array(n + SH).fill(null);
    for (let i = 0; i < n; i++) {
      const a = mid(h, l, i, 9), b = mid(h, l, i, 26), s = mid(h, l, i, 52);
      if (a != null && b != null) spanA[i + SH] = (a + b) / 2;
      if (s != null) spanB[i + SH] = s;
    }
    const mv = c.map((x, i) => i ? Math.abs(x / c[i - 1] - 1) * 100 : 0);
    // 최근 10일 안에 '그 전 60일 최고가'를 종가로 넘은 날이 있었나
    const broke = c.map((x, i) => {
      if (i < 60) return false;
      let hi = -Infinity; for (let k = i - 60; k < i; k++) if (h[k] > hi) hi = h[k];
      return x > hi;
    });
    return { m, rsi: rsi(c, 14), spanA, spanB, va: sma(v, 20), move: sma(mv, 20), move60: sma(mv, 60), broke };
  }

  // i번째 날 종가로 본 조건별 통과 여부. null 은 데이터가 모자라 판단할 수 없음.
  function checks(t, x, i, R) {
    const c = t.c[i], M = k => x.m[k][i], has = (...a) => a.every(q => q != null);
    const a = x.spanA[i], b = x.spanB[i];
    const down = i > 0 && c < t.c[i - 1];
    let recent = false; for (let k = Math.max(0, i - 10); k < i; k++) if (x.broke[k]) recent = true;
    return {
      ma60: has(M(60)) ? c > M(60) : null,
      up20: has(M(20), x.m[20][i - 1]) ? M(20) > x.m[20][i - 1] : null,
      below5: has(M(5)) ? c < M(5) : null,
      volOk: i > 0 && has(x.va[i - 1]) ? !(down && t.v[i] >= R.volx * x.va[i - 1]) : null,
      align: has(M(20), M(60), M(120)) ? M(20) > M(60) && M(60) > M(120) : null,
      cloud: has(a, b) ? c > Math.max(a, b) : null,
      rsi: has(x.rsi[i]) ? x.rsi[i] >= 40 && x.rsi[i] <= 50 : null,
      brk: i >= 70 ? recent : null
    };
  }
  function trendOk(k, R) {
    if (R.trend === 'ma' && !(k.ma60 && k.up20)) return false;
    if (R.trend === 'cloud' && !k.cloud) return false;
    if (R.align && !k.align) return false;
    if (R.brk && !k.brk) return false;
    return true;
  }
  const entryOk = (k, R) => trendOk(k, R) && !!k.below5 && !!k.volOk && (!R.rsi || !!k.rsi);

  const isCalm = (x, i, R) => x.move60[i] != null && x.move60[i] < R.calmMove;
  // 종목의 손절폭 · 분할 간격. 덜 움직이는 종목은 좁게 잡는다.
  function bands(x, i, R) {
    const calm = isCalm(x, i, R), stop = calm ? Math.min(R.calmStop, R.stop) : R.stop;
    return { calm, stop, step: calm ? R.step / 2 : R.step };
  }

  // 시장 조건: 날짜별로 SPYM 종가가 60일선 위인지
  function gateMap(spym) {
    const m = sma(spym.c, 60), o = {};
    spym.d.forEach((d, i) => { o[d] = m[i] == null ? null : spym.c[i] > m[i]; });
    return o;
  }

  // ── 기존 체결 방식(runOne, backtest). 비교용이다. 새 검증은 account.js 의 공통 체결 방식으로 한다 ──
  // 신호 당일 종가와 장중 가격에 체결하고, 전체 현금 한도 · 환율 · 배당이 없다.
  // 추가 매수선이나 손절선보다 낮게 시작한 날도 시가 대신 그날 고가 안에서 체결로 본다(시가가 없는 자료도 쓰기 때문).

  // 한 종목을 과거로 돌린다. 신호가 난 날 종가에 첫 매수를 했다고 본다.
  // 국내 종가 시점에는 같은 날짜의 미국 종가가 없으므로 국내 종목(ccy 가 KRW)은 전날까지의 시장 조건을 쓴다.
  // 같은 날 손절선과 익절선이 모두 닿으면 손절을 먼저 친다(불리한 쪽).
  function runOne(t, x, gate, R, from) {
    const fee = R.fee / 100, trades = [], days = [];
    let p = null, cash = 0;
    const close = (i, why) => {
      const cost = p.cost, got = p.got;
      trades.push({ id: t.id, in: t.d[p.i], out: t.d[i], fills: p.fills, cost, pnl: got - cost, ret: (got - cost) / cost * 100, why, used: cost, hold: i - p.i });
      cash += got - cost; p = null;
    };
    const buy = (px, amt) => { p.qty += amt / px; p.cost += amt * (1 + fee); p.basis += amt; p.fills++; p.avg = p.basis / p.qty0(amt / px); };
    const sell = (px, q) => { p.qty -= q; p.got += q * px * (1 - fee); };
    let last = null, g = null, k = 0; const gd = gate ? Object.keys(gate).sort() : [], kr = t.ccy === 'KRW';
    for (let i = from; i < t.c.length; i++) {
      while (k < gd.length && (kr ? gd[k] < t.d[i] : gd[k] <= t.d[i])) g = gate[gd[k++]];
      if (p) {
        let added = false;
        while (p.t === 0 && p.fills < R.split) {
          const lv = p.first * (1 - p.step * p.fills / 100);
          if (t.l[i] > lv) break;
          buy(Math.min(lv, t.h[i]), 1 / R.split); added = true;
        }
        const st = p.avg * (1 - p.stop / 100);
        if (t.l[i] <= st) { sell(Math.min(st, t.h[i]), p.qty); close(i, '손절'); }
        else if (!added) {
          const unit = p.qtyAll / 3;
          if (p.t === 0) { const lv = p.avg * (1 + R.t1 / 100); if (t.h[i] >= lv) { sell(Math.max(lv, t.l[i]), unit); p.t = 1; } }
          if (p.t === 1) { const lv = p.avg * (1 + R.t2 / 100); if (t.h[i] >= lv) { sell(Math.max(lv, t.l[i]), unit); p.t = 2; } }
          if (p.t > 0 && t.c[i] < x.m[20][i]) { sell(t.c[i], p.qty); close(i, '20일선 이탈'); }
        }
      } else if ((!R.gate || g) && entryOk(checks(t, x, i, R), R)) {
        const b = bands(x, i, R);
        p = { i, first: t.c[i], qty: 0, qtyAll: 0, basis: 0, cost: 0, got: 0, fills: 0, t: 0, stop: b.stop, step: b.step, avg: 0,
          qty0(q) { this.qtyAll += q; return this.qtyAll; } };
        buy(t.c[i], 1 / R.split);
      }
      days.push([t.d[i], cash + (p ? p.got + p.qty * t.c[i] * (1 - fee) - p.cost : 0)]);
    }
    if (p) last = { in: t.d[p.i], avg: p.avg, open: (p.got + p.qty * t.c[t.c.length - 1] * (1 - fee) - p.cost) };
    return { trades, days, open: last };
  }

  // 여러 종목 합산. 종목마다 같은 금액(1)을 배정했다고 보고, 배정 금액 합계 대비 수익률을 낸다.
  function backtest(list, spymId, R, warm = 120) {
    const market = list.find(t => t.id === spymId);
    if (!market && R.gate) throw new Error(`시장 조건에 쓸 ${spymId} 시세가 없습니다`);
    const gate = market ? gateMap(market) : null;
    const all = [], per = [], curve = {}, hold = {};
    let n = 0, hp = 0, op = 0;
    for (const t of list) {
      if (t.c.length <= warm + 20) continue;
      const x = t.x || (t.x = indicators(t)), r = runOne(t, x, gate, R, warm);
      n++; const h = t.c[t.c.length - 1] / t.c[warm] - 1; hp += h;
      all.push(...r.trades); if (r.open) op += r.open.open;
      const pn = r.days[r.days.length - 1][1];
      per.push({ id: t.id, name: t.name, n: r.trades.length, win: r.trades.filter(q => q.pnl > 0).length, pnl: pn * 100, hold: h * 100 });
      r.days.forEach(([d, v]) => { (curve[d] = curve[d] || {})[t.id] = v; });
      for (let i = warm; i < t.c.length; i++) (hold[t.d[i]] = hold[t.d[i]] || {})[t.id] = t.c[i] / t.c[warm] - 1;
    }
    const roll = m => { const cur = {}; return Object.keys(m).sort().map(d => { Object.assign(cur, m[d]); let s = 0; for (const k in cur) s += cur[k]; return [d, s / n * 100]; }); };
    const dd = s => { let pk = 0, w = 0; for (const [, v] of s) { const e = 100 + v; pk = Math.max(pk, e, 100); w = Math.min(w, (e / pk - 1) * 100); } return w; };
    const cv = roll(curve), hv = roll(hold), W = all.filter(q => q.pnl > 1e-9 * q.cost), L = all.filter(q => q.pnl < -1e-9 * q.cost), avg = a => a.length ? a.reduce((s, q) => s + q.ret, 0) / a.length : 0;
    const days = all.reduce((s, q) => s + q.hold, 0);
    return {
      n: all.length, tickers: n, win: all.length ? W.length / all.length * 100 : 0, avgWin: avg(W), avgLoss: avg(L), avgRet: avg(all),
      total: cv.length ? cv[cv.length - 1][1] : 0, hold: n ? hp / n * 100 : 0, dd: dd(cv), holdDd: dd(hv), stops: all.filter(q => q.why === '손절').length,
      holdDays: all.length ? days / all.length : 0, curve: cv, holdCurve: hv, per, trades: all, from: cv[0] && cv[0][0], to: cv.length && cv[cv.length - 1][0]
    };
  }

  const VARIANTS = [
    ['base', '지금 기준', {}],
    ['only5', '5일선만 보기', { gate: false, trend: 'none', align: false, rsi: false, brk: false }],
    ['nogate', '시장 조건 빼기', { gate: false }],
    ['align', '정배열 조건 더하기', { align: true }],
    ['cloud', '추세를 구름으로 보기', { trend: 'cloud' }],
    ['brk', '고점 돌파 뒤 눌림만', { brk: true }],
    ['rsi', 'RSI 40~50 더하기', { rsi: true }],
    ['once', '한 번에 매수', { split: 1 }],
    ['stop5', '손절 -5%', { stop: 5 }]
  ];

  // 매매 기록 → 보유 현황(이동평균법). trades 는 한 종목 · 한 구분의 기록.
  // 매수 기록의 k 는 회차(0부터), want 는 그 회차의 예정 금액(원), miss 는 덜 산 이유다. 같은 회차를 나눠 사도 buys 는 한 번으로 센다.
  // k 가 없는 기록은 한 번에 한 회차로 본다. rounds 의 rest 는 덜 산 금액이고, 한 번이라도 팔면 지운다.
  function position(trades) {
    const s = [...trades].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.at || '') < (b.at || '') ? -1 : (a.at || '') > (b.at || '') ? 1 : 0);
    let q = 0, cost = 0, real = 0, realBase = 0, buys = 0, sells = 0, stop = null, step = null, start = null, first = null, bad = false, rounds = []; const done = [];
    for (const t of s) {
      if (t.side === 'buy') {
        if (q <= 1e-9) { buys = 0; sells = 0; stop = t.stop ?? null; step = t.step ?? null; start = t.date; first = t.px; q = 0; cost = 0; rounds = []; }
        q += t.qty; cost += t.qty * t.px;
        const k = t.k ?? Math.max(-1, ...rounds.map(x => x.k)) + 1; let x = rounds.find(x => x.k === k); if (!x) rounds.push(x = { k, amt: 0, want: null, why: null });
        x.amt += t.qty * t.px * (t.fx || 1); x.want = x.want ?? t.want ?? null; x.why = t.miss || null; buys = rounds.length;
      } else {
        if (t.qty > q + 1e-6) bad = true;
        const u = Math.min(t.qty, q), avg = q > 0 ? cost / q : 0;
        real += u * (t.px - avg); realBase += u * avg; done.push({ ...t, avg, pnl: u * (t.px - avg), ret: avg ? (t.px / avg - 1) * 100 : 0 });
        cost -= u * avg; q -= u; sells++;
        if (q <= 1e-9) { q = 0; cost = 0; }
      }
    }
    for (const x of rounds) { x.rest = x.want && !sells ? Math.max(0, x.want - x.amt) : 0; if (x.rest < Math.max(1, x.want * .001)) x.rest = 0; }
    return { rounds: q > 0 ? rounds.sort((a, b) => a.k - b.k) : [], qty: q, avg: q > 0 ? cost / q : 0, cost, real, realBase, buys, sells, stop, step, start, first, done, bad };
  }

  // ── 점검 · 최종 검토 뒤 계속 보유한 기록 ──  실제 투자와 가상 자유 매매에만 쓴다. 과거 검증의 손절 규칙과는 상관없다
  const HOLD_DAYS = [5, 20, 60, 120];
  // 지금 가격이 어느 단계인가. 덜 움직이는 종목처럼 손절폭이 점검폭보다 크지 않으면 점검 없이 최종 검토다
  const lossLevel = (ret, stop, check) => ret <= -stop + 1e-9 ? 'final' : ret <= -check + 1e-9 ? 'check' : null;

  // h = {date 결정한 날(그날 종가를 보고 결정), ref 그날 종가, qty, avg, sellPx 매도 가정 가격, est 종가로 어림했는가, fee 비용 %, at 저장 시각, on 저장한 날, snap?}
  // t = 시세 {d, c, o?}, trades = 같은 종목 · 같은 구분의 매매 기록
  // 기준일(asof)은 시세의 마지막 날 하나다. 남은 수량, 매도일, 손익이 모두 그날까지의 기록과 종가만 쓴다. 그 뒤의 매매 기록은 later 에 건수만 센다.
  // 결정할 때의 수량만 따라간다. 그 뒤에 더 산 수량은 넣지 않고, 일부를 팔면 보유 수량 가운데 판 비율만큼 판 것으로 본다.
  // 금액은 종목 통화이고 배당 · 환율 변동 · 매수 비용은 없다. 아직 지나지 않은 기간은 값 없이 남은 거래일만 돌려준다.
  // snap 에는 결과가 아니라 결정한 날부터의 종가를 둔다. 매도 가정 가격, 비용, 매매 기록을 고쳐도 늘 처음부터 다시 계산하기 위해서다
  const splitErr = '액면분할 등으로 과거 가격이 바뀌어 비교할 수 없습니다', far = (a, b) => !(Math.abs(a / b - 1) <= .02);
  function holdSeries(h, t) {
    const at = t.d.indexOf(h.date), s = h.snap;
    if (at >= 0) return far(t.c[at], h.ref) ? { error: splitErr } : { d: t.d.slice(at), c: t.c.slice(at), o: t.o?.[at + 1] ?? s?.o ?? null };
    if (!t.d.length || t.d[0] <= h.date) return { error: '결정한 날의 시세가 없습니다' };
    if (!s) return { error: '결정한 날의 시세가 보관 기간을 지났고 저장해 둔 종가가 없어 확인할 수 없습니다' };
    if (!Array.isArray(s.d) || !Array.isArray(s.c) || s.d.length !== s.c.length || s.d[0] !== h.date || !s.c.every(v => v > 0)) return { error: '저장해 둔 종가가 온전하지 않아 다시 계산할 수 없습니다' };
    if (far(s.c[0], h.ref)) return { error: splitErr };
    const z = s.d.at(-1), k = t.d.indexOf(z);
    if (k < 0) return { d: s.d, c: s.c, o: s.o ?? null, cut: true };           // 저장한 종가와 지금 시세 사이가 비었다. 저장한 날까지만 계산한다
    return far(t.c[k], s.c.at(-1)) ? { error: splitErr } : { d: [...s.d, ...t.d.slice(k + 1)], c: [...s.c, ...t.c.slice(k + 1)], o: s.o ?? null };
  }
  function holdReport(h, t, trades) {
    const f = 1 - (h.fee ?? DEFAULTS.fee) / 100;
    if (!(h.qty > 0 && h.avg > 0 && h.ref > 0 && h.sellPx > 0 && f > 0 && f <= 1)) return { error: '기록의 가격이나 수량, 비용이 잘못됐습니다' };
    const S = holdSeries(h, t); if (S.error) return { error: S.error };
    const { d, c } = S, n = d.length, seen = n - 1, asof = d[seen], on = h.on || (h.at || '').slice(0, 10);
    // 결정하기 전의 기록: 날짜가 앞서거나, 이미 저장돼 있던 기록. 뒤늦게 넣은 옛 날짜의 기록도 여기에 든다
    const before = x => x.date < h.date || (x.date === h.date && !(h.at && (x.at || '') > h.at)) || (!!h.at && !!x.at && x.at < h.at && x.date <= on);
    const pre = position(trades.filter(before)), post = trades.filter(x => !before(x)).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.at || '') < (b.at || '') ? -1 : (a.at || '') > (b.at || '') ? 1 : 0);
    if (Math.abs(pre.qty / h.qty - 1) > 1e-6 || Math.abs(pre.avg / h.avg - 1) > 1e-4) return { error: '결정하기 전의 매매 기록이 바뀌어 수량이나 평단이 맞지 않습니다', fix: pre.qty > 0 ? { qty: pre.qty, avg: pre.avg } : null };
    // 매도 가정 가격. 직접 넣은 값, 시세에 있는 다음 거래일 시가 순으로 쓴다. 다음 거래일이 오기 전이거나 둘 다 없으면 결정한 날 종가로 어림한 임시 결과다
    const typed = h.est === false && seen >= 1, auto = !typed && S.o > 0, fixed = typed || auto, sellPx = auto ? S.o : h.sellPx;
    const cash = h.qty * sellPx * f, base = h.qty * h.avg, sold = [];      // 판 기록 [{d, left 남은 비율, got 누적 순매도대금}]
    let left = 1, got = 0, q = pre.qty;
    for (const x of post) {
      if (x.date > asof) break;
      if (x.side === 'buy') { q += x.qty; continue; }
      const u = Math.min(x.qty, q), part = q > 0 ? u / q : 0; q -= u; if (left <= 0) continue;
      got += h.qty * left * part * x.px * f; left *= 1 - part; if (left < 1e-6) left = 0; sold.push({ d: x.date, left, got });
    }
    // 그날 종가까지의 자산 = 누적 순매도대금 + 남은 수량의 평가 금액
    const value = i => { const s = sold.filter(x => x.d <= d[i]).at(-1) || { left: 1, got: 0 }; return s.got + h.qty * s.left * c[i] * f; };
    const out = i => { const v = value(i); return { d: d[i], c: c[i], move: (c[i] / h.ref - 1) * 100, pnl: v - base, ret: (v / base - 1) * 100, diff: v - cash, gain: (v - cash) / base * 100 }; };
    const marks = {}; for (const k of HOLD_DAYS) marks[k] = seen >= k ? out(k) : S.cut ? null : { wait: k - seen };
    // 가장 낮았던 종가, 주가가 평단을 되찾은 날(price), 실제 투자원금을 되찾은 날(back). 다 팔았으면 판 날까지만 본다
    const end = left ? null : sold.at(-1).d; let low = null, price = null, back = null, days = 0;
    for (let i = 1; i < n && !(end && d[i] > end); i++) {
      days++; if (!low || c[i] < low.c) low = { d: d[i], c: c[i] };
      if (!price && c[i] >= h.avg * (1 - 1e-9)) price = { d: d[i], days }; if (!back && value(i) >= base * (1 - 1e-9)) back = { d: d[i], days };
    }
    const now = out(seen), whole = now.pnl >= -base * 1e-9;
    return { asof, fixed, sellPx, sell: { pnl: cash - base, ret: (cash / base - 1) * 100, cash }, now, left, end, later: post.filter(x => x.date > asof).length, days, marks, cut: !!S.cut,
      drop: low ? Math.min(0, (low.c / h.ref - 1) * 100) : null, low, price, back,
      // state: open 보유 중, back 보유 중이고 원금 이상, loss 다 팔아 손실 확정, done 다 팔았고 원금 이상. need: 남은 수량으로 원금을 되찾는 가격
      state: end ? whole ? 'done' : 'loss' : whole ? 'back' : 'open', need: left ? Math.max(0, base - got) / (h.qty * left * f) : null,
      snap: { d, c, o: S.o ?? null } };
  }
  // 여러 기록의 통계. 확정과 임시를 섞지 않고, 계산하지 못한 기록은 건수만 센다. gain 은 매도대금을 현금으로 둔 것과의 차이를 산 금액으로 나눈 %다
  function holdStats(list) {
    const ok = list.filter(r => !r.error), part = L => Object.fromEntries(HOLD_DAYS.map(k => { const g = L.map(r => r.marks[k]).filter(m => m && !m.wait).map(m => m.gain); return [k, { n: g.length, better: g.filter(v => v > 0).length, avg: g.length ? g.reduce((s, v) => s + v, 0) / g.length : null }]; }));
    const F = ok.filter(r => r.fixed), T = ok.filter(r => !r.fixed); return { fixed: { n: F.length, marks: part(F) }, temp: { n: T.length, marks: part(T) }, bad: list.length - ok.length };
  }

  root.Engine = { DEFAULTS, VARIANTS, MIN, HOLD_DAYS, checkMin, minBuy, sma, indicators, checks, trendOk, entryOk, bands, gateMap, runOne, backtest, position, lossLevel, holdReport, holdStats };
})(typeof window !== 'undefined' ? window : globalThis);
