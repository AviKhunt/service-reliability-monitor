# Monitor down

**Alert:** `MonitorDown`, severity page.

Prometheus cannot reach a single replica. Nothing is being checked, so the absence of other alerts means nothing right now.

## Find the cause

```bash
k get pods -l app=srm
k get events --sort-by=.lastTimestamp | tail -20
```

| What you see | What it means |
|---|---|
| No pods at all | The deployment is gone or scaled to 0 |
| `CrashLoopBackOff` | It cannot start. Read `k logs deployment/srm --previous`. |
| `ErrImagePull` or `ImagePullBackOff` | The image is not on the nodes |
| Pods are `Running` and ready | The pods are fine, and Prometheus cannot find or reach them |

In the last case open http://localhost:9090/targets and read the error next to each target.

## Fix it

```bash
k scale deployment/srm --replicas=3                    # scaled to 0
k rollout undo deployment/srm                          # broken version
kind load docker-image srm:local --name srm            # missing image
kubectl --context kind-srm apply --kustomize k8s       # something was deleted
```

## Confirm

```bash
k rollout status deployment/srm
make balance
```

Three different replicas answer.
