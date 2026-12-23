#!/usr/bin/env python3
"""국내 원본에서 시가나 종가가 그날의 고가와 저가 밖에 있는 봉을 전 기간에서 모두 찾아, 그날의 값을 네이버와 다음에서 받는다.

결과는 data/history/KRXODD.json 에만 적는다. 원본은 고치지 않는다. 바꿀지는 krx_fill.js 의 규칙(판 3)이 정한다. 신호나 성과는 계산하지 않는다.
날짜는 기계가 고른다. 새로 생긴 봉도 같은 식으로 걸린다. 받지 못한 출처는 err 에 까닭을 적고 값을 비운다
"""
import datetime as dt, json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "pullback")]
import krx_source as S  # noqa: E402
from krx_check import naver  # noqa: E402

DIR = os.path.join(ROOT, "data", "history")


def odd(t):
    return [d for i, d in enumerate(t["d"]) if t["v"][i] > 0 and not (t["l"][i] <= min(t["o"][i], t["c"][i]) and max(t["o"][i], t["c"][i]) <= t["h"][i])]


def main():
    out = {"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "cols": ["o", "h", "l", "c", "v"], "days": {}, "err": {}}
    for code in S.ISU:
        with open(os.path.join(DIR, code + ".json"), encoding="utf-8") as f:
            days = odd(json.load(f))
        got = {"naver": {}, "daum": {}}
        if days:
            S.A = days[0]                                        # 다음은 최근부터 거꾸로 받는다. 가장 이른 날까지만 간다
            for name, f in (("naver", lambda: naver(code, days[0], days[-1])), ("daum", lambda: S.daum(code))):
                try:
                    got[name] = f()
                except Exception as e:
                    out["err"][f"{name} {code}"] = f"{type(e).__name__} {str(e)[:160]}"
        out["days"][code] = {d: {n: g.get(d) for n, g in got.items()} for d in days}
        print(code, "찾은 봉", len(days), "두 출처가 같은 봉", sum(x["naver"] is not None and x["naver"] == x["daum"] for x in out["days"][code].values()), out["err"])
    with open(os.path.join(DIR, "KRXODD.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
