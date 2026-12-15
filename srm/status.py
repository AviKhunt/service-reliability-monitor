"""Puts targets, current state and history together into what the dashboard shows."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Sequence
from typing import Literal

from pydantic import BaseModel

from srm.config import Target
from srm.history import Bar, History, HistoryUnavailable, Now, Past, Window
from srm.slo import Outage, availability, budget_left

State = Literal["up", "slow", "down", "unknown"]


class TargetStatus(BaseModel):
    name: str
    label: str
    url: str
    state: State
    latency_ms: float | None
    checked_at: float | None
    slow_ms: float
    slo_percent: float
    availability: float | None
    budget_left: float | None
    median_ms: float | None
    p95_ms: float | None
    bars: list[Bar]
    outages: list[Outage]


class Status(BaseModel):
    generated_at: float
    served_by: str
    window: str
    windows: list[str]
    step_seconds: int
    history_available: bool
    targets: list[TargetStatus]


def state_of(now: Now | None, slow_ms: float) -> State:
    if now is None:
        return "unknown"
    if now.up_share < 0.5:  # down only when most of the voters say so
        return "down"
    if now.latency_ms is not None and now.latency_ms > slow_ms:
        return "slow"
    return "up"


async def build_status(
    targets: Sequence[Target], history: History, window: Window, served_by: str
) -> Status:
    """Raises HistoryUnavailable only when even the current state is unknown."""
    now, past = await asyncio.gather(history.now(), history.past(window), return_exceptions=True)
    if isinstance(now, BaseException):
        raise now
    if isinstance(past, BaseException) and not isinstance(past, HistoryUnavailable):
        raise past
    history_available = not isinstance(past, BaseException)

    def describe(target: Target) -> TargetStatus:
        current = now.get(target.name)
        before = past.get(target.name) if history_available else None
        before = before or Past(bars=[], median_ms=None, p95_ms=None, outages=[])
        share = availability(
            checks=sum(bar.checks for bar in before.bars),
            failures=sum(bar.failures for bar in before.bars),
        )
        return TargetStatus(
            name=target.name,
            label=target.label,
            url=str(target.url),
            state=state_of(current, target.slow_ms),
            latency_ms=current and current.latency_ms,
            checked_at=current and current.checked_at,
            slow_ms=target.slow_ms,
            slo_percent=target.slo_percent,
            availability=share,
            budget_left=None if share is None else budget_left(share, target.slo_percent),
            median_ms=before.median_ms,
            p95_ms=before.p95_ms,
            bars=before.bars,
            outages=before.outages,
        )

    return Status(
        generated_at=time.time(),
        served_by=served_by,
        window=window.name,
        windows=list(history.windows),
        step_seconds=window.step,
        history_available=history_available,
        targets=[describe(target) for target in targets],
    )
