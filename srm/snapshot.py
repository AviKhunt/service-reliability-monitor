"""History for the public website, kept in one JSON file.

GitHub Actions runs `python -m srm.snapshot history.json` on a schedule to add one sample
per target. The website reads the file back and adds a check of its own for "right now".
"""

from __future__ import annotations

import asyncio
import json
import logging
import sys
import time
from collections import Counter
from collections.abc import Sequence
from pathlib import Path

import httpx

from srm.check import Sample, check, new_client
from srm.config import Target, load_targets
from srm.history import DAY, HistoryUnavailable, Now, Past, Window, percentile, summarize

log = logging.getLogger(__name__)

VERSION = 1
KEEP_SECONDS = 31 * DAY
ATTEMPTS = 3


async def vote(client: httpx.AsyncClient, target: Target, pause_seconds: float) -> Sample:
    """Check three times and let the majority decide, like the three replicas do."""

    async def attempt(number: int) -> Sample:
        await asyncio.sleep(number * pause_seconds)
        return await check(client, target)

    samples = await asyncio.gather(*(attempt(number) for number in range(ATTEMPTS)))
    passed = [sample for sample in samples if sample.ok]
    agreeing = passed
    if len(passed) * 2 <= ATTEMPTS:
        failed = [sample for sample in samples if not sample.ok]
        most_common, _ = Counter(sample.result for sample in failed).most_common(1)[0]
        agreeing = [sample for sample in failed if sample.result == most_common]
    latencies = [sample.latency_ms for sample in agreeing if sample.latency_ms is not None]
    return Sample(
        target=target.name,
        at=samples[0].at,
        result=agreeing[0].result,
        latency_ms=percentile(latencies, 0.5),
    )


def dump(samples: dict[str, list[Sample]]) -> str:
    rows = {
        name: [[int(s.at), s.result, s.latency_ms and round(s.latency_ms, 1)] for s in kept]
        for name, kept in samples.items()
    }
    return json.dumps({"version": VERSION, "samples": rows}, separators=(",", ":"))


def parse(text: str) -> dict[str, list[Sample]]:
    """Read what dump() wrote. Raises ValueError for anything else."""
    try:
        content = json.loads(text)
        if content["version"] != VERSION:
            raise ValueError(f"unknown version {content['version']!r}")
        return {
            name: [Sample(name, at, result, latency_ms) for at, result, latency_ms in rows]
            for name, rows in content["samples"].items()
        }
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError("not a history file") from error


async def add_samples(
    history: dict[str, list[Sample]], targets: Sequence[Target], pause_seconds: float = 5
) -> dict[str, list[Sample]]:
    """Check every target once more. Drops old samples and targets that were removed."""
    async with new_client() as client:
        fresh = await asyncio.gather(*(vote(client, target, pause_seconds) for target in targets))
    oldest = time.time() - KEEP_SECONDS
    return {
        sample.target: [s for s in history.get(sample.target, []) if s.at >= oldest] + [sample]
        for sample in fresh
    }


def main(path: Path) -> None:
    """Add one sample per target to the history file.

    A damaged file stops the job instead of being replaced, so history is never lost quietly.
    """
    history = parse(path.read_text(encoding="utf-8")) if path.exists() else {}
    history = asyncio.run(add_samples(history, load_targets("config/targets.yaml")))
    path.write_text(dump(history), encoding="utf-8")
    for name, samples in history.items():
        latest = samples[-1]
        latency = "no answer" if latest.latency_ms is None else f"{latest.latency_ms:.0f} ms"
        print(f"{name:<16} {latest.result:<11} {latency:<10} {len(samples)} samples")


class SnapshotHistory:
    """Past from the history file, now from a check made on request."""

    windows = ("24h", "7d", "30d")

    # Visitors share these results, so more visitors never means more checks.
    LIVE_SECONDS = 30
    FILE_SECONDS = 120

    def __init__(self, targets: Sequence[Target], url: str) -> None:
        self._targets = targets
        self._url = url
        self._checks = new_client()
        self._files = httpx.AsyncClient(timeout=5)
        self._live: tuple[float, dict[str, Now]] | None = None
        self._file: tuple[float, dict[str, list[Sample]]] | None = None
        self._live_lock = asyncio.Lock()
        self._file_lock = asyncio.Lock()

    async def now(self) -> dict[str, Now]:
        async with self._live_lock:
            if self._live is None or time.monotonic() - self._live[0] > self.LIVE_SECONDS:
                samples = await asyncio.gather(
                    *(vote(self._checks, target, pause_seconds=0.1) for target in self._targets)
                )
                answer = {s.target: Now(float(s.ok), s.latency_ms, s.at) for s in samples}
                self._live = (time.monotonic(), answer)
            return self._live[1]

    async def past(self, window: Window) -> dict[str, Past]:
        samples = await self._read_file()
        now = time.time()
        return {
            target.name: summarize(samples.get(target.name, []), window, now)
            for target in self._targets
        }

    async def _read_file(self) -> dict[str, list[Sample]]:
        async with self._file_lock:
            if self._file and time.monotonic() - self._file[0] <= self.FILE_SECONDS:
                return self._file[1]
            try:
                response = await self._files.get(self._url)
                response.raise_for_status()
                self._file = (time.monotonic(), parse(response.text))
            except (httpx.HTTPError, ValueError) as error:
                if self._file is None:
                    raise HistoryUnavailable("The history file could not be read") from error
                log.warning("keeping the last good history, reading it failed: %s", error)
            return self._file[1]


if __name__ == "__main__":
    main(Path(sys.argv[1]))
