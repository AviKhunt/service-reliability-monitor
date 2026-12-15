"""The loop must outlive bad checks and must admit it when checking has stopped."""

from __future__ import annotations

import asyncio
import contextlib

from srm.check import Sample
from srm.loop import CheckLoop
from tests.conftest import make_target


def quick_target(name: str = "demo"):
    """Skips validation, which only allows intervals of a second or more."""
    return make_target(name=name).model_copy(
        update={"interval_seconds": 0.01, "timeout_seconds": 0.02}
    )


@contextlib.asynccontextmanager
async def running(loop: CheckLoop):
    task = asyncio.create_task(loop.run())
    try:
        yield
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


async def eventually(condition, within: float = 2) -> None:
    async with asyncio.timeout(within):
        while not condition():  # noqa: ASYNC110
            await asyncio.sleep(0.005)


async def test_ready_only_after_every_target_was_checked():
    release = asyncio.Event()

    async def run_check(target):
        if target.name == "late":
            await release.wait()
        return Sample(target.name, 0, "ok", 1)

    loop = CheckLoop([quick_target("early"), quick_target("late")], run_check, lambda _: None)
    async with running(loop):
        await asyncio.sleep(0.1)
        assert not loop.ready
        release.set()
        await eventually(lambda: loop.ready)


async def test_targets_that_are_down_do_not_count_as_a_stall():
    samples = []

    async def run_check(target):
        return Sample(target.name, 0, "timeout", None)

    loop = CheckLoop([quick_target()], run_check, samples.append)
    async with running(loop):
        await eventually(lambda: len(samples) >= 10)
        assert loop.stalled() == []


async def test_a_crashing_check_is_reported_as_a_stall_and_not_as_an_outage():
    broken = True
    samples = []

    async def run_check(target):
        if target.name == "bad" and broken:
            raise RuntimeError("bug")
        return Sample(target.name, 0, "ok", 1)

    loop = CheckLoop([quick_target("bad"), quick_target("good")], run_check, samples.append)
    async with running(loop):
        await eventually(lambda: loop.stalled() == ["bad"])
        assert {sample.target for sample in samples} == {"good"}

        broken = False  # the loop kept trying, so it recovers by itself
        await eventually(lambda: loop.stalled() == [])
