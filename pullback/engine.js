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
  // 거래일과 체결 시각(tm) 순으로 늘어놓는다. 자세한 규칙은 order 에 있다
  // k 가 없는 기록은 한 번에 한 회차로 본다. rounds 의 rest 는 덜 산 금액이고, 한 번이라도 팔면 지운다.
  // doubt 는 같은 날 산 것과 판 것의 앞뒤를 알 수 없는 날이다. 그날의 손익과 평단은 어림한 순서로 낸 값이다
  function position(trades) {
    const { list: s, doubt } = arrange(trades);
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
    return { rounds: q > 0 ? rounds.sort((a, b) => a.k - b.k) : [], qty: q, avg: q > 0 ? cost / q : 0, cost, real, realBase, buys, sells, stop, step, start, first, done, bad, doubt };
  }

  // ── 점검 · 최종 검토 뒤 계속 보유한 기록 ──  실제 투자와 가상 자유 매매에만 쓴다. 과거 검증의 손절 규칙과는 상관없다
  const HOLD_DAYS = [5, 20, 60, 120];
  // 지금 가격이 어느 단계인가. 덜 움직이는 종목처럼 손절폭이 점검폭보다 크지 않으면 점검 없이 최종 검토다
  const lossLevel = (ret, stop, check) => ret <= -stop + 1e-9 ? 'final' : ret <= -check + 1e-9 ? 'check' : null;

  // 시장별 거래일과 정규장 마감. 미국 주식은 미국 거래일로 적는다(한국 시각으로는 다음 날 새벽일 수 있다)
  // SPECIAL 은 평소와 다른 날의 [여는 시각, 닫는 시각]. data/closed-days.json 의 hours 와 같은 값이다(hold.test.js 에서 맞춰 본다)
  const SPECIAL = {
    USD: {'2025-07-03': ['09:30', '13:00'], '2025-11-28': ['09:30', '13:00'], '2025-12-24': ['09:30', '13:00'], '2026-11-27': ['09:30', '13:00'], '2026-12-24': ['09:30', '13:00'], '2027-11-26': ['09:30', '13:00']},
    KRW: {'2025-01-02': ['10:00', '15:30'], '2025-11-13': ['10:00', '16:30'], '2026-01-02': ['10:00', '15:30'], '2026-11-19': ['10:00', '16:30'], '2027-01-04': ['10:00', '15:30'], '2027-11-18': ['10:00', '16:30']}
  };
  const ZONE = { KRW: ['Asia/Seoul', '15:30'], USD: ['America/New_York', '16:00'] };
  function tradeDay(ccy, at) {
    const o = {}; for (const { type, value } of new Intl.DateTimeFormat('en-US', { timeZone: (ZONE[ccy] || ZONE.USD)[0], hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at ? new Date(at) : new Date())) o[type] = value;
    return { date: `${o.year}-${o.month}-${o.day}`, time: `${o.hour}:${o.minute}` };
  }

  // 휴장일. data/closed-days.json 과 같은 값이다(시험에서 맞춰 본다). 이 기간 밖은 알 수 없다
  const CAL = { from: '2025-01-01', to: '2027-12-31' }, OFF = {
    USD: ['2025-01-01','2025-01-09','2025-01-20','2025-02-17','2025-04-18','2025-05-26','2025-06-19','2025-07-04','2025-09-01','2025-11-27','2025-12-25','2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-11-26','2026-12-25','2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24'],
    KRW: ['2025-01-01','2025-01-27','2025-01-28','2025-01-29','2025-01-30','2025-03-03','2025-05-01','2025-05-05','2025-05-06','2025-06-03','2025-06-06','2025-08-15','2025-10-03','2025-10-06','2025-10-07','2025-10-08','2025-10-09','2025-12-25','2025-12-31','2026-01-01','2026-02-16','2026-02-17','2026-02-18','2026-03-02','2026-05-01','2026-05-05','2026-05-25','2026-06-03','2026-07-17','2026-08-17','2026-09-24','2026-09-25','2026-10-05','2026-10-09','2026-12-25','2026-12-31','2027-01-01','2027-02-08','2027-02-09','2027-03-01','2027-05-03','2027-05-05','2027-05-13','2027-08-16','2027-09-14','2027-09-15','2027-09-16','2027-10-04','2027-10-11','2027-12-27','2027-12-31']
  };
  const isOpen = (ccy, d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6 && !OFF[ccy].includes(d); };
  // 그 시장의 다음 거래일. 달력에 없는 기간이면 null 이다
  const nextOpen = (ccy, d) => { if (!OFF[ccy] || d < CAL.from) return null; do d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10); while (d <= CAL.to && !isOpen(ccy, d)); return d <= CAL.to ? d : null; };
  const closeOf = (ccy, day) => SPECIAL[ccy]?.[day]?.[1] || (ZONE[ccy] || ZONE.USD)[1];

  // 매매 기록을 일어난 순서로 늘어놓는다. 넣은 순서나 고유번호가 달라도 결과가 같다. start 는 이 기록들 앞에 이미 갖고 있던 수량이다
  // 순서는 순번(seq, 그날의 1 · 2 · 3번째 체결) → 체결 시각(tm, HH:MM 또는 HH:MM:SS) 순으로 정한다. 순번은 그날 기록 모두에, 또는 같은 시각의 기록 모두에 있어야 쓴다
  // 시각이 없거나 같은 시각인데 순번이 없으면 저장한 시각으로 어림한다. 그렇게 해서 가진 것보다 많이 판 순서가 되면 어림한 매수를 앞에, 어림한 매도를 뒤에 둔다
  // 순번과 체결 시각은 그날 기록 전체에서 둘씩 견준다. 하나라도 어긋나면(clashed) 순번을 쓰지 않고 그날을 doubt 에 남긴다. 한쪽에만 초가 있으면 분까지만 견준다
  // 산 것과 판 것의 앞뒤를 어림한 날은 doubt 에 남긴다. 저장 시각과 고유번호는 체결 순서의 증거가 아니다
  function arrange(list, start = 0) {
    const str = v => String(v ?? ''), cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0, sideN = x => x.side === 'buy' ? 0 : 1, days = {}, out = [], doubt = []; let q = start;
    const guess = (a, b) => cmp(str(a.at), str(b.at)) || sideN(a) - sideN(b) || a.px - b.px || a.qty - b.qty || cmp(str(a.id), str(b.id)), both = l => new Set(l.map(sideN)).size > 1;
    const seqOk = l => l.every(x => Number.isFinite(x.seq)) && new Set(l.map(x => x.seq)).size === l.length, bySeq = (a, b) => a.seq - b.seq, secs = x => /^\d\d:\d\d:\d\d/.test(x.tm);
    const clashed = l => { const m = l.filter(x => Number.isFinite(x.seq) && x.tm); return m.some(x => m.some(y => { const k = secs(x) && secs(y) ? 8 : 5; return x.seq < y.seq && x.tm.slice(0, k) > y.tm.slice(0, k); })); };
    const run = l => { let n = q, ok = true; for (const x of l) if (x.side === 'buy') n += x.qty; else { if (x.qty > n + 1e-6) ok = false; n = Math.max(0, n - x.qty); } return { n, ok }; };
    for (const x of list) (days[x.date] = days[x.date] || []).push(x);
    for (const d of Object.keys(days).sort()) {
      const g = days[d].sort(guess), free = g.filter(x => !x.tm), ties = {}; let l, sure = true;
      const odd = clashed(g);
      if (seqOk(g) && !odd) l = [...g].sort(bySeq);                                                     // 그날 기록 모두에 순번이 있고 체결 시각과 어긋나지 않는다
      else {
        for (const x of g) if (x.tm) (ties[x.tm.slice(0, 5)] = ties[x.tm.slice(0, 5)] || []).push(x);
        const loose = new Set(free), split = m => { if (m.length < 2) return m; if (seqOk(m) && !clashed(m)) return m.sort(bySeq); if (both(m)) { sure = false; m.forEach(x => loose.add(x)); } return m; };
        const set = Object.keys(ties).sort().flatMap(k => { const m = ties[k]; if (!m.every(secs)) return split(m); const by = {}; for (const x of m) (by[x.tm.slice(0, 8)] = by[x.tm.slice(0, 8)] || []).push(x); return Object.keys(by).sort().flatMap(z => split(by[z])); });
        l = [...set]; for (const x of free) { let i = 0; l.forEach((y, k) => { if (str(y.at) <= str(x.at)) i = k + 1; }); l.splice(i, 0, x); }
        if (free.length && both(g)) sure = false;
        if (loose.size && !run(l).ok) {
          const tie = set.map((x, i) => ({ x, i, k: x.tm.slice(0, 5) })).sort((a, b) => cmp(a.k, b.k) || (loose.has(a.x) && loose.has(b.x) ? sideN(a.x) - sideN(b.x) : 0) || a.i - b.i).map(z => z.x), m = [...free.filter(x => x.side === 'buy'), ...tie, ...free.filter(x => x.side !== 'buy')]; if (run(m).ok) l = m;
        }
        if (odd && both(g)) sure = false;                                  // 순번과 체결 시각이 서로 어긋난다
      }
      if (!sure) doubt.push(d); q = run(l).n; out.push(...l);
    }
    return { list: out, doubt };
  }
  const order = (list, start) => arrange(list, start).list;

  // h = {date 판단 기준일(그날 종가를 보고 결정), ref 그날 종가, qty, avg, fee 비용 %, at 기록을 저장한 시각, ids 결정에 들어간 거래의 고유번호, what 시험해 볼 매도 가격, snap?}
  //     예전 기록의 {est:false, sellPx}(직접 넣은 가격)도 what 으로 본다
  // t = 시세 {ccy, d, c, l?, o?}. trades = 같은 종목 · 같은 구분의 매매 기록 {id, side, date 거래일, tm 체결 시각(그 시장의 HH:MM 또는 HH:MM:SS), seq 그날의 체결 순번, at 저장 시각, px, qty, fx}
  // opt = {asof 평가 기준일(없으면 시세의 마지막 날), next(날짜) 그 시장의 다음 거래일을 돌려주는 함수(보통 nextOpen. 달력 밖이면 null), fx {d,c} 환율, div [[배당락일, 1주당 금액]] 확정 배당, divWait 같은 꼴의 확인 대기 배당, tax 배당 세율 %}
  // 평가 기준일 뒤의 시세, 저장해 둔 종가와 시가, 매매 기록, 환율, 배당은 쓰지 않는다. 뒤의 매매 기록은 later 에 건수만 센다
  // 확정은 거래소 달력(next)이 있고, 달력의 다음 거래일 시가가 있을 때만이다. 달력 없이 부르면 휴장과 시세 누락을 가릴 수 없어 언제나 임시(noCal)다. 그날 시세가 빠졌으면 뒷날의 시가를 대신 쓰지 않고 임시로 둔다. 5 · 20 · 60 · 120거래일도 달력으로 센다
  // 결정할 때의 수량만 따라간다. 그 뒤에 더 산 수량은 넣지 않고, 일부를 팔면 보유 수량 가운데 판 비율만큼 판 것으로 본다
  // 금액은 종목 통화이고 매수 비용은 없다. 원화로 본 값은 won 에 따로 둔다. 아직 지나지 않은 기간은 값 없이 남은 거래일만 돌려준다
  // snap 에는 결과가 아니라 결정한 날부터의 종가 · 저가와 다음 거래일 시가(o)를 그 날짜(od)와 함께 둔다. 비용이나 매매 기록을 고쳐도 늘 처음부터 다시 계산하기 위해서다
  const splitErr = '액면분할 등으로 과거 가격이 바뀌어 비교할 수 없습니다', far = (a, b) => !(Math.abs(a / b - 1) <= .02), num = v => typeof v === 'number' && v > 0 && v < Infinity;
  function holdSeries(h, T, asof, next) {
    if (!T.d.length || T.d.at(-1) < h.date) return { error: '결정한 날의 시세가 없습니다' };
    if (asof < h.date) return { error: '평가 기준일이 결정한 날보다 앞섭니다' };
    const m = T.d.filter(d => d <= asof).length, t = { d: T.d.slice(0, m), c: T.c.slice(0, m), l: T.l ? T.l.slice(0, m) : T.d.slice(0, m).map(() => null), o: T.o ? T.o.slice(0, m) : [] };
    const at = t.d.indexOf(h.date), s = h.snap, keep = (d, c, l, k, cut) => {
      const o = next && d[1] !== next ? null : k >= 0 && num(t.o[k]) && t.d[k] === d[1] && T.v?.[k] !== 0 ? t.o[k] : s && s.od === d[1] && num(s.o) ? s.o : null;      // 다음 거래일 시가. 저장해 둔 시가는 날짜가 맞을 때만 쓰고, 거래가 없던 날의 시가는 쓰지 않는다
      return { d, c, l: l.map(v => num(v) ? v : null), o, cut: !!cut };
    };
    if (at >= 0) return far(t.c[at], h.ref) ? { error: splitErr } : keep(t.d.slice(at), t.c.slice(at), t.l.slice(at), at + 1);
    if (T.d[0] <= h.date) return { error: '결정한 날의 시세가 없습니다' };
    if (!s) return { error: '결정한 날의 시세가 보관 기간을 지났고 저장해 둔 종가가 없어 확인할 수 없습니다' };
    if (!Array.isArray(s.d) || !Array.isArray(s.c) || s.d.length !== s.c.length || s.d[0] !== h.date || !s.c.every(num) || s.d.some((d, i) => i && !(d > s.d[i - 1]))) return { error: '저장해 둔 종가가 온전하지 않아 다시 계산할 수 없습니다' };
    if (far(s.c[0], h.ref)) return { error: splitErr };
    const n = s.d.filter(d => d <= asof).length, d = s.d.slice(0, n), c = s.c.slice(0, n), l = d.map((_, i) => s.l?.[i] ?? null), k = t.d.indexOf(d.at(-1));
    if (k < 0) return keep(d, c, l, t.d.indexOf(d[1]), t.d.length > 0 || d.at(-1) < asof);           // 저장한 종가와 지금 시세 사이가 비었다. 저장한 날까지만 계산한다
    return far(t.c[k], c.at(-1)) ? { error: splitErr } : keep([...d, ...t.d.slice(k + 1)], [...c, ...t.c.slice(k + 1)], [...l, ...t.l.slice(k + 1)], n > 1 ? t.d.indexOf(d[1]) : k + 1);
  }
  // 판단 기준일 종가보다 앞선 거래인가. 거래일이 먼저이고 저장 시각은 거래일을 바꾸지 못한다.
  // 같은 날이면 결정에 들어간 고유번호, 체결 시각, 저장 시각 순으로 가른다. 체결 시각이 없으면 저장 시각이나 고유번호로 갈랐더라도 실제 순서를 모르는 것이라 표시한다(unsure)
  // 마감 시각과는 초까지 견준다. 16:00:01 은 마감 뒤다. 분까지만 적은 16:00 은 16:00:00 으로 보아 마감 때의 체결로 센다
  // 결정에 들어간 매매의 체결 시각이 마감 뒤로 고쳐졌으면(clash) 저장된 결정은 그대로 두고 알린다. real 을 주면 저장된 결정보다 체결 시각을 먼저 본다
  function sideOf(h, x, ccy, real) {
    if (x.date !== h.date) return { pre: x.date < h.date };
    const timed = /^\d\d:\d\d/.test(x.tm || ''), sec = s => `${s}:00`.slice(0, 8), early = timed && sec(x.tm) <= sec(closeOf(ccy, x.date));
    if (timed && real) return { pre: early };
    if (x.id != null && h.ids?.includes(x.id)) return { pre: true, unsure: !early, clash: timed && !early };
    if (timed) return { pre: early };
    return { pre: !(h.at && (x.at || '') > h.at), unsure: true };
  }
  // 판단 기준일 종가 시점의 보유. 화면에서 보유 결정을 새로 적거나 다시 맞출 때 쓴다. 체결 시각이 있으면 그 시각으로 가른다
  const heldOn = (h, trades, ccy) => { const l = trades.filter(x => sideOf(h, x, ccy, true).pre), p = position(l); return { qty: p.qty, avg: p.avg, ids: l.filter(x => x.id != null && x.date === h.date).map(x => x.id) }; };
  function holdReport(h, t, trades, opt = {}) {
    const f = 1 - (h.fee ?? DEFAULTS.fee) / 100, typed = h.what ?? (h.est === false ? h.sellPx : null);
    if (!(h.qty > 0 && h.avg > 0 && h.ref > 0 && f > 0 && f <= 1) || (h.sellPx != null && !num(h.sellPx)) || (typed != null && !num(typed))) return { error: '기록의 가격이나 수량, 비용이 잘못됐습니다' };
    const seenId = new Set(), twin = trades.find(x => x.id != null && (seenId.has(x.id) || !seenId.add(x.id))); if (twin) return { error: `고유번호가 같은 매매 기록이 둘 있어(${twin.date}) 어느 것이 결정에 들어갔는지 알 수 없습니다. 하나를 지우고 다시 적어주세요` };
    const want = opt.next && t.d.at(-1) >= h.date ? opt.next(h.date) || null : null, next = want ? opt.next : null, S = holdSeries(h, t, opt.asof || t.d.at(-1) || h.date, want); if (S.error) return { error: S.error };
    const { d, c, l } = S, n = d.length, seen = n - 1, asof = d[seen], kept = h; let cls = trades.map(x => ({ x, ...sideOf(h, x, t.ccy) }));
    let pre = position(cls.filter(q => q.pre).map(q => q.x));
    if (!(Math.abs(pre.qty / h.qty - 1) <= 1e-6) || !(Math.abs(pre.avg / h.avg - 1) <= 1e-4)) return { error: '결정하기 전의 매매 기록이 바뀌어 수량이나 평단이 맞지 않습니다', fix: pre.qty > 0 ? { qty: pre.qty, avg: pre.avg } : null, unsure: cls.filter(q => q.unsure).length };
    // 결정에 든 매매의 체결 시각이 마감 뒤로 고쳐졌으면 저장한 결정(kept)은 그대로 두고, 계산은 실제 시각으로 다시 센 수량과 평단으로 한다. 사용자가 확인하기 전까지는 unsure 가 남아 확정하지 않는다
    const moved = cls.filter(q => q.clash).map(q => q.x), clash = moved.length ? { was: kept.qty, avgWas: kept.avg, dates: moved.map(x => `${x.date} ${x.tm}`), ...heldOn(h, trades, t.ccy) } : null;
    if (clash) {
      if (!(clash.qty > 0)) return { error: '체결 시각대로 다시 세면 결정한 때 가진 주식이 없습니다', clash, unsure: cls.filter(q => q.unsure).length };
      cls = trades.map((x, i) => ({ x, ...sideOf(h, x, t.ccy, true), unsure: cls[i].unsure })); pre = position(cls.filter(q => q.pre).map(q => q.x)); h = { ...h, qty: pre.qty, avg: pre.avg };
    }
    const after = arrange(cls.filter(q => !q.pre).map(q => q.x), pre.qty), post = after.list;      // 결정한 뒤의 매매는 그때 갖고 있던 수량에서 이어 간다. 일반 장부와 같은 순서가 된다
    // 매도 가정 가격은 시세에 있는 다음 거래일 시가다. 그날이 오기 전이거나 시가 자료가 없으면 결정한 날 종가로 어림한 임시 결과다
    const noCal = !next, gap = seen >= 1 && want != null && d[1] !== want ? want : null, fixed = !noCal && seen >= 1 && num(S.o), sellPx = fixed ? S.o : h.ref, day1 = d[gap || noCal ? 0 : Math.min(1, seen)];
    const sold = [];                                                       // 판 기록 [{d, x, part 그때까지 남은 것 가운데 판 비율, left 남은 비율}]
    let left = 1, q = pre.qty;
    for (const x of post) {
      if (x.date > asof) break;
      if (x.side === 'buy') { q += x.qty; continue; }
      const u = Math.min(x.qty, q), part = q > 0 ? u / q : 0; q -= u; if (left <= 0) continue;
      const was = left; left *= 1 - part; if (left < 1e-6) left = 0; sold.push({ d: x.date, x, qty: h.qty * was * part, left });
    }
    const leftAt = day => { const s = sold.filter(x => x.d <= day).at(-1); return s ? s.left : 1; }, end = left ? null : sold.at(-1).d;
    // 앞뒤를 알 수 없는 매매. 결정한 날의 것(cls)과, 지금 보유분의 평단이나 남은 비율에 영향을 주는 날(doubt). 다 판 뒤의 날은 영향을 주지 않는다
    const doubt = [...pre.doubt.filter(x => x >= pre.start), ...after.doubt.filter(x => x <= asof && !(end && x > end))], vague = cls.filter(q => q.unsure), unsure = vague.length + doubt.filter(x => !vague.some(q => q.x.date === x)).length;
    // 결정한 뒤의 배당. 다음 거래일이 배당락일이면 그날 시가에 팔아도 배당을 받는다(ex). 결정한 날 종가로 어림할 때는 그 가격에 배당이 들어 있어 더하지 않는다
    // 배당락일 전날까지 들고 있던 수량만큼, 세금을 빼고 배당락일에 받은 것으로 본다
    const tax = 1 - (opt.tax ?? (t.ccy === 'KRW' ? 15.4 : 15)) / 100, paid = (opt.div || []).filter(([x, v]) => x > h.date && x <= asof && num(v)), ex = day1 > h.date ? paid.filter(([x]) => x <= day1).reduce((s, [, v]) => s + h.qty * v * tax, 0) : 0, divs = paid.map(([x, v]) => { const g = sold.filter(q => q.d < x).at(-1); return { d: x, amt: h.qty * (g ? g.left : 1) * v * tax }; }).filter(x => x.amt > 0);
    const rate = opt.fx && t.ccy !== 'KRW' ? day => { let r = null; for (let i = 0; i < opt.fx.d.length && opt.fx.d[i] <= day; i++) if (num(opt.fx.c[i])) r = opt.fx.c[i]; return r; } : t.ccy === 'KRW' ? () => 1 : () => null;
    // 한 통화로 본 결과 묶음. r(날짜, 거래) 는 그 통화로 바꾸는 값이다
    const view = (base, r, px, held = fixed) => {
      const cash = (h.qty * px * f + (held ? ex : 0)) * r(day1);
      // 그날까지의 자산 = 누적 순매도대금 + 받은 배당 + 남은 수량의 평가 금액
      const value = i => sold.reduce((s, x) => x.d <= d[i] ? s + x.qty * x.x.px * f * r(x.d, x.x) : s, 0) + divs.reduce((s, x) => x.d <= d[i] ? s + x.amt * r(x.d) : s, 0) + h.qty * leftAt(d[i]) * c[i] * f * r(d[i]);
      return { base, cash, value, sell: { pnl: cash - base, ret: (cash / base - 1) * 100, cash }, out: i => { const v = value(i); return { d: d[i], c: c[i], move: (c[i] / h.ref - 1) * 100, pnl: v - base, ret: (v / base - 1) * 100, diff: v - cash, gain: (v - cash) / base * 100 }; } };
    };
    // 달력의 거래일(open)과 시세가 있는 날(d)은 다르다. 경과 거래일은 달력으로 세고, 달력에는 있는데 시세가 없는 날을 miss 에 모은다
    const open = []; if (next) for (let q = want; q && q <= asof; q = next(q)) open.push(q);
    const passed = next ? open.length : seen, till = end && end < asof ? end : asof, gone = open.filter(q => q <= till && !d.includes(q)), nthDay = q => next ? open.filter(x => x <= q).length : null, nth = k => { if (!next) return k; let q = h.date; for (let i = 0; q && i < k; i++) q = next(q); return d.indexOf(q); };
    const marksOf = V => { const m = {}; for (const k of HOLD_DAYS) { const i = passed >= k ? nth(k) : -1; m[k] = passed >= k ? i > 0 ? V.out(i) : null : S.cut ? null : { wait: k - passed }; } return m; };
    const base = h.qty * h.avg, V = view(base, () => 1, sellPx), { value } = V, start = h.qty * h.ref * f;
    // 가장 낮았던 종가(low)와 장중 저가(dip), 가장 줄어든 자산(loss), 주가가 평단을 되찾은 날(price), 실제 투자원금을 되찾은 날(back). 다 팔았으면 판 날까지만 본다
    // 앞에 빠진 날이 있으면 처음 되찾은 날은 그 사이일 수도 있다. 확인한 날과 함께 가장 이른 가능성(from)을 남긴다
    // 확인 대기 배당. 정정인지 다른 배당인지 몰라 손익에 넣지 않는다. 그날 갖고 있었으면 결과가 달라질 수 있어 확정하지 않는다
    // 주가가 평단을 되찾은 날(price)은 배당과 상관없다. 투자원금을 되찾은 날(back)은 대기 배당을 모두 받은 것으로 셈했을 때(more) 더 이르면 그날을 from 에 남기고 wait 를 단다. 아직 되찾지 못했는데 대기 배당이 확정되면 되찾은 것이 되는 경우는 maybe 다
    // 대기 배당은 [배당락일, 금액, 묶음, 쪽] 으로 받는다. 묶음이 없으면 서로 독립된 배당이다
    const waits = (opt.divWait || []).filter(([x, v]) => x > h.date && x <= asof && num(v)).map(([x, v, g, alt], k) => ({ d: x, amt: h.qty * (sold.filter(q => q.d < x).at(-1)?.left ?? 1) * v * tax, g: g ?? k, alt })).filter(x => x.amt > 0), waitDiv = waits.length;
    // 한 묶음(g)의 기록은 같은 배당의 앞뒤 기록일 수도, 서로 다른 배당일 수도 있다. only 는 묶음마다 한쪽(alt)만 지급된 것으로 셈한 상한, more 는 모두 지급된 것으로 셈한 상한이다. 한 묶음에 같은 날의 두 금액이 있으면 큰 쪽만 센다
    const cap = (i, key, join) => { const G = {}; for (const x of waits) if (x.d <= d[i]) { const o = G[x.g] ??= {}, k = x[key] ?? ''; o[k] = key === 'd' ? Math.max(o[k] || 0, x.amt) : (o[k] || 0) + x.amt; } return Object.values(G).reduce((s, o) => s + join(Object.values(o)), 0); }, more = i => cap(i, 'd', l => l.reduce((a, b) => a + b, 0)), only = i => cap(i, 'alt', l => Math.max(...l));
    let low = null, dip = null, loss = null, lossUp = null, price = null, back = null, maybe = null, one = null, days = 0, blank = 0; const first = q => { const f = gone.find(x => x < q); return { d: q, days: nthDay(q), ...(f ? { from: f } : {}) }; };
    for (let i = 1; i < n && !(end && d[i] > end); i++) {
      days++; if (!low || c[i] < low.c) low = { d: d[i], c: c[i] }; if (l[i] == null) blank++; else if (!dip || l[i] < dip.l) dip = { d: d[i], l: l[i] };
      const v = (value(i) / start - 1) * 100, up = v + more(i) / start * 100; if (!loss || v < loss.v) loss = { d: d[i], v }; if (!lossUp || up < lossUp.v) lossUp = { d: d[i], v: up }; if (!maybe && value(i) + more(i) >= base * (1 - 1e-9)) maybe = first(d[i]); if (!one && value(i) + only(i) >= base * (1 - 1e-9)) one = d[i];
      if (!price && c[i] >= h.avg * (1 - 1e-9)) price = first(d[i]); if (!back && value(i) >= base * (1 - 1e-9)) back = first(d[i]);
    }
    if (blank) dip = null;                                                 // 저가가 하루라도 빠지면 최저가를 알 수 없다
    // sure 는 매도 가정 가격과 마지막 평가 손익이 확인된 값인가. path 는 그 사이의 시세가 빠짐없이 확인된 값인가, backSure 는 투자원금 회복일(또는 아직 회복 못 했다는 것)까지 확정인가다. 셋은 따로 센다
    const path = !noCal && !S.cut && !unsure && !gone.length;
    if (maybe && (!one || one > maybe.d) && !(back && back.d <= maybe.d)) maybe.both = true;                              // 묶음의 기록이 서로 다른 배당이라 모두 지급될 때만 되는 날이다
    if (back && maybe && maybe.d < back.d) back = { ...back, from: [maybe.d, maybe.from, back.from].filter(Boolean).sort()[0], wait: true, ...(maybe.both ? { both: true } : {}) }; if (back) maybe = null;
    const lossWait = !!loss && Math.min(0, loss.v) - Math.min(0, lossUp.v) < -1e-9;                                    // 대기 배당이 확정되면 자산의 최대 감소 폭이 줄어드는가
    const now = V.out(seen), whole = now.pnl >= -base * 1e-9, got = value(seen) - h.qty * left * c[seen] * f;
    // 원화로 본 결과. 산 날의 환율이 모든 매수 기록에 있어야 한다
    let won = null; const buys = cls.filter(q => q.pre).map(q => q.x);
    if (t.ccy === 'KRW' || (opt.fx && buys.every(x => num(x.fx)) && num(rate(h.date)))) {
      const k = position(buys.map(x => ({ ...x, px: x.px * (t.ccy === 'KRW' ? 1 : x.fx), fx: 1 }))), W = view(h.qty * k.avg, (day, x) => x && num(x.fx) && t.ccy !== 'KRW' ? x.fx : rate(day), sellPx); won = { sell: W.sell, now: W.out(seen), marks: marksOf(W) };
    }
    let what = null; if (typed != null) { const W = view(base, () => 1, typed, true); what = { px: typed, sell: W.sell, now: W.out(seen), marks: marksOf(W) }; }
    return { asof, fixed, sure: fixed && !unsure && !waitDiv, path, divWait: waitDiv, noCal, clash, doubt: [...new Set([...vague.map(q => q.x.date), ...doubt])].sort(), gap, noOpen: seen >= 1 && !fixed, sellPx, sell: V.sell, now, left, end, later: post.filter(x => x.date > asof).length, unsure, days: next ? nthDay(till) : null, seen: days, miss: gone, marks: marksOf(V), cut: S.cut,
      drop: low ? Math.min(0, (low.c / h.ref - 1) * 100) : null, low, dipDrop: dip ? Math.min(0, (dip.l / h.ref - 1) * 100) : null, dip, blank,
      // 결정한 날의 평가 금액에서 자산이 가장 많이 줄었던 비율. 일부 판 돈은 현금으로 남아 있으므로 더 줄지 않는다
      loss: loss ? Math.min(0, loss.v) : null, lossAt: loss && loss.v < 0 ? loss.d : null, price, back, maybe, backSure: path && !back?.from && !maybe, lossWait, div: divs.reduce((s, x) => s + x.amt, 0),
      // state: open 보유 중, back 보유 중이고 원금 이상, loss 다 팔아 손실 확정, done 다 팔았고 원금 이상. need: 남은 수량으로 원금을 되찾는 가격
      state: end ? whole ? 'done' : 'loss' : whole ? 'back' : 'open', need: left ? Math.max(0, base - got) / (h.qty * left * f) : null,
      won, what, snap: { d, c, l, o: S.o, od: S.o == null ? null : d[1] } };
  }

  // ── 시세의 신뢰도 ──  계산마다 쓰는 거래일 수. 이 안에 빠진 날이 있으면 값이 어긋날 수 있다. 빠진 자료를 만들어 채우지는 않는다
  const NEED = [['ma5', '5일선', 5], ['ma20', '20일선', 20], ['vol', '거래량 비교', 21], ['ma60', '60일선', 60], ['ma120', '120일선', 120], ['pivot', '돌파 기준가', 130], ['ma200', '200일선', 200], ['rs', '상대강도', 253]];
  // t = {d, c, v}, open = 그 시장이 열린 날, asof = 평가 기준일. 돌려주는 값: state ok 정상 / warn 일부 계산에 누락 / bad 판단 보류
  function quality(t, open, asof) {
    const now = asof || open.at(-1) || t.d.at(-1), good = new Set(t.d.filter((d, i) => d <= now && t.v[i] > 0 && num(t.c[i]))), own = [...good].sort(), last = own.at(-1) || null, born = t.d[0], cal = open.filter(d => d >= born && d <= now);
    const all = [...new Set([...cal, ...own])].sort(), gone = all.filter(d => !good.has(d)), late = last ? all.filter(d => d > last).length : all.length;
    const items = NEED.map(([k, name, need]) => { const from = own.length >= need ? own.at(-need) : null; return { k, name, need, have: own.length, short: own.length < need, miss: gone.filter(d => !from || d >= from) }; });
    const core = items.filter(q => ['ma5', 'ma20', 'vol', 'ma60'].includes(q.k)), why = [];
    if (late) why.push(`마지막 시세(${last || '없음'}) 뒤로 ${late}거래일이 비었습니다`);
    if (core.some(q => q.short)) why.push(`거래일이 ${own.length}일뿐이라 ${core.filter(q => q.short).map(q => q.name).join(', ')} 계산이 안 됩니다`);
    if (core[0].miss.length && !late) why.push('최근 5거래일 안에 빠진 날이 있습니다');
    const bad = why.length > 0, hurt = items.filter(q => q.miss.length), thin = items.filter(q => q.short && !core.includes(q));
    if (hurt.length && !bad) why.push(`${hurt.map(q => q.name).join(', ')} 계산 기간에 빠진 날이 있습니다`); if (thin.length && !bad) why.push(`거래일이 모자라 ${thin.map(q => q.name).join(', ')} 계산이 안 됩니다`);
    return { state: bad ? 'bad' : why.length ? 'warn' : 'ok', why, last, late, miss: gone, items };
  }
  // 여러 기록의 통계. 확정과 임시를 섞지 않고, 체결 순서를 알 수 없는 매매가 낀 기록은 임시로 센다. 계산하지 못한 기록은 건수만 센다. gain 은 매도대금을 현금으로 둔 것과의 차이를 산 금액으로 나눈 %다
  function holdStats(list) {
    const ok = list.filter(r => !r.error), part = L => Object.fromEntries(HOLD_DAYS.map(k => { const g = L.map(r => r.marks[k]).filter(m => m && !m.wait).map(m => m.gain); return [k, { n: g.length, better: g.filter(v => v > 0).length, avg: g.length ? g.reduce((s, v) => s + v, 0) / g.length : null }]; }));
    const F = ok.filter(r => r.sure), T = ok.filter(r => !r.sure); 
    // 원금을 되찾은 기간. 회복일이 확인된 것(n)만 평균 내고, 중간 시세가 비어 회복일이나 회복 여부를 모르는 것(vague)은 건수만 센다. 되찾기 전에 빈 날이 없으면 그 뒤에 비어도 회복일은 확실하다
    // 확인 대기 배당은 회복일을 앞당길 수 있을 때만(back.from, maybe) 뺀다
    const known = r => !r.noCal && !r.cut && !r.unsure && (r.back ? !r.back.from : !r.miss.length && !r.maybe), K = ok.filter(known), B = K.filter(r => r.back);
    return { fixed: { n: F.length, marks: part(F) }, temp: { n: T.length, marks: part(T) }, bad: list.length - ok.length, back: { n: B.length, days: B.length ? B.reduce((s, r) => s + r.back.days, 0) / B.length : null, open: K.length - B.length, vague: ok.length - K.length } };
  }

  root.Engine = { DEFAULTS, VARIANTS, MIN, HOLD_DAYS, checkMin, minBuy, sma, indicators, checks, trendOk, entryOk, bands, gateMap, runOne, backtest, position, lossLevel, tradeDay, closeOf, SPECIAL, CAL, OFF, isOpen, nextOpen, order, arrange, heldOn, holdReport, holdStats, quality };
})(typeof window !== 'undefined' ? window : globalThis);
