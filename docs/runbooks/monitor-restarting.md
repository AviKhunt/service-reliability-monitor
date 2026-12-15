# Monitor restarting

**Alert:** `MonitorRestarting`, severity ticket.

One replica restarted more than twice in 10 minutes. The other replicas keep checking.

## Find the cause

```bash
k get pods -l app=srm
k describe pod <name>
k logs <name> --previous
```

In the output of `describe`, look at `Last State` and at the events at the end.

| What you see | What it means |
|---|---|
| `OOMKilled` | It used more memory than its limit. Compare with the memory chart in Grafana. |
| `Liveness probe failed` in the events | It stopped responding, or its checks stopped. |
| Exit code 1 | It could not start. The log names the mistake, most often in the targets file. |

If the liveness probe failed, ask a replica which checks are stuck:

```bash
curl http://localhost:8080/healthz
```

## Fix it

It started with a new version or a new targets file:

```bash
k rollout undo deployment/srm
```

It runs out of memory and the chart climbs steadily. That is a leak, and a higher limit only buys time. Raise `memory` in `k8s/monitor.yaml`, run `make deploy` and look for the leak.

## Confirm

The number of restarts stays the same for 10 minutes.
