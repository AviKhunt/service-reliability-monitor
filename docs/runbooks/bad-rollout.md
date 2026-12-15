# Bad rollout

**Sign:** `kubectl rollout status` does not finish, or reports `exceeded its progress deadline`.

The new version does not become ready. The old replicas keep running and visitors do not notice, because an old pod is only removed once a new one works. There is time to look before acting.

## Find the cause

```bash
k rollout status deployment/srm --timeout=5s
k get pods -l app=srm
```

Three old pods are ready and one new pod is not. Read the log of the new one:

```bash
k logs <name of the new pod>
```

A mistake in the targets file is named in the last lines.

## Fix it

```bash
k rollout undo deployment/srm
```

Then correct the mistake in the repository and deploy again. Without that step the next `make deploy` brings the broken version back.

## Confirm

```bash
k rollout status deployment/srm
k rollout history deployment/srm
```
