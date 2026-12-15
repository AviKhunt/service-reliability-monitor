"""The eight drills. Each one breaks something, then waits for two moments:

noticed   Kubernetes or Prometheus has registered that something is wrong
healthy   everything is back to normal, by itself or through the runbook's fix
"""

from __future__ import annotations

import subprocess
import time
from collections.abc import Callable
from dataclasses import dataclass

import httpx

from drills.cluster import (
    REPLICAS,
    Pod,
    condition,
    dashboard,
    is_firing,
    kubectl,
    node_ready,
    nodes,
    pods,
    ready_replicas,
    run,
    signal_main_process,
)


class Watch:
    """Measures one drill."""

    def __init__(self) -> None:
        self.started = 0.0
        self.noticed_seconds = 0.0
        self.healthy_seconds = 0.0

    def start(self) -> None:
        self.started = time.monotonic()

    def noticed_when(self, happened: Callable[[], bool]) -> None:
        self.noticed_seconds = self._wait(happened)

    def healthy_when(self, happened: Callable[[], bool]) -> None:
        self.healthy_seconds = self._wait(happened)

    def _wait(self, happened: Callable[[], bool]) -> float:
        wait_until(happened)
        return round(time.monotonic() - self.started, 1)


def wait_until(happened: Callable[[], bool], timeout: float = 240) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if happened():
                return
        except (httpx.HTTPError, subprocess.CalledProcessError):
            pass  # the thing being asked may itself be down right now
        time.sleep(0.2)
    raise TimeoutError(f"still waiting after {timeout:.0f} s: {happened.__name__}")


@dataclass(frozen=True)
class Drill:
    name: str
    title: str
    what_happened: str
    fixed_by: str
    runbook: str
    run: Callable[[Watch], None]


def all_replicas_ready() -> bool:
    return ready_replicas() == REPLICAS


def pick_victim() -> Pod:
    """The pod with the fewest restarts. Kubernetes waits longer before each restart in a row,
    so hitting the same pod in every drill would measure that instead."""
    return min(pods(), key=lambda pod: pod.restarts)


def a_replica_is_missing() -> bool:
    return ready_replicas() < REPLICAS


def _restarted(before: dict[str, int]) -> Callable[[], bool]:
    def restarted_and_ready() -> bool:
        now = pods()
        return all_replicas_ready() and any(p.restarts > before.get(p.name, 0) for p in now)

    return restarted_and_ready


def delete_pod(watch: Watch) -> None:
    victim = pick_victim()
    watch.start()
    kubectl("delete", "pod", victim.name, "--force", "--grace-period=0", "--wait=false")
    watch.noticed_when(a_replica_is_missing)
    watch.healthy_when(all_replicas_ready)


def kill_process(watch: Watch) -> None:
    before = {pod.name: pod.restarts for pod in pods()}
    victim = pick_victim()
    watch.start()
    signal_main_process(victim, "KILL")
    watch.noticed_when(a_replica_is_missing)
    watch.healthy_when(_restarted(before))


def freeze_process(watch: Watch) -> None:
    before = {pod.name: pod.restarts for pod in pods()}
    victim = pick_victim()
    watch.start()
    signal_main_process(victim, "STOP")
    watch.noticed_when(a_replica_is_missing)
    watch.healthy_when(_restarted(before))


def lose_node(watch: Watch) -> None:
    # Prometheus has its data on one node. Losing that one is the "prometheus" drill's topic.
    prometheus_node = pods("prometheus")[0].node
    victim = next(n for n in nodes() if "control-plane" not in n and n != prometheus_node)

    def node_is_lost() -> bool:
        return not node_ready(victim)

    def all_replicas_moved() -> bool:
        return sum(pod.ready and pod.node != victim for pod in pods()) == REPLICAS

    watch.start()
    run("docker", "kill", victim)
    try:
        watch.noticed_when(node_is_lost)
        watch.healthy_when(all_replicas_moved)
    finally:
        run("docker", "start", victim)

    def node_is_back() -> bool:
        return node_ready(victim)

    wait_until(node_is_back)
    # Kubernetes leaves running pods where they are, so all replicas are now on one node and
    # the next node failure could take all of them. A restart spreads them out again.
    kubectl("rollout", "restart", "deployment/srm")
    kubectl("rollout", "status", "deployment/srm", "--timeout=120s")


def ship_broken_version(watch: Watch) -> None:
    def rollout_failed() -> bool:
        progress = condition("deployment", "srm", "Progressing")
        return progress.get("reason") == "ProgressDeadlineExceeded"

    def rolled_back() -> bool:
        return len(pods()) == REPLICAS and all_replicas_ready() and not rollout_failed()

    watch.start()
    kubectl("set", "env", "deployment/srm", "SRM_TARGETS=/etc/srm/typo.yaml")
    try:
        watch.noticed_when(rollout_failed)
    finally:
        kubectl("rollout", "undo", "deployment/srm")
    watch.healthy_when(rolled_back)


def stop_target(watch: Watch) -> None:
    def alert_is_firing() -> bool:
        return is_firing("TargetDown")

    def alert_has_cleared() -> bool:
        return not is_firing("TargetDown")

    watch.start()
    kubectl("scale", "deployment/orders-api", "--replicas=0")
    try:
        watch.noticed_when(alert_is_firing)
    finally:
        kubectl("scale", "deployment/orders-api", "--replicas=1")
    watch.healthy_when(alert_has_cleared)


def slow_target(watch: Watch) -> None:
    def alert_is_firing() -> bool:
        if is_firing("TargetDown"):
            raise AssertionError("a slow target must not be reported as down")
        return is_firing("TargetSlow")

    def alert_has_cleared() -> bool:
        return not is_firing("TargetSlow")

    watch.start()
    kubectl("set", "env", "deployment/orders-api", "DEMO_LATENCY_MS=600")
    try:
        watch.noticed_when(alert_is_firing)
    finally:
        kubectl("set", "env", "deployment/orders-api", "DEMO_LATENCY_MS=20")
    watch.healthy_when(alert_has_cleared)


def lose_prometheus(watch: Watch) -> None:
    def checks_in_history() -> float:
        targets = dashboard().raise_for_status().json()["targets"]
        return sum(bar["checks"] for target in targets for bar in target["bars"])

    before = checks_in_history()

    def dashboard_has_no_data() -> bool:
        return dashboard().status_code == 503

    def history_is_back() -> bool:
        return checks_in_history() > before * 0.9

    watch.start()
    kubectl("delete", "pod", "-l", "app=prometheus", "--force", "--grace-period=0", "--wait=false")
    watch.noticed_when(dashboard_has_no_data)
    watch.healthy_when(history_is_back)


KUBERNETES = "Kubernetes"

DRILLS = (
    Drill(
        "delete-pod",
        "Delete a replica",
        "One of the three pods is removed without warning.",
        KUBERNETES,
        "monitor-replica-down",
        delete_pod,
    ),
    Drill(
        "kill-process",
        "Crash the process",
        "The monitor is killed inside its container, like a crash or running out of memory.",
        KUBERNETES,
        "monitor-restarting",
        kill_process,
    ),
    Drill(
        "freeze-process",
        "Freeze the process",
        "The monitor still exists but stops responding, like a deadlock.",
        KUBERNETES,
        "monitor-restarting",
        freeze_process,
    ),
    Drill(
        "lose-node",
        "Lose a whole node",
        "A worker machine is switched off with everything on it.",
        KUBERNETES,
        "monitor-replica-down",
        lose_node,
    ),
    Drill(
        "broken-version",
        "Ship a broken version",
        "An update points to a file that does not exist, so the new version cannot start.",
        "Rollback",
        "bad-rollout",
        ship_broken_version,
    ),
    Drill(
        "stop-target",
        "Take down a checked service",
        "The orders service disappears. This one tests the alert, not the monitor.",
        "Restoring the service",
        "target-down",
        stop_target,
    ),
    Drill(
        "slow-target",
        "Slow down a checked service",
        "The orders service takes 600 ms to answer, twice its limit.",
        "Restoring the service",
        "target-slow",
        slow_target,
    ),
    Drill(
        "lose-prometheus",
        "Lose Prometheus",
        "The database with all the history is killed. Checks go on without it.",
        KUBERNETES,
        "prometheus-down",
        lose_prometheus,
    ),
)
