from __future__ import annotations

import pytest

from srm.check import Sample
from srm.history import DAY, WINDOWS, MemoryHistory, Window, percentile, summarize

HOUR_WINDOW = Window("test", seconds=300, step=60)
NOW = 6000.0 + 30  # half way through the bar that starts at 6000


def sample(at: float, result: str = "ok", latency_ms: float | None = 100) -> Sample:
    return Sample("demo", at, result, latency_ms)


@pytest.mark.parametrize("window", WINDOWS.values(), ids=WINDOWS.keys())
def test_bars_cover_the_window_and_include_now(window):
    starts = window.bar_starts(1_797_365_523.27)
    assert len(starts) == window.seconds / window.step
    assert starts[-1] <= 1_797_365_523.27 < starts[-1] + window.step
    assert all(start % window.step == 0 for start in starts)


def test_samples_land_in_the_right_bar():
    past = summarize(
        [sample(5999.9), sample(6000), sample(6029, "timeout", None)], HOUR_WINDOW, NOW
    )
    assert [(bar.start, bar.checks, bar.failures) for bar in past.bars] == [
        (5760, 0, 0),
        (5820, 0, 0),
        (5880, 0, 0),
        (5940, 1, 0),
        (6000, 2, 1),
    ]


def test_samples_before_the_window_are_ignored():
    past = summarize([sample(5759, "timeout", None), sample(5760)], HOUR_WINDOW, NOW)
    assert sum(bar.checks for bar in past.bars) == 1
    assert past.outages == []


def test_latency_comes_from_answered_checks_only():
    past = summarize(
        [sample(5940, latency_ms=100), sample(5950, latency_ms=300), sample(5960, "dns", None)],
        HOUR_WINDOW,
        NOW,
    )
    assert past.median_ms == 200
    assert past.bars[3].median_ms == 200
    assert past.bars[4].median_ms is None


def test_percentile():
    assert percentile([], 0.5) is None
    assert percentile([7], 0.95) == 7
    assert percentile([4, 1, 3, 2], 0.5) == 2.5
    assert percentile(range(101), 0.95) == 95


async def test_memory_history_forgets_after_a_day():
    history = MemoryHistory()
    for at in (0, 10, DAY + 5):
        history.add(sample(at))
    assert [kept.at for kept in history._samples["demo"]] == [10, DAY + 5]
    assert (await history.now())["demo"].checked_at == DAY + 5
