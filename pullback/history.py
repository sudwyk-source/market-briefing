#!/usr/bin/env python3
"""검증용 장기 일봉과 원/달러 환율을 data/history/ 에 종목별 파일로 저장한다.

data/ohlcv.json 은 다른 도구가 읽으므로 건드리지 않는다.

가격 기준
- o, h, l, c : 액면분할만 반영한 가격. 실제 체결 계산에 쓴다.
- a          : 분할과 배당을 모두 반영한 종가(야후 adjclose). 배당 포함 수익 계산에 쓴다.
- div, split : 날짜별 배당금과 분할 비율.
  배당 지급일은 야후가 주지 않는다. 나스닥 배당 자료는 수집 서버의 접속을 막아 쓰지 못했다.
  구한 지급일은 PAYDATES.json 의 pay {종목: {배당락일: 지급일}} 에, 출처는 src {종목: 글} 에 적는다.
  이 파일은 손으로 채우고 여기서는 쓰지 않으므로 다시 수집해도 지워지지 않는다.
- 상장폐지 · 현금 합병은 ENDS.json 의 end {종목: {d: 확정일, px: 1주당 받은 금액}} 와 src 에 같은 방식으로 적는다.
  종목 파일에 적으면 다시 수집할 때 지워진다.
- USDKRW.bars : 야후 봉을 날짜만 바꿔 그대로 둔 원본. 계산은 이것을 account.js 의 fxDaily 로 옮겨 쓴다.
두 기준을 섞지 않도록, 야후에서 못 받은 종목은 다른 출처로 채우지 않고
실패로 남긴다. 이전에 받은 파일이 있으면 그대로 두고 목록에도 stale 로 남긴다.
상장폐지된 종목은 더 받을 수 없게 되는데, 그때 목록에서 빠지면 살아남은 종목만으로 검증하게 되기 때문이다.

START 를 2015년으로 둔 것은 2016년 첫날부터 200일선을 쓰기 위해서다.
"""
import csv, datetime as dt, io, json, os, statistics, sys, time, zipfile
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from ohlcv import WATCH, drop_partial, get  # noqa: E402

START = "2015-01-01"
OUT = os.path.join(ROOT, "data", "history")
EXTRA = [("QQQ", "QQQ", "QQQ", "USD", "지수")]      # 공통 검증 조건의 시장 지수
# 스팩과 합병해 상장한 종목. 이 날짜 전의 가격은 합병 전 스팩의 것이라 검증에 쓰면 안 된다.
SINCE = {"OKLO": "2024-05-10", "RKLB": "2021-08-25", "ASTS": "2021-04-07"}
JUMP = 0.40        # 하루 변동이 이보다 크면 확인 대상으로 적는다
FX_GAP = 0.02      # 두 환율 출처가 이보다 벌어지면 확인 대상으로 적는다


def sig(x):
    """유효숫자 7자리. 분할 반영으로 1달러 근처까지 내려간 옛 가격도 뭉개지지 않는다."""
    return float(f"{float(x):.7g}")


def yahoo(sym, tries=3, query=None):
    p1 = int(dt.datetime.fromisoformat(START).replace(tzinfo=dt.timezone.utc).timestamp())
    p2 = int(time.time()) + 86400
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?"
           + (query or f"period1={p1}&period2={p2}&interval=1d&events=div%2Csplit"))
    for n in range(tries):
        try:
            r = get(url)
            if r.status_code != 200:
                raise RuntimeError(f"HTTP {r.status_code}")
            return r.json()["chart"]["result"][0]
        except Exception:
            if n == tries - 1:
                raise
            time.sleep(3 * (n + 1))


def parse(res):
    """야후 응답 → (행 목록, 배당, 분할, 버린 빈 봉 날짜). 날짜는 거래소 현지 기준."""
    meta = res["meta"]
    if meta.get("dataGranularity") != "1d":
        raise RuntimeError(f"일봉이 아님: {meta.get('dataGranularity')}")
    tz = ZoneInfo(meta["exchangeTimezoneName"])
    day = lambda t: dt.datetime.fromtimestamp(int(t), tz).strftime("%Y-%m-%d")
    q = res["indicators"]["quote"][0]
    adj = (res["indicators"].get("adjclose") or [{}])[0].get("adjclose") or q["close"]
    rows, empty = {}, []
    for i, t in enumerate(res["timestamp"]):
        v = [q[k][i] for k in ("open", "high", "low", "close")] + [adj[i]]
        if any(x is None or x <= 0 for x in v):
            empty.append(day(t))
            continue
        # 같은 날짜가 두 번 오면(마지막 봉에서 생긴다) 뒤의 것을 쓴다
        rows[day(t)] = (day(t), *map(sig, v), int(q["volume"][i] or 0))
    ev = res.get("events") or {}
    div = {day(e["date"]): sig(e["amount"]) for e in (ev.get("dividends") or {}).values()}
    spl = {day(e["date"]): sig(e["numerator"] / e["denominator"])
           for e in (ev.get("splits") or {}).values()}
    return ([rows[d] for d in sorted(rows)], dict(sorted(div.items())),
            dict(sorted(spl.items())), sorted(set(empty) - set(rows)))


def check(rows):
    """눈으로 확인할 날짜를 찾는다. 값은 고치지 않는다."""
    bad, jump = [], []
    for i, (d, o, h, l, c, _a, _v) in enumerate(rows):
        if h < max(o, c) * 0.9999 or l > min(o, c) * 1.0001:
            bad.append(d)
        if i and abs(c / rows[i - 1][4] - 1) > JUMP:
            jump.append([d, round((c / rows[i - 1][4] - 1) * 100, 1)])
    return bad, jump


def thin(rows):
    """거래량이 0인 날(야후가 앞 종가로 채운 봉, 거래정지)과 앞 20일 중앙값의 5%도 안 되는 날.
    0인 날에는 체결됐다고 보면 안 된다."""
    zero = [r[0] for r in rows if r[6] == 0]
    low = [rows[i][0] for i in range(20, len(rows))
           if 0 < rows[i][6] < 0.05 * statistics.median(r[6] for r in rows[i - 20:i])]
    return zero, low


def write(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, path)


def ecb():
    """유럽중앙은행 고시환율로 계산한 원/달러. 야후 환율을 대조하는 데만 쓴다."""
    r = get("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip")
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    z = zipfile.ZipFile(io.BytesIO(r.content))
    out = {}
    for row in csv.DictReader(io.StringIO(z.read(z.namelist()[0]).decode("utf-8"))):
        try:
            if row["Date"] >= START:
                out[row["Date"]] = float(row["KRW"]) / float(row["USD"])
        except ValueError:
            continue
    return out


def prev_weekday(d):
    x = dt.date.fromisoformat(d)
    return (x - dt.timedelta(3 if x.weekday() == 0 else 1)).isoformat()


def unlag(d, c):
    """야후 환율 일봉의 종가는 봉이 끝날 때가 아니라 시작할 때(런던 0시 무렵)의 값이다.
    그래서 봉 날짜의 바로 앞 평일이 끝날 때의 값으로 옮긴다. 근거는 fx_check.py 가 보여준다.
    봉이 빠진 날의 앞 평일은 비워 둔다. 다음에 있는 봉으로 채우면 하루 이상 뒤의 값을 미리 쓰게 된다.
    옮긴 값은 미국장이 끝난 뒤 확정되므로, 그날 시가 체결에는 전날 값을 써야 한다(account.js 의 fxDaily 와 같은 규칙)."""
    keep = [(prev_weekday(x), v) for x, v in zip(d, c) if dt.date.fromisoformat(x).weekday() < 5]
    return [x for x, _ in keep], [v for _, v in keep]


def raw_bars(res):
    """야후 응답의 봉을 고치지 않고 그대로. t 는 봉이 시작한 시각(UTC 초)이다."""
    q = res["indicators"]["quote"][0]
    keep = [i for i, c in enumerate(q["close"]) if c is not None]
    return {"t": [res["timestamp"][i] for i in keep],
            **{k[0]: [None if q[k][i] is None else sig(q[k][i]) for i in keep]
               for k in ("open", "high", "low", "close")}}


def fx_evidence(res):
    """환율 봉의 값이 몇 시의 값인지 확인하는 자료. fx_check.py 가 읽는다.
    ecb 는 매일 13:15 UTC(여름 12:15)의 값, hourly 는 야후 시간봉(최근 2년만 준다)이다."""
    out = {"meta": {k: res["meta"].get(k) for k in
                    ("symbol", "exchangeName", "exchangeTimezoneName", "gmtoffset", "dataGranularity")},
           "daily": raw_bars(res), "errors": {}}
    try:
        f = ecb()
        out["ecb"] = {"d": sorted(f), "c": [sig(f[d]) for d in sorted(f)]}
    except Exception as e:
        out["errors"]["ecb"] = f"{type(e).__name__} {str(e)[:120]}"
    try:
        h = raw_bars(yahoo("KRW=X", query="range=730d&interval=1h"))
        out["hourly"] = {"t": h["t"], "c": h["c"]}
    except Exception as e:
        out["errors"]["hourly"] = f"{type(e).__name__} {str(e)[:120]}"
    return out


def gap_by_year(series, ref):
    """연도별 평균 차이(%). series 는 {날짜: 값}."""
    y = {}
    for d, c in series.items():
        if d in ref:
            y.setdefault(d[:4], []).append(abs(c / ref[d] - 1) * 100)
    return {k: round(sum(v) / len(v), 3) for k, v in y.items()}


def previous():
    """지난번 수집의 종목 목록. 없거나 깨졌으면 빈 목록."""
    try:
        with open(os.path.join(OUT, "index.json"), encoding="utf-8") as f:
            return json.load(f).get("tickers") or {}
    except (OSError, ValueError):
        return {}


def main():
    os.makedirs(OUT, exist_ok=True)
    before = previous()
    now = dt.datetime.now(dt.timezone.utc)
    index = {"generated": now.isoformat(timespec="seconds"), "start": START,
             "tickers": {}, "fx": None, "failed": {}}
    dates = {}
    for sym, doc, name, ccy, sector in WATCH + EXTRA:
        try:
            rows, div, spl, empty = parse(yahoo(sym))
            rows = drop_partial(rows, ccy)
            if len(rows) < 15:
                raise RuntimeError(f"일봉 {len(rows)}개뿐")
            bad, jump = check(rows)
            zero, low = thin(rows)
            cols = list(zip(*rows))
            write(os.path.join(OUT, f"{doc}.json"),
                  {"id": doc, "sym": sym, "name": name, "ccy": ccy, "sector": sector,
                   "src": "yahoo", "since": SINCE.get(doc, rows[0][0]),
                   **{k: list(cols[i]) for i, k in enumerate("dohlcav")},
                   "div": div, "split": spl})
            dates[doc] = (ccy, set(cols[0]), cols[0][0], cols[0][-1])
            index["tickers"][doc] = {
                "sym": sym, "name": name, "ccy": ccy, "sector": sector,
                "since": SINCE.get(doc, cols[0][0]),
                "from": cols[0][0], "to": cols[0][-1], "n": len(rows),
                "div": len(div), "split": spl, "empty": empty, "badRange": bad, "jump": jump,
                "zeroVol": zero, "lowVol": low}
            print(f"ok   {doc:8s}{len(rows):5d}  {cols[0][0]} ~ {cols[0][-1]}")
        except Exception as e:
            index["failed"][doc] = f"{type(e).__name__} {str(e)[:120]}"
            if doc in before and os.path.exists(os.path.join(OUT, f"{doc}.json")):
                index["tickers"][doc] = {**before[doc], "stale": True}
            print(f"FAIL {doc:8s} {index['failed'][doc]}", file=sys.stderr)
        time.sleep(0.4)

    # 같은 통화의 기준 종목이 거래한 날인데 봉이 없는 날짜
    for doc, (ccy, ds, first, last) in dates.items():
        ref = dates.get("005930" if ccy == "KRW" else "SPY")
        if ref:
            index["tickers"][doc]["missing"] = sorted(
                d for d in ref[1] - ds if first <= d <= last)

    try:
        res = yahoo("KRW=X")
        write(os.path.join(OUT, "FXCHECK.json"), fx_evidence(res))
        rows, _, _, empty = parse(res)
        today = now.astimezone(ZoneInfo("Europe/London")).strftime("%Y-%m-%d")
        rows = [r for r in rows if r[0] < today]            # 진행 중인 날은 버린다
        raw = {r[0]: r[4] for r in rows}
        fd, fc = unlag(list(raw), list(raw.values()))
        fx = {"d": fd, "c": fc}
        write(os.path.join(OUT, "USDKRW.json"),
              {"id": "USDKRW", "sym": "KRW=X", "src": "yahoo", **fx,
               "bars": {"d": list(raw), "c": list(raw.values())}})
        index["fx"] = {"from": fx["d"][0], "to": fx["d"][-1], "n": len(fd),
                       "empty": empty}
        print(f"ok   USDKRW  {len(fd):5d}  {fx['d'][0]} ~ {fx['d'][-1]}")
        try:
            f = ecb()
            both = [(d, c, f[d]) for d, c in zip(fx["d"], fx["c"]) if d in f]
            index["fx"]["ecb"] = {
                "n": len(both),
                "avgGapPct": round(sum(abs(c / g - 1) for _, c, g in both) / len(both) * 100, 3),
                "byYear": {"before": gap_by_year(raw, f),
                           "after": gap_by_year(dict(zip(fd, fc)), f)},
                "wide": [[d, c, round(g, 2)] for d, c, g in both if abs(c / g - 1) > FX_GAP]}
        except Exception as e:
            index["fx"]["ecb"] = f"대조 실패: {type(e).__name__} {str(e)[:120]}"
    except Exception as e:
        index["failed"]["USDKRW"] = f"{type(e).__name__} {str(e)[:120]}"
        print(f"FAIL USDKRW {index['failed']['USDKRW']}", file=sys.stderr)

    index["done"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")      # 다 받은 때. generated 는 받기 시작한 때다
    write(os.path.join(OUT, "index.json"), index)
    print(f"\n{len(index['tickers'])}종목, 실패 {list(index['failed'])}")
    return 1 if index["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
