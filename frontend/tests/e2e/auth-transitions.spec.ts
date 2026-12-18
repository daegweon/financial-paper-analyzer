import { expect } from "@playwright/test";
import { SUPABASE_URL, test } from "./workspace-fixtures";

test("mobile sign-up keeps the email and remasks an emptied password", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  const email = page.getByLabel("이메일", { exact: true });
  const password = page.getByLabel("비밀번호", { exact: true });
  const signup = page.getByRole("button", { name: "회원가입", exact: true });
  await expect(signup).toBeInViewport({ ratio: 1 });
  await email.fill("reader@example.test");
  await password.fill("test-only");
  await page.getByRole("button", { name: "비밀번호 보기" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("test-only");
  await signup.click();

  await expect(email).toBeFocused();
  await expect(email).toHaveValue("reader@example.test");
  await expect(password).toHaveValue("");
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveAttribute("autocomplete", "new-password");
  await expect(password).toHaveAttribute("minlength", "8");
  await password.fill("other-mock");
  await page.getByRole("button", { name: "로그인으로 돌아가기" }).click();
  await expect(password).toHaveValue("");
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("failed email sign-in shows a generic Korean message and clears it when switching modes", async ({ page }) => {
  await page.route(SUPABASE_URL + "/auth/v1/token**", route => route.fulfill({
    status: 400,
    json: { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" },
  }));
  await page.goto("/");
  await page.getByLabel("이메일", { exact: true }).fill("reader@example.test");
  const password = page.getByLabel("비밀번호", { exact: true });
  await password.fill("mock-password");
  await page.getByRole("button", { name: "비밀번호 보기" }).click();
  const submit = page.getByRole("button", { name: "로그인", exact: true });
  await submit.click();

  await expect(page.getByRole("status")).toHaveText("이메일 또는 비밀번호를 확인해 주세요.");
  await expect(page.getByText(/Invalid login credentials|invalid_credentials/)).toHaveCount(0);
  await expect(password).toHaveAttribute("type", "password");
  await expect(submit).toBeEnabled();
  await page.getByRole("button", { name: "회원가입", exact: true }).click();
  await expect(page.getByRole("status")).toBeEmpty();
  await expect(password).toHaveValue("");
});
