# Failure drills

Each drill breaks the local cluster in one specific way. While it does, a client opens the dashboard 10 times per second. The client uses a new connection for every request and never tries twice, so every problem shows up as a failed request.

<!-- results:start -->
Measured on 2026-12-15.

| Drill | Noticed after | Healthy after | Fixed by | Failed requests | Runbook |
|---|---:|---:|---|---:|---|
| Delete a replica | 0 s | 7 s | Kubernetes | 1 of 98 | [monitor-replica-down](runbooks/monitor-replica-down.md) |
| Crash the process | 1 s | 8 s | Kubernetes | 2 of 108 | [monitor-restarting](runbooks/monitor-restarting.md) |
| Freeze the process | 4 s | 28 s | Kubernetes | 12 of 306 | [monitor-restarting](runbooks/monitor-restarting.md) |
| Lose a whole node | 48 s | 80 s | Kubernetes | 347 of 980 | [monitor-replica-down](runbooks/monitor-replica-down.md) |
| Ship a broken version | 61 s | 61 s | Rollback | 0 of 640 | [bad-rollout](runbooks/bad-rollout.md) |
| Take down a checked service | 40 s | 50 s | Restoring the service | 0 of 528 | [target-down](runbooks/target-down.md) |
| Slow down a checked service | 71 s | 136 s | Restoring the service | 0 of 1,390 | [target-slow](runbooks/target-slow.md) |
| Lose Prometheus | 0 s | 6 s | Kubernetes | 0 of 86 | [prometheus-down](runbooks/prometheus-down.md) |
<!-- results:end -->

- **Noticed after** is the time until Kubernetes or Prometheus registered that something was wrong.
- **Healthy after** is the time until everything was back to normal.
- **Failed requests** counts the page itself. While Prometheus is down the page still loads, but it says that it has no data to show.
- Where something had to be fixed by hand, the script did it the moment the problem was noticed. A person would need longer.

To repeat them:

```bash
make cluster-up
make drills
```

The results change a little from run to run. The script is in [`drills`](../drills).

## What the drills changed

**A frozen process took 48 seconds to recover.** Kubernetes noticed it quickly and asked the process to shut down. A frozen process cannot react to that, so Kubernetes waited for the full 30 seconds before it stopped the process by force. A failed liveness check now allows 5 seconds. The table shows the result.

**Frozen replicas left the rotation too slowly.** The readiness check waited 2 seconds for an answer that normally takes a few milliseconds. It now waits 1 second, and fewer requests reach the frozen replica.

**After a lost node all replicas were on the same machine.** Kubernetes starts new pods elsewhere but does not move them back when the node returns. The next failure could have taken all three. The [runbook](runbooks/monitor-replica-down.md) now ends with a restart that spreads them out again.

## What is still weak

**Losing a node is the one failure that visitors notice.** Two of the three replicas were on the node that was switched off. Kubernetes needs more than 40 seconds before it declares a node lost. Until then it keeps sending requests there, and they fail.

There are three ways to improve this, and each has a price:

| Option | Price |
|---|---|
| Let Kubernetes give up on a silent node sooner | Short network problems would also move pods. Most cloud providers do not allow the change. |
| Put a proxy in front that checks every replica itself | One more component to run and to monitor |
| Let the client try again | Only helps clients that can be changed |

**There is only one Prometheus.** It came back within seconds and kept its history, because the data is on a volume. If its node is lost for good, the history is lost as well. While Prometheus is down no alert can fire, so something outside the cluster would have to watch it.
