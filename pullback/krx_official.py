#!/usr/bin/env python3
"""한국거래소에서 사람이 내려받은 CSV 에서 거래량만 읽어 data/history/VOL20KRX.json 에 적는다. 방법과 받을 날짜는 VOL20-RESULT.md 에 있다.

python pullback/krx_official.py <폴더>     폴더 안의 파일 이름은 거래일이다(2026-01-14.csv 또는 20260114.csv). 내려받을 때의 이름에는 받은 날이 붙어 거래일을 알 수 없다
가격은 읽지 않는다. 이미 적힌 값과 다르면 멈춘다. 이 파일을 만든다고 규칙이나 시세가 바뀌지 않는다
"""
import csv, datetime as dt, io, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT, PICK = os.path.join(ROOT, "data", "history", "VOL20KRX.json"), os.path.join(ROOT, "data", "history", "VOL20.json")
MORE = ["000660", "005930"]


def read(raw, codes):
    """CSV 의 내용 → {종목: 거래량}. 종목이 하나라도 없거나 거래량이 수가 아니면 ValueError"""
    for enc in ("utf-8-sig", "cp949"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError("글자를 읽지 못함")
    out = {}
    for x in csv.DictReader(io.StringIO(text)):
        c = (x.get("종목코드") or "").strip().strip("'").zfill(6)
        if c in codes:
            v = (x.get("거래량") or "").replace(",", "").strip()
            if not v.isdigit() or c in out:
                raise ValueError(f"거래량이 수가 아니거나 종목이 두 번 있음 ({c} {v!r})")
            out[c] = int(v)
    if set(out) != set(codes):
        raise ValueError(f"없는 종목이 있음 ({sorted(set(codes) - set(out))[:5]})")
    return out


def main(folder):
    codes = [p["code"] for p in json.load(open(PICK, encoding="utf-8"))["pick"]] + MORE
    d = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {"src": "한국거래소 정보데이터시스템 [12001] 전종목 시세 (사람이 내려받음)", "v": {}}
    for n in sorted(os.listdir(folder)):
        m = re.fullmatch(r"(\d{4})-?(\d\d)-?(\d\d)\.csv", n)
        if not m:
            print("건너뜀", n)
            continue
        day = dt.date(*map(int, m.groups())).isoformat()
        for c, v in read(open(os.path.join(folder, n), "rb").read(), codes).items():
            if d["v"].setdefault(c, {}).setdefault(day, v) != v:
                sys.exit(f"이미 적힌 값과 다름 ({c} {day}). 아무것도 적지 않음")
        print("읽음", day)
    d["at"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main(sys.argv[1])
