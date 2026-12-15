"""Talks to the local kind cluster. The names are fixed, so no other cluster can be hit."""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass

import httpx

CONTEXT = "kind-srm"
NAMESPACE = "srm"
MONITOR_URL = "http://localhost:8080"
PROMETHEUS_URL = "http://localhost:9090"
REPLICAS = 3


@dataclass(frozen=True)
class Pod:
    name: str
    node: str
    ready: bool
    restarts: int
    container_id: str


def run(*command: str) -> str:
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout.strip()


def kubectl(*arguments: str) -> str:
    return run("kubectl", "--context", CONTEXT, "--namespace", NAMESPACE, *arguments)


def pods(app: str = "srm") -> list[Pod]:
    """Pods that are meant to stay. Ones already being deleted are left out."""
    found = []
    for item in json.loads(kubectl("get", "pods", "-l", f"app={app}", "-o", "json"))["items"]:
        if "deletionTimestamp" in item["metadata"]:
            continue
        status = item["status"]
        container = next(iter(status.get("containerStatuses", [])), {})
        conditions = {c["type"]: c["status"] for c in status.get("conditions", [])}
        found.append(
            Pod(
                name=item["metadata"]["name"],
                node=item["spec"].get("nodeName", ""),
                ready=conditions.get("Ready") == "True",
                restarts=container.get("restartCount", 0),
                container_id=container.get("containerID", "").removeprefix("containerd://"),
            )
        )
    return found


def ready_replicas() -> int:
    return sum(pod.ready for pod in pods())


def condition(kind: str, name: str, condition_type: str) -> dict[str, str]:
    """One entry of an object's status.conditions."""
    content = json.loads(kubectl("get", kind, name, "-o", "json"))
    return next((c for c in content["status"]["conditions"] if c["type"] == condition_type), {})


def node_ready(name: str) -> bool:
    return condition("node", name, "Ready").get("status") == "True"


def nodes() -> list[str]:
    return kubectl("get", "nodes", "-o", "jsonpath={.items[*].metadata.name}").split()


def signal_main_process(pod: Pod, signal: str) -> None:
    """Send a signal from outside the container, the way the kernel would."""
    template = "{{.info.pid}}"
    inspect = ("crictl", "inspect", "--output", "go-template", "--template", template)
    process_id = run("docker", "exec", pod.node, *inspect, pod.container_id)
    run("docker", "exec", pod.node, "kill", f"-{signal}", process_id)


def prometheus(query: str) -> list[dict]:
    answer = httpx.get(f"{PROMETHEUS_URL}/api/v1/query", params={"query": query}, timeout=3)
    return answer.raise_for_status().json()["data"]["result"]


def alerts_fired(seconds: int) -> set[str]:
    """Names of the alerts that were firing at any point in the last seconds."""
    found = prometheus(f'max_over_time(ALERTS{{alertstate="firing"}}[{seconds}s])')
    return {series["metric"]["alertname"] for series in found}


def is_firing(alert: str) -> bool:
    return bool(prometheus(f'ALERTS{{alertname="{alert}", alertstate="firing"}}'))


def dashboard() -> httpx.Response:
    return httpx.get(f"{MONITOR_URL}/api/status", timeout=10)
