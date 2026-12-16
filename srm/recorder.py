"""Adds one check per service to the history of the public website, twice an hour.

Vercel starts this on a schedule, see vercel.json. It has no address on the internet, so nobody
else can start it. The history is one JSON file in Vercel's file storage.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import timedelta
from typing import Protocol

from vercel import blob
from vercel.schedules import schedule

from srm.config import PUBLIC_TARGETS, Target, load_targets
from srm.snapshot import add_samples, dump, parse

FILE = "history.json"


class Store(Protocol):
    async def load(self) -> str | None:
        """The stored history, or None when there is none yet."""

    async def save(self, text: str) -> None: ...


class VercelStore:
    """Vercel's file storage. On Vercel it finds its credentials by itself."""

    async def load(self) -> str | None:
        try:
            return (await blob.get_blob(FILE, access="public")).body.decode()
        except blob.BlobNotFoundError:
            return None

    async def save(self, text: str) -> None:
        await blob.put_blob(
            FILE,
            text.encode(),
            access="public",
            content_type="application/json",
            allow_overwrite=True,
            cache_control_max_age=60,
        )


async def record(store: Store, targets: Sequence[Target], pause_seconds: float = 5) -> None:
    """Check every target once and add the results to the stored history.

    A history that cannot be read stops this before anything is saved. Starting over instead
    would replace everything recorded so far.
    """
    text = await store.load()
    history = {} if text is None else parse(text)
    history = await add_samples(history, targets, pause_seconds)
    await store.save(dump(history))
    for name, samples in history.items():
        print(f"{name}: {samples[-1].result}, {len(samples)} samples")


@schedule(cron="*/30 * * * *", name="checks", max_duration=timedelta(seconds=60))
async def record_checks() -> None:
    await record(VercelStore(), load_targets(PUBLIC_TARGETS))
