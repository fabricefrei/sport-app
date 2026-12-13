"""What the coach's AI calls used and cost: the model of each call, tokens and a price estimate.

Prices are US dollars per million tokens from Anthropic's price list (checked 2026-12-13). A cache write
costs 1.25 times input, a cache read the listed rate. Self-hosted models and MCP requests cost nothing here."""
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AiCall, User
from app.services import clock, fmt

# model id prefix -> (input, output, cache read) in USD per million tokens
PRICES: dict[str, tuple[float, float, float]] = {
    "claude-fable-5-2": (8.0, 40.0, 0.20),
    "claude-opus-5-5": (4.0, 20.0, 0.20),
    "claude-sonnet-5-5": (2.0, 10.0, 0.10),
    "claude-haiku-5-5": (0.10, 0.50, 0.01),
}
CACHE_WRITE = 1.25


def price(model: str) -> tuple[float, float, float] | None:
    return next((p for prefix, p in PRICES.items() if model.startswith(prefix)), None)


def cost(call: AiCall) -> float | None:
    """US dollars, or None when the model has no known price (self-hosted, MCP, an older model)."""
    p = price(call.model or "") if call.provider == "anthropic" else None
    if p is None:
        return None
    read, write = call.cache_read_tokens or 0, call.cache_write_tokens or 0
    plain = max(0, (call.tokens_in or 0) - read - write)  # tokens_in counts all input, cached or not
    return (plain * p[0] + write * p[0] * CACHE_WRITE + read * p[2] + (call.tokens_out or 0) * p[1]) / 1_000_000


def dollars(value: float) -> str:
    return f"${value:.2f}" if value >= 0.01 or value == 0 else "<$0.01"


def kilo(n: int) -> str:
    return f"{n / 1000:.1f}k" if n >= 1000 else str(n)


def usage_view(db: Session, user: User, purposes: dict[str, str], limit: int = 12) -> dict[str, Any]:
    """This month's total and the latest calls, each with the model that really answered."""
    month_start = clock.now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    month = list(db.scalars(select(AiCall).where(AiCall.user_id == user.id, AiCall.created_at >= month_start)))
    total = sum(c for c in (cost(x) for x in month) if c)
    by_model: dict[str, int] = {}
    for x in month:
        if x.model:
            by_model[fmt.model_name(x.model)] = by_model.get(fmt.model_name(x.model), 0) + 1
    latest = db.scalars(select(AiCall).where(AiCall.user_id == user.id)
                        .order_by(AiCall.created_at.desc(), AiCall.id.desc()).limit(limit))
    today = clock.today()
    calls = []
    for x in latest:
        at = clock.local(x.created_at)
        days = (today - at.date()).days
        day = "Today" if days == 0 else "Yesterday" if days == 1 else fmt.day_month(at.date())
        c = cost(x)
        calls.append({"when": f"{day} {fmt.clock(at)}", "purpose": purposes.get(x.purpose, x.purpose),
                      "model": fmt.model_name(x.model) if x.model else "", "outcome": x.outcome,
                      "tokens": f"{kilo(x.tokens_in or 0)} in · {kilo(x.tokens_out or 0)} out",
                      "cost": dollars(c) if c is not None else ""})
    return {"month": f"{fmt.MONTHS[month_start.month - 1]} so far: {len(month)} call{'' if len(month) == 1 else 's'}, "
                     f"about {dollars(total)}",
            "models": ", ".join(f"{m} ({n})" for m, n in sorted(by_model.items(), key=lambda kv: -kv[1])),
            "calls": calls}
