#!/usr/bin/env python3
"""python3 pullback/history_test.py - 다시 수집해도 손으로 넣은 자료가 남는지 본다. 인터넷에 접속하지 않는다."""
import datetime as dt, json, os, sys, tempfile, types
sys.modules.setdefault("requests", types.ModuleType("requests"))       # 접속하지 않으므로 없어도 된다
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import history as H  # noqa: E402

DAYS = [d for d in (dt.date(2020, 3, 2) + dt.timedelta(i) for i in range(60)) if d.weekday() < 5]


def reply(price, tz="America/New_York", hour=14):
    n = len(DAYS)
    return {"meta": {"dataGranularity": "1d", "exchangeTimezoneName": tz},
            "timestamp": [int(dt.datetime(d.year, d.month, d.day, hour, tzinfo=dt.timezone.utc).timestamp()) for d in DAYS],
            "indicators": {"quote": [{k: [price] * n for k in ("open", "high", "low", "close")} | {"volume": [100] * n}]},
            "events": {"dividends": {"1": {"date": int(dt.datetime(2020, 3, 30, hour, tzinfo=dt.timezone.utc).timestamp()), "amount": .5}}}}


def collect(price, broken=()):
    def yahoo(sym, tries=3, query=None):
        if sym in broken or query:
            raise RuntimeError("HTTP 404")
        return reply(1200 + price, "Europe/London", 0) if sym == "KRW=X" else reply(price)
    H.yahoo, H.ecb = yahoo, lambda: {}
    return H.main()


def load(name):
    with open(os.path.join(H.OUT, name), encoding="utf-8") as f:
        return json.load(f)


H.WATCH, H.EXTRA, H.time.sleep = [("SPY", "SPY", "SPY", "USD", "지수"), ("AAA", "AAA", "AAA", "USD", "x")], [], lambda s: None
sys.stderr = open(os.devnull, "w")
sys.stdout, out = sys.stderr, sys.stdout
with tempfile.TemporaryDirectory() as H.OUT:
    collect(10)
    pay = {"src": {"AAA": "공시"}, "pay": {"AAA": {"2020-03-30": "2020-04-15"}}}
    end = {"src": {"AAA": "공시"}, "end": {"AAA": {"d": "2020-06-01", "px": 12.5}}}
    H.write(os.path.join(H.OUT, "PAYDATES.json"), pay)
    H.write(os.path.join(H.OUT, "ENDS.json"), end)

    assert collect(11) == 0                                             # 추가 시험 12
    assert load("AAA.json")["c"][0] == 11, "시세가 갱신되지 않았다"
    assert load("PAYDATES.json") == pay and load("ENDS.json") == end
    assert load("AAA.json")["div"] == {"2020-03-30": .5}

    assert collect(12, broken=("AAA",)) == 1                            # 상장폐지되어 더 받을 수 없는 종목
    index = load("index.json")
    assert "AAA" in index["failed"] and index["tickers"]["AAA"]["stale"] and index["tickers"]["AAA"]["n"] == len(DAYS)
    assert load("AAA.json")["c"][0] == 11 and load("SPY.json")["c"][0] == 12
    assert load("PAYDATES.json") == pay and load("ENDS.json") == end
    assert collect(13, broken=("AAA",)) == 1 and load("index.json")["tickers"]["AAA"]["stale"]      # 거듭 실패해도 남는다
    assert collect(14) == 0 and "stale" not in load("index.json")["tickers"]["AAA"]
print("수집 시험 통과: 지급일과 상장폐지 정보 보존, 실패한 종목 유지", file=out)
