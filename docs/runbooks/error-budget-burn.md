# Error budget burn

**Alerts:** `ErrorBudgetBurnFast`, severity page. `ErrorBudgetBurnSlow`, severity ticket.

A goal of 99.5% allows 0.5% of all checks to fail. That allowance is the error budget. These alerts fire when it is being used up much faster than planned.

| Alert | Looks at | Fires at | A 30 day budget would last |
|---|---|---|---|
| Fast | The last hour and the last 5 minutes | 14.4 times the allowed rate | 2 days |
| Slow | The last 6 hours and the last 30 minutes | 6 times the allowed rate | 5 days |

## Find the cause

See how fast each target burns its budget. 1 is exactly the allowed rate.

```promql
target:srm_error_ratio:1h / on (target) target:srm_error_budget:ratio
```

If `TargetDown` is firing as well, continue with [Target down](target-down.md). If it is not, the service fails some of the time. That is harder to see, so check the reasons over a longer time:

```promql
sum by (result) (increase(srm_checks_total{target="orders-api", result!="ok"}[6h])) > 0
```

## Fix it

Fix the cause with [Target down](target-down.md). If the outage is already over there is nothing left to repair. The fast alert goes away about 5 minutes after the last failure, and the slow one after about 30 minutes.

If most of the budget for the month is gone, hold back risky changes to that service until it recovers.

## Confirm

The burn rate in Grafana drops below the red line.
