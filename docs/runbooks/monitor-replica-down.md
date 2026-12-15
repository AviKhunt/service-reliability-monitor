# Monitor replica down

**Alert:** `MonitorReplicaDown`, severity ticket.

Fewer than 3 replicas of the monitor have been running for 30 seconds. Checks continue. With only 1 replica left there is no majority vote, so a local network problem could look like an outage.

## Find the cause

```bash
k get pods -l app=srm -o wide
kubectl --context kind-srm get nodes
```

| What you see | What it means |
|---|---|
| A node is `NotReady` | The machine is lost. Kubernetes starts new pods on other nodes about 30 seconds after it notices. |
| A pod is `Pending` | No node has room. `k describe pod <name>` says why at the end. |
| A pod restarts again and again | Continue with [Monitor restarting](monitor-restarting.md). |

While a node is lost, Kubernetes keeps sending some visitors to it until it notices. In the drill this took 44 seconds, and up to two thirds of the requests failed in that time.

## Fix it

Kubernetes replaces the replicas by itself. If a local node was stopped, start it again:

```bash
docker start srm-worker2
```

**Do this after the node is back.** Kubernetes does not move running pods, so all 3 replicas can now be on one node. The next node failure could then take all of them. A restart spreads them out again without an interruption:

```bash
k rollout restart deployment/srm
```

## Confirm

Three pods are ready and they are on at least two nodes:

```bash
k get pods -l app=srm -o wide
```
