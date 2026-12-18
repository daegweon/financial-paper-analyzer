"""Queue and heartbeat signals, without a real Supabase or Gemini request."""
import asyncio
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main, worker, worker_probe


DOMAIN = "papersignal-worker.railway.internal"
JOB = {"id": "job", "paper_id": "paper", "user_id": "user", "attempts": 1}


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setattr(worker, "SUPABASE_URL", "https://example.supabase.test")
    monkeypatch.setattr(worker, "SERVICE_ROLE_KEY", "sb_secret_synthetic")
    monkeypatch.setattr(worker, "SUPABASE_KEY", "sb_publishable_synthetic")
    monkeypatch.setattr(main, "AI_PROVIDER", "gemini")
    monkeypatch.setattr(main, "GEMINI_API_KEY", "synthetic-model-key")
    monkeypatch.setenv("RAILWAY_PRIVATE_DOMAIN", DOMAIN)
    monkeypatch.delenv("WORKER_PROBE_PORT", raising=False)


@pytest.mark.parametrize("setting", ["false", "", "1", "true", "typo"])
def test_railway_never_assumes_a_worker_is_ready_from_api_keys_alone(monkeypatch, setting):
    monkeypatch.setenv("RAILWAY_PROJECT_ID", "synthetic-project")
    monkeypatch.setenv("WORKER_PROBE_REQUIRED", setting)
    assert main._requires_worker_probe() is True


def test_probe_serves_minimal_private_state_and_expires(configured, monkeypatch):
    clock = [1000]
    monkeypatch.setattr(worker_probe, "monotonic", lambda: clock[0])
    state = worker_probe.QueueReadiness()
    client = TestClient(worker_probe.probe_app(state), base_url=f"http://{DOMAIN}:8081")
    assert client.get("/ready").status_code == 503
    state.success(15)
    response = client.get("/ready")
    assert response.json() == {"ready": True, "version": main.ANALYSIS_VERSION, "provider": "gemini"}
    assert response.headers["cache-control"] == "no-store"
    assert client.get("/ready", headers={"host": "other.example"}).status_code == 400
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404
    clock[0] += 46
    expired = client.get("/ready")
    assert expired.status_code == 503 and expired.json() == {"ready": False}


def test_consumer_first_connected_then_loses_and_recovers_queue(configured, monkeypatch, caplog):
    states = []
    state = worker_probe.QueueReadiness()
    monkeypatch.setattr(worker, "POLL_SECONDS", 0)

    async def next_claim(client):
        states.append(state.is_ready())
        if len(states) == 2:
            raise ValueError("sb_secret_synthetic must never appear in logs")
        if len(states) == 4:
            raise asyncio.CancelledError
        return None

    async def fake_probe(consume):
        await consume(state)

    monkeypatch.setattr(worker, "claim", next_claim)
    monkeypatch.setattr(worker, "run_with_probe", fake_probe)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(worker.run())
    assert states == [False, True, False, True]
    assert "sb_secret_synthetic" not in caplog.text


@pytest.mark.parametrize("response", [{"error": "database"}, None, [None], [{}], [JOB, JOB]])
def test_invalid_poll_response_never_counts_as_idle(configured, response):
    async def exercise():
        async with httpx.AsyncClient(transport=httpx.MockTransport(
            lambda req: httpx.Response(200, json=response) if response is not None else httpx.Response(200, text="null")
        )) as client:
            await worker.claim(client)
    with pytest.raises(ValueError, match="claim response"):
        asyncio.run(exercise())


@pytest.mark.parametrize("failure", [False, httpx.ConnectError("simulated")])
def test_renewal_refreshes_readiness_then_lost_lease_cancels_work(configured, monkeypatch, failure):
    monkeypatch.setattr(worker, "HEARTBEAT_SECONDS", 0)
    state = worker_probe.QueueReadiness()
    observed = []

    async def renew(client, job_id):
        observed.append(state.is_ready())
        if len(observed) == 1:
            return True
        if isinstance(failure, Exception):
            raise failure
        return failure

    async def work(*args, **kwargs):
        try:
            await asyncio.Event().wait()
        finally:
            observed.append(state.is_ready())

    monkeypatch.setattr(worker, "renew_lease", renew)
    monkeypatch.setattr(worker, "_process_analysis_job", work)
    scheduled = AsyncMock()
    monkeypatch.setattr(worker, "schedule_retry", scheduled)
    with pytest.raises((httpx.ConnectError, RuntimeError)):
        asyncio.run(asyncio.wait_for(worker.process_job(AsyncMock(), JOB, state), timeout=3))
    assert observed == [False, True, False]
    scheduled.assert_not_awaited()


@pytest.mark.parametrize("key_name,value", [
    ("SERVICE_ROLE_KEY", "sb_publishable_wrong"),
    ("SERVICE_ROLE_KEY", "${{shared.SUPABASE_SERVICE_ROLE_KEY}}"),
    ("GEMINI_API_KEY", "${{shared.GEMINI_API_KEY}}"),
    ("GEMINI_API_KEY", "bad header\ninvalid"),
])
def test_incomplete_secret_configuration_stops_before_claim(configured, monkeypatch, key_name, value):
    monkeypatch.setattr(main if key_name == "GEMINI_API_KEY" else worker, key_name, value)
    poll = AsyncMock()
    monkeypatch.setattr(worker, "claim", poll)
    with pytest.raises(RuntimeError) as exc:
        asyncio.run(worker.run())
    poll.assert_not_awaited()
    assert value not in str(exc.value)


@pytest.mark.parametrize("port", ["0", "-3", "true", "65536"])
def test_invalid_probe_port_never_starts_consumer(configured, monkeypatch, port):
    poll = AsyncMock()
    monkeypatch.setattr(worker, "consume", poll)
    monkeypatch.setenv("WORKER_PROBE_PORT", port)
    with pytest.raises(RuntimeError, match="WORKER_PROBE_PORT"):
        asyncio.run(worker.run())
    poll.assert_not_awaited()
