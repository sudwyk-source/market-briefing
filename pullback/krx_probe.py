#!/usr/bin/env python3
"""네이버의 일봉 종가가 정규장 종가인지 애프터마켓의 마지막 가격인지 보려고, 같은 시각에 네이버의 두 창구와 다음의 값을 나란히 적는다.

결과는 data/history/KRXPROBE.json 에 시각마다 덧붙인다. 다른 자료는 고치지 않는다. 애프터마켓(16시~20시) 중과 끝난 뒤에 한 번씩 돌린다. 2026-12-24 17:07 에 앞의 것을, 20:10 이 지나 뒤의 것을 받았다
"""
import datetime as dt, json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "pullback")]
import krx_source as S  # noqa: E402
from krx_check import naver  # noqa: E402
from krx_third import ask  # noqa: E402

OUT = os.path.join(ROOT, "data", "history", "KRXPROBE.json")


def main():
    kst = dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=9)
    b, a, one = kst.date().isoformat(), (kst - dt.timedelta(days=12)).date().isoformat(), {"at": kst.strftime("%Y-%m-%dT%H:%M:%S+09:00"), "t": {}}
    for c in ("000660", "005930"):
        o = one["t"][c] = {}
        def put(k, f):
            try:
                o[k] = f()
            except Exception as e:
                o[k] = {"err": f"{type(e).__name__} {str(e)[:200]}"}
        put("sise", lambda: dict(list(naver(c, a, b).items())[-3:]))
        put("basic", lambda: {k: v for k, v in ask(f"https://m.stock.naver.com/api/stock/{c}/basic").json().items() if re_ok(k)})
        put("price", lambda: ask(f"https://m.stock.naver.com/api/stock/{c}/price", params={"page": 1, "pageSize": 3}).json())
        S.A, S.TO = a, b
        put("daum", lambda: dict(sorted(S.daum(c).items())[-3:]))
        print(c, json.dumps(o, ensure_ascii=False)[:3000])
    l = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else []
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(l + [one], f, separators=(",", ":"), ensure_ascii=False)


re_ok = lambda k: any(x in k.lower() for x in ("close", "market", "trad", "time", "exchange", "session", "nxt"))
if __name__ == "__main__":
    main()
