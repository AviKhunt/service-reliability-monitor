"""The history of the public website must grow and must never be lost."""

from __future__ import annotations

import importlib
import json
import time
from pathlib import Path

import pytest
from vercel.schedules import get_registered_schedules

from srm.check import Sample
from srm.recorder import record
from srm.snapshot import dump, parse
from tests.conftest import make_target, respond

ROOT = Path(__file__).parent.parent


class MemoryStore:
    """Stands in for the file storage on Vercel."""

    def __init__(self, text: str | None = None) -> None:
        self.text = text

    async def load(self) -> str | None:
        return self.text

    async def save(self, text: str) -> None:
        self.text = text


async def test_recording_adds_one_check_to_the_stored_history(serve):
    earlier = Sample("demo", int(time.time()) - 1800, "ok", 40.0)
    store = MemoryStore(dump({"demo": [earlier]}))
    await record(store, [make_target(await serve(respond()))], pause_seconds=0)
    kept, new = parse(store.text)["demo"]
    assert kept == earlier
    assert new.ok and time.time() - new.at < 5


async def test_the_first_recording_starts_the_history(serve):
    store = MemoryStore()
    await record(store, [make_target(await serve(respond()))], pause_seconds=0)
    assert len(parse(store.text)["demo"]) == 1


async def test_a_damaged_history_is_never_replaced(serve):
    store = MemoryStore("half a fi")
    with pytest.raises(ValueError):
        await record(store, [make_target(await serve(respond()))], pause_seconds=0)
    assert store.text == "half a fi"


async def test_a_history_that_cannot_be_read_is_never_replaced(serve):
    class Unreachable(MemoryStore):
        async def load(self):
            raise ConnectionError

    store = Unreachable("everything so far")
    with pytest.raises(ConnectionError):
        await record(store, [make_target(await serve(respond()))], pause_seconds=0)
    assert store.text == "everything so far"


def test_vercel_starts_the_recorder_twice_an_hour():
    (entry,) = json.loads((ROOT / "vercel.json").read_text())["schedules"].values()
    importlib.import_module(entry["entrypoint"])
    (job,) = get_registered_schedules()
    assert str(job.cron) == "*/30 * * * *"
