"""The app over HTTP, the way Kubernetes, Prometheus and the dashboard use it."""

from __future__ import annotations

import contextlib
import re
import time

import httpx
import pytest

from srm.app import create_app
from srm.assets import STATIC, fingerprint
from srm.check import Sample
from srm.history import HistoryUnavailable, MemoryHistory, Now
from srm.metrics import Metrics
from srm.status import state_of
from tests.conftest import make_target

TARGET = make_target("http://demo.test/", slow_ms=500, slo_percent=99)


@contextlib.asynccontextmanager
async def browser(history=None, **options):
    app = create_app(targets=[TARGET], history=history or MemoryHistory(), **options)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://srm") as client:
        yield client


class StuckLoop:
    ready = False

    def stalled(self):
        return ["demo"]


async def test_status_of_a_target():
    history = MemoryHistory()
    now = time.time()
    for age in range(99, 0, -1):
        history.add(Sample("demo", now - age, "ok", 100))
    history.add(Sample("demo", now, "timeout", None))

    async with browser(history) as client:
        (target,) = (await client.get("/api/status")).json()["targets"]
    assert target["state"] == "down"
    assert target["latency_ms"] is None
    assert target["availability"] == 0.99
    assert target["budget_left"] == pytest.approx(0)
    assert target["outages"] == [{"start": pytest.approx(now), "end": None}]


@pytest.mark.parametrize(("latency_ms", "state"), [(500, "up"), (501, "slow")])
async def test_slow_is_not_down(latency_ms, state):
    history = MemoryHistory()
    history.add(Sample("demo", time.time(), "ok", latency_ms))
    async with browser(history) as client:
        assert (await client.get("/api/status")).json()["targets"][0]["state"] == state


@pytest.mark.parametrize(
    ("replicas_seeing_it_up", "state"), [(3, "up"), (2, "up"), (1, "down"), (0, "down")]
)
def test_most_replicas_must_agree_before_a_target_is_down(replicas_seeing_it_up, state):
    assert state_of(Now(replicas_seeing_it_up / 3, 100, 0), slow_ms=500) == state


async def test_target_without_any_checks_is_unknown():
    async with browser() as client:
        (target,) = (await client.get("/api/status")).json()["targets"]
    assert target["state"] == "unknown"
    assert target["availability"] is None


async def test_unsupported_window_is_rejected():
    async with browser() as client:
        answer = await client.get("/api/status", params={"window": "30d"})
    assert answer.status_code == 422
    assert "1h, 24h" in answer.json()["detail"]


async def test_dashboard_says_when_nothing_is_known():
    class Gone(MemoryHistory):
        async def now(self):
            raise HistoryUnavailable("Prometheus did not answer")

    async with browser(Gone()) as client:
        answer = await client.get("/api/status")
    assert answer.status_code == 503
    assert answer.json()["detail"] == "Prometheus did not answer"


async def test_current_state_survives_a_missing_history():
    class NoPast(MemoryHistory):
        async def past(self, window):
            raise HistoryUnavailable("no file")

    history = NoPast()
    history.add(Sample("demo", time.time(), "ok", 100))
    async with browser(history) as client:
        status = (await client.get("/api/status")).json()
    assert status["history_available"] is False
    assert status["targets"][0]["state"] == "up"
    assert status["targets"][0]["availability"] is None


async def test_health_endpoints():
    async with browser() as client:
        assert (await client.get("/healthz")).status_code == 200
        assert (await client.get("/readyz")).status_code == 200
    async with browser(loop=StuckLoop()) as client:
        stuck = await client.get("/healthz")
        assert (stuck.status_code, stuck.json()["targets"]) == (503, ["demo"])
        assert (await client.get("/readyz")).status_code == 503


async def test_metrics():
    metrics = Metrics([TARGET])

    def lines():
        return metrics.render().decode().splitlines()

    # Every kind of failure starts at 0, otherwise Prometheus would miss the first one.
    assert 'srm_checks_total{result="timeout",target="demo"} 0.0' in lines()
    # Nothing was checked yet, so nothing may claim the target is down.
    assert not any(line.startswith("srm_target_up{") for line in lines())

    metrics.record_check(Sample("demo", 1, "ok", 250))
    assert 'srm_target_up{target="demo"} 1.0' in lines()
    assert 'srm_target_latency_seconds{target="demo"} 0.25' in lines()

    metrics.record_check(Sample("demo", 2, "timeout", None))
    assert 'srm_target_up{target="demo"} 0.0' in lines()
    assert not any(line.startswith("srm_target_latency_seconds{") for line in lines())
    assert 'srm_check_latency_seconds_count{target="demo"} 1.0' in lines()


async def test_made_up_urls_do_not_create_new_metrics():
    metrics = Metrics([TARGET])
    async with browser(metrics=metrics) as client:
        for path in ("/a", "/b", "/wp-login.php"):
            assert (await client.get(path)).status_code == 404
        text = (await client.get("/metrics")).text
    assert 'srm_http_requests_total{path="other",status="404"} 3.0' in text


async def test_every_answer_names_its_replica_and_is_locked_down():
    async with browser() as client:
        answer = await client.get("/")
    assert answer.headers["x-served-by"]
    assert "default-src 'self'" in answer.headers["content-security-policy"]


async def test_every_version_of_the_page_loads_its_own_files():
    async with browser() as client:
        page = await client.get("/")
        links = re.findall(r'(?:src|href)="(/static/[^"]+)"', page.text)
        version = links[0].split("/")[2]
        assert page.headers["cache-control"] == "no-cache"
        assert len(links) >= 5
        for link in links:
            answer = await client.get(link)
            assert answer.status_code == 200, link
            assert link.startswith(f"/static/{version}/")
            assert "immutable" in answer.headers["cache-control"]

        # During a rollout a replica can be asked for files of the other version.
        other = await client.get(links[0].replace(version, "0" * 12))
        assert other.status_code == 200
        assert other.headers["cache-control"] == "no-store"

        # The picture for shared links has an address that stays the same.
        card = re.search(r'"og:image"\s+content="https://[^/]+(/static/[^"]+)"', page.text)[1]
        assert (await client.get(card)).headers["content-type"] == "image/png"


def test_fingerprint_sees_changes_that_keep_the_size(tmp_path):
    (tmp_path / "page.css").write_text("color: red")
    before = fingerprint(tmp_path)
    (tmp_path / "page.css").write_text("color: tan")
    assert fingerprint(tmp_path) != before


def test_scripts_stay_in_the_folder_of_their_version():
    for script in (STATIC / "js").glob("*.js"):
        code = script.read_text(encoding="utf-8")
        assert "/static/" not in code, script.name
        for name in re.findall(r'(?:from|import) "([^"]+)"', code):
            assert name.startswith("./"), script.name
            assert (script.parent / name).is_file(), name
