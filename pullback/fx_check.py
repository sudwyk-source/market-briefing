#!/usr/bin/env python3
"""야후 원/달러 봉(KRW=X)이 실제로 몇 시의 값인지 확인한다. python pullback/fx_check.py

자료는 history.py 가 받은 data/history/FXCHECK.json 이다. 외부 접속은 없다.
1. 원본 타임스탬프: 봉이 시작한 시각과 요일
2. 시간봉 대조: 일봉의 시가 · 종가가 몇 시의 시간봉 값과 가장 가까운가 (최근 2년)
3. 유럽중앙은행 대조: 봉의 날짜를 며칠 옮겨야 같은 날의 움직임이 되는가 (연도별)
"""
import bisect, datetime as dt, json, os, statistics as st
from collections import Counter
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
X = json.load(open(os.path.join(ROOT, "data", "history", "FXCHECK.json"), encoding="utf-8"))
LON, UTC = ZoneInfo("Europe/London"), dt.timezone.utc
D = X["daily"]
label = [dt.datetime.fromtimestamp(t, LON).strftime("%Y-%m-%d") for t in D["t"]]


def stamps():
    print("1. 원본 타임스탬프", X["meta"])
    print("   시작 시각(런던):", Counter(dt.datetime.fromtimestamp(t, LON).strftime("%H:%M") for t in D["t"]).most_common(4))
    print("   요일:", dict(sorted(Counter(dt.date.fromisoformat(d).weekday() for d in label).items())), "(0 = 월요일)")
    print("   같은 날짜가 겹친 봉:", len(label) - len(set(label)))
    a, b = dt.date.fromisoformat(label[0]), dt.date.fromisoformat(label[-1])
    week = [(a + dt.timedelta(i)).isoformat() for i in range((b - a).days + 1) if (a + dt.timedelta(i)).weekday() < 5]
    print("   봉이 빠진 평일:", *[d for d in week if d not in set(label)])
    for i in range(-6, 0):
        print("  ", dt.datetime.fromtimestamp(D["t"][i], UTC).strftime("%Y-%m-%d %H:%M UTC"), label[i], *(D[k][i] for k in "ohlc"))


def hourly():
    h = X.get("hourly")
    if not h:
        print("2. 시간봉 없음:", X["errors"]); return
    ends = [t + 3600 for t in h["t"]]

    def at(t):
        """시각 t 에 알려져 있던 마지막 시간봉 종가. 3시간 넘게 비면 쓰지 않는다."""
        i = bisect.bisect_right(ends, t) - 1
        return h["c"][i] if i >= 0 and t - ends[i] <= 3 * 3600 else None

    print(f"2. 시간봉 대조 ({dt.datetime.fromtimestamp(h['t'][0], UTC):%Y-%m-%d}부터, 화~금 봉)")
    for k, name in (("o", "시가"), ("c", "종가")):
        res = []
        for off in range(-30, 31):
            g = [abs(v / a - 1) * 100 for t, v, d in zip(D["t"], D[k], label)
                 if v and 1 <= dt.date.fromisoformat(d).weekday() <= 4 and (a := at(t + off * 3600))]
            if len(g) >= 50:
                res.append((st.mean(g), off, len(g)))
        res.sort()
        print(f"   일봉 {name}: 봉 시작보다 " + ", ".join(f"{o:+d}시간 {g:.3f}% (n={n})" for g, o, n in res[:3])
              + " / 봉이 끝나는 +24시간은 " + next((f"{g:.3f}%" for g, o, _ in res if o == 24), "-"))

    # 월요일 봉은 주말을 사이에 둔다. 금요일 끝 값인가, 월요일 시작 값인가
    fri, mon = [], []
    for t, v, d in zip(D["t"], D["c"], label):
        a, b = at(t - 50 * 3600), at(t + 3600)          # 금요일 22시, 월요일 1시(런던)
        if v and dt.date.fromisoformat(d).weekday() == 0 and a and b:
            fri.append(abs(v / a - 1) * 100); mon.append(abs(v / b - 1) * 100)
    if fri:
        print(f"   월요일 봉 종가: 금요일 22시와 {st.mean(fri):.3f}%, 월요일 1시와 {st.mean(mon):.3f}% (n={len(fri)})")


def corr(a, b):
    return st.correlation(a, b) if len(a) > 10 else float("nan")


def ecb():
    e = X.get("ecb")
    if not e:
        print("3. 유럽중앙은행 자료 없음:", X["errors"]); return
    ref = dict(zip(e["d"], e["c"]))
    prev = lambda d: (dt.date.fromisoformat(d) - dt.timedelta(3 if dt.date.fromisoformat(d).weekday() == 0 else 1)).isoformat()
    print("3. 유럽중앙은행 대조. 봉을 k칸 앞 평일로 옮겼을 때 평균 차이(%)와 하루 변동의 상관")
    print("   연도    " + "".join(f"{n:>18s}" for n in ("원본(0칸)", "하루 앞(1칸)", "이틀 앞(2칸)")))
    years = sorted({d[:4] for d in label})
    for y in years + ["전체"]:
        row = []
        for k in (0, 1, 2):
            lab = label
            for _ in range(k):
                lab = [prev(d) for d in lab]
            s = [(d, c) for d, c in zip(lab, D["c"]) if d in ref]
            pick = [i for i in range(1, len(s)) if y == "전체" or s[i][0][:4] == y]
            gap = st.mean(abs(s[i][1] / ref[s[i][0]] - 1) * 100 for i in pick)
            r = corr([s[i][1] / s[i - 1][1] for i in pick], [ref[s[i][0]] / ref[s[i - 1][0]] for i in pick])
            row.append(f"{gap:9.3f} {r:7.2f} ")
        print(f"   {y}  " + "".join(f"{q:>18s}" for q in row))


stamps(); hourly(); ecb()
