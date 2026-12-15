"""A small service to monitor, which can be made slow or broken for the failure drills.

DEMO_LATENCY_MS delays every answer, DEMO_STATUS changes the status code.
"""

from __future__ import annotations

import asyncio
import os

import uvicorn
from fastapi import FastAPI
from fastapi.responses import JSONResponse

LATENCY_SECONDS = float(os.environ.get("DEMO_LATENCY_MS", "20")) / 1000
STATUS = int(os.environ.get("DEMO_STATUS", "200"))

app = FastAPI(title="Demo service")


@app.get("/health")
async def health() -> JSONResponse:
    await asyncio.sleep(LATENCY_SECONDS)
    return JSONResponse({"status": "ok" if STATUS == 200 else "failing"}, status_code=STATUS)


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000, access_log=False)  # noqa: S104
