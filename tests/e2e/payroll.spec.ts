/** D-98 노무비 명세서 — 가상 명세서 → 이 컴퓨터에서 검산·집계 → 현장 연결 → 원가 맞춤 → 보고서(날짜 대조) → 월 마감 ‘명세서 기준’ → 취소 */
import { test, expect, type Page } from "./demoTest";
import { buildSamplePayrollXml, SAMPLE_NAMES } from "../../src/lib/domain/payroll";

const PREFS = "tk-site-intel:prefs:v1";
const DB = "tk-site-intel:db:v1";

async function freshStart(page: Page, role = "manager") {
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

test("D-98 가상 명세서 올리기 → 검산 10/10 · 개인정보 안 보냄 · 현장 자동 연결 → 원가 맞춤 → 보고서·날짜 대조 → 월 마감 → 취소", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshStart(page);
  // 명세서를 올리기 전에는 대시보드에 노무비 카드가 없다 (기존 대시보드 그대로 · D-99)
  await page.goto("/dashboard");
  await expect(page.getByTestId("kpi-strip")).toBeVisible();
  await expect(page.getByTestId("dash-payroll")).toHaveCount(0);
  await page.goto("/payroll");
  await expect(page.getByTestId("payroll-intro")).toBeVisible();
  await page.getByTestId("payroll-try-sample").click();

  const pv = page.getByTestId("payroll-preview");
  await expect(pv).toContainText("2026년 10월 명세서");
  // 검산: 모두 맞음
  await expect(pv.getByTestId("payroll-check")).toHaveCount(10);
  await expect(pv.locator('[data-testid="payroll-check"][data-level="warn"]')).toHaveCount(0);
  // 보낼 내용 — 이름·주민번호가 없다
  await pv.getByTestId("payroll-show-json").click();
  const sent = await pv.getByTestId("payroll-sent-json").innerText();
  for (const n of SAMPLE_NAMES) expect(sent).not.toContain(n);
  expect(sent).not.toMatch(/\d{6}-[1-4]/);
  expect(sent).toContain('"gross"');
  // 현장 자동 연결 — 이름이 비슷한 현장, 본사는 넣지 않음
  const rows = pv.getByTestId("payroll-map-row");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0).getByTestId("payroll-site-select")).toHaveValue("site-a");
  await expect(rows.nth(1).getByTestId("payroll-site-select")).toHaveValue("site-b");
  await expect(rows.nth(2).getByTestId("payroll-site-select")).toHaveValue("site-c");
  await expect(rows.nth(3).getByTestId("payroll-site-select")).toHaveValue("");
  await expect(rows.nth(1).getByTestId("payroll-plan")).toContainText("이미 들어온 노무비 2,100만");
  await expect(rows.nth(1).getByTestId("payroll-plan")).toContainText("더함");

  // 서버(DEMO는 이 브라우저 저장소)로 가는 값에도 이름이 없다
  await pv.getByTestId("payroll-submit").click();
  const rep = page.getByTestId("payroll-report");
  await expect(rep).toHaveAttribute("data-month", "2026-10");
  const stored = await page.evaluate((k) => localStorage.getItem(k) ?? "", DB);
  expect(stored).toContain("laborStatements");
  for (const n of SAMPLE_NAMES) expect(stored).not.toContain(n);

  // 보고서: 원가 반영 알림 · 현장별 · B현장 날짜 대조 2일
  await expect(rep.locator('[data-testid="payroll-insight"][data-key="applied"]')).toContainText("빠져 있던");
  await expect(rep.locator('[data-testid="payroll-insight"][data-key="cross"]')).toContainText("B현장의 직영 작업 인원 알림과 날짜별로 맞춰 보니 27일 중 2일이 다릅니다");
  await expect(rep.getByTestId("payroll-site-row")).toHaveCount(4);
  await expect(rep.getByTestId("payroll-applied")).toHaveCount(3);
  const bRow = rep.getByTestId("payroll-day-row").filter({ hasText: "B현장" });
  await expect(bRow.locator("td[data-flag]")).toHaveCount(2);
  await expect(rep.locator('[data-testid="payroll-cross"][data-code="00102"]')).toContainText("10/2(금) 명세서 4명 > 작업 인원 알림 3명");
  await expect(rep.locator('[data-testid="payroll-cross"][data-code="00101"]')).toContainText("직영 작업 인원 알림이 없어");
  // CSV
  const dl = page.waitForEvent("download");
  await rep.getByTestId("payroll-csv").click();
  expect((await dl).suggestedFilename()).toBe("노무비명세서_집계_2026-10.csv");

  // 월 마감: 10월 노무 ‘명세서 기준’ (B현장)
  await page.goto("/close");
  const closeB = page.locator('[data-testid="close-labor-row"][data-site="site-b"]');
  await expect(closeB.getByTestId("close-statement")).toContainText("명세서 기준");

  // 대시보드: 10월 실제 노무비 카드 (D-99) — 현장 3곳 · B현장은 작업 인원 알림과 다른 날 2일 · 지난 달 명세서가 있으므로 ‘아직’ 줄 없음
  await page.goto("/dashboard");
  const dash = page.getByTestId("dash-payroll");
  await expect(dash).toHaveAttribute("data-month", "2026-10");
  await expect(dash.getByTestId("dash-payroll-site")).toHaveCount(3);
  const dashB = dash.locator('[data-testid="dash-payroll-site"][data-site="site-b"]');
  await expect(dashB).toContainText("작업 인원 알림과 다른 날 2일");
  await expect(dash.getByTestId("dash-payroll-due")).toHaveCount(0);
  await expect(dash.getByTestId("dash-payroll-added")).toContainText("원가에 있었음");
  // 현장을 누르면 현장 상세 ‘원가’ — 달별 실제 지급
  await dashB.click();
  await expect(page).toHaveURL(/\/sites\/site-b\?tab=cost/);
  await expect(page.locator('[data-testid="site-payroll-row"][data-month="2026-10"]')).toContainText("2026년 10월");
  await expect(page.getByTestId("site-payroll-budget")).toContainText("노무 실행예산");
  // 휴대폰 폭에서도 가로 넘침 없음
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("site-payroll")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.goto("/dashboard");
  await expect(page.getByTestId("dash-payroll")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 900 });

  // 같은 달 다시 올리기 → ‘새 명세서로 바꾸기’
  await page.goto("/payroll");
  await page.getByTestId("payroll-try-sample-more").click(); // 9월
  await expect(page.getByTestId("payroll-preview")).toContainText("2026년 9월 명세서");
  await page.getByTestId("payroll-month").fill("2026-10");
  await expect(page.getByTestId("payroll-replace-note")).toBeVisible();
  await expect(page.getByTestId("payroll-submit")).toContainText("새 명세서로 바꾸기");
  // 9월 기간이 적힌 파일은 10월로 올릴 수 없다 (D-103 — 다른 달 파일로 10월 원가가 바뀌는 것을 막음)
  await expect(page.getByTestId("payroll-period-clash")).toBeVisible();
  await expect(page.getByTestId("payroll-submit")).toBeDisabled();
  await page.getByTestId("payroll-cancel").click();

  // 취소 → 원래대로 (기록은 ‘취소함’으로 남음)
  await page.getByTestId("payroll-undo").click();
  await page.getByTestId("payroll-undo-confirm").click();
  await expect(page.getByTestId("payroll-intro")).toBeVisible();
  await expect(page.locator('[data-testid="payroll-history-row"][data-state="undone"]')).toHaveCount(1);
  await page.goto("/close");
  await expect(page.locator('[data-testid="close-labor-row"][data-site="site-b"]').getByTestId("close-statement")).toHaveCount(0);
  // 취소하면 대시보드 카드·현장 상세 표도 사라진다
  await page.goto("/dashboard");
  await expect(page.getByTestId("kpi-strip")).toBeVisible();
  await expect(page.getByTestId("dash-payroll")).toHaveCount(0);
  await page.goto("/sites/site-b?tab=cost");
  await expect(page.getByTestId("cost-table")).toBeVisible();
  await expect(page.getByTestId("site-payroll")).toHaveCount(0);
});

test("D-98 파일 올리기: 세무사 명세서 모양 파일은 읽고, 다른 파일은 알기 쉬운 말로 거절 · 끝나지 않은 달은 올릴 수 없음 · 휴대폰 폭", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await freshStart(page);
  await page.goto("/payroll");
  await page.getByTestId("payroll-file").setInputFiles({ name: "메모.txt", mimeType: "text/plain", buffer: Buffer.from("그냥 글입니다") });
  await expect(page.getByTestId("payroll-read-error")).toBeVisible();
  // 이번 달(11월) 명세서 — 미리보기는 되지만 올리기는 막힘
  const xml = buildSamplePayrollXml({ month: "2026-11", company: "가상회사(주)", withTotal: true, sheets: [{ code: "00087", client: "가상건설", name: "가상 현장 A", workers: [{ name: "가나다", job: "용접공", birth: "800101-1", rate: 250_000, days: { 2: 1, 3: 1 } }] }] });
  await page.getByTestId("payroll-file").setInputFiles({ name: "202611_노무비.xls", mimeType: "application/vnd.ms-excel", buffer: Buffer.from(xml) });
  await expect(page.getByTestId("payroll-preview")).toContainText("2026년 11월 명세서");
  await expect(page.getByTestId("payroll-preview")).toContainText("50만");
  await expect(page.getByTestId("payroll-submit")).toBeDisabled();
  await expect(page.getByText("11월이 아직 끝나지 않았습니다")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("D-103 실제 파일에서 생길 일: 다른 회사 상호·기간과 다른 달은 알리고, 이름만 비슷한 현장은 ‘맞추기’를 사람이 켠다", async ({ page }) => {
  await freshStart(page);
  await page.goto("/payroll");
  const xml = buildSamplePayrollXml({ month: "2026-10", company: "다른회사(주)", withTotal: true, sheets: [{ code: "00087", client: "가상 A건설", name: "가상 현장 A 물류센터 창호", workers: [{ name: "가나다", job: "용접공", birth: "800101-1", rate: 250_000, days: { 2: 1, 3: 1 } }] }] });
  await page.getByTestId("payroll-file").setInputFiles({ name: "202610_노무비.xls", mimeType: "application/vnd.ms-excel", buffer: Buffer.from(xml) });
  await expect(page.getByTestId("payroll-preview")).toContainText("2026년 10월 명세서");
  await expect(page.getByTestId("payroll-preview")).toContainText("명세서 기간 2026.10.01~2026.10.31");
  await expect(page.getByTestId("payroll-company-clash")).toBeVisible();
  // 이름이 비슷한 현장은 골라 두지만 원가 맞추기는 꺼 둔다
  await expect(page.getByTestId("payroll-site-select")).toHaveValue("site-a");
  await expect(page.getByTestId("payroll-why")).toHaveAttribute("data-why", "name");
  await expect(page.getByTestId("payroll-apply")).not.toBeChecked();
  await expect(page.getByTestId("payroll-submit")).toBeEnabled();
  // 기간(10월)과 다른 달을 고르면 올릴 수 없다
  await page.getByTestId("payroll-month").fill("2026-09");
  await expect(page.getByTestId("payroll-period-clash")).toBeVisible();
  await expect(page.getByTestId("payroll-submit")).toBeDisabled();
  await page.getByTestId("payroll-month").fill("2026-10");
  await expect(page.getByTestId("payroll-period-clash")).toHaveCount(0);
  // 사람이 켜면 원가 맞춤 계획이 보이고 올릴 수 있다
  await page.getByTestId("payroll-apply").check();
  await expect(page.getByTestId("payroll-plan")).toBeVisible();
  await expect(page.getByTestId("payroll-submit")).toBeEnabled();
});

test("D-98 현장소장·발주처는 노무비 명세서 메뉴·화면이 없다", async ({ page }) => {
  for (const role of ["field", "partner"]) {
    await freshStart(page, role);
    await page.goto("/payroll");
    await expect(page.getByTestId("payroll-intro")).toHaveCount(0);
    await expect(page.locator('a[href="/payroll"]')).toHaveCount(0);
  }
});
