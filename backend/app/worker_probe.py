"""Optional queue readiness for the API, on a Railway private port only."""

import asyncio
from collections.abc import Awaitable, Callable
from contextlib import nullcontext
from dataclasses import dataclass
import os
import socket
from time import monotonic

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware
import uvicorn

from app import main


@dataclass
class QueueReadiness:
    deadline: float = 0

    def success(self, next_check_seconds: int) -> None:
        # Allow the next Supabase request its normal HTTP timeout.
        self.deadline = monotonic() + next_check_seconds + 30

    def invalidate(self) -> None:
        self.deadline = 0

    def is_ready(self) -> bool:
        return self.deadline > 0 and monotonic() < self.deadline


def probe_app(state: QueueReadiness) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)
    if domain := os.getenv("RAILWAY_PRIVATE_DOMAIN"):
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=[domain], www_redirect=False)

    @app.get("/ready")
    async def ready() -> JSONResponse:
        headers = {"Cache-Control": "no-store"}
        if not state.is_ready():
            return JSONResponse({"ready": False}, status_code=503, headers=headers)
        return JSONResponse(
            {"ready": True, "provider": main.AI_PROVIDER, "version": main.ANALYSIS_VERSION},
            headers=headers,
        )

    return app


class _ProbeServer(uvicorn.Server):
    # The worker owns process signals and the event loop.
    def capture_signals(self):
        return nullcontext()


async def run_with_probe(queue: Callable[[QueueReadiness], Awaitable[None]]) -> None:
    state = QueueReadiness()
    port = os.getenv("WORKER_PROBE_PORT", "").strip()
    if not port:
        await queue(state)
        return
    if not port.isdecimal() or not 1 <= int(port) <= 65535:
        raise RuntimeError("Invalid WORKER_PROBE_PORT.")

    # Bind before launching the consumer. A bad port must not claim and then
    # abandon a real job. Railway private DNS can return both A and AAAA records.
    with socket.create_server(
        ("::", int(port)), family=socket.AF_INET6, dualstack_ipv6=socket.has_dualstack_ipv6()
    ) as sock:
        await _supervise(queue, state, sock)


async def _supervise(
    queue: Callable[[QueueReadiness], Awaitable[None]], state: QueueReadiness, sock: socket.socket
) -> None:
    server = _ProbeServer(uvicorn.Config(
        probe_app(state), access_log=False, log_config=None,
        lifespan="off", proxy_headers=False, server_header=False, timeout_graceful_shutdown=2,
    ))
    listener = asyncio.create_task(server.serve(sockets=[sock]))
    consumer = asyncio.create_task(queue(state))
    try:
        done, _ = await asyncio.wait({listener, consumer}, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
        raise RuntimeError("Worker or readiness server stopped unexpectedly.")
    finally:
        state.invalidate()
        server.should_exit = True
        consumer.cancel()
        await asyncio.gather(consumer, listener, return_exceptions=True)
