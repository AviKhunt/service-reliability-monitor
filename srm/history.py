"""What the dashboard asks about the past, and the in-memory answer.

Three sources answer the same two questions, now() and past():

    MemoryHistory      this file        one process on its own, for local use
    PrometheusHistory  prometheus.py    Kubernetes and Docker Compose
    SnapshotHistory    snapshot.py      the public website
"""

from __future__ import annotations

import time
from collections import defaultdict, deque
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Protocol

from srm.check import Sample
from srm.slo import Outage, outages


class HistoryUnavailable(Exception):
    """The place the history lives in did not answer."""


@dataclass(frozen=True, slots=True)
class Window:
    """A stretch of time, cut into equal bars for the dashboard."""

    name: str
    seconds: int
    step: int

    def bar_starts(self, now: float) -> list[int]:
        """Start time of each bar, oldest first; the last bar contains now.

        Bars sit on fixed clock boundaries, so a refresh does not shift checks between them.
        """
        end = (int(now) // self.step + 1) * self.step
        return list(range(end - self.seconds, end, self.step))


HOUR, DAY = 3600, 86400
WINDOWS = {
    window.name: window
    for window in (
        Window("1h", HOUR, 60),
        Window("24h", DAY, HOUR // 2),
        Window("7d", 7 * DAY, 3 * HOUR),
        Window("30d", 30 * DAY, 12 * HOUR),
    )
}


@dataclass(frozen=True, slots=True)
class Now:
    up_share: float  # share of the voters (replicas or attempts) that saw the target up
    latency_ms: float | None
    checked_at: float


@dataclass(frozen=True, slots=True)
class Bar:
    start: int
    checks: float = 0
    failures: float = 0
    median_ms: float | None = None


@dataclass(frozen=True, slots=True)
class Past:
    bars: list[Bar]
    median_ms: float | None
    p95_ms: float | None
    outages: list[Outage]


class History(Protocol):
    """Both answers are keyed by target name. A target without data is left out."""

    windows: tuple[str, ...]  # the windows this source has enough detail for

    async def now(self) -> dict[str, Now]: ...

    async def past(self, window: Window) -> dict[str, Past]: ...


def percentile(values: Sequence[float], share: float) -> float | None:
    """Percentile with linear interpolation. None for no values."""
    if not values:
        return None
    ordered = sorted(values)
    position = (len(ordered) - 1) * share
    below = int(position)
    above = min(below + 1, len(ordered) - 1)
    return ordered[below] + (ordered[above] - ordered[below]) * (position - below)


def summarize(samples: Iterable[Sample], window: Window, now: float) -> Past:
    """Sum up one target's samples, oldest first, over a window."""
    starts = window.bar_starts(now)
    recent = [sample for sample in samples if sample.at >= starts[0]]
    by_bar: defaultdict[int, list[Sample]] = defaultdict(list)
    for sample in recent:
        by_bar[int(sample.at) // window.step * window.step].append(sample)

    def latencies(group: Iterable[Sample]) -> list[float]:
        return [sample.latency_ms for sample in group if sample.latency_ms is not None]

    return Past(
        bars=[
            Bar(
                start=start,
                checks=len(by_bar[start]),
                failures=sum(not sample.ok for sample in by_bar[start]),
                median_ms=percentile(latencies(by_bar[start]), 0.5),
            )
            for start in starts
        ],
        median_ms=percentile(latencies(recent), 0.5),
        p95_ms=percentile(latencies(recent), 0.95),
        outages=outages((sample.at, sample.ok) for sample in recent),
    )


class MemoryHistory:
    """Keeps the last day of checks in this process. Gone after a restart."""

    windows = ("1h", "24h")

    def __init__(self) -> None:
        self._samples: defaultdict[str, deque[Sample]] = defaultdict(deque)

    def add(self, sample: Sample) -> None:
        kept = self._samples[sample.target]
        kept.append(sample)
        while kept[0].at < sample.at - DAY:
            kept.popleft()

    async def now(self) -> dict[str, Now]:
        return {
            name: Now(float(kept[-1].ok), kept[-1].latency_ms, kept[-1].at)
            for name, kept in self._samples.items()
        }

    async def past(self, window: Window) -> dict[str, Past]:
        now = time.time()
        return {name: summarize(kept, window, now) for name, kept in self._samples.items()}
