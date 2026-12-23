# python3 feed_cases_test.py      9차 검토에서 정한 시세 갱신 시험 20가지(T01-T20)와 사용자 기록이 바뀌지 않는 시험. 인터넷과 실제 저장소에 접속하지 않는 모의 시험이다
import contextlib, copy, datetime as dt, io, json, os, sys, tempfile, types
import market_days as M, ohlcv as O, pilot_feed as F

at, N = dt.datetime.fromisoformat, 40
NY, KR, GOT = "America/New_York", "Asia/Seoul", "2026-12-23T16:35:00+09:00"
NOW, D0, D1, cal = at("2026-12-23T16:41:00+09:00"), "2026-12-22", "2026-12-23", M.calendar()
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
    return {"ccy": ccy, "name": "x", "d": d, "o": [x * k for x in b], "h": [x * k * 1.01 for x in b], "l": [x * k * .99 for x in b], "c": [x * k for x in b], "v": [9] * n, "div": {}, "split": {}, "got": got}


fx = lambda: {"d": days("USD", 120, D0), "c": [1300.] * 120}
def src(**x):
    s = {"generated": GOT, "failed": [], "fx": fx(), "tickers": {k: bars(D1) for k in "ABC"}}
    s.update({k: v for k, v in x.items() if k in s}); s["tickers"].update({k: v for k, v in x.items() if k not in s}); return s


class Store:
    """화면 저장소 흉내. 한 번의 저장은 모두 되거나 모두 안 된다. 판 번호가 다르면 거부한다. 끊김을 흉내 낼 때만 일부를 저장한다"""
    def __init__(self):
        self.t = {f"px/{k}": [3, bars(D0)] for k in "ABC"}; self.t["px/U"] = [3, bars(D0, ccy="USD")]
        self.t["meta/app"] = [7, {"generated": "옛날", "order": ["U", "A", "B", "C"], "fx": fx(), "runs": {"USD": {"ok": True, "day": D0, "okAt": "u"}, "KRW": {"ok": True, "day": D0, "okAt": "어제", "due": D0}}, "fxRun": {"ok": True, "okAt": "어제", "day": D0}}]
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
    refused(put("v", -1, 0), "거래량이 0"); b = put("v", -1, 0); b["novol"] = [D1]; refused(b, "거래량이 0")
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
    assert m["fx"] == fx() and r["ok"] and "px/A" in o and not m["fxRun"]["ok"] and word in m["fxRun"]["why"] and m["fxRun"]["okAt"] == "어제" and m["fxRun"]["day"] == D0, m["fxRun"]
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
    b = bars(D1); b["div"] = {"2026-09-30": 1.5, D1: 1.6}; assert s.build(src(A=b))[0]["px/A"][0]["div"] == b["div"]                                                                               # 하루 옮겨진 것은 정정이다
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
    s = Store(); a = s.t["px/A"][1]; a["fill"] = {D0: {"px": a["c"][-1], "at": "마감"}}; b = bars(D1); b["c"][-2] += .5; o, r = s.build(src(A=b)); q = o["px/A"][0]; assert q["filled"] == [{"d": D0, "px": a["c"][-1], "at": "마감", "final": b["c"][-2], "seen": NOW.isoformat()}] and not q.get("fill") and q["fix"][0]["d"] == D0
    b = bars(D1); [b[k].pop(-2) for k in F.KEYS]; o, r = s.build(src(A=b)); q = o["px/A"][0]; assert q["d"][-2] == D0 and q["c"][-2] == a["c"][-1] and q["fill"] == a["fill"] and "filled" not in q
    b = bars(D1); [b[k].pop(-2) for k in F.KEYS]; refused(b, "빠짐", "B")                                                                                      # 보완한 날이 아니면 전처럼 거부한다


def own():
    s = Store()
    for x in (src(), src(A=bars(D0)), src(A=bars(D1, k=.02), fx=None), {**src(), "tickers": {}}):
        o, r = s.build(x); assert all(k == "meta/app" or k.startswith("px/") for k in o); s.save(o); assert s.untouched()
    o, r = s.build(None, failed="접속 실패"); assert set(o) == {"meta/app"} and s.save(o) and s.untouched()


for no, name, f in (("T01", "정상 거래일 오후 1시 가격을 마감 후 수신", t01), ("T02", "미국 조기 폐장일 오후 1시 가격", t02), ("T03", "국내 수능일 오후 3시 40분", t03), ("T04", "확정 대기시간 이전 생성 자료 재사용", t04), ("T05", "기존 120일 자료가 10일로 감소", t05), ("T06", "거래량 음수", t06), ("T07", "거래량 0", t07), ("T08", "시가가 고가보다 높음", t08), ("T09", "저가가 고가보다 높음", t09), ("T10", "존재하지 않는 날짜", t10), ("T11", "환율 미래 날짜", t11), ("T12", "환율 중복과 역순", t12), ("T13", "비정상적인 환율 급변", t13), ("T14", "종목 전체 실패와 환율 변경 동시 발생", t14), ("T15", "신규 관심 종목 수집 실패", t15), ("T16", "기존 배당이 빈 객체로 변경", t16), ("T17", "실제 액면분할과 가격 단위 오류", t17), ("T18", "갱신 중 다른 기기의 자료 변경", t18), ("T19", "일부 종목만 저장 성공", t19), ("T20", "확정 종가의 사후 정정", t20), ("추가", "시세 갱신이 매매 · 입출금 · 점검 · 관심 · 설정 기록을 바꾸지 않음", own)):
    case(no, name, f)
print(f"시세 갱신 모의 시험 {len(done)}개 모두 통과")
