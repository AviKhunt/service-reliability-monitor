# Target slow

**Alert:** `TargetSlow`, severity ticket.

Half of the checks take longer than the limit of this target. The service still answers, so it does not count as down.

## Find the cause

First see whether it is one service or all of them.

```promql
histogram_quantile(0.5, sum by (target, le) (rate(srm_check_latency_seconds_bucket[2m])))
```

If every target became slow at the same time, the cause is most likely here and not there. Look at the nodes:

```bash
kubectl --context kind-srm describe nodes | grep -A8 "Allocated resources"
```

If it is only one target, compare what each replica sees. One slow replica points to its node.

```promql
srm_target_latency_seconds{target="orders-api"}
```

## Fix it

Add capacity if the service is busy:

```bash
k scale deployment/orders-api --replicas=2
```

Go back one version if it started with a release:

```bash
k rollout undo deployment/orders-api
```

If the service is fine and the limit is simply too strict, change `slow_ms` in `config/targets.cluster.yaml` and run `make deploy`.

## Confirm

The alert looks at the last 2 minutes, so it clears one to two minutes after the service is fast again.
