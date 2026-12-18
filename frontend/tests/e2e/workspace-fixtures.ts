import { expect, test as base, type Page } from "@playwright/test";

export const API = "https://api.mock.papersignal.test";
export const SUPABASE_REF = "hwmtayrecsfxernhssro";
export const SUPABASE_URL = `https://${SUPABASE_REF}.supabase.co`;
export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const PAPER_ID = "22222222-2222-4222-8222-222222222222";


// No credentials or external traffic. Any unmocked fetch fails the test.
export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const local = new URL(baseURL!).origin;
    const unexpected: string[] = [];
    page.on("pageerror", error => unexpected.push(error.message));
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === local) return route.continue();
      if (["fetch", "xhr"].includes(request.resourceType())) {
        unexpected.push(request.method() + " " + url.origin + url.pathname);
      }
      return route.abort("blockedbyclient");
    });
    await page.route(API + "/health", route =>
      route.fulfill({ json: { status: "ok", service: "papersignal-api", analysis_mode: "ai", ai_provider: "gemini",
        analysis_ready: true, queue_write_mode: "service_role" } }));
    await page.route(API + "/api/admin/access", route => route.fulfill({ json: { is_admin: false } }));
    await page.route(API + "/api/public-papers/recommendations", route => route.fulfill({ json: { results: [] } }));
    await use(page);
    expect(unexpected).toEqual([]);
  },
});

export function mockSession(userId = USER_ID, email = "papersignal-e2e@example.test") {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const accessToken = [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({ sub: userId, aud: "authenticated", role: "authenticated", exp: now + 3600, iat: now }),
    "e2e-signature",
  ].join(".");
  const user = {
    id: userId,
    aud: "authenticated",
    role: "authenticated",
    email,
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: { full_name: "PaperSignal E2E" },
    created_at: new Date().toISOString(),
  };
  return {
    access_token: accessToken,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: "e2e-refresh-token",
    user,
  };
}

export async function seedAuthenticatedSession(page: Page) {
  await page.addInitScript(({ session, projectRef }) => {
    // addInitScript runs on every navigation; seed only the first document.
    if (sessionStorage.getItem("papersignal-e2e-session-seeded") === "1") return;
    localStorage.setItem(`sb-${projectRef}-auth-token`, JSON.stringify(session));
    sessionStorage.setItem("papersignal-e2e-session-seeded", "1");
  }, { session: mockSession(), projectRef: SUPABASE_REF });

  for (const table of ["papers", "analyses", "analysis_jobs"]) {
    await page.route(`${SUPABASE_URL}/rest/v1/${table}**`, route =>
      route.request().method() === "GET" ? route.fulfill({ json: [] }) : route.fallback());
  }
  // The Storage REST API uses signedURL; its client exposes signedUrl.
  const path = "/object/sign/papers/fixture.pdf";
  await page.route(`${SUPABASE_URL}/storage/v1/object/sign/papers/**`, route =>
    route.request().method() === "POST"
      ? route.fulfill({ json: { signedURL: path + "?token=e2e" } })
      : route.fulfill({ contentType: "text/plain", body: "Mock PDF viewer target" }));
}

export function reportFixture(paperId = PAPER_ID) {
  return {
    paper_id: paperId,
    model: "gemini-3.5-flash-lite",
    created_at: new Date().toISOString(),
    result: {
      mode: "llm",
      analysis_version: "v6.4.2",
      summary: "표본 기간 동안 주요 설명변수와 수익률 사이의 관계를 분석한 연구입니다.",
      bibliographic: {
        title: "E2E 금융논문",
        authors: ["테스트 저자"],
        year: "2026",
        venue: "E2E Journal",
        doi: "",
        evidence: [{ page: 1, quote: "연구 목적과 데이터 설명" }],
      },
      research_question: "주요 설명변수가 자산 수익률과 어떤 관계를 가지는가?",
      research_question_evidence: [{ page: 1, quote: "본 연구는 자산 수익률의 결정요인을 분석한다." }],
      methodology: {
        design: "패널 회귀분석",
        sample: "기업 100개",
        period: "2015~2024년",
        data_sources: ["공개 재무자료"],
        empirical_strategy: "고정효과 회귀",
        identification_strategy: "통제변수 및 고정효과",
        variables: [{
          name: "C (비용)",
          role: "설명변수",
          definition: "기업의 운영 비용을 나타내는 변수입니다.",
          evidence: [{ page: 2, quote: "C denotes the operating cost." }],
        }, {
          name: "C_cost (운영비용 별칭)",
          role: "동일 변수의 별칭",
          definition: "운영비용을 다른 이름으로 표기한 항목입니다.",
          evidence: [{ page: 2, quote: "C denotes the operating cost." }],
        }, {
          name: "ROA",
          role: "성과 변수",
          definition: "총자산 대비 순이익 비율입니다.",
          evidence: [{ page: 2, quote: "ROA is return on assets." }],
        }],
        equations: [
          "L(C) = aCb + c",
          "-E_P[log(pass_rate(C))] = α*C^-k",
        ],
        evidence: [{ page: 2, quote: "고정효과 모형을 추정한다." }],
      },
      findings: [{
        claim: "주요 설명변수는 종속변수와 양(+)의 관계를 보였습니다.",
        direction: "양(+)의 관계",
        estimate: "0.12",
        statistical_significance: "5% 수준",
        table_reference: "Table 1",
        model_or_column: "Model 1",
        evidence: [{ page: 2, quote: "The coefficient is positive and significant." }],
        verification: {
          status: "screen_passed",
          numeric_supported: true,
          direction_consistent: true,
          significance_supported: true,
          unsupported_numeric_tokens: [],
        },
      }],
      findings_coverage: {
        status: "supported",
        supported_findings_count: 1,
        review_findings_count: 0,
        empirical_result_signals_detected: true,
        method: "fixture",
      },
      robustness_checks: [],
      limitations: [{ description: "표본 범위가 제한적입니다." , evidence: [{ page: 2, quote: "The sample is limited." }] }],
      implications: [],
      hypotheses: [],
      contributions: [],
      keywords: ["패널", "수익률"],
      evidence: [{ page: 1, quote: "연구 대상 및 기간" }],
      warnings: [],
      page_count: 2,
    },
  };
}
