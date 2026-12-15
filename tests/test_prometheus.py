"""Reading Prometheus answers. The queries themselves run against a real Prometheus in CI."""

from __future__ import annotations

import json
import time
from urllib.parse import parse_qs, urlsplit

import pytest

from srm.history import WINDOWS, HistoryUnavailable
from srm.prometheus import PrometheusHistory
from tests.conftest import respond


def prometheus(answer):
    """A fake Prometheus; answer(path, params) returns the result list."""

    async def handler(reader, writer):
        head = await reader.readuntil(b"\r\n\r\n")
        url = urlsplit(head.split()[1].decode())
        params = {key: values[0] for key, values in parse_qs(url.query).items()}
        body = json.dumps({"status": "success", "data": {"result": answer(url.path, params)}})
        reader.feed_data(head)  # respond() reads the request itself
        await respond(body=body.encode())(reader, writer)

    return handler


async def test_now(serve):
    def answer(path, params):
        value = {
            "avg by (target) (srm_target_up)": "0.6666666666666666",
            "avg by (target) (srm_target_latency_seconds)": "0.25",
            "max by (target) (srm_last_check_timestamp_seconds)": "1700000000",
        }[params["query"]]
        return [{"metric": {"target": "api"}, "value": [0, value]}]

    now = (await PrometheusHistory(await serve(prometheus(answer))).now())["api"]
    assert now.up_share == pytest.approx(2 / 3)
    assert now.latency_ms == 250
    assert now.checked_at == 1_700_000_000


async def test_past(serve):
    """Bars are read at their right edge and NaN means there is no value."""

    def answer(path, params):
        query = params["query"]
        if path.endswith("query_range"):
            last_edge = float(params["end"])
            if "srm_target_up" in query:
                points = [[last_edge - 90, "1"], [last_edge - 75, "0.33"], [last_edge - 45, "1"]]
            elif "histogram_quantile" in query:
                points = [[last_edge - 60, "NaN"], [last_edge, "0.1"]]
            elif "srm_error_ratio" in query:
                points = [[last_edge - 60, "0.25"]]
            else:
                points = [[last_edge - 60, "12"], [last_edge, "4"]]
            return [{"metric": {"target": "api"}, "values": points}]
        value = "0.5" if "srm_error_ratio" in query else "NaN" if "0.95" in query else "0.2"
        return [{"metric": {"target": "api"}, "value": [0, value]}]

    past = (await PrometheusHistory(await serve(prometheus(answer))).past(WINDOWS["1h"]))["api"]
    assert (past.bars[-2].checks, past.bars[-2].failures) == (12, 3)
    assert (past.bars[-1].checks, past.bars[-1].failures) == (4, 2)  # still running
    assert past.bars[-1].median_ms == 100
    assert past.bars[-2].median_ms is None
    assert (past.median_ms, past.p95_ms) == (200, None)
    assert [outage.end - outage.start for outage in past.outages] == [30]


async def test_outages_are_read_up_to_this_moment(serve):
    """Otherwise a service that just recovered would be listed as still down."""
    ranges = []

    def answer(path, params):
        if "srm_target_up" in params["query"]:
            ranges.append([float(params[key]) for key in ("start", "end", "step")])
        return []

    before = time.time()
    await PrometheusHistory(await serve(prometheus(answer))).past(WINDOWS["24h"])
    ((start, end, step),) = ranges
    assert end >= before
    assert (end - start) / step == pytest.approx(round((end - start) / step), abs=1e-3)


@pytest.mark.parametrize(
    "page", [respond(status=503), respond(body=b"<html>"), respond(body=b'{"status":"error"}')]
)
async def test_bad_answers_are_reported(serve, page):
    with pytest.raises(HistoryUnavailable):
        await PrometheusHistory(await serve(page)).now()


async def test_unreachable_prometheus_is_reported():
    with pytest.raises(HistoryUnavailable):
        await PrometheusHistory("http://127.0.0.1:1").now()
