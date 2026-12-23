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
# 마감 뒤 종가 칸만 빈 마지막 봉. 정규장 마지막 가격이 같은 거래일의 것일 때만 쓴다
def blank(px=100.5, at_="2026-12-22T21:00:00+00:00", hi=101, lo=99, k=0, zone="America/New_York"):
    st = [int(dt.datetime(2026, 12, 22, 14, 30, tzinfo=dt.timezone.utc).timestamp()) - 86400 * i for i in range(n)][::-1]
    q = {"open": [100] * n, "high": [101] * (n - 1) + [hi], "low": [99] * (n - 1) + [lo], "close": [100] * n, "volume": [5] * n}
    q["close"][n - 1 - k] = None
    r = {"timestamp": st, "indicators": {"quote": [q]}, "meta": {"regularMarketPrice": px, "regularMarketTime": int(dt.datetime.fromisoformat(at_).timestamp()), "exchangeTimezoneName": zone}}
    O.get = lambda url, **kw: types.SimpleNamespace(status_code=200, json=lambda: {"chart": {"result": [r]}})
    return O.ohlcv_yahoo("SPY")[0]
r = blank(); assert len(r) == n and r[-1][0] == "2026-12-22" and r[-1][3] == 100.5
r = blank(at_="2026-12-22T18:00:00+00:00"); assert r[-1][3] == 100.5                      # 일찍 닫은 날
for x in (dict(at_="2026-12-21T21:00:00+00:00"), dict(px=None), dict(px=105), dict(hi=None), dict(at_="2026-12-23T14:40:00+00:00")):
    r = blank(**x); assert len(r) == n - 1 and r[-1][0] == "2026-12-21", x                # 다른 날의 가격이거나 범위 밖이면 쓰지 않는다
r = blank(k=3); assert len(r) == n - 1 and r[-1][3] == 100                                # 지난 날의 빈 칸은 채우지 않는다
class Clock(dt.datetime):                                                                 # 장중에는 그 봉을 버린다
    now_ = "2026-12-22T18:00:00+00:00"
    @classmethod
    def now(cls, tz=None): return dt.datetime.fromisoformat(cls.now_).astimezone(tz)
keep, O.dt = O.dt, types.SimpleNamespace(datetime=Clock)
got = [("2026-12-21", 1, 1, 1, 1, 1), ("2026-12-22", 1, 1, 1, 1, 1)]
assert real(got, "USD")[-1][0] == "2026-12-21"; Clock.now_ = "2026-12-22T21:06:00+00:00"; assert real(got, "USD")[-1][0] == "2026-12-22"
O.dt = keep
print("일봉 수집 시험 통과: 시가, 배당, 환율, 장중 가격")
