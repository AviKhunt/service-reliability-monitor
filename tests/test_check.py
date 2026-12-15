"""Each way a service can fail must get its own label, against real sockets."""

from __future__ import annotations

import asyncio
import socket
import time

import pytest

from srm.check import MAX_BODY_BYTES, Sample, check, new_client
from tests.conftest import make_target, respond


async def run(url: str, **overrides: object) -> Sample:
    async with new_client() as client:
        return await check(client, make_target(url, **overrides))


async def test_healthy_service(serve):
    before = time.time()
    sample = await run(await serve(respond()))
    assert sample.result == "ok"
    assert sample.target == "demo"
    assert before <= sample.at <= time.time()


async def test_latency_is_the_time_to_the_response(serve):
    sample = await run(await serve(respond(delay=0.2)))
    assert 200 <= sample.latency_ms < 600


async def test_wrong_status_keeps_its_latency(serve):
    sample = await run(await serve(respond(status=500)))
    assert sample.result == "status"
    assert sample.latency_ms is not None


async def test_expected_status_can_be_something_other_than_200(serve):
    sample = await run(await serve(respond(status=401)), expect_status=401)
    assert sample.ok


async def test_redirect_is_not_followed(serve):
    assert (await run(await serve(respond(status=301)))).result == "status"


@pytest.mark.parametrize(
    ("body", "result"),
    [
        (b"all systems operational", "ok"),
        (b"maintenance page", "content"),
        (b"x" * MAX_BODY_BYTES + b"operational", "content"),  # past the part that is searched
    ],
)
async def test_expected_text(serve, body, result):
    url = await serve(respond(body=body))
    assert (await run(url, expect_text="operational")).result == result


async def test_slow_answer_times_out(serve):
    sample = await run(await serve(respond(delay=5)), timeout_seconds=0.2)
    assert sample.result == "timeout"
    assert sample.latency_ms is None


async def test_server_that_drips_bytes_cannot_hold_a_check_open(serve):
    async def drip(reader, writer):
        writer.write(b"HTTP/1.1 200 OK\r\nX-Slow: ")
        while True:
            writer.write(b"a")
            await writer.drain()
            await asyncio.sleep(0.02)

    started = time.perf_counter()
    sample = await run(await serve(drip), timeout_seconds=0.3)
    assert sample.result == "timeout"
    assert time.perf_counter() - started < 1


async def test_unknown_host():
    assert (await run("http://does-not-exist.invalid/")).result == "dns"


async def test_refused_connection():
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        port = free.getsockname()[1]
    assert (await run(f"http://127.0.0.1:{port}/")).result == "connection"


async def test_connection_dropped_without_an_answer(serve):
    async def hang_up(reader, writer):
        await reader.readuntil(b"\r\n\r\n")

    assert (await run(await serve(hang_up))).result == "connection"


async def test_broken_tls(serve):
    async def plain_text(reader, writer):
        writer.write(b"HTTP/1.1 400 Bad Request\r\n\r\n")  # what a non-TLS port says
        await writer.drain()

    url = await serve(plain_text)
    assert (await run(url.replace("http://", "https://"))).result == "tls"


@pytest.mark.parametrize("expect_text", [None, "hello"])  # the second one reads the whole body
async def test_every_check_opens_a_new_connection(serve, expect_text):
    connections = 0

    async def count(reader, writer):
        nonlocal connections
        connections += 1
        while True:
            await reader.readuntil(b"\r\n\r\n")
            writer.write(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello")  # keep-alive
            await writer.drain()

    target = make_target(await serve(count), expect_text=expect_text)
    async with new_client() as client:
        for _ in range(3):
            assert (await check(client, target)).ok
    assert connections == 3
