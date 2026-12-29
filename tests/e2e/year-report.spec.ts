/** D-107: 대표 보고서 ‘한 해’ — 고르기 · 숫자 합 · 달로 바로 가기 · 엑셀 · 휴대폰 · 권한 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readXlsx } from "../../src/lib/domain/xlsx";

const PREFS = "tk-site-intel:prefs:v1";
const PC = { width: 1440, height: 900 };

async function startAt(page: Page, iso: string, role = "ceo") {
  await page.clock.install({ time: new Date(iso) });
  await page.setViewportSize(PC);
  await page.addInitScript(
    ([k, r]) => localStorage.setItem(k, JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: r, deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 })),
    [PREFS, role] as const,
  );
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test("한 해 보기: ‘보기’에서 고르고, 달을 누르면 그 달로, 뒤로 가면 한 해로 · 엑셀 합계가 화면과 같다", async ({ page }) => {
  await startAt(page, "2027-01-04T01:00:00Z");
  await page.goto("/report");
  await page.getByTestId("report-month").selectOption("2026");
  await expect(page).toHaveURL(/\/report\?year=2026$/);
  await expect(page.getByRole("heading", { name: "대표 보고서 · 2026년" })).toBeVisible();
  // 앱을 쓰기 전이라 기록이 없는 달은 한 줄로 묶인다 — 나머지 달 + 묶인 줄
  const rows = page.getByTestId("year-month-row");
  await expect(rows.last()).toHaveAttribute("data-month", "2026-12");
  const first = Number((await rows.first().getAttribute("data-month"))!.slice(5));
  expect(await rows.count()).toBe(13 - first);
  expect(first).toBeGreaterThan(1);
  await expect(page.getByTestId("year-month-before")).toContainText("앱을 쓰기 전이라 기록이 없습니다");
  await expect(page.getByTestId("year-gaps")).toContainText("앱을 쓰기 전이라 기록이 없습니다");
  // 막대 — 기성·입금·원가 세 줄, 열두 달. 열 수 없는 달(첫 현장 시작 전)은 눌러도 ‘볼 수 없습니다’로 가지 않게 잠근다 (D-110)
  const bars = page.getByTestId("year-chart").getByRole("button");
  await expect(bars).toHaveCount(36);
  await expect(bars.first()).toBeDisabled();
  await expect(bars.nth(11)).toBeEnabled();

  // 엑셀 — 파일을 받아 다시 읽는다
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("year-xlsx").click()]);
  expect(dl.suggestedFilename()).toMatch(/^한해정리_2026년_.*\.xlsx$/);
  await expect(page.getByText(/2026년 정리 엑셀을 내려받았습니다 — 합계 18개가 화면과 같음/)).toBeVisible();
  const sheets = await readXlsx(new Uint8Array(readFileSync((await dl.path())!)));
  expect(sheets.map((s) => s.name)).toEqual(["안내", "현장별", "거래처별", "달마다", "기성", "입금", "원가 항목별", "노무비 명세서"]);
  const siteRows = sheets[1].rows;
  expect(siteRows.length - 2).toBe(await page.getByTestId("year-site-row").count());

  // 달을 누르면 그 달 보고서, 뒤로 가면 한 해
  const row = page.locator('[data-testid="year-month-row"][data-month="2026-12"]');
  await row.getByRole("button").click();
  await expect(page).toHaveURL(/\/report\?month=2026-12$/);
  await expect(page.getByTestId("report-month-summary")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("year-summary")).toBeVisible();
  await expect(page.getByTestId("report-month")).toHaveValue("2026");

  // 월 마감에서 바로 가기 · 잘못된 해
  await page.goto("/close?month=2026-12");
  await page.getByTestId("close-doc-ceo-year").click();
  await expect(page.getByTestId("year-summary")).toBeVisible();
  await page.goto("/report?year=1999");
  await expect(page.getByTestId("report-bad-month")).toBeVisible();
  await expect(page.getByTestId("report-summary")).toBeVisible();
});

test("한 해 보기 — 휴대폰에서 옆으로 넘치지 않고, 진행 중인 해는 오늘까지라고 적힌다", async ({ page }) => {
  await startAt(page, "2026-12-29T01:00:00Z", "manager");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/report?year=2026");
  await expect(page.getByTestId("year-headline")).toContainText("2026.12.29까지");
  await expect(page.locator('[data-testid="year-month-row"][data-month="2026-12"]')).toHaveAttribute("data-state", "running");
  expect(await noOverflow(page)).toBe(true);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("year-xlsx")).toBeHidden();
  await expect(page.getByTestId("year-summary")).toBeVisible();
});

test("한 해 보기 — 현장 직원에게는 열리지 않는다", async ({ page }) => {
  await startAt(page, "2026-12-29T01:00:00Z", "field");
  await page.goto("/report?year=2026");
  await expect(page.locator("#main h1").first()).toBeVisible();
  await expect(page.getByTestId("year-summary")).toHaveCount(0);
});
