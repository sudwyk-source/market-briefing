#!/usr/bin/env python3
"""모아 둔 일봉을 화면의 저장소로 옮길 파일로 만든다. 시장 하나(USD 또는 KRW)씩 다룬다.

  python3 pilot_feed.py need    KRW --meta M --px P             갱신할 것이 있는지 본다. DONE 이면 아무것도 하지 않는다
  python3 pilot_feed.py collect KRW --file F                    작업 브랜치의 수집 작업을 돌리고 결과를 F 에 받는다. 이미 새 자료가 있으면 돌리지 않는다
  python3 pilot_feed.py build   KRW --meta M --px P --file F --out D    확인을 통과한 종목만 D 에 쓰고 저장할 목록을 보인다
  python3 pilot_feed.py build   KRW --meta M --px P --failed "이유" --out D   실패했다는 표시만 만든다. 시세는 그대로 둔다
  python3 pilot_feed.py verify  KRW --meta M --px P --out D     저장된 값이 만든 파일과 같은지 본다

M 과 P 는 저장소에서 받은 파일이다. 한 줄에 {id, data, version} 하나씩 들어 있다.
확정 종가만 다룬다. 마감 뒤 대기 시간이 지나기 전에 받은 자료나 확인을 통과하지 못한 종목은 받지 않고, 전에 받은 정상 자료를 그대로 둔다.
px 와 meta 에만 쓴다. 사용자의 기록(trades, flows, holds, plans, settings)은 다루지 않는다.

종목 문서에는 수집한 값에 더해 아래를 남긴다.
  fix     뒤늦게 바뀐 지난 값의 이력 [{d 날짜, k 칸, was, now, at 바뀐 것을 받은 시각}]
  filled  종가를 보완했던 날을 나중의 정식 종가와 견준 결과 [{d, px 보완한 값, at 그 가격의 기록 시각, final 정식 종가, seen}]
  halt    거래량이 0 이고 가격이 전날 종가 그대로인 날. 거래 정지로 본다
meta/app 의 runs 에는 시장별 결과, fxRun 에는 환율의 결과를 따로 적는다.
"""
import argparse, datetime as dt, json, os, re, subprocess, sys, time
from zoneinfo import ZoneInfo
from market_days import ZONE, calendar, due_day, is_open, ready_at  # noqa: F401

HERE = os.path.dirname(os.path.abspath(__file__))
REPO, BRANCH, FLOW, SRC = "sudwyk-source/market-briefing", "claude/loving-dirac-12yi6y", "ohlcv-collect.yml", "data/ohlcv-pilot.json"
KEYS, KEEP, LOG = "dohlcv", 400, 50          # KEEP 은 ohlcv.py 가 남기는 거래일 수, LOG 는 남길 이력의 수
FILES, BYTES = 49, 900_000                   # 화면 저장 도구가 한 번에 받는 양(문서 50개, 960KiB)보다 작게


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


def split_of(new, last):
    """전에 받은 마지막 날 뒤에 일어난 액면분할의 배수. 기록을 주지 않는 출처면 None"""
    if new.get("split") is None:
        return None
    k = 1.
    for d, x in new["split"].items():
        k *= x if d > last else 1
    return k


def leap(d, c, old, low, high):
    """새로 들어온 마지막 날 하루만 크게 뛰었는가. 다음 거래일에도 그 근처면 실제 가격 변화로 보고 받는다"""
    if len(c) < 2 or (old and d[-1] <= old["d"][-1]):
        return None
    r = c[-1] / c[-2]
    return None if low <= r <= high else r


def why_not(new, old, due, ccy=None, keep=KEEP, cal=None):
    """새 일봉을 받을 수 없는 이유. 문제가 없으면 None"""
    ccy, cal = ccy or new.get("ccy"), cal or calendar()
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
    # 마지막 날의 확정 대기 시간이 지난 뒤에 받은 자료여야 한다
    got, ready = when(new.get("got")), ready_at(ccy, dt.date.fromisoformat(due), cal)
    if got is None:
        return "받은 시각을 알 수 없음"
    if got < ready:
        return f"종가가 확정되기 전에 받은 자료 ({got.astimezone(ZoneInfo('Asia/Seoul')):%m-%d %H:%M}, 확정은 {ready.astimezone(ZoneInfo('Asia/Seoul')):%m-%d %H:%M}부터)"
    shut = [x for x in d if cal["from"] <= x <= cal["to"] and not is_open(ccy, dt.date.fromisoformat(x), cal)]
    if shut:
        return f"휴장일의 봉이 있음 ({shut[-1]})"
    if not all(num(x) for k in "hlc" for x in new[k]) or not all(x is None or num(x) for x in o):
        return "가격이 비었거나 0"
    for i, day in enumerate(d):
        e = max(.011, h[i] * 1e-4)                    # 소수 둘째 자리에서 반올림한 차이까지만 봐준다
        if l[i] > h[i]:
            return f"저가가 고가보다 높음 ({day})"
        if not l[i] - e <= c[i] <= h[i] + e:
            return f"종가가 고가와 저가를 벗어남 ({day})"
        if o[i] is not None and not l[i] - e <= o[i] <= h[i] + e:
            return f"시가가 고가와 저가를 벗어남 ({day})"
        if not isinstance(v[i], int) or isinstance(v[i], bool) or v[i] < 0:
            return f"거래량이 잘못됨 ({day})"
    if v[-1] == 0 and (d[-1] in (new.get("novol") or []) or not halted(new, len(d) - 1)):
        return f"가격은 움직였는데 거래량이 0 ({d[-1]})"
    cut = 1.
    if old:
        was, now = dict(zip(old["d"], old["c"])), dict(zip(d, c))
        gone = [x for x in was if x >= d[0] and x not in now]
        if gone:
            return f"있던 날이 빠짐 ({gone[-1]})"
        if len(d) < min(len(old["d"]), keep):
            return f"거래일이 {len(old['d'])}일에서 {len(d)}일로 줄어듦"
        both = [x for x in was if x in now]
        if len(both) < min(len(was), len(now)) * .8:
            return "전에 받은 자료와 이어지지 않음"
        r = sorted(now[x] / was[x] for x in both)
        mid, k = r[len(r) // 2], split_of(new, old["d"][-1])     # 액면분할이면 모든 날이 같은 비율로 바뀐다
        cut = k or 1.
        if abs(mid * cut - 1) > .005:
            if k is None:
                return f"지난 가격이 모두 {mid:.4g}배가 됨. 분할 기록을 받지 못해 확인할 수 없음"
            return f"{cut:g}대 1 분할이 지난 가격에 반영되지 않음" if cut != 1 else f"지난 가격이 모두 {mid:.4g}배가 됨. 분할 기록이 없어 가격 단위 오류로 봄"
        off = [x for x in both if abs(now[x] / was[x] / mid - 1) > .01]
        if len(off) > 2:
            return f"지난 종가 {len(off)}일이 전에 받은 값과 다름"
        big = [x for x in off if abs(now[x] / was[x] / mid - 1) > .05]
        if big:
            return f"지난 종가가 크게 바뀜 ({big[-1]}, {was[big[-1]] * mid:g} → {now[big[-1]]:g}). 사람이 확인해야 함"
    elif new.get("born") and len(d) < keep:
        # 새 종목. 상장한 지 얼마 안 됐으면 짧아도 되지만, 오래된 종목의 자료가 짧으면 일부만 온 것이다
        a, n = max(new["born"], cal["from"]), 0
        for i in range((dt.date.fromisoformat(due) - dt.date.fromisoformat(a)).days + 1):
            n += is_open(ccy, dt.date.fromisoformat(a) + dt.timedelta(days=i), cal)
        if len(d) < min(n, keep) * .9:
            return f"{new['born']}에 상장했는데 {len(d)}일치만 옴"
    x = leap(d, c, old, *((.69, 1.31) if ccy == "KRW" else (.4, 2.5)))     # 국내는 하루 30%가 한도다
    if x:
        return f"하루에 {x:.4g}배가 됨. 가격 단위 오류일 수 있어 다음 거래일까지 미룸"
    return None


def halted(t, i):
    """거래량 0 이고 가격이 전날 종가에서 움직이지 않았으면 거래 정지로 본다"""
    return t["v"][i] == 0 and i > 0 and t["h"][i] == t["l"][i] == t["c"][i] == t["c"][i - 1]


def fx_bad(new, old, now):
    """새 환율을 받을 수 없는 이유. 문제가 없으면 None. now 는 지금 시각"""
    d, c = (new or {}).get("d"), (new or {}).get("c")
    if not isinstance(d, list) or not isinstance(c, list) or not d:
        return "환율을 받지 못함"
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
        off = [abs(x / was[k] - 1) for k, x in both]
        if len(both) < len(was) * .8 or sum(x > .01 for x in off) > 2 or max(off) > .05:
            return "지난 환율이 전에 받은 값과 다름"
    x = leap(d, c, old, .95, 1.05)
    return f"환율이 하루에 {x:.4g}배가 됨. 다음 날까지 미룸" if x else None


def asked(src):
    """받으려고 한 종목 {종목: 통화}. 목록이 없는 옛 자료면 받지 못한 종목의 통화를 이름으로 어림한다(국내는 숫자 여섯 자리)"""
    got = {k: t.get("ccy") for k, t in src["tickers"].items()}
    return {**{k: "KRW" if re.fullmatch(r"\d{6}", k) else "USD" for k in src.get("failed") or []}, **got, **(src.get("want") or {})}


def patch(new, old):
    """보완했던 종가 때문에 저장해 둔 날이 새 자료에서 아직 비어 있으면 저장해 둔 봉을 그대로 잇는다"""
    new = {k: (list(x) if isinstance(x, list) else x) for k, x in new.items() if k != "live"}
    if old and all(isinstance(new.get(k), list) for k in KEYS) and all(real_day(x) for x in new["d"]) and new["d"]:
        for day in sorted(old.get("fill") or {}):
            if new["d"][0] < day < new["d"][-1] and day not in new["d"] and day in old["d"] and len({len(new[k]) for k in KEYS}) == 1:
                i, j = sum(x < day for x in new["d"]), old["d"].index(day)
                for k in KEYS:
                    new[k].insert(i, old[k][j])
                new["fill"] = {**(new.get("fill") or {}), day: old["fill"][day]}
    return new


def merge(new, old, now):
    """확인을 통과한 새 자료에 전 자료의 이력과 배당을 잇는다"""
    halt = [d for i, d in enumerate(new["d"]) if halted(new, i)]
    if halt:
        new["halt"] = halt
    if not old:
        return new
    k, at = split_of(new, old["d"][-1]) or 1., now.isoformat(timespec="seconds")
    # 배당과 분할. 새 자료에 없으면 전에 받은 것을 남긴다. 날짜가 며칠 옮겨진 것은 정정으로 본다
    near = lambda d, m: any(abs((dt.date.fromisoformat(x) - dt.date.fromisoformat(d)).days) <= 7 for x in m)
    for f, scale in (("div", 1 / k), ("split", 1)):
        a, b = old.get(f), new.get(f)
        if a:
            left = {d: round(x * scale, 6) for d, x in a.items() if new["d"][0] <= d <= old["d"][-1] and not near(d, b or {})}
            new[f] = dict(sorted({**left, **(b or {})}.items()))
        elif b is None and a is not None:
            new[f] = a
    was, fix = {d: i for i, d in enumerate(old["d"])}, []
    for i, d in enumerate(new["d"]):
        for f in "ohlcv" if d in was else "":
            a, b = old[f][was[d]], new[f][i]
            if a is None or b is None:
                continue
            a = a * k if f == "v" else a / k
            if abs(a - b) > (max(a, b) * .05 if f == "v" else max(.011, b * 1e-4)):
                fix.append({"d": d, "k": f, "was": round(a, 4), "now": b, "at": at})
    if old.get("fix") or fix:
        new["fix"] = [*(old.get("fix") or []), *fix][-LOG:]
    # 보완했던 종가를 정식 종가와 견준다
    done = [{"d": d, "px": x["px"], "at": x["at"], "final": round(new["c"][new["d"].index(d)] * k, 4), "seen": at}
            for d, x in (old.get("fill") or {}).items() if d in new["d"] and d not in (new.get("fill") or {})]
    if old.get("filled") or done:
        new["filled"] = [*(old.get("filled") or []), *done][-LOG:]
    return new


def core(t):
    return {k: x for k, x in t.items() if k not in ("got", "pxAt")}


def is_done(ccy, meta, px, due):
    mine, run = [r["data"] for r in px.values() if r["data"].get("ccy") == ccy], (meta.get("runs") or {}).get(ccy) or {}
    fx = meta.get("fxRun") or {"ok": True}
    return bool(mine) and all(t["d"][-1] >= due for t in mine) and run.get("ok") is True and run.get("day") == due and fx.get("ok") is True


def build(ccy, meta_doc, px, src, due, now, failed=None):
    """돌려주는 값: 저장할 것 {경로: (내용, 지금 판 번호)}, 결과 요약. meta/app 은 늘 마지막이다"""
    meta, at, cal = dict(meta_doc["data"]), now.isoformat(timespec="seconds"), calendar()
    before = (meta.get("runs") or {}).get(ccy) or {}
    mine = {k for k, r in px.items() if r["data"].get("ccy") == ccy}
    out, miss, same, note, size = {}, {}, [], [], 0
    if not failed:
        got = {k: t for k, t in src["tickers"].items() if t.get("ccy") == ccy}
        for k in sorted(mine | set(got) | {k for k, c in asked(src).items() if c == ccy}):
            old = px[k]["data"] if k in px else None
            if k not in got:
                miss[k] = "수집 실패" if old else "새 종목인데 수집 실패"
                continue
            new = patch({"got": src.get("generated"), **got[k]}, old)
            bad = why_not(new, old, due, ccy, max(300, src.get("keep") or KEEP), cal)
            if bad:
                miss[k] = bad
                continue
            new = merge(new, old, now)
            if old and core(new) == core(old):
                same.append(k)                        # 앞선 실행이나 다른 기기가 이미 저장했다
                continue
            if old and (set(old.get("div") or {}) - set(got[k].get("div") or {})) & set(new.get("div") or {}):
                note.append(f"{k} 배당 기록이 빠져 전에 받은 것을 남김")
            for x in (new.get("fix") or [])[len((old or {}).get("fix") or []):]:
                note.append(f"{k} {x['d']} {dict(zip('ohlcv', ('시가', '고가', '저가', '종가', '거래량')))[x['k']]} 정정 {x['was']:g} → {x['now']:g}")
            n = len(json.dumps(new, separators=(",", ":"), ensure_ascii=False).encode())
            if len(out) >= FILES or size + n > BYTES:
                miss[k] = "한 번에 저장할 수 있는 양을 넘어 다음 차례로 미룸"
                continue
            size += n
            out[f"px/{k}"] = (new, px[k]["version"] if k in px else None)
        if not out and not same:
            failed = "새 종가를 받지 못했습니다. 임시 휴장일이면 정상입니다" if all(v == f"{due} 종가가 없음" for v in miss.values()) else "받은 자료가 확인을 통과하지 못했습니다"
    if not failed:
        # 종목이 하나라도 확인을 통과했을 때만 환율과 순서를 바꾼다. 모두 실패하면 전 자료를 그대로 둔다
        order = [k for k in src["tickers"] if k in px or f"px/{k}" in out]
        meta["order"] = order + [k for k in meta.get("order", []) if k not in order]
        bad, last = fx_bad(src.get("fx"), meta.get("fx"), now), meta.get("fxRun") or {}
        if not bad:
            meta["fx"] = {"d": src["fx"]["d"], "c": src["fx"]["c"]}
        meta["fxRun"] = {"ok": not bad, "at": at, "okAt": last.get("okAt") if bad else at, "day": meta["fx"]["d"][-1] if meta.get("fx") else None, **({"why": bad} if bad else {})}
        meta["generated"] = src["generated"]
    ok = not failed and not miss
    days = [t[0]["d"][-1] for t in out.values()] + [px[k]["data"]["d"][-1] for k in mine if f"px/{k}" not in out]
    run = {"ok": ok, "at": at, "okAt": at if ok else before.get("okAt"), "day": max(days) if days else None, "due": due, "miss": miss,
           "n": len(out), "same": len(same), "tries": (before.get("tries") or 0) + 1 if before.get("due") == due else 1}
    if note:
        run["note"] = note[:20]
    if failed:
        run["why"] = failed
    meta["runs"] = {**(meta.get("runs") or {}), ccy: run}
    if out or same:
        meta["tradingDay"] = max([run["day"]] + [r["data"]["d"][-1] for r in px.values()])
    out["meta/app"] = (meta, meta_doc["version"])
    return out, run


def gh(*a, raw=False):
    r = subprocess.run(["gh", "api", *a], capture_output=True, timeout=90)
    if r.returncode:
        raise RuntimeError(r.stderr.decode(errors="replace").strip()[:200] or r.stdout.decode(errors="replace")[:200])
    return r.stdout if raw else json.loads(r.stdout or b"null")


def fresh(src, ccy, due):
    """이 자료로 바로 갱신할 수 있는가. 마지막 날이 맞고, 받으려던 이 시장 종목이 다 있고, 모두 확정 대기 시간 뒤에 받은 것이어야 한다"""
    want, ready = {k for k, c in asked(src).items() if c == ccy}, ready_at(ccy, dt.date.fromisoformat(due))
    for k in want:
        t = src["tickers"].get(k)
        got = when((t or {}).get("got") or src.get("generated"))
        if not t or not t["d"] or t["d"][-1] < due or got is None or got < ready:
            return False
    return bool(want) and bool(src.get("fx"))


def collect(ccy, due, path, call=gh, sleep=time.sleep, tries=2, limit=480):
    """돌고 있는 수집이 있으면 그것을 기다린다. 없을 때만 새로 돌리고, 많아야 두 번이다"""
    base, note = f"repos/{REPO}/actions/workflows/{FLOW}", []

    def take():
        data = json.loads(call(f"repos/{REPO}/contents/{SRC}?ref={BRANCH}", "-H", "Accept: application/vnd.github.raw+json", raw=True))
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        return data

    def runs():
        return call(f"{base}/runs?branch={BRANCH}&per_page=10")["workflow_runs"]

    if fresh(take(), ccy, due):
        return "이미 모아 둔 자료를 씀"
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
        if r["conclusion"] == "success" and fresh(take(), ccy, due):
            return ", ".join(note)
        note.append(f"결과 {r['conclusion']}")
        if n + 1 < tries:
            sleep(60)
    return ", ".join(note) + ". 일부 자료가 모자람"


def from_git(ccy, due, path, run=subprocess.run):
    """수집 작업을 돌릴 권한이 없을 때. 브랜치에 이미 새 자료가 올라와 있으면 그것을 쓴다"""
    if run(["git", "fetch", "-q", "--depth", "1", "origin", BRANCH], cwd=HERE, capture_output=True, timeout=90).returncode:
        return False
    r = run(["git", "show", f"FETCH_HEAD:{SRC}"], cwd=HERE, capture_output=True, timeout=30)
    if r.returncode or not fresh(json.loads(r.stdout), ccy, due):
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


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["need", "collect", "build", "verify"])
    p.add_argument("ccy", choices=[*ZONE])
    for k in ("meta", "px", "file", "out", "failed"):
        p.add_argument("--" + k)
    a = p.parse_args(argv)
    now = dt.datetime.now(dt.timezone.utc)
    due = due_day(a.ccy, now)
    if a.cmd == "collect":
        try:
            print(collect(a.ccy, due, a.file))
        except RuntimeError as e:
            if not from_git(a.ccy, due, a.file):
                print(f"수집 실패: {e}")
                return 1
            print(f"이미 모아 둔 자료를 씀. 수집 작업에는 접근하지 못함: {e}")
        return 0
    meta, px = docs(a.meta)["app"], docs(a.px)
    if a.cmd == "need":
        print(f"{'DONE' if is_done(a.ccy, meta['data'], px, due) else 'COLLECT'} {a.ccy} 확정된 마지막 거래일 {due}")
        return 0
    a.out = out_dir(a.out, a.ccy)
    if a.cmd == "build":
        src = None
        if not a.failed:
            with open(a.file, encoding="utf-8") as f:
                src = json.load(f)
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
