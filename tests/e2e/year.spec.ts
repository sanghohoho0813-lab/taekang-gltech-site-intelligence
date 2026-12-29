/** D-106: 해 넘김 — 새해 첫날(2027-01-01 금)과 1월 4일(월) 시계로 본사 화면을 연다 */
import { test as base, expect, type Page } from "@playwright/test";

const PREFS = "tk-site-intel:prefs:v1";
const DB = "tk-site-intel:db:v1";
const PC = { width: 1440, height: 900 };

/** 시계를 정해 놓고 시연 데이터를 새로 만든다 */
async function startAt(page: Page, iso: string) {
  await page.clock.install({ time: new Date(iso) });
  await page.setViewportSize(PC);
  await page.goto("/dashboard");
  await page.evaluate(
    ([pk, dk]) => {
      localStorage.removeItem(dk);
      localStorage.setItem(pk, JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: "manager", deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 }));
    },
    [PREFS, DB] as const,
  );
  await page.goto("/dashboard");
  await expect(page.getByTestId("pending-board")).toBeVisible();
}
const patchDb = (page: Page, fn: string) =>
  page.evaluate(
    ([dk, body]) => {
      const db = JSON.parse(localStorage.getItem(dk)!);
      new Function("db", body)(db);
      localStorage.setItem(dk, JSON.stringify(db));
    },
    [DB, fn] as const,
  );

base("새해 첫날: 출근한 사람이 없는 현장은 ‘미출근’으로 세지 않고, 아침 알림은 ‘쉼’으로 보인다", async ({ page }) => {
  await startAt(page, "2027-01-01T01:00:00Z");
  await patchDb(page, `db.attendance = db.attendance.filter((r) => r.workDate !== "2027-01-01")`);
  await page.goto("/attendance");
  await expect(page.getByText("오늘은 새해 첫날 — 출근한 사람이 있는 현장만 셉니다")).toBeVisible();
  await expect(page.getByText("출근 기록이 아직 없습니다")).toHaveCount(0);
  await page.goto("/settings");
  if ((await page.getByTestId("fold-brief").getAttribute("data-open")) !== "1") await page.getByTestId("fold-brief-toggle").click();
  await expect(page.getByTestId("brief-status")).toContainText("오늘은 새해 첫날 — 쉼");
});

base("1월 4일: 공정 일정의 ‘출근 기록이 없는 날’에 공휴일이 없고, 작년 변경공사 날짜에는 연도가 붙는다", async ({ page }) => {
  await startAt(page, "2027-01-04T01:00:00Z");
  await patchDb(
    page,
    `const days = ["2026-12-21","2026-12-22","2026-12-23","2026-12-24","2026-12-26","2026-12-28","2026-12-29","2026-12-31","2027-01-02"];
     const one = db.attendance.find((r) => r.siteId === "site-a");
     db.attendance = days.map((d, i) => ({ ...one, id: "yr" + i, workDate: d, inAt: d + "T00:00:00.000Z", outAt: d + "T08:00:00.000Z" }));
     const co = db.changeOrders.find((c) => c.status === "submitted");
     co.requestedAt = "2026-10-08T01:00:00.000Z"; co.submittedAt = "2026-10-08T01:00:00.000Z";`,
  );
  await page.goto("/schedule");
  const gap = page.locator('[data-testid="sched-site"][data-site="site-a"]').getByTestId("sched-gap");
  await expect(gap).toContainText("출근 기록이 없는 날 1일: 12/30");
  await page.goto("/finance");
  await expect(page.getByText(/발주처 청구 88일째 \(2026\.10\.8\)/).first()).toBeVisible();
  // 월 마감은 지난달(작년 12월)이 바로 열리고, 그 달 안의 날짜는 짧게
  await page.goto("/close");
  await expect(page.getByTestId("close-month")).toHaveValue("2026-12");
  await expect(page.getByText(/결정 전 변경공사 .*10\/8 요청/).first()).toBeVisible();
});
