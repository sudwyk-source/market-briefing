#!/usr/bin/env python3
"""거래량이 틀렸는데 네이버와 다음이 서로 다른 날(ODD.json 의 volBad)을 제3의 출처에서 받아 본다.

결과는 data/history/KRXTHIRD.json 에만 적는다. 아무것도 고치지 않는다. 신호나 성과는 계산하지 않는다
같은 집계 기준인지 보려고 그날 앞뒤 60거래일의 거래량을 원본 · 네이버 · 다음과 견준다. 로그인이나 키가 필요한 곳은 우회하지 않고 받지 못했다고 적는다
"""
import datetime as dt, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "pullback")]
import requests  # noqa: E402
import krx_source as S  # noqa: E402
from krx_check import naver  # noqa: E402

DIR, SIDE = os.path.join(ROOT, "data", "history"), 60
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


def paxnet(code, a, b):
    """팍스넷 일별 시세표"""
    out = {}
    for p in range(1, 40):
        t = ask("https://www.paxnet.co.kr/stock/analysis/ajax/dailyPrice", params={"abbrSymbol": code, "currentPageNo": p}).text
        for m in re.finditer(r"(\d{4})[./-](\d\d)[./-](\d\d)(.*?)</tr>", t, re.S):
            out["-".join(m.groups()[:3])] = [num(x) for x in re.findall(r">\s*([\d,]+)\s*<", m[4])][-2:]
        if not out or min(out) < a:
            break
    return out


def hankyung(code, a, b):
    """한국경제 증권의 일별 시세"""
    t = ask(f"https://markets.hankyung.com/stock/{code}/daily").text
    raise RuntimeError("표를 찾지 못함 " + re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t))[:200])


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


def main():
    out = {"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "cols": ["v", "c"], "tickers": {}}
    for code, rows in J("filled", "ODD.json")["volBad"].items():
        for row in rows:
            d = row["d"]
            t = J(code + ".json")
            i = t["d"].index(d)
            days = t["d"][max(0, i - SIDE):i + SIDE + 1]
            a, b, mine = days[0], days[-1], dict(zip(t["d"], t["v"]))
            S.A, S.TO = a, b
            N, D, off = naver(code, a, b), {}, None
            try:
                D = S.daum(code)
            except Exception as e:      # 다음에 닿지 못하면 그날 값은 앞서 받아 둔 것을 쓰고, 앞뒤 날의 비교만 뺀다
                off = f"{type(e).__name__}"
            o = out["tickers"].setdefault(code, {})[d] = {"was": mine[d], "naver": N[d][4], "daum": D[d][4] if d in D else row["daum"], "daumErr": off, "third": {}}
            for f in (toss, paxnet, hankyung, krx, yahoo):
                try:
                    g = f(code, a, b)
                    both = [x for x in days if x in g and x != d]
                    near = lambda q: sum(bool(q(x)) and abs(g[x][0] / q(x) - 1) <= .001 for x in both)
                    o["third"][f.__name__] = {"note": f.__doc__, "that": g.get(d), "both": len(both), "original": near(lambda x: mine[x]), "naver": near(lambda x: x in N and N[x][4]), "daum": near(lambda x: x in D and D[x][4]), "days": {x: g[x] for x in both if abs(days.index(x) - days.index(d)) <= 5}}
                except Exception as e:
                    o["third"][f.__name__] = {"note": f.__doc__, "err": f"{type(e).__name__} {str(e)[:260]}"}
                print(code, d, f.__name__, json.dumps(o["third"][f.__name__], ensure_ascii=False)[:700])
    with open(os.path.join(DIR, "KRXTHIRD.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
