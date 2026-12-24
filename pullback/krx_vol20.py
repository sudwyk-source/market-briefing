#!/usr/bin/env python3
"""거래량 규칙 판 6 의 독립 검증에 쓸 자료를 받는다. 방법은 VOL20.md 에 미리 적었다.

거래량만 적는다. 가격은 남기지 않는다. 결과는 data/history/VOL20.json 에만 적고 다른 자료는 고치지 않는다. 로그인이나 키가 필요한 곳은 받지 못했다고 적는다
고른 종목은 VOL20.json 의 pick 에 남고, 한 번 고르면 다시 고르지 않는다
"""
import datetime as dt, json, os, re, sys, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "pullback")]
import requests  # noqa: E402
import krx_source as S  # noqa: E402
from krx_check import naver  # noqa: E402
from krx_third import ask, krx, stockanalysis  # noqa: E402

OUT = os.path.join(ROOT, "data", "history", "VOL20.json")
A, TO, SKIP, RANKS = "2024-01-02", "2026-12-23", {"000660", "005930"}, range(51, 147, 5)


def ranking():
    """코스피 시가총액 순위. [[코드, 이름, 종류]]"""
    out = []
    for p in range(1, 9):
        l = ask("https://m.stock.naver.com/api/stocks/marketValue/KOSPI", params={"page": p, "pageSize": 100}).json()["stocks"]
        out += [[x["itemCode"], x["stockName"], x.get("stockEndType")] for x in l]
        if len([x for x in out if x[2] == "stock" and x[0] not in SKIP]) >= max(RANKS):
            return out
        time.sleep(.5)
    raise RuntimeError("순위가 모자람")


def choose(rank):
    l = [x for x in rank if x[2] == "stock" and x[0] not in SKIP]
    return [{"rank": r, "code": l[r - 1][0], "name": l[r - 1][1]} for r in RANKS]


def splits(code):
    t = lambda d: int(dt.datetime.fromisoformat(d + "T00:00:00+00:00").timestamp())
    x = ask(f"https://query1.finance.yahoo.com/v8/finance/chart/{code}.KS", params={"period1": t(A), "period2": t(TO), "interval": "1d", "events": "split"}).json()["chart"]["result"][0]
    return {dt.datetime.fromtimestamp(v["date"] + 9 * 3600, dt.timezone.utc).strftime("%Y-%m-%d"): v["splitRatio"] for v in ((x.get("events") or {}).get("splits") or {}).values()}


def tryit(o, k, f, n=2):
    for i in range(n):
        try:
            o[k] = f()
            return
        except Exception as e:
            o[k + "Err"] = f"{type(e).__name__} {str(e)[:160]}"
            time.sleep(3)


def main():
    old = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {}
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    if not old.get("pick"):
        r = ranking()
        old = {"pickAt": now, "from": A, "to": TO, "rank": r, "pick": choose(r)}
    S.A, S.TO, d = A, TO, old
    d["at"], d["data"] = now, {}
    vol = lambda g: {x: v[4] for x, v in sorted(g.items()) if A <= x <= TO}
    for p in d["pick"]:
        c, o = p["code"], {}
        tryit(o, "naver", lambda: vol(naver(c, A, TO)))
        tryit(o, "daum", lambda: vol(S.daum(c)))
        tryit(o, "yahoo", lambda: vol(S.yahoo(c)))
        tryit(o, "sa", lambda: {x: v[0] for x, v in sorted(stockanalysis(c, A, TO).items()) if x <= TO})
        tryit(o, "split", lambda: splits(c))
        if p is d["pick"][0]:
            tryit(d, "krx", lambda: krx(c, A, TO), 1)      # 로그인 없이 되는지 한 번만 본다
        for k in ("naver", "daum", "yahoo", "sa", "split"):
            if k in o:
                o.pop(k + "Err", None)
        d["data"][c] = o
        print(p["rank"], c, p["name"], {k: len(v) if isinstance(v, dict) else v for k, v in o.items()})
        time.sleep(1.5)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(d, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
