import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import {
  API, mockSession, PAPER_ID, reportFixture, seedAuthenticatedSession,
  SUPABASE_REF, SUPABASE_URL, test, USER_ID,
} from "./workspace-fixtures";

const secondId = "33333333-3333-4333-8333-333333333333";
const otherUser = "44444444-4444-4444-8444-444444444444";
const library = [PAPER_ID, secondId].map((id, index) => ({
  id,
  title: index ? "ETF Risk" : "ＥＴＦ_asset-pricing",
  status: "completed",
  storage_path: USER_ID + "/" + id + ".pdf",
  created_at: new Date(Date.now() - index * 86_400_000).toISOString(),
  page_count: 2,
}));

async function seedLibrary(page: Page) {
  await seedAuthenticatedSession(page);
  await page.route(SUPABASE_URL + "/rest/v1/papers**", route => {
    const owner = new URL(route.request().url()).searchParams.get("user_id");
    return route.fulfill({ json: owner === "eq." + USER_ID ? library : [] });
  });
  await page.route(SUPABASE_URL + "/rest/v1/analyses**", route => {
    const paperId = new URL(route.request().url()).searchParams.get("paper_id");
    const selected = library.filter(paper => paperId === "eq." + paper.id);
    return route.fulfill({ json: selected.map(paper => reportFixture(paper.id)) });
  });
}

async function openReport(page: Page) {
  await seedLibrary(page);
  await page.goto("/");
  await page.locator(`[data-paper-id="${PAPER_ID}"]`).click();
  await expect(page.locator("#analysis-summary")).toBeVisible();
}

async function expectNoPageOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

test("mobile library filters, keyboard tabs, favorites and recent paper survive a reload", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seedLibrary(page);
  await page.goto("/");
  const rows = page.locator("[data-paper-id]");
  await expect(rows).toHaveCount(2);
  await expectNoPageOverflow(page);

  const list = page.getByRole("tab", { name: /논문 목록/ });
  const jobs = page.getByRole("tab", { name: /분석 작업/ });
  await list.press("ArrowRight");
  await expect(jobs).toBeFocused();
  await expect(jobs).toHaveAttribute("aria-selected", "true");
  await jobs.press("ArrowLeft");
  await expect(list).toBeFocused();
  await expect(list).toHaveAttribute("aria-selected", "true");

  const filter = page.getByRole("searchbox", { name: "논문 제목 검색" });
  await filter.fill("PRICING etf");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(library[0].title);
  await filter.fill("없는 키워드");
  await expect(rows).toHaveCount(0);
  await page.getByRole("button", { name: "필터 초기화" }).click();
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue("");
  await expect(rows).toHaveCount(2);

  const favorite = page.getByRole("button", { name: "ETF Risk 즐겨찾기", exact: true });
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await page.locator(`[data-paper-id="${secondId}"]`).click();
  await expect(page.locator("#analysis-summary")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "최근 논문 다시 열기" }).click();
  await expect(page.getByRole("dialog", { name: "ETF Risk" })).toBeVisible();
  await expectNoPageOverflow(page);
});

test("comparison gets one latest complete result per paper, exports safe cells and restores focus", async ({ page }) => {
  await seedLibrary(page);
  const requests: URLSearchParams[] = [];
  await page.route(SUPABASE_URL + "/rest/v1/analyses**", route => {
    const query = new URL(route.request().url()).searchParams;
    requests.push(query);
    const paper = library.find(item => query.get("paper_id") === "eq." + item.id);
    if (!paper) return route.fulfill({ json: [] });
    const report = reportFixture(paper.id);
    report.result.research_question = paper.id === PAPER_ID ? "=2+2" : "시장의 유동성";
    return route.fulfill({ json: [report] });
  });
  await page.goto("/");
  const compare = page.getByRole("button", { name: "선택 논문 비교" });
  for (const [index, paper] of library.entries()) {
    if (index === 1) await expect(compare).toBeDisabled();
    await page.getByRole("checkbox", { name: paper.title + " 비교 대상으로 선택" }).check();
  }
  await compare.click();
  const dialog = page.getByRole("dialog", { name: "논문 비교 분석" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("시장의 유동성");
  await expect(dialog).toContainText("=2+2");
  expect(requests).toHaveLength(2);
  for (const query of requests) {
    expect(query.get("user_id")).toBe("eq." + USER_ID);
    expect(query.get("limit")).toBe("1");
    expect(query.get("status")).toBe("eq.completed");
    expect(query.get("order")).toMatch(/^created_at.desc/);
  }
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: /CSV/ }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("시장의 유동성");
  expect(csv).toContain("'=2+2");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(compare).toBeFocused();
});

test("an enlarged report keeps keyboard citations in view after resize and links to the original page", async ({ page }) => {
  await openReport(page);
  const scale = page.getByRole("group", { name: "보고서 글자 크기" });
  const increase = scale.getByRole("button", { name: "글자 크기 키우기" });
  for (let i = 0; i < 5; i++) await increase.click();
  await expect(scale.locator("output")).toHaveText("150%");
  await expect(increase).toBeDisabled();
  const trigger = page.locator("#analysis-methodology h3 .evidence-info-button");
  await trigger.press("Enter");
  const popover = page.locator("#analysis-methodology .evidence-popover.is-pinned");
  const close = popover.getByRole("button", { name: "근거 닫기" });
  await expect(close).toBeFocused();
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(popover).toBeInViewport({ ratio: 0.99 });
  await close.click();
  await expect(trigger).toBeFocused();
  await expect(popover).toHaveCount(0);
  await trigger.press("Enter");
  await popover.getByRole("button", { name: /원문 페이지 함께 보기/ }).click();
  const viewer = page.locator("#paper-original-pdf");
  const frame = viewer.locator("iframe");
  await expect(frame).toHaveAttribute("src", /fixture\.pdf\?token=e2e#page=2$/);
  await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect(viewer.getByRole("button", { name: "다음" })).toBeDisabled();
  const number = viewer.getByRole("textbox", { name: "원문 PDF 페이지 번호" });
  await number.fill("001");
  await number.press("Enter");
  await expect(frame).toHaveAttribute("src", /#page=1$/);
  await expect(viewer.getByRole("button", { name: "이전" })).toBeDisabled();
  await viewer.getByRole("button", { name: "읽던 부분으로" }).click();
  await expect(viewer).toHaveCount(0);
  await expect(page.locator("#analysis-methodology")).toBeFocused();
  await expectNoPageOverflow(page);
});

test("practice, wrong-answer retries and role-specific study records stay separate", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReport(page);
  const contents = page.getByRole("navigation", { name: "분석 보고서 목차" });
  await contents.getByRole("link", { name: "실증 결과", exact: true }).click();
  await expect(page.locator("#analysis-findings")).toBeInViewport();
  await contents.getByRole("link", { name: "표·그래프 읽기" }).click();
  await expect(page.locator("#analysis-visual-reading")).toBeInViewport();
  const drill = page.locator("#analysis-visual-reading #reading-practice");
  await drill.locator("summary").click();
  await drill.getByRole("button", { name: "1%p", exact: true }).click();
  await expect(drill.getByRole("status")).toContainText("100bp");
  const workplace = page.locator("#analysis-workplace");
  const role = workplace.getByRole("combobox", { name: "관심 직무" });
  const step = workplace.getByRole("checkbox").first();
  await step.check();
  const quiz = workplace.locator("#study-quiz");
  const questions = quiz.locator("fieldset");
  const grade = quiz.getByRole("button", { name: "채점하고 해설 보기" });
  await expect(grade).toBeDisabled();
  await expect(questions).toHaveCount(4);
  for (const question of await questions.all()) await question.getByRole("radio").first().check();
  await grade.click();
  await expect(quiz).toContainText(/1\s*\/\s*4점/);
  await quiz.getByRole("button", { name: "틀린 문제만 다시 풀기" }).click();
  await expect(questions).toHaveCount(3);
  await expect(grade).toBeDisabled();
  await expect(quiz.locator("input:checked")).toHaveCount(0);
  for (const [i, answer] of [1, 2, 1].entries()) {
    await questions.nth(i).getByRole("radio").nth(answer).check();
  }
  await grade.click();
  await expect(questions).toHaveCount(4);
  await expect(quiz).toContainText(/4\s*\/\s*4점/);
  await role.selectOption("risk");
  await expect(step).not.toBeChecked();
  await expect(quiz.locator("input:checked")).toHaveCount(0);
  await expect(quiz).not.toContainText(/4\s*\/\s*4점/);
  await role.selectOption("wealth");
  await expect(step).toBeChecked();
  await expect(quiz).toContainText(/4\s*\/\s*4점/);
  await expectNoPageOverflow(page);
});

test("a failed analysis lookup can be retried without starting a second analysis", async ({ page }) => {
  await seedLibrary(page);
  let attempts = 0;
  const gate = Promise.withResolvers<void>();
  await page.route(SUPABASE_URL + "/rest/v1/analyses**", async route => {
    attempts++;
    if (attempts === 1) {
      await gate.promise;
      return route.fulfill({ status: 400, json: { message: "internal-database-error" } });
    }
    return route.fulfill({ json: [reportFixture()] });
  });
  await page.goto("/");
  await page.locator(`[data-paper-id="${PAPER_ID}"]`).click();
  const dialog = page.getByRole("dialog");
  const analyze = dialog.getByRole("button", { name: /분석 시작/ });
  try {
    await expect.poll(() => attempts).toBe(1);
    await expect(analyze.and(page.locator(":enabled"))).toHaveCount(0);
  } finally {
    gate.resolve();
  }
  const retry = dialog.getByRole("button", { name: "분석 정보 다시 불러오기" });
  await expect(retry).toBeVisible();
  await expect(analyze.and(page.locator(":enabled"))).toHaveCount(0);
  await expect(dialog).not.toContainText("internal-database-error");
  await retry.click();
  await expect(dialog.locator("#analysis-summary")).toContainText("표본 기간");
  expect(attempts).toBe(2);
});

const publicPaper = {
  id: "W1", title: "A market study", authors: ["Researcher".repeat(16)], year: 2024,
  pdf_url: null, landing_url: "https://journal.example.org/study", license: "cc-by",
  cited_by_count: 0, citation_count_known: false, is_open_access: true,
};

test("narrow discovery distinguishes missing citations, partial recommendations and a topic search", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seedAuthenticatedSession(page);
  await page.route(API + "/api/public-papers/recommendations", route =>
    route.fulfill({ json: { results: [publicPaper], source: "OpenAlex", partial: true, cached: true } }));
  const queries: string[] = [];
  await page.route(API + "/api/public-papers/search**", route => {
    const term = new URL(route.request().url()).searchParams.get("query")!;
    queries.push(term);
    return route.fulfill({ json: {
      query: term, page: 1, has_more: false, total: 1,
      results: [{ ...publicPaper, title: "Zero citations", citation_count_known: true }],
    } });
  });
  await page.goto("/");
  await page.locator("#papersignal-start-steps").getByRole("link", { name: /공개 논문 둘러보기/ }).click();
  const discovery = page.locator(".public-paper-discovery");
  await expect(discovery).toContainText(/일부/);
  await expect(discovery.locator(".public-paper-citation")).toContainText(/미확인|확인 불가/);
  await expectNoPageOverflow(page);
  await discovery.locator(".public-topics > button").first().click();
  await expect(discovery).toContainText("Zero citations");
  await expect(discovery.locator(".public-paper-citation")).toContainText("0회");
  expect(queries).toHaveLength(1);
  expect(queries[0].length).toBeGreaterThan(1);
  await expectNoPageOverflow(page);
});

async function switchAccount(page: Page) {
  // Mirror a sign-in in another tab, without an intervening SIGNED_OUT event.
  await page.evaluate(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session));
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: "SIGNED_IN", session });
    channel.close();
  }, { key: `sb-${SUPABASE_REF}-auth-token`, session: mockSession(otherUser, "other@example.test") });
  await expect(page.locator(".workspace-account")).toContainText("other@example.test");
}

test("switching signed-in accounts clears library, report, discovery inputs and previous results", async ({ page }) => {
  await seedLibrary(page);
  await page.route(API + "/api/public-papers/search**", route =>
    route.fulfill({ json: { query: "private query", results: [publicPaper], page: 1, total: 1, has_more: false } }));
  await page.goto("/");
  const pdf = page.locator("#public-pdf-url");
  const search = page.getByRole("searchbox", { name: "공개 학술 논문 검색 (OpenAlex)" });
  await pdf.fill("https://journal.example.org/private.pdf");
  await search.fill("private query");
  await search.press("Enter");
  await expect(page.getByText(publicPaper.title)).toBeVisible();
  await page.locator(`[data-paper-id="${PAPER_ID}"]`).click();
  await expect(page.locator("#analysis-summary")).toBeVisible();

  await switchAccount(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-paper-id]")).toHaveCount(0);
  await expect(search).toHaveValue("");
  await expect(pdf).toHaveValue("");
  await expect(page.getByText(publicPaper.title)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "최근 논문 다시 열기" })).toHaveCount(0);
});

test("email login and logout never re-display the previous password", async ({ page }) => {
  await page.route(SUPABASE_URL + "/auth/v1/token**", route => route.fulfill({ json: mockSession() }));
  await page.route(SUPABASE_URL + "/auth/v1/logout**", route => route.fulfill({ status: 204, body: "" }));
  await page.route(SUPABASE_URL + "/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.goto("/");
  await page.locator("input[type=email]").fill("papersignal-e2e@example.test");
  const password = page.locator("input[type=password]");
  await password.fill("mock-only-e2e");
  await page.locator(".form form").getByRole("button", { name: /로그인/ }).click();
  await page.getByRole("button", { name: "로그아웃" }).click();
  await expect(password).toBeVisible();
  await expect(password).toHaveValue("");
});

test("admin navigation requires access and a rejected summary exposes no budget controls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedAuthenticatedSession(page);
  let isAdmin = false;
  await page.route(API + "/api/admin/access", route => route.fulfill({ json: { is_admin: isAdmin } }));
  await page.route(API + "/api/admin/ai-usage/summary**", route =>
    route.fulfill({ status: 403, json: { detail: "forbidden" } }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "나의 연구 라이브러리" })).toBeVisible();
  await expect(page.locator('a[href="/admin/ai-usage"]')).toHaveCount(0);
  isAdmin = true;
  await page.reload();
  await page.getByRole("link", { name: "관리자 대시보드" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("관리자 권한이 확인되지 않았습니다");
  await expect(page.locator("#admin-monthly-budget")).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);
  await expectNoPageOverflow(page);
});

test("the admin month selector hides stale data and distinguishes partial cost from a zero budget", async ({ page }) => {
  await seedAuthenticatedSession(page);
  await page.setViewportSize({ width: 320, height: 640 });
  const selected = "2022-03";
  const gate = Promise.withResolvers<void>();
  await page.route(API + "/api/admin/ai-usage/summary**", async route => {
    const month = new URL(route.request().url()).searchParams.get("month");
    const switching = month === selected;
    if (switching) await gate.promise;
    return route.fulfill({ json: {
      month, currency: "USD", event_count: 2, success_events: 2, failed_events: 0,
      total_tokens: 150, token_complete_events: 2, token_incomplete_events: 0,
      success_rate_percent: 100, average_latency_ms: 300,
      truncated: false, cost_coverage_complete: false, known_cost_events: 1, unknown_cost_events: 1,
      budget_status: "incomplete_unknown_costs", monthly_budget_usd: "0",
      estimated_cost_usd: switching ? "2.00" : "1.00", models: [], users: [], notice: "",
    } });
  });
  await page.goto("/admin/ai-usage");
  const cards = page.getByRole("region", { name: "전체 사용량 요약" });
  await expect(cards).toContainText("$1.00 (일부)");
  await expect(page.getByText(/예산이 0달러/)).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expectNoPageOverflow(page);
  try {
    await page.locator("#month").fill(selected);
    await expect(cards).toHaveCount(0);
    await expect(page.locator("#admin-monthly-budget")).toHaveCount(0);
  } finally {
    gate.resolve();
  }
  await expect(cards).toContainText("$2.00 (일부)");
  await expect(cards).not.toContainText("$1.00");
  await page.evaluate(key => {
    localStorage.removeItem(key);
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: "SIGNED_OUT", session: null });
    channel.close();
  }, `sb-${SUPABASE_REF}-auth-token`);
  await expect(cards).toHaveCount(0);
  await expect(page.locator("#admin-monthly-budget")).toHaveCount(0);
});

test("switching accounts during a storage upload never registers the former user's file", async ({ page }) => {
  await seedLibrary(page);
  const gate = Promise.withResolvers<void>();
  const upload = SUPABASE_URL + "/storage/v1/object/papers/**";
  await page.route(upload, async route => {
    await gate.promise;
    return route.fulfill({ json: { Key: USER_ID + "/file.pdf" } });
  });
  let metadataWrites = 0;
  await page.route(SUPABASE_URL + "/rest/v1/papers**", route => {
    if (route.request().method() !== "POST") return route.fallback();
    metadataWrites++;
    return route.fulfill({ status: 403, json: { message: "not the current owner" } });
  });
  await page.goto("/");
  await expect(page.locator("[data-paper-id]")).toHaveCount(2);
  const request = page.waitForRequest(upload);
  const response = page.waitForResponse(upload);
  await page.locator('input[type="file"]').last().setInputFiles({
    name: "sample.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% mock file\n"),
  });
  try {
    expect((await request).url()).toContain("/" + USER_ID + "/");
    await switchAccount(page);
  } finally {
    gate.resolve();
  }
  await (await response).finished();
  await expect(page.locator("[data-paper-id]")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /논문 추가/ }).first()).toBeEnabled();
  expect(metadataWrites).toBe(0);
});

test("analysis service outage leaves the local reading list, PDF access and saved reports usable", async ({ page }) => {
  await seedLibrary(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route(SUPABASE_URL + "/rest/v1/papers**", route =>
    route.fulfill({ json: [library[0], { ...library[1], status: "uploaded" }] }));
  await page.route(SUPABASE_URL + "/rest/v1/analyses**", route =>
    new URL(route.request().url()).searchParams.get("paper_id") === "eq." + secondId
      ? route.fulfill({ json: [] }) : route.fallback());
  let offline = true;
  await page.route(API + "/health", route => offline
    ? route.fulfill({ status: 503, json: { status: "unavailable" } })
    : route.fallback());
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "주제별 추천 논문" })).toBeVisible();
  const shelf = page.getByRole("region", { name: "주제별 추천 논문" });
  await expect(shelf.getByRole("listitem")).toHaveCount(4);
  await page.getByRole("searchbox", { name: "추천 논문 검색" }).fill("ESG");
  await expect(shelf.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("link", { name: /OpenAlex에서 더 찾기/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "PDF 직접 추가" })).toBeEnabled();
  await expectNoPageOverflow(page);
  await page.locator(`[data-paper-id="${PAPER_ID}"]`).click();
  await expect(page.locator("#analysis-summary")).toBeVisible();
  await page.getByRole("button", { name: "원문 PDF 함께 보기" }).click();
  await expect(page.locator("#paper-original-pdf iframe")).toHaveAttribute("src", /#page=1$/);
  await page.getByRole("button", { name: "논문 상세 화면 닫기" }).click();
  await page.locator(`[data-paper-id="${secondId}"]`).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "원문 읽기 시작" })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: /분석 시작/ })).toHaveCount(0);
  offline = false;
  await dialog.getByRole("button", { name: "연결 다시 확인" }).click();
  await expect(dialog.getByRole("button", { name: /분석 시작/ })).toBeEnabled();
  await dialog.getByRole("button", { name: "논문 상세 화면 닫기" }).click();
  await expect(page.getByRole("searchbox", { name: "공개 학술 논문 검색 (OpenAlex)" })).toBeVisible();
});

test("a paused queue preserves discovery, report access and original reading, then recovers without submitting", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seedLibrary(page);
  await page.route(SUPABASE_URL + "/rest/v1/papers**", route =>
    route.fulfill({ json: [library[0], { ...library[1], status: "uploaded" }] }));
  await page.route(SUPABASE_URL + "/rest/v1/analyses**", route =>
    new URL(route.request().url()).searchParams.get("paper_id") === "eq." + secondId
      ? route.fulfill({ json: [] }) : route.fallback());
  let ready = false;
  await page.route(API + "/health", route => route.fulfill({ json: {
    status: "ok", service: "papersignal-api", analysis_mode: "ai", ai_provider: "gemini",
    analysis_ready: ready, queue_write_mode: "service_role",
  } }));
  await page.route(API + "/api/public-papers/recommendations", route => route.fulfill({ json: { results: [publicPaper] } }));
  await page.goto("/");
  await expect(page.getByText("새 분석 요청을 잠시 받지 않습니다")).toBeVisible();
  await expect(page.getByText("Gemini AI 분석 활성화", { exact: false })).toHaveCount(0);
  await expect(page.getByText(publicPaper.title)).toBeVisible();
  await expect(page.locator("#public-pdf-url")).toBeEnabled();
  await expect(page.getByRole("region", { name: "PaperSignal 베타 시작 안내" })).not.toContainText("분석을 시작하세요.");
  await expectNoPageOverflow(page);
  await page.locator('[data-paper-id="' + PAPER_ID + '"]').click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#analysis-summary")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "다시 분석하기" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "논문 상세 화면 닫기" }).click();
  await page.locator('[data-paper-id="' + secondId + '"]').click();
  await expect(dialog.getByRole("button", { name: "원문 읽기 시작" })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: /분석 시작/ })).toHaveCount(0);
  await expectNoPageOverflow(page);
  ready = true;
  await dialog.getByRole("button", { name: "연결 다시 확인" }).click();
  await expect(dialog.getByRole("button", { name: /분석 시작/ })).toBeEnabled();
});

test("legacy unavailable queue still lets the owner check an existing job", async ({ page }) => {
  await seedLibrary(page);
  await page.route(API + "/health", route => route.fulfill({ json: {
    status: "ok", service: "papersignal-api", analysis_mode: "extractive", queue_write_mode: "unavailable",
  } }));
  const job = { id: "job-1", paper_id: PAPER_ID, stage: "queued", status: "queued", created_at: new Date().toISOString() };
  await page.route(SUPABASE_URL + "/rest/v1/analysis_jobs**", route => route.fulfill({ json: [job] }));
  let checks = 0;
  await page.route(API + "/api/analyze/" + PAPER_ID + "/status**", route => {
    checks++;
    return route.fulfill({ json: { status: "completed" } });
  });
  await page.goto("/");
  await expect(page.locator(".workspace-engine")).toContainText("새 분석 일시 중단");
  await page.locator('[data-paper-id="' + PAPER_ID + '"]').click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /진행 중인 분석 이어 확인/ }).click();
  await expect(dialog).toContainText("분석 작업이 끝났습니다.");
  expect(checks).toBe(1);
});

test("OpenAlex errors reveal local readings without replacing URL import or hiding previous search results", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seedAuthenticatedSession(page);
  await page.route(API + "/api/public-papers/recommendations", route => route.fulfill({ status: 502, json: {} }));
  let attempts = 0;
  await page.route(API + "/api/public-papers/search**", route => ++attempts === 1
    ? route.fulfill({ json: { query: "ETF", page: 1, total: 1, results: [publicPaper] } })
    : route.fulfill({ status: 429, json: { detail: "잠시 후 다시 시도해 주세요." } }));
  await page.goto("/");
  const shelf = page.getByRole("region", { name: "주제별 추천 논문" });
  await expect(shelf).toBeVisible();
  await expect(page.locator("#public-pdf-url")).toBeEnabled();
  const search = page.locator("#public-paper-search-query");
  await search.fill("ETF");
  await search.press("Enter");
  await expect(page.getByText(publicPaper.title)).toBeVisible();
  await expect(shelf).toHaveCount(0);
  await search.fill("risk");
  await search.press("Enter");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("잠시 후 다시 시도해 주세요.");
  await expect(page.getByText(publicPaper.title)).toBeVisible();
  await shelf.getByRole("searchbox").fill("ESG");
  await expect(shelf.getByRole("listitem")).toHaveCount(1);
  await expectNoPageOverflow(page);
});

test("a different service returning 200 receives no authenticated requests from the library or dashboard", async ({ page }) => {
  await seedAuthenticatedSession(page);
  await page.route(API + "/health", route => route.fulfill({ json: { status: "ok", service: "another-service" } }));
  const authenticated: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith(API) && request.headers().authorization) authenticated.push(request.url());
  });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "주제별 추천 논문" })).toBeVisible();
  await page.goto("/admin/ai-usage");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("분석 서버에 연결할 수 없습니다.");
  expect(authenticated).toEqual([]);
});

test("only the chosen public paper shows progress during an import", async ({ page }) => {
  await seedAuthenticatedSession(page);
  const gate = Promise.withResolvers<void>();
  const records = ["AAA", "BBB"].map(id => ({
    ...publicPaper, id, title: id, pdf_url: "https://journal.example.org/" + id + ".pdf",
  }));
  await page.route(API + "/api/public-papers/recommendations", route => route.fulfill({ json: { results: records } }));
  await page.route(API + "/api/public-papers/download", async route => {
    await gate.promise;
    return route.fulfill({ status: 503, json: { detail: "원문 서버가 응답하지 않습니다." } });
  });
  await page.goto("/");
  const buttons = page.locator(".public-paper-result button");
  await buttons.first().click();
  try {
    await expect(buttons.first()).toHaveText("가져오는 중...");
    await expect(buttons.last()).toHaveText("PDF 가져오기");
    await expect(buttons.last()).toBeDisabled();
  } finally { gate.resolve(); }
  await expect(buttons.last()).toBeEnabled();
  await expect(page.locator(".message")).toContainText("원문 서버가 응답하지 않습니다.");
});

test("a search in flight cannot restore a former account's results", async ({ page }) => {
  await seedAuthenticatedSession(page);
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  await page.route(API + "/api/public-papers/search**", async route => {
    started.resolve();
    await gate.promise;
    await route.fulfill({ json: { results: [publicPaper], total: 1, page: 1 } });
  });
  await page.goto("/");
  const field = page.locator("#public-paper-search-query");
  await field.fill("private query");
  await field.press("Enter");
  await started.promise;
  try { await switchAccount(page); } finally { gate.resolve(); }
  await expect(field).toBeEnabled();
  await expect(field).toHaveValue("");
  await expect(page.getByText(publicPaper.title)).toHaveCount(0);
});

test("conflicting findings are flagged even with an old pass badge, and printing restores all results", async ({ page }) => {
  await seedLibrary(page);
  const report = reportFixture();
  const first = report.result.findings[0];
  report.result.findings.push({ ...first, claim: "Conflict fixture",
    verification: { ...first.verification, direction_consistent: false } });
  report.result.findings_coverage.supported_findings_count = 2;
  await page.route(SUPABASE_URL + "/rest/v1/analyses**", route => route.fulfill({ json: [report] }));
  await page.goto("/");
  await page.locator("[data-paper-id]").first().click();
  const area = page.locator("#analysis-findings");
  await expect(page.locator(".analysis-overview")).toContainText("추가 확인 1건");
  await area.getByRole("button", { name: /추가 확인이 필요한 결과만 보기/ }).click();
  await expect(area.locator(".analysis-card:visible")).toHaveCount(1);
  await expect(area.locator(".analysis-card:visible")).toContainText("Conflict fixture");
  await expect(area.locator(".analysis-card:visible .verification-review")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(area.locator(".analysis-card:visible")).toHaveCount(2);
});
