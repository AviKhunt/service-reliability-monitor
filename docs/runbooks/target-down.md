# Target down

**Alert:** `TargetDown`, severity page.

Most replicas have not been able to reach a service for 30 seconds. A single replica with a network problem does not cause this alert.

## Find the cause

Ask Prometheus why the checks fail. Replace `orders-api` with the target from the alert.

```promql
sum by (result) (increase(srm_checks_total{target="orders-api", result!="ok"}[5m])) > 0
```

| Result | What it means | Look at |
|---|---|---|
| `connection` | Nothing accepts the connection | Are there any ready pods? |
| `dns` | The name does not exist | Was the Service renamed or deleted? |
| `timeout` | No answer in time | Is the service overloaded or stuck? |
| `status` | It answers with the wrong status code | The logs of the service |
| `content` | The expected text is missing | Is another page being served? |
| `tls` | The certificate was not accepted | Has it expired? |

If several targets fail at the same moment, the problem is most likely on this side. Check the nodes and the network first.

For a service in the cluster:

```bash
k get deployment,pods,endpointslices -l app=orders-api
k logs deployment/orders-api --tail=50
```

For a public service, try it from another network and read the status page of the provider.

## Fix it

No pods are running:

```bash
k scale deployment/orders-api --replicas=1
```

It broke after a release:

```bash
k rollout undo deployment/orders-api
```

## Confirm

The alert clears about 15 seconds after the checks pass again. The dashboard then lists the outage with its start and end.
