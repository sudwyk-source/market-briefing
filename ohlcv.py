#!/usr/bin/env python3
"""관심종목 일봉 OHLCV를 모아 data/ohlcv.json 으로 저장한다.

collect.py 의 시세 수집과 같은 출처(야후 차트 API, 실패 시 stooq)를 쓴다.
미너비니 추세 판정에는 200일 이동평균과 52주 고저가 필요하므로
거래일 400개(약 19개월)를 남긴다.

종목마다 d · h · l · c · v 에 더해 시가 o, 배당 div {배당락일: 1주당 금액}, 장중에 수집했으면
아직 확정되지 않은 가격 live {d, px, at} 를 담는다. 파일 끝의 fx 는 원/달러 환율 {d, c} 이다.
시가를 받지 못한 날은 null 로 둔다. 다른 값으로 채우지 않는다.

받은 자료를 나중에 확인할 수 있게 종목마다 아래도 함께 담는다.
  got    그 종목을 받은 시각 (UTC)
  pxAt   야후가 알려준 정규장 마지막 가격의 기록 시각 (UTC)
  fill   {날짜: {px, at}}. 종가 칸이 비어 정규장 마지막 가격으로 보완한 날. 원본 종가와 구분한다
  novol  거래량을 받지 못한 날. v 에는 0 으로 들어 있다
  split  {날짜: 몇 대 1}. 액면분할 기록. 출처가 주지 않으면 null
  born   첫 거래일
  chk    국내 종목만. 다른 출처(다음 금융)의 같은 날 봉 {src, got, rows: {날짜: [시가, 고가, 저가, 종가, 거래량]}}. 견주는 데만 쓰고 위의 값은 바꾸지 않는다. 받지 못하면 {src, got, err}
파일 끝의 want 는 받으려고 한 종목과 통화다. 받지 못한 종목이 어느 시장 것인지 알 수 있다.

결과 파일은 raw.githubusercontent.com 으로 공개된다.
아티팩트 페이지는 외부 주소에 접속할 수 없으므로(CSP),
예약 작업이 이 파일을 받아 스캐너의 저장소로 옮긴다.
"""
import json, os, sys, time, datetime as dt
from zoneinfo import ZoneInfo
import requests
import market_days as M

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"}
KEEP = 400          # 남길 거래일 수
BENCH = "SPY"       # 상대강도 기준

# (야후 심볼, 문서 id, 표시 이름, 통화, 섹터)
# 한국 종목은 .KS 를 붙여야 야후가 알아듣고, 가격이 원화로 나온다.
WATCH = [
    ("SPYM",      "SPYM",   "SPYM",       "USD", "지수"),
    ("QQQM",      "QQQM",   "QQQM",       "USD", "지수"),
    ("SOXX",      "SOXX",   "SOXX",       "USD", "지수"),
    ("SPY",       "SPY",    "SPY",        "USD", "지수"),       # 상대강도 기준
    ("GLD",       "GLD",    "GLD",        "USD", "현금 · 금"),
    ("TQQQ",      "TQQQ",   "TQQQ",       "USD", "레버리지"),
    ("SOXL",      "SOXL",   "SOXL",       "USD", "레버리지"),
    ("NVDA",      "NVDA",   "엔비디아",     "USD", "반도체"),
    ("AVGO",      "AVGO",   "브로드컴",     "USD", "반도체"),
    ("MU",        "MU",     "마이크론",     "USD", "반도체"),
    ("SNDK",      "SNDK",   "샌디스크",     "USD", "반도체"),
    ("TSM",       "TSM",    "TSMC",       "USD", "반도체"),
    ("MRVL",      "MRVL",   "마벨",        "USD", "반도체"),
    ("000660.KS", "000660", "SK하이닉스",   "KRW", "반도체"),
    ("005930.KS", "005930", "삼성전자",     "KRW", "반도체"),
    ("MSFT",      "MSFT",   "마이크로소프트", "USD", "빅테크 · SW"),
    ("GOOG",      "GOOG",   "알파벳",      "USD", "빅테크 · SW"),
    ("AMZN",      "AMZN",   "아마존",      "USD", "빅테크 · SW"),
    ("AAPL",      "AAPL",   "애플",        "USD", "빅테크 · SW"),
    ("ORCL",      "ORCL",   "오라클",      "USD", "빅테크 · SW"),
    ("PLTR",      "PLTR",   "팔란티어",     "USD", "빅테크 · SW"),
    ("ANT",       "ANT",    "엔트로픽",     "USD", "빅테크 · SW"),
    ("ANET",      "ANET",   "아리스타",     "USD", "네트워크 · 광통신"),
    ("LITE",      "LITE",   "루멘텀",      "USD", "네트워크 · 광통신"),
    ("COHR",      "COHR",   "코히런트",     "USD", "네트워크 · 광통신"),
    ("AAOI",      "AAOI",   "AAOI",       "USD", "네트워크 · 광통신"),
    ("BE",        "BE",     "블룸에너지",   "USD", "전력 · 원자력"),
    ("GEV",       "GEV",    "GE버노바",    "USD", "전력 · 원자력"),
    ("ETN",       "ETN",    "이튼",        "USD", "전력 · 원자력"),
    ("OKLO",      "OKLO",   "오클로",      "USD", "전력 · 원자력"),
    ("SPCX",      "SPCX",   "스페이스X",    "USD", "우주"),
    ("ASTS",      "ASTS",   "AST스페이스모바일", "USD", "우주"),
    ("RKLB",      "RKLB",   "로켓랩",      "USD", "우주"),
    ("HOOD",      "HOOD",   "로빈후드",     "USD", "금융"),
    ("TSLA",      "TSLA",   "테슬라",      "USD", "자동차"),
    ("LLY",       "LLY",    "일라이 릴리",  "USD", "방어주"),
    ("KO",        "KO",     "코카콜라",     "USD", "방어주"),
]


def watchlist():
    """Actions Secret WATCHLIST 에 "AAA,BBB" 를 넣으면 그 목록으로 대체한다
    (미국 종목만, 표시 이름 없이). 비어 있으면 위 WATCH 를 쓴다."""
    env = os.environ.get("WATCHLIST", "").strip()
    if env:
        wl = [(t.strip().upper(), t.strip().upper(), t.strip().upper(), "USD", "")
              for t in env.split(",") if t.strip()]
        if BENCH not in [w[1] for w in wl]:
            wl.append((BENCH, BENCH, BENCH, "USD", "지수"))
        return wl
    return list(WATCH)


def get(url, **kw):
    kw.setdefault("timeout", 30)
    kw.setdefault("headers", UA)
    return requests.get(url, **kw)


def r2(x):
    """가격은 소수 2자리면 충분하다. 1달러 미만만 4자리."""
    if x is None:
        return None
    return round(float(x), 2 if abs(float(x)) >= 1 else 4)


def utc(t):
    return None if t is None else dt.datetime.fromtimestamp(t, dt.timezone.utc).isoformat(timespec="seconds")


def last_price(meta, day, high, low):
    """야후는 마감 뒤 몇 시간 동안 마지막 일봉의 종가 칸만 비워 둔다. 그동안 정규장 마지막 가격은 따로 준다.
    그 가격의 기록 시각이 그날의 마감 시각과 맞고(조기 폐장 · 지연 마감 포함) 고가와 저가 사이일 때만 종가로 쓴다.
    장중이나 시간외 가격, 기록 시각이나 마감 시각을 모르는 가격은 쓰지 않는다."""
    px, at = meta.get("regularMarketPrice"), meta.get("regularMarketTime")
    ccy = next((c for c, z in M.ZONE.items() if z == meta.get("exchangeTimezoneName")), None)
    if not px or not at or not ccy or not M.within(px, low, high):
        return None
    return px if M.at_close(ccy, dt.date.fromisoformat(day), dt.datetime.fromtimestamp(at, dt.timezone.utc)) else None


def ohlcv_yahoo(sym):
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/"
           f"{sym}?range=2y&interval=1d&events=div%2Csplit")
    r = get(url)
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    res = r.json()["chart"]["result"][0]
    ts = res["timestamp"]
    q = res["indicators"]["quote"][0]
    meta, rows, fill, novol = res.get("meta") or {}, [], {}, []
    for i, t in enumerate(ts):
        o = (q.get("open") or [None] * len(ts))[i]
        h, l, c, v = q["high"][i], q["low"][i], q["close"][i], q["volume"][i]
        d = dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%d")
        if c is None and i == len(ts) - 1 and h and l:
            c = last_price(meta, d, h, l)
            if c is not None:
                fill[d] = {"px": r2(c), "at": utc(meta["regularMarketTime"])}
        if c is None or h is None or l is None:
            if i >= len(ts) - 3:
                print(f"빈 봉 {sym} {d} 고 {h} 저 {l} 종 {c}")
            continue                      # 거래 정지일 등 빈 칸은 버린다
        if v is None:
            novol.append(d)
        rows.append((d, r2(h), r2(l), r2(c), int(v or 0), r2(o) if o and o > 0 else None))
    if len(rows) < 15:
        raise RuntimeError(f"too few rows: {len(rows)}")
    print(f"야후 {sym} 봉 {len(ts)}개, 마지막 봉 {utc(ts[-1])}, 정규장 마지막 가격 {meta.get('regularMarketPrice')}, 기록 시각 {utc(meta.get('regularMarketTime'))}{', 종가 보완 ' + str(fill) if fill else ''}")
    ev, day = res.get("events") or {}, lambda e: dt.datetime.fromtimestamp(int(e["date"]), dt.timezone.utc).strftime("%Y-%m-%d")
    div = {day(e): round(float(e["amount"]), 6) for e in (ev.get("dividends") or {}).values()}
    split = {day(e): round(e["numerator"] / e["denominator"], 6) for e in (ev.get("splits") or {}).values() if e.get("numerator") and e.get("denominator")}
    born = meta.get("firstTradeDate")
    return rows, {"div": dict(sorted(div.items())), "at": meta.get("regularMarketTime"), "fill": fill, "novol": novol,
                  "split": dict(sorted(split.items())), "born": utc(born)[:10] if born else None}


def ohlcv_stooq(sym):
    s = sym.lower().replace("^", "").replace("-", ".")
    r = get(f"https://stooq.com/q/d/l/?s={s}.us&i=d")
    lines = [l for l in r.text.strip().split("\n") if l and l[0].isdigit()]
    if len(lines) < 15:
        raise RuntimeError("stooq empty")
    rows = []
    for l in lines:
        p = l.split(",")                 # Date,Open,High,Low,Close,Volume
        if len(p) < 6:
            continue
        try:
            rows.append((p[0], r2(p[2]), r2(p[3]), r2(p[4]), int(float(p[5])), r2(p[1])))
        except ValueError:
            continue
    # stooq 는 배당과 분할, 가격의 기록 시각을 주지 않는다. 없음(0)이 아니라 모름이다
    return rows, {"div": None, "at": None, "fill": {}, "novol": [], "split": None, "born": None}


def second_krw(sym, first):
    """국내 종목의 두 번째 출처. first 날짜까지의 일봉을 받는다. 거래량은 세는 기준이 다르다(다음이 늘 적다)"""
    code, out = sym.split(".")[0], {}
    for p in range(1, 9):
        r = get(f"https://finance.daum.net/api/quote/A{code}/days", timeout=12, params={"symbolCode": f"A{code}", "page": p, "perPage": 100, "pagination": "true"},
                headers={**UA, "Referer": f"https://finance.daum.net/quotes/A{code}"})
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}")
        rows = r.json().get("data") or []
        for x in rows:
            out[x["date"][:10]] = [x.get(k) for k in ("openingPrice", "highPrice", "lowPrice", "tradePrice", "accTradeVolume")]
        if not rows or min(out) <= first:
            break
        time.sleep(0.2)
    if not out:
        raise RuntimeError("빈 응답")
    return dict(sorted((d, v) for d, v in out.items() if d >= first))


def second(sym, ccy, rows):
    """다른 출처의 봉. 실패해도 수집은 계속하고 까닭만 남긴다"""
    if ccy != "KRW" or not rows:
        return {}
    why = ""
    for _ in range(2):
        try:
            got, last = second_krw(sym, rows[0][0]), rows[-1][0]
            return {"chk": {"src": "daum", "got": utc(time.time()), "rows": {d: v for d, v in got.items() if d <= last}}}
        except Exception as e:
            why = f"{type(e).__name__} {str(e)[:80]}"
            time.sleep(1)
    print(f"대조 자료 없음 {sym} {why}", file=sys.stderr)
    return {"chk": {"src": "daum", "got": utc(time.time()), "err": why}}


def fx_yahoo():
    """원/달러 환율. 봉의 종가가 실제로는 앞 평일 끝의 값이라 history.py 와 같은 규칙으로 옮긴다."""
    from pullback.history import unlag
    r = get("https://query1.finance.yahoo.com/v8/finance/chart/KRW=X?range=2y&interval=1d")
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    res, tz = r.json()["chart"]["result"][0], ZoneInfo("Europe/London")
    q, today, raw = res["indicators"]["quote"][0], dt.datetime.now(tz).strftime("%Y-%m-%d"), {}
    for t, o, c in zip(res["timestamp"], q["open"], q["close"]):
        d = dt.datetime.fromtimestamp(t, tz).strftime("%Y-%m-%d")
        x = o if d == today else c              # 진행 중인 봉의 종가는 지금 값이다. 봉이 시작한 값(앞 평일 끝의 값)만 쓴다
        if x and x > 0 and d <= today and d not in raw:
            raw[d] = round(float(x), 2)
    d, c = unlag(list(raw), list(raw.values()))
    return {"d": d[-KEEP:], "c": c[-KEEP:], "got": utc(time.time())}


def drop_partial(rows, ccy, at=None):
    """장이 아직 안 끝났거나 마감이 확인되지 않은 당일 봉은 버린다.

    야후는 장중에도 그날 봉을 내주는데, 종가도 거래량도 미완성이다.
    그걸 그대로 쓰면 돌파 판정과 거래량 배수가 어긋난다.
    at 은 정규장 마지막 가격의 기록 시각이다. 그날의 마감 시각(조기 폐장 · 지연 마감 포함)보다 앞서거나 모르면 확정으로 보지 않는다.
    """
    if not rows:
        return rows
    now = dt.datetime.now(ZoneInfo(M.ZONE[ccy]))
    if rows[-1][0] != now.strftime("%Y-%m-%d"):
        return rows
    h = M.hours(ccy, now.date())
    done = h and now >= h[1] and at is not None and at >= h[1].timestamp()
    return rows if done else rows[:-1]


def fetch(sym):
    last = None
    for fn in (ohlcv_yahoo, ohlcv_stooq):
        try:
            rows, more = fn(sym)
            if rows:
                return rows[-KEEP - 1:], more, fn.__name__      # 아직 끝나지 않은 오늘 봉을 버려도 400일이 남게 하나 더 준다
        except Exception as e:
            last = e
    raise RuntimeError(f"{sym}: {type(last).__name__} {str(last)[:80]}")


def main():
    out = {"generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
           "keep": KEEP, "bench": BENCH, "tickers": {}, "failed": [],
           "want": {w[1]: w[3] for w in watchlist()}}
    for sym, doc_id, name, ccy, sector in watchlist():
        try:
            got, more, src = fetch(sym)
            done, now = drop_partial(got, ccy, more["at"]), utc(time.time())
            rows = done[-KEEP:]
            cut = lambda m: None if m is None else {d: a for d, a in m.items() if rows[0][0] <= d <= rows[-1][0]}
            out["tickers"][doc_id] = {
                "sym": sym, "name": name, "ccy": ccy, "sector": sector,
                "src": src.replace("ohlcv_", ""),
                "d": [r[0] for r in rows],
                "h": [r[1] for r in rows],
                "l": [r[2] for r in rows],
                "c": [r[3] for r in rows],
                "v": [r[4] for r in rows],
                "o": [r[5] for r in rows],
                "div": None if more["div"] is None else {d: a for d, a in more["div"].items() if d >= rows[0][0]},
                "split": None if more["split"] is None else {d: a for d, a in more["split"].items() if d >= rows[0][0]},
                "fill": cut(more["fill"]), "novol": [d for d in more["novol"] if rows[0][0] <= d <= rows[-1][0]],
                "got": now, "pxAt": utc(more["at"]), "born": more["born"], **second(sym, ccy, rows),
            }
            if len(done) < len(got):            # 장이 열려 있어 버린 봉. 확정 종가와 섞지 않는다
                out["tickers"][doc_id]["live"] = {"d": got[-1][0], "px": got[-1][3], "at": more["at"]}
            print(f"ok   {doc_id:8s} {len(rows):4d}d  {rows[-1][0]}  {ccy}  {sector}  {src}")
        except Exception as e:
            out["failed"].append(doc_id)
            print(f"FAIL {doc_id:8s} {e}", file=sys.stderr)
        time.sleep(0.2)

    try:
        out["fx"] = fx_yahoo()
        print(f"ok   KRW=X    {len(out['fx']['d']):4d}d  {out['fx']['d'][-1]}")
    except Exception as e:
        out["fx"] = None
        print(f"FAIL KRW=X    {type(e).__name__} {str(e)[:80]}", file=sys.stderr)

    days = [t["d"][-1] for t in out["tickers"].values() if t["d"]]
    out["tradingDay"] = max(days) if days else None

    if len(out["tickers"]) < 3:
        print("수집된 종목이 너무 적어 파일을 쓰지 않는다", file=sys.stderr)
        return 1

    path = os.environ.get("OUT") or "data/ohlcv.json"
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    size = os.path.getsize(path)
    print(f"\n{path}  {size/1024:.0f}KB  "
          f"{len(out['tickers'])}종목  거래일 {out['tradingDay']}  실패 {out['failed']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
