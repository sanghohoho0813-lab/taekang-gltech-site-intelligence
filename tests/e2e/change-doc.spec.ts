/** D-115: 변경공사 승인 요청서·확인서 — 카드에서 바로 · 적은 글 기억 · 금액 변화 · 인쇄 한 장 · 안쪽 원가와 메모 없음 · 권한 · 휴대폰 */
import { test, expect, type Page } from "@playwright/test";

const PREFS = "tk-site-intel:prefs:v1";
async function start(page: Page, width = 1440, height = 900, role = "manager", fontScale = "md") {
  await page.clock.install({ time: new Date("2026-11-04T01:00:00Z") });
  await page.setViewportSize({ width, height });
  await page.addInitScript(
    ([k, r, f]) => localStorage.setItem(k, JSON.stringify({ theme: "onyx-gold", fontScale: f, reduceMotion: true, role: r, deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 })),
    [PREFS, role, fontScale] as const,
  );
}
const pages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

test("변경공사 카드 → 요청서: 적은 글은 남고, 계약금액 변화와 서명란, 인쇄 한 장", async ({ page }) => {
  await start(page);
  await page.goto("/finance");
  const card = page.getByTestId("change-order").filter({ hasText: "아트리움 유리 사양 변경" });
  await card.getByTestId("co-doc").click();
  await expect(page).toHaveURL(/\/finance\/change\?id=co-c-1/);
  await expect(page.getByTestId("change-title")).toHaveText("변경공사 승인 요청서");
  await expect(page.getByTestId("change-pay")).toContainText("일금 팔천팔백만원정 (₩88,000,000)");
  await expect(page.getByTestId("change-check")).toContainText("바뀐 내용과 까닭");
  const num = async (label: string) => Number((await page.getByTestId("change-table").getByRole("row", { name: new RegExp(`^${label}`) }).locator("td").innerText()).replace(/,/g, ""));
  expect((await num("변경 뒤 계약금액")) - (await num("원 계약금액"))).toBe(80_000_000);
  await page.getByLabel("문서에 적을 이름").fill("아트리움 유리 두께 변경");
  await page.getByLabel("바뀐 내용과 까닭").fill("10월 12일 현장 회의에서 감리단 요청\n- 유리 T24 → T28, 142㎡\n- 프레임 보강 H-150 6개소 추가\n- 실링 교체 380m\n- 크레인 하루 추가\n- 야간 작업 2일");
  await page.getByTestId("change-period").fill("준공일 10일 연장");
  // 부가세를 고른 것도 다시 열어 그대로 (독립 점검: 글만 남고 면세가 풀리던 것)
  await page.getByTestId("change-vat-exempt").click();
  await page.reload();
  await expect(page.getByTestId("change-pay")).toContainText("₩80,000,000");
  await page.getByTestId("change-vat-taxed").click();
  await expect(page.getByTestId("change-pay")).toContainText("₩88,000,000");
  const paper = page.getByTestId("change-paper");
  await expect(paper).toContainText("아트리움 유리 두께 변경");
  await expect(paper).toContainText("준공일 10일 연장");
  await expect(page.getByTestId("change-text")).toContainText("T28, 142㎡");
  await expect(page.getByTestId("change-check")).toHaveCount(0);
  await expect(page).toHaveTitle(/^변경공사승인요청서_.+_아트리움_유리_두께_변경_2026-11-04$/);
  // 거래처 문서에는 안쪽 말이 없다
  await expect(paper).not.toContainText(/원가|이익|메모|통화|검토 중/);
  await expect(page.getByTestId("change-sign")).toContainText("승인합니다");
  // 서명한 장만 남아도 무엇을 얼마에 승인했는지 보인다
  await expect(page.getByTestId("change-sign-what")).toContainText("아트리움 유리 두께 변경 · 공급가액 80,000,000원");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("change-options")).toBeHidden();
  expect(pages(await page.pdf({ format: "A4", printBackground: true, margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } }))).toBe(1);
  // 뽑았다고 상태가 바뀌지 않는다
  await page.emulateMedia({ media: "screen" });
  // 이름을 비우면 등록한 이름(안쪽 말일 수 있다)으로 되돌아가지 않는다
  await page.getByTestId("change-name").fill("");
  await expect(paper).not.toContainText("아트리움 유리 사양 변경");
  await expect(page.getByTestId("change-check")).toContainText("‘문서에 적을 이름’이 비어 있습니다");
  await page.goto("/finance");
  await expect(card).toHaveAttribute("data-status", "submitted");
  await expect(card).toContainText("아트리움 유리 사양 변경");
});

test("구두 승인으로 반영하면 확인서가 된다 — 승인 금액 · 서면이 필요하다고 알려 줌", async ({ page }) => {
  await start(page, 1440, 900, "ceo");
  await page.goto("/finance");
  const card = page.getByTestId("change-order").filter({ hasText: "아트리움 유리 사양 변경" });
  await card.getByTestId("co-approve").click();
  const dlg = page.getByTestId("co-status-modal");
  await dlg.locator("label").filter({ has: page.getByTestId("co-basis-verbal") }).click();
  await dlg.getByTestId("co-amt").fill("70000000");
  await dlg.getByTestId("co-status-note").fill("전화로 승인");
  await dlg.getByTestId("co-confirm").click();
  await expect(dlg).toHaveCount(0);
  await expect(card.getByTestId("co-paper")).toContainText("확인서 뽑기");
  await card.getByTestId("co-doc").click();
  await expect(page.getByTestId("change-title")).toHaveText("변경공사 확인서");
  await expect(page.getByTestId("change-pay")).toContainText("₩77,000,000");
  await expect(page.getByTestId("change-paper")).toContainText("승인했음을 확인합니다");
  await expect(page.getByTestId("change-paper")).toContainText("2026.11.04");
  // 날짜를 지우면 손으로 적는 칸 — 아무도 적지 않은 날짜에 서명받지 않게
  await page.getByTestId("change-approved-on").fill("");
  await expect(page.getByTestId("change-check")).toContainText("승인한 날이 비어 있어");
});

test("발주처가 앱으로 보낸 요청에서 만든 변경공사: 그 글을 눌러 넣는다 (D-116)", async ({ page }) => {
  // start()는 화면을 열 때마다 역할을 되돌리므로, 처음에만 넣는다
  await page.clock.install({ time: new Date("2026-11-04T01:00:00Z") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: "partner", deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 })), PREFS);
  await page.goto("/partner");
  await page.getByTestId("p-type").selectOption("change_review");
  await page.getByTestId("partner-fill").click();
  await page.getByTestId("partner-submit").click();
  await expect(page.getByTestId("partner-sent")).toBeVisible();
  await page.getByTestId("demo-role").selectOption("manager");
  await page.goto("/insights#requests");
  const req = page.getByTestId("partner-inbox").getByTestId("partner-request").filter({ hasText: "3층 남측 커튼월 유리 사양 변경" });
  await req.getByTestId("request-reply").click();
  const rm = page.getByTestId("reply-modal");
  await rm.getByText("DEMO 회신 채우기").click();
  await rm.locator("#rp-amt").fill("3500000");
  await rm.getByTestId("reply-confirm").click();
  await expect(rm).toHaveCount(0);
  await page.goto("/finance");
  await page.getByTestId("change-order").filter({ hasText: "3층 남측 커튼월 유리 사양 변경" }).getByTestId("co-doc").click();
  await page.getByLabel("바뀐 내용과 까닭").fill("- 고정창 2개소");
  await page.getByTestId("change-ask").click();
  await expect(page.getByTestId("change-text")).toContainText(/^2026\.11\.04 발주처 요청: 3층 남측 커튼월 유리 사양 변경/);
  await expect(page.getByTestId("change-text")).toContainText("- 고정창 2개소");
  await expect(page.getByTestId("change-ask")).toHaveCount(0);
  await expect(page.getByTestId("change-pay")).toContainText("₩3,850,000");
});

test("없는 건은 알리고 · 현장 직원과 발주처는 볼 수 없다", async ({ page, context }) => {
  await start(page);
  await page.goto("/finance/change?id=co-없음");
  await expect(page.getByTestId("change-missing")).toBeVisible();
  for (const role of ["field", "partner"]) {
    const p = await context.newPage();
    await start(p, 1440, 900, role);
    await p.goto("/finance/change");
    await expect(p.locator("body")).not.toContainText("불러오는 중");
    await expect(p.getByTestId("change-paper")).toHaveCount(0);
    await p.close();
  }
});

for (const [w, f] of [[390, "md"], [360, "xl"], [320, "xl"]] as const)
  test(`휴대폰 폭 ${w} · 글씨 ${f} — 옆으로 밀리지 않는다`, async ({ page }) => {
    await start(page, w, 800, "ceo", f);
    await page.goto("/finance/change?id=co-c-1");
    await page.getByLabel("바뀐 내용과 까닭").fill("아주긴낱말".repeat(20));
    await expect(page.getByTestId("change-text")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
