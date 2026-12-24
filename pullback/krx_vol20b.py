#!/usr/bin/env python3
"""거래량 규칙 판 6 의 보완안을 새 종목 20개로 다시 확인할 자료를 받는다. 방법은 VOL20B.md 에 미리 적었다.

거래량만 적는다. 가격은 남기지 않는다. 결과는 data/history/VOL20B.json 에만 적고 다른 자료는 고치지 않는다
첫 실행(2026-12-24 19:00 KST)은 20분 제한에 걸려 아무것도 남기지 못했다. 그 뒤로는 종목마다 저장하고 이어 받는다. 종목, 날짜, 규칙은 바꾸지 않았다
종목은 첫 검증(VOL20.json)에 남겨 둔 순위표에서 정한다. 새 순위를 받지 않으므로 자료를 받기 전에 정해져 있다
"""
import datetime as dt, json, os, time
import krx_vol20 as V  # noqa: E402
import krx_source as S  # noqa: E402
from krx_check import naver  # noqa: E402
from krx_third import stockanalysis  # noqa: E402

OUT, SEEN = os.path.join(V.ROOT, "data", "history", "VOL20B.json"), {"000660", "005930"}
NEED = ("naver", "daum", "yahoo", "sa", "split")


def save(d):
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(d, f, separators=(",", ":"), ensure_ascii=False)


def choose(old):
    """순위표에서 ETF, ETN 과 이미 본 22종목을 뺀 뒤 4, 11, 18, … 137 번째"""
    seen = SEEN | {p["code"] for p in old["pick"]}
    l = [x for x in old["rank"] if x[2] == "stock" and x[0] not in seen]
    return [{"rank": r, "code": l[r - 1][0], "name": l[r - 1][1]} for r in range(4, 138, 7)]


def main():
    old = json.load(open(V.OUT, encoding="utf-8"))
    d = {"from": V.A, "to": V.TO, "rankAt": old["pickAt"], "pick": choose(old), "at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "data": {}}
    if os.path.exists(OUT):      # 도중에 멈춘 것을 잇는다. 다 받은 종목은 다시 받지 않는다
        o = json.load(open(OUT, encoding="utf-8"))
        assert o["pick"] == d["pick"]
        d["data"] = {c: x for c, x in o["data"].items() if all(k in x for k in NEED)}
    S.A, S.TO = V.A, V.TO
    vol = lambda g: {x: v[4] for x, v in sorted(g.items()) if V.A <= x <= V.TO}
    for p in d["pick"]:
        c, o, t = p["code"], {}, time.time()
        if c in d["data"]:
            continue
        V.tryit(o, "naver", lambda: vol(naver(c, V.A, V.TO)))
        V.tryit(o, "daum", lambda: vol(S.daum(c)))
        V.tryit(o, "yahoo", lambda: vol(S.yahoo(c)))
        V.tryit(o, "sa", lambda: {x: v[0] for x, v in sorted(stockanalysis(c, V.A, V.TO).items()) if x <= V.TO})
        V.tryit(o, "split", lambda: V.splits(c))
        for k in NEED:
            if k in o:
                o.pop(k + "Err", None)
        d["data"][c] = o
        print(p["rank"], c, p["name"], {k: len(v) if isinstance(v, dict) else v for k, v in o.items()}, f"{time.time() - t:.0f}초", flush=True)
        save(d)
        time.sleep(1.5)
    d["done"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    save(d)


if __name__ == "__main__":
    main()
