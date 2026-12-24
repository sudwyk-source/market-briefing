#!/usr/bin/env python3
"""모아 둔 일봉을 화면의 저장소로 옮길 파일로 만든다. 시장 하나(USD 또는 KRW)씩 다룬다.

  python3 pilot_feed.py need    KRW --meta M --px P             갱신할 것이 있는지 본다. DONE 이면 아무것도 하지 않는다
  python3 pilot_feed.py collect KRW --file F                    작업 브랜치의 수집 작업을 돌리고 결과를 F 에 받는다. 이미 새 자료가 있으면 돌리지 않는다
  python3 pilot_feed.py build   KRW --meta M --px P --file F --out D    확인을 통과한 종목만 D 에 쓰고 저장할 목록을 보인다
  python3 pilot_feed.py build   KRW --meta M --px P --failed "이유" --out D   실패했다는 표시만 만든다. 시세는 그대로 둔다
  python3 pilot_feed.py verify  KRW --meta M --px P --out D     저장된 값이 만든 파일과 같은지 본다
  python3 pilot_feed.py correct KRW --meta M --px P --file C --out D    사용자가 승인한 지난 종가 정정(C)을 확인해 저장할 파일을 만든다. 두 출처와 저장된 값이 모두 맞는 건만 바꾸고 나머지는 까닭과 함께 보류한다

M 과 P 는 저장소에서 받은 파일이다. 한 줄에 {id, data, version} 하나씩 들어 있다.
확정 종가만 다룬다. 마감 뒤 대기 시간이 지나기 전에 받은 자료나 확인을 통과하지 못한 종목은 받지 않고, 전에 받은 정상 자료를 그대로 둔다.
px 와 meta 에만 쓴다. 사용자의 기록(trades, flows, holds, plans, settings)은 다루지 않는다.

종목 문서에는 수집한 값에 더해 아래를 남긴다.
  fix     뒤늦게 바뀐 지난 값의 이력 [{d 날짜, k 칸, was, now, at 바뀐 것을 받은 시각}]
  filled  종가를 보완했던 날을 나중의 정식 종가와 견준 결과 [{d, px 보완한 값, at 그 가격의 기록 시각, final 정식 종가, seen}]
  halt    거래량이 0 이고 시가까지 전날 종가 그대로인 날. 거래 정지로 추정한다. 공식 거래 정지 자료를 받는 것은 아니다
  vsoft   거래량이 아직 확정되지 않은 날. 마감 직후 출처가 주는 거래량은 다음 날 아침까지 바뀐다. 그 시장의 같은 날에 받은 마지막 봉과 종가를 보완한 날(fill)이 여기에 든다. 다음 날 다시 받아 정식 종가와 함께 온 것을 확인하면 빠진다
  kept    새 자료에서 빈 칸이 된 시가 · 거래량을 전에 받은 값으로 남긴 것 [{d, k, px, from 처음 받은 시각, at 남긴 시각}]
  gap     거래소가 열린 날인데 새로 받아도 봉이 없는 날
  short   자료가 짧은데 상장일을 받지 못해 까닭을 확인하지 못한 경우의 거래일 수
  div     확정 배당 {배당락일: 1주당 금액}. 수익 계산에는 이것만 쓴다
  divSrc  이번에 출처가 준 배당 기록 그대로. 확정 배당이나 확인 대기 배당과 다를 때만 남긴다
  divAsk  확인 대기 배당 [{was {전에 받았지만 사라진 것}, now {가까운 날에 새로 온 것}, at 처음 본 시각}]. 같은 배당의 정정인지 다른 배당인지 알 수 없어 확정에 넣지 않는다
  divLog  배당 금액이 바뀐 이력 [{d, was, now, at}]. now 가 0 이고 to 가 있으면 그 날짜의 배당에 합쳐진 것이다(14차까지의 기록. 15차부터는 합치지 않고 divAsk 에 둔다)
  cor     사용자가 승인해 바로잡은 지난 종가 [{d, was 출처의 값, now 바로잡은 값, at 바로잡은 시각, src 확인한 두 출처의 시가 · 고가 · 저가 · 종가}]
          다음 갱신 때 출처가 틀린 값을 또 줘도 now 를 지킨다. 출처가 now 로 고치면 same 에, 제3의 값을 주면 odd 에 적는다. 제3의 값이 와도 승인받은 값을 지키고 안내한다
  chk     국내 종목만. 같은 날의 시가 · 고가 · 저가 · 종가와 거래량을 다른 출처(다음 금융)와 견준 결과. 표시만 하고 값은 바꾸지 않는다
          {src 출처, at 마지막으로 견준 시각, day 견준 마지막 날, n 견준 날 수, off [{d, k 칸, px 저장한 값, other 다른 출처의 값, seen 처음 본 시각}], none 다른 출처에 봉이 없는 날, gone 다르던 것이 같아진 이력, err 이번에 받지 못한 까닭, errAt}
meta/app 의 runs 에는 시장별 결과, fxRun 에는 환율의 결과를 따로 적는다.
  runs.<시장>.wait  종가를 보완해 저장했고 아직 정식 종가와 견주지 못한 날 {종목: [날짜]}

기준값. 「초과」는 그 값까지 받고, 넘으면 받지 않는다는 뜻이다. 소수 계산의 끝자리 차이(EPS)는 넘은 것으로 보지 않는다.
  시계 오차      받은 시각과 가격 기록 시각은 지금보다 5분(AHEAD) 넘게 앞서면 받지 않는다
  지난 값의 정정  전에 받은 종가와 5% 초과로 다른 날이 하루라도 있거나, 1% 초과로 다른 날이 3일 이상이면 받지 않는다. 환율도 같다
  배당의 정정    전에 받은 배당이 사라지고 7일 안에 새 배당이 오면, 금액이 같아도 정정으로 단정하지 않고 둘 다 확인 대기로 둔다. 같은 날의 금액만 바뀐 것은 정정이다
  빠진 칸 잇기    시가나 거래량이 비어 오면 최근 3거래일(달력 기준) 안의 것만 전에 받은 값으로 잇는다. 한 번 이은 값은 날이 지나도 표시를 단 채 남긴다
"""
import argparse, datetime as dt, json, os, re, subprocess, sys, time
from zoneinfo import ZoneInfo
from market_days import ZONE, at_close, calendar, due_day, expiring, is_open, ready_at, within  # noqa: F401

HERE = os.path.dirname(os.path.abspath(__file__))
REPO, BRANCH, FLOW, SRC = "sudwyk-source/market-briefing", "claude/loving-dirac-12yi6y", "ohlcv-collect.yml", "data/ohlcv-pilot.json"
KEYS, KEEP, LOG = "dohlcv", 400, 50          # KEEP 은 ohlcv.py 가 남기는 거래일 수, LOG 는 남길 이력의 수
FILES, BYTES, DOC = 49, 900_000, 250_000     # 화면 저장 도구가 한 번에 받는 양(문서 50개, 960KiB)과 문서 하나의 한도(256KiB)보다 작게
AHEAD, EPS = dt.timedelta(minutes=5), 1e-9
NEED = ("fill", "novol", "split", "pxAt")    # 수집 도구가 늘 적는 칸. 없으면 종가의 출처를 알 수 없는 옛 파일이다
BAND = {"KRW": (.69, 1.31), "USD": (.4, 2.5)}   # 하루에 이 배수를 벗어나면 급변으로 본다. 국내는 하루 30%가 한도다
RECENT, NEAR = 3, 7                          # 빠진 칸을 이을 수 있는 거래일 수, 같은 배당일 수 있다고 보는 날짜 차이
WAIT = 5                                     # 보완한 종가를 정식 종가와 견주려고 새로 받아 보는 거래일 수


NAME = dict(zip("ohlcv", ("시가", "고가", "저가", "종가", "거래량")))


def docs(path):
    with open(path, encoding="utf-8") as f:
        rows = [json.loads(x) for x in f if x.lstrip().startswith("{")]
    return {r["id"]: r for r in rows if "id" in r and "data" in r}


def num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and 0 < x < float("inf")


def real_day(x):
    try:
        return isinstance(x, str) and re.fullmatch(r"\d{4}-\d\d-\d\d", x) is not None and bool(dt.date.fromisoformat(x))
    except ValueError:
        return False


def bad_days(d):
    """날짜 칸의 문제. 없으면 None"""
    wrong = [x for x in d if not real_day(x)]
    if wrong:
        return f"날짜가 아닌 값이 있음 ({str(wrong[0])[:12]})"
    return "날짜 순서가 이상함" if any(b <= a for a, b in zip(d, d[1:])) else None


def when(x):
    """시각 글자를 시각으로. 읽을 수 없거나 시간대가 없으면 None"""
    try:
        t = dt.datetime.fromisoformat(x)
        return t if t.tzinfo else None
    except (TypeError, ValueError):
        return None


def clock():
    return dt.datetime.now(dt.timezone.utc)


def over(a, b, lim):
    """a 가 b 와 lim 을 넘게 다른가. 정확히 lim 이면 넘은 것이 아니다"""
    return abs(a / b - 1) > lim + EPS


def apart(a, b):
    return abs((dt.date.fromisoformat(a) - dt.date.fromisoformat(b)).days)


def bad_time(x, now, what):
    """시각 글자의 문제. 없으면 None. 시간대가 없으면 읽을 수 없는 것으로 본다"""
    t = when(x)
    if t is None:
        return f"{what}을 알 수 없음"
    return f"{what}이 지금보다 앞섬 ({t.astimezone(ZoneInfo('Asia/Seoul')):%Y-%m-%d %H:%M})" if t > now + AHEAD else None


def split_of(new, old):
    """전에 받은 마지막 날 뒤에 새로 일어난 액면분할의 배수. 여러 번이면 모두 곱한다. 기록을 주지 않는 출처면 None.
    전에 이미 받은 분할의 날짜만 며칠 옮겨진 것은 새 분할이 아니다"""
    if new.get("split") is None:
        return None
    k, had = 1., old.get("split") or {}
    for d, x in new["split"].items():
        if d > old["d"][-1] and not any(abs(x - y) < 1e-6 and apart(d, e) <= 7 and e not in new["split"] for e, y in had.items()):
            k *= x
    return k


def leap(d, c, old, low, high):
    """새로 들어온 마지막 날 하루만 크게 뛰었는가. 다음 거래일에도 그 근처면 실제 가격 변화로 보고 받는다"""
    if len(c) < 2 or (old and d[-1] <= old["d"][-1]):
        return None
    r = c[-1] / c[-2]
    return None if low - EPS <= r <= high + EPS else r


def spike(d, c, old, low, high):
    """전에 받은 날 뒤로 새로 들어온 날 가운데 하루만 튀었다가 되돌아온 날. 갱신이 여러 날 멈췄다가 이어질 때 중간의 잘못된 봉을 찾는다"""
    for i in range(1, len(c) - 1):
        if old and d[i] <= old["d"][-1]:
            continue
        a, b = c[i] / c[i - 1], c[i + 1] / c[i]
        if (a > high + EPS and b < 1 / high + EPS) or (a < low - EPS and b > 1 / low - EPS):
            return d[i]
    return None


def holes(new, old, ccy, cal):
    """거래소가 열렸는데 봉이 없는 날. 전 자료가 있으면 그 마지막 날 뒤만 본다"""
    d = set(new["d"])
    a = dt.date.fromisoformat(max(old["d"][-1] if old else new["d"][0], cal["from"]))
    n = (dt.date.fromisoformat(new["d"][-1]) - a).days
    return [x.isoformat() for x in (a + dt.timedelta(days=i) for i in range(1, n)) if is_open(ccy, x, cal) and x.isoformat() not in d]


def why_not(new, old, due, ccy=None, keep=KEEP, cal=None, now=None, gap=()):
    """새 일봉을 받을 수 없는 이유. 문제가 없으면 None. gap 은 앞선 확인에서도 비어 있던 날"""
    ccy, cal, now = ccy or new.get("ccy"), cal or calendar(), now or clock()
    lost = [k for k in NEED if k not in new]
    if lost:
        return f"옛 수집 도구가 만든 자료라 종가의 출처를 확인할 수 없음 ({', '.join(lost)} 칸이 없음)"
    if any(not isinstance(new.get(k), list) or len(new[k]) != len(new["d"]) for k in KEYS):
        return "칸의 길이가 다름"
    d, o, h, l, c, v = (new[k] for k in KEYS)
    if len(d) < 10:
        return f"거래일이 {len(d)}일뿐임"
    if bad_days(d):
        return bad_days(d)
    if d[-1] > due:
        return f"확정되지 않은 {d[-1]} 종가가 들어 있음"
    if d[-1] < due:
        return f"{due} 종가가 없음"
    # 마지막 날의 확정 대기 시간이 지난 뒤에 받은 자료여야 한다. 가격의 기록 시각은 주지 않는 출처가 있어, 있을 때만 본다
    got, ready = when(new.get("got")), ready_at(ccy, dt.date.fromisoformat(due), cal)
    bad = bad_time(new.get("got"), now, "받은 시각") or (new["pxAt"] is not None and bad_time(new["pxAt"], now, "가격의 기록 시각"))
    if bad:
        return bad
    if got < ready:
        return f"종가가 확정되기 전에 받은 자료 ({got.astimezone(ZoneInfo('Asia/Seoul')):%m-%d %H:%M}, 확정은 {ready.astimezone(ZoneInfo('Asia/Seoul')):%m-%d %H:%M}부터)"
    shut = [x for x in d if cal["from"] <= x <= cal["to"] and not is_open(ccy, dt.date.fromisoformat(x), cal)]
    if shut:
        return f"휴장일의 봉이 있음 ({shut[-1]})"
    if not all(num(x) for k in "hlc" for x in new[k]) or not all(x is None or num(x) for x in o):
        return "가격이 비었거나 0"
    for i, day in enumerate(d):
        if l[i] > h[i]:
            return f"저가가 고가보다 높음 ({day})"
        if not within(c[i], l[i], h[i]):
            return f"종가가 고가와 저가를 벗어남 ({day})"
        if o[i] is not None and not within(o[i], l[i], h[i]):
            return f"시가가 고가와 저가를 벗어남 ({day})"
        if not isinstance(v[i], int) or isinstance(v[i], bool) or v[i] < 0:
            return f"거래량이 잘못됨 ({day})"
    # 거래량 0 은 모든 날에서 본다. 받지 못한 것(novol)과 실제 0 을 나눈다
    for i in (i for i, x in enumerate(v) if x == 0 and i > 0):
        if d[i] in (new["novol"] or []):
            if i == len(d) - 1:
                return f"거래량을 받지 못함 ({d[i]}). 거래량이 0 인 것과 다름"
        elif not h[i] == l[i] == c[i] == c[i - 1]:
            return f"가격은 움직였는데 거래량이 0 ({d[i]})"
        elif not halted(new, i):
            return f"시가가 없고 거래량이 0 이라 거래 정지인지 자료가 빠진 것인지 알 수 없음 ({d[i]})"
    # 마지막 가격으로 보완한 종가는 여기서 다시 확인한다. 수집 도구가 확인했다고 믿지 않는다
    for day, x in (new["fill"] or {}).items():
        t = when((x or {}).get("at")) if isinstance(x, dict) else None
        if day not in d or t is None or not num(x.get("px")):
            return f"보완한 종가의 기록이 잘못됨 ({str(day)[:12]})"
        if not at_close(ccy, dt.date.fromisoformat(day), t, cal):
            return f"보완한 종가의 기록 시각이 {day} 마감 시각과 맞지 않음 ({t.astimezone(ZoneInfo(ZONE[ccy])):%m-%d %H:%M} 현지)"
        i = d.index(day)
        if abs(x["px"] - c[i]) > .0051 or not within(x["px"], l[i], h[i]):
            return f"보완한 가격 {x['px']:g}이 저장할 종가나 그날의 범위와 맞지 않음 ({day})"
        if t > got + AHEAD:
            return f"보완한 가격이 받은 시각보다 뒤에 기록됨 ({day})"
    band = BAND[ccy]
    miss = [x for x in holes(new, old, ccy, cal) if x not in gap]
    if miss and (old or new.get("born")):
        return f"거래일의 봉이 빠짐 ({', '.join(miss[-3:])}{' 등 ' + str(len(miss)) + '일' if len(miss) > 3 else ''}). 새로 받아도 비어 있으면 표시를 달고 받음"
    x = spike(d, c, old, *band)
    if x:
        return f"{x} 하루만 가격이 크게 튀었다가 돌아옴"
    cut = 1.
    if old:
        was, cur = dict(zip(old["d"], old["c"])), dict(zip(d, c))
        gone = [x for x in was if x >= d[0] and x not in cur]
        if gone:
            return f"있던 날이 빠짐 ({gone[-1]})"
        if len(d) < min(len(old["d"]), keep):
            return f"거래일이 {len(old['d'])}일에서 {len(d)}일로 줄어듦"
        both = [x for x in was if x in cur]
        if len(both) < min(len(was), len(cur)) * .8:
            return "전에 받은 자료와 이어지지 않음"
        r = sorted(cur[x] / was[x] for x in both)
        near = [x for x in old.get("split") or {} if new.get("split") is not None and x >= d[0] and x not in new["split"] and any(apart(x, y) <= 7 and abs(z - old["split"][x]) > 1e-6 for y, z in new["split"].items())]
        if near:
            return f"{near[-1]} 액면분할의 비율이 바뀜. 사람이 확인해야 함"
        mid, k = r[len(r) // 2], split_of(new, old)               # 액면분할이면 모든 날이 같은 비율로 바뀐다
        cut = k or 1.
        if abs(mid * cut - 1) > .005:
            if k is None:
                return f"지난 가격이 모두 {mid:.4g}배가 됨. 분할 기록을 받지 못해 확인할 수 없음"
            return f"{cut:g}대 1 분할이 지난 가격에 반영되지 않음" if cut != 1 else f"지난 가격이 모두 {mid:.4g}배가 됨. 분할 기록이 없어 가격 단위 오류로 봄"
        off = [x for x in both if over(cur[x], was[x] * mid, .01)]
        if len(off) > 2:
            return f"지난 종가 {len(off)}일이 전에 받은 값과 다름"
        big = [x for x in off if over(cur[x], was[x] * mid, .05)]
        if big:
            return f"지난 종가가 크게 바뀜 ({big[-1]}, {was[big[-1]] * mid:g} → {cur[big[-1]]:g}). 사람이 확인해야 함"
        for f, kind in (("o", "시가"), ("v", "거래량")):
            gone = [x for i, x in enumerate(d) if x in was and lacks(new, f, i) and not lacks(old, f, old["d"].index(x))]
            if gone:
                return f"전에 받은 {kind}가 새 자료에 없음 ({gone[-1]}{' 등 ' + str(len(gone)) + '일' if len(gone) > 1 else ''}). 가격 기준이 달라졌거나 빠진 날이 많아 전의 값을 잇지 않음".replace("거래량가", "거래량이")
    elif new.get("born") and len(d) < keep:
        # 새 종목. 상장한 지 얼마 안 됐으면 짧아도 되지만, 오래된 종목의 자료가 짧으면 일부만 온 것이다
        a, n = max(new["born"], cal["from"]), 0
        for i in range((dt.date.fromisoformat(due) - dt.date.fromisoformat(a)).days + 1):
            n += is_open(ccy, dt.date.fromisoformat(a) + dt.timedelta(days=i), cal)
        if len(d) < min(n, keep) * .9:
            return f"{new['born']}에 상장했는데 {len(d)}일치만 옴"
    x = leap(d, c, old, *band)
    if x:
        return f"하루에 {x:.4g}배가 됨. 가격 단위 오류일 수 있어 다음 거래일까지 미룸"
    return None


def halted(t, i):
    """거래량 0 이고 시가 · 고가 · 저가 · 종가가 모두 전날 종가면 거래 정지로 추정한다. 시가가 비었거나 거래량을 받지 못한 날은 추정하지 않는다"""
    return t["v"][i] == 0 and i > 0 and t["d"][i] not in (t.get("novol") or []) and t["o"][i] == t["h"][i] == t["l"][i] == t["c"][i] == t["c"][i - 1]


def lacks(t, f, i):
    """그날의 시가나 거래량을 받지 못했는가"""
    return t["o"][i] is None if f == "o" else t["d"][i] in (t.get("novol") or [])


def fx_bad(new, old, now):
    """새 환율을 받을 수 없는 이유. 문제가 없으면 None. now 는 지금 시각"""
    d, c = (new or {}).get("d"), (new or {}).get("c")
    if not isinstance(d, list) or not isinstance(c, list) or not d:
        return "환율을 받지 못함"
    if bad_time(new.get("got"), now, "환율을 받은 시각"):
        return bad_time(new.get("got"), now, "환율을 받은 시각")
    if len(d) != len(c) or len(d) < 100:
        return "환율 자료의 길이가 이상함"
    if bad_days(d):
        return "환율의 " + bad_days(d)
    today = now.astimezone(dt.timezone.utc).date()
    if d[-1] > today.isoformat():
        return f"환율에 미래 날짜가 있음 ({d[-1]})"
    if not all(num(x) and 500 < x < 5000 for x in c):
        return "환율이 비었거나 원/달러로 볼 수 없는 값임"
    late = sum((dt.date.fromisoformat(d[-1]) + dt.timedelta(days=i)).weekday() < 5 for i in range(1, (today - dt.date.fromisoformat(d[-1])).days + 1))
    if late > 3:
        return f"환율이 {d[-1]}에서 멈춤"
    if old:
        if d[-1] < old["d"][-1]:
            return "전에 받은 환율보다 오래됨"
        if len(d) < min(len(old["d"]), KEEP):
            return "환율 자료가 줄어듦"
        was = dict(zip(old["d"], old["c"]))
        both = [x for x in zip(d, c) if x[0] in was]
        if len(both) < len(was) * .8 or sum(over(x, was[k], .01) for k, x in both) > 2 or any(over(x, was[k], .05) for k, x in both):
            return "지난 환율이 전에 받은 값과 다름"
    x = leap(d, c, old, .95, 1.05)
    return f"환율이 하루에 {x:.4g}배가 됨. 다음 날까지 미룸" if x else None


def asked(src):
    """받으려고 한 종목 {종목: 통화}. 목록이 없는 옛 자료면 받지 못한 종목의 통화를 이름으로 어림한다(국내는 숫자 여섯 자리)"""
    got = {k: t.get("ccy") for k, t in src["tickers"].items()}
    return {**{k: "KRW" if re.fullmatch(r"\d{6}", k) else "USD" for k in src.get("failed") or []}, **got, **(src.get("want") or {})}


def recent(day, last, ccy, cal, n=RECENT):
    """day 가 last 부터 거꾸로 센 최근 n 거래일 안인가. 봉이 빈 날도 거래일로 센다"""
    a, k = dt.date.fromisoformat(day), 0
    for i in range(1, apart(day, last) + 1):
        k += is_open(ccy, a + dt.timedelta(days=i), cal) if cal["from"] <= day else 1
        if k >= n:
            return False
    return day <= last


def patch(new, old, at=None, cal=None):
    """새 자료에서 사라진 것 가운데 이어도 되는 것만 전 자료로 채운다. 채운 것은 fill 과 kept 에 남긴다"""
    new = {k: (list(x) if isinstance(x, list) else x) for k, x in new.items() if k != "live"}
    if not old or not all(isinstance(new.get(k), list) for k in KEYS) or not new["d"] or not all(real_day(x) for x in new["d"]) or len({len(new[k]) for k in KEYS}) != 1:
        return new
    k, was = split_of(new, old) or 1., {d: i for i, d in enumerate(old["d"])}
    to = lambda f, x: x if x is None else round(x * k) if f == "v" else x if k == 1 else round(x / k, 4)
    # 보완했던 종가 때문에 저장해 둔 날이 아직 비어 있으면 저장해 둔 봉을 그대로 잇는다
    for day in sorted(old.get("fill") or {}):
        if new["d"][0] < day < new["d"][-1] and day not in new["d"] and day in was:
            i = sum(x < day for x in new["d"])
            for f in KEYS:
                new[f].insert(i, day if f == "d" else to(f, old[f][was[day]]))
            new["fill"] = {**(new.get("fill") or {}), day: {**old["fill"][day], "px": to("c", old["fill"][day]["px"])}}
    # 있던 시가나 거래량이 비어 오면, 최근 거래일이고 같은 가격 기준인 것이 확인될 때만 전의 값을 남긴다. 하나라도 아니면 받지 않고 미룬다(why_not)
    cal = cal or calendar()
    had, kept = {(x["d"], x["k"]): x for x in old.get("kept") or []}, []
    for f in "ov":
        gone = [i for i, d in enumerate(new["d"]) if d in was and lacks(new, f, i) and not lacks(old, f, was[d])]
        same = lambda i: all(num(new[q][i]) and num(old[q][was[new["d"][i]]]) and not over(new[q][i], old[q][was[new["d"][i]]] / k, .001) for q in "hlc")
        if all(same(i) and ((new["d"][i], f) in had or recent(new["d"][i], new["d"][-1], new.get("ccy") or old["ccy"], cal)) for i in gone):
            for i in gone:
                d = new["d"][i]
                new[f][i] = to(f, old[f][was[d]])
                kept.append({"d": d, "k": f, "px": new[f][i], **{q: had[d, f][q] for q in ("from", "at") if (d, f) in had}} if (d, f) in had else {"d": d, "k": f, "px": new[f][i], "from": old.get("got"), "at": at})
                if f == "v":
                    new["novol"] = [x for x in new["novol"] if x != d]
    if kept:
        new["kept"] = kept
    # 사용자가 승인해 바로잡은 종가를 지킨다. 출처는 고치기 전의 값을 계속 주므로 여기서 막지 않으면 다음 갱신에 되돌아간다
    cor = []
    for x in old.get("cor") or []:
        if x["d"] not in new["d"]:
            continue                                  # 보관하는 기간을 지났다. 빠진 날이면 why_not 이 받지 않는다
        i, tol = new["d"].index(x["d"]), max(.011, x["now"] / k * 1e-4 if k != 1 else 0)
        x = {**x, "was": to("c", x["was"]), "now": to("c", x["now"])}
        c = new["c"][i]
        if not num(c):
            continue                                  # 빈 값은 채우지 않는다. why_not 이 받지 않는다
        if abs(c - x["now"]) <= tol:
            x = {q: v for q, v in x.items() if q != "odd"} | {"same": x.get("same") or at}
        elif abs(c - x["was"]) > tol and (x.get("odd") or {}).get("px") != c:
            x["odd"] = {"px": c, "at": at}
        new["c"][i] = x["now"]
        cor.append(x)
    if cor:
        new["cor"] = cor
    return new


def trim(g):
    """확인 대기 묶음을 저장할 모양으로. org 는 was 와 다를 때만 적는다"""
    org = sorted(set(g["org"]))
    return {"was": dict(sorted(g["was"].items())), "now": dict(sorted(g["now"].items())), **({"org": org} if org != sorted(g["was"]) else {}), "at": g["at"]}


def events(old, ask, new, first, k=1., at=None, hist=()):
    """전에 받은 배당에 새 배당을 잇는다. old 확정 배당, ask 확인 대기, new 출처가 준 것(없으면 None), first 보관하는 첫날, k 새 분할의 배수, hist 전에 바뀐 금액의 이력(divLog).
    돌려주는 값: 확정 배당, 확인 대기, 금액이 바뀐 이력, 안내할 글.
    출처가 배당의 고유번호를 주지 않아 날짜와 금액으로만 견준다. 전에 받은 배당이 사라지고 가까운 날에 새 배당이 오면 정정인지 다른 배당인지 알 수 없다.
    그때는 두 기록을 모두 남기되 확정에는 넣지 않는다. 출처가 둘 다 주거나 전 기록으로 되돌리면 저절로 풀린다.
    날짜가 이어서 여러 번 바뀌어도(1월 6일 → 10일 → 14일) 확인 대기 묶음의 사라진 기록 모두와 견주므로 뒤의 것이 새 배당으로 확정되지 않는다.
    한 날의 금액이 바뀌면서 가까운 날의 배당이 사라지거나(합쳐짐) 금액이 줄면서 가까운 날에 새 배당이 오면(나뉨) 합계가 전과 같아도 묶어서 확인 대기로 둔다.
    배당락일이 달라지면 그 사이에 사거나 판 사람의 받을 배당이 달라지는데, 여기는 시세만 다루어 매매를 모르기 때문이다. 결과가 같은지는 매매를 아는 화면(logic.js divs)이 정한다.
    이 묶음(mix)은 was 와 now 에 같은 날짜가 다른 금액으로 들어 있다"""
    div = lambda x: {d: round(v / k, 6) for d, v in (x or {}).items()}
    # 같은 날 금액이 조금이라도 바뀌면 이력에 남긴다. 분할로 다시 나눈 값은 출처의 반올림과 다를 수 있어 0.5%까지는 같은 것으로 본다
    alike, note, log = lambda a, b: abs(a - b) <= (max(a, b) * .005 if k != 1 else 0) + 1e-6, [], []
    old, src = {d: x for d, x in div(old).items() if d >= first}, new or {}
    # org 는 묶음 가운데 전에 확정이었던 배당의 날짜다. 날짜가 여러 번 옮겨지면 was 에는 잠깐 왔다 사라진 기록도 들어가므로 따로 적는다
    asks = [{"was": div(g["was"]), "now": div(g["now"]), "org": list(g.get("org") or g["was"]), "at": g["at"]} for g in ask or [] if max([*g["was"], *g["now"]]) >= first]
    if new is None:
        return dict(sorted(old.items())), [trim(g) for g in asks], log, note
    say = lambda m: ", ".join(f"{d} 배당 {x:g}" for d, x in sorted(m.items()))

    def change(d, a):
        if not alike(src[d], a):
            log.append({"d": d, "was": a, "now": src[d], "at": at})
            note.append(f"{d} 배당 금액 정정 {a:g} → {src[d]:g}")
    groups, free = [], {d: x for d, x in src.items() if d not in old}
    for g in [g for g in asks if set(g["was"]) & set(g["now"])]:       # 금액이 바뀐 날과 사라진(또는 새로 온) 날을 함께 묶어 둔 것
        gone, here = {d for d in g["was"] if d not in g["now"]}, {d: src[d] for d in {**g["was"], **g["now"]} if d in src}
        if gone and gone <= set(src) or set(here) == set(g["was"]) and all(alike(x, g["was"][d]) for d, x in here.items()):
            # 사라졌던 배당이 다시 왔다. 출처가 나란히 주면 서로 다른 배당이다. 나뉘었던 것이 전 기록으로 돌아온 것도 푼다
            note.append(f"{', '.join(sorted(gone or g['was']))} 배당이 다시 와서 확인 대기를 풂")
            old.update(here)
            free = {d: x for d, x in free.items() if d not in here}
            continue
        now = {d: src[d] for d in g["now"] if d in src}
        now.update({e: v for e, v in free.items() if e not in g["was"] and e not in g["now"] and any(apart(d, e) <= NEAR for d in (gone | set(g["now"])) - set(src))})
        now.update({d: src[d] for d in gone if d in src})
        for d, x in now.items():
            if d in g["now"]:
                change(d, g["now"][d])
        groups.append({**g, "now": now or g["now"]})
        free = {d: x for d, x in free.items() if d not in now}
    for g in [g for g in asks if not set(g["was"]) & set(g["now"])]:
        old.update({d: src[d] for d in g["org"] if d in src})       # 사라졌던 확정 배당이 다시 왔다. 출처가 주는 것이 맞다
        org = [d for d in g["org"] if d not in src]
        if not org:
            note.append(f"{', '.join(sorted(g['org']))} 배당이 다시 와서 확인 대기를 풂")
            continue
        both = {d: x for d, x in {**g["was"], **g["now"]}.items() if d not in g["org"] or d in org}
        for d in both:
            if d in src:
                change(d, both[d])
        here = {d: src[d] for d in both if d in src}
        gone = {d: x for d, x in both.items() if d not in src}
        # was 는 출처에서 사라진 기록, now 는 출처가 지금 주는 기록이다. 하나도 오지 않으면 앞의 나눔을 그대로 둔다
        q = {"was": gone, "now": here} if here else {"was": {d: x for d, x in g["was"].items() if d in both}, "now": g["now"]}
        # 새 배당은 묶음에서 사라진 모든 기록(was, 그리고 전에 now 였던 것)과 견준다. 출처가 아직 주는 기록과는 견주지 않는다. 그것은 새 배당과 나란히 있으니 서로 다른 배당이다
        late = {e: v for e, v in free.items() if e not in both and e not in old and any(apart(d, e) <= NEAR for d in gone)}
        lost = {d: x for d, x in g["now"].items() if d in gone}
        if late:
            if lost:
                note.append(f"확인 대기 {say(lost)}이 또 사라지고 {say(late)}이 새로 옴. 같은 배당의 정정인지 알 수 없어 함께 확인 대기로 둠")
            q = {"was": gone, "now": {**here, **late}}
        groups.append({**q, "org": org, "at": g["at"]})
    moved = {d: x for d, x in old.items() if d in src and not alike(src[d], x)}
    for d in sorted(d for d in old if d not in src):                   # 사라진 배당 곁에 금액이 바뀐 배당이 있는가
        near = [e for e in moved if apart(d, e) <= NEAR]
        if d in old and near:
            was = {x: old[x] for x in [e for e in old if e not in src and any(apart(e, m) <= NEAR for m in near)] + near}
            now = {**{e: src[e] for e in near}, **{e: v for e, v in free.items() if e not in old and any(apart(e, m) <= NEAR for m in was if m not in src)}}
            for e in near:
                change(e, old[e])
                moved.pop(e)
            groups.append({"was": was, "now": now, "org": sorted(was), "at": at})
            note.append(f"{say(was)}이 {say(now)}로 바뀜. 배당락일에 따라 받을 배당이 달라질 수 있어 확인 대기로 둠")
            for e in was:
                old.pop(e)
            free = {e: v for e, v in free.items() if e not in now}
    for d in sorted(d for d, x in old.items() if d in src and src[d] < x and not alike(src[d], x)):      # 금액이 줄고 가까운 날에 새 배당이 왔다. 한 건이 나뉘어 온 것일 수 있다
        part = {e: v for e, v in free.items() if e not in old and apart(d, e) <= NEAR}
        if part:
            change(d, old[d])
            groups.append({"was": {d: old.pop(d)}, "now": {d: src[d], **part}, "org": [d], "at": at})
            note.append(f"{say(groups[-1]['was'])}이 {say(groups[-1]['now'])}로 나뉨. 배당락일에 따라 받을 배당이 달라질 수 있어 확인 대기로 둠")
            free = {e: v for e, v in free.items() if e not in part}
    for d, x in sorted(old.items()):
        if d not in old:
            continue
        # 금액이 먼저 늘고 며칠 뒤에 옆의 배당이 사라졌다. 늘어난 만큼이 사라진 금액과 같으면 그때 합쳐진 것이다
        into = [] if d in src else [q for q in hist if q["d"] in src and q["d"] in old and q["d"] != d and apart(d, q["d"]) <= NEAR and alike(q["now"] / k, src[q["d"]]) and alike((q["now"] - q["was"]) / k, x)]
        if d in src:
            change(d, x)
            old[d] = src[d]
        elif into:
            e = into[-1]["d"]
            groups.append({"was": {d: x, e: round(into[-1]["was"] / k, 6)}, "now": {e: src[e]}, "org": sorted([d, e]), "at": at})
            note.append(f"{d} 배당 {x:g}이 앞서 금액이 늘어난 {e} 배당에 합쳐진 것으로 보임. 배당락일에 따라 받을 배당이 달라질 수 있어 확인 대기로 둠")
            old.pop(d)
        else:
            near = {e: v for e, v in free.items() if e not in old and apart(d, e) <= NEAR}
            if near:
                groups.append({"was": {d: x}, "now": near, "org": [d], "at": at})
                note.append(f"{d} 배당 {x:g}이 사라지고 {say(near)}이 새로 옴. 같은 배당의 정정인지 알 수 없어 둘 다 확인 대기로 둠")
    out = []
    for g in groups:                                                # 겹치는 묶음은 하나로 합친다
        for q in [q for q in out if set(q["now"]) & set(g["now"]) or set(q["was"]) & set(g["was"])]:
            out.remove(q)
            g = {"was": {**q["was"], **g["was"]}, "now": {**q["now"], **g["now"]}, "org": [*q["org"], *g["org"]], "at": min(q["at"] or "", g["at"] or "") or None}
        out.append(g)
    out = [trim(g) for g in out]
    held = {d for g in out for d in [*g["was"], *g["now"]]}
    sure = {d: x for d, x in {**old, **free}.items() if d not in held}
    return dict(sorted(sure.items())), sorted(out, key=lambda g: min(g["was"])), log, note


def merge(new, old, now):
    """확인을 통과한 새 자료에 전 자료의 이력과 배당을 잇는다. 돌려주는 값: 이은 자료, 이번에 바뀐 지난 값, 안내할 글"""
    halt, note = [d for i, d in enumerate(new["d"]) if halted(new, i)], []
    if halt:
        new["halt"] = halt
    if not old:
        return new, [], note
    k, at = split_of(new, old) or 1., now.isoformat(timespec="seconds")
    if old.get("div") or old.get("divAsk") or new.get("div") is None:
        src = new.get("div")
        new["div"], ask, log, note = events(old.get("div"), old.get("divAsk"), src, new["d"][0], k, at, old.get("divLog") or ())
        if old.get("div") is None and src is None and not ask:
            new["div"] = None                         # 배당을 한 번도 받지 못했다. 없음(0)이 아니라 모름이다
        if ask:
            new["divAsk"] = ask
        if src is not None and src != new["div"]:
            new["divSrc"] = src
        if old.get("divLog") or log:
            new["divLog"] = [*(old.get("divLog") or []), *log][-LOG:]
    if old.get("split"):
        b = new.get("split") or {}                    # 비율이 같고 며칠 안에서 날짜만 옮겨진 것은 같은 분할이다. 비율이 다르면 why_not 이 막는다
        new["split"] = dict(sorted({**{d: x for d, x in old["split"].items() if d >= new["d"][0] and not any(apart(d, e) <= 7 for e in b)}, **b}.items()))
    elif new.get("split") is None:
        new["split"] = old.get("split")
    was, fix, kept = {d: i for i, d in enumerate(old["d"])}, [], {(x["d"], x["k"]) for x in new.get("kept") or []}
    # 국내는 2026-09-14 부터 16~20시에 애프터마켓이 열린다. 그날 받은 거래량은 아직 끝난 값이 아니므로 다음에 달라져도 고침으로 적지 않는다. 날마다 적으면 이력이 거래량으로 차서 가격을 고친 기록이 밀려난다
    soft = old["d"][-1] if new["ccy"] == "KRW" and old.get("got") and dt.datetime.fromisoformat(old["got"]).astimezone(ZoneInfo(ZONE["KRW"])).strftime("%Y-%m-%d") == old["d"][-1] else None
    for i, d in enumerate(new["d"]):
        for f in "ohlc" + ("v" if d != soft else "") if d in was else "":
            a, b = old[f][was[d]], new[f][i]
            if a is None or b is None or (d, f) in kept or f == "v" and (lacks(new, f, i) or lacks(old, f, was[d])):
                continue
            a = a * k if f == "v" else a / k
            if abs(a - b) > (max(a, b) * .05 if f == "v" else max(.011, b * 1e-4 if k != 1 else 0)):       # 분할로 다시 나눈 값만 비례로 봐준다
                fix.append({"d": d, "k": f, "was": round(a, 4), "now": b, "at": at})
    if old.get("fix") or fix:
        new["fix"] = [*(old.get("fix") or []), *fix][-LOG:]
    # 보완했던 종가를 정식 종가와 견준다
    done = [{"d": d, "px": x["px"], "at": x["at"], "final": round(new["c"][new["d"].index(d)] * k, 4), "seen": at}
            for d, x in (old.get("fill") or {}).items() if d in new["d"] and d not in (new.get("fill") or {})]
    low, high = BAND[new["ccy"]]
    for i in range(1, len(new["d"])):
        r = new["c"][i] / new["c"][i - 1]
        if new["d"][i] > old["d"][-1] and not low - EPS <= r <= high + EPS:
            note.append(f"{new['d'][i]} 하루에 {r:.4g}배가 됨. 다음 거래일에도 그 가격이라 받음")
    if old.get("filled") or done:
        new["filled"] = [*(old.get("filled") or []), *done][-LOG:]
    return new, fix, note


def compare(new, raw, old, at):
    """국내 종목의 봉을 다른 출처와 견준다. 가격 네 칸은 1원이라도 다르면 다른 것이다. 마지막 분할 앞은 가격 기준이 달라 견주지 않는다
    거래량은 세는 기준이 달라 다른 출처가 늘 적다. 저장한 값이 그보다 적거나(90% 미만) 2.5배보다 많을 때만 표시한다"""
    if new.get("ccy") != "KRW" or raw is None:
        return old
    had = old or {}
    rows = raw.get("rows") if isinstance(raw, dict) else None
    if not isinstance(rows, dict) or not rows:
        return {**{k: x for k, x in had.items() if k not in ("err", "errAt")}, "src": "daum", "err": str((raw or {}).get("err") if isinstance(raw, dict) else "")[:100] or "빈 자료", "errAt": at}
    cut, seen, off, none, n, last = max(new.get("split") or {"": 0}), {(x["d"], x["k"]): x for x in had.get("off") or []}, [], [], 0, None
    for i, d in enumerate(new["d"]):
        if d < cut:
            continue
        b = rows.get(d)
        if not isinstance(b, list) or len(b) != 5 or not num(b[3]):
            none.append(d)
            continue
        n, last = n + 1, d
        for f, x in zip("ohlcv", b):
            a = new[f][i]
            if not num(a) or not num(x) or (f == "v" and (d in (new.get("novol") or []))):
                bad = f == "v" and a == 0 and num(x) and d not in (new.get("novol") or [])
            else:
                bad = not .9 <= a / x <= 2.5 if f == "v" else abs(a - x) > .5
            if bad:
                w = seen.get((d, f)) or {}
                off.append({"d": d, "k": f, "px": a, "other": x, "seen": w["seen"] if w.get("px") == a and w.get("other") == x else at})
    now = {(x["d"], x["k"]) for x in off}
    gone = [*(had.get("gone") or []), *({**x, "at": at} for k, x in seen.items() if k not in now and k[0] in new["d"] and k[0] in rows)][-LOG:]
    return {"src": raw.get("src") or "daum", "at": at, "day": last, "n": n, "off": off[-LOG:], "none": none[-10:], **({"gone": gone} if gone else {}), **({"more": len(off) - LOG} if len(off) > LOG else {})}


def soft_days(t, old=None):
    """거래량이 확정되지 않은 날. 2026-12-22~24 의 수집 이력에서 여기에 드는 값은 뒤에 미국 최대 5.6%, 국내 최대 9.9% 바뀌었고, 들지 않는 값은 하나도 바뀌지 않았다
    받은 때를 모르면 마지막 봉은 확정 전이다. 새 자료에 거래량이 없어 전에 받은 값을 이은 날은 그 값이 확정 전이었으면 그대로 확정 전이다"""
    got, last, was = when(t.get("got")), t["d"][-1], set()
    if old:
        was = set(old["vsoft"] if isinstance(old.get("vsoft"), list) else soft_days(old))
    out = set(t.get("fill") or {}) | {x["d"] for x in t.get("kept") or [] if x["k"] == "v" and x["d"] in was}
    if got is None or got.astimezone(ZoneInfo(ZONE[t["ccy"]])).strftime("%Y-%m-%d") <= last:
        out.add(last)
    return sorted(d for d in out if d in t["d"])


def vol_due(mine, now):
    """거래량을 확정할 수 있는 때(그 시장의 다음 날)가 되었는데 아직 확정하지 않은 마지막 봉이 있는가. {종목: 날짜}"""
    out = {}
    for k, t in sorted(mine.items()):
        d = t["d"][-1]
        if now is not None and d in (t["vsoft"] if isinstance(t.get("vsoft"), list) else soft_days(t)) and now.astimezone(ZoneInfo(ZONE[t["ccy"]])).strftime("%Y-%m-%d") > d:
            out[k] = d
    return out


def core(t):
    o = {k: x for k, x in t.items() if k not in ("got", "pxAt")}
    if o.get("chk"):
        o["chk"] = {k: x for k, x in o["chk"].items() if k not in ("at", "errAt")}      # 견준 시각만 바뀐 것은 새 자료가 아니다
    return o


def waiting(px, ccy, due, cal=None):
    """종가를 보완해 저장했고 아직 정식 종가와 견주지 못한 날 {종목: [날짜]}. 오래 지나도 오지 않은 날은 화면에 표시만 하고 더 받으러 가지 않는다"""
    cal, day, n = cal or calendar(), dt.date.fromisoformat(due), 1
    while n < WAIT and day.isoformat() > cal["from"]:
        day -= dt.timedelta(days=1)
        n += is_open(ccy, day, cal)
    out = {k: sorted(d for d in t.get("fill") or {} if d >= day.isoformat()) for k, t in px.items() if t.get("ccy") == ccy}
    return {k: d for k, d in sorted(out.items()) if d}


def state(ccy, meta, px, due, now=None):
    """DONE 정식 종가까지 확인을 마침 / CHECK 보완한 종가로 저장했고 정식 종가와 견주는 일이 남음 / VOLUME 다음 날이 되어 마지막 거래일의 거래량을 확정할 수 있음(now 를 줄 때만) / COLLECT 갱신이 남음"""
    mine, run = {k: r["data"] for k, r in px.items() if r["data"].get("ccy") == ccy}, (meta.get("runs") or {}).get(ccy) or {}
    fx = meta.get("fxRun") or {"ok": True}
    if not mine or any(t["d"][-1] < due for t in mine.values()) or run.get("ok") is not True or run.get("day") != due or fx.get("ok") is not True:
        return "COLLECT"
    return "CHECK" if waiting(mine, ccy, due) else "VOLUME" if vol_due(mine, now) else "DONE"


def is_done(ccy, meta, px, due):
    return state(ccy, meta, px, due) == "DONE"


def after(ccy, meta, px, due, now=None):
    """이 시각보다 뒤에 만들어진 수집 파일만 쓴다. 앞선 실행이 이미 보고 거부했거나 정식 종가가 없던 파일을 다시 읽지 않기 위해서다. 없으면 None"""
    run, fx, t = (meta.get("runs") or {}).get(ccy) or {}, meta.get("fxRun") or {}, []
    if fx.get("ok") is False:
        t.append(fx.get("at"))
    if run.get("due") == due and (run.get("why") and run.get("seen") or set(run.get("miss") or {}) - set(run.get("later") or []) or state(ccy, meta, px, due, now) in ("CHECK", "VOLUME")):
        t.append(run.get("at"))
    t = [x for x in map(when, t) if x]
    return max(t).isoformat() if t else None


def build(ccy, meta_doc, px, src, due, now, failed=None):
    """돌려주는 값: 저장할 것 {경로: (내용, 지금 판 번호)}, 결과 요약. meta/app 은 늘 마지막이다"""
    meta, at, cal = dict(meta_doc["data"]), now.isoformat(timespec="seconds"), calendar()
    before = (meta.get("runs") or {}).get(ccy) or {}
    mine = {k for k, r in px.items() if r["data"].get("ccy") == ccy}
    out, miss, same, note, size, later, gaps = {}, {}, [], [], 0, [], {}
    if not failed:
        got = {k: t for k, t in src["tickers"].items() if t.get("ccy") == ccy}
        for k in sorted(mine | set(got) | {k for k, c in asked(src).items() if c == ccy}):
            old = px[k]["data"] if k in px else None
            if k not in got:
                miss[k] = "수집 실패" if old else "새 종목인데 수집 실패"
                continue
            new = patch({"got": src.get("generated"), **got[k]}, old, at, cal)
            seen = (before.get("gap") or {}).get(k) or {}          # 앞서 본 파일에서도 비어 있던 날. 그 뒤에 새로 받은 파일에서도 비어 있으면 받는다
            skip = [d for d, x in seen.items() if when(x) and when(new.get("got")) and when(new["got"]) > when(x)]
            bad = why_not(new, old, due, ccy, max(300, src.get("keep") or KEEP), cal, now, skip)
            if bad:
                miss[k] = bad
                if bad.startswith("거래일의 봉이 빠짐"):
                    gaps[k] = {d: seen.get(d) or new["got"] for d in holes(new, old, ccy, cal)}
                continue
            gap = holes(new, None, ccy, cal)
            if gap:
                new["gap"] = gap
            if len(new["d"]) < 220 and not new.get("born"):
                new["short"] = len(new["d"])
                if not old:
                    note.append(f"{k} {len(new['d'])}일치만 왔고 상장일을 받지 못해 자료가 일부인지 확인하지 못함")
            raw = new.pop("chk", None)
            new, fix, more = merge(new, old, now)
            new["vsoft"] = soft_days(new, old)
            chk = compare(new, raw, (old or {}).get("chk"), at)
            if chk:
                new["chk"] = chk
                if chk.get("err"):
                    more.append(f"다른 출처와 견주지 못함 ({chk['err']})")
                elif chk["day"] != new["d"][-1]:
                    more.append(f"{new['d'][-1]} 봉이 다른 출처에 아직 없어 견주지 못함")
                more += [f"{x['d']} {NAME[x['k']]} 다른 출처와 다름 (저장 {x['px']:g}, 다음 {x['other']:g}). 값은 바꾸지 않음" for x in chk.get("off", []) if x["seen"] == at and not chk.get("err")][-6:]
            more += [f"{x['d']} 종가는 승인받아 {x['now']:g}로 바로잡은 값인데 출처가 {x['odd']['px']:g}을 새로 줌. 바로잡은 값을 지킴. 사람이 확인해야 함" for x in new.get("cor") or [] if (x.get("odd") or {}).get("at") == at]
            if old and core(new) == core(old):
                same.append(k)                        # 앞선 실행이나 다른 기기가 이미 저장했다
                continue
            n = len(json.dumps(new, separators=(",", ":"), ensure_ascii=False).encode())
            if n > min(DOC, BYTES):
                miss[k] = f"자료가 {n // 1000}KB라 한 종목에 저장할 수 있는 {min(DOC, BYTES) // 1000}KB를 넘음. 다시 해도 같으니 사람이 확인해야 함"
                continue
            if len(out) >= FILES or size + n > BYTES:
                miss[k] = "한 번에 저장할 수 있는 양을 넘어 다음 차례로 미룸"
                later.append(k)
                continue
            if old and (set(old.get("div") or {}) - set(got[k].get("div") or {})) & set(new.get("div") or {}):
                note.append(f"{k} 배당 기록이 빠져 전에 받은 것을 남김")
            note += [f"{k} {x}" for x in more]
            note += [f"{k} {x['d']} {NAME[x['k']]} 칸이 비어 전에 받은 값을 남김" for x in new.get("kept") or [] if x["at"] == at]
            note += [f"{k} {x['d']} {NAME[x['k']]} 정정 {x['was']:g} → {x['now']:g}" for x in fix[::-1]]
            size += n
            out[f"px/{k}"] = (new, px[k]["version"] if k in px else None)
        if not out and not same:
            failed = "새 종가를 받지 못했습니다. 임시 휴장일이면 정상입니다" if all(v == f"{due} 종가가 없음" for v in miss.values()) else "받은 자료가 확인을 통과하지 못했습니다"
    if not failed:
        # 종목이 하나라도 확인을 통과했을 때만 환율과 순서를 바꾼다. 모두 실패하면 전 자료를 그대로 둔다
        order = [k for k in src["tickers"] if k in px or f"px/{k}" in out]
        meta["order"] = order + [k for k in meta.get("order", []) if k not in order]
        bad, last = fx_bad(src.get("fx"), meta.get("fx"), now), meta.get("fxRun") or {}
        moved = [] if bad else [{"d": d, "was": was, "now": c} for d, c in zip(src["fx"]["d"], src["fx"]["c"]) for was in [dict(zip(meta["fx"]["d"], meta["fx"]["c"])).get(d) if meta.get("fx") else None] if was and abs(c - was) > .011]
        if not bad:
            meta["fx"] = {"d": src["fx"]["d"], "c": src["fx"]["c"]}
        meta["fxRun"] = {"ok": not bad, "at": at, "okAt": last.get("okAt") if bad else at, "got": last.get("got") if bad else src["fx"]["got"], "day": meta["fx"]["d"][-1] if meta.get("fx") else None, **({"why": bad} if bad else {}), **({"fix": moved[-LOG:]} if moved else {})}
        meta["generated"] = src["generated"]
    ok = not failed and not miss
    days = [t[0]["d"][-1] for t in out.values()] + [px[k]["data"]["d"][-1] for k in mine if f"px/{k}" not in out]
    run = {"ok": ok, "at": at, "okAt": at if ok else before.get("okAt"), "day": max(days) if days else None, "due": due, "miss": miss,
           "n": len(out), "same": len(same), "tries": (before.get("tries") or 0) + 1 if before.get("due") == due else 1}
    if note:
        run["note"] = [*note[:19], f"그 밖에 {len(note) - 19}건"] if len(note) > 20 else note
    if src:
        run["seen"] = src.get("generated")            # 받은 파일을 실제로 보았다
    if later:
        run["later"] = later
    if gaps:
        run["gap"] = gaps
    wait = waiting({**{k: r["data"] for k, r in px.items()}, **{p[3:]: t[0] for p, t in out.items()}}, ccy, due, cal)
    if wait:
        run["wait"] = wait
    left = expiring(now, cal)
    if left:
        run["cal"] = left
    if failed:
        run["why"] = failed
    meta["runs"] = {**(meta.get("runs") or {}), ccy: run}
    if out or same:
        meta["tradingDay"] = max([run["day"]] + [r["data"]["d"][-1] for r in px.values()])
    out["meta/app"] = (meta, meta_doc["version"])
    return out, run


def correct(px, rows, at):
    """승인받은 지난 종가 정정. rows [{tk, d, was, now, naver [시, 고, 저, 종], daum [...]}]. 돌려주는 값: 저장할 것, 바꾼 목록, 보류한 목록
    종가 한 칸만 바꾼다. 하나라도 맞지 않는 건은 그 건만 보류한다"""
    out, done, held = {}, [], []
    for x in rows:
        k, d, a, b = x["tk"], x["d"], x.get("naver"), x.get("daum")
        t = out[f"px/{k}"][0] if f"px/{k}" in out else (px.get(k) or {}).get("data")
        i = t["d"].index(d) if t and d in t["d"] else None
        ok = lambda v: isinstance(v, list) and len(v) >= 4 and all(num(q) for q in v[:4])
        why = ("저장된 날이 없음" if i is None else
               "이미 바로잡은 날임" if any(q["d"] == d for q in t.get("cor") or []) else
               f"저장된 종가 {t['c'][i]:g}이 변경 전 값 {x['was']:g}과 다름" if t["c"][i] != x["was"] else
               "두 출처의 값이 온전하지 않음" if not ok(a) or not ok(b) else
               "두 출처가 서로 다름" if a[:4] != b[:4] else
               f"두 출처의 종가 {a[3]:g}이 승인받은 값 {x['now']:g}과 다름" if a[3] != x["now"] else
               "시가 · 고가 · 저가가 출처와 달라 가격 조정 기준이 같은지 알 수 없음" if [t[f][i] for f in "ohl"] != a[:3] else
               "그날 뒤에 액면분할이 있어 가격 조정 기준을 다시 봐야 함" if any(q > d for q in t.get("split") or {}) else
               "종가가 고가와 저가를 벗어남" if not t["l"][i] <= x["now"] <= t["h"][i] else None)
        if why:
            held.append({"tk": k, "d": d, "why": why})
            continue
        t = {**t, "c": [*t["c"][:i], x["now"], *t["c"][i + 1:]],
             "cor": sorted([*(t.get("cor") or []), {"d": d, "was": x["was"], "now": x["now"], "at": at, "src": {"naver": a[:4], "daum": b[:4]}}], key=lambda q: q["d"]),
             "fix": [*(t.get("fix") or []), {"d": d, "k": "c", "was": x["was"], "now": x["now"], "at": at, "by": "cor"}][-LOG:]}
        out[f"px/{k}"] = (t, px[k]["version"])
        done.append({"tk": k, "d": d, "was": x["was"], "now": x["now"]})
    return out, done, held


def gh(*a, raw=False):
    r = subprocess.run(["gh", "api", *a], capture_output=True, timeout=90)
    if r.returncode:
        raise RuntimeError(r.stderr.decode(errors="replace").strip()[:200] or r.stdout.decode(errors="replace")[:200])
    return r.stdout if raw else json.loads(r.stdout or b"null")


def stale(src, ccy, due, now=None, floor=None):
    """이 자료로 바로 갱신할 수 없는 이유. 쓸 수 있으면 None.
    마지막 날이 맞고, 받으려던 이 시장 종목이 다 있고, 모두 확정 대기 시간 뒤에 받은 것이고, 환율도 옳아야 한다.
    floor 는 앞선 실행이 자료를 본 시각이다. 그 전에 만들어진 파일은 이미 거부했거나 정식 종가가 없던 것이라 다시 읽지 않는다"""
    now, want = now or clock(), {k for k, c in asked(src).items() if c == ccy}
    made, floor, ready = when(src.get("generated")), when(floor), ready_at(ccy, dt.date.fromisoformat(due))
    if bad_time(src.get("generated"), now, "파일을 만든 시각"):
        return bad_time(src.get("generated"), now, "파일을 만든 시각")
    if floor and made <= floor:
        return "앞선 실행이 이미 본 자료"
    if not want:
        return "이 시장의 종목이 없음"
    for k in sorted(want):
        t = src["tickers"].get(k)
        if not t or not t.get("d"):
            return f"{k} 자료가 없음"
        if not real_day(t["d"][-1]) or t["d"][-1] < due:
            return f"{k} {due} 종가가 없음"
        got = t.get("got") or src.get("generated")
        if bad_time(got, now, "받은 시각"):
            return f"{k} " + bad_time(got, now, "받은 시각")
        if when(got) < ready:
            return f"{k} 종가가 확정되기 전에 받은 자료"
    return fx_bad(src.get("fx"), None, now)


def fresh(src, ccy, due, now=None, floor=None):
    return stale(src, ccy, due, now, floor) is None


def collect(ccy, due, path, call=gh, sleep=time.sleep, tries=2, limit=480, floor=None):
    """돌고 있는 수집이 있으면 그것을 기다린다. 없을 때만 새로 돌리고, 많아야 두 번이다"""
    base, note = f"repos/{REPO}/actions/workflows/{FLOW}", []

    def take():
        data = json.loads(call(f"repos/{REPO}/contents/{SRC}?ref={BRANCH}", "-H", "Accept: application/vnd.github.raw+json", raw=True))
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        return data

    def runs():
        return call(f"{base}/runs?branch={BRANCH}&per_page=10")["workflow_runs"]

    why = stale(take(), ccy, due, None, floor)
    if not why:
        return "이미 모아 둔 자료를 씀"
    note.append(f"모아 둔 자료는 쓰지 않음: {why}")
    for n in range(tries):
        seen = runs()
        busy = [r for r in seen if r["status"] != "completed"]
        if busy:
            note.append("돌고 있던 수집을 기다림")
            rid = busy[0]["id"]
        else:
            top, rid = max([r["id"] for r in seen], default=0), None
            call("-X", "POST", f"{base}/dispatches", "-f", f"ref={BRANCH}", raw=True)
            note.append("수집을 돌림")
        spent = 0
        while True:
            sleep(12)
            spent += 12
            now = runs()
            rid = rid or next((r["id"] for r in now if r["id"] > top), None)
            r = next((r for r in now if r["id"] == rid), None)
            if r and r["status"] == "completed":
                break
            if spent >= limit:
                raise RuntimeError("수집이 제시간에 끝나지 않음")
        why = stale(take(), ccy, due, None, floor) if r["conclusion"] == "success" else "수집 작업이 끝나지 못함"
        if not why:
            return ", ".join(note)
        note.append(f"결과 {r['conclusion']}, {why}")
        if n + 1 < tries:
            sleep(60)
    return ", ".join(note) + ". 일부 자료가 모자람"


def from_git(ccy, due, path, run=subprocess.run, floor=None):
    """수집 작업을 돌릴 권한이 없을 때. 브랜치에 이미 새 자료가 올라와 있으면 그것을 쓴다"""
    if run(["git", "fetch", "-q", "--depth", "1", "origin", BRANCH], cwd=HERE, capture_output=True, timeout=90).returncode:
        return False
    r = run(["git", "show", f"FETCH_HEAD:{SRC}"], cwd=HERE, capture_output=True, timeout=30)
    if r.returncode or not fresh(json.loads(r.stdout), ccy, due, None, floor):
        return False
    with open(path, "wb") as f:
        f.write(r.stdout)
    return True


def out_dir(path, ccy, here=HERE, P=os.path):
    """화면 저장 도구는 저장소 폴더 안의 파일만 받는다. 밖을 가리키면 git 에서 제외된 폴더로 바꾼다"""
    full = P.abspath(path)
    a, b = P.normcase(full), P.normcase(P.abspath(here))
    try:
        inside = a != b and P.commonpath([a, b]) == b
    except ValueError:                                # 윈도우에서 드라이브가 다르면 견줄 수 없다
        inside = False
    return full if inside else P.join(here, "pullback", "private", "feed", "out-" + ccy)


def note_path(ccy):
    return os.path.join(HERE, "pullback", "private", "feed", f"after-{ccy}.json")


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["need", "collect", "build", "verify", "correct"])
    p.add_argument("ccy", choices=[*ZONE])
    for k in ("meta", "px", "file", "out", "failed"):
        p.add_argument("--" + k)
    a = p.parse_args(argv)
    now = clock()
    due = due_day(a.ccy, now)
    if a.cmd == "collect":
        # need 가 적어 둔 시각을 읽는다. 저장소에서 받은 파일을 함께 넘기면 그것을 쓴다
        floor = None
        if a.meta and a.px:
            floor = after(a.ccy, docs(a.meta)["app"]["data"], docs(a.px), due, now)
        elif os.path.exists(note_path(a.ccy)):
            with open(note_path(a.ccy), encoding="utf-8") as f:
                x = json.load(f)
            floor = x["after"] if x["due"] == due and when(x["at"]) and now - when(x["at"]) < dt.timedelta(hours=2) else None
        try:
            print(collect(a.ccy, due, a.file, floor=floor))
        except RuntimeError as e:
            if not from_git(a.ccy, due, a.file, floor=floor):
                print(f"수집 실패: {e}")
                return 1
            print(f"이미 모아 둔 자료를 씀. 수집 작업에는 접근하지 못함: {e}")
        return 0
    meta, px = docs(a.meta)["app"], docs(a.px)
    if a.cmd == "need":
        st = state(a.ccy, meta["data"], px, due, now)
        os.makedirs(os.path.dirname(note_path(a.ccy)), exist_ok=True)
        with open(note_path(a.ccy), "w", encoding="utf-8") as f:
            json.dump({"at": now.isoformat(), "due": due, "after": after(a.ccy, meta["data"], px, due, now)}, f)
        print(f"{'DONE' if st == 'DONE' else 'COLLECT'} {a.ccy} 확정된 마지막 거래일 {due}{'. 보완한 종가로 저장돼 있어 정식 종가와 견줘야 함' if st == 'CHECK' else '. 마감 직후에 받은 거래량이라 확정된 값을 다시 받아야 함' if st == 'VOLUME' else ''}")
        if expiring(now):
            print(f"시장 달력이 {expiring(now)['to']}에 끝남. {expiring(now)['left']}일 남음. data/closed-days.json 을 늘려야 함")
        return 0
    a.out = out_dir(a.out, a.ccy)
    if a.cmd in ("build", "correct"):
        src = None
        if not a.failed:
            with open(a.file, encoding="utf-8") as f:
                src = json.load(f)
        if a.cmd == "correct":
            out, done, held = correct(px, src, now.isoformat(timespec="seconds"))
            run = {"바꿈": done, "보류": held}
        else:
            out, run = build(a.ccy, meta, px, src, due, now, a.failed)
        os.makedirs(a.out, exist_ok=True)
        files = []
        for path, (data, ver) in out.items():
            f = os.path.join(a.out, path.replace("/", "-") + ".json")
            with open(f, "w", encoding="utf-8") as g:
                json.dump(data, g, separators=(",", ":"), ensure_ascii=False)
            files.append({"op": "set", "path": path, "file_path": f, **({"ifVersion": ver} if ver else {})})
        with open(os.path.join(a.out, "list.json"), "w", encoding="utf-8") as g:
            json.dump(files, g)
        print(json.dumps(files, separators=(",", ":")))
        print("결과", json.dumps(run, ensure_ascii=False))
        return 0
    with open(os.path.join(a.out, "list.json"), encoding="utf-8") as f:
        files = json.load(f)
    bad = []
    for x in files:
        with open(x["file_path"], encoding="utf-8") as f:
            want = json.load(f)
        got = meta if x["path"] == "meta/app" else px.get(x["path"][3:], {})
        if got.get("data") != want:
            bad.append(x["path"])
    print("저장 확인: " + (f"다름 {bad}. 일부만 저장됐거나 다른 기기가 먼저 바꿨다. 1번(새로 받기)부터 다시 하면 이미 저장된 것은 건너뛰고 남은 것만 저장한다" if bad else f"{len(files)}개 모두 같음"))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
