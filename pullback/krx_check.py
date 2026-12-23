#!/usr/bin/env python3
"""data/history/GAPS.json 에 「자료 누락」으로 적은 국내 날짜의 실제 가격을 다른 출처에서 구할 수 있는지 확인한다.

결과는 data/history/KRXCHECK.json 에만 적는다. 검증에 쓰는 종목 파일은 고치지 않는다.
출처가 맞는지 보려고, 야후에 값이 있는 날의 시가 · 종가 · 거래량도 함께 견준다.
"""
import ast, json, os, sys, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from ohlcv import get  # noqa: E402

DIR = os.path.join(ROOT, "data", "history")


def naver(code, a, b):
    r = get("https://api.finance.naver.com/siseJson.naver", params={
        "symbol": code, "requestType": 1, "startTime": a.replace("-", ""), "endTime": b.replace("-", ""), "timeframe": "day"})
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    rows = ast.literal_eval(r.text.strip().replace("null", "None"))[1:]      # [날짜, 시가, 고가, 저가, 종가, 거래량, 외국인소진율]
    return {f"{x[0][:4]}-{x[0][4:6]}-{x[0][6:8]}": [float(v) for v in x[1:6]] for x in rows}


def main():
    gap = json.load(open(os.path.join(DIR, "GAPS.json"), encoding="utf-8"))
    out = {"src": "naver", "note": "검증에는 쓰지 않는다. [시가, 고가, 저가, 종가, 거래량]", "tickers": {}, "failed": {}}
    for code, miss in gap["missing"].items():
        want = sorted(set(miss) | set(gap["absent"]["KRW"]))
        try:
            got, f = {}, json.load(open(os.path.join(DIR, f"{code}.json"), encoding="utf-8"))
            for y in range(2015, int(gap["to"][:4]) + 1):
                got.update(naver(code, f"{y}-01-01", f"{y}-12-31"))
                time.sleep(0.5)
            both = [(d, got[d], [f[k][i] for k in "ohlcv"]) for i, d in enumerate(f["d"]) if d in got and f["v"][i] > 0 and d <= gap["to"]]
            same = lambda k, e: sum(abs(a[k] / b[k] - 1) <= e for _, a, b in both)
            out["tickers"][code] = {
                "found": {d: got[d] for d in want if d in got}, "none": [d for d in want if d not in got],
                "compared": len(both), "open": same(0, .002), "high": same(1, .002), "low": same(2, .002), "close": same(3, .002), "volume": same(4, .02),
                "diff": [[d, a[3], b[3]] for d, a, b in both if abs(a[3] / b[3] - 1) > .002][:40]}
            print(code, "찾음", len(out["tickers"][code]["found"]), "없음", len(out["tickers"][code]["none"]), "견준 날", len(both))
        except Exception as e:
            out["failed"][code] = f"{type(e).__name__} {str(e)[:160]}"
            print("FAIL", code, out["failed"][code], file=sys.stderr)
    with open(os.path.join(DIR, "KRXCHECK.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
