/**
 * AX 상세설계서 (D-59) — 8개 장, 권한표·데이터 표가 시스템 정의만큼 나오고, 금액 없음, 인쇄 12장 이내, 현장 직원 차단
 */
import { test, expect, type Page } from "./demoTest";

const PREFS = "tk-site-intel:prefs:v1";
async function start(page: Page, role: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/dashboard");
  await page.evaluate(
    ([pk, r]) => {
      localStorage.clear();
      localStorage.setItem(pk, JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: r, deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 }));
    },
    [PREFS, role] as const,
  );
}

test("상세설계서: 8개 장 · 권한표·데이터 표 · 금액 없음 · 인쇄 12장 이내", async ({ page }) => {
  await start(page, "manager", 1280);
  await page.goto("/design");
  const doc = page.getByTestId("design-doc");
  for (const id of ["design-overview", "design-flows", "design-screens", "design-permissions", "design-data", "design-modules", "design-security", "design-infra", "design-sign"]) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId("design-client")).toContainText("태강지엘텍");
  await expect(page.getByTestId("design-role")).toHaveCount(4);
  await expect(page.getByTestId("design-flow")).toHaveCount(8); // D-119 청구·수금 · 노무비 명세서·월 마감 · 하자보수 흐름
  await expect(page.getByTestId("design-perm")).toHaveCount(88); // 명령 81 + 계정·백업·가입 승인·알림 7 (D-111 받을 돈 기록 1 · D-97 · D-98 노무비 명세서 올리기·취소 2 · D-101 노무비 속도 그대로 두기 1) (D-79 노무 정산 · D-80 출퇴근 여러 건 정정 · D-81 팀 붙이기 · D-82 월 마감 기록 3 · D-84 변경공사 만들기·기록·청구 안 함 · D-88 증빙 파일 올리기·지우기·고치기 · D-89 기성·입금 취소·유보금·공제 4)
  await expect(page.getByTestId("design-collection")).toHaveCount(33); // D-98 노무비 명세서 집계 · D-79 잔여예상 재추정 이력 · D-82 월 마감 기록 · D-85 예상이익 조정 기록 · D-88 변경공사 증빙 파일 · D-89 유보금·공제·취소한 기성·입금
  await expect(page.getByTestId("design-module")).toHaveCount(7);
  // 현장 직원은 기성 청구 불가, 출근은 본인만
  const billing = page.getByTestId("design-perm").filter({ hasText: "기성 청구 등록" });
  await expect(billing.locator('[data-role="field"]')).toHaveAttribute("data-allow", "no");
  await expect(page.getByTestId("design-perm").filter({ hasText: /^출근/ }).locator('[data-role="field"]')).toHaveAttribute("data-allow", "own");
  await expect(page.getByTestId("design-foot")).toContainText("DEMO");
  const text = (await doc.innerText()).replace(/\s+/g, " ");
  expect(text).not.toMatch(/\d[\d,]*\s*(만\s*)?원(?![가-힣])|\d\s*억/);
  const pdf = await page.pdf({ format: "A4", printBackground: true, margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } });
  expect((pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length).toBeLessThanOrEqual(12);
});

test("상세설계서: 휴대폰 폭 넘침 없음 · 현장 직원은 못 봄", async ({ page }) => {
  await start(page, "ceo", 390);
  await page.goto("/design");
  await expect(page.getByTestId("design-perm").first()).toBeAttached();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
  await page.evaluate(([pk]) => localStorage.setItem(pk, JSON.stringify({ ...JSON.parse(localStorage.getItem(pk)!), role: "field" })), [PREFS] as const);
  await page.goto("/design");
  await expect(page.getByTestId("access-denied")).toBeVisible();
});
