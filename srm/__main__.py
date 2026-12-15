"""Runs one replica: `python -m srm`.

Settings come from the environment:

    SRM_TARGETS         targets file, default config/targets.yaml
    SRM_PROMETHEUS_URL  where the history is; without it history stays in memory
    PORT                default 8000
"""

from __future__ import annotations

import logging
import os

import uvicorn

from srm.app import create_app
from srm.check import Sample, check, new_client
from srm.config import Target, load_targets
from srm.history import MemoryHistory
from srm.loop import CheckLoop
from srm.metrics import Metrics
from srm.prometheus import PrometheusHistory


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)

    targets = load_targets(os.environ.get("SRM_TARGETS", "config/targets.yaml"))
    metrics = Metrics(targets)
    client = new_client()
    prometheus_url = os.environ.get("SRM_PROMETHEUS_URL")
    history = PrometheusHistory(prometheus_url) if prometheus_url else MemoryHistory()

    async def run_check(target: Target) -> Sample:
        return await check(client, target)

    def record(sample: Sample) -> None:
        metrics.record_check(sample)
        if isinstance(history, MemoryHistory):
            history.add(sample)
        if not sample.ok:
            logging.warning("check failed target=%s result=%s", sample.target, sample.result)

    app = create_app(
        targets=targets,
        history=history,
        loop=CheckLoop(targets, run_check, record),
        metrics=metrics,
    )
    uvicorn.run(
        app,
        host="0.0.0.0",  # noqa: S104 - runs in a container, the Service has to reach it
        port=int(os.environ.get("PORT", "8000")),
        access_log=False,
        timeout_graceful_shutdown=10,
    )


if __name__ == "__main__":
    main()
