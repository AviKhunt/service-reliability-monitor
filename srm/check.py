"""One health check against one service."""

from __future__ import annotations

import asyncio
import socket
import ssl
import time
from dataclasses import dataclass
from typing import Literal, get_args

import httpx

from srm.config import Target

Result = Literal["ok", "status", "content", "timeout", "dns", "tls", "connection"]
RESULTS: tuple[Result, ...] = get_args(Result)

# Only the start of a page is searched for expect_text.
MAX_BODY_BYTES = 64 * 1024


@dataclass(frozen=True, slots=True)
class Sample:
    """The outcome of one check."""

    target: str
    at: float  # Unix time when the check started
    result: Result
    latency_ms: float | None  # time to the response headers, None when nothing came back

    @property
    def ok(self) -> bool:
        return self.result == "ok"


def new_client() -> httpx.AsyncClient:
    """A client that opens a new connection for every check.

    Reusing a connection would hide DNS, TLS and connection problems, and behind a
    Kubernetes Service it would keep checking the same pod.

    The client has no timeouts of its own. httpx limits each phase separately, so a
    server sending one byte at a time could hold a check open forever. check() sets
    one deadline for the whole request instead.
    """
    return httpx.AsyncClient(
        headers={"User-Agent": "srm-check/1.0"},
        limits=httpx.Limits(max_keepalive_connections=0),
        timeout=None,  # noqa: S113 - see above
        follow_redirects=False,
    )


async def check(client: httpx.AsyncClient, target: Target) -> Sample:
    """Send one request and describe what happened. Network failures never raise."""
    at = time.time()
    started = time.perf_counter()
    latency_ms: float | None = None
    result: Result
    try:
        async with (
            asyncio.timeout(target.timeout_seconds),
            client.stream("GET", str(target.url)) as response,
        ):
            latency_ms = (time.perf_counter() - started) * 1000
            result = await _judge(target, response)
    except TimeoutError:
        result = "timeout"
    except httpx.RequestError as error:
        result = _why_it_failed(error)
    return Sample(target=target.name, at=at, result=result, latency_ms=latency_ms)


async def _judge(target: Target, response: httpx.Response) -> Result:
    if response.status_code != target.expect_status:
        return "status"
    if target.expect_text is None:
        return "ok"
    body = b""
    async for chunk in response.aiter_bytes():
        body += chunk
        if len(body) >= MAX_BODY_BYTES:
            break
    return "ok" if target.expect_text.encode() in body[:MAX_BODY_BYTES] else "content"


def _why_it_failed(error: BaseException) -> Result:
    """httpx reports DNS, TLS and refused connections alike; the cause tells them apart."""
    cause: BaseException | None = error
    while cause is not None:
        if isinstance(cause, socket.gaierror):
            return "dns"
        if isinstance(cause, ssl.SSLError):
            return "tls"
        cause = cause.__cause__ or cause.__context__
    return "connection"
