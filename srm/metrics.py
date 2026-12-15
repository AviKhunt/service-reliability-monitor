"""What one replica tells Prometheus."""

from __future__ import annotations

from collections.abc import Sequence

from prometheus_client import (
    CollectorRegistry,
    Counter,
    Gauge,
    Histogram,
    ProcessCollector,
    disable_created_metrics,
    generate_latest,
)

from srm.check import RESULTS, Sample
from srm.config import Target

disable_created_metrics()

LATENCY_BUCKETS = (
    0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5,
)  # fmt: skip


class Metrics:
    """The metrics of one replica, in their own registry."""

    def __init__(self, targets: Sequence[Target]) -> None:
        self.registry = CollectorRegistry()
        ProcessCollector(registry=self.registry)

        self._checks = Counter(
            "srm_checks", "Checks done, by result.", ["target", "result"], registry=self.registry
        )
        self._latency = Histogram(
            "srm_check_latency_seconds",
            "Time until a checked service answered. Checks without an answer are not in here.",
            ["target"],
            buckets=LATENCY_BUCKETS,
            registry=self.registry,
        )
        self._up = self._target_gauge("srm_target_up", "1 if this replica's last check passed.")
        self._last_latency = self._target_gauge(
            "srm_target_latency_seconds", "Latency of the last check. Missing if it got no answer."
        )
        self._last_check = self._target_gauge(
            "srm_last_check_timestamp_seconds", "Unix time of the last check."
        )
        self._requests = Counter(
            "srm_http_requests",
            "Requests this replica answered.",
            ["path", "status"],
            registry=self.registry,
        )

        # The alert rules read their limits from these two, so a limit lives in one place.
        slow = self._target_gauge("srm_target_slow_seconds", "Latency above this counts as slow.")
        slo = self._target_gauge("srm_target_slo_ratio", "Availability goal, from 0 to 1.")

        for target in targets:
            slow.labels(target.name).set(target.slow_ms / 1000)
            slo.labels(target.name).set(target.slo_percent / 100)
            self._latency.labels(target.name)
            # Prometheus cannot count an increase from "missing" to 1. Starting every series
            # at 0 makes the very first failure of a kind visible.
            for result in RESULTS:
                self._checks.labels(target.name, result)

    def _target_gauge(self, name: str, documentation: str) -> Gauge:
        return Gauge(name, documentation, ["target"], registry=self.registry)

    def record_check(self, sample: Sample) -> None:
        self._checks.labels(sample.target, sample.result).inc()
        self._up.labels(sample.target).set(sample.ok)
        self._last_check.labels(sample.target).set(sample.at)
        if sample.latency_ms is None:
            self._last_latency.remove(sample.target)
        else:
            self._latency.labels(sample.target).observe(sample.latency_ms / 1000)
            self._last_latency.labels(sample.target).set(sample.latency_ms / 1000)

    def record_request(self, path: str, status: int) -> None:
        self._requests.labels(path, str(status)).inc()

    def render(self) -> bytes:
        return generate_latest(self.registry)
