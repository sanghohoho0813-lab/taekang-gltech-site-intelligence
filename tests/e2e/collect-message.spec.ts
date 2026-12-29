/** D-113: 거래처에 보낼 글 만들기(복사만) · 이름만 조금 다른 거래처 알림 */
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

test("보낼 글: 약속일에 따라 글이 바뀌고, 고친 글은 지키며, 복사만 하고 기록은 바꾸지 않는다", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await start(page);
  await page.goto("/finance");
  // C현장: 앞 기성을 다 받은 뒤 청구해 어느 기성이 남았는지 분명하다
  const row = page.getByTestId("collect-row").filter({ hasText: "C현장" }).first();
  await row.getByTestId("collect-open").click();
  const modal = page.getByTestId("collect-modal");
  await modal.getByTestId("collect-message-open").click();
  const box = modal.getByLabel("거래처에 보낼 글");
  await expect(box).toHaveValue(/^안녕하세요, \(주\)태강지엘텍입니다\./);
  await expect(box).toHaveValue(/10월 15일 청구 기성 200,000,000원\(부가세 별도\)/);
  await expect(box).toHaveValue(/지급 예정일을 알려 주시기 바랍니다/);
  await expect(modal.getByTestId("collect-message-note")).toHaveCount(0);
  await modal.getByLabel("받기로 한 날").fill("2026-11-02");
  await expect(box).toHaveValue(/11월 2일에 받기로 했는데 아직 입금이 확인되지 않았습니다/);
  await modal.getByLabel("받기로 한 날").fill("2026-11-20");
  await expect(box).toHaveValue(/11월 20일 입금 예정으로 알고 있습니다/);
  // 고친 글은 날짜를 다시 바꿔도 그대로 · 처음 글로 돌릴 수 있다
  await box.fill("직접 고친 글");
  await modal.getByLabel("받기로 한 날").fill("2026-11-21");
  await expect(box).toHaveValue("직접 고친 글");
  await modal.getByTestId("collect-message-copy").click();
  await expect(page.getByText("복사했습니다")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("직접 고친 글");
  await modal.getByTestId("collect-message-reset").click();
  await expect(box).toHaveValue(/11월 21일 입금 예정/);
  await modal.getByRole("button", { name: "닫기" }).last().click();
  await expect(row).toContainText("날짜 없음");
});

test("보낼 글: 입금이 어느 기성 것인지 분명하지 않으면 현장 전체의 남은 금액으로 쓰고 그렇게 했다고 알린다", async ({ page }) => {
  await start(page);
  await page.goto("/finance");
  await page.getByTestId("collect-row").filter({ hasText: "B현장" }).first().getByTestId("collect-open").click();
  const modal = page.getByTestId("collect-modal");
  await modal.getByTestId("collect-message-open").click();
  const box = modal.getByLabel("거래처에 보낼 글");
  await expect(box).toHaveValue(/기성 대금 중 남은 금액 150,000,000원\(부가세 별도\)/);
  await expect(box).not.toHaveValue(/차 기성|받기로 했는데/);
  await expect(modal.getByTestId("collect-message-note")).toContainText("현장 전체의 남은 금액");
  // 연락 기록에 적은 내용은 거래처 글에 들어가지 않는다
  await expect(box).not.toHaveValue(/통화함/);
});

test("이름만 조금 다른 거래처: 숫자 맞추기 점검과 내역서에서 알린다", async ({ page }) => {
  await start(page);
  await page.goto("/finance/statement");
  await expect(page.getByTestId("statement-doc")).toBeVisible();
  await expect(page.getByTestId("statement-alike")).toHaveCount(0);
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      let raw;
      try { raw = JSON.parse(localStorage[k]); } catch { continue; }
      const db = raw?.sites && raw?.billings ? raw : raw?.db;
      if (!db?.sites) continue;
      db.sites[0].clientName = "(주)가상건설";
      db.sites[1].clientName = "가상건설㈜";
      localStorage[k] = JSON.stringify(raw);
    }
  });
  await page.goto(`/finance/statement?client=${encodeURIComponent("(주)가상건설")}`);
  await expect(page.getByTestId("statement-to-name")).toContainText("(주)가상건설 귀중");
  await expect(page.getByTestId("statement-alike")).toContainText("가상건설㈜");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("statement-alike")).toBeHidden();
});

for (const font of ["md", "xl"] as const)
  test(`휴대폰 360px·글씨 ${font}: 보낼 글 칸이 화면 안에 다 들어온다`, async ({ page }) => {
    await start(page, 360, 780, font);
    await page.goto("/finance");
    await page.getByTestId("collect-open").first().click();
    await page.getByTestId("collect-message-open").click();
    await expect(page.getByTestId("collect-message")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    const box = (await page.getByTestId("collect-message").boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(361);
  });
