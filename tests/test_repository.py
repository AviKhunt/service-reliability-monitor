"""Facts that live in more than one file have to agree."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
import yaml

from drills.cluster import REPLICAS
from drills.scenarios import DRILLS
from srm.config import load_targets

ROOT = Path(__file__).parent.parent
RUNBOOKS = ROOT / "docs" / "runbooks"
REPOSITORY = "https://github.com/AviKhunt/service-reliability-monitor"


def alerts() -> list[dict]:
    files = [
        ROOT / "monitoring/prometheus" / name for name in ("alerts.yml", "alerts.kubernetes.yml")
    ]
    groups = [group for file in files for group in yaml.safe_load(file.read_text())["groups"]]
    return [rule for group in groups for rule in group["rules"] if "alert" in rule]


@pytest.mark.parametrize("alert", alerts(), ids=lambda alert: alert["alert"])
def test_every_alert_has_a_runbook_and_a_test(alert):
    url = alert["annotations"]["runbook_url"]
    prefix = f"{REPOSITORY}/blob/main/"
    assert url.startswith(prefix)
    runbook = ROOT / url.removeprefix(prefix)
    assert runbook.is_file()
    assert f"`{alert['alert']}`" in runbook.read_text()
    assert alert["alert"] in (ROOT / "monitoring/prometheus/alerts.test.yml").read_text()


def test_every_drill_has_a_runbook():
    for drill in DRILLS:
        assert (RUNBOOKS / f"{drill.runbook}.md").is_file(), drill.name


def test_links_between_documents_work():
    documents = [ROOT / "README.md", *(ROOT / "docs").rglob("*.md")]
    for document in documents:
        for link in re.findall(r"\]\((?!https?://|#)([^)#]+)", document.read_text()):
            assert (document.parent / link).exists(), f"{document.name} links to {link}"


def test_replica_count_is_the_same_everywhere():
    documents = yaml.safe_load_all((ROOT / "k8s/monitor.yaml").read_text())
    deployment = next(d for d in documents if d["kind"] == "Deployment")
    alert = next(alert for alert in alerts() if alert["alert"] == "MonitorReplicaDown")
    assert deployment["spec"]["replicas"] == REPLICAS
    assert alert["expr"].endswith(f"< {REPLICAS}")


def test_compose_and_kubernetes_run_the_same_versions():
    compose = yaml.safe_load((ROOT / "compose.yml").read_text())["services"]
    for name in ("prometheus", "grafana"):
        manifest = (ROOT / f"monitoring/{name}.yaml").read_text()
        assert f"image: {compose[name]['image']}\n" in manifest
    assert compose["prometheus"]["image"] in (ROOT / "Makefile").read_text()


@pytest.mark.parametrize("name", ["targets.yaml", "targets.cluster.yaml"])
def test_targets_files_are_valid(name):
    assert load_targets(ROOT / "config" / name)


def test_grafana_only_asks_for_metrics_that_exist():
    from srm.metrics import Metrics

    exported = Metrics(load_targets(ROOT / "config/targets.cluster.yaml")).render().decode()
    dashboard = json.loads((ROOT / "monitoring/grafana/dashboard.json").read_text())
    queries = " ".join(
        target["expr"] for panel in dashboard["panels"] for target in panel["targets"]
    )
    for metric in set(re.findall(r"(?<!:)\bsrm_[a-z_]+", queries)):
        assert re.sub(r"_(bucket|total)$", "", metric) in exported, metric


def test_recorded_series_exist_wherever_they_are_used():
    rules = (ROOT / "monitoring/prometheus/alerts.yml").read_text()
    recorded = set(re.findall(r'record: "?(target:[a-z0-9_:]+)', rules))
    for path in ("srm/prometheus.py", "monitoring/grafana/dashboard.json"):
        used = set(re.findall(r"target:srm_[a-z0-9_:]+", (ROOT / path).read_text()))
        assert used
        assert used <= recorded, path
