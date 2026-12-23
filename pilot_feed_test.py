# python3 pilot_feed_test.py      시세 갱신의 날짜 판단, 자료 확인, 실패 처리, 중복 실행 방지를 확인한다. 인터넷에 접속하지 않는다
import copy, datetime as dt, json, ntpath, os, posixpath, tempfile
import pilot_feed as F

at = lambda s: dt.datetime.fromisoformat(s)
due = lambda c, s: F.due_day(c, at(s))
# 한국 시간 기준. 국내 16:30, 미국 07:30(겨울) / 06:30(서머타임) 부터 새 종가를 본다
assert [due("KRW", f"2026-12-23T{t}:00+09:00") for t in ("15:31", "16:29", "16:30")] == ["2026-12-22", "2026-12-22", "2026-12-23"]
assert [due("USD", f"2026-12-23T{t}:00+09:00") for t in ("06:05", "07:29", "07:30")] == ["2026-12-21", "2026-12-21", "2026-12-22"]
assert [due("USD", f"2026-07-08T{t}:00+09:00") for t in ("06:29", "06:30")] == ["2026-07-06", "2026-07-07"]
assert due("USD", "2026-12-26T07:41:00+09:00") == "2026-12-24" and due("KRW", "2026-12-25T16:41:00+09:00") == "2026-12-24"       # 성탄절
assert due("KRW", "2026-12-31T16:41:00+09:00") == "2026-12-30" and due("USD", "2027-01-01T07:41:00+09:00") == "2026-12-31"        # 한쪽만 휴장
assert due("KRW", "2026-12-27T16:41:00+09:00") == "2026-12-24"                                                                    # 주말
try:
    F.due_day("USD", at("2028-01-05T07:41:00+09:00")); assert False
except SystemExit:
    pass

cal, GOT = F.calendar(), "2026-12-23T16:35:00+09:00"
def days(ccy, n, end):
    o, d = [], dt.date.fromisoformat(end)
    while len(o) < n:
        if F.is_open(ccy, d, cal):
            o.insert(0, d.isoformat())
        d -= dt.timedelta(days=1)
    return o
def bars(ccy, end, n=120, k=1.):
    d = days(ccy, n, end); base = [100 + (dt.date.fromisoformat(x).toordinal() % 17) for x in d]
    return {"ccy": ccy, "name": "x", "d": d, "o": [b * k for b in base], "h": [b * k * 1.01 for b in base], "l": [b * k * .99 for b in base], "c": [b * k for b in base], "v": [9] * n, "div": {}, "split": {}, "fill": {}, "novol": [], "pxAt": None, "got": GOT}
fx = lambda end: {"d": days("USD", 120, end), "c": [1300.] * 120, "got": GOT}
NOW, D0, D1 = at("2026-12-23T16:41:00+09:00"), "2026-12-22", "2026-12-23"
F.clock = lambda: NOW
px = {k: {"id": k, "version": 3, "data": bars(c, D0)} for k, c in (("A", "KRW"), ("B", "KRW"), ("U", "USD"))}
meta = {"id": "app", "version": 7, "data": {"generated": "옛날", "order": ["U", "A", "B"], "fx": fx(D0), "runs": {"KRW": {"ok": True, "okAt": "어제", "day": D0}, "USD": {"ok": True, "day": D0}}}}
src = lambda **x: {"generated": GOT, "failed": [], "fx": fx(D0), "tickers": {"U": bars("USD", D0), "A": bars("KRW", D1), "B": bars("KRW", D1), **x}}
go = lambda s, **x: F.build("KRW", meta, px, s, D1, NOW, **x)

out, run = go(src())
assert set(out) == {"px/A", "px/B", "meta/app"} and out["px/A"][1] == 3 and out["meta/app"][1] == 7 and run["ok"] and run["day"] == D1 and run["okAt"] == run["at"]
m = out["meta/app"][0]; assert m["generated"] == GOT and m["runs"]["USD"] == meta["data"]["runs"]["USD"] and m["tradingDay"] == D1 and meta["data"]["generated"] == "옛날"
# 문제가 있는 종목은 옛 자료를 그대로 두고 이유를 남긴다
def one(change, word):
    b = bars("KRW", D1); r = change(b); b = r if isinstance(r, dict) else b
    o, r = go(src(B=b)); assert "px/B" not in o and "px/A" in o and not r["ok"] and r["okAt"] == "어제" and word in r["miss"]["B"], (word, r)
one(lambda b: bars("KRW", D0), "종가가 없음")
one(lambda b: bars("KRW", "2026-12-24"), "확정되지 않은")
one(lambda b: b["c"].__setitem__(5, 0), "0")
one(lambda b: b["c"].__setitem__(-1, b["h"][-1] * 1.2), "벗어남")
one(lambda b: b["v"].pop(), "길이")
one(lambda b: b["d"].__setitem__(4, b["d"][3]), "순서")
one(lambda b: [b[k].pop(60) for k in F.KEYS] and None, "빠짐")
one(lambda b: [b[k].__setitem__(i, b[k][i] * 1.05) for k in "ohlc" for i in (50, 51, 52)] and None, "다름")
s = src(); del s["tickers"]["B"]; o, r = go(s); assert "px/B" not in o and r["miss"]["B"] == "수집 실패"
b = bars("KRW", D1, k=.02); b["split"] = {D1: 50.}; o, r = go(src(B=b)); assert r["ok"] and "px/B" in o      # 분할 기록이 있으면 받는다
b = bars("KRW", D1); b["div"] = None; b["live"] = {"d": "2026-12-24"}; px["B"]["data"]["div"] = {"2026-09-29": 1}
o, r = go(src(B=b)); assert o["px/B"][0]["div"] == {"2026-09-29": 1} and "live" not in o["px/B"][0]
# 환율만 받지 못하면 종목은 갱신하고, 환율의 실패를 따로 적는다. 다음 확인에서 다시 받게 한다
s = src(); s["fx"] = None; o, r = go(s); q = o["meta/app"][0]; assert q["fx"] == meta["data"]["fx"] and r["ok"] and "px/A" in o and q["fxRun"]["ok"] is False and q["fxRun"]["why"] and q["fxRun"]["day"] == D0
assert not F.is_done("KRW", q, {k: {"data": o["px/" + k][0]} for k in "AB"}, D1)
# 모두 실패하면 시세와 갱신 시각을 건드리지 않는다
for o, r in (go(None, failed="접속 실패"), go(src(A=bars("KRW", D0), B=bars("KRW", D0)))):
    assert set(o) == {"meta/app"} and not r["ok"] and r["why"] and r["okAt"] == "어제" and r["day"] == D0 and o["meta/app"][0]["generated"] == "옛날"
assert "임시 휴장" in r["why"]
# 새로 더한 종목은 판 번호 없이 만든다
o, r = go(src(N=bars("KRW", D1))); assert o["px/N"][1] is None and r["ok"]

done = lambda p, x, d: F.is_done("KRW", x, p, d)
new = {**px, **{k: {"data": out["px/" + k][0]} for k in "AB"}}
assert not done(px, meta["data"], D1) and done(px, meta["data"], D0) and done(new, m, D1)
x = copy.deepcopy(m); x["runs"]["KRW"]["ok"] = False; assert not done(new, x, D1)


class Hub:                                        # 수집 작업을 흉내 낸다
    def __init__(self, files, busy=False, end="success"):
        self.files, self.end, self.n, self.left = files, end, 0, 2
        self.runs = [{"id": 5, "status": "in_progress" if busy else "completed", "conclusion": None if busy else "success"}]
    def __call__(self, *a, raw=False):
        if "POST" in a:
            self.n += 1; self.left = 2; self.runs.insert(0, {"id": 5 + self.n, "status": "queued", "conclusion": None}); return b""
        if raw:
            return json.dumps(self.files[0]).encode()
        r = self.runs[0]
        if r["status"] != "completed":
            self.left -= 1
            if not self.left:
                r["status"], r["conclusion"] = "completed", self.end
                if self.end == "success" and len(self.files) > 1: self.files.pop(0)
        return {"workflow_runs": copy.deepcopy(self.runs)}
old = src(A=bars("KRW", D0), B=bars("KRW", D0))
with tempfile.TemporaryDirectory() as tmp:
    f = os.path.join(tmp, "f.json"); run_ = lambda h: F.collect("KRW", D1, f, h, lambda s: None)
    h = Hub([src()]); assert "이미" in run_(h) and h.n == 0                                   # 새 자료가 있으면 돌리지 않는다
    h = Hub([old, src()]); run_(h); assert h.n == 1 and json.load(open(f)) == src()
    h = Hub([old, src()], busy=True); assert "기다림" in run_(h) and h.n == 0                 # 돌고 있으면 기다린다
    h = Hub([old, old, src()]); run_(h); assert h.n == 2                                      # 한 번 더
    h = Hub([old]); assert "모자람" in run_(h) and h.n == 2                                   # 많아야 두 번
    h = Hub([old], end="failure"); assert "failure" in run_(h) and h.n == 2
    h = Hub([old]); h.left = 10**9
    class Stuck(Hub):
        def __call__(self, *a, raw=False):
            r = super().__call__(*a, raw=raw); self.left = 10**9; return r
    try:
        run_(Stuck([old])); assert False
    except RuntimeError as e:
        assert "제시간" in str(e)
# 권한이 없을 때는 브랜치에 있는 새 자료만 쓴다
class R:
    def __init__(self, out=b"", code=0): self.stdout, self.returncode = out, code
with tempfile.TemporaryDirectory() as tmp:
    f = os.path.join(tmp, "g.json"); g = lambda s, code=0: F.from_git("KRW", D1, f, lambda a, **k: R(json.dumps(s).encode()) if a[1] == "show" else R(code=code))
    assert not g(old) and not g(src(), 1) and not os.path.exists(f) and g(src()) and json.load(open(f)) == src()
# 저장 폴더. 운영체제마다 다른 경로 구분자로도 같은 결과여야 한다
for P, root, other in ((posixpath, "/home/user/repo", "/home/other/out"), (ntpath, "C:\\Users\\me\\repo", "D:\\work\\out")):
    alt = P.join(root, "pullback", "private", "feed", "out-KRW"); go_ = lambda x: F.out_dir(x, "KRW", root, P)
    assert go_(P.join(root, "a", "out")) == P.join(root, "a", "out") and go_(P.join(root, "a", "..", "..", "x")) == alt
    assert go_(other) == go_(root + "-x" + P.sep + "out") == go_(root) == go_(P.dirname(root)) == alt, P.__name__
assert F.out_dir("C:/Users/ME/repo/a", "KRW", "C:\\Users\\me\\repo", ntpath) == "C:\\Users\\ME\\repo\\a"                            # 윈도우는 / 와 대소문자를 가리지 않는다
assert F.out_dir(os.path.join(F.HERE, "a", "out"), "USD") == os.path.join(F.HERE, "a", "out") and F.out_dir(os.path.join(tempfile.gettempdir(), "out"), "KRW") == os.path.join(F.HERE, "pullback", "private", "feed", "out-KRW")
print("시세 갱신 시험 통과: 휴장일, 서머타임, 미확정 종가, 실패 처리, 중복 실행 방지")
