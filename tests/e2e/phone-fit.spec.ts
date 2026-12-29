/** D-108: 실제로 쓰는 휴대폰 — 작은 화면 + 가장 큰 글씨 + 수백억 금액에서도 옆으로 밀리지 않는다 · 오래된 브라우저 안내 */
import { test, expect, type Page } from "@playwright/test";

const PREFS = "tk-site-intel:prefs:v1";
const DB = "tk-site-intel:db:v1";

async function start(page: Page, role: string, home: string) {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.addInitScript(
    ([k, r]) => localStorage.setItem(k, JSON.stringify({ theme: "onyx-gold", fontScale: "xl", reduceMotion: true, role: r, deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 })),
    [PREFS, role] as const,
  );
  await page.goto(home);
  await expect(page.locator("#main h1").first()).toBeVisible();
}

/** 금액을 20배로 — ‘231.72억 원’처럼 자릿수가 긴 회사 */
const enlarge = (page: Page) =>
  page.evaluate((k) => {
    const db = JSON.parse(localStorage.getItem(k)!);
    const big = (o: unknown): void => {
      if (Array.isArray(o)) o.forEach(big);
      else if (o && typeof o === "object")
        for (const [f, v] of Object.entries(o as Record<string, unknown>)) {
          if (typeof v === "number" && Math.abs(v) >= 100_000 && !/At$|bytes|size/i.test(f)) (o as Record<string, unknown>)[f] = v * 20;
          else big(v);
        }
    };
    for (const name of ["contracts", "budgets", "forecasts", "costEntries", "billings", "payments", "changeOrders", "baseline"]) big(db[name]);
    localStorage.setItem(k, JSON.stringify(db));
  }, DB);

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const [role, home, pages] of [
  ["manager", "/dashboard", ["/dashboard", "/sites", "/finance", "/labor", "/insights", "/my-actions", "/report", "/report?year=2026", "/close", "/settings"]],
  ["field", "/field", ["/field", "/field/report", "/my-actions", "/help"]],
  ["partner", "/partner", ["/partner", "/partner/report"]],
] as const) {
  test(`가장 큰 글씨 · 폭 360 · 큰 금액에서 옆으로 밀리지 않는다 (${role})`, async ({ page }) => {
    await start(page, role, home);
    await enlarge(page);
    for (const u of pages) {
      await page.goto(u);
      await expect(page.locator("#main h1").first()).toBeVisible();
      await expect.poll(() => sideways(page), { message: u, timeout: 3_000 }).toBeLessThanOrEqual(1);
    }
  });
}

test("오래된 브라우저: 흰 화면 대신 업데이트 방법을 알리고, ‘그래도 계속 보기’로 닫을 수 있다 · 새 브라우저에는 뜨지 않는다", async ({ page, browser }) => {
  await page.goto("/login");
  await expect(page.locator("#old-browser")).toHaveCount(0);
  const old = await browser.newContext({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1 KAKAOTALK 10.8.0", viewport: { width: 375, height: 667 } });
  const p = await old.newPage();
  // iOS 16.4 전의 사파리처럼 — 뒤쪽 탐색 정규식을 모르고, 앱 파일도 읽지 못한다
  await p.addInitScript(() => {
    const R = window.RegExp;
    window.RegExp = new Proxy(R, {
      construct(t, a: [string, string?]) {
        if (String(a[0]).includes("(?<!")) throw new SyntaxError("Invalid regular expression: invalid group specifier name");
        return new t(...a);
      },
    }) as RegExpConstructor;
  });
  await p.route("**/_next/static/chunks/**", (r) => r.abort());
  await p.goto("/login");
  const box = p.locator("#old-browser");
  await expect(box).toContainText("인터넷 앱이 오래되어 화면이 열리지 않을 수 있습니다");
  await expect(box).toContainText("iOS를 16.4 이상으로");
  // 아이폰은 어느 브라우저로 열어도 같다 — 안드로이드 카카오톡에서만 안내 (D-110)
  await expect(box).not.toContainText("다른 브라우저로 열기");
  await box.getByRole("button", { name: "그래도 계속 보기" }).click();
  await expect(box).toHaveCount(0);
  await old.close();
});

test("색만 조금 다른 브라우저(크롬 109)는 화면을 가리지 않는 띠로 한 번만 알린다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.addInitScript(() => {
    const real = CSS.supports.bind(CSS);
    CSS.supports = ((...a: [string, string?]) => (String(a[1] ?? a[0]).includes("color-mix") ? false : a[1] === undefined ? real(a[0]) : real(a[0], a[1]))) as typeof CSS.supports;
  });
  await page.goto("/login");
  const bar = page.locator("#old-browser");
  await expect(bar).toContainText("조금 다르게 보일 수 있습니다");
  // 화면 대부분은 그대로 쓸 수 있다
  expect((await bar.boundingBox())!.height).toBeLessThan(260);
  await bar.getByRole("button", { name: "알겠습니다" }).click();
  await expect(bar).toHaveCount(0);
  await page.reload();
  await expect(page.locator("form, h1").first()).toBeVisible();
  await expect(bar).toHaveCount(0);
});
