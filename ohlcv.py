#!/usr/bin/env python3
"""관심종목 일봉 OHLCV를 모아 data/ohlcv.json 으로 저장한다.

collect.py 의 시세 수집과 같은 출처(야후 차트 API, 실패 시 stooq)를 쓴다.
미너비니 추세 판정에는 200일 이동평균과 52주 고저가 필요하므로
거래일 400개(약 19개월)를 남긴다.

결과 파일은 raw.githubusercontent.com 으로 공개된다.
아티팩트 페이지는 외부 주소에 접속할 수 없으므로(CSP),
예약 작업이 이 파일을 받아 스캐너의 저장소로 옮긴다.
"""
import json, os, sys, time, datetime as dt
import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"}
KEEP = 400          # 남길 거래일 수
BENCH = "SPY"       # 상대강도 기준

DEFAULT_WATCHLIST = ["NVDA", "AVGO", "ARM", "MRVL", "TSM", "MU", "SNDK",
                     "GOOG", "AMZN", "ORCL", "TSLA", "LITE", "AAOI",
                     "ETN", "BE", "GEV", "SOXX", "SPYM", "QQQM", "AIPO",
                     "LLY", "KO", "O"]


def watchlist():
    env = os.environ.get("WATCHLIST", "").strip()
    wl = [t.strip().upper() for t in env.split(",") if t.strip()] or list(DEFAULT_WATCHLIST)
    if BENCH not in wl:
        wl.append(BENCH)
    return wl


def get(url, **kw):
    kw.setdefault("timeout", 30)
    kw.setdefault("headers", UA)
    return requests.get(url, **kw)


def r2(x):
    """가격은 소수 2자리면 충분하다. 1달러 미만만 4자리."""
    if x is None:
        return None
    return round(float(x), 2 if abs(float(x)) >= 1 else 4)


def ohlcv_yahoo(sym):
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/"
           f"{sym}?range=2y&interval=1d")
    r = get(url)
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    res = r.json()["chart"]["result"][0]
    ts = res["timestamp"]
    q = res["indicators"]["quote"][0]
    rows = []
    for i, t in enumerate(ts):
        h, l, c, v = q["high"][i], q["low"][i], q["close"][i], q["volume"][i]
        if c is None or h is None or l is None:
            continue                      # 거래 정지일 등 빈 칸은 버린다
        d = dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%d")
        rows.append((d, r2(h), r2(l), r2(c), int(v or 0)))
    if len(rows) < 60:
        raise RuntimeError(f"too few rows: {len(rows)}")
    return rows


def ohlcv_stooq(sym):
    s = sym.lower().replace("^", "").replace("-", ".")
    r = get(f"https://stooq.com/q/d/l/?s={s}.us&i=d")
    lines = [l for l in r.text.strip().split("\n") if l and l[0].isdigit()]
    if len(lines) < 60:
        raise RuntimeError("stooq empty")
    rows = []
    for l in lines:
        p = l.split(",")                 # Date,Open,High,Low,Close,Volume
        if len(p) < 6:
            continue
        try:
            rows.append((p[0], r2(p[2]), r2(p[3]), r2(p[4]), int(float(p[5]))))
        except ValueError:
            continue
    return rows


def fetch(sym):
    last = None
    for fn in (ohlcv_yahoo, ohlcv_stooq):
        try:
            rows = fn(sym)
            if rows:
                return rows[-KEEP:], fn.__name__
        except Exception as e:
            last = e
    raise RuntimeError(f"{sym}: {type(last).__name__} {str(last)[:80]}")


def main():
    out = {"generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
           "keep": KEEP, "bench": BENCH, "tickers": {}, "failed": []}
    for sym in watchlist():
        try:
            rows, src = fetch(sym)
            out["tickers"][sym] = {
                "src": src.replace("ohlcv_", ""),
                "d": [r[0] for r in rows],
                "h": [r[1] for r in rows],
                "l": [r[2] for r in rows],
                "c": [r[3] for r in rows],
                "v": [r[4] for r in rows],
            }
            print(f"ok   {sym:6s} {len(rows):4d}d  {rows[-1][0]}  {src}")
        except Exception as e:
            out["failed"].append(sym)
            print(f"FAIL {sym:6s} {e}", file=sys.stderr)
        time.sleep(0.2)

    days = [t["d"][-1] for t in out["tickers"].values() if t["d"]]
    out["tradingDay"] = max(days) if days else None

    if len(out["tickers"]) < 3:
        print("수집된 종목이 너무 적어 파일을 쓰지 않는다", file=sys.stderr)
        return 1

    os.makedirs("data", exist_ok=True)
    with open("data/ohlcv.json", "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    size = os.path.getsize("data/ohlcv.json")
    print(f"\ndata/ohlcv.json  {size/1024:.0f}KB  "
          f"{len(out['tickers'])}종목  거래일 {out['tradingDay']}  실패 {out['failed']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
