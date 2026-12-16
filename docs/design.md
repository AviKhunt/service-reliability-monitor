# Design notes

This page explains the decisions that are not obvious from the code.

## Prometheus owns the history

The first idea was that every replica keeps its own history. That breaks behind a load balancer. Each refresh of the dashboard can reach a different replica, so the numbers would jump around. A replica that just restarted would show an empty chart.

Instead the replicas store nothing. Prometheus reads the results of all three and keeps them. The dashboard asks Prometheus, so every replica gives the same answer and any of them can be lost.

The dashboard code only knows two questions, "how is it now" and "how was it". Three sources can answer them:

| Source | Used for | File |
|---|---|---|
| Prometheus | Kubernetes and Docker Compose | [`srm/prometheus.py`](../srm/prometheus.py) |
| A JSON file | The public website | [`srm/snapshot.py`](../srm/snapshot.py) |
| Memory | Running it alone with `make run` | [`srm/history.py`](../srm/history.py) |

## Every replica checks every service

The other option was to elect one leader that does all the checks. Checking three times costs more traffic, but it needs no election and it gives a majority vote. A service only counts as down when most replicas cannot reach it.

The same idea applies to the numbers. Availability and the error budget use what the middle one of the three replicas saw. The first version added up the checks of all replicas, and the drills showed the mistake. One replica lost its network for a moment, and two healthy public services were charged for it. A service that really fails now and then does so for all replicas, so it is still noticed.

The vote is taken once per minute among the replicas that are running at that moment. Longer time ranges average those minutes.

It also means that more replicas do not share the work. They only add checks. That is why there are always 3 replicas and no autoscaler.

## The health checks only look inward

Kubernetes restarts a replica when `/healthz` fails. If that check failed because a monitored service or Prometheus is down, one outage somewhere else would restart every replica at the same time.

So `/healthz` answers one question: is this process still doing its checks? A target that is down is a normal result. A check that stopped running is a fault.

A check that crashes because of a bug is not recorded as a failure of the target. It is logged and left out. After three missed rounds the replica reports itself as stalled and is restarted.

## One deadline for each check

The HTTP library has separate limits for connecting, sending and reading. A server that sends one byte per second stays within all of them and could hold a check open forever. Each check therefore has one deadline for everything.

Each check also opens a new connection. A reused connection would hide an expired certificate or a broken DNS entry. Behind a Kubernetes Service it would also keep talking to the same pod.

## No data is not an outage

Time without checks stays empty in the chart and is left out of the availability. A run that starts late or not at all must not look like a failure of the checked service.

An outage ends when a check passes again. A gap without checks does not end it, because nothing showed that the service had recovered. Dips shorter than 30 seconds show in the chart but are not listed as outages. The alert uses the same limit.

## Percentages are rounded down

99.996% is shown as 99.99%. Rounding it to 100% would claim that nothing failed when something did.

## Alerts follow the error budget

`TargetDown` catches a full outage. It cannot catch a service that fails one request in twenty, so two more alerts watch how fast the error budget is used up. Each looks at a long and a short time range. The long one proves that the problem is real. The short one makes the alert stop soon after the problem does.

The limits for each service live in the targets file. The monitor exports them as metrics and the alert rules read them from there, so no limit is written down twice.

## Counters start at zero

Prometheus measures how much a counter grew. It cannot do that when a counter appears for the first time with the value 1, so the first failure of each kind would be lost. The monitor creates every counter with the value 0 when it starts.

## Visitors cannot add their own URLs

A public page that checks any address would let strangers send requests from this server, including to addresses that only the server can reach. The list of services is a file in this repository.

The live check on the website is shared between all visitors for 30 seconds. More visitors never mean more requests to the checked services.

## Vercel keeps the history of the website

A scheduled job on GitHub Actions recorded the history at first. It worked when it was started by hand, but GitHub never started it by itself in this new repository, and gave no reason.

Now a schedule on Vercel runs [`srm/recorder.py`](../srm/recorder.py) twice an hour. It is a private function without an address, so nobody else can start it and there is no password to keep. It adds one sample per service to a JSON file in Vercel's file storage. If it cannot read that file, it stops instead of starting over, so a short problem never costs the history.

The free plan allows 2,000 saves per month. Twice an hour needs about 1,500.

## The harbor on the website is a model

Visitors cannot break the real cluster, because it only runs on a local machine and in CI. The website has a small simulation instead. It sends 10 requests per second to three containers and uses the times that the [drills](failure-drills.md) measured.

A model can drift away from the real system without anyone noticing. The tests therefore repeat each failure with different random numbers and compare the recovery time and the lost requests with the recorded drills.

## Every version of the page has its own address

The page loads about a dozen small scripts. A browser that keeps an old one and fetches the rest new can end up with a page that does not start. That happened once while I was building it.

So the files are served from a folder that is named after a fingerprint of their content. A page only asks for files from its own folder, and browsers may keep them forever.

## Not included

- **Paging.** Alerts appear in Prometheus. Nobody is on call for this project, so there is no Alertmanager.
- **A public Kubernetes cluster.** It costs money every month. The cluster runs locally and in CI, and the website runs on Vercel.
- **Accounts and permissions.** Nothing can be changed through the dashboard.
