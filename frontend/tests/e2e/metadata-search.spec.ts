import { expect } from "@playwright/test";
import {
  PAPER_ID, seedAuthenticatedSession, SUPABASE_URL, test, USER_ID,
} from "./workspace-fixtures";

const secondId = "33333333-3333-4333-8333-333333333333";

test("library search loads the latest author and method on demand without fetching full reports", async ({ page }) => {
  await seedAuthenticatedSession(page);
  const papers = [PAPER_ID, secondId].map((id, i) => ({
    id, title: i ? "ETF Risk" : "ETF Pricing", status: "completed",
    storage_path: USER_ID + "/" + id + ".pdf", created_at: new Date().toISOString(), page_count: 8,
  }));
  await page.route(SUPABASE_URL + "/rest/v1/papers**", route => route.fulfill({ json: papers }));
  const requests: URLSearchParams[] = [];
  await page.route(SUPABASE_URL + "/rest/v1/analyses**", route => {
    requests.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: [
      { paper_id: PAPER_ID, authors: ["김연구", "Lee"], year: "2025", design: "패널 회귀" },
      { paper_id: PAPER_ID, authors: ["이전저자"], year: "2018", design: "사건 연구" },
      { paper_id: secondId, authors: ["박분석"], year: "2022", design: "사건 연구" },
    ] });
  });
  await page.goto("/");
  const rows = page.locator("[data-paper-id]");
  await expect(rows).toHaveCount(2);
  expect(requests).toHaveLength(0);
  const search = page.getByRole("searchbox", { name: "논문 제목 검색" });
  await search.fill("김연구");
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("data-paper-id", PAPER_ID);
  await search.fill("ETF ２０２２ 사건");
  await expect(rows).toHaveAttribute("data-paper-id", secondId);
  await search.fill("이전저자");
  await expect(rows).toHaveCount(0);
  await page.getByRole("button", { name: "검색어 지우기" }).click();
  await expect(search).toBeFocused();
  await expect(rows).toHaveCount(2);
  expect(requests).toHaveLength(1);
  const query = requests[0];
  expect(query.get("user_id")).toBe("eq." + USER_ID);
  expect(query.get("status")).toBe("eq.completed");
  expect(query.get("order")).toMatch(/^created_at.desc/);
  expect(query.get("select")).toContain("authors:result->bibliographic->authors");
  expect(query.get("select")).toContain("year:result->bibliographic->>year");
  expect(query.get("select")).toContain("design:result->methodology->>design");
  expect(query.get("select")?.split(",")).not.toContain("result");
});
