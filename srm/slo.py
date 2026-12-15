"""Availability, error budget and outages. Plain math, no I/O."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

# Same as "for: 30s" of the TargetDown alert. Shorter dips still show in the charts.
MIN_OUTAGE_SECONDS = 30


@dataclass(frozen=True, slots=True)
class Outage:
    start: float
    end: float | None  # None while the service is still down


def availability(checks: float, failures: float) -> float | None:
    """Share of checks that passed, from 0 to 1. None when nothing was checked."""
    return (checks - failures) / checks if checks > 0 else None


def budget_left(available: float, slo_percent: float) -> float:
    """Share of the error budget that is still unspent.

    A 99.5% goal allows 0.5% of checks to fail. 1 means none of that is used, 0 means
    all of it is, and a negative number means the goal is missed.
    """
    allowed = 1 - slo_percent / 100
    return 1 - (1 - available) / allowed


def outages(points: Iterable[tuple[float, bool]]) -> list[Outage]:
    """Turn (time, was it up) points, oldest first, into outages.

    An outage lasts until a check passes again. A stretch without any checks does not
    end one, because nothing showed that the service had recovered. Dips that end within
    30 seconds are left out.
    """
    found: list[Outage] = []
    down_since: float | None = None
    for at, up in points:
        if not up and down_since is None:
            down_since = at
        elif up and down_since is not None:
            if at - down_since >= MIN_OUTAGE_SECONDS:
                found.append(Outage(down_since, at))
            down_since = None
    if down_since is not None:
        found.append(Outage(down_since, None))
    return found
