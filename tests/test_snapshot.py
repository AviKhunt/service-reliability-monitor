from __future__ import annotations

import time

import pytest

from srm.check import Sample, new_client
from srm.history import WINDOWS, HistoryUnavailable
from srm.snapshot import KEEP_SECONDS, SnapshotHistory, add_samples, dump, main, parse, vote
from tests.conftest import make_target, respond


def answers(*statuses: int):
    """A server that answers each request with the next status."""
    remaining = list(statuses)

    async def handler(reader, writer):
        await respond(status=remaining.pop(0))(reader, writer)

    return handler


@pytest.mark.parametrize(
    ("statuses", "result"),
    [((200, 200, 200), "ok"), ((200, 500, 200), "ok"), ((500, 200, 500), "status")],
)
async def test_majority_of_three_attempts_decides(serve, statuses, result):
    target = make_target(await serve(answers(*statuses)))
    async with new_client() as client:
        assert (await vote(client, target, pause_seconds=0)).result == result


def test_file_round_trip():
    samples = {"demo": [Sample("demo", 100, "ok", 12.3), Sample("demo", 200, "timeout", None)]}
    assert parse(dump(samples)) == samples


@pytest.mark.parametrize("text", ["", "[]", "{}", '{"version":2,"samples":{}}', "<html>"])
def test_anything_else_is_rejected(text):
    with pytest.raises(ValueError):
        parse(text)


async def test_old_samples_and_removed_targets_are_dropped(serve):
    now = time.time()
    history = {
        "demo": [
            Sample("demo", now - KEEP_SECONDS - 60, "ok", 1),
            Sample("demo", now - 60, "ok", 2),
        ],
        "removed": [Sample("removed", now - 60, "ok", 3)],
    }
    updated = await add_samples(history, [make_target(await serve(respond()))], pause_seconds=0)
    assert list(updated) == ["demo"]
    assert len(updated["demo"]) == 2
    assert updated["demo"][0].latency_ms == 2


def test_a_damaged_file_is_never_overwritten(tmp_path):
    path = tmp_path / "history.json"
    path.write_text("half a fi")
    with pytest.raises(ValueError):
        main(path)
    assert path.read_text() == "half a fi"


async def test_visitors_share_one_round_of_checks(serve):
    requests = 0

    async def count(reader, writer):
        nonlocal requests
        requests += 1
        await respond()(reader, writer)

    history = SnapshotHistory([make_target(await serve(count))], "http://unused.invalid")
    for _ in range(5):
        assert (await history.now())["demo"].up_share == 1
    assert requests == 3  # one vote of three attempts


async def test_last_good_file_is_kept_when_reading_fails(serve, monkeypatch):
    good = dump({"demo": [Sample("demo", time.time() - 60, "ok", 50)]}).encode()
    pages = [respond(body=good), respond(status=429)]

    async def handler(reader, writer):
        await pages.pop(0)(reader, writer)

    history = SnapshotHistory([make_target()], await serve(handler))
    monkeypatch.setattr(SnapshotHistory, "FILE_SECONDS", -1)  # always read again
    for _ in range(2):
        past = await history.past(WINDOWS["24h"])
        assert sum(bar.checks for bar in past["demo"].bars) == 1
    assert pages == []


async def test_no_file_at_all_is_reported(serve):
    history = SnapshotHistory([make_target()], await serve(respond(status=404)))
    with pytest.raises(HistoryUnavailable):
        await history.past(WINDOWS["24h"])
