# Service Reliability Monitor

A Python service that checks other services around the clock. It records how fast they answer and how often they fail, and it raises an alert when something breaks. It keeps working when parts of itself are lost.

**Live website:** https://service-reliability-monitor.vercel.app

![A harbor at night with six ships, one for each service, and a lighthouse that shines on one of them](docs/images/harbor.png)

*Every ship is a service. The faster it answers, the closer it lies to shore. Its signal flag says whether it is healthy.*

## What it does

- Checks each service on its own schedule and tells the reasons for a failure apart, such as a timeout, a DNS problem or a wrong status code.
- Runs as three replicas on Kubernetes behind one load balanced address.
- Sends latency and availability to Prometheus, with tested alert rules and a Grafana dashboard.
- Compares each service with an availability goal and shows how much of the error budget is left.
- Has a [runbook](docs/runbooks/README.md) for every alert, and [eight failure drills](docs/failure-drills.md) that measure how the cluster recovers.
- Lets visitors of the website break a model of the cluster, which recovers as fast as the real one did.

![Two piers with three containers. One container falls into the water and a crane named Kubernetes brings a new one](docs/images/playground.png)

## How it fits together

```mermaid
flowchart LR
  visitor([Visitor]) --> service{{Service<br/>load balancing}}
  subgraph cluster [Kubernetes]
    service --> replica1[Replica 1]
    service --> replica2[Replica 2]
    service --> replica3[Replica 3]
    replica1 & replica2 & replica3 -- metrics --> prometheus[(Prometheus<br/>history and alerts)]
    prometheus --> grafana[Grafana]
  end
  replica1 & replica2 & replica3 -- checks --> services[Checked services]
```

Every replica checks every service and stores nothing. Prometheus collects the results of all three. A service only counts as down when most replicas agree, so one replica with a network problem does not cause a false alarm.

The website runs the same code on Vercel. Vercel only runs code while it answers a request, so a GitHub Actions job records one sample every 15 minutes. When someone opens the page, it also checks every service at that moment.

The reasons behind these choices are in the [design notes](docs/design.md).

## Try it

You need Docker.

```bash
docker compose up --build
```

| Address | What you see |
|---|---|
| http://localhost:8080 | The dashboard of the monitor |
| http://localhost:3000 | Grafana |
| http://localhost:9090 | Prometheus |

To see it react, stop one of the two demo services and wait half a minute:

```bash
docker compose stop orders-api
```

### On Kubernetes

You also need [kind](https://kind.sigs.k8s.io), kubectl and Python 3.12 or newer. Stop Docker Compose first, because both use the same addresses.

```bash
make install      # Python environment for the drills and tests
make cluster-up   # three node cluster in Docker, then deploy
make balance      # send 300 requests and count which replica answered
make drills       # break the cluster in eight ways, takes about 10 minutes
make cluster-down # delete the cluster
```

![The Grafana dashboard during a failure drill](docs/images/grafana.png)

## Tests

```bash
make test
```

This runs the linter, the Python tests, the tests for the alert rules and the tests for the model on the website. The last ones need Node.js 22 or newer. The Python tests use real local servers that answer badly on purpose, such as one that sends a single byte at a time.

CI also deploys everything to a real three node cluster. It deletes a replica while requests keep coming, and it takes a service down to see that the alert fires.

## Limits

- Kubernetes runs on a local cluster and in CI. The public website does not run on Kubernetes.
- Losing a whole node is visible to visitors until Kubernetes notices it. The [drill report](docs/failure-drills.md#what-is-still-weak) has the numbers.
- There is only one Prometheus. While it is down nothing is recorded and no alert can fire.
- The website takes one sample every 15 minutes, so it can miss a short outage. GitHub sometimes starts a run late, which shows up as a gap.
- GitHub switches off scheduled jobs when a repository has no activity for 60 days. The history then stops until the job is enabled again on the Actions page.

## Where things are

| Folder | Content |
|---|---|
| [`srm`](srm) | The service and its dashboard |
| [`config`](config) | The services to check |
| [`k8s`](k8s) | Kubernetes manifests |
| [`monitoring`](monitoring) | Prometheus rules and the Grafana dashboard, shared by Compose and Kubernetes |
| [`drills`](drills) | The failure drills |
| [`docs`](docs) | Design notes, drill report and runbooks |
