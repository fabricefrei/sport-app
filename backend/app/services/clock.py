"""Local time for display: "today", weekdays and clock times use the configured time zone."""
import datetime as dt
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.config import get_settings


def tz() -> dt.tzinfo:
    try:
        return ZoneInfo(get_settings().timezone)
    except ZoneInfoNotFoundError:
        return dt.UTC


def now() -> dt.datetime:
    return dt.datetime.now(tz())


def today() -> dt.date:
    return now().date()


def local(value: dt.datetime) -> dt.datetime:
    return value.astimezone(tz())


def at(day: dt.date, hour: int, minute: int = 0) -> dt.datetime:
    """A timezone-aware datetime on a local day."""
    return dt.datetime.combine(day, dt.time(hour, minute), tzinfo=tz())


def monday(day: dt.date) -> dt.date:
    return day - dt.timedelta(days=day.weekday())
