import test from "node:test";
import assert from "node:assert/strict";
import {
  analysisConnectionError,
  AnalysisWatchStopped,
  engineModeFromHealth,
  findActiveAnalysisJob,
  startAnalysisJob,
  waitForAnalysisJob,
} from "../lib/analysis-job.ts";

const response = (payload, status = 200, headers = {}) =>
  new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json", ...headers } });
const noDelay = async () => {};

test("health must identify the PaperSignal API before enabling authenticated requests", () => {
  for (const payload of [null, [], {}, { status: "ok" }, { status: "ok", service: "other" },
    { status: "unavailable", service: "papersignal-api" }]) {
    assert.equal(engineModeFromHealth(payload), "offline");
  }
});

test("healthy discovery does not imply new jobs can be enqueued", () => {
  const health = { status: "ok", service: "papersignal-api", analysis_mode: "ai", ai_provider: "gemini" };
  assert.equal(engineModeFromHealth({ ...health, analysis_ready: false, queue_write_mode: "service_role" }), "paused");
  assert.equal(engineModeFromHealth({ ...health, analysis_ready: "false" }), "paused");
  assert.equal(engineModeFromHealth({ ...health, queue_write_mode: "unavailable" }), "paused");
  assert.equal(engineModeFromHealth({ ...health, analysis_ready: true, queue_write_mode: "unavailable" }), "paused");
  assert.equal(engineModeFromHealth({ ...health, analysis_ready: true }), "gemini");
  assert.equal(engineModeFromHealth(health), "gemini");
  assert.equal(engineModeFromHealth({ ...health, ai_provider: "openai" }), "openai");
  assert.equal(engineModeFromHealth({ ...health, analysis_mode: "extractive" }), "extractive");
  assert.equal(engineModeFromHealth({ ...health, analysis_mode: "unknown" }), "paused");
});

test("starts exactly one durable job without resubmitting the POST", async () => {
  let calls = 0;
  const id = await startAnalysisJob({
    url: "/api/analyze/paper-a", token: "test-token",
    fetcher: async (_url, init) => {
      calls++;
      assert.equal(init.method, "POST");
      assert.equal(init.headers.Authorization, "Bearer test-token");
      return response({ job_id: "job-1", status: "queued" }, 202);
    },
  });
  assert.equal(id, "job-1");
  assert.equal(calls, 1);
});

test("transient POST failure does not automatically create a duplicate job", async () => {
  let calls = 0;
  await assert.rejects(
    startAnalysisJob({
      url: "/api/analyze/paper-a", token: "test-token",
      fetcher: async () => { calls++; return response({ detail: "temporarily down" }, 503); },
    }),
    /기존 작업이 등록됐을 수 있으니/,
  );
  assert.equal(calls, 1);
});

test("a network failure is explained instead of showing Failed to fetch", async () => {
  await assert.rejects(
    startAnalysisJob({
      url: "/api/analyze/paper-a", token: "test-token",
      fetcher: async () => { throw new TypeError("Failed to fetch"); },
    }),
    /분석 서버에 연결하지 못했습니다/,
  );
  assert.doesNotMatch(analysisConnectionError(), /Failed to fetch/);
});

test("polls through a network interruption and reports completion", async () => {
  let calls = 0;
  const states = [];
  const result = await waitForAnalysisJob({
    url: "/status", token: "test-token",
    onProgress: (value) => states.push(value),
    fetcher: async (_url, init) => {
      calls++;
      assert.equal(init.method, "GET");
      assert.equal(init.cache, "no-store");
      if (calls === 1) throw new TypeError("network offline");
      if (calls === 2) return response({ status: "processing", stage: "gemini_analysis" });
      return response({ status: "completed", stage: "completed" });
    },
    sleep: noDelay,
  });
  assert.equal(result.status, "completed");
  assert.equal(calls, 3);
  assert.ok(states.some((value) => value.includes("끊겼습니다")));
  assert.ok(states.some((value) => value.includes("AI가 금융논문")));
});

test("retries 429 and 503 with bounded Retry-After, without resubmitting", async () => {
  let calls = 0;
  const waits = [];
  const result = await waitForAnalysisJob({
    url: "/status", token: "test-token", onProgress: () => {},
    fetcher: async () => {
      calls++;
      if (calls === 1) return response({}, 429, { "retry-after": "200" });
      if (calls === 2) return response({}, 503);
      return response({ status: "completed", stage: "completed" });
    },
    sleep: async (ms) => waits.push(ms),
  });
  assert.equal(result.status, "completed");
  assert.equal(calls, 3);
  assert.deepEqual(waits, [15000, 3000]);
});

test("surfaces a failed job without retrying the analysis", async () => {
  await assert.rejects(
    waitForAnalysisJob({
      url: "/status", token: "token", onProgress: () => {},
      fetcher: async () => response({ status: "failed", stage: "failed", error: "모델 응답 불완전" }),
      sleep: noDelay,
    }),
    /모델 응답 불완전/,
  );
});

test("rejects nontransient authentication errors promptly", async () => {
  let calls = 0;
  await assert.rejects(
    waitForAnalysisJob({
      url: "/status", token: "token", onProgress: () => {},
      fetcher: async () => { calls++; return response({}, 401); },
      sleep: noDelay,
    }),
    /로그인 세션/,
  );
  assert.equal(calls, 1);
});

test("gives up after bounded consecutive transport failures", async () => {
  let calls = 0;
  await assert.rejects(
    waitForAnalysisJob({
      url: "/status", token: "token", onProgress: () => {},
      fetcher: async () => { calls++; throw new Error("offline"); },
      sleep: noDelay,
      maxConsecutiveErrors: 3,
      maxPolls: 50,
    }),
    /연결하지 못했습니다/,
  );
  assert.equal(calls, 3);
});

test("does not mistake an empty successful response for completion", async () => {
  await assert.rejects(
    waitForAnalysisJob({
      url: "/status", token: "token", onProgress: () => {},
      fetcher: async () => response(null),
      sleep: noDelay,
      maxPolls: 1,
    }),
    /응답 형식이 올바르지 않습니다/,
  );
});

test("keeps unfinished jobs in a recoverable state after poll timeout", async () => {
  await assert.rejects(
    waitForAnalysisJob({
      url: "/status", token: "token", onProgress: () => {},
      fetcher: async () => response({ status: "processing", stage: "gemini_analysis" }),
      sleep: noDelay,
      maxPolls: 2,
    }),
    /논문을 다시 열어 결과를 확인/,
  );
});

test("finds newest queued or processing job and ignores stale terminal jobs", () => {
  const jobs = [
    { id: "old", paper_id: "paper-a", status: "completed", created_at: "2026-11-17T07:01:00Z" },
    { id: "processing", paper_id: "paper-a", status: "processing", created_at: "2026-11-17T07:02:00Z" },
    { id: "queued", paper_id: "paper-a", status: "queued", created_at: "2026-11-17T07:03:00Z" },
    { id: "invalid", paper_id: "paper-a", status: "failed", created_at: "2026-11-17T07:04:00Z" },
  ];
  assert.equal(findActiveAnalysisJob(jobs)?.id, "queued");
  assert.equal(findActiveAnalysisJob([{ id: "done", paper_id: "a", status: "completed", created_at: "2026-11-17" }]), null);
  assert.equal(findActiveAnalysisJob(null), null);
});

test("does not issue new GET when the paper modal closes before the next poll", async () => {
  let calls = 0;
  let visible = true;
  await assert.rejects(
    waitForAnalysisJob({
      url: "/status", token: "token", onProgress: () => {},
      fetcher: async () => { calls++; return response({ status: "processing", stage: "gemini_analysis" }); },
      sleep: async () => { visible = false; },
      shouldContinue: () => visible,
    }),
    (error) => error instanceof AnalysisWatchStopped,
  );
  assert.equal(calls, 1);
});

test("ignores a stale completion after the user changes papers mid-request", async () => {
  let visible = true;
  await assert.rejects(
    waitForAnalysisJob({
      url: "/status", token: "token", onProgress: () => {},
      fetcher: async () => { visible = false; return response({ status: "completed", stage: "completed" }); },
      sleep: noDelay,
      shouldContinue: () => visible,
    }),
    (error) => error instanceof AnalysisWatchStopped,
  );
});


test("surfaces daily analysis quota as an actionable message without retry", async () => {
  let calls = 0;
  await assert.rejects(
    startAnalysisJob({
      url: "/api/analyze/paper-a", token: "test-token",
      fetcher: async () => {
        calls++;
        return response({ detail: "24시간 내 분석 요청 한도(5건)에 도달했습니다. 잠시 후 다시 시도해 주세요." }, 429);
      },
    }),
    /24시간 내 분석 요청 한도\(5건\)/,
  );
  assert.equal(calls, 1);
});

test("surfaces concurrent active-job quota as an actionable message without retry", async () => {
  let calls = 0;
  await assert.rejects(
    startAnalysisJob({
      url: "/api/analyze/paper-b", token: "test-token",
      fetcher: async () => {
        calls++;
        return response({ detail: "동시에 진행할 수 있는 분석은 최대 2건입니다. 진행 중인 작업을 완료한 뒤 다시 시도해 주세요." }, 429);
      },
    }),
    /동시에 진행할 수 있는 분석은 최대 2건입니다/,
  );
  assert.equal(calls, 1);
});

test("keeps generic 429 POST failures recoverable when no explicit detail exists", async () => {
  let calls = 0;
  await assert.rejects(
    startAnalysisJob({
      url: "/api/analyze/paper-a", token: "test-token",
      fetcher: async () => { calls++; return response({}, 429); },
    }),
    /기존 작업이 등록됐을 수 있으니/,
  );
  assert.equal(calls, 1);
});
