"""Runs every check on its own schedule and notices when checking has stopped."""

from __future__ import annotations

import asyncio
import logging
import random
import time
from collections.abc import Awaitable, Callable, Sequence

from srm.check import Sample
from srm.config import Target

log = logging.getLogger(__name__)


class CheckLoop:
    """Checks every target until cancelled."""

    def __init__(
        self,
        targets: Sequence[Target],
        run_check: Callable[[Target], Awaitable[Sample]],
        record: Callable[[Sample], None],
    ) -> None:
        self._targets = targets
        self._run_check = run_check
        self._record = record
        self._created = time.monotonic()
        self._finished: dict[str, float] = {}  # target name -> when its last check finished

    async def run(self) -> None:
        async with asyncio.TaskGroup() as group:
            for target in self._targets:
                group.create_task(self._check_forever(target))

    async def _check_forever(self, target: Target) -> None:
        # Spread the first checks out so they do not all start in the same instant.
        await asyncio.sleep(random.uniform(0, min(1, target.interval_seconds)))  # noqa: S311
        while True:
            started = time.monotonic()
            try:
                self._record(await self._run_check(target))
                self._finished[target.name] = time.monotonic()
            except Exception:
                # A bug in here is our failure, not the target's, so it is not recorded as
                # one. Nothing is marked finished: if it keeps happening, stalled() reports
                # it and Kubernetes restarts the pod.
                log.exception("the check itself crashed, target=%s", target.name)
            took = time.monotonic() - started
            await asyncio.sleep(max(0, target.interval_seconds - took))

    @property
    def ready(self) -> bool:
        """True once every target has been checked at least once."""
        return len(self._finished) == len(self._targets)

    def stalled(self) -> list[str]:
        """Targets that should have been checked by now but were not."""
        now = time.monotonic()
        return [
            target.name
            for target in self._targets
            if now - self._finished.get(target.name, self._created)
            > 3 * target.interval_seconds + target.timeout_seconds
        ]
