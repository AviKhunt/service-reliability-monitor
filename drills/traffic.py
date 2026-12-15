"""A client that keeps asking for the dashboard page while something is being broken."""

from __future__ import annotations

import http.client
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

from drills.cluster import MONITOR_URL

REQUESTS_PER_SECOND = 10
TIMEOUT_SECONDS = 2


class Traffic:
    """Starts a request every 100 ms, each on a new connection and without any retry.

    The pace does not depend on the answers. A client that waited for a hanging request before
    sending the next one would make a bad failure look like a handful of errors.
    """

    def __init__(self) -> None:
        self._results: list[tuple[float, bool]] = []
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._send_until_stopped, daemon=True)

    def __enter__(self) -> Traffic:
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._thread.join()

    def since(self, start: float) -> tuple[int, int]:
        """Requests and failed requests that started after a point in time."""
        answers = [ok for at, ok in list(self._results) if at >= start]
        return len(answers), answers.count(False)

    def _send_until_stopped(self) -> None:
        with ThreadPoolExecutor(max_workers=REQUESTS_PER_SECOND * TIMEOUT_SECONDS * 2) as pool:
            next_start = time.monotonic()
            while not self._stop.is_set():
                pool.submit(self._request, time.monotonic())
                next_start += 1 / REQUESTS_PER_SECOND
                self._stop.wait(max(0, next_start - time.monotonic()))

    def _request(self, started: float) -> None:
        connection = http.client.HTTPConnection(
            urlsplit(MONITOR_URL).netloc, timeout=TIMEOUT_SECONDS
        )
        try:
            connection.request("GET", "/")
            response = connection.getresponse()
            response.read()
            ok = response.status == 200
        except (OSError, http.client.HTTPException):
            ok = False
        finally:
            connection.close()
        self._results.append((started, ok))
