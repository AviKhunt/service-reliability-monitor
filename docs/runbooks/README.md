# Runbooks

Every alert links to one of these pages. Each page says what the alert means, how to find the cause, how to fix it and how to confirm the fix.

The commands use `k` as a short name for the local cluster:

```bash
alias k='kubectl --context kind-srm --namespace srm'
```

Prometheus is at http://localhost:9090 and Grafana is at http://localhost:3000.

| Page | Alert or sign | Practiced with |
|---|---|---|
| [Target down](target-down.md) | `TargetDown` | `python -m drills stop-target` |
| [Target slow](target-slow.md) | `TargetSlow` | `python -m drills slow-target` |
| [Error budget burn](error-budget-burn.md) | `ErrorBudgetBurnFast`, `ErrorBudgetBurnSlow` | `python -m drills stop-target` |
| [Monitor replica down](monitor-replica-down.md) | `MonitorReplicaDown` | `python -m drills lose-node` |
| [Monitor restarting](monitor-restarting.md) | `MonitorRestarting` | `python -m drills freeze-process` |
| [Monitor down](monitor-down.md) | `MonitorDown` | Scaling the monitor to 0 by hand |
| [Checks stalled](checks-stalled.md) | `ChecksStalled` | Unit tests only |
| [Bad rollout](bad-rollout.md) | A rollout that does not finish | `python -m drills broken-version` |
| [Prometheus down](prometheus-down.md) | The dashboard has no data | `python -m drills lose-prometheus` |
