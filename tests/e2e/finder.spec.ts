/** D-117: 찾기 — 할 일을 적으면 그 화면의 그 자리로 · 글쇠만으로 · 휴대폰 메뉴에서도 · 현장 직원에게는 본사 일이 안 나온다 */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { FIND_TASKS } from "../../src/lib/domain/finder";

const PREFS = "tk-site-intel:prefs:v1";
async function start(page: Page, o: { width?: number; height?: number; role?: string; fontScale?: string } = {}) {
  await page.clock.install({ time: new Date("2026-11-04T01:00:00Z") });
  await page.setViewportSize({ width: o.width ?? 1440, height: o.height ?? 900 });
  await page.addInitScript(
    ([k, r, f]) => localStorage.setItem(k, JSON.stringify({ theme: "onyx-gold", fontScale: f, reduceMotion: true, role: r, deviceView: "pc", mobilePersona: "same", tutorialDone: true, privacyRead: true })),
    [PREFS, o.role ?? "ceo", o.fontScale ?? "md"] as const,
  );
}

test("목록에 있는 일은 모두 그 화면이 열리고, 자리가 있으면 그 자리가 보인다", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await start(page);
  // 화면이 다 뜬 뒤에 친다 (뜨는 중에 친 글자는 지워진다)
  const home = async () => {
    await page.goto("/dashboard");
    await expect(page.locator("main h1").first()).toBeVisible();
  };
  await home();
  const box = page.getByTestId("global-search");
  for (const t of FIND_TASKS.filter((x) => x.only !== "live")) {
    // 거래처에 보일 화면(발주처 포털·보고서)에는 본사 찾기 칸이 없다
    if (!(await box.isVisible())) await home();
    await box.fill(t.label);
    await page.getByTestId("find-item").filter({ hasText: t.label }).first().click();
    const [path, hash] = t.href.split("#");
    await expect(page, t.label).toHaveURL(new RegExp(`${path.replace(/[/?]/g, "\\$&")}(\\?|#|$)`));
    await expect(page.locator("main h1, main h2").first(), t.label).toBeVisible();
    if (hash) await expect(page.locator(`#${hash}`), `${t.label} 자리`).toBeInViewport({ timeout: 4000 });
  }
  expect(errors).toEqual([]);
});

test("글쇠만으로: 화살표로 고르고 Enter · 같은 화면의 다른 탭으로도 간다 · Esc는 닫는다", async ({ page }) => {
  await start(page);
  await page.goto("/sites/site-c");
  await expect(page.getByTestId("tab-cost")).toBeVisible();
  const box = page.getByTestId("global-search");
  await box.focus();
  // 비어 있을 때는 찾기 어려운 일 몇 가지를 보여 준다
  await expect(page.getByTestId("find-item")).toHaveCount(7);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("find-item")).toHaveCount(0);
  await box.fill("C현장 원가");
  await expect(box).toHaveAttribute("aria-expanded", "true");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/sites\/site-c\?tab=cost$/);
  await expect(page.getByTestId("tab-cost")).toHaveAttribute("aria-selected", "true");
  // 탭을 손으로 바꾼 뒤 같은 것을 다시 찾아도 그 탭으로
  await page.getByTestId("tab-overview").click();
  await box.fill("C현장 원가");
  await box.press("Enter");
  await expect(page.getByTestId("tab-cost")).toHaveAttribute("aria-selected", "true");
  await box.fill("C현장 청구서");
  await box.press("ArrowDown");
  await expect(page.locator('[data-testid="find-item"][aria-selected="true"]')).toContainText("기성 청구서 만들기");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/finance\/invoice\?id=/);
  await box.fill("없는말없는말");
  await expect(page.getByText("‘없는말없는말’ 검색 결과가 없습니다.")).toBeVisible();
});

for (const fontScale of ["md", "xl"])
  test(`휴대폰: 전체 메뉴 맨 위에서 찾는다 (폭 ${fontScale === "xl" ? 320 : 390}px · 글씨 ${fontScale})`, async ({ page }) => {
    await start(page, { width: fontScale === "xl" ? 320 : 390, height: 780, fontScale });
    await page.goto("/dashboard");
    await expect(page.locator("main h1").first()).toBeVisible();
    await page.getByRole("button", { name: "전체 메뉴 열기" }).click();
    const drawer = page.getByTestId("mobile-drawer");
    const box = drawer.getByTestId("menu-search");
    await box.fill("유보금");
    const item = drawer.getByTestId("find-item").first();
    await expect(item).toContainText("유보금 · 공제 보기");
    const r = (await item.boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(fontScale === "xl" ? 320 : 390);
    expect(r.height).toBeGreaterThanOrEqual(44);
    // Esc는 찾기부터 닫고, 메뉴는 그대로
    await box.press("Escape");
    await expect(box).toHaveValue("");
    await expect(drawer).toBeVisible();
    await box.fill("유보금");
    await item.click();
    await expect(drawer).toHaveCount(0);
    await expect(page.locator("#withheld")).toBeInViewport();
  });

test("현장 직원의 찾기에는 본사 일이 나오지 않는다", async ({ page }) => {
  await start(page, { role: "field" });
  await page.goto("/sites");
  const box = page.getByTestId("global-search");
  await box.click();
  await expect(page.getByTestId("find-item")).toHaveCount(0);
  for (const q of ["청구서", "백업", "C건설(주)"]) {
    await box.fill(q);
    await expect(page.getByTestId("find-item").filter({ hasText: /화면|거래처|변경공사/ })).toHaveCount(0);
  }
});

test("찾기 목록이 열린 채로도 접근성 위반이 없다 (PC · 휴대폰 메뉴)", async ({ page }) => {
  await start(page);
  const scan = async () => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
  await page.goto("/dashboard");
  await expect(page.locator("main h1").first()).toBeVisible();
  const bar = page.getByTestId("global-search");
  await bar.fill("청구");
  await bar.press("ArrowDown");
  expect(await scan()).toEqual([]);
  await bar.fill("없는말없는말");
  expect(await scan()).toEqual([]);
  await bar.press("Escape");
  await page.setViewportSize({ width: 390, height: 780 });
  await page.getByRole("button", { name: "전체 메뉴 열기" }).click();
  await page.getByTestId("menu-search").fill("청구");
  await expect(page.getByTestId("mobile-drawer").getByTestId("find-item").first()).toBeVisible();
  expect(await scan()).toEqual([]);
});

test("이미 보고 있는 화면에서 골라도 움직인다 · ‘뒤로’ 하면 앞의 탭으로 · 목록은 Esc와 탭 글쇠로 닫힌다", async ({ page }) => {
  await start(page);
  await page.goto("/finance");
  await expect(page.getByTestId("finance-totals")).toBeVisible();
  const box = page.getByTestId("global-search");
  const pick = async (q: string) => {
    await box.fill(q);
    await page.getByTestId("find-item").first().click();
  };
  // 아래쪽을 보고 있다가 같은 화면의 일을 고르면 맨 위 단추가 보이게
  await page.locator("#withheld").scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  await pick("입금 등록하기");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(50);
  // 지시·확인: 같은 화면의 다른 탭
  await pick("출퇴근 수정 요청");
  await expect(page.getByTestId("ord-tab-fixes")).toHaveAttribute("aria-checked", "true");
  await pick("작업지시 보내기");
  await expect(page.getByTestId("ord-tab-orders")).toHaveAttribute("aria-checked", "true");
  // 현장 상세: 탭으로 간 뒤 ‘뒤로’ · 현장 자체를 고르면 첫 탭
  await page.goto("/sites/site-c");
  await expect(page.getByTestId("tab-overview")).toHaveAttribute("aria-selected", "true");
  await pick("C현장 원가");
  await expect(page.getByTestId("tab-cost")).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page.getByTestId("tab-overview")).toHaveAttribute("aria-selected", "true");
  await pick("C현장 원가");
  await expect(page.getByTestId("tab-cost")).toHaveAttribute("aria-selected", "true");
  await box.fill("C현장");
  await page.getByTestId("find-item").filter({ hasText: "공공청사" }).click();
  await expect(page.getByTestId("tab-overview")).toHaveAttribute("aria-selected", "true");
  // 글쇠: 탭을 누르면 목록이 닫히고 다음 단추로 간다
  await box.focus();
  await expect(page.getByTestId("find-item").first()).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("find-item")).toHaveCount(0);
});

test("찾기에서 고른 보고는 접혀 있어도 그 줄이 보인다", async ({ page }) => {
  await start(page);
  await page.goto("/dashboard");
  await expect(page.locator("main h1").first()).toBeVisible();
  // 보고가 많은 현장의 가장 오래된 보고
  const old = await page.evaluate(() => {
    const raw = Object.entries(localStorage).find(([, v]) => v.includes('"reports"') && v.includes('"workDone"'));
    const db = JSON.parse(raw![1]);
    const reps = (db.db ?? db.data ?? db).reports.filter((r: { status: string; importBatchId?: string }) => r.status === "submitted" && !r.importBatchId);
    const by: Record<string, { id: string; siteId: string; workDone: string; createdAt: string }[]> = {};
    for (const r of reps) (by[r.siteId] ??= []).push(r);
    const list = Object.values(by).sort((a, b) => b.length - a.length)[0].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { id: list[0].id, siteId: list[0].siteId, text: list[0].workDone, n: list.length };
  });
  await page.goto(`/sites/${old.siteId}`);
  await expect(page.getByTestId("tab-overview")).toBeVisible();
  await page.getByTestId("global-search").fill(old.text);
  await page.locator(`[data-testid="find-item"][href*="report-${old.id}"]`).click();
  await expect(page.getByTestId("tab-reports")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(`#report-${old.id}`)).toBeInViewport();
});

test("최근에 생긴 것(D-122): 찾기에서 바로 펼쳐지고, 누르면 그 화면으로 · 현장 직원 안내에는 없음", async ({ page }) => {
  await start(page, { role: "manager" });
  await page.goto("/dashboard");
  await expect(page.locator("main h1").first()).toBeVisible();
  await page.getByTestId("global-search").fill("새로 생긴");
  await page.getByTestId("find-item").first().click();
  await expect(page).toHaveURL(/\/help#new$/);
  const list = page.getByTestId("whats-new");
  await expect(list).toBeVisible();
  await expect(list.getByTestId("new-item").filter({ hasText: "저장 공간" })).toHaveCount(0); // 시연판에는 DB가 없다
  await list.getByTestId("new-item").filter({ hasText: "기성 청구서 한 장" }).click();
  await expect(page).toHaveURL(/\/finance\/invoice/);
});

test("최근에 생긴 것은 본사 안내에만 있다", async ({ page }) => {
  await start(page, { role: "field", width: 390, height: 844 });
  await page.goto("/help");
  await expect(page.getByTestId("help-manual")).toBeVisible();
  await expect(page.getByTestId("fold-new")).toHaveCount(0);
});
