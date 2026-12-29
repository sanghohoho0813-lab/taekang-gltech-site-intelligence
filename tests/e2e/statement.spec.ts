/** D-112: 거래처 내역서 — 받을 돈에서 바로 · 거래처·기간 바꾸기 · 엑셀 = 화면 · 서명란 · 인쇄 · 휴대폰 · 권한 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readXlsx } from "../../src/lib/domain/xlsx";

const PREFS = "tk-site-intel:prefs:v1";
async function start(page: Page, width = 1440, height = 900, role = "ceo", fontScale = "md") {
  await page.clock.install({ time: new Date("2026-11-04T01:00:00Z") });
  await page.setViewportSize({ width, height });
  await page.addInitScript(
    ([k, r, f]) => localStorage.setItem(k, JSON.stringify({ theme: "onyx-gold", fontScale: f, reduceMotion: true, role: r, deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 })),
    [PREFS, role, fontScale] as const,
  );
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test("받을 돈 → 이 거래처 내역서 → 기간을 바꿔도 남은 금액이 이어지고, 엑셀이 화면과 같다", async ({ page }) => {
  await start(page);
  await page.goto("/finance");
  await page.getByTestId("collect-row").filter({ hasText: "B현장" }).first().getByTestId("collect-open").click();
  await page.getByTestId("collect-to-statement").click();
  await expect(page).toHaveURL(/\/finance\/statement\?client=/);
  await expect(page.getByTestId("statement-to-name")).toContainText("가상 건축주 B(주) · 직발주");
  await expect(page.getByTestId("statement-closing")).toContainText("150,000,000");
  await expect(page.getByTestId("statement-line")).toHaveCount(5);
  await expect(page.getByTestId("statement-line").last()).toContainText("150,000,000");
  // 연락 기록·약속일은 거래처 문서에 없다
  await expect(page.getByTestId("statement-doc")).not.toContainText("통화함");
  await expect(page.getByTestId("statement-doc")).not.toContainText("받기로 한 날");
  // 기간을 줄이면 앞은 이월로
  await page.getByTestId("statement-from").fill("2026-09-01");
  await expect(page.getByTestId("statement-opening")).toContainText("150,000,000");
  await expect(page.getByTestId("statement-closing")).toContainText("150,000,000");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("statement-xlsx").click()]);
  const sheets = await readXlsx(readFileSync((await dl.path())!));
  expect(sheets.map((s) => s.name)).toEqual(["요약", "날짜순 내역"]);
  expect(sheets[1].rows.at(-1)![7]).toBe("150000000");
  // 거래처를 바꾸면 기간은 처음부터
  await page.getByTestId("statement-client").selectOption({ index: 0 });
  await expect(page.getByTestId("statement-opening")).toHaveCount(0);
  // 서명란 · 인쇄에는 고르는 칸이 나오지 않는다
  await expect(page.getByTestId("statement-signbox")).toHaveCount(0);
  await page.getByTestId("statement-sign").check();
  await expect(page.getByTestId("statement-signbox")).toContainText("확인합니다");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("statement-options")).toBeHidden();
  await expect(page.getByTestId("statement-doc")).toBeVisible();
  // 합계는 쪽마다 되풀이되지 않는다 (표 꼬리가 아니라 마지막 줄)
  await expect(page.getByTestId("statement-lines").locator("tfoot")).toHaveCount(0);
  await expect(page.getByTestId("statement-total")).toBeVisible();
});

test("잘못된 주소는 열 수 있는 값으로 · 현장 직원과 발주처는 볼 수 없다", async ({ page, context }) => {
  await start(page);
  await page.goto("/finance/statement?client=없는회사&from=2026-13-45&to=2099-01-01");
  await expect(page.getByTestId("statement-doc")).toBeVisible();
  await expect(page.getByTestId("statement-other-client")).toContainText("없는회사");
  await expect(page.getByTestId("statement-to")).toHaveValue("2026-11-04");
  for (const role of ["field", "partner"]) {
    const p = await context.newPage();
    await start(p, 1440, 900, role);
    await p.goto("/finance/statement");
    await expect(p.locator("body")).not.toContainText("불러오는 중");
    await expect(p.getByTestId("statement-doc")).toHaveCount(0);
    await p.close();
  }
});

for (const [w, font] of [[360, "md"], [360, "xl"], [430, "md"], [820, "md"]] as const) {
  test(`폭 ${w}px·글씨 ${font}: 화면 안에 다 들어온다`, async ({ page }) => {
    await start(page, w, 780, "ceo", font);
    await page.goto("/finance/statement");
    await expect(page.getByTestId("statement-line").first()).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
  });
}
