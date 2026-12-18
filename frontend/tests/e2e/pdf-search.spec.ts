import { expect } from "@playwright/test";
import { API, seedAuthenticatedSession, SUPABASE_URL, USER_ID, PAPER_ID, test } from "./workspace-fixtures";

// A real two-page text PDF with its own cross-reference table, generated offline.
function textPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    ...[6, 7].map(id => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents " + id + " 0 R >>"),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...["Abstract: Equity markets", "Table 2. Volatility estimates"].map(text => {
      const content = "BT /F1 12 Tf 50 680 Td (" + text + ") Tj ET";
      return "<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream";
    }),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((obj, i) => {
    const offset = pdf.length;
    pdf += (i+1) + " 0 obj\n" + obj + "\nendobj\n";
    return offset;
  });
  const start = pdf.length;
  pdf += "xref\n0 8\n0000000000 65535 f \n";
  for (const offset of offsets) pdf += String(offset).padStart(10, "0") + " 00000 n \n";
  return Buffer.from(pdf + "trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n" + start + "\n%%EOF");
}

test("without the analysis API, extract a text PDF on demand, search and return from the exact page", async ({page}) => {
  await page.setViewportSize({width:320,height:640});
  await seedAuthenticatedSession(page);
  await page.route(API + "/health", route => route.fulfill({status:503}));
  await page.route(SUPABASE_URL + "/rest/v1/papers**", route => route.fulfill({json:[{
    id:PAPER_ID, title:"Local ETF report", status:"uploaded", storage_path:USER_ID + "/fixture.pdf",
    created_at:new Date().toISOString(),page_count:null,
  }]}));
  let downloads = 0;
  await page.route(SUPABASE_URL + "/storage/v1/object/sign/papers/fixture.pdf?**", route => {
    downloads++;
    return route.fulfill({contentType:"application/pdf", body:textPdf()});
  });
  await page.goto("/");
  await page.locator("[data-paper-id]").first().click();
  const panel = page.getByRole("region", {name:"PDF 본문 탐색"});
  await expect(panel).toBeVisible();
  expect(downloads).toBe(0);
  await panel.getByRole("button",{name:"본문 검색 준비"}).click();
  const search = panel.getByRole("searchbox");
  await expect(search).toBeVisible({timeout:15000});
  expect(downloads).toBe(1);
  await panel.getByRole("button",{name:"표·그림"}).click();
  await search.fill("volatility");
  await expect(panel.locator("mark")).toHaveText("Volatility");
  await expect(panel.locator("li")).toHaveCount(1);
  await panel.getByRole("button",{name:"2쪽 열기"}).click();
  await expect(page.locator("#paper-original-pdf iframe")).toHaveAttribute("src",/#page=2$/);
  await expect(page.locator("#paper-original-pdf").getByRole("button", { name: "다음" })).toBeDisabled();
  await page.getByRole("button",{name:"읽던 부분으로"}).click();
  await expect(search).toHaveValue("volatility");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await panel.getByRole("button", {name:"탐색 종료"}).click();
  await expect(search).toHaveCount(0);
  await expect(panel).not.toContainText("Volatility");
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes("Volatility"))).toBe(false);
});
