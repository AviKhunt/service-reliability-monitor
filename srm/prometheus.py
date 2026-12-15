"""History for Kubernetes and Docker Compose: Prometheus has it, for all replicas at once."""

from __future__ import annotations

import asyncio
import math
import time

import httpx

from srm.history import Bar, HistoryUnavailable, Now, Past, Window
from srm.slo import outages

# Finest spacing used to find when an outage began and ended. Prometheus refuses more than
# 11,000 points per series; 2,000 keeps long windows fast.
MAX_POINTS = 2000
MIN_SPACING_SECONDS = 15

# The share of failed checks is decided by a vote of the replicas, in alerts.yml. It is recorded
# every 5 seconds and each value covers the minute before it.
FAILED_SHARE = "target:srm_error_ratio:1m"
RECORDED_EVERY = 5
COVERS = 60

type Series = dict[str, list[tuple[float, float]]]  # target name -> (time, value) points


class PrometheusHistory:
    windows = ("1h", "24h", "7d")

    def __init__(self, url: str) -> None:
        self._client = httpx.AsyncClient(base_url=url, timeout=5)

    async def now(self) -> dict[str, Now]:
        at = time.time()
        up, latency, checked = await asyncio.gather(
            self._at("avg by (target) (srm_target_up)", at),
            self._at("avg by (target) (srm_target_latency_seconds)", at),
            self._at("max by (target) (srm_last_check_timestamp_seconds)", at),
        )
        return {
            name: Now(share, _milliseconds(latency.get(name)), checked.get(name, at))
            for name, share in up.items()
        }

    async def past(self, window: Window) -> dict[str, Past]:
        now = time.time()
        starts = window.bar_starts(now)
        # increase(...[step]) looks backwards, so each bar is read at its right edge.
        edges = (starts[0] + window.step, starts[-1] + window.step, window.step)
        # The steps are counted back from now, so a service that just recovered is not listed as
        # still down.
        spacing = max(MIN_SPACING_SECONDS, window.seconds // MAX_POINTS)
        first = now - (now - starts[0]) // spacing * spacing

        checks, failed_share, failed_now, medians, median, p95, up = await asyncio.gather(
            self._between(_checks_per_replica(window.step), *edges),
            self._between(_failed_share(window.step), *edges),
            # The last bar is still running, so nothing is recorded at its right edge yet.
            self._at(_failed_share(int(now) - starts[-1]), now),
            self._between(_latency(0.5, window.step), *edges),
            self._at(_latency(0.5, window.seconds), now),
            self._at(_latency(0.95, window.seconds), now),
            self._between("avg by (target) (srm_target_up)", first, now, spacing),
        )

        def bars(name: str) -> list[Bar]:
            checked = dict(checks.get(name, ()))
            failed = dict(failed_share.get(name, ())) | {edges[1]: failed_now.get(name, 0)}
            middle = dict(medians.get(name, ()))

            def bar(start: int) -> Bar:
                edge = start + window.step
                count = checked.get(edge, 0)
                return Bar(
                    start=start,
                    checks=count,
                    failures=count * failed.get(edge, 0),
                    median_ms=_milliseconds(middle.get(edge)),
                )

            return [bar(start) for start in starts]

        return {
            name: Past(
                bars=bars(name),
                median_ms=_milliseconds(median.get(name)),
                p95_ms=_milliseconds(p95.get(name)),
                outages=outages((at, share >= 0.5) for at, share in points),
            )
            for name, points in up.items()
        }

    async def _at(self, query: str, at: float) -> dict[str, float]:
        result = await self._get("/api/v1/query", query=query, time=at)
        values = {series["metric"]["target"]: float(series["value"][1]) for series in result}
        return {name: value for name, value in values.items() if math.isfinite(value)}

    async def _between(self, query: str, start: float, end: float, step: int) -> Series:
        result = await self._get(
            "/api/v1/query_range", query=query, start=start, end=end, step=step
        )
        return {
            series["metric"]["target"]: [
                (at, float(value)) for at, value in series["values"] if math.isfinite(float(value))
            ]
            for series in result
        }

    async def _get(self, path: str, **params: str | float) -> list[dict]:
        try:
            response = await self._client.get(path, params=params)
            response.raise_for_status()
            return response.json()["data"]["result"]
        except (httpx.HTTPError, ValueError, KeyError) as error:
            raise HistoryUnavailable("Prometheus did not answer") from error


def _checks_per_replica(seconds: int) -> str:
    each_replica = f"sum by (target, instance) (increase(srm_checks_total[{seconds}s]))"
    return f"quantile by (target) (0.5, {each_replica})"


def _failed_share(seconds: int) -> str:
    """Each recorded value already covers a minute, so the last one is enough for a minute."""
    return f"avg_over_time({FAILED_SHARE}[{max(0, seconds - COVERS) + RECORDED_EVERY}s])"


def _latency(share: float, seconds: int) -> str:
    buckets = f"rate(srm_check_latency_seconds_bucket[{seconds}s])"
    return f"histogram_quantile({share}, sum by (target, le) ({buckets}))"


def _milliseconds(seconds: float | None) -> float | None:
    return None if seconds is None else seconds * 1000
