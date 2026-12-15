from __future__ import annotations

import pytest

from srm.slo import Outage, availability, budget_left, outages


def test_availability():
    assert availability(200, 1) == 0.995
    assert availability(0, 0) is None  # no checks is not the same as 100%


@pytest.mark.parametrize(
    ("available", "left"),
    [
        (1.0, 1),  # untouched
        (0.9975, 0.5),
        (0.995, 0),  # exactly on target
        (0.99, -1),  # twice what is allowed
    ],
)
def test_budget_left(available, left):
    assert budget_left(available, 99.5) == pytest.approx(left)


@pytest.mark.parametrize(
    ("points", "expected"),
    [
        ([], []),
        ([(0, True), (60, True)], []),
        ([(0, True), (60, False), (90, False), (120, True)], [Outage(60, 120)]),
        ([(0, False), (30, True), (60, False), (90, True)], [Outage(0, 30), Outage(60, 90)]),
        ([(0, False), (29, True)], []),  # too short to count
        ([(0, True), (60, False)], [Outage(60, None)]),  # still down
        ([(0, False), (900, False), (960, True)], [Outage(0, 960)]),  # no checks in between
    ],
)
def test_outages(points, expected):
    assert outages(points) == expected
