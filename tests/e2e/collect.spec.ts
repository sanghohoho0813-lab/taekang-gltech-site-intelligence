/** D-111: 받을 돈 챙기기 — 처리 대기에서 바로 · 받기로 한 날·연락 기록 · 입금하면 사라짐 · 기성 넣을 때 함께 · 휴대폰 */
import { test, expect, type Page } from "@playwright/test";

const PREFS = "tk-site-intel:prefs:v1";

async function start(page: Page, width = 1440, height = 900, fontScale = "md") {
  await page.clock.install({ time: new Date("2026-11-04T01:00:00Z") });
  await page.setViewportSize({ width, height });
  await page.addInitScript(
    ([k, f]) => localStorage.setItem(k, JSON.stringify({ theme: "onyx-gold", fontScale: f, reduceMotion: true, role: "ceo", deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 })),
    [PREFS, fontScale] as const,
  );
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test("처리 대기에서 바로 열림 → 받기로 한 날과 통화 내용을 남기면 순서·합계가 바뀌고, 입금하면 사라진다", async ({ page }) => {
  await start(page);
  await page.goto("/dashboard");
  await expect(page.getByTestId("pending-collect").locator("b")).toHaveText("1");
  // 대표가 첫 화면에서 이달 들어올 돈을 본다 (D-126)
  await expect(page.getByTestId("kpi-outstanding")).toContainText(/이달 받기로 한 돈 .*약속일 지남/);
  await page.getByTestId("pending-collect").click();
  await expect(page).toHaveURL(/\/finance#collect$/);
  const board = page.getByTestId("collect-board");
  await expect(board).toBeInViewport();
  const rows = page.getByTestId("collect-row");
  // 약속일 지난 것 → 곧 → 날짜 없음(오래된 것부터)
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("B현장");
  await expect(rows.nth(0)).toContainText("약속일 4일 지남");
  await expect(rows.nth(0)).toContainText("1억 5,000만 원 중 남은 돈");
  await expect(rows.nth(1)).toContainText("6일 뒤");
  await expect(rows.nth(3)).toContainText("날짜 없음");
  await expect(page.getByTestId("collect-late")).toContainText("5,000만");
  await expect(page.getByTestId("collect-none")).toContainText("2건");

  // 약속을 다시 잡는다 — 아무것도 안 적으면 저장할 수 없다
  await rows.nth(0).getByTestId("collect-open").click();
  const modal = page.getByTestId("collect-modal");
  await expect(modal.getByTestId("collect-save")).toBeDisabled();
  await expect(modal.getByTestId("collect-history")).toContainText("이달 말까지 지급하겠다고 함");
  await modal.getByRole("button", { name: "발주처 결재 중" }).click();
  await modal.getByLabel("받기로 한 날").fill("2026-07-01");
  await modal.getByTestId("collect-save").click();
  await expect(modal).toContainText("청구한 날보다 앞선 날짜입니다.");
  await modal.getByLabel("받기로 한 날").fill("2026-11-04");
  await modal.getByTestId("collect-save").click();
  await expect(modal).toHaveCount(0);
  await expect(rows.nth(0)).toContainText("오늘 받기로 함");
  await expect(rows.nth(0).getByTestId("collect-last")).toContainText("발주처 결재 중");
  await expect(page.getByTestId("collect-late")).toContainText("없음");
  // 새로 고쳐도 그대로 · 기록은 두 건
  await page.reload();
  await rows.nth(0).getByTestId("collect-open").click();
  await expect(modal.getByTestId("collect-history")).toContainText("지난 기록 2건");
  await modal.getByRole("button", { name: "닫기" }).last().click();

  // 다 들어오면 목록에서 사라진다
  await page.getByRole("button", { name: /입금 등록/ }).first().click();
  const pay = page.getByRole("dialog");
  await pay.getByLabel("현장").selectOption({ label: "B현장" });
  await pay.getByLabel(/^입금액/).fill("50000000");
  await pay.getByRole("button", { name: "등록", exact: true }).click();
  await expect(rows).toHaveCount(3);
  await page.goto("/dashboard");
  await expect(page.getByTestId("pending-board")).toBeVisible();
  await expect(page.getByTestId("pending-collect")).toHaveCount(0);
});

test("기성을 넣을 때 ‘받기로 한 날’을 함께 적을 수 있다 (선택)", async ({ page }) => {
  await start(page);
  await page.goto("/finance");
  await page.getByRole("button", { name: /기성청구 등록/ }).first().click();
  const m = page.getByRole("dialog");
  await m.getByLabel(/^기성 청구액/).fill("12000000");
  await m.getByLabel(/^받기로 한 날/).fill("2026-10-01");
  await m.getByRole("button", { name: "등록", exact: true }).click();
  await expect(m).toContainText("청구한 날보다 앞선 날짜입니다.");
  await m.getByLabel(/^받기로 한 날/).fill("2026-12-05");
  await m.getByRole("button", { name: "등록", exact: true }).click();
  await expect(m).toHaveCount(0);
  const row = page.getByTestId("collect-row").filter({ hasText: "1,200만" });
  await expect(row).toContainText("31일 뒤");
  await expect(page.getByTestId("collect-later")).toContainText("1,200만");
});

test("창을 열어 둔 사이 다른 사람이 적은 날짜를 지우지 않는다 · 자주 쓰는 말은 적던 글을 덮어쓰지 않는다", async ({ page }) => {
  await start(page);
  await page.goto("/finance");
  const row = page.getByTestId("collect-row").filter({ hasText: "C현장" });
  await expect(row).toContainText("날짜 없음");
  await row.getByTestId("collect-open").click();
  const modal = page.getByTestId("collect-modal");
  await modal.getByLabel("연락 내용").fill("현장소장과 통화");
  // 다른 창(다른 직원)에서 같은 기성에 날짜를 적음
  const other = await page.context().newPage();
  await other.clock.install({ time: new Date("2026-11-04T01:00:00Z") });
  await other.goto("/finance");
  await other.getByTestId("collect-row").filter({ hasText: "C현장" }).getByTestId("collect-open").click();
  await other.getByTestId("collect-modal").getByLabel("받기로 한 날").fill("2026-11-20");
  await other.getByTestId("collect-save").click();
  await expect(other.getByTestId("collect-modal")).toHaveCount(0);
  await other.close();
  await expect(modal.getByTestId("collect-others")).toContainText("2026.11.20");
  await modal.getByRole("button", { name: "발주처 결재 중" }).click();
  await expect(modal.getByLabel("연락 내용")).toHaveValue("현장소장과 통화 · 발주처 결재 중");
  await modal.getByTestId("collect-save").click();
  await expect(modal).toHaveCount(0);
  await expect(row).toContainText("16일 뒤");
  await expect(row.getByTestId("collect-last")).toContainText("현장소장과 통화");
});

test("유보금: 받을 날을 정하고 미룰 수 있다 · 기성을 취소하면 적어 둔 날짜가 함께 빠진다고 알린다", async ({ page }) => {
  await start(page);
  await page.goto("/finance");
  await page.getByTestId("withheld-add").click();
  const m = page.getByTestId("withheld-modal");
  await m.getByTestId("withheld-site").selectOption("site-c");
  // 숨은 단추를 강제로 누르면 창이 올라오는 도중에 ‘화면 밖’으로 실패할 수 있다 — 사람처럼 글자를 누른다
  await m.locator("label").filter({ has: page.getByTestId("pay-withheld-kind-retention") }).click();
  await m.getByTestId("pay-withheld-amount").fill("10000000");
  await m.getByTestId("withheld-confirm").click();
  await expect(m).toHaveCount(0);
  await expect(page.getByTestId("collect-undated")).toContainText("1,000만");
  await page.getByTestId("withheld-due").click();
  const modal = page.getByTestId("collect-modal");
  await modal.getByLabel("받기로 한 날").fill("2028-12-31");
  await modal.getByTestId("collect-save").click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByTestId("collect-undated")).toHaveCount(0);
  await expect(page.getByTestId("withheld-row")).toContainText("받을 날 2028.12.31");
  await expect(page.getByTestId("collect-row").filter({ hasText: "유보금" })).toContainText("1,000만");

  const bill = page.getByTestId("billing-row").filter({ hasText: "A현장 3차" });
  await bill.getByRole("button", { name: /취소/ }).click();
  await expect(page.getByTestId("void-collect")).toContainText("받기로 한 날(2026.11.10)");
});

for (const [w, font] of [[360, "md"], [430, "md"], [360, "xl"]] as const) {
  test(`휴대폰 ${w}px·글씨 ${font}: 목록과 기록 창이 화면 안에 다 들어온다`, async ({ page }) => {
    await start(page, w, 780, font);
    await page.goto("/finance#collect");
    await expect(page.getByTestId("collect-row").first()).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
    await page.getByTestId("collect-open").first().click();
    const save = page.getByTestId("collect-save");
    await expect(save).toBeInViewport();
    expect(await noOverflow(page)).toBe(true);
  });
}
