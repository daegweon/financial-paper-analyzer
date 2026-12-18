"""API reachability, queued work and accepting new jobs are independent signals."""
import httpx
import pytest
from fastapi.testclient import TestClient

from app import main


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setattr(main, "AI_PROVIDER", "gemini")
    monkeypatch.setattr(main, "SUPABASE_URL", "https://mock.supabase.test")
    monkeypatch.setattr(main, "SUPABASE_KEY", "mock_publishable")
    monkeypatch.setattr(main, "SERVICE_ROLE_KEY", "sb_secret_example")
    monkeypatch.setattr(main, "GEMINI_API_KEY", "")
    monkeypatch.setattr(main, "WORKER_PROBE_REQUIRED", True)
    return TestClient(main.app)


def test_no_secret_never_attempts_probe_or_disables_api(api, monkeypatch):
    monkeypatch.setattr(main, "SERVICE_ROLE_KEY", "")
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kw: pytest.fail("unexpected request"))
    data = api.get("/health").json()
    assert data["status"] == "ok" and data["analysis_ready"] is False
    assert data["analysis_mode"] == "paused"
    assert data["queue_write_mode"] == "unavailable"


def test_provider_key_is_required_in_standalone_mode(api, monkeypatch):
    monkeypatch.setattr(main, "WORKER_PROBE_REQUIRED", False)
    assert api.get("/health").json()["analysis_ready"] is False
    monkeypatch.setattr(main, "GEMINI_API_KEY", "example-credential")
    r = api.get("/health")
    assert r.json()["analysis_ready"] is True
    assert "example-credential" not in r.text


@pytest.mark.parametrize("mode", ["ok", "malformed", "version", "provider", "unready", "503", "redirect", "timeout"])
def test_worker_check_uses_no_credentials_and_fails_closed(api, monkeypatch, mode):
    seen = []
    def probe(request):
        seen.append(str(request.url))
        assert not {"authorization", "apikey", "x-goog-api-key", "cookie"}.intersection(request.headers)
        if mode == "timeout":
            raise httpx.ReadTimeout("unavailable", request=request)
        if mode == "redirect":
            return httpx.Response(307, headers={"location": "https://example.org/"})
        if mode == "malformed":
            return httpx.Response(200, content=b"oops")
        return httpx.Response(503 if mode == "503" else 200, json={
            "ready": mode != "unready",
            "provider": "openai" if mode == "provider" else "gemini",
            "version": "old" if mode == "version" else main.ANALYSIS_VERSION,
        })
    http_client = httpx.AsyncClient
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kw: http_client(transport=httpx.MockTransport(probe), **kw))
    res = api.get("/health")
    assert seen == [main.WORKER_PROBE]
    assert res.status_code == 200 and res.json()["status"] == "ok"
    assert res.json()["analysis_ready"] is (mode == "ok")
    assert res.json()["analysis_mode"] == ("ai" if mode == "ok" else "paused")
    assert "sb_secret_example" not in res.text and "railway.internal" not in res.text
