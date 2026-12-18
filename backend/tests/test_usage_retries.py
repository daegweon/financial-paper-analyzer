"""Claim retries are billable calls; duplicate deliveries of one call are not."""
import asyncio
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from fastapi import HTTPException

from app import main, worker


JOB_ID = "44444444-4444-4444-8444-444444444444"


def test_worker_passes_the_database_claim_number(monkeypatch):
    process = AsyncMock()
    monkeypatch.setattr(worker, "_process_analysis_job", process)
    monkeypatch.setattr(worker, "SERVICE_ROLE_KEY", "sb_secret_test")
    monkeypatch.setattr(worker, "schedule_retry", AsyncMock(return_value=False))
    job = {"id": JOB_ID, "paper_id": "paper", "user_id": "owner", "attempts": 3}
    asyncio.run(worker.process_job(AsyncMock(), job))
    process.assert_awaited_once_with("paper", JOB_ID, "owner", "sb_secret_test", claim_attempt=3)


@pytest.fixture
def ledger_client(monkeypatch):
    client = MagicMock()
    client.__aenter__.return_value = client
    client.get = AsyncMock(return_value=httpx.Response(200, json=[]))
    client.post = AsyncMock(return_value=httpx.Response(201))
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kwargs: client)
    monkeypatch.setattr(main, "SERVICE_ROLE_KEY", "sb_secret_test")
    monkeypatch.setattr(main, "SUPABASE_URL", "https://synthetic.supabase.test")
    return client


def test_reclaimed_job_keeps_its_own_provider_usage(monkeypatch, ledger_client):
    monkeypatch.setattr(main, "_patch_owned_row", AsyncMock())
    checkpoint = {"page_count": 1, "pages": [{"page": 1, "text": "fixture"}]}
    monkeypatch.setattr(main, "_get_job_checkpoint", AsyncMock(side_effect=[checkpoint, None] * 2))

    async def failed_inference(*args, **kwargs):
        # A failed model call, its redelivery, then a second call in this claim.
        for index in (1, 1, 2):
            await main._persist_ai_usage_event(
                provider="gemini", model="gemini-test", outcome="http_error",
                http_status=503, attempt_index=index, latency_ms=5,
            )
        raise HTTPException(status_code=503, detail="synthetic failure")

    monkeypatch.setattr(main, "llm_result", failed_inference)
    args = ("paper", JOB_ID, "owner", "sb_secret_test")

    async def exercise():
        previous = main._AI_USAGE_CONTEXT.get()
        await main._process_analysis_job(*args)
        await main._process_analysis_job(*args, claim_attempt=2)
        assert main._AI_USAGE_CONTEXT.get() is previous

    asyncio.run(exercise())
    writes = ledger_client.post.await_args_list
    assert len(writes) == 6
    for write in writes:
        assert write.args[0].endswith("/rest/v1/ai_usage_events")
        assert write.kwargs["params"] == {"on_conflict": "idempotency_key"}
        assert write.kwargs["headers"]["Prefer"] == "resolution=ignore-duplicates,return=minimal"
        assert write.kwargs["json"]["analysis_job_id"] == JOB_ID
    keys = [write.kwargs["json"]["idempotency_key"] for write in writes]
    assert keys[0] == f"{JOB_ID}:gemini:gemini-test:1"
    assert keys[0] == keys[1] and keys[3] == keys[4]
    assert len(set(keys)) == 4
    assert [write.kwargs["json"]["attempt_index"] for write in writes] == [1, 1, 2] * 2


def test_retry_key_fits_ledger_with_maximum_column_lengths(ledger_client):
    max_integer = 2**31 - 1
    token = main._AI_USAGE_CONTEXT.set({
        "user_id": "owner", "paper_id": "paper", "analysis_job_id": JOB_ID,
        "claim_attempt": max_integer,
    })
    try:
        asyncio.run(main._persist_ai_usage_event(
            provider="p" * 64, model="m" * 128, outcome="transport_error",
            attempt_index=max_integer, latency_ms=1,
        ))
    finally:
        main._AI_USAGE_CONTEXT.reset(token)
    key = ledger_client.post.await_args.kwargs["json"]["idempotency_key"]
    assert 16 <= len(key) <= 256
