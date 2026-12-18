import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import {
  PAPER_ID, reportFixture, seedAuthenticatedSession, SUPABASE_URL, test, USER_ID,
} from "./workspace-fixtures";

const quote = "Table 1, Model 1: coefficient 0.12.";
const legend = "Table notes: ** means p < 0.05.";
const staleClaim = "실제 문서에 없는 18쪽의 주장입니다.";

// Produce a real, local two-page PDF. Its page tree, rather than the deliberately
// stale database metadata, must decide which evidence is eligible for sharing.
function twoPagePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    ...[6, 7].map(id => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
      "/Resources << /Font << /F1 5 0 R >> >> /Contents " + id + " 0 R >>"),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...[legend, quote].map(line => {
      const stream = "BT /F1 12 Tf 50 680 Td (" + line + ") Tj ET";
      return `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    }),
  ];
  let content = "%PDF-1.4\n";
  const offsets = objects.map((obj, i) => {
    const offset = content.length;
    content += `${i + 1} 0 obj\n${obj}\nendobj\n`;
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  const start = content.length;
  const size = objects.length + 1;
  return Buffer.from(content + `xref\n0 ${size}\n0000000000 65535 f \n` + offsets.join("") +
    `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
}

async function loadAndIndex(page: Page, includeValid: boolean) {
  await seedAuthenticatedSession(page);
  const report = reportFixture();
  const base = report.result.findings[0];
  const stale = {
    ...base, claim: staleClaim, table_reference: "Table 99", model_or_column: "Model 99",
    evidence: [{ page: 18, quote: "Out-of-bounds estimate." }],
  };
  const valid = {
    ...base, evidence: [{ page: 2, quote }],
    significance_legend_evidence: [{ page: 1, quote: legend }],
  };
  report.result.page_count = 20;
  report.result.findings = includeValid ? [stale, valid] : [stale];
  report.result.findings_coverage.supported_findings_count = report.result.findings.length;
  await page.route(SUPABASE_URL + "/rest/v1/papers**", route => route.fulfill({ json: [{
    id: PAPER_ID, title: "표와 근거 대조", status: "completed", page_count: null,
    storage_path: USER_ID + "/fixture.pdf", created_at: report.created_at,
  }] }));
  await page.route(SUPABASE_URL + "/rest/v1/analyses**", route => route.fulfill({ json: [report] }));
  await page.route(SUPABASE_URL + "/storage/v1/object/sign/papers/fixture.pdf?**", route =>
    route.fulfill({ contentType: "application/pdf", body: twoPagePdf() }));
  await page.goto("/");
  await page.locator(`[data-paper-id="${PAPER_ID}"]`).click();
  await expect(page.locator("#analysis-summary")).toBeVisible();
  const panel = page.getByRole("region", { name: "PDF 본문 탐색" });
  await panel.getByRole("button", { name: "본문 검색 준비" }).click();
  await expect(panel.getByRole("status")).toContainText("전체 2쪽", { timeout: 15000 });
  return base.claim;
}

async function verifyExport(page: Page) {
  const brief = page.getByRole("textbox", { name: "논문 업무 공유 브리핑 초안", includeHidden: true });
  const preview = await brief.inputValue();
  // Isolate the clipboard so parallel mobile cases cannot read one another's output.
  await page.evaluate(() => {
    delete document.body.dataset.testCopy;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (value: string) => { document.body.dataset.testCopy = value; } },
    });
  });
  await page.getByRole("button", { name: "브리핑 초안 복사" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-test-copy", preview);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "텍스트 파일 저장" }).click();
  const saved = await readFile(await (await download).path(), "utf8");
  expect(saved).toBe(preview);
  expect(saved).not.toContain(staleClaim);
  expect(saved).not.toMatch(/PDF p\.18\b|Table 99|Model 99|Out-of-bounds estimate/);
  await expect.poll(() => page.getByRole("dialog").evaluate(dialog =>
    Math.max(document.documentElement.scrollWidth - innerWidth, dialog.parentElement!.scrollWidth - innerWidth)
  )).toBeLessThanOrEqual(1);
  return saved;
}

for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1440, 900]]) {
  test(`confirmed PDF length excludes stale p.18 from learning and all briefing formats at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await loadAndIndex(page, false);
    await expect(page.locator(".analysis-overview")).toContainText("추가 확인 1건");
    await expect(page.locator("#analysis-findings")).toContainText(staleClaim);
    await verifyExport(page);
    await expect(page.locator("#analysis-junior-guide")).not.toContainText(staleClaim);
    await expect(page.locator("#analysis-visual-reading")).toContainText("추가 원문 확인 필요");
    await expect(page.locator("#analysis-visual-reading")).not.toContainText("Out-of-bounds estimate.");
    await expect(page.locator("#analysis-visual-reading").getByRole("button", {
      name: /18쪽/, includeHidden: true,
    })).toHaveCount(0);
    await expect(page.locator("#study-quiz")).toContainText("결과 근거가 없다면");
    await expect(page.locator("#study-quiz")).not.toContainText("18쪽");
    await expect(page.getByTestId("first-evidence")).not.toBeVisible();
  });
}

test("reopening a paper in the same session keeps the confirmed PDF length", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadAndIndex(page, false);
  await verifyExport(page);
  await page.getByRole("button", { name: /← 라이브러리/ }).click();
  await page.locator(`[data-paper-id="${PAPER_ID}"]`).click();
  await expect(page.locator("#analysis-summary")).toBeVisible();
  await verifyExport(page);
  await expect(page.locator("#study-quiz")).not.toContainText("18쪽");
  await expect(page.getByTestId("first-evidence")).not.toBeVisible();
});

test("legacy learning steps can be imported without reusing another analysis's score", async ({ page }) => {
  const key = `papersignal:learning:v1:${USER_ID}:${PAPER_ID}:wealth`;
  const old = JSON.stringify({ version: 1, completed: ["method"], bestScore: 4 });
  await page.addInitScript(({ key, old }) => localStorage.setItem(key, old), { key, old });
  await loadAndIndex(page, true);
  const method = page.getByRole("checkbox", { name: /표본과 모형 이해/ });
  await expect(page.getByText("이전 학습 기록 · 분석 시점 미확인")).toBeVisible();
  await expect(method).not.toBeChecked();
  await page.getByRole("button", { name: "완료 단계 가져오기" }).click();
  await expect(method).toBeChecked();
  await expect(page.locator("#study-quiz")).not.toContainText("이전 최고 기록");
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(old);
});

test("mobile briefing notes require opt-in and stay with the selected role", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadAndIndex(page, true);
  const brief = page.locator("#junior-brief");
  const fact = brief.getByRole("textbox", { name: "논문에서 확인한 사실" });
  const include = brief.getByRole("checkbox", { name: "메모를 브리핑에 포함" });
  const note = "운영비용과 수익률의 관계를 확인했습니다.";
  await brief.locator("summary", { hasText: "내 업무 메모" }).click();
  await expect(include).toBeDisabled();
  await fact.fill(note);
  await expect(include).not.toBeChecked();
  expect(await verifyExport(page)).not.toContain(note);
  await include.check();
  const saved = await verifyExport(page);
  expect(saved).toContain("[직접 쓴 메모 · 자산관리·WM]");
  expect(saved).toContain(note);

  const role = page.getByRole("combobox", { name: "관심 직무" });
  await role.selectOption("risk");
  await expect(fact).toHaveValue("");
  await expect(include).not.toBeChecked();
  expect(await verifyExport(page)).not.toContain(note);
  await role.selectOption("wealth");
  await expect(fact).toHaveValue(note);
  await expect(include).toBeChecked();
  const stored = await page.evaluate(value => JSON.stringify([localStorage, sessionStorage]).includes(value), note);
  expect(stored).toBe(false);
});

for (const [width, height] of [[390, 844], [1440, 900]]) {
  test(`the first eligible finding retains its own model, source, legend and return focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const claim = await loadAndIndex(page, true);
    const first = page.getByTestId("first-evidence");
    await expect(first).toBeEnabled();
    if (width === 390) {
      const offset = await first.evaluate(async element => {
        await document.fonts.ready;
        return element.getBoundingClientRect().top -
          document.querySelector("#analysis-summary")!.getBoundingClientRect().top;
      });
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(offset).toBeLessThanOrEqual(height);
    }
    await first.press("Enter");
    const viewer = page.locator("#paper-original-pdf");
    await expect(viewer.locator("iframe")).toHaveAttribute("src", /#page=2$/);
    await viewer.getByRole("button", { name: "읽던 부분으로" }).click();
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport();
    await expect.poll(() => first.evaluate(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
    await expect(page.locator("#study-quiz")).toContainText("PDF 2쪽");
    const card = page.locator("#analysis-visual-reading details", { hasText: "Table 1" });
    await expect(card.locator("summary")).toContainText("Model 1");
    await card.locator("summary").click();
    await expect(card).toContainText(quote);
    await expect(card).toContainText(legend);
    await expect(card).not.toContainText(staleClaim);
    const brief = page.locator("#junior-brief");
    await expect(brief.getByRole("button", { name: "원문 2쪽" })).toBeEnabled();
    await brief.getByRole("button", { name: /표 주석 1쪽/ }).click();
    await expect(viewer.locator("iframe")).toHaveAttribute("src", /#page=1$/);
    await viewer.getByRole("button", { name: "읽던 부분으로" }).click();
    const saved = await verifyExport(page);
    for (const expected of [claim, "Table 1", "Model 1", "PDF p.2", quote, "표 주석 PDF p.1", legend]) {
      expect(saved).toContain(expected);
    }
  });
}
