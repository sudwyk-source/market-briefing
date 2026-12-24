#!/usr/bin/env python3
"""거래량이 틀렸는데 네이버와 다음이 서로 다른 날(ODD.json 의 volBad)을 제3의 출처에서 받아 본다.

결과는 data/history/KRXTHIRD.json 에만 적는다. 아무것도 고치지 않는다. 신호나 성과는 계산하지 않는다
같은 집계 기준인지 보려고 받을 수 있는 기간(앞 120거래일부터 마지막 날까지)의 거래량을 원본 · 네이버 · 다음과 견준다. 로그인이나 키가 필요한 곳은 우회하지 않고 받지 못했다고 적는다
"""
import datetime as dt, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "pullback")]
import requests  # noqa: E402
import krx_source as S  # noqa: E402
from krx_check import naver  # noqa: E402

DIR, SIDE = os.path.join(ROOT, "data", "history"), 120
J = lambda *p: json.load(open(os.path.join(DIR, *p), encoding="utf-8"))
num = lambda x: float(re.sub(r"[^\d.]", "", str(x)) or 0)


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


def same(g, q, days):
    """거래량이 얼마나 같은가. exact 똑같은 날, tens 1의 자리만 버리면 같은 날, off 그 밖의 날(앞 10개), max 가장 큰 차이(%)"""
    l = [(x, g[x][0], q[x]) for x in days if q.get(x)]
    tens = lambda a, b: a != b and int(a) // 10 == int(b) // 10
    off = [[x, a, b] for x, a, b in l if a != b and not tens(a, b)]
    return {"n": len(l), "exact": sum(a == b for _, a, b in l), "tens": sum(tens(a, b) for _, a, b in l), "offN": len(off), "off": off[:10], "less": sum(b < a for _, a, b in l), "max": round(max((abs(b / a - 1) for _, a, b in l if a), default=0) * 100, 4)}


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
                    both = [x for x in days if x in g and x != d]
                    ref = {"original": mine, "naver": {x: v[4] for x, v in N.items()}, "daum": {x: v[4] for x, v in D.items()}}
                    o["third"][f.__name__] = {"note": f.__doc__, "that": g.get(d), "both": len(both), "span": [both[0], both[-1]] if both else None, "vs": {n: same(g, q, both) for n, q in ref.items()}, "days": {x: g[x] for x in both if abs(days.index(x) - days.index(d)) <= 5}}
                except Exception as e:
                    o["third"][f.__name__] = {"note": f.__doc__, "err": f"{type(e).__name__} {str(e)[:260]}"}
                print(code, d, f.__name__, json.dumps(o["third"][f.__name__], ensure_ascii=False)[:700])
    with open(os.path.join(DIR, "KRXTHIRD.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
