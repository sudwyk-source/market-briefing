#!/usr/bin/env python3
"""국내 보완본에 넣은 38건(KRXCHECK.json 의 found)을 네이버 일봉이 아닌 출처에서도 받아 견준다.

결과는 data/history/KRXSOURCE.json 에만 적는다. 종목 파일과 보완본은 고치지 않는다. 2022-12-31 까지만 본다.
출처마다 다음을 적는다. days = 그 출처가 준 38건의 봉, same = 원본에 거래가 있는 날과 종가가 같은 날 수, err = 받지 못한 까닭
"""
import datetime as dt, json, os, re, sys, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import requests  # noqa: E402
from ohlcv import UA  # noqa: E402

DIR, TO, A = os.path.join(ROOT, "data", "history"), "2022-12-31", "2017-09-01"
ISU = {"000660": "KR7000660001", "005930": "KR7005930003"}
num = lambda x: float(str(x).replace(",", "") or 0)


def krx(code):
    """한국거래소 정보데이터시스템의 개별종목 시세. 가격과 거래량 모두 분할을 반영하지 않은 그때 값이다"""
    out = {}
    for y in range(2017, 2023):
        r = requests.post("https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd", timeout=30, headers={**UA, "Referer": "https://data.krx.co.kr/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201020103"},
                          data={"bld": "dbms/MDC/STAT/standard/MDCSTAT01701", "locale": "ko_KR", "isuCd": ISU[code], "strtDd": f"{y}0101", "endDd": f"{y}1231", "share": 1, "money": 1, "csvxls_isNo": "false", "adjStkPrc": 1})
        if r.status_code != 200 or "output" not in r.text:
            raise RuntimeError(f"HTTP {r.status_code} {r.text[:60]!r}")
        for x in r.json()["output"]:
            out[x["TRD_DD"].replace("/", "-")] = [num(x[k]) for k in ("TDD_OPNPRC", "TDD_HGPRC", "TDD_LWPRC", "TDD_CLSPRC", "ACC_TRDVOL")]
        time.sleep(1)
    return out


def daum(code):
    out = {}
    for p in range(1, 60):
        r = requests.get(f"https://finance.daum.net/api/quote/A{code}/days", timeout=30, params={"symbolCode": f"A{code}", "page": p, "perPage": 100, "pagination": "true"}, headers={**UA, "Referer": f"https://finance.daum.net/quotes/A{code}"})
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}")
        rows = r.json().get("data") or []
        for x in rows:
            out[x["date"][:10]] = [num(x[k]) for k in ("openingPrice", "highPrice", "lowPrice", "tradePrice", "accTradeVolume")]
        if not rows or min(out) < A:
            break
        time.sleep(.3)
    return out


def fchart(code):
    """네이버의 다른 창구. 같은 회사 자료라 독립된 확인은 아니다"""
    r = requests.get("https://fchart.stock.naver.com/sise.nhn", timeout=30, params={"symbol": code, "timeframe": "day", "count": 3500, "requestType": 0}, headers=UA)
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    return {f"{m[0][:4]}-{m[0][4:6]}-{m[0][6:]}": [num(x) for x in m[1:]] for m in re.findall(r'data="(\d{8})\|([\d.]+)\|([\d.]+)\|([\d.]+)\|([\d.]+)\|(\d+)"', r.text)}


def yahoo(code):
    """원본과 같은 출처를 지금 다시 받는다. 비어 있던 날이 그 뒤에 채워졌는지 본다"""
    t = lambda d: int(dt.datetime.fromisoformat(d + "T00:00:00+00:00").timestamp())
    r = requests.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{code}.KS", timeout=30, params={"period1": t(A), "period2": t(TO), "interval": "1d"}, headers=UA)
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    x = r.json()["chart"]["result"][0]
    q = x["indicators"]["quote"][0]
    return {dt.datetime.fromtimestamp(s + 9 * 3600, dt.timezone.utc).strftime("%Y-%m-%d"): v for s, *v in zip(x["timestamp"], *(q[k] for k in ("open", "high", "low", "close", "volume"))) if None not in v}


def main():
    J = lambda n: json.load(open(os.path.join(DIR, n + ".json"), encoding="utf-8"))
    want, out = {k: sorted(v["found"]) for k, v in J("KRXCHECK")["tickers"].items()}, {"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "to": TO, "cols": ["o", "h", "l", "c", "v"], "src": {}}
    for f in (krx, daum, fchart, yahoo):
        o = out["src"][f.__name__] = {"note": (f.__doc__ or "다음 금융 일별 시세").strip()}
        for code, days in want.items():
            try:
                got, t = {d: v for d, v in f(code).items() if d <= TO}, J(code)
                cut = lambda d: 1 if f is not krx else __import__("math").prod(r for x, r in (t.get("split") or {}).items() if d < x)
                both = [(d, got[d][3] / cut(d), t["c"][i]) for i, d in enumerate(t["d"]) if d in got and t["v"][i] > 0]
                o[code] = {"days": {d: got.get(d) for d in days}, "both": len(both), "same": sum(abs(a / b - 1) <= .0005 for _, a, b in both)}
            except Exception as e:
                o[code] = {"err": f"{type(e).__name__} {str(e)[:160]}"}
            print(f.__name__, code, {k: v if k != "days" else sum(x is not None for x in v.values()) for k, v in o[code].items()})
    out["done"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")      # 다 받은 때
    with open(os.path.join(DIR, "KRXSOURCE.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
