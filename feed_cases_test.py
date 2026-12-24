# python3 feed_cases_test.py      9차부터 15차 검토까지 정한 시세 갱신 시험 44가지(T01-T44)와 사용자 기록이 바뀌지 않는 시험. 인터넷과 실제 저장소에 접속하지 않는 모의 시험이다
import contextlib, copy, datetime as dt, io, json, os, sys, tempfile, types
import market_days as M, ohlcv as O, pilot_feed as F

at, N = dt.datetime.fromisoformat, 40
NY, KR, GOT = "America/New_York", "Asia/Seoul", "2026-12-23T16:35:00+09:00"
NOW, D0, D1, cal = at("2026-12-23T16:41:00+09:00"), "2026-12-22", "2026-12-23", M.calendar()
F.clock = lambda: NOW                     # 지금 시각을 정해 두어 언제 돌려도 같은 결과가 나오게 한다
AT = {"KRW": "2026-12-23T15:30:20+09:00", "USD": "2026-12-22T16:00:01-05:00"}
done = []


def case(no, name, f):
    try:
        f()
    except AssertionError:
        print("실패", no, name)
        raise
    done.append(no)
    print("통과", no, name)


# ── 야후 응답을 흉내 내 ohlcv.py 의 수집을 그대로 돌린다. close 가 None 이면 마지막 봉의 종가 칸이 빈 응답이다
def collect(day, price_at, now, zone=NY, sym="SPY", ccy="USD", close=None):
    z, d0 = O.ZoneInfo(zone), dt.date.fromisoformat(day)
    st = [int(dt.datetime.combine(d0 - dt.timedelta(days=i), dt.time(10), z).timestamp()) for i in range(N)][::-1]
    r = {"timestamp": st, "meta": {"regularMarketPrice": 100.5, "regularMarketTime": price_at and int(at(price_at).timestamp()), "exchangeTimezoneName": zone},
         "indicators": {"quote": [{"open": [100] * N, "high": [101] * N, "low": [99] * N, "close": [100] * (N - 1) + [close], "volume": [5] * N}]}}

    class Clock(dt.datetime):
        @classmethod
        def now(cls, tz=None): return at(now).astimezone(tz)
    keep = O.get, O.dt, O.time, O.watchlist, os.environ.get("OUT")
    O.get = lambda url, **kw: types.SimpleNamespace(status_code=200, json=lambda: {"chart": {"result": [r]}})
    O.dt = types.SimpleNamespace(datetime=Clock, timezone=dt.timezone, date=dt.date)
    O.time = types.SimpleNamespace(sleep=lambda s: None, time=lambda: at(now).timestamp())
    O.watchlist = lambda: [(sym, k, k, ccy, "") for k in ("P", "Q", "R")]
    with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        os.environ["OUT"] = os.path.join(tmp, "o.json")
        try:
            assert O.main() == 0
            with open(os.environ["OUT"], encoding="utf-8") as f:
                return json.load(f)["tickers"]["P"]
        finally:
            O.get, O.dt, O.time, O.watchlist = keep[:4]
            os.environ.pop("OUT") if keep[4] is None else os.environ.update(OUT=keep[4])


def t01():
    for t in ("08:00", "13:00", "15:59", "18:00"):
        p = collect("2026-12-22", f"2026-12-22T{t}:00-05:00", "2026-12-22T18:30:00-05:00")
        assert p["d"][-1] == "2026-12-21" and p["fill"] == {}, t
    p = collect("2026-12-22", "2026-12-22T16:00:00-05:00", "2026-12-22T18:30:00-05:00")
    assert p["d"][-1] == "2026-12-22" and p["c"][-1] == 100.5 and p["fill"] == {"2026-12-22": {"px": 100.5, "at": "2026-12-22T21:00:00+00:00"}} and p["got"] == "2026-12-22T23:30:00+00:00"


def t02():
    for day in ("2026-11-27", "2026-12-24"):
        p = collect(day, f"{day}T13:00:00-05:00", f"{day}T17:41:00-05:00"); assert p["d"][-1] == day and p["c"][-1] == 100.5
        assert F.due_day("USD", at(f"{day}T14:29:00-05:00")) < day == F.due_day("USD", at(f"{day}T14:30:00-05:00"))
    assert collect("2026-12-24", "2026-12-24T16:00:00-05:00", "2026-12-24T17:41:00-05:00")["d"][-1] == "2026-12-23"


def t03():
    day = "2026-11-19"; p = collect(day, f"{day}T15:40:00+09:00", f"{day}T15:40:30+09:00", KR, "005930.KS", "KRW", 100); assert p["d"][-1] == "2026-11-18" and p["live"]["d"] == day
    assert collect(day, f"{day}T16:30:10+09:00", f"{day}T17:41:00+09:00", KR, "005930.KS", "KRW", 100)["d"][-1] == day
    assert [F.due_day("KRW", at(f"{day}T{t}:00+09:00")) for t in ("15:40", "16:41", "17:29", "17:30")] == ["2026-11-18"] * 3 + [day]


# ── 저장된 자료와 새 자료 ──
def days(ccy, n, end):
    o, d = [], dt.date.fromisoformat(end)
    while len(o) < n:
        if M.is_open(ccy, d, cal):
            o.insert(0, d.isoformat())
        d -= dt.timedelta(days=1)
    return o


def bars(end, n=120, k=1., ccy="KRW", got=GOT):
    d = days(ccy, n, end); b = [100 + dt.date.fromisoformat(x).toordinal() % 17 for x in d]
    return {"ccy": ccy, "name": "x", "d": d, "o": [x * k for x in b], "h": [x * k * 1.01 for x in b], "l": [x * k * .99 for x in b], "c": [x * k for x in b], "v": [9] * n, "div": {}, "split": {}, "fill": {}, "novol": [], "pxAt": AT[ccy], "got": got}


fx = lambda: {"d": days("USD", 120, D0), "c": [1300.] * 120, "got": GOT}
kept_fx = lambda: {k: v for k, v in fx().items() if k != "got"}
def src(**x):
    s = {"generated": GOT, "failed": [], "fx": fx(), "tickers": {k: bars(D1) for k in "ABC"}}
    s.update({k: v for k, v in x.items() if k in s}); s["tickers"].update({k: v for k, v in x.items() if k not in s}); return s


class Store:
    """화면 저장소 흉내. 한 번의 저장은 모두 되거나 모두 안 된다. 판 번호가 다르면 거부한다. 끊김을 흉내 낼 때만 일부를 저장한다"""
    def __init__(self):
        self.t = {f"px/{k}": [3, bars(D0)] for k in "ABC"}; self.t["px/U"] = [3, bars(D0, ccy="USD")]
        self.t["meta/app"] = [7, {"generated": "옛날", "order": ["U", "A", "B", "C"], "fx": kept_fx(), "runs": {"USD": {"ok": True, "day": D0, "okAt": "u"}, "KRW": {"ok": True, "day": D0, "okAt": "어제", "due": D0}}, "fxRun": {"ok": True, "okAt": "어제", "day": D0}}]
        self.mine = {"trades/1": {"tk": "A", "px": 101.25, "qty": 3, "tm": "09:31"}, "flows/1": {"amt": 5000}, "holds/1": {"tk": "A", "ref": 99}, "plans/A": {"star": True}, "settings/app": {"fee": .1}}
        for k, v in self.mine.items(): self.t[k] = [1, copy.deepcopy(v)]
    def read(self): return {"id": "app", "version": self.t["meta/app"][0], "data": copy.deepcopy(self.t["meta/app"][1])}, {k[3:]: {"id": k[3:], "version": v[0], "data": copy.deepcopy(v[1])} for k, v in self.t.items() if k.startswith("px/")}
    def build(self, s, **x):
        m, p = self.read(); return F.build("KRW", m, p, copy.deepcopy(s), D1, NOW, **x)
    def save(self, out, only=None):
        if any((self.t[k][0] if k in self.t else None) != ver for k, (_, ver) in out.items()): return False
        for i, (k, (data, ver)) in enumerate(out.items()):
            if only is None or i < only: self.t[k] = [(ver or 0) + 1, copy.deepcopy(data)]
        return only is None
    def need(self): m, p = self.read(); return not F.is_done("KRW", m["data"], p, D1)
    def untouched(self): return all(self.t[k] == [1, v] for k, v in self.mine.items())


def refused(b, word, k="A"):
    s = Store(); old = copy.deepcopy(s.t); o, r = s.build(src(**{k: b})); assert f"px/{k}" not in o and word in r["miss"][k] and not r["ok"] and r["okAt"] == "어제", (word, r["miss"])
    assert s.save(o) and s.t.get(f"px/{k}") == old.get(f"px/{k}") and s.untouched() and s.need()          # 있던 자료는 그대로이고, 다음에 다시 받는다


def changed(f, **x):
    b = bars(D1, **x); f(b); return b


def put(k, i, v): return changed(lambda b: b[k].__setitem__(i, v))


def t04():
    early = "2026-12-23T15:36:00+09:00"; s = src(generated=early, **{k: bars(D1, got=early) for k in "ABC"}); assert not F.fresh(s, "KRW", D1) and F.fresh(src(), "KRW", D1)
    refused(bars(D1, got=early), "확정되기 전"); refused(bars(D1, got="2026-12-23T16:29:59+09:00"), "확정되기 전")
    o, r = Store().build(src(A=bars(D1, got="2026-12-23T16:30:00+09:00"))); assert "px/A" in o and r["ok"]
    b = bars(D1); del b["got"]; assert not F.fresh(src(generated=early, A=b), "KRW", D1)                  # 종목별 시각이 없는 옛 자료는 파일을 만든 시각으로 본다
    refused(bars(D1, got="모름"), "알 수 없음")


def t05():
    refused(bars(D1, 10), "120일에서 10일"); refused(bars(D1, 119), "119일"); o, r = Store().build(src(A=bars(D1, 120), B=bars(D1, 121))); assert r["ok"]      # 하루씩 밀리는 것은 정상이다
    old = bars(D0, 400); assert F.why_not(bars(D1, 400), old, D1) is None and "줄어듦" in F.why_not(bars(D1, 399), old, D1)                                   # 보관 기간 400일을 채운 종목
    old = bars(D0, 10); assert F.why_not(bars(D1, 11), old, D1) is None and "10일에서" not in str(F.why_not(bars(D1, 11), old, D1))                            # 상장한 지 얼마 안 된 종목
    b = bars(D1, 20); b["born"] = b["d"][0]; o, r = Store().build(src(N=b)); assert "px/N" in o; b = bars(D1, 20); b["born"] = "2020-01-02"; refused(b, "20일치만", "N")


def t06(): refused(put("v", -1, -1), "거래량이 잘못됨"); refused(put("v", 50, -5), "거래량이 잘못됨"); refused(put("v", 50, None), "거래량이 잘못됨"); refused(put("v", 50, 1.5), "거래량이 잘못됨")


def t07():
    refused(put("v", -1, 0), "거래량이 0"); b = put("v", -1, 0); b["novol"] = [D1]; refused(b, "거래량을 받지 못함")
    def halt(b):
        for k in "ohlc": b[k][-1] = b["c"][-2]
        b["v"][-1] = 0
    o, r = Store().build(src(A=changed(halt))); assert r["ok"] and o["px/A"][0]["halt"] == [D1]                                                              # 가격이 그대로면 거래 정지로 보고 표시한다


def t08(): refused(changed(lambda b: b["o"].__setitem__(-1, b["h"][-1] + .02)), "시가가"); refused(changed(lambda b: b["o"].__setitem__(30, b["l"][30] * .9)), "시가가")


def t09(): refused(changed(lambda b: b["l"].__setitem__(-1, b["h"][-1] + 1)), "저가가 고가보다")


def t10():
    for v in ("2026-11-31", "2026-12-01x", "20261201", "", None, 20261201): refused(changed(lambda b: b["d"].__setitem__(b["d"].index("2026-12-01"), v)), "날짜가 아닌 값")
    d = changed(lambda b: b["d"].__setitem__(b["d"].index("2026-10-08"), "2026-10-09")); refused(d, "휴장일의 봉")                                            # 한글날


def bad_fx(f, word):
    x = fx(); f(x); s = Store(); o, r = s.build(src(fx=x)); m = o["meta/app"][0]
    assert m["fx"] == kept_fx() and r["ok"] and "px/A" in o and not m["fxRun"]["ok"] and word in m["fxRun"]["why"] and m["fxRun"]["okAt"] == "어제" and m["fxRun"]["day"] == D0, m["fxRun"]
    s.save(o); assert s.need()                                                                            # 종목은 갱신하고, 환율은 다음 확인에서 다시 받는다


def t11(): bad_fx(lambda x: x["d"].__setitem__(-1, "2027-03-02"), "미래"); bad_fx(lambda x: x["d"].__setitem__(60, "2027-03-02"), "순서"); bad_fx(lambda x: x["d"].__setitem__(-1, "2026-12-24"), "미래")


def t12():
    bad_fx(lambda x: x["d"].__setitem__(60, x["d"][59]), "순서"); bad_fx(lambda x: x["d"].reverse(), "순서"); bad_fx(lambda x: x["d"].__setitem__(5, "2026-02-30"), "날짜가 아닌")
    bad_fx(lambda x: [x[k].__delitem__(slice(-1, None)) for k in "dc"], "오래됨"); assert "멈춤" in F.fx_bad(fx(), None, at("2026-12-29T16:41:00+09:00"))


def t13():
    for v, w in ((1., "볼 수 없는"), (1400., "하루에"), (1200., "하루에"), (float("nan"), "비었거나"), (0, "비었거나")): bad_fx(lambda x: x["d"].append(D1) or x["c"].append(v), w)
    for v in (1400., 1.): bad_fx(lambda x: x["c"].__setitem__(-1, v), "환율")                              # 이미 받은 날의 값이 크게 바뀐 경우
    bad_fx(lambda x: x["c"].__setitem__(slice(0, 9), [1250.] * 9), "지난 환율"); x = fx(); x["d"].append(D1); x["c"].append(1350.); assert F.fx_bad(x, fx(), NOW) is None              # 하루 4%는 받는다


def t14():
    x = fx(); x["c"][-1] = 1.; good = fx(); good["d"].append(D1); good["c"].append(1310.); bad = {k: bars(D0) for k in "ABC"}
    for f in (x, good, None):
        s = Store(); o, r = s.build({**src(fx=f), "tickers": {**bad, "Z": bars(D0, ccy="USD")}}); m, was = o["meta/app"][0], s.t["meta/app"][1]
        assert set(o) == {"meta/app"} and not r["ok"] and r["why"]
        assert {k: v for k, v in m.items() if k != "runs"} == {k: v for k, v in was.items() if k != "runs"} and m["runs"]["USD"] == was["runs"]["USD"]                                # 환율 · 순서 · 갱신 시각 모두 그대로


def t15():
    s = src(failed=["035420"]); s["want"] = {**{k: "KRW" for k in "ABC"}, "035420": "KRW", "NEW": "USD"}; assert not F.fresh(s, "KRW", D1)
    st = Store(); o, r = st.build(s); assert r["miss"] == {"035420": "새 종목인데 수집 실패"} and not r["ok"] and "px/A" in o and "035420" not in o["meta/app"][0]["order"]; st.save(o); assert st.need()
    del s["want"]; assert Store().build(s)[1]["miss"] == {"035420": "새 종목인데 수집 실패"}; s["failed"] = ["NEW"]; assert Store().build(s)[1]["ok"] and F.fresh(s, "KRW", D1)       # 다른 시장의 실패는 이 시장과 상관없다


def t16():
    s = Store(); s.t["px/A"][1]["div"] = {"2026-06-29": 1., "2026-09-29": 1.5}; o, r = s.build(src()); assert o["px/A"][0]["div"] == {"2026-09-29": 1.5} and any("배당" in x for x in r["note"])      # 보관 기간 밖의 배당은 지워진다
    b = bars(D1); b["div"] = {"2026-09-30": 1.5, D1: 1.6}; t = s.build(src(A=b))[0]["px/A"][0]; assert t["div"] == {D1: 1.6} and t["divAsk"][0]["was"] == {"2026-09-29": 1.5} and t["divAsk"][0]["now"] == {"2026-09-30": 1.5}      # 하루 옮겨진 것이 정정인지는 확인을 기다린다
    b = bars(D1); b["div"] = None; assert s.build(src(A=b))[0]["px/A"][0]["div"] == {"2026-09-29": 1.5}
    b = bars(D1, k=.5); b["split"] = {D1: 2.}; assert s.build(src(A=b))[0]["px/A"][0]["div"] == {"2026-09-29": .75}                                                                                # 분할하면 1주당 배당도 나눈다


def t17():
    b = bars(D1, k=.02); refused(b, "단위 오류"); b["split"], b["v"] = {D1: 50.}, [450] * 120; o, r = Store().build(src(A=b)); assert r["ok"] and o["px/A"][0]["split"] == {D1: 50.} and "fix" not in o["px/A"][0]
    b = bars(D1); b["split"] = {D1: 50.}; refused(b, "반영되지 않음"); b = bars(D1, k=.02); b["split"] = None; refused(b, "확인할 수 없음"); b = bars(D1, k=.02); b["split"] = {"2026-12-01": 50.}; refused(b, "단위 오류")
    for k in (100, .01, 1.5): refused(changed(lambda b: [b[q].__setitem__(-1, b[q][-1] * k) for q in "ohlc"]), "하루에")
    old = bars("2026-12-21"); b = changed(lambda b: [b[q].__setitem__(i, b[q][i] * 1.5) for q in "ohlc" for i in (-1, -2)]); assert F.why_not(b, old, D1) is None                                  # 다음 거래일에도 그 가격이면 받는다


def t18():
    s = Store(); o, r = s.build(src()); s.t["px/B"][0] += 1; old = copy.deepcopy(s.t); assert not s.save(o) and s.t == old                                    # 그사이 다른 기기가 바꾸면 하나도 저장되지 않는다
    o, r = s.build(src()); assert s.save(o) and not s.need() and s.untouched()                                                                                    # 새로 받아 다시 하면 된다
    s = Store(); o, r = s.build(src()); o2, _ = s.build(src()); assert s.save(o) and not s.save(o2) and not s.need() and s.untouched()                            # 두 실행이 겹치면 늦은 쪽이 거부된다


def t19():
    for only in (1, 2, 3):
        s = Store(); o, r = s.build(src()); s.save(o, only); assert s.need()                                                                                      # 끊겨서 일부만 저장됐다
        o, r = s.build(src()); assert len(o) == 4 - only and r["same"] == only and r["ok"] and r["tries"] == 1 and s.save(o) and not s.need() and s.untouched()   # 저장된 것은 건너뛰고 남은 것만 저장한다
        assert all(s.t[f"px/{k}"][1]["d"][-1] == D1 and s.t[f"px/{k}"][0] == 4 for k in "ABC")
    keep, F.FILES = F.FILES, 2; s = Store(); o, r = s.build(src()); assert len(o) == 3 and "다음 차례" in r["miss"]["C"]; s.save(o); assert s.need(); o, r = s.build(src()); assert set(o) == {"px/C", "meta/app"} and r["ok"] and r["tries"] == 2; F.FILES = keep


def t20():
    s = Store(); b = bars(D1); w = b["c"][-2]; b["c"][-2] = round(w * 1.004, 2); s.save(s.build(src(A=b))[0]); f = s.t["px/A"][1]["fix"]; assert [(x["d"], x["k"], x["was"], x["now"]) for x in f] == [(D0, "c", w, b["c"][-2])] and f[0]["at"] == NOW.isoformat()
    s.t["meta/app"][1]["runs"]["KRW"]["ok"] = False; b = copy.deepcopy(b); b["c"][-2] = w; o, r = s.build(src(A=b)); assert [x["now"] for x in o["px/A"][0]["fix"]] == [round(w * 1.004, 2), w] and any("정정" in x for x in r["note"])      # 이력은 쌓인다
    b = bars(D1); b["c"][-2] *= 1.06; b["h"][-2] *= 1.1; refused(b, "사람이 확인")
    # 보완했던 종가는 정식 종가가 온 뒤 견준다. 아직도 비어 있으면 저장해 둔 봉을 남긴다
    s = Store(); a = s.t["px/A"][1]; a["fill"] = {D0: {"px": a["c"][-1], "at": "2026-12-22T15:30:20+09:00"}}; b = bars(D1); b["c"][-2] += .5; o, r = s.build(src(A=b)); q = o["px/A"][0]; assert q["filled"] == [{"d": D0, "px": a["c"][-1], "at": "2026-12-22T15:30:20+09:00", "final": b["c"][-2], "seen": NOW.isoformat()}] and not q.get("fill") and q["fix"][0]["d"] == D0
    b = bars(D1); [b[k].pop(-2) for k in F.KEYS]; o, r = s.build(src(A=b)); q = o["px/A"][0]; assert q["d"][-2] == D0 and q["c"][-2] == a["c"][-1] and q["fill"] == a["fill"] and "filled" not in q
    b = bars(D1); [b[k].pop(-2) for k in F.KEYS]; refused(b, "빠짐", "B")                                                                                      # 보완한 날이 아니면 전처럼 거부한다


def own():
    s = Store()
    for x in (src(), src(A=bars(D0)), src(A=bars(D1, k=.02), fx=None), {**src(), "tickers": {}}):
        o, r = s.build(x); assert all(k == "meta/app" or k.startswith("px/") for k in o); s.save(o); assert s.untouched()
    o, r = s.build(None, failed="접속 실패"); assert set(o) == {"meta/app"} and s.save(o) and s.untouched()


# ── 10차 검토에서 정한 시험 T21-T36 ──
def one(b, old=None, due=D1, now=NOW, ccy="KRW", **x):
    """종목 하나를 저장해 본다. (저장된 문서 또는 None, 결과)"""
    m = {"id": "app", "version": 1, "data": {"fx": kept_fx(), "order": ["A"], "runs": x.pop("runs", {})}}; p = {"A": {"id": "A", "version": 1, "data": old}} if old else {}
    o, r = F.build(ccy, m, p, copy.deepcopy(src(generated=b["got"], tickers={}) | {"tickers": {"A": b}, "fx": {**fx(), "got": b["got"]}} | x), due, now); return o.get("px/A", [None])[0], r, o["meta/app"][0]


def t21():
    for g, w in (("2030-01-01T00:00:00+09:00", "앞섬"), ("2026-12-23T16:46:01+09:00", "앞섬"), ("2026-12-23T16:35:00", "알 수 없음"), ("어제", "알 수 없음"), (None, "알 수 없음")):
        b = bars(D1, got=g); refused(b, w); assert not F.fresh(src(A=b), "KRW", D1, NOW) or g is None, g                                                       # 시간대가 없거나 읽을 수 없는 시각도 거부한다
    b = bars(D1, got="2026-12-23T16:46:00+09:00"); assert Store().build(src(A=b))[1]["ok"] and F.fresh(src(A=b), "KRW", D1, NOW)                               # 시계 오차는 5분까지 봐준다
    b = bars(D1); b["pxAt"] = "2030-01-01T00:00:00+09:00"; refused(b, "가격의 기록 시각"); b["pxAt"] = "2026-12-23T15:30:00"; refused(b, "가격의 기록 시각")
    assert not F.fresh(src(generated="2030-01-01T00:00:00+09:00"), "KRW", D1, NOW) and not F.fresh(src(generated=None), "KRW", D1, NOW)
    bad_fx(lambda x: x.update(got="2030-01-01T00:00:00+09:00"), "앞섬"); bad_fx(lambda x: x.pop("got"), "알 수 없음")


def t22():
    fill = lambda t="2026-12-23T15:30:20+09:00", d=D1, **x: changed(lambda b: b.update(fill={d: {"px": b["c"][-1], "at": t, **x}}))
    o, r = Store().build(src(A=fill())); assert r["ok"] and r["wait"] == {"A": [D1]}
    refused(fill("2026-12-23T13:00:00+09:00"), "마감 시각과 맞지 않음"); refused(fill("2026-12-22T15:30:20+09:00"), "마감 시각과 맞지 않음"); refused(fill("2026-12-23T15:30:20"), "기록이 잘못됨"); refused(fill(d="2026-12-24"), "기록이 잘못됨")
    b = fill(); p = b["c"][-1]; refused(fill(px=p + .5), "맞지 않음"); refused(fill(px=p * 1.2), "맞지 않음"); refused(fill(px=0), "기록이 잘못됨")
    for k in F.NEED: b = bars(D1); del b[k]; refused(b, "옛 수집 도구")                                                                                          # 어떻게 얻은 종가인지 적지 않은 옛 파일은 받지 않는다


def t23():
    s = Store(); w = s.t["px/A"][1]["o"][-1]; o, r = s.build(src(A=put("o", -2, None))); q = o["px/A"][0]
    assert r["ok"] and q["o"][-2] == w and q["kept"] == [{"d": D0, "k": "o", "px": w, "from": GOT, "at": NOW.isoformat()}] and any("시가 칸이 비어" in x for x in r["note"]); s.save(o)
    o, r = s.build(src(A=put("o", -2, None))); assert r["same"] == 3                                                                                             # 다시 받아도 그대로면 바뀐 것이 없다
    o, r = s.build(src(A=changed(lambda b: b["o"].__setitem__(-2, w + .5)))); assert "kept" not in o["px/A"][0] and o["px/A"][0]["fix"][-1]["now"] == w + .5     # 정식 시가가 다시 오면 그것을 쓴다
    refused(changed(lambda b: [b["o"].__setitem__(i, None) for i in range(-9, -1)]), "시가가 새 자료에 없음")                                                    # 여러 날이면 갱신을 미룬다
    refused(changed(lambda b: (b["o"].__setitem__(-2, None), b["h"].__setitem__(-2, b["h"][-2] * 1.02))), "시가가 새 자료에 없음")                                # 그날의 다른 값도 바뀌었으면 같은 기준인지 알 수 없다
    b = bars(D1, k=.5); b["split"] = {D1: 2.}; b["o"][-2] = None; o, r = Store().build(src(A=b)); assert r["ok"] and o["px/A"][0]["o"][-2] == w / 2               # 분할은 나눠서 잇는다
    b = put("v", -2, 0); b["novol"] = [D0]; o, r = Store().build(src(A=b)); assert r["ok"] and o["px/A"][0]["v"][-2] == 9 and o["px/A"][0]["novol"] == [] and o["px/A"][0]["kept"][0]["k"] == "v"


def t24():
    refused(put("v", -3, 0), "거래량이 0"); refused(put("v", 20, 0), "거래량이 0"); b = put("v", 20, 0); refused(b, "거래량이 0", "N")
    b = put("v", 20, 0); b["novol"] = [b["d"][20]]; b["born"] = b["d"][0]; o, r = Store().build(src(N=b)); assert o["px/N"][0]["novol"] == [b["d"][20]] and "halt" not in o["px/N"][0]      # 받지 못한 것은 0 과 나눠 적는다


def t25():
    def flat(b, i=-1, **x):
        for k in "ohlc": b[k][i] = x.get(k, b["c"][i - 1])
        b["v"][i] = 0
    refused(changed(lambda b: flat(b, o=None)), "알 수 없음"); refused(changed(lambda b: flat(b, 40, o=None)), "알 수 없음", "N")
    b = bars(D1); flat(b, 40); b["born"] = b["d"][0]; b["c"][41:42] = b["c"][41:42]; o, r = Store().build(src(N=b)); assert o["px/N"][0]["halt"] == [b["d"][40]]                              # 네 값이 모두 전날 종가일 때만 거래 정지로 추정한다


def t26():
    o, r = Store().build(src(N=bars(D1, 10))); assert o["px/N"][0]["short"] == 10 and any("10일치만 왔고" in x for x in r["note"]); refused(bars(D1, 9), "9일뿐임", "N")
    b = bars(D1, 10); b["born"] = b["d"][0]; o, r = Store().build(src(N=b)); assert "short" not in o["px/N"][0] and not r.get("note")                            # 상장일로 확인되면 표시하지 않는다


class Hub:                                        # 수집 작업 흉내. 돌릴 때마다 다음 파일이 나온다
    def __init__(self, *files): self.files, self.n, self.runs = list(files), 0, [{"id": 5, "status": "completed", "conclusion": "success"}]
    def __call__(self, *a, raw=False):
        if "POST" in a: self.n += 1; self.runs.insert(0, {"id": 5 + self.n, "status": "completed", "conclusion": "success"}); self.files[1:] and self.files.pop(0); return b""
        return json.dumps(self.files[0]).encode() if raw else {"workflow_runs": self.runs}


def go(s, hub, now=NOW):
    """예약 한 번. need, collect, build, 저장, 확인을 순서대로 한다. 돌려주는 값: 상태, 수집 작업을 새로 돌린 수"""
    m, p = s.read(); st = F.state("KRW", m["data"], p, D1); n = hub.n
    if st == "DONE": return st, 0
    keep, F.clock = F.clock, lambda: now
    with tempfile.TemporaryDirectory() as tmp:
        f = os.path.join(tmp, "f"); F.collect("KRW", D1, f, hub, lambda x: None, floor=F.after("KRW", m["data"], p, D1)); d = json.load(open(f, encoding="utf-8"))
    F.clock = keep; o, r = F.build("KRW", m, p, d, D1, now); assert s.save(o); return st, hub.n - n


late = lambda t: f"2026-12-23T{t}:00+09:00"
def made(t, **x): return src(generated=late(t), fx={**fx(), "got": late(t)}, **{**{k: bars(D1, got=late(t)) for k in "ABC"}, **x})


def t27():
    bad = made("16:35"); bad["fx"]["c"][-1] = 1.; good = made("17:41"); s, h = Store(), Hub(bad, bad, bad, good)
    assert not F.fresh(bad, "KRW", D1, NOW) and go(s, h) == ("COLLECT", 2)                                                                                        # 환율이 틀린 파일은 바로 쓰지 않고 새로 받는다
    m = s.t["meta/app"][1]; assert m["runs"]["KRW"]["ok"] and not m["fxRun"]["ok"] and s.t["px/A"][1]["d"][-1] == D1                                             # 시세는 정상, 환율은 실패로 따로 적힌다
    assert go(s, h, at(late("17:45"))) == ("COLLECT", 1) and s.t["meta/app"][1]["fxRun"]["ok"] and not s.need() and s.untouched()                                # 예비 예약에서 새로 받아 끝난다
    # 파일 안에서는 멀쩡해 보이지만 저장된 값과 어긋나 거부된 환율과 종목. 같은 파일을 다시 읽지 않는다
    odd = made("16:35"); odd["fx"]["c"][:] = [1250.] * 120; s, h = Store(), Hub(odd, made("17:41")); assert go(s, h) == ("COLLECT", 0) and not s.t["meta/app"][1]["fxRun"]["ok"]; assert go(s, h, at(late("17:45"))) == ("COLLECT", 1) and not s.need()
    odd = made("16:35", A=changed(lambda b: b["v"].__setitem__(9, 0), got=late("16:35"))); s, h = Store(), Hub(odd, made("17:41")); assert go(s, h) == ("COLLECT", 0) and s.need(); assert go(s, h, at(late("17:45"))) == ("COLLECT", 1) and not s.need()
    assert go(s, h, at(late("17:50"))) == ("DONE", 0)                                                                                                            # 다 됐으면 수집도 저장도 하지 않는다


def t28():
    f = lambda i, v: (lambda x: x["c"].__setitem__(i, v))
    for v, ok in ((1312.99, 1), (1313., 1), (1313.01, 1), (1364.99, 1), (1365., 1), (1365.01, 0), (1235., 1), (1234.99, 0)): x = fx(); x["c"][50] = v; assert (F.fx_bad(x, kept_fx(), NOW) is None) == bool(ok), v
    for v, ok in ((1312.99, 1), (1313., 1), (1313.01, 0)): x = fx(); x["c"][50:53] = [v] * 3; assert (F.fx_bad(x, kept_fx(), NOW) is None) == bool(ok), v            # 1% 초과가 3일이면 거부한다. 정확히 1%는 세지 않는다
    for v, ok in ((1365., 1), (1365.01, 0), (1235., 1), (1234.99, 0)): x = fx(); x["d"].append(D1); x["c"].append(v); assert (F.fx_bad(x, kept_fx(), NOW) is None) == bool(ok), v      # 하루 변화도 같은 경계다
    base = lambda e: changed_base(bars(e))
    def changed_base(b): b.update(o=[100.] * 120, h=[140.] * 120, l=[60.] * 120, c=[100.] * 120); return b
    for v, n, ok in ((104.99, 1, 1), (105., 1, 1), (105.01, 1, 0), (95., 1, 1), (94.99, 1, 0), (101., 3, 1), (101.01, 3, 0), (101.01, 2, 1), (100.99, 9, 1)):
        b = base(D1); b["c"][50:50 + n] = [v] * n; assert (F.why_not(b, base(D0), D1, now=NOW) is None) == bool(ok), (v, n)
    assert F.over(1.4949495 * 1.05, 1.4949495, .05) is False and F.over(.07 * 1.01, .07, .01) is False


def t29():
    def kept(a, b): s = Store(); s.t["px/A"][1]["div"] = a; q = bars(D1); q["div"] = b; o, r = s.build(src(A=q)); return o["px/A"][0]["div"], o["px/A"][0].get("divAsk"), r.get("note") or []
    d, ask, n = kept({"2026-12-15": 1.}, {"2026-12-22": 2.}); assert d == {} and [(x["was"], x["now"]) for x in ask] == [({"2026-12-15": 1.}, {"2026-12-22": 2.})] and any("알 수 없어" in x for x in n)      # 11차 P08: 어느 것도 지우지 않되 확정으로 세지도 않는다
    assert [(x["was"], x["now"]) for x in kept({"2026-12-15": 1.}, {"2026-12-22": 1.})[1]] == [({"2026-12-15": 1.}, {"2026-12-22": 1.})]                           # 매주 같은 금액을 주는 종목
    assert kept({"2026-12-15": 1.}, {"2026-12-15": 1., "2026-12-22": 1.})[:2] == ({"2026-12-15": 1., "2026-12-22": 1.}, None)                                      # 둘 다 오면 물을 것이 없다
    d, ask, n = kept({"2026-12-15": 1.}, {"2026-12-15": 1.1}); assert d == {"2026-12-15": 1.1} and any("금액 정정" in x for x in n)
    d, ask, n = kept({"2026-12-14": 1., "2026-12-15": 1.}, {"2026-12-16": 1.}); assert d == {} and len(ask) == 1 and len(ask[0]["was"]) == 2                          # 새 배당 하나가 옛 배당 둘을 지우지 않는다
    assert kept({"2026-12-01": 1.}, {"2026-12-22": 1.})[:2] == ({"2026-12-01": 1., "2026-12-22": 1.}, None)                                                        # 7일 넘게 떨어졌으면 다른 배당이다


def t30():
    a = made("16:35", A=changed(lambda b: b.update(fill={D1: {"px": b["c"][-1], "at": AT["KRW"]}}), got=late("16:35"))); p = a["tickers"]["A"]["c"][-1]
    b = made("17:41"); b["tickers"]["A"]["c"][-1] = round(p + .4, 2); still = {**copy.deepcopy(a), "generated": late("16:50")}; s, h = Store(), Hub(a, still, b)
    assert go(s, h) == ("COLLECT", 0); m, q = s.read(); assert m["data"]["runs"]["KRW"]["ok"] and F.state("KRW", m["data"], q, D1) == "CHECK" and m["data"]["runs"]["KRW"]["wait"] == {"A": [D1]}      # 저장은 끝났고 정식 종가 확인은 남았다
    assert go(s, h, at(late("16:55"))) == ("CHECK", 1) and s.need()                                                                                               # 아직 정식 종가가 없으면 한 번만 받고 끝낸다
    assert go(s, h, at(late("17:45"))) == ("CHECK", 1) and not s.need() and s.untouched(); t = s.t["px/A"][1]
    assert t["filled"] == [{"d": D1, "px": p, "at": AT["KRW"], "final": t["c"][-1], "seen": late("17:45")}] and not t.get("fill") and t["fix"][-1]["was"] == p and "wait" not in s.t["meta/app"][1]["runs"]["KRW"]
    assert go(s, h) == ("DONE", 0)


def t31():
    for t, ok in (("15:59:59", 0), ("16:00:00", 1), ("16:09:59", 1), ("16:10:00", 1), ("16:10:01", 0)):
        stamp = f"2026-12-22T{t}-05:00"; assert M.at_close("USD", dt.date(2026, 12, 22), at(stamp)) is bool(ok), t
        assert (collect("2026-12-22", stamp, "2026-12-22T18:30:00-05:00")["d"][-1] == "2026-12-22") == bool(ok), t
        b = bars(D0, ccy="USD"); b["fill"] = {D0: {"px": b["c"][-1], "at": stamp}}; assert (F.why_not(b, None, D0, now=NOW) is None) == bool(ok), t                  # 수집할 때와 저장할 때의 경계가 같다


def t32():
    end = days("KRW", 20, D1); a, b_, mid = end[5], end[15], end[10]
    full = lambda e, k, sp: {**bars(e, k=k), "split": sp, "v": [int(9 / k)] * 120}
    x = full(D1, .1, {a: 2., b_: 5.}); o, r, _ = one(x, bars(end[2])); assert r["ok"] and o["split"] == {a: 2., b_: 5.} and "fix" not in o                               # 멈춘 동안 두 번 나뉘었다
    m, r, _ = one(full(mid, .5, {a: 2.}), bars(end[2]), mid); assert r["ok"]; o, r, _ = one(x, m); assert r["ok"] and o["split"] == {a: 2., b_: 5.} and "fix" not in o     # 하나씩 차례로 받아도 같다
    assert "맞지" in str(one(full(D1, .2, {a: 2., b_: 5.}), bars(end[2]))[1]["miss"]) or "반영되지 않음" in str(one(full(D1, .2, {a: 2., b_: 5.}), bars(end[2]))[1]["miss"])
    moved = full(D1, .5, {end[6]: 2.}); o, r, _ = one(moved, {**full(a, .5, {a: 2.})}); assert r["ok"] and o["split"] == {end[6]: 2.}                                     # 날짜만 옮겨진 분할을 새 분할로 다시 곱하지 않는다
    assert "비율이 바뀜" in one(full(D1, .5, {a: 3.0, }), {**full(mid, .5, {end[4]: 2.})})[1]["miss"]["A"]


def t33():
    s = Store(); w = [{"d": "2026-09-01", "k": "c", "was": i, "now": i + 1, "at": "2026-12-01T00:00:00+09:00"} for i in range(50)]; s.t["px/A"][1]["fix"] = w
    b = bars(D1); n = b["c"][-2]; b["c"][-2] = n + .5; o, r = s.build(src(A=b)); f = o["px/A"][0]["fix"]; assert len(f) == 50 and f[-1]["was"] == n and f[0]["was"] == 1 and any(f"종가 정정 {n:g} → {n + .5:g}" in x for x in r["note"])
    b = bars(D1); b["o"] = [x * 1.001 + .1 for x in b["o"]]; o, r = Store().build(src(A=b)); assert len(o["px/A"][0]["fix"]) == 50 and o["px/A"][0]["fix"][-1]["d"] == D0 and len(r["note"]) == 20 and D0 in r["note"][0] and r["note"][-1] == "그 밖에 100건", r["note"][-1]


def t34():
    keep = F.DOC; F.DOC = 9000; b = bars(D1); b["name"] = "x" * 9000; s, h = Store(), Hub(made("16:35", A={**b, "got": late("16:35")}), made("17:41", A={**b, "got": late("17:41")}))
    assert go(s, h) == ("COLLECT", 0); r = s.t["meta/app"][1]["runs"]["KRW"]; assert "사람이 확인" in r["miss"]["A"] and not r.get("later") and s.t["px/B"][1]["d"][-1] == D1 and s.t["px/A"][1]["d"][-1] == D0      # 다른 종목은 저장된다
    assert go(s, h, at(late("17:45"))) == ("COLLECT", 1) and s.untouched(); F.DOC = keep                                                                             # 예약 한 번에 한 번만 받고 멈춘다
    keep = F.BYTES; F.BYTES = 1000; o, r = Store().build(src()); assert set(o) == {"meta/app"} and all("사람이 확인" in x for x in r["miss"].values()); F.BYTES = keep


def t35():
    old = bars("2026-12-11"); o, r, _ = one(bars(D1), old); assert r["ok"] and o["d"][-1] == D1 and "gap" not in o                                                 # 8거래일을 한 번에 잇는다
    hole = lambda g=GOT: (lambda b: ([b[k].pop(b["d"].index("2026-12-17")) if k != "d" else None for k in "ohlcvd"], b["d"].remove("2026-12-17"), b)[2])(bars(D1, 121, got=g))
    o, r, m = one(hole(), old); assert o is None and "2026-12-17" in r["miss"]["A"] and r["gap"] == {"A": {"2026-12-17": GOT}}
    assert one(hole(), old, runs=m["runs"])[0] is None; o, r, _ = one(hole(late("16:40")), old, runs=m["runs"]); assert r["ok"] and o["gap"] == ["2026-12-17"]                # 새로 받은 자료에서도 비어 있을 때만 표시를 달고 받는다
    def jump(i, k, to=None): b = bars(D1); [b[q].__setitem__(j, b[q][j] * k) for q in "ohlc" for j in range(i, to or 120)]; return b
    assert "튀었다가" in one(jump(115, 2, 116), old)[1]["miss"]["A"]; o, r, _ = one(jump(115, 1.5), old); assert r["ok"] and any("급" in x or "배가 됨" in x for x in r["note"])           # 하루만 튄 값은 거부하고, 이어진 변화는 알리고 받는다
    assert one(jump(119, 1.5), old)[0] is None


def t36():
    # 뉴욕은 2026-03-08, 11-01에 시계가 바뀐다. 한국 07:41 과 08:41 은 어느 쪽이든 마감 90분 뒤다
    for day, want in (("2026-03-06", "2026-03-05"), ("2026-03-07", "2026-03-06"), ("2026-03-10", "2026-03-09"), ("2026-03-11", "2026-03-10"), ("2026-10-30", "2026-10-29"), ("2026-10-31", "2026-10-30"), ("2026-11-03", "2026-11-02"), ("2026-11-04", "2026-11-03")):
        for t in ("07:41", "08:41"): assert F.due_day("USD", at(f"{day}T{t}:00+09:00")) == want, (day, t)
    assert [M.ready_at("USD", dt.date.fromisoformat(d)).hour * 60 + M.ready_at("USD", dt.date.fromisoformat(d)).minute for d in ("2026-03-06", "2026-03-09", "2026-10-30", "2026-11-02")] == [1350, 1290, 1290, 1350]
    for d, z in (("2026-03-09", "20:00:01"), ("2026-11-02", "21:00:01")): assert collect(d, f"{d}T{z}+00:00", f"{d}T23:00:00+00:00")["d"][-1] == d                    # 마감 시각도 현지 시각으로 맞춘다
    assert collect("2026-03-09", "2026-03-09T21:00:01+00:00", "2026-03-09T23:00:00+00:00")["d"][-1] < "2026-03-09" and collect("2026-11-02", "2026-11-02T20:00:01+00:00", "2026-11-02T23:00:00+00:00")["d"][-1] < "2026-11-02"


def t37():
    was = bars(D0)
    for k, ok in ((2, 1), (3, 1), (4, 0), (20, 0)):                   # 마지막에서 몇 번째 거래일의 칸이 비었는가. 3거래일 안만 잇는다
        for f in "ov":
            b = put("o", -k, None) if f == "o" else {**put("v", -k, 0), "novol": [bars(D1)["d"][-k]]}; day = b["d"][-k]
            o, r = Store().build(src(A=b)); assert ("px/A" in o) == bool(ok), (k, f)
            if ok: assert o["px/A"][0][f][-k] == was[f][was["d"].index(day)] and [x["d"] for x in o["px/A"][0]["kept"]] == [day]
            else: assert "새 자료에 없음" in r["miss"]["A"]
    # 거래일은 달력으로 센다. 중간 봉이 하나 비어 있으면 뒤에서 세 번째 봉이 네 번째 거래일이다
    d = bars(D1)["d"]; assert F.recent(d[-3], D1, "KRW", cal) and not F.recent(d[-4], D1, "KRW", cal)
    for x, ok in (("2026-12-24", 1), ("2026-12-23", 1), ("2026-12-22", 0)): assert F.recent(x, "2026-12-28", "KRW", cal) == bool(ok), x          # 성탄절과 주말은 거래일로 세지 않는다
    # 한 번 이어 둔 값은 날이 지나 4번째가 되어도 출처를 단 채로 남는다
    s = Store(); o, r = s.build(src(A=put("o", -3, None))); first = o["px/A"][0]["kept"][0]; q = bars("2026-12-24"); i = q["d"].index(first["d"]); q["o"][i] = None; q["got"] = "2026-12-24T16:35:00+09:00"; q["pxAt"] = "2026-12-24T15:30:20+09:00"
    n = F.patch(q, o["px/A"][0], "x", cal); assert n["o"][i] == first["px"] and n["kept"] == [first] and q["d"].index(first["d"]) == 116


def t38():
    def step(old, new): s = Store(); s.t["px/A"][1].update(old); q = bars(D1); q["div"] = new; t = s.build(src(A=q))[0]["px/A"][0]; return {k: t[k] for k in ("div", "divAsk", "divSrc", "divLog") if k in t}
    A, B = "2026-12-15", "2026-12-17"
    for x in (1., 1.004, 1.01, 5.):                                   # 금액이 같든 다르든 고유번호가 없으면 정정인지 알 수 없다. 두 기록을 다 남기고 확정에는 하나도 넣지 않는다
        t = step({"div": {"2026-09-15": 1., A: 1.}}, {"2026-09-15": 1., B: x}); assert t["div"] == {"2026-09-15": 1.} and t["divSrc"] == {"2026-09-15": 1., B: x} and [(g["was"], g["now"]) for g in t["divAsk"]] == [({A: 1.}, {B: x})], x
    again = step(t, {"2026-09-15": 1., B: 5.}); assert again["divAsk"] == t["divAsk"] and again["div"] == t["div"]                                                  # 다시 받아도 물음과 처음 본 시각이 그대로다
    t = step(t, {"2026-09-15": 1., A: 1., B: 5.}); assert t["div"] == {"2026-09-15": 1., A: 1., B: 5.} and "divAsk" not in t                                       # 출처가 둘 다 주면 서로 다른 배당이다
    p = step({"div": {A: 1.}}, {B: 1.}); t = step(p, {A: 1.}); assert t["div"] == {A: 1.} and "divAsk" not in t                                                     # 출처가 전 날짜로 되돌렸다
    t = step(p, {}); assert t["div"] == {} and t["divAsk"] == p["divAsk"]; t = step(p, None); assert t["divAsk"] == p["divAsk"] and t["div"] == {}                   # 배당 기록이 통째로 빠져도 물음은 남는다
    t = step(p, {B: 1., "2026-12-22": 1.}); assert t["div"] == {} and t["divAsk"][0]["now"] == {B: 1., "2026-12-22": 1.}                                            # 어느 쪽이 정정인지 모르면 둘 다 기다린다
    t = step(p, {"2026-12-18": 1.}); assert (t["div"], t["divAsk"][0]["was"], t["divAsk"][0]["now"]) == ({}, {A: 1., B: 1.}, {"2026-12-18": 1.})                     # 날짜가 또 옮겨졌다. now 는 늘 출처가 지금 주는 기록이다
    b = bars(D1, k=.5); b["split"], b["div"] = {D1: 2.}, {B: .5}; s = Store(); s.t["px/A"][1].update(p); t = s.build(src(A=b))[0]["px/A"][0]; assert t["divAsk"][0]["was"] == {A: .5} and t["div"] == {}      # 분할하면 확인 대기 금액도 나눈다
    t = step({"div": {A: 1.}}, {A: 1.2}); assert t["div"] == {A: 1.2} and [(x["d"], x["was"], x["now"]) for x in t["divLog"]] == [(A, 1., 1.2)]                      # 같은 날의 금액 정정은 전 금액을 이력에 남긴다


def t39():
    def run(*days, first="2026-07-01"):                               # 날마다 출처가 준 배당을 차례로 넣는다. 돌려주는 값은 마지막 (확정, 확인 대기, 금액 이력, 안내)
        div, ask, log = {}, [], []
        for x in days: div, ask, more, note = F.events(div, ask, x, first, 1., "z"); log += more
        return div, [(g["was"], g["now"]) for g in ask], log, note
    a, b, c, e = "2026-10-06", "2026-10-09", "2026-10-14", "2026-10-20"
    div, ask, _, note = run({a: 1.}, {b: 1.}, {c: 1.}); assert (div, ask) == ({}, [({a: 1., b: 1.}, {c: 1.})]) and "또 사라지고" in note[0], (div, ask, note)      # N05: 세 번째 날짜도 확정하지 않는다
    assert run({a: 1.}, {b: 1.}, {c: 1.}, {c: 1.})[:2] == (div, ask) and run({a: 1.}, {b: 1.}, {}, {c: 1.})[:2] == (div, ask)                                       # 다시 받아도, 중간에 비어 왔다가 와도 같다
    assert run({a: 1.}, {b: 1.}, {c: 1.}, {e: 1.})[:2] == ({}, [({a: 1., b: 1., c: 1.}, {e: 1.})])                                                                  # 네 번째
    assert run({a: 1.}, {b: 1.2}, {c: 1.3})[:2] == ({}, [({a: 1., b: 1.2}, {c: 1.3})])                                                                              # 금액과 날짜가 함께 바뀌어도
    assert run({a: 1.}, {b: 1.}, {c: 1.}, {a: 1.})[:2] == ({a: 1.}, []) and run({a: 1.}, {b: 1.}, {c: 1.}, {b: 1.})[:2] == ({}, [({a: 1., c: 1.}, {b: 1.})])          # 처음 기록으로 되돌리면 풀리고, 중간 기록으로 되돌리면 계속 기다린다
    assert run({a: 1.}, {b: 1.}, {c: 1.}, {a: 1., c: 1.})[:2] == ({a: 1., c: 1.}, [])                                                                              # 출처가 나란히 주면 서로 다른 배당이다
    W = ["2026-10-06", "2026-10-13", "2026-10-20", "2026-10-27", "2026-11-03", "2026-11-10"]                                                                        # 정상 주간 배당은 묶이지 않는다
    assert run(*[{d: .2 for d in W[:i + 1]} for i in range(6)])[:2] == ({d: .2 for d in W}, [])
    s = ["2026-10-07", *W[1:]]; div, ask, _, _ = run({W[0]: .2}, *[{d: .2 for d in s[:i + 1]} for i in range(6)]); assert div == {d: .2 for d in W[2:]} and ask == [({W[0]: .2}, {s[0]: .2, s[1]: .2})], (div, ask)      # 한 번 정정돼도 뒤의 주간 배당까지 이어서 묶지 않는다
    x = {**{d: .2 for d in W[:3]}, "2026-10-28": .2}; div, ask, _, _ = run({d: .2 for d in W[:4]}, x, {**x, W[4]: .2}); assert set(div) == set(W[:3]) and len(ask) == 1
    div, ask, log, note = run({a: 1.}, {a: 1.004}); assert div == {a: 1.004} and log == [{"d": a, "was": 1., "now": 1.004, "at": "z"}] and "정정" in note[0]           # 소액 정정도 이력에 남긴다
    assert run({a: 1.}, {a: 1.0000004})[2] == [] and run({a: 1.}, {b: 1.}, {b: 1.004})[1:3] == ([({a: 1.}, {b: 1.004})], [{"d": b, "was": 1., "now": 1.004, "at": "z"}])
    d2, ask, log, _ = F.events({a: 1.}, [], {a: .3333}, "2026-07-01", 3., "z"); assert (d2, log) == ({a: .3333}, [])                                                # 분할로 나눈 값의 반올림 차이는 정정이 아니다
    g = [{"was": {a: 1.}, "now": {b: 1.}, "at": "q"}]; assert F.events({}, g, {c: 1.}, "2026-07-01", 1., "z")[1] == [{"was": {a: 1., b: 1.}, "now": {c: 1.}, "org": [a], "at": "q"}]      # 11차까지 저장된 모양(org 없음)도 잇는다
    h = {"was": {a: 1., b: 1.}, "now": {c: 1.}, "at": "q"}; assert F.events({}, [h], {a: 1., c: 1.}, "2026-07-01", 1., "z")[:2] == ({a: 1.}, [{"was": {b: 1.}, "now": {c: 1.}, "at": "q"}])      # 묶인 확정 배당 둘 가운데 하나만 돌아오면 그것만 푼다
    k = "2026-10-12"; h = {"was": {a: 1.}, "now": {b: 1., k: 1.}, "at": "q"}; _, ask, _, note = F.events({}, [h], {k: 1.}, "2026-07-01", 1., "z"); assert ask == [{"was": {a: 1., b: 1.}, "now": {k: 1.}, "org": [a], "at": "q"}] and note == [], (ask, note)      # 전부터 묶여 있던 배당을 새로 온 것이라고 알리지 않는다
    z = 7                                                                                                                                                          # 무작위로 옮겨도 하나의 배당이 둘로 확정되지 않는다
    for _ in range(300):
        seq, q = [dt.date(2026, 9, 1)], None
        for _ in range(5): z = z * 48271 % 2147483647; seq.append(seq[-1] + dt.timedelta(days=z % 15 - 7))
        div, ask, _, _ = run(*[{d.isoformat(): 1.} for d in seq], first="2026-01-01"); assert len(div) + len(ask) == 1, (seq, div, ask)


def t40():
    def go(px, **over):                                               # 마지막 날의 봉만 바꾼다
        q = bars(D1); m = 1000 if px > 10000 else 1; q.update({f: [round(px, 4)] * len(q["d"]) for f in "ohlc"}, v=[9 + i % 2 for i in range(len(q["d"]))])
        for f, x in over.items(): q[f][-1] = x
        return F.why_not(q, None, D1, "KRW", cal=cal, now=NOW)
    assert go(100000.) is None and go(100000., h=100000., l=99900., o=100000.) is None
    assert "시가" in go(100000., l=99900., o=100009.) and "시가" in go(100000., l=99900., o=100001.) and "종가" in go(100000., h=100100., c=100101.)      # N07: 비싼 종목도 1원만 벗어나면 받지 않는다
    assert go(700., o=700.01) is None and "시가" in go(700., o=700.02) and go(.5, o=.5001) is None and "시가" in go(.5, o=.51)
    s = Store(); q = bars(D1); q["o"][-1] = q["h"][-1] + 1; o, r = s.build(src(A=q)); assert "px/A" not in o and "시가" in r["miss"]["A"]                      # 마지막 정상 저장 자료가 그대로 남는다
    # 정수, 소수, 저가주, 분할로 나눈 값, 가격이 아닌 값
    nan, inf = float("nan"), float("inf")
    for a, ok in (((100, 99, 101), True), ((100, 100, 100), True), ((99, 100, 101), False), ((12.34, 12.3, 12.4), True), ((.5, .4999, .5001), True), ((.12345, .1, .1234), True), ((.1236, .1, .1234), False), ((1., .9999, 1.), True), ((52460 / 50, 52459 / 50, 52460 / 50), True), ((100 / 3, 33.33, 33.34), True),
                  ((nan, 1, 2), False), ((1, nan, 2), False), ((1, 1, nan), False), ((inf, 1, 2), False), ((1, 1, inf), False), ((-5, -6, -4), False), ((1, -1, 2), False), ((0, 0, 1), False), ((None, 1, 2), False), (("1", 1, 2), False), ((True, 1, 2), False)):
        assert M.within(*a) is ok, a
    for px, high, ok in ((100000., 100000., True), (100009., 100000., False), (100.01, 100., True), (100.02, 100., False)): assert M.within(px, high * .9, high) == ok
    s = Store(); s.t["px/A"][1]["c"][-2] = 100000.; k = [100000. if i == len(s.t["px/A"][1]["d"]) - 2 else x for i, x in enumerate(s.t["px/A"][1]["c"])]; old = {**s.t["px/A"][1], "c": k}; n = {**bars(D1)}; j = n["d"].index(old["d"][-2])
    n["c"] = [100005. if i == j else x for i, x in enumerate(n["c"])]; got, fix, _ = F.merge(n, old, NOW); assert [(x["k"], x["was"], x["now"]) for x in fix if x["d"] == n["d"][j] and x["k"] == "c"] == [("c", 100000., 100005.)]      # 비싼 종목의 작은 정정도 이력에 남긴다




def t41():
    a, b, c = "2020-01-06", "2020-01-10", "2020-01-20"
    def run(*src, hist=True):
        div, ask, log = {}, [], []
        for x in src: div, ask, more, _ = F.events(div, ask, x, "2019-01-01", 1., "z", log if hist else ()); log += more
        return div, [(g["was"], g["now"]) for g in ask], log
    two, one = {a: .2, b: 3.}, {a: 3.2}
    W, X = ({}, [(two, one)]), ({}, [(one, two)])
    # 15차 N02. 합계가 같아도 배당락일이 다르면 그 사이에 산 사람의 권리가 달라진다. 두 기록을 모두 남기고 확정하지 않는다
    assert run(two, one)[:2] == W and run(two, one, one)[:2] == W and run(two, one, None)[:2] == W and run(two, one, {})[:2] == W, run(two, one)
    d, ask, _ = run(two, {a: 3.1}); assert (d, ask) == ({}, [(two, {a: 3.1})])                                       # 합계가 다를 때도 같다. 어느 쪽도 확정에 없다
    assert run(two, {a: 3.1}, {a: 3.1})[:2] == ({}, [(two, {a: 3.1})]) and run(two, {a: 3.1}, None)[:2] == ({}, [(two, {a: 3.1})]) and run(two, {a: 3.1}, {})[:2] == ({}, [(two, {a: 3.1})])      # 다시 받거나 통째로 빠져도 그대로다
    assert run(two, {a: 3.1}, {a: 3.15})[1] == [(two, {a: 3.15})] and run(two, {a: 3.1}, one)[:2] == W and run(two, {a: 3.1}, two)[:2] == (two, [])                                              # 또 고쳐지면 새 금액으로, 되돌아오면 푼다
    # 한 건이 둘로 나뉘어 와도 같다. 전 기록으로 돌아오면 풀리고, 되풀이해도 두 번 세지 않는다
    assert run(one, two)[:2] == X and run(one, two, two)[:2] == X and run(one, two, None)[:2] == X and run(one, two, one)[:2] == (one, []) and run(two, one, two)[:2] == (two, []) and run(two, one, two, one)[:2] == W, run(one, two)
    assert run(one, two, {a: .2, "2020-01-13": 3.})[:2] == ({}, [(one, {a: .2, "2020-01-13": 3.})]) and run(one, {a: .2, b: 2.9})[:2] == ({}, [(one, {a: .2, b: 2.9})]) and run(one, two, {a: .2})[:2] == ({}, [(one, {a: .2})])
    assert run(two, {a: .25, b: 3.})[:2] == ({a: .25, b: 3.}, []) and run(two, {a: .2})[:2] == (two, []) and run(two, {a: .2}, two)[:2] == (two, [])      # 한 건만 금액 정정, 그냥 사라짐, 다시 나타남
    assert run(two, {a: 3.2, b: 3.}, one)[:2] == W and run(two, {a: 3.2, b: 3.}, one, one)[:2] == W                         # 금액이 먼저 늘고 며칠 뒤에 옆 배당이 사라져도 처음 기록과 견줘 묶는다
    assert run(two, {a: 2., b: 3.}, {a: 2.})[:2] == ({a: 2., b: 3.}, [])                                                # 늘어난 만큼이 사라진 금액과 다르면 사라진 기록을 지우지 않는다
    assert run({a: .2, c: 3.}, one)[:2] == ({a: 3.2, c: 3.}, [])                                                        # 7일보다 먼 배당은 묶지 않는다
    for q in ({a: 2., "2020-01-08": 1.}, {a: 2.2, "2020-01-08": 1.}): assert run(two, q)[:2] == ({}, [(two, q)])           # 금액이 바뀌고 새 날짜도 오면 합계가 같든 다르든 함께 묶는다
    s = Store(); s.t["px/A"][1].update({"div": {"2026-12-15": .2, "2026-12-17": 3.}}); q = bars(D1); q["div"] = {"2026-12-15": 3.2}; o, r = s.build(src(A=q)); t = o["px/A"][0]; assert t["div"] == {} and [(g["was"], g["now"]) for g in t["divAsk"]] == [({"2026-12-15": .2, "2026-12-17": 3.}, {"2026-12-15": 3.2})] and t["divSrc"] == {"2026-12-15": 3.2} and any("받을 배당이 달라질 수 있어" in x for x in r["note"])      # 저장까지
    d, ask, log, _ = F.events({a: .2, b: 3.}, [], {a: 1.6}, "2019-01-01", 2., "z"); assert d == {} and [(g["was"], g["now"]) for g in ask] == [({a: .1, b: 1.5}, {a: 1.6})]       # 분할로 나눈 값끼리 견준다


def t42():
    row = lambda b, i: [b[k][i] for k in "ohlc"] + [b["v"][i] * .95]
    def two(b, chg=None, **x):
        r = {d: row(b, i) for i, d in enumerate(b["d"])}
        if chg: chg(r)
        return b | {"chk": {"src": "daum", "got": GOT, "rows": r}} | x
    o, r, _ = one(two(bars(D1)), bars(D0)); assert o["chk"] == {"src": "daum", "at": NOW.isoformat(timespec="seconds"), "day": D1, "n": 120, "off": [], "none": []} and "note" not in r
    # 다르면 칸마다 적고 값은 그대로 둔다. 갱신은 성공이고 안내가 남는다
    base = bars(D1); prev = base["d"][-2]
    def spoil(x): x[D1][3] += 3; x[prev][0] -= 1; x[prev][4] = 9 * 3.
    o, r, _ = one(two(bars(D1), spoil), bars(D0)); off = o["chk"]["off"]; assert [(x["d"], x["k"]) for x in off] == [(prev, "o"), (prev, "v"), (D1, "c")] and off[2]["px"] == base["c"][-1] and off[2]["other"] == base["c"][-1] + 3 and o["c"] == base["c"] and r["ok"] and sum("다른 출처와 다름" in x for x in r["note"]) == 3
    # 다음 날에도 다르면 처음 본 시각을 지키고 다시 알리지 않는다. 같아지면 이력으로 옮긴다
    late = at("2026-12-23T17:41:00+09:00"); p, r, _ = one(two(bars(D1), spoil), o, now=late); assert p is None and r["same"] == 1 and "note" not in r      # 견준 시각만 다른 것은 새로 저장하지 않는다
    q, r, _ = one(two(bars(D1), lambda x: x[D1].__setitem__(3, x[D1][3] + 3)), o, now=late); assert [x["seen"] for x in q["chk"]["off"]] == [off[2]["seen"]] and [(x["d"], x["k"], x["at"]) for x in q["chk"]["gone"]] == [(prev, "o", late.isoformat(timespec="seconds")), (prev, "v", late.isoformat(timespec="seconds"))] and "note" not in r
    # 받지 못하면 앞서 견준 결과를 그대로 두고 까닭을 적는다. 시세 갱신은 막지 않는다
    z, r, _ = one(bars(D1) | {"chk": {"src": "daum", "got": GOT, "err": "ConnectTimeout"}}, bars(D0) | {"chk": o["chk"]}); assert z["chk"]["off"] == off and z["chk"]["day"] == D1 and z["chk"]["err"] == "ConnectTimeout" and r["ok"] and any("견주지 못함" in x for x in r["note"])
    for bad in ({}, {"rows": {}}, {"rows": []}, "x"): z, r, _ = one(bars(D1) | {"chk": bad}, bars(D0)); assert z["chk"]["err"] and r["ok"] and "off" not in z["chk"], bad
    z, r, _ = one(bars(D1), bars(D0) | {"chk": o["chk"]}); assert z["chk"] == o["chk"]                                      # 옛 수집 도구가 만든 파일이면 앞 결과를 잇는다
    # 마지막 날의 봉이 아직 없거나 값이 이상하면 견준 것으로 세지 않는다
    for v in (None, [1, 2, 3], [100, 101, 99, 0, 5], [100, 101, 99, None, 5]):
        z, r, _ = one(two(bars(D1), lambda x: x.__setitem__(D1, v)), bars(D0)); assert z["chk"]["day"] == prev and z["chk"]["none"] == [D1] and any("아직 없어" in x for x in r["note"]), v
    z = one(two(bars(D1, k=2.), split={prev: 2.}), None)[0]; assert z["chk"]["n"] == 2                                      # 분할 앞의 가격은 기준이 달라 견주지 않는다
    z = one(two(bars(D1), lambda x: [v.__setitem__(4, 9 * 4) for v in x.values()]), bars(D0))[0]; assert len(z["chk"]["off"]) == F.LOG and z["chk"]["more"] == 120 - F.LOG
    # 장중에 모아 오늘 봉을 버려도 보관 기간만큼 남는다. 하루 모자라면 「거래일이 줄어듦」으로 거부된다
    kp, O.KEEP = O.KEEP, 20
    try:
        p = collect("2026-12-23", "2026-12-23T11:50:00+09:00", "2026-12-23T11:50:00+09:00", KR, "005930.KS", "KRW", 100); assert len(p["d"]) == 20 and p["d"][-1] == "2026-12-22" and p["live"]["d"] == "2026-12-23"
        p = collect("2026-12-23", "2026-12-23T15:30:10+09:00", "2026-12-23T16:35:00+09:00", KR, "005930.KS", "KRW", 100); assert len(p["d"]) == 20 and p["d"][-1] == "2026-12-23" and "live" not in p
    finally:
        O.KEEP = kp
    # 수집: 두 번 해 보고 안 되면 까닭만 남긴다. 미국 종목은 부르지 않는다
    keep, n = (O.get, O.time), []; O.time = types.SimpleNamespace(sleep=lambda s: None, time=lambda: NOW.timestamp())
    try:
        O.get = lambda url, **kw: n.append(kw["params"]["page"]) or types.SimpleNamespace(status_code=200, json=lambda: {"data": [{"date": f"2026-12-{31 - 10 * kw['params']['page'] - i:02d} 00:00:00", "openingPrice": 1, "highPrice": 2, "lowPrice": 1, "tradePrice": 2, "accTradeVolume": 7} for i in range(0, 10, 3)]})
        g = O.second("005930.KS", "KRW", [("2026-12-08",), ("2026-12-18",)])["chk"]; assert n == [1, 2] and list(g["rows"]) == ["2026-12-08", "2026-12-11", "2026-12-12", "2026-12-15", "2026-12-18"] and g["rows"]["2026-12-08"] == [1, 2, 1, 2, 7]
        with contextlib.redirect_stderr(io.StringIO()):
            O.get = lambda url, **kw: n.append(0) or types.SimpleNamespace(status_code=500); n.clear(); g = O.second("005930.KS", "KRW", [("2026-12-08",)])["chk"]; assert n == [0, 0] and "HTTP 500" in g["err"] and "rows" not in g and O.second("SPY", "USD", [("2026-12-08",)]) == {} and n == [0, 0]
    finally:
        O.get, O.time = keep


def t43():
    """승인받아 바로잡은 지난 종가는 다음 갱신에서 되돌아가지 않는다"""
    old = bars(D0); i = old["d"].index("2026-12-14"); old["c"][i], old["o"][i], old["h"][i], old["l"][i] = 103., 100., 105., 99.; q = [100., 105., 99., 101.]
    row = {"tk": "A", "d": "2026-12-14", "was": 103., "now": 101., "naver": q, "daum": [*q, 7.]}
    P = {"A": {"data": copy.deepcopy(old), "version": 4}}; put_ = lambda **x: F.correct(copy.deepcopy(P), [row | x], "z")
    out, done, held = put_(); new, ver = out["px/A"]; assert (len(done), held, ver) == (1, [], 4) and new["c"][i] == 101. and [k for k in new if new[k] != old.get(k)] == ["c", "cor", "fix"] and sum(a != b for a, b in zip(new["c"], old["c"])) == 1
    assert new["fix"][-1] == {"d": "2026-12-14", "k": "c", "was": 103., "now": 101., "at": "z", "by": "cor"} and new["cor"][0]["src"] == {"naver": q, "daum": q}
    for bad, word in (({"was": 102.}, "변경 전 값"), ({"d": "2026-12-13"}, "저장된 날이 없음"), ({"tk": "Z"}, "저장된 날이 없음"), ({"daum": [100., 105., 99., 102.]}, "서로 다름"), ({"now": 102.}, "승인받은 값"), ({"naver": None}, "온전하지"), ({"daum": []}, "온전하지"),
                      ({"naver": [50., 52.5, 49.5, 101.], "daum": [50., 52.5, 49.5, 101.]}, "조정 기준")):
        out, done, held = put_(**bad); assert not out and not done and word in held[0]["why"], (bad, held)
    P["A"]["data"]["split"] = {"2026-12-18": 2.}; assert "액면분할" in put_()[2][0]["why"]; P["A"]["data"]["split"] = {}
    ok = row | {"d": "2026-12-15", "was": old["c"][i + 1], "now": old["c"][i + 1] + .5}; ok["naver"] = ok["daum"] = [old[f][i + 1] for f in "ohl"] + [ok["now"]]
    out, done, held = F.correct(copy.deepcopy(P), [row, row, ok | {"tk": "Z"}, ok], "z"); assert len(done) == 2 and [x["why"] for x in held] == ["이미 바로잡은 날임", "저장된 날이 없음"] and len(out["px/A"][0]["cor"]) == 2      # 한 건이 보류여도 나머지는 진행한다
    # 출처가 틀린 값을 계속 준다. 갱신하고 또 갱신해도 바로잡은 값이다
    def feed(c, had, **x):
        b = bars(D1); j = b["d"].index("2026-12-14"); b["o"][j], b["h"][j], b["l"][j], b["c"][j] = 100., 105., 99., c; b.update(x); o, r, _ = one(b, copy.deepcopy(had)); return o, r, j
    o, r, j = feed(103., new); assert o["c"][j] == 101. and o["cor"] == new["cor"] and o["fix"] == new["fix"] and r["ok"] and "note" not in r and o["d"][-1] == D1
    p, r, j = feed(103., o); assert p is None and r["same"] == 1                                        # 달라진 것이 없으면 새로 저장하지 않는다
    # 출처가 스스로 고쳤다 / 제3의 값을 준다 / 빈 값을 준다
    p, r, j = feed(101., new); assert p["c"][j] == 101. and p["cor"][0]["same"] and p["fix"] == new["fix"] and "note" not in r
    z, r, j = feed(103., p); assert z is None                                                           # 고쳤다가 다시 틀려도 그대로다
    p, r, j = feed(102., new); assert p["c"][j] == 101. and p["cor"][0]["odd"]["px"] == 102. and any("102을 새로 줌" in x for x in r["note"]), r
    z, r, j = feed(102., p); assert z is None and "note" not in r                                       # 같은 값은 한 번만 알린다
    p, r, j = feed(None, new); assert p is None and "가격이 비었거나" in r["miss"]["A"]
    # 바로잡지 않은 종목은 종전과 같다
    p, r, j = feed(103., old); assert p["c"][j] == 103. and "cor" not in p
    # 액면분할로 지난 값이 모두 나뉘면 바로잡은 값도 함께 나눈다
    half = lambda b: b | {f: [x / 2 for x in b[f]] for f in "ohlc"} | {"v": [x * 2 for x in b["v"]]}
    b = bars(D1); j = b["d"].index("2026-12-14"); b["o"][j], b["h"][j], b["l"][j], b["c"][j] = 100., 105., 99., 103.; p, r, _ = one(half(b) | {"split": {D1: 2.}}, copy.deepcopy(new)); assert p["c"][j] == 50.5 and (p["cor"][0]["was"], p["cor"][0]["now"]) == (51.5, 50.5), r


def extra():
    assert M.expiring(at("2027-11-01T00:00:00+00:00")) is None and M.expiring(at("2027-11-01T00:00:00+00:00") + dt.timedelta(days=1)) == {"to": "2027-12-31", "left": 59} and M.expiring(at("2027-10-31T00:00:00+00:00")) is None or M.WARN == 60 and M.expiring(at("2027-11-01T00:00:00+00:00")) == {"to": "2027-12-31", "left": 60}
    assert all(cal["checked"][c]["on"] and cal["checked"][c]["src"] for c in M.ZONE)
    # 앞선 저장이 끊기거나 양이 넘쳐 미뤄진 것은 거부가 아니다. 이미 받은 파일을 다시 쓴다
    keep, F.FILES = F.FILES, 2; s, h = Store(), Hub(made("16:35")); assert go(s, h) == ("COLLECT", 0) and s.need() and go(s, h) == ("COLLECT", 0) and not s.need(); F.FILES = keep
    x = fx(); x["c"][60] = 1306.; o, r = Store().build(src(fx=x)); assert o["meta/app"][0]["fxRun"]["fix"] == [{"d": x["d"][60], "was": 1300., "now": 1306.}]        # 바뀐 지난 환율도 남긴다


def t44():                               # 15차. 국내 애프터마켓이 열려 있는 동안 받은 그날의 거래량은 나중에 달라진다. 고침으로 적지 않되, 가격과 지난 날의 거래량은 그대로 적는다
    was, now = bars(D0, got="2026-12-22T16:41:00+09:00"), bars(D1)
    was["d"], new = now["d"][:-1], copy.deepcopy(now)
    for k in "ohlcv":
        was[k] = now[k][:-1]
    was["v"] = [*was["v"][:-1], was["v"][-1] * 2]
    assert F.merge(copy.deepcopy(new), was, NOW)[1] == []
    was["v"][-3] *= 2
    assert [(x["d"], x["k"]) for x in F.merge(copy.deepcopy(new), was, NOW)[1]] == [(was["d"][-3], "v")]
    was["v"][-3] = now["v"][len(was["d"]) - 3]
    was["c"] = [*was["c"][:-1], was["c"][-1] + 3]
    assert [(x["d"], x["k"]) for x in F.merge(copy.deepcopy(new), was, NOW)[1]] == [(D0, "c")]
    was["c"][-1] -= 3
    assert [(x["d"], x["k"]) for x in F.merge(copy.deepcopy(new), {**was, "got": "2026-12-23T09:00:00+09:00"}, NOW)[1]] == [(D0, "v")]      # 다음 날 받은 것은 끝난 값이다
    assert [(x["d"], x["k"]) for x in F.merge(copy.deepcopy({**new, "ccy": "USD"}), {**was, "ccy": "USD"}, NOW)[1]] == [(D0, "v")]


def t45():                               # 19차. 마감 직후에 받은 거래량은 확정 전으로 적고, 다음 날 정식 종가와 함께 받은 뒤에만 뺀다. 값은 바꾸지 않는다
    k = bars(D1, got=D1 + "T16:41:00+09:00")
    assert F.soft_days(k) == [D1] and F.soft_days({**k, "got": D1 + "T23:59:00+09:00"}) == [D1] and F.soft_days({**k, "got": None}) == [D1]
    n = {**k, "got": (dt.date.fromisoformat(D1) + dt.timedelta(days=1)).isoformat() + "T07:41:00+09:00"}
    assert F.soft_days(n) == [] and F.soft_days({**n, "fill": {D1: {}}}) == [D1] and F.soft_days({**n, "fill": {k["d"][3]: {}}}) == [k["d"][3]]
    assert F.soft_days({**n, "ccy": "USD"}) == [D1]                                                                          # 국내 오전 7시 41분은 미국에서 아직 그날이다
    # 새로 받은 자료에 거래량이 없어 전의 값을 이으면, 그 값이 확정 전이었는지도 이어진다
    q = {**n, "kept": [{"d": D1, "k": "v", "px": 9}]}
    assert F.soft_days(q, {**k, "vsoft": [D1]}) == [D1] and F.soft_days(q, k) == [D1] and F.soft_days(q, {**k, "vsoft": []}) == [] and F.soft_days({**q, "kept": [{"d": D1, "k": "o", "px": 9}]}, k) == []
    # 저장된 뒤 다음 날이 되면 다시 받을 일이 남는다. 받아 확정하면 거래량이 같아도 한 번 저장하고, 그 뒤에는 할 일이 없다
    s, one = Store(), src(); s.save(s.build(one)[0]); m, p = s.read()
    assert all(p[x]["data"]["vsoft"] == [D1] for x in "ABC") and F.is_done("KRW", m["data"], p, D1)
    late = at((dt.date.fromisoformat(D1) + dt.timedelta(days=1)).isoformat() + "T07:45:00+09:00")
    assert F.state("KRW", m["data"], p, D1, NOW) == "DONE" and F.state("KRW", m["data"], p, D1, late) == "VOLUME" and F.after("KRW", m["data"], p, D1, late) == m["data"]["runs"]["KRW"]["at"] and F.after("KRW", m["data"], p, D1, NOW) is None
    g = (late - dt.timedelta(minutes=2)).isoformat(); two = src(generated=g, fx={**fx(), "got": g}); two["tickers"] = {x: {**bars(D1), "got": g} for x in "ABC"}; two["tickers"]["A"]["v"][-1] = 7
    out, run = F.build("KRW", m, p, two, D1, late); assert run["ok"] and {k for k in out} == {"px/A", "px/B", "px/C", "meta/app"} and out["px/A"][0]["vsoft"] == [] and out["px/A"][0]["v"][-1] == 7 and out["px/B"][0]["v"] == p["B"]["data"]["v"]
    s.save(out); m, p = s.read(); assert F.state("KRW", m["data"], p, D1, late) == "DONE" and s.mine == {k: s.t[k][1] for k in s.mine}

for no, name, f in (("T01", "정상 거래일 오후 1시 가격을 마감 후 수신", t01), ("T02", "미국 조기 폐장일 오후 1시 가격", t02), ("T03", "국내 수능일 오후 3시 40분", t03), ("T04", "확정 대기시간 이전 생성 자료 재사용", t04), ("T05", "기존 120일 자료가 10일로 감소", t05), ("T06", "거래량 음수", t06), ("T07", "거래량 0", t07), ("T08", "시가가 고가보다 높음", t08), ("T09", "저가가 고가보다 높음", t09), ("T10", "존재하지 않는 날짜", t10), ("T11", "환율 미래 날짜", t11), ("T12", "환율 중복과 역순", t12), ("T13", "비정상적인 환율 급변", t13), ("T14", "종목 전체 실패와 환율 변경 동시 발생", t14), ("T15", "신규 관심 종목 수집 실패", t15), ("T16", "기존 배당이 빈 객체로 변경", t16), ("T17", "실제 액면분할과 가격 단위 오류", t17), ("T18", "갱신 중 다른 기기의 자료 변경", t18), ("T19", "일부 종목만 저장 성공", t19), ("T20", "확정 종가의 사후 정정", t20), ("T21", "현재보다 미래인 수집 시각", t21), ("T22", "장중 가격이 fill에 들어 있고 수집 시각만 정상", t22), ("T23", "기존 정상 시가가 None으로 변경", t23), ("T24", "마지막 날 이전 거래량 0과 가격 변동", t24), ("T25", "시가 누락과 거래량 0", t25), ("T26", "신규 종목 10일치, 상장일 없음", t26), ("T27", "잘못된 환율로 저장 실패 후 재시도", t27), ("T28", "환율과 가격 정정의 정확히 1%, 5% 경계", t28), ("T29", "7일 간격의 서로 다른 배당", t29), ("T30", "대체 종가 저장 후 같은 날 정식 종가 도착", t30), ("T31", "마감 이후 9분 59초, 10분, 10분 1초", t31), ("T32", "보관 기간 안에 액면분할 두 번 발생", t32), ("T33", "가격 정정 이력 50개 초과", t33), ("T34", "단일 종목이 저장 가능한 최대 용량 초과", t34), ("T35", "여러 거래일 수집 중단 후 재개", t35), ("T36", "서머타임 전환 주간 예약 실행", t36), ("T37", "빠진 시가와 거래량은 최근 3거래일만 이음", t37), ("T38", "정정인지 다른 배당인지 알 수 없는 배당", t38), ("T39", "날짜와 금액이 이어서 바뀌는 배당", t39), ("T40", "봉의 범위는 저장 자릿수까지만 봐줌", t40), ("T41", "합쳐지거나 나뉜 배당을 두 번 세거나 저절로 확정하지 않음", t41), ("T42", "국내 새 종가를 다른 출처와 견주어 표시만 함", t42), ("T43", "승인받아 바로잡은 지난 종가가 다음 갱신에서 되돌아가지 않음", t43), ("T44", "국내 애프터마켓 동안 받은 거래량", t44), ("T45", "마감 직후 받은 거래량은 다음 날 다시 받아 확정할 때까지 확정 전으로 표시함", t45), ("달력", "달력 만료 알림, 미뤄진 저장, 바뀐 환율의 기록", extra), ("추가", "시세 갱신이 매매 · 입출금 · 점검 · 관심 · 설정 기록을 바꾸지 않음", own)):
    case(no, name, f)
print(f"시세 갱신 모의 시험 {len(done)}개 모두 통과")
