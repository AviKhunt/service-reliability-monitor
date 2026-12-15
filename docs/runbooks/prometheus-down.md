# Prometheus down

**Sign:** the dashboard says that there is no data to show, and `/api/status` answers with 503.

The replicas keep checking, but nobody records the results. **No alert can fire while Prometheus is down**, and that includes an alert about this. On a real system something outside the cluster has to watch Prometheus.

## Find the cause

```bash
k get pods -l app=prometheus -o wide
k logs deployment/prometheus --tail=50
```

| What you see | What it means |
|---|---|
| `error loading config` in the log | The last change to the configuration is invalid |
| `no space left on device` in the log | The volume is full |
| The pod is `Pending` and its node is `NotReady` | Its data is on the lost node, so it has to wait for that node |

## Fix it

Invalid configuration. `make rules` shows the mistake. Correct it and run `make deploy`.

Full volume. Lower `--storage.tsdb.retention.size` in `monitoring/prometheus.yaml` and run `make deploy`.

Lost node. Bring the node back:

```bash
docker start srm-worker
```

## Confirm

The dashboard shows data again, including the time before the failure. The time without Prometheus stays empty.
