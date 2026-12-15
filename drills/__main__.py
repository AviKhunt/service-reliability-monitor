"""Usage:

python -m drills               run all drills and update the report
python -m drills delete-pod    run one drill and print its result
python -m drills balance       send 300 requests and count which replica answered
"""

from __future__ import annotations

import json
import sys
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

import httpx

from drills.cluster import MONITOR_URL, alerts_fired
from drills.scenarios import DRILLS, Drill, Watch, all_replicas_ready, wait_until
from drills.traffic import Traffic

ROOT = Path(__file__).parent.parent
RESULTS = ROOT / "srm" / "static" / "drills.json"  # the dashboard shows this file
REPORT = ROOT / "docs" / "failure-drills.md"
TABLE_START, TABLE_END = "<!-- results:start -->", "<!-- results:end -->"


def run_drill(drill: Drill) -> dict:
    print(f"{drill.title} ...", flush=True)
    wait_until(all_replicas_ready)
    already_firing = alerts_fired(10)  # left over from an earlier drill
    watch = Watch()
    with Traffic() as traffic:
        time.sleep(3)  # the traffic has to run smoothly before something breaks
        drill.run(watch)
        time.sleep(3)  # late failures belong to this drill too
        requests, failed = traffic.since(watch.started)
    new_alerts = alerts_fired(int(time.monotonic() - watch.started)) - already_firing
    result = {
        "name": drill.name,
        "title": drill.title,
        "what_happened": drill.what_happened,
        "fixed_by": drill.fixed_by,
        "runbook": drill.runbook,
        "noticed_seconds": watch.noticed_seconds,
        "recovered_seconds": watch.healthy_seconds,
        "requests": requests,
        "failed_requests": failed,
        "alerts": sorted(new_alerts),
    }
    print(
        f"  noticed after {watch.noticed_seconds} s, healthy after {watch.healthy_seconds} s, "
        f"{failed} of {requests} requests failed, alerts: {', '.join(result['alerts']) or 'none'}",
        flush=True,
    )
    return result


def write_report(results: list[dict]) -> None:
    ran_at = datetime.now(UTC).isoformat(timespec="seconds")
    RESULTS.write_text(json.dumps({"ran_at": ran_at, "drills": results}, indent=2) + "\n")

    rows = [
        "| Drill | Noticed after | Healthy after | Fixed by | Failed requests | Runbook |",
        "|---|---:|---:|---|---:|---|",
    ]
    rows += [
        f"| {r['title']} | {r['noticed_seconds']:.0f} s | {r['recovered_seconds']:.0f} s "
        f"| {r['fixed_by']} | {r['failed_requests']} of {r['requests']:,} "
        f"| [{r['runbook']}](runbooks/{r['runbook']}.md) |"
        for r in results
    ]
    table = "\n".join([TABLE_START, f"Measured on {ran_at[:10]}.", "", *rows, TABLE_END])
    text = REPORT.read_text()
    before, rest = text.split(TABLE_START)
    REPORT.write_text(before + table + rest.split(TABLE_END)[1])


def balance() -> None:
    answers = Counter(
        httpx.get(f"{MONITOR_URL}/healthz").headers["x-served-by"] for _ in range(300)
    )
    for replica, count in answers.most_common():
        print(f"{count:>4}  {replica}")


def main(arguments: list[str]) -> None:
    by_name = {drill.name: drill for drill in DRILLS}
    match arguments:
        case []:
            write_report([run_drill(drill) for drill in DRILLS])
        case ["balance"]:
            balance()
        case [name] if name in by_name:
            run_drill(by_name[name])
        case _:
            sys.exit(f"{__doc__}\nDrills: {', '.join(by_name)}")


if __name__ == "__main__":
    main(sys.argv[1:])
