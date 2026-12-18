import asyncio
import logging

import pytest

import app.worker as worker


def test_worker_uses_new_supabase_secret_as_apikey_only(monkeypatch):
    monkeypatch.setattr(worker, "SERVICE_ROLE_KEY", "sb_secret_test")
    monkeypatch.setattr(worker, "SUPABASE_KEY", "sb_publishable_test")
    assert worker.headers() == {
        "apikey": "sb_secret_test",
        "Content-Type": "application/json",
    }


def test_worker_supports_legacy_service_role_jwt(monkeypatch):
    monkeypatch.setattr(worker, "SERVICE_ROLE_KEY", "legacy-service-role-jwt")
    monkeypatch.setattr(worker, "SUPABASE_KEY", "legacy-anon-key")
    assert worker.headers() == {
        "apikey": "legacy-anon-key",
        "Authorization": "Bearer legacy-service-role-jwt",
        "Content-Type": "application/json",
    }


def test_worker_rejects_missing_service_role_secret(monkeypatch):
    monkeypatch.setattr(worker, "SERVICE_ROLE_KEY", "")
    with __import__("pytest").raises(RuntimeError, match="SUPABASE_SERVICE_ROLE_KEY"):
        worker.headers()


def test_worker_rejects_legacy_key_without_publishable_key(monkeypatch):
    monkeypatch.setattr(worker, "SERVICE_ROLE_KEY", "legacy-service-role-jwt")
    monkeypatch.setattr(worker, "SUPABASE_KEY", "")
    with __import__("pytest").raises(RuntimeError, match="SUPABASE_PUBLISHABLE_KEY"):
        worker.headers()

def test_worker_accepts_new_secret_without_publishable_key(monkeypatch):
    monkeypatch.setattr(worker, "SERVICE_ROLE_KEY", "sb_secret_test")
    monkeypatch.setattr(worker, "SUPABASE_KEY", "")
    assert worker.headers() == {
        "apikey": "sb_secret_test",
        "Content-Type": "application/json",
    }


@pytest.fixture
def worker_config(monkeypatch):
    monkeypatch.setattr(worker, "SUPABASE_URL", "https://synthetic.supabase.test")
    monkeypatch.setattr(worker, "SERVICE_ROLE_KEY", "sb_secret_synthetic")
    monkeypatch.setattr(worker, "SUPABASE_KEY", "")
    monkeypatch.setattr(worker.main, "GEMINI_API_KEY", "synthetic-gemini")
    monkeypatch.setattr(worker.main, "OPENAI_API_KEY", "synthetic-openai")
    monkeypatch.setattr(worker.main, "GEMINI_MODEL", "synthetic-model")
    monkeypatch.setattr(worker.main, "OPENAI_MODEL", "synthetic-model")


@pytest.mark.parametrize("provider,missing,value", [
    ("gemini", "GEMINI_API_KEY", ""),
    ("gemini", "GEMINI_API_KEY", "  "),
    ("openai", "OPENAI_API_KEY", ""),
    ("gemini", "GEMINI_MODEL", ""),
    ("openai", "OPENAI_MODEL", "  "),
    ("typo", "GEMINI_API_KEY", ""),
])
def test_unconfigured_worker_never_claims_jobs(
    worker_config, monkeypatch, provider, missing, value
):
    monkeypatch.setattr(worker.main, "AI_PROVIDER", provider)
    monkeypatch.setattr(worker.main, missing, value)
    monkeypatch.setattr(worker, "claim", lambda _: pytest.fail("unexpected queue access"))
    with pytest.raises(RuntimeError, match="AI_PROVIDER") as failure:
        asyncio.run(worker.run())
    assert "synthetic" not in str(failure.value)


@pytest.mark.parametrize("provider", ["gemini", "openai", "extractive"])
def test_configured_worker_reports_connection_after_first_successful_poll(
    worker_config, monkeypatch, caplog, provider
):
    monkeypatch.setattr(worker.main, "AI_PROVIDER", provider)
    if provider == "extractive":
        monkeypatch.setattr(worker.main, "GEMINI_API_KEY", "")
        monkeypatch.setattr(worker.main, "OPENAI_API_KEY", "")
    caplog.set_level(logging.INFO, logger=worker.log.name)
    connected_before_poll = []

    async def poll(_):
        connected_before_poll.append("Worker queue connected" in caplog.text)
        if len(connected_before_poll) == 1:
            raise ConnectionError("synthetic queue unavailable")
        if len(connected_before_poll) > 3:
            raise asyncio.CancelledError
        return None

    monkeypatch.setattr(worker, "claim", poll)
    monkeypatch.setattr(worker, "POLL_SECONDS", 0)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(worker.run())
    assert connected_before_poll == [False, False, True, True]
    assert caplog.text.count(f"Worker queue connected provider={provider}") == 1
    assert "sb_secret_synthetic" not in caplog.text
