"""시장 달력. 휴장일과 그날의 여는 시각 · 닫는 시각을 data/closed-days.json 한 곳에서 읽는다.

ohlcv.py(수집)와 pilot_feed.py(저장 전 확인)가 함께 쓴다. 시범판의 logic.js 도 같은 값을 담고 시험에서 맞춰 본다.
시각은 모두 그 시장의 시간대로 적혀 있고, 돌려주는 값은 시간대가 붙은 시각이라 서머타임이 저절로 반영된다.
"""
import datetime as dt, json, os
from decimal import Decimal
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
ZONE = {"USD": "America/New_York", "KRW": "Asia/Seoul"}
WARN = 60                                # 달력이 끝나기 며칠 전부터 알릴 것인가
SLACK = dt.timedelta(minutes=10)          # 정규장 마지막 가격의 기록 시각이 마감 시각보다 이만큼까지 늦을 수 있다


def calendar():
    with open(os.path.join(HERE, "data", "closed-days.json"), encoding="utf-8") as f:
        return json.load(f)


def is_open(ccy, day, cal=None):
    cal, d = cal or calendar(), day.isoformat()
    if not cal["from"] <= d <= cal["to"]:
        raise SystemExit(f"휴장일 달력은 {cal['from']}부터 {cal['to']}까지만 있습니다. data/closed-days.json 을 늘려야 합니다")
    return day.weekday() < 5 and d not in cal[ccy]


def hours(ccy, day, cal=None):
    """그날 정규장이 (여는 시각, 닫는 시각). 휴장일이거나 달력에 없는 날이면 None"""
    cal, d = cal or calendar(), day.isoformat()
    if not cal["from"] <= d <= cal["to"] or not is_open(ccy, day, cal):
        return None
    return tuple(dt.datetime.combine(day, dt.time.fromisoformat(t), ZoneInfo(ZONE[ccy])) for t in cal["hours"][ccy].get(d) or cal["usual"][ccy])


def ready_at(ccy, day, cal=None):
    """그날 종가를 확정으로 볼 수 있는 시각(UTC). 마감 시각에 대기 시간을 더한다"""
    cal = cal or calendar()
    return hours(ccy, day, cal)[1].astimezone(dt.timezone.utc) + dt.timedelta(minutes=cal["wait"][ccy])


def due_day(ccy, now, cal=None):
    """지금 들어와 있어야 할 마지막 거래일"""
    cal, day = cal or calendar(), now.astimezone(ZoneInfo(ZONE[ccy])).date()
    while not is_open(ccy, day, cal) or ready_at(ccy, day, cal) > now:
        day -= dt.timedelta(days=1)
    return day.isoformat()


def at_close(ccy, day, at, cal=None):
    """at 에 기록된 가격이 그날의 마감 가격인가. True 맞음 / False 마감 전이거나 한참 뒤 / None 마감 시각이나 기록 시각을 모름"""
    h = hours(ccy, day, cal)
    return None if h is None or at is None else h[1] <= at <= h[1] + SLACK


def expiring(now, cal=None):
    """달력이 끝나기 60일 전부터 {끝나는 날, 남은 날수}. 아직 멀었으면 None"""
    cal = cal or calendar()
    left = (dt.date.fromisoformat(cal["to"]) - now.astimezone(dt.timezone.utc).date()).days
    return {"to": cal["to"], "left": left} if left <= WARN else None


def within(x, low, high):
    """가격 x 가 저가와 고가 사이인가. 저장하는 자릿수(1 이상은 소수 둘째, 1 미만은 넷째 자리)로 맞춘 뒤 마지막 자리 하나까지만 봐준다.
    가격에 비례해 봐주면 비싼 종목에서 몇 원, 몇 달러의 오류를 놓친다. 원화 가격은 정수라 1원만 벗어나도 걸린다"""
    if not all(isinstance(p, (int, float)) and not isinstance(p, bool) and 0 < p < float("inf") for p in (x, low, high)):
        return False                # 0, 음수, 빈 값, 숫자가 아닌 값(NaN), 무한대는 가격이 아니다
    n = lambda p: Decimal(str(round(float(p), 2 if abs(p) >= 1 else 4)))
    one = lambda p: Decimal(".01" if abs(p) >= 1 else ".0001")
    return n(low) - one(low) <= n(x) <= n(high) + one(high)
