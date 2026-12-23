#!/usr/bin/env python3
"""국내 원본에서 시가나 종가가 그날의 고가와 저가 밖에 있는 봉을 전 기간에서 모두 찾아, 그날의 값을 네이버와 다음에서 받는다.

결과는 data/history/KRXODD.json 에만 적는다. 원본은 고치지 않는다. 바꿀지는 krx_fill.js 의 규칙이 정한다. 신호나 성과는 계산하지 않는다.
날짜는 기계가 고른다. 새로 생긴 봉도 같은 식으로 걸린다. 받지 못한 출처는 err 에 까닭을 적고 값을 비운다
days = 찾은 날의 봉과 앞뒤 5거래일의 봉(near, 가격 조정 기준이 같은지 본다), 다른 창구의 값(more), vol = 네이버와 다음의 거래량이 다른 날을 센 것, past = 전에 받은 값
"""
import datetime as dt, json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "pullback")]
import requests  # noqa: E402
import krx_source as S  # noqa: E402
from krx_check import naver  # noqa: E402

DIR, FROM, NEAR = os.path.join(ROOT, "data", "history"), "2023-01-01", 5


def odd(t):
    return [d for i, d in enumerate(t["d"]) if t["v"][i] > 0 and not (t["l"][i] <= min(t["o"][i], t["c"][i]) and max(t["o"][i], t["c"][i]) <= t["h"][i])]


def near(t, d):
    i = t["d"].index(d)
    return [x for x in t["d"][max(0, i - NEAR):i + NEAR + 1] if x != d]


def pages(url, ref, pick, params):
    """날짜가 붙은 행을 그대로 돌려준다. 거래대금처럼 봉에 없는 칸을 보려는 것이다"""
    out = {}
    for p in range(1, 12):
        r = requests.get(url, timeout=30, params={**params, "page": p}, headers={**S.UA, "Referer": ref})
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}")
        rows = pick(r.json())
        out.update(rows)
        if not rows or min(out) < FROM:
            break
    return out


def main():
    at = os.path.join(DIR, "KRXODD.json")
    old = json.load(open(at, encoding="utf-8")) if os.path.exists(at) else None
    out = {"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "cols": ["o", "h", "l", "c", "v"], "days": {}, "vol": {}, "err": {}}
    S.A, S.TO = FROM, "9999-12-31"
    today = dt.date.today().isoformat()
    for code in S.ISU:
        with open(os.path.join(DIR, code + ".json"), encoding="utf-8") as f:
            t = json.load(f)
        days, got = odd(t), {}
        S.A = min([FROM, *days])
        P = {"naver": lambda: naver(code, S.A, today), "daum": lambda: S.daum(code), "fchart": lambda: S.fchart(code),
             "daumRow": lambda: pages(f"https://finance.daum.net/api/quote/A{code}/days", f"https://finance.daum.net/quotes/A{code}", lambda j: {x["date"][:10]: x for x in j.get("data") or []}, {"symbolCode": f"A{code}", "perPage": 100, "pagination": "true"}),
             "daumChart": lambda: {x["candleTime"][:10]: x for x in requests.get(f"https://finance.daum.net/api/charts/A{code}/days", timeout=30, params={"limit": 1000, "adjusted": "true"}, headers={**S.UA, "Referer": f"https://finance.daum.net/quotes/A{code}"}).json()["data"]},
             "daumInvestor": lambda: pages("https://finance.daum.net/api/investor/days", f"https://finance.daum.net/quotes/A{code}", lambda j: {x["date"][:10]: x for x in j.get("data") or []}, {"symbolCode": f"A{code}", "perPage": 100, "pagination": "true"}),
             "yahoo": lambda: S.yahoo(code)}
        for n, f in P.items():
            try:
                got[n] = f()
            except Exception as e:
                got[n] = {}
                out["err"][f"{n} {code}"] = f"{type(e).__name__} {str(e)[:160]}"
        A, B = got["naver"], got["daum"]
        out["days"][code] = {d: {"naver": A.get(d), "daum": B.get(d), "near": {x: {"naver": A.get(x), "daum": B.get(x)} for x in near(t, d)}, "more": {n: g[d] for n, g in got.items() if n not in ("naver", "daum") and d in g}} for d in days}
        both = [d for d in sorted(A) if d in B and A[d][4] > 0]
        off, mine = [d for d in both if A[d][4] != B[d][4]], {d: v for d, v in zip(t["d"], t["v"])}
        out["vol"][code] = {"from": both[0] if both else None, "to": both[-1] if both else None, "both": len(both), "off": len(off), "big": [[d, mine.get(d), A[d][4], B[d][4]] for d in off if abs(B[d][4] / A[d][4] - 1) > .001][:60],
                            "price": sum(A[d][:4] != B[d][:4] for d in both), "mine": sum(d in mine and mine[d] != A[d][4] for d in both)}
        print(code, "찾은 봉", len(days), "네 가격이 같은 봉", sum(bool(x["naver"] and x["daum"] and x["naver"][:4] == x["daum"][:4]) for x in out["days"][code].values()), out["vol"][code])
        for d in days:
            print(d, json.dumps(out["days"][code][d]["more"], ensure_ascii=False))
    print(out["err"])
    if old:
        past, cut = old.get("past") or [], lambda q: {c: {d: [x["naver"], x["daum"]] for d, x in v.items()} for c, v in q["days"].items()}
        last = {"at": old["at"], "days": cut(old)}
        out["past"] = past + ([last] if not past or past[-1]["days"] != last["days"] else [])
    with open(at, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
