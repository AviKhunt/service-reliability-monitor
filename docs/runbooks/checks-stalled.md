# Checks stalled

**Alert:** `ChecksStalled`, severity page.

The replicas are running, but none of them has finished a check of this target for 4 minutes. This is a fault in the monitor. It says nothing about the target.

The liveness probe restarts a replica whose checks stop. If this alert fires, restarting did not help.

## Find the cause

A check that crashes writes the full error to the log:

```bash
k logs -l app=srm --tail=200 | grep -A20 "the check itself crashed"
```

Ask a replica which targets it has not checked:

```bash
curl http://localhost:8080/healthz
```

## Fix it

It started with a new version or a new targets file:

```bash
k rollout undo deployment/srm
```

If it did not, remove the target from `config/targets.cluster.yaml` and run `make deploy`. The other targets are then checked normally while the error is being fixed.

## Confirm

The time since the last check stays below the interval of the target:

```promql
min by (target) (time() - srm_last_check_timestamp_seconds)
```
