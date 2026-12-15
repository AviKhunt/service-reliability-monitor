"""The web app: dashboard, JSON API, health endpoints and metrics."""

from __future__ import annotations

import asyncio
import contextlib
import os
import socket
from collections.abc import AsyncIterator, Sequence

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, JSONResponse
from prometheus_client import CONTENT_TYPE_LATEST

from srm.assets import STATIC, VersionedFiles
from srm.config import Target
from srm.history import WINDOWS, History, HistoryUnavailable
from srm.loop import CheckLoop
from srm.metrics import Metrics
from srm.status import Status, build_status

SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
}


def create_app(
    *,
    targets: Sequence[Target],
    history: History,
    loop: CheckLoop | None = None,
    metrics: Metrics | None = None,
    status_cache: str = "no-store",
) -> FastAPI:
    """Build the app. The public website has no loop and no metrics of its own."""
    # In Kubernetes the host name is the pod name.
    region = os.environ.get("VERCEL_REGION")
    served_by = f"Vercel ({region})" if region else socket.gethostname()
    files = VersionedFiles(STATIC)
    page = files.page()

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        running = asyncio.create_task(loop.run()) if loop else None
        yield
        if running:
            running.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await running

    # FastAPI's own documentation pages load scripts from another site, which the content
    # security policy forbids. /openapi.json is still there.
    app = FastAPI(
        title="Service Reliability Monitor", lifespan=lifespan, docs_url=None, redoc_url=None
    )

    @app.middleware("http")
    async def add_headers_and_count(request: Request, call_next) -> Response:
        response = await call_next(request)
        response.headers["X-Served-By"] = served_by
        for name, value in SECURITY_HEADERS.items():
            response.headers.setdefault(name, value)
        if metrics:
            # The route's own path, so made-up URLs cannot create endless label values.
            route = request.scope.get("route")
            metrics.record_request(getattr(route, "path", "other"), response.status_code)
        return response

    @app.get("/", include_in_schema=False)
    async def dashboard() -> HTMLResponse:
        return HTMLResponse(page, headers={"Cache-Control": "no-cache"})

    @app.get("/api/status")
    async def status(response: Response, window: str | None = None) -> Status:
        """Current state and history of every target."""
        chosen = window or history.windows[0]
        if chosen not in history.windows:
            raise HTTPException(422, f"window must be one of: {', '.join(history.windows)}")
        try:
            answer = await build_status(targets, history, WINDOWS[chosen], served_by)
        except HistoryUnavailable as error:
            raise HTTPException(503, str(error)) from error
        response.headers["Cache-Control"] = status_cache
        return answer

    @app.get("/healthz")
    async def healthz() -> Response:
        """Liveness: is this process still doing its job?

        Only looks inward. If a target or Prometheus being down failed this check, one
        outage elsewhere would restart every replica.
        """
        stalled = loop.stalled() if loop else []
        if stalled:
            return JSONResponse({"status": "stalled", "targets": stalled}, status_code=503)
        return JSONResponse({"status": "ok"})

    @app.get("/readyz")
    async def readyz() -> Response:
        """Readiness: has every target been checked once, so there is something to show?"""
        if loop and not loop.ready:
            return JSONResponse({"status": "first checks running"}, status_code=503)
        return JSONResponse({"status": "ready"})

    if metrics:

        @app.get("/metrics", include_in_schema=False)
        async def prometheus_metrics() -> Response:
            return Response(metrics.render(), media_type=CONTENT_TYPE_LATEST)

    app.mount("/static/{version}", files, name="static")
    return app
