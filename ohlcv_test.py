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
        q["volume"][4] = None                     # 거래량을 받지 못한 날
    r = {"timestamp": [at(d, 12) for d in DAYS] if fx else stamp, "indicators": {"quote": [q]}, "meta": {"regularMarketTime": 777, "firstTradeDate": stamp[0]},
         "events": {"dividends": {"x": {"date": stamp[5], "amount": .25}}, "splits": {"y": {"date": stamp[7], "numerator": 10, "denominator": 1}}}}
    return types.SimpleNamespace(status_code=200, json=lambda: {"chart": {"result": [r]}})


O.get, O.time.sleep, O.WATCH = reply, lambda s: None, [w for w in O.WATCH if w[1] in ("SPY", "KO", "005930")]
os.environ.pop("WATCHLIST", None)
real = O.drop_partial
for partial in (False, True):
    O.drop_partial = (lambda rows, ccy, at: rows[:-1]) if partial else (lambda rows, ccy, at: rows)
    with tempfile.TemporaryDirectory() as tmp:
        os.environ["OUT"] = os.path.join(tmp, "x", "p.json")
        assert O.main() == 0
        out = json.load(open(os.environ["OUT"], encoding="utf-8"))
    t, m = out["tickers"]["KO"], n - partial
    assert {len(t[k]) for k in "dohlcv"} == {m} and t["o"][0] == 10.5 and t["o"][3] is None and t["c"][3] == 14
    assert t["div"] == {t["d"][5]: .25}
    assert t["split"] == {t["d"][7]: 10} and t["novol"] == [t["d"][4]] and t["v"][4] == 0 and t["fill"] == {} and t["born"] == t["d"][0]
    assert t["pxAt"] == "1970-01-01T00:12:57+00:00" and abs(dt.datetime.fromisoformat(t["got"]).timestamp() - now.timestamp()) < 60
    assert ("live" in t) == partial
    if partial:
        assert t["live"] == {"d": DAYS[-1].strftime("%Y-%m-%d"), "px": 11. + n - 1, "at": 777} and t["d"][-1] < t["live"]["d"]
    # 오늘 봉은 시작 값(시가)을 앞 평일의 환율로 쓴다. 진행 중인 종가는 쓰지 않는다
    if DAYS[-1].weekday() < 5:
        assert out["fx"]["c"][-1] == 10.5 + n - 1 and out["fx"]["d"][-1] < DAYS[-1].strftime("%Y-%m-%d")
    assert out["failed"] == [] and set(out) == {"generated", "keep", "bench", "tickers", "failed", "fx", "tradingDay", "want"} and out["want"] == {"SPY": "USD", "KO": "USD", "005930": "KRW"}
# 마감 뒤 종가 칸만 빈 마지막 봉. 정규장 마지막 가격이 그날 마감 시각의 것일 때만 쓰고, 보완했다고 적는다
def blank(px=100.5, at_="2026-12-22T21:00:00+00:00", hi=101, lo=99, k=0, zone="America/New_York", day="2026-12-22", hour=14):
    y, m, d = map(int, day.split("-")); st = [int(dt.datetime(y, m, d, hour, 30, tzinfo=dt.timezone.utc).timestamp()) - 86400 * i for i in range(n)][::-1]
    q = {"open": [100] * n, "high": [101] * (n - 1) + [hi], "low": [99] * (n - 1) + [lo], "close": [100] * n, "volume": [5] * n}
    q["close"][n - 1 - k] = None
    r = {"timestamp": st, "indicators": {"quote": [q]}, "meta": {"regularMarketPrice": px, "regularMarketTime": at_ and int(dt.datetime.fromisoformat(at_).timestamp()), "exchangeTimezoneName": zone}}
    O.get = lambda url, **kw: types.SimpleNamespace(status_code=200, json=lambda: {"chart": {"result": [r]}})
    return O.ohlcv_yahoo("SPY")
r, more = blank(); assert len(r) == n and r[-1][0] == "2026-12-22" and r[-1][3] == 100.5 and more["fill"] == {"2026-12-22": {"px": 100.5, "at": "2026-12-22T21:00:00+00:00"}}
for x in ("21:00:01", "21:09:59"): assert blank(at_=f"2026-12-22T{x}+00:00")[0][-1][3] == 100.5
# 마감 전과 시간외, 다른 날, 범위 밖, 기록 시각이나 시장을 모르는 가격은 쓰지 않는다
for x in (*(dict(at_=f"2026-12-22T{t}:00+00:00") for t in ("13:00", "18:00", "20:59", "21:11", "23:00")), dict(at_="2026-12-21T21:00:00+00:00"), dict(at_="2026-12-23T14:40:00+00:00"), dict(at_=None), dict(px=None), dict(px=105), dict(hi=None), dict(zone="Europe/London"), dict(zone=None)):
    r, more = blank(**x); assert len(r) == n - 1 and r[-1][0] == "2026-12-21" and more["fill"] == {}, x
# 조기 폐장일은 오후 1시, 국내 수능일은 오후 4시 30분이 마감이다. 휴장일과 달력 밖의 날은 마감 시각을 모르므로 쓰지 않는다
half = dict(day="2026-12-24"); assert blank(at_="2026-12-24T18:00:00+00:00", **half)[0][-1][0] == "2026-12-24" and blank(at_="2026-12-24T21:00:00+00:00", **half)[0][-1][0] == "2026-12-23"
exam = dict(day="2026-11-19", zone="Asia/Seoul", hour=1); assert blank(at_="2026-11-19T16:30:20+09:00", **exam)[0][-1][0] == "2026-11-19" and blank(at_="2026-11-19T15:30:00+09:00", **exam)[0][-1][0] == "2026-11-18"
assert blank(day="2026-12-25", at_="2026-12-25T21:00:00+00:00")[0][-1][0] == "2026-12-24" and blank(day="2028-01-05", at_="2028-01-05T21:00:00+00:00")[0][-1][0] == "2028-01-04"
r = blank(k=3)[0]; assert len(r) == n - 1 and r[-1][3] == 100                             # 지난 날의 빈 칸은 채우지 않는다
class Clock(dt.datetime):                                                                 # 당일 봉은 마감이 확인될 때만 남긴다
    now_ = None
    @classmethod
    def now(cls, tz=None): return dt.datetime.fromisoformat(cls.now_).astimezone(tz)
keep, O.dt = O.dt, types.SimpleNamespace(datetime=Clock)
def left(ccy, day, now_, price_at):
    Clock.now_ = f"{day}T{now_}"; return real([("2026-11-18", 1, 1, 1, 1, 1), (day, 1, 1, 1, 1, 1)], ccy, price_at and dt.datetime.fromisoformat(f"{day}T{price_at}").timestamp())[-1][0] == day
assert [left("USD", "2026-12-22", a + ":00-05:00", b and b + ":00-05:00") for a, b in (("13:00", "13:00"), ("16:06", "15:55"), ("16:06", "16:00"), ("16:06", None), ("18:00", "17:30"))] == [False, False, True, False, True]
assert [left("USD", "2026-12-24", a + ":00-05:00", b + ":00-05:00") for a, b in (("12:59", "12:59"), ("13:20", "13:00"))] == [False, True]
assert [left("KRW", "2026-11-19", a + ":00+09:00", b + ":00+09:00") for a, b in (("15:40", "15:30"), ("16:29", "16:29"), ("16:35", "16:30"))] == [False, False, True]
Clock.now_ = "2026-12-24T09:00:00-05:00"; assert real([("2026-12-22", 1, 1, 1, 1, 1), ("2026-12-23", 1, 1, 1, 1, 1)], "USD")[-1][0] == "2026-12-23"       # 지난 날의 봉은 그대로 둔다
O.dt = keep
print("일봉 수집 시험 통과: 시가, 배당, 분할, 환율, 장중 가격, 마감 시각 대조")
