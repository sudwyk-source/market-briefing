#!/usr/bin/env python3
"""국내 원본의 봉을 전 기간에서 네이버 · 다음과 견주어 종가가 틀린 봉을 모두 찾는다.

결과는 data/history/KRXODD.json 에만 적는다. 원본은 고치지 않는다. 바꿀지는 krx_fill.js 의 규칙이 정한다. 신호나 성과는 계산하지 않는다. 날짜는 기계가 고른다
찾는 봉은 둘이다. range = 시가나 종가가 그날의 고가와 저가 밖, close = 범위 안이지만 시가 · 고가 · 저가는 두 출처와 같고 종가만 두 출처(서로 같음)와 다름
days = 찾은 날의 봉과 앞뒤 5거래일의 봉(near, 가격 조정 기준이 같은지 본다), 다른 창구의 값(more)
rest = 그 밖에 원본의 가격이 두 출처와 다른 날, apart = 두 출처의 가격이 서로 다른 날. 둘 다 고치지 않고 적어만 둔다
blind = 거래량이나 가격을 두 출처와 견주지 못한 날과 까닭. 조사에서 빠진 날이 없다는 것을 보이려고 적는다
lost = 원본에 봉이 없거나 거래량이 0 인 날의 두 출처 봉
vol = 거래량을 견준 것(mine 은 원본이 네이버와 2% 넘게 다른 날), past = 전에 받은 값
"""
import datetime as dt, json, os, sys, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "pullback")]
import krx_source as S  # noqa: E402
from krx_check import naver  # noqa: E402

DIR, FROM, NEAR = os.path.join(ROOT, "data", "history"), "2015-01-01", 5


def odd(t):
    return [d for i, d in enumerate(t["d"]) if t["v"][i] > 0 and not (t["l"][i] <= min(t["o"][i], t["c"][i]) and max(t["o"][i], t["c"][i]) <= t["h"][i])]


def near(t, d):
    """앞뒤 5거래일. d 의 봉이 원본에 없어도 앞과 뒤를 준다"""
    return [x for x in t["d"] if x < d][-NEAR:] + [x for x in t["d"] if x > d][:NEAR]


LIMIT = .02


def wide(a, b):
    """거래량 a 가 b 와 2% 넘게 다른가. krx_fill.js 와 같은 식이다(정확히 2% 는 넘은 것이 아니다)"""
    return abs(a / b - 1) > LIMIT + 1e-9


def blind(t, A, B, frm=FROM, halt=()):
    """견주지 못한 날 {까닭: [날짜]}. t 는 원본, A · B 는 네이버와 다음의 봉. 두 출처에만 있는 날도 본다"""
    o, at = {}, {d: i for i, d in enumerate(t["d"])}
    put = lambda k, d: o.setdefault(k, []).append(d)
    for d in sorted(d for d in {*at, *A, *B} if frm <= d <= t["d"][-1]):
        if d in halt:
            put("거래 정지일", d)
            continue
        if d not in at or not t["v"][at[d]] > 0:
            put("원본에 봉이 없음" if d not in at else "원본의 거래량이 0", d)
        for q, n in ((A, "네이버"), (B, "다음")):
            if d not in q:
                put(f"{n}에 봉이 없음", d)
            elif not all(isinstance(x, (int, float)) and x > 0 for x in q[d][:4]):
                put(f"{n}의 가격이 비었거나 0", d)
            elif not (isinstance(q[d][4], (int, float)) and q[d][4] > 0):
                put(f"{n}의 거래량이 비었거나 0", d)
        if d in A and d in B and d in at and all(q[d][3] > 0 for q in (A, B)) and t["c"][at[d]] > 0:
            r = [q[d][3] / t["c"][at[d]] for q in (A, B)]
            if any(not .7 < x < 1.3 for x in r):
                put("가격 기준이 다름(분할)", d)
    return o


def main():
    at = os.path.join(DIR, "KRXODD.json")
    old = json.load(open(at, encoding="utf-8")) if os.path.exists(at) else None
    out = {"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "cols": ["o", "h", "l", "c", "v"], "days": {}, "rest": {}, "apart": {}, "vol": {}, "blind": {}, "lost": {}, "err": {}}
    S.A, S.TO, year = FROM, "9999-12-31", dt.date.today().year

    def every(code):
        o = {}
        for y in range(int(FROM[:4]), year + 1):
            o.update(naver(code, f"{y}-01-01", f"{y}-12-31"))
            time.sleep(.3)
        return o
    for code in S.ISU:
        with open(os.path.join(DIR, code + ".json"), encoding="utf-8") as f:
            t = json.load(f)
        got = {}
        for n, f in (("naver", every), ("daum", S.daum), ("fchart", S.fchart), ("yahoo", S.yahoo)):
            try:
                got[n] = f(code)
            except Exception as e:
                got[n] = {}
                out["err"][f"{n} {code}"] = f"{type(e).__name__} {str(e)[:160]}"
        A, B, T = got["naver"], got["daum"], {d: [t[k][i] for k in "ohlcv"] for i, d in enumerate(t["d"]) if d >= FROM and t["v"][i] > 0}
        bad, both = {d: "range" for d in odd(t)}, [d for d in T if d in A and d in B]
        agree = [d for d in both if A[d][:4] == B[d][:4]]
        for d in agree:
            if d not in bad and T[d][:3] == A[d][:3] and T[d][3] != A[d][3]:
                bad[d] = "close"
        out["days"][code] = {d: {"kind": bad[d], "naver": A.get(d), "daum": B.get(d), "near": {x: {"naver": A.get(x), "daum": B.get(x)} for x in near(t, d)}, "more": {n: got[n][d] for n in ("fchart", "yahoo") if d in got[n]}} for d in sorted(bad)}
        out["rest"][code] = [[d, T[d][:4], A[d][:4]] for d in agree if d not in bad and T[d][:4] != A[d][:4]]
        cut = max([d for d in t.get("split") or {}] or [FROM])
        apart = [d for d in both if d not in agree]
        out["apart"][code] = {"before": sum(d < cut for d in apart), "split": cut, "days": [[d, T[d][:4], A[d][:4], B[d][:4]] for d in apart if d >= cut]}
        with open(os.path.join(DIR, "GAPS.json"), encoding="utf-8") as f:
            out["blind"][code] = blind(t, A, B, halt=json.load(f).get("halt", {}).get(code, ()))
        out["lost"][code] = {d: {"naver": A.get(d), "daum": B.get(d), "near": {x: {"naver": A.get(x), "daum": B.get(x)} for x in near(t, d)}} for k in ("원본에 봉이 없음", "원본의 거래량이 0") for d in out["blind"][code].get(k, ())}
        off = [d for d in both if d >= cut and A[d][4] != B[d][4]]
        out["vol"][code] = {"both": sum(d >= cut for d in both), "from": cut, "off": len(off), "less": sum(B[d][4] < A[d][4] for d in off), "first": off[:3], "last": off[-1:], "since": sum(d >= off[0] for d in both) if off else 0,
                            "mine": [[d, T[d][4], A[d][4], B[d][4]] for d in both if d >= cut and A[d][4] and wide(T[d][4], A[d][4])]}
        print(code, "견준 날", len(both), "찾은 봉", bad, "\n rest", out["rest"][code], "\n apart", out["apart"][code]["before"], len(out["apart"][code]["days"]), out["apart"][code]["days"][:12], "\n vol", out["vol"][code], "\n blind", {k: [len(x), x[:3], x[-1]] for k, x in out["blind"][code].items()})
    print(out["err"])
    if old:
        past, cut = old.get("past") or [], lambda q: {c: {d: [x["naver"], x["daum"]] for d, x in v.items()} for c, v in q["days"].items()}
        last = {"at": old["at"], "days": cut(old)}
        out["past"] = past + ([last] if not past or past[-1]["days"] != last["days"] else [])
    out["done"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")      # 다 받은 때. at 은 받기 시작한 때다
    with open(at, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
