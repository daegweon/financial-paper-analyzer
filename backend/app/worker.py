import asyncio
import logging
import os
import re
import socket
from typing import Any

import httpx

from app import main
from app.worker_probe import QueueReadiness, run_with_probe
from app.main import (
    SERVICE_ROLE_KEY,
    SUPABASE_KEY,
    SUPABASE_URL,
    _process_analysis_job,
)

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
log = logging.getLogger("papersignal.worker")
POLL_SECONDS = max(2, int(os.getenv("WORKER_POLL_SECONDS", "5")))
# Keep the renewal cadence inside the claim RPC's lease ceiling.
LEASE_SECONDS = min(3600, max(300, int(os.getenv("WORKER_LEASE_SECONDS", "1200"))))
HEARTBEAT_SECONDS = max(30, LEASE_SECONDS // 3)
WORKER_ID = os.getenv("WORKER_ID", socket.gethostname())
MAX_RETRY_SECONDS = 300


def headers() -> dict[str, str]:
    if not SERVICE_ROLE_KEY:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY is required.")
    if SERVICE_ROLE_KEY.startswith("sb_secret_"):
        # New Supabase secret keys are opaque API keys, never JWT bearer tokens.
        return {
            "apikey": SERVICE_ROLE_KEY,
            "Content-Type": "application/json",
        }
    if not SUPABASE_KEY:
        raise RuntimeError("SUPABASE_PUBLISHABLE_KEY is required for legacy service_role keys.")
    # Backward compatibility for the legacy JWT-based service_role key.
    return {
        "apikey": SUPABASE_KEY,
        "Authorization": "Bearer " + SERVICE_ROLE_KEY,
        "Content-Type": "application/json",
    }


async def claim(client: httpx.AsyncClient) -> dict[str, Any] | None:
    response = await client.post(
        SUPABASE_URL + "/rest/v1/rpc/claim_analysis_job",
        headers=headers(),
        json={"p_worker_id": WORKER_ID, "p_lease_seconds": LEASE_SECONDS},
    )
    response.raise_for_status()
    rows = response.json()
    if rows == []:
        return None
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
        raise ValueError("Unexpected claim response.")
    job = rows[0]
    if not all(job.get(key) for key in ("id", "paper_id", "user_id", "attempts")):
        raise ValueError("Incomplete claim response.")
    return job


async def renew_lease(client: httpx.AsyncClient, job_id: str) -> bool:
    response = await client.post(
        SUPABASE_URL + "/rest/v1/rpc/renew_analysis_job_lease",
        headers=headers(),
        json={
            "p_job_id": job_id,
            "p_worker_id": WORKER_ID,
            "p_lease_seconds": LEASE_SECONDS,
        },
    )
    response.raise_for_status()
    return response.json() is True


async def schedule_retry(client: httpx.AsyncClient, job_id: str) -> bool:
    response = await client.post(
        SUPABASE_URL + "/rest/v1/rpc/schedule_failed_analysis_job_retry",
        headers=headers(),
        json={"p_job_id": job_id, "p_worker_id": WORKER_ID},
    )
    response.raise_for_status()
    return response.json() is True


async def keep_lease(
    client: httpx.AsyncClient,
    job_id: str,
    readiness: QueueReadiness,
) -> None:
    while True:
        await asyncio.sleep(HEARTBEAT_SECONDS)
        try:
            renewed = await renew_lease(client, job_id)
        except Exception:
            readiness.invalidate()
            raise
        if not renewed:
            readiness.invalidate()
            raise RuntimeError("Worker lease was lost.")
        readiness.success(HEARTBEAT_SECONDS)


async def process_job(
    client: httpx.AsyncClient, job: dict[str, Any], readiness: QueueReadiness | None = None,
) -> None:
    job_id = str(job["id"])
    heartbeat = asyncio.create_task(keep_lease(client, job_id, readiness or QueueReadiness()))
    processing = asyncio.create_task(
        _process_analysis_job(
            str(job["paper_id"]),
            job_id,
            str(job["user_id"]),
            SERVICE_ROLE_KEY,
            claim_attempt=job["attempts"],
        )
    )
    try:
        done, _ = await asyncio.wait({processing, heartbeat}, return_when=asyncio.FIRST_COMPLETED)
        if heartbeat in done:
            heartbeat.result()
            raise RuntimeError("Worker heartbeat ended unexpectedly.")
        await processing
    finally:
        heartbeat.cancel()
        processing.cancel()
        await asyncio.gather(heartbeat, processing, return_exceptions=True)

    if await schedule_retry(client, job_id):
        log.warning("Failed job scheduled for retry job_id=%s", job_id)


def validate_worker_config() -> None:
    """Keep jobs unclaimed if the requested analysis mode cannot run."""
    if not SUPABASE_URL.strip() or not main.queue_key_configured(SERVICE_ROLE_KEY, SUPABASE_KEY):
        raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.")
    if not SERVICE_ROLE_KEY.startswith("sb_secret_") and not main.credential_configured(SUPABASE_KEY):
        raise RuntimeError("SUPABASE_PUBLISHABLE_KEY is required for legacy service_role keys.")
    if not main.provider_configured():
        raise RuntimeError("Check AI_PROVIDER and its API key and model before starting the worker.")


async def _check_gemini_model(role: str, model_name: str) -> None:
    """Observe model metadata only. Keys restricted to generation may deny GET."""
    status = None
    result = "invalid_model_name"
    if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", model_name):
        try:
            async with httpx.AsyncClient(timeout=3, follow_redirects=False, trust_env=False) as client:
                response = await asyncio.wait_for(client.get(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}",
                    headers={"x-goog-api-key": main.GEMINI_API_KEY},
                ), timeout=5)
            status = response.status_code
            if status == 200:
                body = response.json()
                methods = body.get("supportedGenerationMethods") if isinstance(body, dict) else None
                if not isinstance(methods, list):
                    result = "invalid_response"
                else:
                    result = "available" if "generateContent" in methods else "unsupported"
            else:
                result = {401: "denied", 403: "denied", 404: "not_found", 429: "rate_limited"}.get(status, "http_error")
        except (asyncio.TimeoutError, httpx.TimeoutException):
            result = "timeout"
        except ValueError:
            result = "invalid_response"
        except Exception:
            # Do not log provider messages, URLs, or response content.
            result = "unavailable"
    log.info("Gemini metadata role=%s result=%s status=%s", role, result, status)


async def run() -> None:
    validate_worker_config()
    diagnostics = []
    if main.AI_PROVIDER == "gemini" and os.getenv("WORKER_PROBE_PORT", "").strip():
        for role, model in (("primary", main.GEMINI_MODEL), ("fallback", main.GEMINI_FALLBACK_MODEL)):
            if model.strip():
                diagnostics.append(asyncio.create_task(_check_gemini_model(role, model)))
    try:
        await run_with_probe(consume)
    finally:
        for diagnostic in diagnostics:
            diagnostic.cancel()
        await asyncio.gather(*diagnostics, return_exceptions=True)


async def consume(readiness: QueueReadiness) -> None:
    log.info(
        "Worker starting id=%s poll=%ss lease=%ss",
        WORKER_ID,
        POLL_SECONDS,
        LEASE_SECONDS,
    )
    queue_connected = False
    delay = min(POLL_SECONDS, MAX_RETRY_SECONDS)
    async with httpx.AsyncClient(timeout=30) as client:
        while True:
            try:
                job = await claim(client)
                readiness.success(HEARTBEAT_SECONDS if job else POLL_SECONDS)
                if not queue_connected:
                    log.info("Worker queue connected provider=%s", main.AI_PROVIDER)
                    queue_connected = True
                if not job:
                    delay = min(POLL_SECONDS, MAX_RETRY_SECONDS)
                    await asyncio.sleep(POLL_SECONDS)
                    continue
                log.info(
                    "Claimed job_id=%s paper_id=%s attempt=%s",
                    job["id"],
                    job["paper_id"],
                    job["attempts"],
                )
                await process_job(client, job, readiness)
                delay = min(POLL_SECONDS, MAX_RETRY_SECONDS)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                readiness.invalidate()
                queue_connected = False
                # Client exceptions can include secret-bearing headers or URLs.
                status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
                log.error("Worker loop failed error_type=%s status=%s retry_seconds=%s", type(exc).__name__, status, delay)
                await asyncio.sleep(delay)
                delay = min(delay * 2, MAX_RETRY_SECONDS)


if __name__ == "__main__":
    asyncio.run(run())
