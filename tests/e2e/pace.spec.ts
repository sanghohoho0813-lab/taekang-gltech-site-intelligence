/** D-100 노무비 속도 — 투입·인건비 표 → 현장 상세 ‘원가’ → 노무 잔여예상 다시 잡기(미리 채움 · 사람이 저장) → 비슷함 */
import { test, expect, type Page } from "./demoTest";

const PREFS = "tk-site-intel:prefs:v1";
const DB = "tk-site-intel:db:v1";

async function freshStart(page: Page, role = "ceo") {
  await page.goto("/dashboard");
  await page.evaluate(
    ([pk, dk, r]) => {
      localStorage.removeItem(dk);
      sessionStorage.clear();
      localStorage.setItem(pk, JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: r, deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 }));
    },
    [PREFS, DB, role] as const,
  );
}

test("D-100 노무비 속도: C현장은 이 속도면 노무 예상보다 많이 듦 → 미리 채운 잔여예상을 보고 저장 → 비슷함 · 저장 전에는 그대로", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshStart(page);
  await page.goto("/labor");
  const board = page.getByTestId("labor-pace");
  await expect(board).toBeVisible();
  await expect(board.getByTestId("labor-pace-row").first()).toHaveAttribute("data-site", "site-c");
  await expect(page.locator('[data-testid="labor-pace-row"][data-site="site-c"]')).toHaveAttribute("data-level", "over");
  await expect(page.locator('[data-testid="labor-pace-row"][data-site="site-a"]')).toHaveAttribute("data-level", "ok");
  await expect(board).toContainText("단순 비례");

  // 현장 상세 ‘원가’
  await page.locator('[data-testid="labor-pace-row"][data-site="site-c"] a').click();
  await expect(page).toHaveURL(/\/sites\/site-c\?tab=cost/);
  const card = page.getByTestId("site-pace");
  await expect(card).toHaveAttribute("data-level", "over");
  await expect(card.getByTestId("site-pace-text")).toContainText("많습니다");
  const dbBefore = await page.evaluate((k) => localStorage.getItem(k), DB);

  // 다시 잡기 — 미리 채움 · 닫으면 그대로
  await card.getByTestId("site-pace-forecast").click();
  const form = page.getByTestId("forecast-form");
  await expect(form.getByTestId("forecast-suggest")).toContainText("노무비(인건비) 잔여예상을 2억 2,290만 원으로 미리 넣었습니다");
  await expect(form.locator("#fc-note")).toHaveValue(/^노무비 속도 기준 — 공정 35%/);
  await form.getByRole("button", { name: "취소", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(card).toHaveAttribute("data-level", "over");
  expect(await page.evaluate((k) => localStorage.getItem(k), DB)).toBe(dbBefore);

  // 저장하면 비슷함
  await card.getByTestId("site-pace-forecast").click();
  await page.getByTestId("forecast-save").click();
  await expect(page.getByTestId("site-pace")).toHaveAttribute("data-level", "ok");
  await page.goto("/labor");
  await expect(page.locator('[data-testid="labor-pace-row"][data-site="site-c"]')).toHaveAttribute("data-level", "ok");

  // 휴대폰 폭: 현장마다 한 줄 · 가로 넘침 없음
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('[data-testid="labor-pace-item"][data-site="site-c"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.goto("/sites/site-c?tab=cost");
  await expect(page.getByTestId("site-pace")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("D-100 공정률이 오래되면 알리지 않음 → ‘공정률 고치기·확인’으로 저장하면 다시 계산", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshStart(page);
  await page.goto("/sites/site-c?tab=cost");
  await expect(page.getByTestId("site-pace")).toHaveAttribute("data-level", "over");
  // C현장 공정률 기준일을 45일 전으로 (시연 저장소를 직접 고침)
  await page.evaluate((k) => {
    const db = JSON.parse(localStorage.getItem(k)!);
    db.sites.find((s: { id: string }) => s.id === "site-c").progressAt = "2026-09-20T01:00:00.000Z";
    localStorage.setItem(k, JSON.stringify(db));
  }, DB);
  await page.reload();
  const card = page.getByTestId("site-pace");
  await expect(card).toHaveAttribute("data-level", "stale");
  await expect(card.getByTestId("site-pace-text")).toContainText("공정률을 45일 동안 바꾸거나 확인하지 않았습니다");
  await expect(card.getByTestId("site-pace-forecast")).toHaveCount(0);
  await card.getByTestId("site-pace-progress").click();
  await page.getByRole("dialog").getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByTestId("site-pace")).toHaveAttribute("data-level", "over");
});

test("D-100 현장 직원에게는 노무비 속도가 없다", async ({ page }) => {
  await freshStart(page, "field");
  await page.goto("/sites/site-c?tab=cost");
  await expect(page.locator("main")).toBeVisible();
  await expect(page.getByTestId("site-pace")).toHaveCount(0);
  await page.goto("/labor");
  await expect(page.getByTestId("labor-pace")).toHaveCount(0);
});

test("D-101 처리 대기 → C현장 이익 영향 → 이유 적고 그대로 두기 → 처리 대기·표에서 조용 → 다시 알리기", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshStart(page);
  await page.goto("/dashboard");
  const pending = page.getByTestId("pending-pace");
  await expect(pending).toContainText("노무비가 공정보다 빨리 나가는 현장");
  await expect(pending.locator("b")).toHaveText("1");
  await pending.click();
  await expect(page).toHaveURL(/\/sites\/site-c\?tab=cost/);
  const card = page.getByTestId("site-pace");
  await expect(card.getByTestId("site-pace-profit")).toContainText(/이 속도대로라면 현장 예상 이익 .+ → .+ \(이익률 .+% → .+%\)/);

  // 이유 없이 저장하면 막힘 → 보기에서 골라 저장
  await card.getByTestId("site-pace-ack-open").click();
  const form = page.getByTestId("pace-ack-form");
  await form.getByTestId("pace-ack-save").click();
  await expect(form).toContainText("2자 이상");
  await expect(card).not.toHaveAttribute("data-acked", "1");
  await form.getByTestId("pace-ack-preset").first().click();
  await expect(form.locator("#pace-ack-note")).toHaveValue("앞 공정에 사람이 몰리는 구간이라 뒤로 갈수록 줄어듦");
  await form.getByTestId("pace-ack-save").click();
  await expect(form).toBeHidden();
  await expect(card).toHaveAttribute("data-acked", "1");
  await expect(card).toHaveAttribute("data-level", "over"); // 판단은 그대로, 알림만 멈춤
  await expect(card.getByTestId("site-pace-ack")).toContainText("그대로 두기로 함");
  await expect(card.getByTestId("site-pace-ack")).toContainText("“앞 공정에 사람이 몰리는 구간이라 뒤로 갈수록 줄어듦”");
  await expect(card.getByTestId("site-pace-ack")).toContainText("까지 알리지 않음");

  await page.goto("/dashboard");
  await expect(page.getByTestId("pending-board")).toBeVisible();
  await expect(page.getByTestId("pending-pace")).toHaveCount(0);
  await page.goto("/labor");
  const row = page.locator('[data-testid="labor-pace-row"][data-site="site-c"]');
  await expect(row).toHaveAttribute("data-acked", "1");
  await expect(row).toContainText("그대로 두기로 함");

  // 다시 알리기
  await page.goto("/sites/site-c?tab=cost");
  await page.getByTestId("site-pace-unack").click();
  await expect(page.getByTestId("site-pace")).not.toHaveAttribute("data-acked", "1");
  await expect(page.getByTestId("site-pace-ack-open")).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByTestId("pending-pace").locator("b")).toHaveText("1");

  // 휴대폰 폭: 카드·창 가로 넘침 없음
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/sites/site-c?tab=cost");
  await page.getByTestId("site-pace-ack-open").click();
  await expect(page.getByTestId("pace-ack-form")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
