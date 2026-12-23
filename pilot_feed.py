#!/usr/bin/env python3
"""모아 둔 일봉을 화면의 저장소로 옮길 파일로 만든다. 시장 하나(USD 또는 KRW)씩 다룬다.

  python3 pilot_feed.py need    KRW --meta M --px P             갱신할 것이 있는지 본다. DONE 이면 아무것도 하지 않는다
  python3 pilot_feed.py collect KRW --file F                    작업 브랜치의 수집 작업을 돌리고 결과를 F 에 받는다. 이미 새 자료가 있으면 돌리지 않는다
  python3 pilot_feed.py build   KRW --meta M --px P --file F --out D    확인을 통과한 종목만 D 에 쓰고 저장할 목록을 보인다
  python3 pilot_feed.py build   KRW --meta M --px P --failed "이유" --out D   실패했다는 표시만 만든다. 시세는 그대로 둔다
  python3 pilot_feed.py verify  KRW --meta M --px P --out D     저장된 값이 만든 파일과 같은지 본다

M 과 P 는 저장소에서 받은 파일이다. 한 줄에 {id, data, version} 하나씩 들어 있다.
확정 종가만 다룬다. 마감 뒤 일정 시간이 지나지 않은 날의 봉이 들어 있으면 그 종목은 받지 않는다.
"""
import argparse, datetime as dt, json, os, subprocess, sys, time
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
REPO, BRANCH, FLOW, SRC = "sudwyk-source/market-briefing", "claude/loving-dirac-12yi6y", "ohlcv-collect.yml", "data/ohlcv-pilot.json"
# 시간대, 정규장 마감(시, 분), 마감 뒤 종가가 확정됐다고 볼 때까지의 분. 한국 시간으로 국내 16:30, 미국 07:30(서머타임 06:30)
MARKET = {"USD": ("America/New_York", 16, 0, 90), "KRW": ("Asia/Seoul", 15, 30, 60)}
KEYS = "dohlcv"


def calendar():
    with open(os.path.join(HERE, "data", "closed-days.json"), encoding="utf-8") as f:
        return json.load(f)


def is_open(ccy, day, cal):
    if day.isoformat() > cal["to"]:
        raise SystemExit(f"휴장일 달력이 {cal['to']}까지만 있습니다. data/closed-days.json 을 늘려야 합니다")
    return day.weekday() < 5 and day.isoformat() not in cal[ccy]


def ready_at(ccy, day):
    """그날 종가를 확정으로 볼 수 있는 시각. 서머타임은 시간대 자료가 알아서 반영한다"""
    tz, h, m, wait = MARKET[ccy]
    return dt.datetime.combine(day, dt.time(h, m), ZoneInfo(tz)).astimezone(dt.timezone.utc) + dt.timedelta(minutes=wait)


def due_day(ccy, now, cal=None):
    """지금 들어와 있어야 할 마지막 거래일"""
    cal, day = cal or calendar(), now.astimezone(ZoneInfo(MARKET[ccy][0])).date()
    while not is_open(ccy, day, cal) or ready_at(ccy, day) > now:
        day -= dt.timedelta(days=1)
    return day.isoformat()


def docs(path):
    with open(path, encoding="utf-8") as f:
        rows = [json.loads(x) for x in f if x.lstrip().startswith("{")]
    return {r["id"]: r for r in rows if "id" in r and "data" in r}


def num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and 0 < x < float("inf")


def why_not(new, old, due):
    """새 일봉을 받을 수 없는 이유. 문제가 없으면 None"""
    if any(not isinstance(new.get(k), list) or len(new[k]) != len(new["d"]) for k in KEYS):
        return "칸의 길이가 다름"
    d, c = new["d"], new["c"]
    if len(d) < 10 or any(b <= a for a, b in zip(d, d[1:])):
        return "날짜 순서가 이상함"
    if d[-1] > due:
        return f"확정되지 않은 {d[-1]} 종가가 들어 있음"
    if d[-1] < due:
        return f"{due} 종가가 없음"
    if not all(num(x) for k in "hlc" for x in new[k]) or not all(x is None or num(x) for x in new["o"]):
        return "가격이 비었거나 0"
    if any(not lo * .995 <= x <= hi * 1.005 for hi, lo, x in zip(new["h"], new["l"], c)):
        return "종가가 고가와 저가를 벗어남"
    if old:
        was, now = dict(zip(old["d"], old["c"])), dict(zip(d, c))
        gone = [x for x in was if x >= d[0] and x not in now]
        if gone:
            return f"있던 날이 빠짐 ({gone[-1]})"
        both = [x for x in was if x in now]
        if len(both) < min(len(was), len(now)) * .8:
            return "전에 받은 자료와 이어지지 않음"
        r = sorted(now[x] / was[x] for x in both)
        mid = r[len(r) // 2]                         # 액면분할이면 모든 날이 같은 비율로 바뀐다
        if sum(abs(x / mid - 1) > .01 for x in r) > 2:
            return "지난 종가가 전에 받은 값과 다름"
    return None


def fx_ok(new, old):
    if not new or len(new.get("d", [])) != len(new.get("c", [])) or len(new["d"]) < 100 or not all(num(x) for x in new["c"]):
        return False
    return not old or new["d"][-1] >= old["d"][-1]


def is_done(ccy, meta, px, due):
    mine, run = [r["data"] for r in px.values() if r["data"].get("ccy") == ccy], (meta.get("runs") or {}).get(ccy) or {}
    return bool(mine) and all(t["d"][-1] >= due for t in mine) and run.get("ok") is True and run.get("day") == due


def build(ccy, meta_doc, px, src, due, now, failed=None):
    """돌려주는 값: 저장할 것 {경로: (내용, 지금 판 번호)}, 결과 요약"""
    meta, at = dict(meta_doc["data"]), now.isoformat(timespec="seconds")
    before = (meta.get("runs") or {}).get(ccy) or {}
    mine = {k for k, r in px.items() if r["data"].get("ccy") == ccy}
    out, miss = {}, {}
    if not failed:
        got = {k: t for k, t in src["tickers"].items() if t.get("ccy") == ccy}
        for k in sorted(mine | set(got)):
            old = px[k]["data"] if k in px else None
            bad = "수집 실패" if k not in got else why_not(got[k], old, due)
            if bad:
                miss[k] = bad
            else:
                new = {x: got[k][x] for x in got[k] if x != "live"}
                if new.get("div") is None and old and old.get("div") is not None:
                    new["div"] = old["div"]           # 배당을 주지 않는 출처로 받은 날에는 전에 받은 배당을 남긴다
                out[f"px/{k}"] = (new, px[k]["version"] if k in px else None)
        order = [*src["tickers"]]
        meta["order"] = order + [k for k in meta.get("order", []) if k not in order]
        if fx_ok(src.get("fx"), meta.get("fx")):
            meta["fx"] = src["fx"]
        else:
            miss["원/달러"] = "환율을 받지 못함"
        if not out:
            failed = "새 종가를 받지 못했습니다. 임시 휴장일이면 정상입니다" if all(v == f"{due} 종가가 없음" for k, v in miss.items() if k != "원/달러") else "받은 자료가 확인을 통과하지 못했습니다"
    ok = not failed and not miss
    days = [t[0]["d"][-1] for t in out.values()] + [px[k]["data"]["d"][-1] for k in mine if f"px/{k}" not in out]
    run = {"ok": ok, "at": at, "okAt": at if ok else before.get("okAt"), "day": max(days) if days else None, "due": due, "miss": miss}
    if failed:
        run["why"] = failed
    meta["runs"] = {**(meta.get("runs") or {}), ccy: run}
    if out:
        meta["generated"] = src["generated"]
        meta["tradingDay"] = max([run["day"]] + [r["data"]["d"][-1] for r in px.values()])
    out["meta/app"] = (meta, meta_doc["version"])
    return out, run


def gh(*a, raw=False):
    r = subprocess.run(["gh", "api", *a], capture_output=True, timeout=90)
    if r.returncode:
        raise RuntimeError(r.stderr.decode(errors="replace").strip()[:200] or r.stdout.decode(errors="replace")[:200])
    return r.stdout if raw else json.loads(r.stdout or b"null")


def fresh(src, ccy, due):
    mine = [t for t in src["tickers"].values() if t.get("ccy") == ccy]
    return bool(mine) and not src.get("failed") and bool(src.get("fx")) and all(t["d"][-1] >= due for t in mine)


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


def out_dir(path, ccy):
    """화면 저장 도구는 저장소 폴더 안의 파일만 받는다. 밖을 가리키면 git 에서 제외된 폴더로 바꾼다"""
    full = os.path.abspath(path)
    return full if full.startswith(HERE + os.sep) else os.path.join(HERE, "pullback", "private", "feed", "out-" + ccy)


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["need", "collect", "build", "verify"])
    p.add_argument("ccy", choices=[*MARKET])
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
    print("저장 확인: " + (f"다름 {bad}" if bad else f"{len(files)}개 모두 같음"))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
