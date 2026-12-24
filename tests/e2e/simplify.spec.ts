/** D-104: 본사 화면 간소화 — 왼쪽 메뉴 접기 · 대시보드 맨 위 인사·할 일 · 화면 설명 한 줄 · 휴대폰 현장 목록 작은 카드 */
import { test, expect, type Page } from "./demoTest";

const PREFS = "tk-site-intel:prefs:v1";
const DB = "tk-site-intel:db:v1";
const FOLDS = "tk-site-intel:nav-open:v1";

async function freshStart(page: Page, prefs: Record<string, unknown> = {}) {
  await page.goto("/dashboard");
  await page.evaluate(
    ([pk, dk, fk, p]) => {
      localStorage.removeItem(dk as string);
      localStorage.removeItem(fk as string);
      sessionStorage.clear();
      localStorage.setItem(pk as string, JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: "ceo", deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2, ...(p as object) }));
    },
    [PREFS, DB, FOLDS, prefs] as const,
  );
}

test("왼쪽 메뉴: 자주 쓰는 9개만 보이고 나머지 묶음은 접힘 → 누르면 펼치고 기억 · 지금 화면 묶음은 저절로 펼침", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshStart(page);
  await page.goto("/dashboard");
  const side = page.getByTestId("sidebar");
  await expect(page.getByTestId("nav-pinned").locator('a[data-testid^="nav-"]')).toHaveCount(9);
  await expect(side).not.toContainText("AX·성과");
  // 접힌 묶음: 안의 메뉴는 안 보이고 개수만
  await expect(page.getByTestId("nav-group-ops")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("nav-daily")).toHaveCount(0);
  await expect(page.getByTestId("nav-group-admin")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("nav-audit")).toHaveCount(0);
  // 펼치면 이 브라우저가 기억
  await page.getByTestId("nav-group-ops").click();
  await expect(page.getByTestId("nav-daily")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("nav-group-ops")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("nav-daily")).toBeVisible();
  // 접힌 묶음 안의 화면으로 가면 그 묶음이 저절로 펼쳐지고, 제목 위에 묶음 이름
  await page.goto("/audit");
  await expect(page.getByTestId("nav-group-admin")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("nav-audit")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("page-eyebrow")).toContainText("관리·문서");
  // 거기서 접으면 이 화면에서만 접힌다 (다른 화면에 가면 기억대로)
  await page.getByTestId("nav-group-admin").click();
  await expect(page.getByTestId("nav-audit")).toHaveCount(0);
  // 자주 쓰는 메뉴 화면은 제목 위 묶음 이름이 없다
  await page.getByTestId("nav-payroll").click();
  await expect(page).toHaveURL(/\/payroll/);
  await expect(page.getByTestId("page-eyebrow")).not.toContainText("현장 기록");
});

test("휴대폰 전체 메뉴: 자주 쓰는 메뉴 + 접는 묶음 (설명 줄 없이)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await freshStart(page, { deviceView: "mobile" });
  await page.goto("/dashboard");
  await page.getByTestId("mobile-menu-button").click();
  const drawer = page.getByTestId("mobile-drawer");
  await expect(drawer.getByTestId("drawer-pinned").locator("a")).toHaveCount(9);
  await expect(drawer.getByTestId("drawer-photos")).toHaveCount(0);
  await drawer.getByTestId("drawer-group-ops").click();
  await drawer.getByTestId("drawer-photos").click();
  await expect(page).toHaveURL(/\/photos/);
  await expect(drawer).toHaveCount(0);
});

test("대시보드 맨 위: 인사 · 날짜 · 오늘 처리할 일 N건 = 처리 대기 합계 · 0건 칸은 접어 둠", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshStart(page);
  await page.goto("/dashboard");
  await expect(page.getByTestId("dash-greeting")).toContainText("안녕하세요");
  await expect(page.getByText("건설의 오늘을")).toHaveCount(0);
  await expect(page.getByTestId("dash-today")).toContainText("11월 4일 (수)");
  const board = page.getByTestId("pending-board");
  const total = (await board.locator("h2").innerText()).match(/(\d+)건/)?.[1];
  expect(Number(total)).toBeGreaterThan(0);
  await expect(page.getByTestId("dash-todo")).toHaveText(new RegExp(`오늘 처리할 일 ${total}건`));
  // 보이는 칸은 모두 1건 이상
  const nums = await board.locator('a[data-testid^="pending-"] b').allInnerTexts();
  expect(nums.length).toBeGreaterThan(0);
  expect(nums.every((n) => Number(n) > 0)).toBe(true);
  // ‘0건 항목 보기’로 확인한 항목까지 볼 수 있다
  await board.getByTestId("pending-show-zero").click();
  const all = await board.locator('a[data-testid^="pending-"] b').allInnerTexts();
  expect(all.length).toBeGreaterThan(nums.length);
  expect(all.some((n) => n === "0")).toBe(true);
  // 누르면 처리 대기로
  await page.getByTestId("dash-todo").click();
  await expect(page).toHaveURL(/#pending$/);
});

test("화면 설명: 본사는 한 줄 + ‘자세히’, 현장 직원 화면은 그대로 다 보임", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await freshStart(page, { deviceView: "mobile" });
  await page.goto("/payroll");
  const desc = page.getByTestId("page-desc");
  const toggle = page.getByTestId("page-desc-toggle");
  await expect(toggle).toHaveText("자세히");
  const short = (await desc.boundingBox())!.height;
  expect(short).toBeLessThan(32);
  await toggle.click();
  await expect(toggle).toHaveText("접기");
  await expect.poll(async () => (await desc.boundingBox())!.height).toBeGreaterThan(short * 2);
  // 현장 직원: 접지 않는다
  await freshStart(page, { deviceView: "mobile", role: "field" });
  await page.goto("/sites");
  await expect(page.getByText("카드를 누르면 손익·원가·공정 상세로 이동합니다.")).toBeVisible();
  await expect(page.getByTestId("page-desc-toggle")).toHaveCount(0);
});

test("휴대폰 현장 관리: 본사는 작은 카드로 현장 3곳이 첫 화면에 · 그림 표시는 목록 위 한 줄 · 현장 직원은 그대로", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await freshStart(page, { deviceView: "mobile" });
  await page.goto("/sites");
  await expect(page.getByTestId("sites-illust-note")).toContainText("실제 현장 사진 아님");
  for (const id of ["site-a", "site-b", "site-c"]) {
    const box = (await page.getByTestId(`site-card-${id}`).boundingBox())!;
    expect(box.height).toBeLessThan(230);
    expect(box.y + box.height).toBeLessThan(844);
  }
  await expect(page.getByTestId("site-card-money-site-a")).toContainText("이익률");
  // 현장 직원 ‘내 현장’: 예전 큰 카드 그대로
  await freshStart(page, { deviceView: "mobile", role: "field" });
  await page.goto("/sites");
  await expect(page.getByTestId("sites-illust-note")).toHaveCount(0);
  const card = page.locator('[data-testid^="site-card-"]').first();
  await expect(card).toContainText("일러스트 · 실제 현장 사진 아님");
  expect((await card.boundingBox())!.height).toBeGreaterThan(250);
});
