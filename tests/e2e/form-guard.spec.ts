import { test, expect, type Page } from "./demoTest";

/** D-126 — 적던 것이 말없이 사라지지 않고, 적은 금액·날짜가 다른 뜻으로 저장되지 않게 */
async function asManager(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings");
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem("tk-site-intel:prefs:v1", JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: "manager", deviceView: "pc", mobilePersona: "same", tutorialDone: true }));
  });
}
const billings = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem("tk-site-intel:db:v1")!) as { billings: { amount: number; billedDate: string }[] }).billings);

test("적던 창은 밖을 누르거나 Esc·뒤로를 눌러도 한 번 묻고, 아무것도 안 적었으면 바로 닫힌다", async ({ page }) => {
  await asManager(page);
  await page.goto("/finance");
  const open = () => page.getByRole("button", { name: "기성청구 등록" }).click();
  const amt = page.locator("#m-amt");
  const ask = page.getByTestId("modal-ask");
  await open();
  await expect(amt).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(amt).toHaveCount(0);

  await open();
  await amt.fill("5000000");
  await page.mouse.click(5, 5);
  await expect(ask).toContainText("쓰던 내용이 있어요");
  await page.getByTestId("modal-keep").click();
  await expect(ask).toHaveCount(0);
  await expect(amt).toHaveValue("5,000,000");
  await page.keyboard.press("Escape");
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape"); // 묻는 창의 Esc는 ‘계속 쓰기’
  await expect(ask).toHaveCount(0);
  for (let i = 0; i < 4; i++) await page.keyboard.press("Escape"); // 여러 번 눌러도 말없이 닫히지 않는다
  await expect(amt).toBeVisible();
  await expect(amt).toHaveValue("5,000,000");
  // 몇 번째 Esc가 받아졌는지는 빠르기에 따라 다르다 — 묻는 창이 떠 있으면 ‘계속 쓰기’
  await expect(async () => {
    if (await ask.isVisible()) await page.getByTestId("modal-keep").click({ timeout: 500 });
    await expect(ask).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await page.goBack();
  await expect(ask).toBeVisible();
  await expect(amt).toHaveValue("5,000,000");
  await page.getByTestId("modal-keep").click();

  // 글자를 끌어 고르다 창 밖에서 손을 뗀 것은 닫기가 아니다
  const box = (await amt.boundingBox())!;
  await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(ask).toHaveCount(0);
  await expect(amt).toBeVisible();

  await page.keyboard.press("Escape");
  await page.getByTestId("modal-discard").click();
  await expect(amt).toHaveCount(0);
  await expect(page).toHaveURL(/\/finance/);
});

test("금액 칸: ‘1억2천만’을 그대로 치면 1억 2,000만 원으로 저장된다 · 못 읽는 글은 저장되지 않는다", async ({ page }) => {
  await asManager(page);
  await page.goto("/finance");
  const before = (await billings(page).catch(() => [])).length;
  await page.getByRole("button", { name: "기성청구 등록" }).click();
  await page.locator("#m-site").selectOption("site-a");
  const amt = page.locator("#m-amt");
  await amt.pressSequentially("1억 5");
  await page.getByRole("button", { name: "등록", exact: true }).click();
  await expect(amt).toBeVisible();
  await expect(amt).toHaveValue("1억 5");
  await expect(page.getByText("숫자로 적거나 ‘18억’")).toBeVisible();
  await amt.fill("");
  await amt.pressSequentially("1억2천만");
  await expect(amt).toHaveValue("1억2천만");
  await page.getByRole("button", { name: "등록", exact: true }).click();
  await expect(amt).toHaveCount(0);
  const all = await billings(page);
  expect(all.length).toBeGreaterThan(before);
  expect(all.at(-1)!.amount).toBe(120_000_000);
});

test("작년 연도로 적은 입금·기성은 저장 전에 묻고, 맞는 연도로 고쳐 준다", async ({ page }) => {
  await asManager(page);
  await page.goto("/finance");
  await page.getByRole("button", { name: "기성청구 등록" }).click();
  await page.locator("#m-site").selectOption("site-a");
  await page.locator("#m-amt").fill("10000000");
  await expect(page.getByTestId("odd-date")).toHaveCount(0);
  await page.locator("#m-date").fill("2025-11-03");
  await expect(page.getByTestId("odd-date")).toContainText("연도가 맞나요");
  const save = page.getByRole("button", { name: "등록", exact: true });
  await expect(save).toBeDisabled();
  await page.getByTestId("odd-date-ok").check();
  await expect(save).toBeEnabled();
  await page.getByTestId("odd-date-fix").click();
  await expect(page.locator("#m-date")).toHaveValue("2026-11-03");
  await expect(page.getByTestId("odd-date")).toHaveCount(0);
  await save.click();
  await expect(page.locator("#m-amt")).toHaveCount(0);
  expect((await billings(page)).some((b) => b.billedDate === "2026-11-03" && b.amount === 10_000_000)).toBe(true);
});

test("‘1.5억’을 한 글자씩 쳐도 1억 5천만 원 (점이 지워져 15억이 되지 않는다)", async ({ page }) => {
  await asManager(page);
  await page.goto("/finance");
  await page.getByRole("button", { name: "기성청구 등록" }).click();
  await page.locator("#m-amt").pressSequentially("1.5억");
  await page.locator("#m-date").focus();
  await expect(page.locator("#m-amt")).toHaveValue("150,000,000");
});
