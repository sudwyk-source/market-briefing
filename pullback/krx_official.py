#!/usr/bin/env python3
"""한국거래소에서 사람이 내려받은 CSV 에서 거래량만 읽어 data/history/VOL20KRX.json 에 적는다. 방법과 받을 날짜는 KRX-DOWNLOAD.md 에 있다.

python pullback/krx_official.py <폴더> [--base] [--base-after | --base-after-narrow]     폴더 안의 파일 이름은 거래일이다(2026-01-14.csv 또는 20260114.csv). 내려받을 때의 이름에는 받은 날이 붙어 거래일을 알 수 없다
--base 는 2026-09-13 까지의 값이 정규장과 시간외를 넣고 대체거래소(NXT)를 뺀 것임을 화면의 안내에서 확인한 뒤에만 붙인다
--base-after 는 2026-09-14 부터의 값이 애프터마켓(16시~20시)까지 넣고 대체거래소를 뺀 것임을 확인한 뒤에만 붙인다. 두 기간은 따로 확인한다. 붙이지 않으면 기준을 모르는 값으로 남고 규칙은 그 값을 공식 값으로 쓰지 않는다
--base-after-narrow 는 2026-09-14 부터의 값이 애프터마켓을 넣지 않은 것임을 확인한 뒤에만 붙인다. 네이버와 세는 범위가 다르므로 정확도의 맞음과 틀림에 넣지 않고 따로 견준다
시장은 CSV 의 「시장구분」 칸에서 읽는다. 가격은 읽지 않는다. 이미 적힌 값과 다르면 멈춘다. 이 파일을 만든다고 규칙이나 시세가 바뀌지 않는다
"""
import csv, datetime as dt, io, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
H = os.path.join(ROOT, "data", "history")
OUT, PICKS = os.path.join(H, "VOL20KRX.json"), [os.path.join(H, n) for n in ("VOL20.json", "VOL20B.json")]
MORE, BASE, BASE2 = ["000660", "005930"], "한국거래소의 정규장과 시간외. 대체거래소 제외", "한국거래소의 정규장과 시간외와 애프터마켓. 대체거래소 제외"      # krx_rule6.js 의 BASE, BASE2 와 같은 글


def rows(raw):
    for enc in ("utf-8-sig", "cp949"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError("글자를 읽지 못함")
    for x in csv.DictReader(io.StringIO(text)):
        yield (x.get("종목코드") or "").strip().strip("'").zfill(6), x


def markets(raw, codes):
    """CSV 의 「시장구분」 → {종목: KOSPI | KOSDAQ | …}. 칸이 없으면 빈 값이고, 그러면 규칙은 공식 값으로 쓰지 않는다"""
    return {c: (x.get("시장구분") or "").strip() for c, x in rows(raw) if c in codes and (x.get("시장구분") or "").strip()}


def read(raw, codes):
    """CSV 의 내용 → {종목: 거래량}. 종목이 하나라도 없거나 거래량이 수가 아니면 ValueError"""
    out = {}
    for c, x in rows(raw):
        if c in codes:
            v = (x.get("거래량") or "").replace(",", "").strip()
            if not v.isdigit() or c in out:
                raise ValueError(f"거래량이 수가 아니거나 종목이 두 번 있음 ({c} {v!r})")
            out[c] = int(v)
    if set(out) != set(codes):
        raise ValueError(f"없는 종목이 있음 ({sorted(set(codes) - set(out))[:5]})")
    return out


def main(folder, base=False, after=False, narrow=False):
    if after and narrow:
        sys.exit("--base-after 와 --base-after-narrow 는 서로 다른 것을 확인했다는 표시라 함께 붙일 수 없음")
    codes = [p["code"] for f in PICKS if os.path.exists(f) for p in json.load(open(f, encoding="utf-8"))["pick"]] + MORE
    d = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {"src": "한국거래소 정보데이터시스템 [12001] 전종목 시세 (사람이 내려받음)", "v": {}}
    for n in sorted(os.listdir(folder)):
        m = re.fullmatch(r"(\d{4})-?(\d\d)-?(\d\d)\.csv", n)
        if not m:
            print("건너뜀", n)
            continue
        day = dt.date(*map(int, m.groups())).isoformat()
        raw = open(os.path.join(folder, n), "rb").read()
        for c, m1 in markets(raw, codes).items():
            if d.setdefault("market", {}).setdefault(c, m1) != m1:
                sys.exit(f"시장이 앞의 파일과 다름 ({c} {day} {m1}). 아무것도 적지 않음")
        for c, v in read(raw, codes).items():
            if d["v"].setdefault(c, {}).setdefault(day, v) != v:
                sys.exit(f"이미 적힌 값과 다름 ({c} {day}). 아무것도 적지 않음")
        print("읽음", day)
    if base:
        d["base"] = BASE
    if after:
        d["baseAfter"] = BASE2
    if narrow:
        d["baseAfter"] = BASE
    d["at"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main(next(a for a in sys.argv[1:] if not a.startswith("--")), "--base" in sys.argv, "--base-after" in sys.argv, "--base-after-narrow" in sys.argv)
