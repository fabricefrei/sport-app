"""Display strings built from stored values ("Yesterday", "8.9 km", "7 – 13 Dec")."""
import datetime as dt

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
WEEKDAYS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def wd(d: dt.date) -> str:
    return WEEKDAYS[d.weekday()]


def wd_long(d: dt.date) -> str:
    return WEEKDAYS_LONG[d.weekday()]


def day_month(d: dt.date) -> str:
    """12 Dec"""
    return f"{d.day} {MONTHS[d.month - 1]}"


def long_date(d: dt.date) -> str:
    """Saturday 12 Dec"""
    return f"{wd_long(d)} {day_month(d)}"


def week_range(start: dt.date) -> str:
    """7 – 13 Dec, or 30 Nov – 6 Dec across a month change."""
    end = start + dt.timedelta(days=6)
    if start.month == end.month:
        return f"{start.day} – {day_month(end)}"
    return f"{day_month(start)} – {day_month(end)}"


def clock(value: dt.datetime) -> str:
    return f"{value:%H:%M}"


def duration(seconds: int) -> str:
    """47:12 under an hour, 1:05 (h:mm) from an hour."""
    if seconds >= 3600:
        return f"{seconds // 3600}:{seconds % 3600 // 60:02d}"
    return f"{seconds // 60}:{seconds % 60:02d}"


def hours_minutes(minutes: int) -> str:
    h, m = divmod(minutes, 60)
    return " ".join([*([f"{h} h"] if h else []), *([f"{m} min"] if m or not h else [])])


def tonnes(kg: float) -> str:
    return f"{kg / 1000:.1f} t"


def number(value: float) -> str:
    """82.5 -> '82.5', 99.0 -> '99'."""
    return f"{value:g}"


def signed(value: float) -> str:
    return f"{value:+g}"


def size(n_bytes: int) -> str:
    return f"{n_bytes / 1000:.1f} kB" if n_bytes >= 1000 else f"{n_bytes} B"


def model_name(model: str) -> str:
    """claude-opus-5-5 -> Claude Opus 5.5; anything else is shown as stored."""
    parts = model.split("-")
    if parts[0] != "claude":
        return model
    words = [p.capitalize() for p in parts if not p.isdigit()]
    digits = [p for p in parts if p.isdigit()]
    return " ".join(words) + (" " + ".".join(digits) if digits else "")


def sentence_case(text: str) -> str:
    return text[:1].upper() + text[1:]
