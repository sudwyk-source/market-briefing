#!/usr/bin/env python3
"""거래량이 틀렸는데 네이버와 다음이 서로 다른 날(ODD.json 의 volBad)을 제3의 출처에서 받아 본다.

결과는 data/history/KRXTHIRD.json 에만 적는다. 아무것도 고치지 않는다. 신호나 성과는 계산하지 않는다
같은 집계 기준인지 보려고 받을 수 있는 기간(앞 120거래일부터 마지막 날까지)의 거래량을 원본 · 네이버 · 다음과 견준다. 로그인이나 키가 필요한 곳은 우회하지 않고 받지 못했다고 적는다
"""
import datetime as dt, json, math, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "pullback")]
import requests  # noqa: E402
import krx_source as S  # noqa: E402
from krx_check import naver  # noqa: E402

DIR, SIDE = os.path.join(ROOT, "data", "history"), 120
J = lambda *p: json.load(open(os.path.join(DIR, *p), encoding="utf-8"))


def num(x):
    """받은 값을 수로. 쉼표만 뺀다. 수가 아니면 None 이다. 부호나 지수를 지우고 읽으면 틀린 값이 정상 값처럼 보인다"""
    if isinstance(x, bool) or x is None:
        return None
    try:
        v = float(x if isinstance(x, (int, float)) else str(x).replace(",", "").strip())
    except ValueError:
        return None
    return v if math.isfinite(v) else None


def tidy(v):
    """거래량을 정수로. 출처가 천 단위 소수(32,074.13천 주)에 1000 을 곱해 주면 32074129.999999996 처럼 온다. 정수와의 차이가 1000분의 1주보다 작으면 그 정수로 본다. 아니면 None"""
    v = num(v)
    return round(v) if v is not None and abs(v - round(v)) < 1e-3 else None


def ask(url, **k):
    r = requests.get(url, timeout=30, headers={**S.UA, **k.pop("headers", {})}, **k)
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code} {r.text[:80]!r}")
    return r


def toss(code, a, b):
    """토스증권의 공개 차트. 계좌와 상관없이 누구나 보는 일봉"""
    j = ask(f"https://wts-info-api.tossinvest.com/api/v1/c-chart/kr-s/A{code}/day:1", params={"count": 400, "useAdjustedRate": "true"}).json()
    return {x["dt"][:10]: [num(x["volume"]), num(x["close"])] for x in j["result"]["candles"]}


def stockanalysis(code, a, b):
    """StockAnalysis 의 일별 시세. 로그인 없이 보는 화면이 쓰는 값"""
    j = ask(f"https://stockanalysis.com/api/symbol/a/KRX-{code}/history", params={"range": "1Y", "period": "Daily"}).json()
    j = j.get("data", j)
    return {x["t"][:10]: [num(x["v"]), num(x["c"])] for x in (j.get("data", j) if isinstance(j, dict) else j)}


def krx(code, a, b):
    """한국거래소 정보데이터시스템. 로그인 없이 되는지만 본다"""
    r = requests.post("https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd", timeout=30, headers={**S.UA, "Referer": "https://data.krx.co.kr/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201020103"}, data={"bld": "dbms/MDC/STAT/standard/MDCSTAT01701", "locale": "ko_KR", "isuCd": S.ISU[code], "strtDd": a.replace("-", ""), "endDd": b.replace("-", ""), "share": 1, "money": 1, "csvxls_isNo": "false"})
    if r.status_code != 200 or "output" not in r.text:
        raise RuntimeError(f"HTTP {r.status_code} {r.text[:60]!r}")
    return {x["TRD_DD"].replace("/", "-"): [num(x["ACC_TRDVOL"]), num(x["TDD_CLSPRC"])] for x in r.json()["output"]}


def yahoo(code, a, b):
    """원본과 같은 출처를 지금 다시 받는다. 그 뒤에 고쳐졌는지 본다"""
    S.A, S.TO = a, b
    return {d: [v[4], v[3]] for d, v in S.yahoo(code).items()}


def kind(a, b):
    """제3출처 a 가 기준 출처 b 와 어떤 사이인가. exact 똑같음, cut a 가 b 의 1의 자리를 버린 값, off 다름, 그 밖은 견줄 수 없는 까닭이다.
    같은 십 단위에 있다는 것만으로는 같다고 하지 않는다. 109 와 101 은 다른 값이다"""
    for x, who in ((a, "제3출처"), (b, "기준")):
        if num(x) is None:
            return who + " 자료 없음"
        if num(x) < 0:
            return who + " 음수"
        if num(x) == 0:
            return who + " 0"
        if tidy(x) is None:
            return who + " 정수가 아님"
    a, b = tidy(a), tidy(b)
    return "exact" if a == b else "cut" if a == b // 10 * 10 else "off"


def same(g, q, days):
    """거래량이 얼마나 같은가. n 견준 날, exact · cut · offN 은 kind 의 나눔, off 다른 날 [날짜, 받은 그대로의 제3출처, 기준, 기준보다 몇 % 많은가](앞 10개)
    none 견줄 수 없는 날(까닭: 날수), snap 소수의 끝자리를 정수로 맞춘 날, less 제3출처가 적은 날, tens 제3출처의 1의 자리가 0 인 날, max 가장 큰 차이(%). 비율의 분모는 늘 기준 출처다"""
    l = [(x, (g.get(x) or [None])[0], q.get(x)) for x in days]
    k = [(x, a, b, kind(a, b)) for x, a, b in l]
    ok = [x for x in k if x[3] in ("exact", "cut", "off")]
    pct = lambda a, b: (tidy(a) / tidy(b) - 1) * 100
    off, none = [[x, a, b, round(pct(a, b), 4)] for x, a, b, w in ok if w == "off"], {}
    for x in k:
        if x not in ok:
            none[x[3]] = none.get(x[3], 0) + 1
    return {"n": len(ok), "exact": sum(x[3] == "exact" for x in ok), "cut": sum(x[3] == "cut" for x in ok), "offN": len(off), "off": off[:10], "none": none, "snap": sum(num(x[1]) != tidy(x[1]) for x in ok),
            "less": sum(tidy(x[1]) < tidy(x[2]) for x in ok), "tens": sum(tidy(x[1]) % 10 == 0 for x in ok), "max": round(max((abs(pct(x[1], x[2])) for x in ok), default=0), 4)}


def main():
    out = {"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "cols": ["v", "c"], "tickers": {}, "past": []}
    old = os.path.join(DIR, "KRXTHIRD.json")
    if os.path.exists(old):      # 앞서 확인한 결과도 남긴다
        o = J("KRXTHIRD.json")
        out["past"] = o.pop("past", []) + [o]
    for code, rows in J("filled", "ODD.json")["volBad"].items():
        for row in rows:
            d = row["d"]
            t = J(code + ".json")
            i = t["d"].index(d)
            days = t["d"][max(0, i - SIDE):]
            a, b, mine = days[0], days[-1], dict(zip(t["d"], t["v"]))
            S.A, S.TO = a, b
            N, D, off = naver(code, a, b), {}, None
            try:
                D = S.daum(code)
            except Exception as e:      # 다음에 닿지 못하면 그날 값은 앞서 받아 둔 것을 쓰고, 앞뒤 날의 비교만 뺀다
                off = f"{type(e).__name__}"
            o = out["tickers"].setdefault(code, {})[d] = {"was": mine[d], "naver": N[d][4], "daum": D[d][4] if d in D else row["daum"], "daumErr": off, "third": {}}
            for f in (stockanalysis, toss, krx, yahoo):
                try:
                    g = f(code, a, b)
                    both = [x for x in days if g and min(g) <= x <= max(g) and x != d]
                    ref = {"original": mine, "naver": {x: v[4] for x, v in N.items()}, "daum": {x: v[4] for x, v in D.items()}}
                    o["third"][f.__name__] = {"note": f.__doc__, "that": g.get(d), "both": len(both), "span": [both[0], both[-1]] if both else None, "vs": {n: same(g, q, both) for n, q in ref.items()}, "raw": {x: g[x][0] for x in both if x in g}, "days": {x: {"third": g.get(x), **{n: q.get(x) for n, q in ref.items()}} for x in both if abs(days.index(x) - days.index(d)) <= 5}}
                except Exception as e:
                    o["third"][f.__name__] = {"note": f.__doc__, "err": f"{type(e).__name__} {str(e)[:260]}"}
                print(code, d, f.__name__, json.dumps({k: v for k, v in o["third"][f.__name__].items() if k != "raw"}, ensure_ascii=False)[:900])
    out["done"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")      # 다 받은 때
    with open(os.path.join(DIR, "KRXTHIRD.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
