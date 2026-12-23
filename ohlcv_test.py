# python3 ohlcv_test.py      ohlcv.py 가 시가 · 배당 · 환율 · 장중 가격을 옳게 나누어 담는지 확인한다. 인터넷에 접속하지 않는다
import datetime as dt, json, os, sys, tempfile, types
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ohlcv as O  # noqa: E402

now = dt.datetime.now(dt.timezone.utc)
DAYS = [now - dt.timedelta(days=i) for i in range(39, -1, -1)]
at = lambda d, h: int(d.replace(hour=h, minute=0, second=0, microsecond=0).timestamp())
stamp = [at(d, 14) for d in DAYS]
n = len(DAYS)


def reply(url, **kw):
    fx = "KRW=X" in url
    q = {"open": [10.5 + i for i in range(n)], "high": [12. + i for i in range(n)], "low": [9. + i for i in range(n)],
         "close": [11. + i for i in range(n)], "volume": [100] * n}
    if not fx:
        q["open"][3] = None                       # 시가만 빠진 날
    r = {"timestamp": [at(d, 12) for d in DAYS] if fx else stamp, "indicators": {"quote": [q]}, "meta": {"regularMarketTime": 777},
         "events": {"dividends": {"x": {"date": stamp[5], "amount": .25}}}}
    return types.SimpleNamespace(status_code=200, json=lambda: {"chart": {"result": [r]}})


O.get, O.time.sleep, O.WATCH = reply, lambda s: None, [w for w in O.WATCH if w[1] in ("SPY", "KO", "005930")]
os.environ.pop("WATCHLIST", None)
real = O.drop_partial
for partial in (False, True):
    O.drop_partial = (lambda rows, ccy: rows[:-1]) if partial else (lambda rows, ccy: rows)
    with tempfile.TemporaryDirectory() as tmp:
        os.environ["OUT"] = os.path.join(tmp, "x", "p.json")
        assert O.main() == 0
        out = json.load(open(os.environ["OUT"], encoding="utf-8"))
    t, m = out["tickers"]["KO"], n - partial
    assert {len(t[k]) for k in "dohlcv"} == {m} and t["o"][0] == 10.5 and t["o"][3] is None and t["c"][3] == 14
    assert t["div"] == {t["d"][5]: .25}
    assert ("live" in t) == partial
    if partial:
        assert t["live"] == {"d": DAYS[-1].strftime("%Y-%m-%d"), "px": 11. + n - 1, "at": 777} and t["d"][-1] < t["live"]["d"]
    # 오늘 봉은 시작 값(시가)을 앞 평일의 환율로 쓴다. 진행 중인 종가는 쓰지 않는다
    if DAYS[-1].weekday() < 5:
        assert out["fx"]["c"][-1] == 10.5 + n - 1 and out["fx"]["d"][-1] < DAYS[-1].strftime("%Y-%m-%d")
    assert out["failed"] == [] and set(out) == {"generated", "keep", "bench", "tickers", "failed", "fx", "tradingDay"}
print("일봉 수집 시험 통과: 시가, 배당, 환율, 장중 가격")
