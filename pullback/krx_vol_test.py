#!/usr/bin/env python3
"""거래량 비교 함수(krx_third.py, krx_odd.py)의 시험. 값은 지어낸 것이고 접속하지 않는다. krx_rule6.test.js 가 같은 표(krx_vol_cases.json)를 쓴다"""
import json, os, sys, types
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "pullback")]
sys.modules.setdefault("requests", types.ModuleType("requests"))
import krx_odd as O, krx_third as T  # noqa: E402

n = 0
for a, b, want in json.load(open(os.path.join(ROOT, "pullback", "krx_vol_cases.json"), encoding="utf-8"))["kind"]:
    got = T.kind(a, b)
    assert got == want, (a, b, got, want)
    n += 1
assert T.num("1e7") == 1e7 and T.num("-5") == -5 and T.num("1,234") == 1234 and T.num("12abc") is None and T.num("") is None and T.num(float("nan")) is None and T.num(True) is None      # 부호와 지수를 지우지 않는다
g = {"a": [101, 1], "b": [100, 1], "c": [32764449.999999996, 1], "d": [93, 1], "e": [0, 1], "f": [None, 1], "h": [109, 1]}
q = {"a": 101, "b": 109, "c": 32764450, "d": 100, "e": 5, "f": 5, "h": 101, "i": 7}
r = T.same(g, q, list("abcdefhi"))
assert [r[k] for k in ("n", "exact", "cut", "offN", "snap", "less", "tens")] == [5, 2, 1, 2, 1, 2, 2], r
assert r["off"] == [["d", 93, 100, -7.0], ["h", 109, 101, 7.9208]] and r["max"] == 8.2569 and r["none"] == {"제3출처 0": 1, "제3출처 자료 없음": 2}, r      # 비율은 기준 출처로 나눈다. 93/100 은 7% 적은 것이고, 가장 큰 차이 8.2569% 는 100/109 다
assert r["n"] + sum(r["none"].values()) == 8 and T.same({}, {}, [])["max"] == 0      # 빠진 날 없이 모두 센다
n += 3

assert [O.wide(x, 100) for x in (102, 98, 102.01, 97.99, 100)] == [False, False, True, True, False]      # 정확히 2% 는 넘은 것이 아니다. krx_fill.js 와 같다
day = lambda i: f"2020-01-{i:02d}"
t = {"d": [day(i) for i in range(1, 11)], "c": [100] * 10, "v": [5] * 9 + [0]}
bar = lambda c=100, v=5: [c, c, c, c, v]
A, B = {day(i): bar() for i in range(1, 11)}, {day(i): bar() for i in range(1, 11)}
del A[day(1)], B[day(2)], A[day(3)], B[day(3)]
A[day(4)], B[day(5)], A[day(6)], A[day(7)], A[day(8)], A["2020-01-11"], A["2019-01-01"] = bar(v=0), bar(v=0), bar(200), bar(v=None), [100, 100, 0, 100, 5], bar(), bar()
z = O.blind(t, A, B, day(1), {day(9)})
assert z == {"네이버에 봉이 없음": [day(1), day(3)], "다음에 봉이 없음": [day(2), day(3)], "네이버의 거래량이 비었거나 0": [day(4), day(7)], "다음의 거래량이 비었거나 0": [day(5)], "가격 기준이 다름(분할)": [day(6)], "네이버의 가격이 비었거나 0": [day(8)], "거래 정지일": [day(9)], "원본의 거래량이 0": [day(10)]}, z
t2 = {k: v[:3] + v[4:] for k, v in t.items()}
assert O.blind(t2, A, B, day(1))["원본에 봉이 없음"] == [day(4)] and O.blind(t, {}, {}, day(10)) == {"원본의 거래량이 0": [day(10)], "네이버에 봉이 없음": [day(10)], "다음에 봉이 없음": [day(10)]}
assert O.near(t, day(3)) == [day(i) for i in (1, 2, 4, 5, 6, 7, 8)] == O.near({"d": t["d"][:2] + t["d"][3:]}, day(3)) and O.near(t, day(10))[-1] == day(9)      # 봉이 없는 날도 앞뒤를 찾는다
n += 4

import contextlib, io, json, tempfile
import krx_official as K
with tempfile.TemporaryDirectory() as t:      # 거래소 파일의 세는 기준 표시. 애프터마켓을 뺀 것이 확인된 경우(narrow)는 뒤의 기간에 앞과 같은 기준을 적는다. 값은 지어낸 것이다
    K.OUT, K.PICKS = os.path.join(t, "o.json"), []
    with open(os.path.join(t, "2026-09-15.csv"), "w", encoding="utf-8") as f:
        f.write("종목코드,시장구분,거래량\n000660,KOSPI,10\n005930,KOSPI,20\n")
    def base(**k):
        if os.path.exists(K.OUT):
            os.remove(K.OUT)
        with contextlib.redirect_stdout(io.StringIO()):
            K.main(t, **k)
        d = json.load(open(K.OUT, encoding="utf-8"))
        return d.get("base"), d.get("baseAfter")
    assert [base(), base(base=True), base(after=True), base(narrow=True)] == [(None, None), (K.BASE, None), (None, K.BASE2), (None, K.BASE)]
    try:
        base(after=True, narrow=True)
        raise AssertionError("서로 다른 두 표시를 함께 받음")
    except SystemExit:
        pass
    assert not os.path.exists(K.OUT)
n += 2
print(f"거래량 비교 시험 {n}개 모두 통과")
