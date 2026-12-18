"""Mocked consumer retries and one-shot metadata checks. No remote calls."""
import asyncio
import logging
from unittest.mock import AsyncMock

import httpx
import pytest

from app import main, worker, worker_probe


@pytest.fixture
def configured(monkeypatch, caplog):
    caplog.set_level(logging.INFO, logger=worker.log.name)
    monkeypatch.setattr(worker, "SUPABASE_URL", "https://mock.invalid")
    monkeypatch.setattr(worker, "SERVICE_ROLE_KEY", "sb_secret_synthetic")
    monkeypatch.setattr(main, "GEMINI_API_KEY", "synthetic-key")
    monkeypatch.setattr(main, "GEMINI_MODEL", "mock-primary")
    monkeypatch.setattr(main, "GEMINI_FALLBACK_MODEL", "mock-fallback")
    monkeypatch.setattr(main, "AI_PROVIDER", "gemini")
    monkeypatch.setenv("WORKER_PROBE_PORT", "8081")


def test_queue_backoff_caps_and_resets_immediately_on_recovery(configured, monkeypatch, caplog):
    request = httpx.Request("POST", "https://sensitive.invalid/private-path")
    failure = httpx.HTTPStatusError(
        "secret failure text", request=request, response=httpx.Response(401, request=request)
    )
    claim = AsyncMock(side_effect=[failure] * 7 + [None, None, failure, None, asyncio.CancelledError()])
    state = worker_probe.QueueReadiness()
    observed = []

    async def sleep(delay):
        observed.append((delay, state.is_ready()))

    monkeypatch.setattr(worker, "claim", claim)
    monkeypatch.setattr(worker, "POLL_SECONDS", 15)
    monkeypatch.setattr(worker.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(worker.consume(state))
    assert observed == [(delay, False) for delay in (15, 30, 60, 120, 240, 300, 300)] + [
        (15, True), (15, True), (15, False), (15, True)
    ]
    assert "status=401 retry_seconds=300" in caplog.text
    assert "sensitive.invalid" not in caplog.text and "secret failure text" not in caplog.text


@pytest.mark.parametrize("status,body,result", [
    (200, {"supportedGenerationMethods": ["generateContent"]}, "available"),
    (200, {"supportedGenerationMethods": ["countTokens"]}, "unsupported"),
    (200, {"supportedGenerationMethods": "generateContent"}, "invalid_response"),
    (200, None, "invalid_response"),
    (401, {}, "denied"),
    (403, {}, "denied"),
    (404, {}, "not_found"),
    (429, {}, "rate_limited"),
    (503, {}, "http_error"),
    (307, {}, "http_error"),
    (None, None, "timeout"),
])
def test_metadata_is_bounded_private_and_generation_free(configured, monkeypatch, caplog, status, body, result):
    seen = []

    def handle(request):
        seen.append(request)
        if status is None:
            raise httpx.ReadTimeout("sensitive model details", request=request)
        if status == 307:
            return httpx.Response(307, headers={"location": "https://redirect.invalid"})
        if not body:
            return httpx.Response(status, text="sensitive model details")
        return httpx.Response(status, json=body)

    client = httpx.AsyncClient
    monkeypatch.setattr(worker.httpx, "AsyncClient", lambda **kwargs: client(transport=httpx.MockTransport(handle), **kwargs))
    asyncio.run(worker._check_gemini_model("primary", main.GEMINI_MODEL))
    assert len(seen) == 1
    request = seen[0]
    assert request.method == "GET" and not request.content
    assert str(request.url) == "https://generativelanguage.googleapis.com/v1beta/models/mock-primary"
    assert request.headers["x-goog-api-key"] == main.GEMINI_API_KEY
    assert max(request.extensions["timeout"].values()) <= 3
    assert f"role=primary result={result} status={status}" in caplog.text
    for hidden in ("synthetic-key", "generativelanguage", "mock-primary", "sensitive model details"):
        assert hidden not in caplog.text


def test_model_checks_do_not_gate_queue_and_are_cancelled_at_shutdown(configured, monkeypatch):
    started = []
    cancelled = []
    both_started = asyncio.Event()

    async def observe(role, model):
        started.append((role, model))
        if len(started) == 2:
            both_started.set()
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.append(role)

    async def synthetic_probe(consumer):
        assert consumer is worker.consume
        await asyncio.wait_for(both_started.wait(), timeout=1)

    monkeypatch.setattr(worker, "_check_gemini_model", observe)
    monkeypatch.setattr(worker, "run_with_probe", synthetic_probe)
    asyncio.run(asyncio.wait_for(worker.run(), timeout=2))
    assert sorted(started) == [("fallback", "mock-fallback"), ("primary", "mock-primary")]
    assert sorted(cancelled) == ["fallback", "primary"]


@pytest.mark.parametrize("provider,port", [("extractive", "8081"), ("gemini", "")])
def test_no_diagnostics_without_gemini_probe(configured, monkeypatch, provider, port):
    monkeypatch.setattr(main, "AI_PROVIDER", provider)
    monkeypatch.setenv("WORKER_PROBE_PORT", port)
    monkeypatch.setattr(worker, "run_with_probe", AsyncMock())
    monkeypatch.setattr(worker, "_check_gemini_model", AsyncMock())
    asyncio.run(worker.run())
    worker._check_gemini_model.assert_not_called()
