"""The public website on Vercel: the same app, without a loop of its own.

Vercel only runs code while it answers a request, so nothing can check in the background
there. GitHub Actions collects the history and this app checks "right now" on request.
"""

from __future__ import annotations

from pathlib import Path

from srm.app import create_app
from srm.config import load_targets
from srm.snapshot import SnapshotHistory

HISTORY_URL = (
    "https://raw.githubusercontent.com/AviKhunt/service-reliability-monitor/data/history.json"
)

_targets = load_targets(Path(__file__).resolve().parent.parent / "config" / "targets.yaml")

app = create_app(
    targets=_targets,
    history=SnapshotHistory(_targets, HISTORY_URL),
    # Vercel's network answers repeat visits for 30 seconds without running the app.
    status_cache="public, max-age=0, s-maxage=30, stale-while-revalidate=60",
)
