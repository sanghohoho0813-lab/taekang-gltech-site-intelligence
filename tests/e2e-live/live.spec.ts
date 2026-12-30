import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
/**
 * LIVE 운영 시작 흐름 — 빈 회사 → 계정·현장 등록 → 현장 첫 로그인·보고 → 공무 확인 → 대표 손익
 * + 보안 경계 (로그인 없음·권한 없음·다른 사이트 요청·역할별 데이터)
 * 테스트는 순서대로 같은 DB를 이어서 쓴다.
 */
import { test, expect, chromium, type Browser, type Page } from "@playwright/test";
import { buildSamplePayrollXml } from "../../src/lib/domain/payroll";

const CEO = { email: "ceo@taekang.test", password: "Taekang2026" };
const FIELD = { email: "park@taekang.test", password: "ParkField2026" };
const PARTNER = { email: "client@wonchung.test", password: "Client2026x" };
let fieldTemp = "";
let partnerTemp = "";
let siteId = "";
/** D-88 증빙 파일 번호 — 발주처 첫 로그인 뒤 시험에서 주소로 못 받는지 다시 본다 */
const evidenceIds: string[] = [];

/** 시각적으로 숨긴 라디오·체크박스(sr-only)는 사람이 하듯 감싼 label을 눌러 고른다 */
/** 주소의 한 글자만 다른 값으로 (끝 글자가 우연히 같아 시험이 흔들리지 않게) */
const flip = (t: string) => `${t.slice(0, 10)}${t[10] === "A" ? "B" : "A"}${t.slice(11)}`;

async function pick(page: Page, testId: string) {
  const input = page.getByTestId(testId);
  await page.locator("label", { has: input }).first().click();
  await expect(input).toBeChecked();
}

/**
 * 저장하고 닫힌 창이 쌓아 둔 기록까지 되돌아갈 때까지 기다린다 (D-106).
 * 창은 닫히며 history.back()을 부르는데, 그 순간 바로 주소를 옮기면 그 ‘뒤로’가 새 화면을 되돌린다 — 사람은 못 누르는 수 ms라 시험에서만 가끔 나던 실패.
 */
async function modalSettled(page: Page) {
  await page.waitForFunction(() => !document.querySelector("dialog[open]") && !(window.history.state as { __modal?: string } | null)?.__modal);
}

/**
 * ‘지금 보내기’를 누른다. 앱이 30초마다 스스로 다시 보내므로 누르기 직전에 이미 보내졌으면 버튼이 사라진다 —
 * 그때만 통과시키고, 버튼이 남아 있는데 못 누른 것이면 실패로 둔다 (D-106).
 */
async function sendOutbox(page: Page) {
  await page
    .getByTestId("outbox-send")
    .click({ timeout: 8_000 })
    .catch(async (e) => {
      if (await page.getByTestId("outbox-send").count()) throw e;
    });
}

async function login(browser: Browser, email: string, password: string, vp = { width: 1440, height: 900 }): Promise<Page> {
  const ctx = await browser.newContext({ viewport: vp });
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.locator("#l-email").fill(email);
  await page.locator("#l-pw").fill(password);
  await page.getByTestId("login-submit").click();
  // 로그인이 거절되면 화면의 안내 문구로 바로 실패시킨다 (시간 초과까지 기다리지 않게)
  const failed = page.getByTestId("login-error");
  await Promise.race([
    page.waitForURL((u) => !u.pathname.startsWith("/login")),
    failed.waitFor({ state: "visible" }).then(async () => {
      throw new Error(`로그인 실패 (${email}): ${await failed.innerText()}`);
    }),
  ]);
  return page;
}

test.describe.serial("LIVE 운영 시작 흐름", () => {
  test("배포 직후 점검: 상태 확인(DB 연결)·홈 화면 앱 파일은 로그인 없이, 회사 데이터는 로그인 필요", async ({ page }) => {
    const h = await page.request.get("/api/health");
    expect(h.status()).toBe(200);
    // 스키마 5개: 처음 표 + 보고서 링크 색인 (D-73) + 하자 접수 색인 (D-74) + 큰 백업 조각 임시 표 (D-86) + 회원가입 승인 (D-90)
    expect(await h.json()).toMatchObject({ ok: true, mode: "live", db: "ok", migrations: 5 });
    const mf = await page.request.get("/manifest.webmanifest");
    expect(mf.status()).toBe(200);
    expect((await mf.json()).name).toBe("TAEKANG 현장");
    expect((await page.request.get("/apple-touch-icon.png")).status()).toBe(200);
    expect((await page.request.get("/api/state")).status()).toBe(401);
    expect((await page.request.get("/api/export")).status()).toBe(401);
  });

  test("로그인 없이 화면·API 접근 불가, 최초 설정 화면 안내", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText("아직 회사 설정 전입니다")).toBeVisible();
    expect((await page.request.get("/api/state")).status()).toBe(401);
    expect((await page.request.post("/api/commands", { data: { name: "setThresholds", args: {} } })).status()).toBe(401);
  });

  test("최초 설정 → 빈 회사 대시보드 '시작하기' 안내 (데모 표시 없음)", async ({ page }) => {
    await page.goto("/setup");
    await page.locator("#s-name").fill("김대표");
    await page.locator("#s-email").fill(CEO.email);
    // 회사 전화번호는 처음에 받는다 — 비우면 안내 (로그인 쪽지·하자 접수 화면의 ‘본사로 전화’가 빈칸이 되지 않게 · D-77)
    await page.locator("#s-pw").fill(CEO.password);
    await page.locator("#s-pw2").fill(CEO.password);
    await page.getByTestId("setup-submit").click();
    await expect(page.getByTestId("setup-form")).toContainText("회사 전화번호를 넣어 주세요.");
    await page.getByTestId("setup-phone").fill("031-123-4567");
    await page.locator("#s-pw2").fill(CEO.password);
    await page.getByTestId("setup-submit").click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByTestId("getting-started")).toBeVisible();
    // 시작하기 (D-96): 이 시험 서버는 알림 키가 있어 1단계 완료 · 현장은 아직
    await expect(page.getByTestId("start-push")).toHaveAttribute("data-done", "1");
    await expect(page.getByTestId("start-site")).toHaveAttribute("data-done", "0");
    await expect(page.getByTestId("start-staff")).toHaveAttribute("data-done", "0");
    await expect(page.getByTestId("start-report")).toHaveAttribute("data-done", "0");
    await expect(page.getByTestId("demo-bar")).toHaveCount(0);
    await expect(page.getByTestId("sample-data-banner")).toHaveCount(0);
    await expect(page.getByText("DEMO · 가상 시연 데이터")).toHaveCount(0);
    // 두 번째 설정 시도는 거부
    const again = await page.request.post("/api/setup", { data: { companyName: "x", name: "x", email: "x@x.test", password: "abcd1234" } });
    expect(again.status()).toBe(403);
    // 현장이 하나도 없을 때 발주처 포털·월간 보고서 = 가상 현장 예시 화면 (D-93 · 서버에 저장하지 않음 · 링크 보내기 없음)
    await page.goto("/partner");
    await expect(page.getByTestId("partner-sample-note")).toBeVisible();
    await expect(page.getByTestId("partner-site")).toContainText("가상");
    await page.getByTestId("partner-report-link").first().click();
    await expect(page.getByTestId("report-sample")).toBeVisible();
    await expect(page.getByTestId("share-open")).toHaveCount(0);
    expect((await (await page.request.get("/api/state")).json()).db.sites).toHaveLength(0);
  });

  test("관리자: 현장소장·발주처 계정 추가 → 현장 등록 (계획 이익률 자동)", async ({ browser }) => {
    const page = await login(browser, CEO.email, CEO.password);
    await page.goto("/admin?tab=members");
    for (const [name, email, role] of [
      ["박현장", "park@taekang.test", "field"],
      ["원청 공무", "client@wonchung.test", "partner"],
    ] as const) {
      await page.getByTestId("member-new").click();
      await page.locator("#mf-name").fill(name);
      await page.locator("#mf-email").fill(email);
      await pick(page, `mf-role-${role}`);
      await page.getByTestId("member-save").click();
      // 이전 계정 안내가 남아 있을 수 있으므로, 방금 만든 계정 안내로 바뀐 뒤 읽는다
      await expect(page.getByTestId("issued-password")).toContainText(email);
      const issued = await page.getByTestId("issued-password").innerText();
      const pw = /임시 비밀번호\s*(\S+)/.exec(issued)![1];
      if (role === "field") fieldTemp = pw;
      else partnerTemp = pw;
    }
    // 방금 만든 두 사람의 로그인 쪽지 (임시 비밀번호·접속 QR 포함 · D-54)
    await page.getByTestId("issued-slips").click();
    const dlg = page.getByTestId("slip-dialog");
    await expect(dlg.getByTestId("slip-card")).toHaveCount(2);
    await expect(dlg.getByTestId("slip-password")).toHaveText([fieldTemp, partnerTemp]);
    // QR에는 아이디가 들어 있다 (D-67): /login?id=…
    await expect(dlg.getByTestId("slip-qr").first()).toHaveAttribute("data-text", new RegExp(`^${new URL("/login", page.url()).toString().replace(/[.?]/g, "\\$&")}\\?id=`));
    await dlg.getByRole("button", { name: "닫기" }).first().click();
    await page.getByTestId("admin-tab-sites").click();
    await page.getByTestId("site-new").click();
    await page.locator("#sf-name").fill("○○물류센터 커튼월·창호 공사");
    await page.locator("#sf-short").fill("물류센터");
    await page.locator("#sf-client").fill("○○건설(주) · 원청");
    await page.locator("#sf-start").fill("2026-11-01");
    await page.locator("#sf-end").fill("2027-05-31");
    // 착공일이 지난 현장이면 지금 공정률을 묻는다 (D-108) — 비우고 등록하면 ‘늦음’이 아니라 ‘공정률 기록 없음’으로
    await expect(page.getByTestId("sf-progress")).toContainText("착공일이 지난 현장입니다");
    await page.locator("#sf-field").selectOption({ label: "박현장" });
    await page.locator("#sf-contract").fill("800000000");
    for (const [c, v] of [["material", "360000000"], ["labor", "160000000"], ["subcontract", "100000000"], ["equipment", "30000000"], ["overhead", "30000000"]]) await page.locator(`#sf-b-${c}`).fill(v);
    await expect(page.getByTestId("site-plan-summary")).toContainText("계획 이익률 15%");
    // 실행예산 하나를 못 읽는 글로 두면 저장되지 않는다 — 0원으로 들어가 예상이익이 부풀던 것 (D-126)
    await page.locator("#sf-b-material").fill("3억 6000");
    await expect(page.getByTestId("site-save")).toBeDisabled();
    await page.locator("#sf-b-material").fill("3억 6천만");
    await expect(page.getByTestId("site-save")).toBeEnabled();
    await page.getByTestId("site-save").click();
    await expect(page.getByTestId("admin-site-row")).toHaveCount(1);
    siteId = await page.evaluate(async () => (await (await fetch("/api/state")).json()).db.sites[0].id);
    await page.goto("/schedule");
    const sched = page.locator(`[data-testid="sched-site"][data-site="${siteId}"]`);
    await expect(sched).toHaveAttribute("data-status", "no_progress");
    await expect(sched).toContainText("공정률 기록 없음");
    await expect(sched).not.toContainText("늦음");
    await sched.getByTestId("sched-set-progress").click();
    await expect(page.locator("#pg-all")).toBeVisible();
    await page.getByRole("button", { name: "취소" }).click();
    await modalSettled(page);
    // 발주처 계정에 현장을 정하기 전: 발주처 포털은 이 현장 기준 미리보기 (D-93)
    await page.goto("/partner");
    await expect(page.getByTestId("partner-virtual-note")).toBeVisible();
    await expect(page.getByTestId("partner-site")).toHaveText("○○물류센터 커튼월·창호 공사");
    await expect(page.getByTestId("partner-sample-note")).toHaveCount(0);
    await page.goto("/admin?tab=members");
    // 발주처에 현장 공개
    await page.getByTestId("admin-tab-members").click();
    await page.getByTestId("member-row").filter({ hasText: "원청 공무" }).getByRole("button", { name: "수정" }).click();
    await page.getByTestId("member-form").getByText("물류센터").click();
    await page.getByTestId("member-save").click();
    await expect(page.getByTestId("member-row").filter({ hasText: "원청 공무" })).toContainText("물류센터");
    // 출퇴근 GPS 기준이 되는 현장 위치 등록
    await page.goto("/attendance");
    await page.getByTestId(`att-geo-${siteId}`).click();
    await page.locator("#g-lat").fill("37.5012");
    await page.locator("#g-lng").fill("127.0396");
    await page.locator("#g-rad").fill("300");
    await page.getByTestId("geo-save").click();
    await modalSettled(page);
    await expect(page.locator(`[data-testid="att-site"][data-site="${siteId}"]`)).toContainText("반경 300m");
    // 공무 확인 후 반영으로
    await page.goto("/admin");
    await expect(page.getByTestId("admin-tab-settings")).toBeVisible();
    // 찾기로 같은 화면의 다른 탭까지 (D-117) — 실제 운영에만 있는 화면
    await page.getByTestId("global-search").fill("회사 설정");
    await page.getByTestId("find-item").first().click();
    await expect(page.locator("#set-name")).toBeVisible();
    await pick(page, "approval-review");
    await page.getByTestId("settings-save").click();
    await expect(page.getByText("운영 설정을 저장했습니다")).toBeVisible();
  });

  test("현장소장 첫 로그인 → 비밀번호 변경 강제 → GPS 출근 → 휴대폰 보고(공수) → 공무 확인 대기", async ({ browser }) => {
    // 현장 중심에서 약 25m 떨어진 곳에 있는 휴대폰
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["geolocation"], geolocation: { latitude: 37.5014, longitude: 127.0398, accuracy: 20 } });
    const page = await ctx.newPage();
    await page.goto("/login");
    await page.locator("#l-email").fill(FIELD.email);
    await page.locator("#l-pw").fill(fieldTemp);
    await page.getByTestId("login-submit").click();
    await expect(page).toHaveURL(/\/account\?force=1/);
    // 비밀번호를 바꾸기 전에는 데이터 API 차단
    expect((await page.request.get("/api/state")).status()).toBe(403);
    await page.locator("#a-cur").fill(fieldTemp);
    await page.locator("#a-new").fill(FIELD.password);
    await page.locator("#a-new2").fill(FIELD.password);
    await page.getByTestId("password-submit").click();
    await expect(page).toHaveURL(/\/field/);
    // GPS 출근 — 처음에는 위치 기록 동의 → 서버가 현장 안/밖 판정
    await page.getByTestId("att-in").click();
    await page.getByTestId("att-consent-yes").click();
    await expect(page.getByTestId("att-result")).toContainText("출근 기록 완료");
    await expect(page.getByTestId("att-status")).toContainText("현장 안");
    // 쉬운 화면 — 글자 입력 없이 누르기만으로 보고 (현장 1곳이면 현장 선택 생략)
    await expect(page.getByTestId("easy-site-status")).toContainText("아직 안 보냄");
    await page.getByTestId("easy-go-report").click();
    await page.getByTestId("work-chip").filter({ hasText: "앵커·브라켓 설치" }).click();
    await page.getByTestId("easy-next").click();
    await page.getByTestId("progress-stepper-plus").click(); // 0% → 5%
    await page.getByTestId("easy-next").click();
    await page.getByTestId("easy-next").click(); // 사진 없이 다음
    await page.getByTestId("issue-no").click();
    await page.getByTestId("cost-yes").click();
    await page.getByTestId("cost-cat-labor").click();
    for (let i = 0; i < 3; i++) await page.getByTestId("labor-people-plus").click(); // 4명
    for (let i = 0; i < 4; i++) await page.getByTestId("labor-days-plus").click(); // 3일
    await expect(page.getByTestId("cost-readback")).toContainText("360만 원"); // 12공수 × 30만
    await page.getByTestId("easy-next").click();
    await page.getByTestId("impact-additional").click();
    await page.getByTestId("reason-quantity_increase").click();
    await expect(page.getByTestId("easy-confirm")).toContainText("360만 원");
    await expect(page.getByTestId("easy-confirm")).toContainText("0% → 5%");
    await expect(page.getByTestId("confirm-geo")).toContainText("현장 안");
    await page.getByTestId("submit-report").click();
    await expect(page.getByTestId("report-impact")).toHaveAttribute("data-pending", "1");
    await expect(page.getByTestId("report-impact")).toContainText("360만 원");
    await page.getByTestId("report-home").click();
    await expect(page.getByTestId("easy-site-status")).toContainText("오늘 보고 보냄");
    // 작업 인원(출력) — 새 팀 이름 입력 → 3명 → 사진 없이 → 보내기
    await page.getByTestId("easy-go-crew").click();
    await page.getByTestId("crew-new-team").click();
    await page.getByTestId("crew-team-name").fill("철근팀");
    await page.getByTestId("crew-kind-direct").click();
    await page.getByTestId("easy-next").click();
    await page.getByTestId("crew-count-stepper-plus").click();
    await page.getByTestId("crew-count-stepper-plus").click();
    await page.getByTestId("easy-next").click();
    await page.getByTestId("easy-next").click(); // 사진 없이
    await page.getByTestId("crew-send").click();
    await expect(page.getByTestId("crew-done")).toContainText("철근팀 3명");
    await page.goto("/field");
    await expect(page.getByTestId("my-records")).toContainText("본사 확인 중");
    // 현장소장에게는 금액·예산 데이터가 오지 않는다
    const st = await page.evaluate(async () => (await (await fetch("/api/state")).json()).db);
    expect(st.scope).toBe("field");
    expect(st.contracts.every((c: { contractAmount: number }) => c.contractAmount === 0)).toBe(true);
    expect(st.budgets).toHaveLength(0);
    // 관리 명령·사용자 목록 차단
    expect((await page.request.post("/api/commands", { data: { name: "setCompanySettings", args: { costApproval: "immediate" } } })).status()).toBe(403);
    expect((await page.request.get("/api/admin/members")).status()).toBe(403);
    await page.goto("/finance");
    await expect(page.getByTestId("access-denied")).toBeVisible();
    // 출퇴근 현황(본사 화면)도 못 보고, 서버는 본인 출퇴근 기록만 보낸다
    await page.goto("/attendance");
    await expect(page.getByTestId("access-denied")).toBeVisible();
    await page.goto("/labor");
    await expect(page.getByTestId("access-denied")).toBeVisible();
    const mine = await page.evaluate(async () => (await (await fetch("/api/state")).json()).db.attendance as { userId: string }[]);
    expect(mine.length).toBeGreaterThan(0);
    expect(new Set(mine.map((r) => r.userId)).size).toBe(1);
    await ctx.close();
  });

  test("공무 승인(금액 확정) 전에는 손익 불변, 승인 후 반영", async ({ browser }) => {
    const page = await login(browser, CEO.email, CEO.password);
    // 시작하기 (D-96): 알림·현장·직원·현장 직원 첫 보고가 모두 끝나면 안내가 사라진다
    await page.goto("/dashboard");
    await expect(page.getByTestId("kpi-profit")).toBeVisible();
    await expect(page.getByTestId("getting-started")).toHaveCount(0);
    await page.goto(`/sites/${siteId}`);
    await expect(page.getByTestId("m-eac")).toContainText("6.8억 원");
    await page.goto("/admin?tab=review");
    await expect(page.getByTestId("review-row")).toContainText("공수 12");
    await page.getByTestId("review-approve").click();
    // 못 읽는 금액이면 현장이 적은 금액 그대로 승인되지 않게 (D-126)
    await page.locator("#rv-amt").fill("350만 5백 3");
    await expect(page.getByTestId("review-confirm")).toBeDisabled();
    await page.locator("#rv-amt").fill("3500000");
    await page.getByTestId("review-confirm").click();
    await modalSettled(page);
    await expect(page.getByTestId("review-row")).toHaveCount(0);
    await page.goto(`/sites/${siteId}`);
    await expect(page.getByTestId("m-eac")).toContainText("6.83억 원");
    await page.goto("/report");
    await expect(page.getByTestId("report-summary")).toBeVisible();
    // 공정 일정: 공정 단계가 없는 현장은 전체 기간으로 계산하고 단계 등록을 안내
    await page.goto("/schedule");
    await expect(page.locator(`[data-testid="sched-site"][data-site="${siteId}"]`)).toContainText("물류센터");
    await expect(page.locator(`[data-testid="sched-site"][data-site="${siteId}"]`).getByTestId("sched-no-stages")).toContainText("공정 단계");
    // 본사 출퇴근 현황: 박현장 현장 안 출근 + 보고도 현장 안에서 보냄 (서버 판정)
    await page.goto("/attendance");
    await expect(page.locator(`[data-testid="att-site"][data-site="${siteId}"]`).getByTestId("att-row")).toContainText("현장 안");
    await expect(page.getByTestId("att-report-row").first()).toContainText("현장 안");
    // 작업 인원: 사진 없이 보낸 철근팀 3명 (서버 판정 위치 = 현장 안)
    await expect(page.getByTestId("crew-card").getByTestId("crew-row")).toContainText("철근팀");
    await expect(page.getByTestId("crew-card").getByTestId("crew-row")).toContainText("현장 안");
    await expect(page.getByTestId("crew-card").getByTestId("crew-flags")).toContainText("단체 사진 없음");
    // 투입·인건비(S4): 출력 3명 × 기본 일당 = 90만 원 추정 vs 공무 확정 노무비 350만 원(12공수) → ‘입력 > 추정’
    await page.goto("/labor");
    const lab = page.locator(`[data-testid="labor-site"][data-site="${siteId}"]`);
    await expect(lab.getByTestId("labor-team")).toContainText("철근팀");
    await expect(lab.getByTestId("labor-estimate")).toContainText("90만 원");
    await expect(lab.getByTestId("labor-actual")).toContainText("350만 원");
    await expect(lab.getByTestId("labor-flags")).toContainText("입력이 추정보다 많음");
    await lab.getByTestId("labor-rate").first().fill("35");
    await lab.getByTestId("labor-rate-save").click();
    await expect(lab.getByTestId("labor-team")).not.toContainText("기본 일당");
    await expect(lab.getByTestId("labor-estimate")).toContainText("105만 원");
    await page.reload();
    await expect(page.locator(`[data-testid="labor-site"][data-site="${siteId}"]`).getByTestId("labor-rate").first()).toHaveValue("35");
    // 범위 밖 단가는 서버가 거부
    const bad = await page.request.post("/api/commands", { data: { name: "setCompanySettings", args: { teamRates: [{ team: "철근팀", dayRate: 5 }] } } });
    expect(bad.status()).toBe(400);
  });

  test("자료 이관: 준비 점검 → 지난 변경공사·기성 가져오기(서버 재검증) → 계약·미수 반영 → 중복 건너뜀 → 취소", async ({ browser }) => {
    const page = await login(browser, CEO.email, CEO.password);
    await page.goto("/data");
    const site = page.locator(`[data-testid="ready-site"][data-site="${siteId}"]`);
    await expect(site).toContainText("물류센터");
    await expect(site.locator('[data-key="stages"]')).toHaveAttribute("data-status", "warn"); // 공정 단계 미등록
    await expect(site.locator('[data-key="geo"]')).toHaveAttribute("data-status", "ok");
    // 변경공사(승인 2,000만 원) → 계약금액 8억 → 8.2억
    await page.getByTestId("import-kind-change").click();
    await page.getByTestId("import-text").fill("현장,제목,금액,상태,요청일,승인금액,결정일\n물류센터,1층 출입구 자동문 추가,20000000,승인,2026-11-01,,2026-11-01");
    await expect(page.getByTestId("import-summary")).toContainText("승인 2,000만 원");
    await page.getByTestId("import-apply").click();
    await expect(page.getByTestId("import-done")).toBeVisible();
    await page.goto(`/sites/${siteId}`);
    await expect(page.getByTestId("m-contract")).toContainText("8.2억 원");
    // 기성·입금 (서버 저장 후 다시 읽어도 유지)
    await page.goto("/data");
    await page.getByTestId("import-kind-billing").click();
    const bill = "현장,구분,날짜,금액\n물류센터,기성,2026-11-01,100000000\n물류센터,입금,2026-11-02,60000000";
    await page.getByTestId("import-text").fill(bill);
    await page.getByTestId("import-apply").click();
    await expect(page.getByTestId("import-done")).toBeVisible();
    await page.reload();
    await page.getByTestId("import-kind-billing").click();
    await page.getByTestId("import-text").fill(bill);
    await expect(page.getByTestId("import-dups")).toContainText("이미 있음");
    // 서버는 브라우저를 거치지 않은 잘못된 원문도 다시 검사한다
    const bad = await page.request.post("/api/commands", { data: { name: "importData", args: { kind: "billing", text: "현장,구분,날짜,금액\n물류센터,입금,2026-11-03,999000000", idempotencyKey: "live-bad" } } });
    expect(bad.status()).toBe(400);
    expect((await bad.json()).error).toContain("입금 합계");
    await page.goto("/finance");
    await expect(page.locator("main")).toContainText(/물류센터 1차\s*2026\.11\.01/);
    // 기성 가져오기 취소 → 기성 기록이 사라짐
    await page.goto("/data");
    const batch = page.getByTestId("import-batch").filter({ hasText: "기성·입금 이력" });
    await batch.getByTestId("import-undo").click();
    await batch.getByTestId("import-undo-confirm").click();
    await expect(batch).toHaveAttribute("data-undone", "1");
    await page.goto("/finance");
    await expect(page.locator("main")).not.toContainText(/물류센터 1차/);
    // 백업 알림 (D-96): 실제 자료(현장)가 있는데 한 번도 백업하지 않았으면 대표 처리 대기에
    await page.goto("/dashboard");
    await expect(page.getByTestId("pending-backup")).toContainText("아직 한 번도 받지 않음");
    // 전체 자료 백업: 대표만, 비밀번호·QR 비밀값 없음
    const exp = await page.request.get("/api/export");
    expect(exp.status()).toBe(200);
    // 받으면 알림이 사라지고 백업 카드에 받은 날 (화면이 새 자료를 받도록 rev가 오른다)
    await expect(page.getByTestId("pending-backup")).toHaveCount(0, { timeout: 20_000 });
    await page.goto("/data#backup");
    await expect(page.getByTestId("backup-last")).toContainText("마지막으로 받은 날");
    const st = await (await page.request.get("/api/state")).json();
    expect((st.db.activityLogs as { summary: string; type: string }[]).some((l) => l.type === "backup" && l.summary.includes("전체 자료 백업을 내려받았습니다"))).toBe(true);
    expect(JSON.stringify(st.db)).not.toContain("serverMeta");
    // 저장 공간 (D-121) — DB가 실제로 잰 크기 · 요금제를 고르면 한도가 바뀌고 다시 열어도 그대로 · 현장소장에게는 주지 않는다
    expect(st.db.storage.total).toBeGreaterThan(1_000_000);
    expect(st.db.storage).toMatchObject({ count: expect.any(Number), photos: expect.any(Number), recent: expect.any(Number) });
    const store = page.getByTestId("storage-card");
    await expect(store.getByTestId("storage-now")).toContainText("/ 500MB 사용");
    await expect(store).toContainText("아직 고르지 않아 무료로 보고 셉니다");
    await expect(store.getByTestId("storage-outlook")).toContainText("말할 수 없습니다");
    await store.getByTestId("storage-plan-pro").click();
    await expect(store.getByTestId("storage-now")).toContainText("/ 8GB 사용");
    await page.reload();
    await expect(store.getByTestId("storage-plan-pro")).toHaveAttribute("aria-checked", "true");
    // 압축 백업 (D-86) — Vercel 응답 한도 4.5MB를 1년치 원문이 넘기 때문
    expect(exp.headers()["content-disposition"]).toMatch(/attachment; filename="taekang_backup_\d{8}\.json\.gz"/);
    expect(exp.headers()["content-type"]).toBe("application/gzip");
    const backupText = gunzipSync(await exp.body()).toString("utf8");
    expect(backupText).not.toMatch(/password_hash|token_hash|"secret"|pairHash|scrypt\$/);
    const backup = JSON.parse(backupText);
    expect(backup.data.sites.map((x: { shortName: string }) => x.shortName)).toContain("물류센터");
    expect(backup.data.importBatches.length).toBeGreaterThanOrEqual(2);
    // 받아 둔 파일 확인 (D-123) — 서버로 보내지 않고 이 화면에서만 연다 · 끊긴 파일은 다시 받으라고
    const sent: string[] = [];
    page.on("request", (r) => r.method() === "POST" && sent.push(r.url()));
    const file = await exp.body();
    await page.getByTestId("backup-check-file").setInputFiles([
      { name: "taekang_backup_1.json.gz", mimeType: "application/gzip", buffer: file },
      { name: "taekang_backup_2.json.gz", mimeType: "application/gzip", buffer: file.subarray(0, file.length - 200) },
    ]);
    const checked = page.getByTestId("backup-check-result");
    await expect(checked).toHaveCount(2);
    await expect(checked.nth(0)).toContainText("잘 열리는 백업입니다");
    await expect(checked.nth(0)).toContainText("taekang_backup_1.json.gz");
    await expect(checked.nth(1)).toContainText("깨진 파일입니다");
    expect(sent).toEqual([]);
    // 활동 이력: 서버에서 조건으로 찾기 (자료 가져오기·취소가 남아 있음)
    await page.goto("/audit");
    await page.getByTestId("audit-type").selectOption("import");
    await expect(page.getByTestId("audit-row").filter({ hasText: "자료 가져오기 취소" })).toHaveCount(1);
    await expect(page.getByTestId("audit-row").filter({ hasText: "변경공사 1건" })).toHaveCount(1);
    expect((await page.request.get("/api/activity?from=2026-01-01&to=2026-12-31&type=import")).status()).toBe(200);
    // 사용 현황: 박현장의 실제 출근·보고가 집계된다
    await page.goto("/usage");
    await expect(page.getByTestId("usage-user").filter({ hasText: "박현장" })).toContainText("출근 기록");
    // 현장소장은 가져오기·백업 불가
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    expect((await field.request.get("/api/export")).status()).toBe(403);
    expect((await (await field.request.get("/api/state")).json()).db.storage).toBeUndefined();
    expect((await field.request.get("/api/activity?from=2026-01-01&to=2026-12-31")).status()).toBe(403);
    expect((await field.request.post("/api/commands", { data: { name: "importData", args: { kind: "billing", text: bill, idempotencyKey: "live-f" } } })).status()).toBe(403);
    expect((await field.request.post("/api/commands", { data: { name: "undoImport", args: { batchId: "x" } } })).status()).toBe(403);
  });

  test("변경공사 증빙 파일(D-88): 본사가 날인본 PDF·사진 올림 → 서버 저장·PDF는 올린 이름으로 내려받기 → 현장소장은 주소를 알아도 404 · 명령 403 · 데이터에도 없음 (발주처는 첫 로그인 시험에서)", async ({ browser }) => {
    const JPG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64");
    const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n", "latin1");
    const page = await login(browser, CEO.email, CEO.password);
    await page.goto("/finance#co-board");
    // 가져온 승인 변경공사(근거 미기록) — 서면 파일이 없다고 보인다
    const done = page.getByTestId("co-decided").getByTestId("change-order").filter({ hasText: "1층 출입구 자동문 추가" });
    await expect(done.getByTestId("co-paper")).toHaveAttribute("data-paper", "missing");
    await done.getByTestId("co-evidence-add").click();
    const em = page.getByTestId("co-evidence-modal");
    await em.getByTestId("co-evidence-kind").getByText("변경계약서 (날인본)").click();
    await em.getByTestId("co-evidence-input").setInputFiles([
      { name: "자동문_변경계약서.pdf", mimeType: "application/pdf", buffer: PDF },
      { name: "날인면.jpg", mimeType: "image/jpeg", buffer: JPG },
    ]);
    await em.getByTestId("co-evidence-upload").click();
    await expect(em).toHaveCount(0);
    await expect(done.getByTestId("co-evidence")).toHaveAttribute("data-count", "2");
    await expect(done.getByTestId("co-paper")).toHaveCount(0);
    // 다시 읽어도 남아 있고(서버 저장), 기록에는 주소만
    await page.reload();
    await expect(done.getByTestId("co-evidence")).toHaveAttribute("data-count", "2");
    const ev = await page.evaluate(async () => (await (await fetch("/api/state")).json()).db.coEvidence as { id: string; kind: string; dataUrl: string; sha256?: string }[]);
    expect(ev.map((e) => e.dataUrl)).toEqual(ev.map((e) => `/api/photos/${e.id}`));
    const pdf = ev.find((e) => e.kind === "pdf")!;
    const img = ev.find((e) => e.kind === "image")!;
    const r = await page.request.get(`/api/photos/${pdf.id}`);
    expect(r.status()).toBe(200);
    expect(r.headers()["content-type"]).toBe("application/pdf");
    expect(r.headers()["content-disposition"]).toContain(`filename*=UTF-8''${encodeURIComponent("자동문_변경계약서.pdf")}`);
    expect(r.headers()["content-disposition"]).toMatch(/^attachment;/);
    expect((await r.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect((await page.request.get(`/api/photos/${img.id}`)).headers()["content-type"]).toBe("image/jpeg");
    // 현장소장(이 현장 담당)·발주처: 주소를 알아도 못 받고, 데이터에도 없고, 올리기·지우기 명령은 거부
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    evidenceIds.push(pdf.id, img.id);
    // 발주처는 아직 첫 로그인 전 — 발주처 첫 로그인 시험에서 같은 주소를 다시 본다
    for (const who of [field]) {
      expect((await who.request.get(`/api/photos/${pdf.id}`)).status()).toBe(404);
      expect((await who.request.get(`/api/photos/${img.id}`)).status()).toBe(404);
      const st = await who.evaluate(async () => (await (await fetch("/api/state")).json()).db);
      expect(st.coEvidence ?? []).toEqual([]);
      expect(JSON.stringify(st)).not.toContain(pdf.id);
      expect((await who.request.post("/api/commands", { data: { name: "removeChangeOrderEvidence", args: { evidenceId: pdf.id, reason: "x" } } })).status()).toBe(403);
    }
    // 가짜 PDF는 서버가 거부
    const coId = await page.evaluate(async () => ((await (await fetch("/api/state")).json()).db.changeOrders as { id: string; title: string }[]).find((c) => c.title === "1층 출입구 자동문 추가")!.id);
    const fake = await page.request.post("/api/commands", { data: { name: "addChangeOrderEvidence", args: { coId, docType: "letter", dataUrl: `data:application/pdf;base64,${Buffer.from("<html>x</html>").toString("base64")}` } } });
    expect(fake.status()).toBe(400);
    // 승인된 건의 확인서 (D-115) — 서버에 저장된 값 그대로 · 서면이 이미 있다고 알림 · 현장소장은 화면을 열 수 없다
    await page.goto(`/finance/change?id=${coId}`);
    await expect(page.getByTestId("change-title")).toHaveText("변경공사 확인서");
    await expect(page.getByTestId("change-pay")).toContainText("(₩22,000,000)");
    await expect(page.getByTestId("change-paper")).not.toContainText("DEMO");
    await expect(page.getByTestId("change-check")).toContainText("서면 증빙이 이미 있습니다");
    await field.goto(`/finance/change?id=${coId}`);
    await expect(field.locator("body")).not.toContainText("22,000,000");
    await expect(field.getByTestId("change-paper")).toHaveCount(0);
  });

  test("현장 QR: 본사 단말기 등록 → 로그인 없는 태블릿 연결 → 현장소장 QR 확인 → 해제", async ({ browser }) => {
    const admin = await login(browser, CEO.email, CEO.password);
    await admin.goto("/attendance");
    admin.once("dialog", (d) => void d.accept()); // 회사 설정 변경 확인 (D-65)
    await admin.getByTestId("att-mode-qr").click();
    await expect(admin.getByTestId("att-mode-qr")).toHaveAttribute("aria-checked", "true");
    await admin.locator(`[data-testid="att-site"][data-site="${siteId}"]`).getByTestId("kiosk-add").click();
    const code = (await admin.getByTestId("pair-code").innerText()).trim();
    // 본사 화면 데이터에도 단말기 비밀값은 없다
    const st = await admin.evaluate(async () => (await (await fetch("/api/state")).json()).db);
    expect(JSON.stringify(st.kiosks)).not.toMatch(/secret|pairHash/);
    // 빈 회사로 시작했으므로 단말기는 방금 만든 1대뿐
    expect(st.kiosks).toHaveLength(1);
    const kioskId = (st.kiosks as { id: string; siteId: string }[]).find((k) => k.siteId === siteId)!.id;

    // 현장 태블릿: 로그인 없이 /kiosk → 코드로 연결
    const tab = await browser.newContext({ viewport: { width: 800, height: 1100 } });
    const kp = await tab.newPage();
    await kp.goto(`/kiosk?c=${code}`);
    await expect(kp.getByTestId("kiosk-live")).toBeVisible();
    // 같은 코드로 두 번째 연결은 거부
    expect((await kp.request.post("/api/kiosk/pair", { data: { code } })).status()).toBe(404);
    const shot = await kp.getByTestId("kiosk-qr").screenshot();

    // 현장소장: 이미 GPS로 출근 → QR 확인 대기 → QR 사진으로 확인
    const fc = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["geolocation"], geolocation: { latitude: 37.5014, longitude: 127.0398, accuracy: 20 } });
    const fp = await fc.newPage();
    await fp.goto("/login");
    await fp.locator("#l-email").fill(FIELD.email);
    await fp.locator("#l-pw").fill(FIELD.password);
    await fp.getByTestId("login-submit").click();
    await expect(fp).toHaveURL(/\/field/);
    await expect(fp.getByTestId("att-qr-pending")).toBeVisible();
    await fp.getByTestId("att-qr-confirm-file").setInputFiles({ name: "qr.png", mimeType: "image/png", buffer: shot });
    await expect(fp.getByTestId("att-result")).toContainText("현장 QR 확인 완료");
    await fc.close();

    await admin.reload();
    await expect(admin.locator(`[data-testid="att-site"][data-site="${siteId}"]`).getByTestId("att-row")).toContainText("QR 확인");
    // 해제하면 태블릿 상태 확인에서 '해제됨'
    admin.once("dialog", (d) => void d.accept());
    await admin.locator(`[data-testid="att-site"][data-site="${siteId}"]`).getByTestId("kiosk-row").getByRole("button", { name: "해제" }).click();
    await expect(admin.getByText("단말기를 해제했습니다")).toBeVisible();
    expect((await (await kp.request.get(`/api/kiosk/status?id=${kioskId}`)).json()).active).toBe(false);
    await tab.close();
    // 다음 테스트를 위해 GPS만으로 되돌림
    admin.once("dialog", (d) => void d.accept()); // 회사 설정 변경 확인 (D-65)
    await admin.getByTestId("att-mode-gps").click();
  });

  test("지시·확인: 본사 작업지시 → 현장소장 접수·완료 → 본사 확인 / GPS 문제 수정 요청 → 승인", async ({ browser }) => {
    const admin = await login(browser, CEO.email, CEO.password);
    await admin.goto("/orders");
    await admin.locator("#wo-site").selectOption(siteId);
    await admin.getByTestId("wo-title").fill("1층 앵커 토크 재점검");
    await admin.getByTestId("wo-send").click();
    await expect(admin.getByTestId("wo-row").filter({ hasText: "1층 앵커 토크 재점검" })).toHaveAttribute("data-status", "sent");

    const fp = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    await fp.goto("/my-actions");
    const card = fp.getByTestId("wo-card").filter({ hasText: "1층 앵커 토크 재점검" });
    await card.getByTestId("wo-receive").click();
    await card.getByTestId("wo-complete").click();
    await fp.getByTestId("wo-qty").fill("24");
    await fp.getByTestId("wo-finish-send").click();
    await expect(fp.getByTestId("wo-finish")).toHaveCount(0);
    // 오늘 GPS 출근 기록에 대해 ‘위치가 잘못 찍혔어요’ 요청
    await fp.goto("/field/fix");
    await fp.getByTestId("fix-date-0").click();
    await fp.getByTestId("fix-kind-gps_issue").click();
    await fp.getByTestId("fix-reason-chip").filter({ hasText: "GPS" }).click();
    await fp.getByTestId("easy-next").click();
    await fp.getByTestId("fix-send").click();
    await expect(fp.getByTestId("fix-done")).toBeVisible();

    await admin.reload();
    const row = admin.getByTestId("wo-row").filter({ hasText: "1층 앵커 토크 재점검" });
    await expect(row).toContainText("24개");
    await row.getByTestId("wo-confirm").click();
    await expect(row).toHaveAttribute("data-status", "confirmed");
    await admin.getByTestId("ord-tab-fixes").click();
    await admin.getByTestId("fix-row").filter({ hasText: "확인 대기" }).getByTestId("fix-confirm").click();
    await expect(admin.getByTestId("fix-row").first()).toHaveAttribute("data-status", "approved");
    await admin.goto("/attendance");
    await expect(admin.locator(`[data-testid="att-site"][data-site="${siteId}"]`).getByTestId("att-row")).toContainText("현장 요청 승인");
  });

  test("자재 수량 (D-62): 본사 품목 정하기 → 현장소장 휴대폰 반입·설치 → 본사 자재 표·공사일보 / 남의 기록 취소·다른 현장 기록은 서버가 거부", async ({ browser }) => {
    const admin = await login(browser, CEO.email, CEO.password);
    await admin.goto(`/sites/${siteId}?tab=material`);
    await admin.getByTestId("material-setup").click();
    await admin.getByTestId("material-setup-name").first().fill("커튼월 유닛");
    await admin.getByTestId("material-setup-unit").first().fill("EA");
    await admin.getByTestId("material-setup-planned").first().fill("100");
    await admin.getByTestId("material-setup-save").click();
    await expect(admin.getByTestId("material-row")).toHaveCount(1);

    const fp = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    await fp.goto("/field");
    await fp.getByTestId("easy-go-material").click();
    await fp.getByTestId("material-kind-in").click();
    await fp.locator('[data-testid^="material-item-"]').filter({ hasText: "커튼월 유닛" }).click();
    await fp.getByTestId("material-qty-input").fill("30");
    await fp.getByTestId("easy-next").click();
    await fp.getByTestId("easy-next").click();
    await fp.getByTestId("material-send").click();
    await expect(fp.getByTestId("material-done-totals")).toContainText("들어온 누계 30 EA");
    await fp.getByTestId("material-again").click();
    await fp.getByTestId("material-kind-install").click();
    await fp.locator('[data-testid^="material-item-"]').filter({ hasText: "커튼월 유닛" }).click();
    await fp.getByTestId("material-qty-input").fill("12");
    await fp.getByTestId("easy-next").click();
    await fp.getByTestId("easy-next").click();
    await fp.getByTestId("material-send").click();
    await expect(fp.getByTestId("material-done-totals")).toContainText("현장에 남은 것 18 EA");

    await admin.reload();
    const row = admin.getByTestId("material-row").filter({ hasText: "커튼월 유닛" });
    await expect(row).toContainText("30 EA");
    await expect(row).toContainText("12 EA");
    await expect(row).toContainText("18 EA");
    await admin.goto("/daily");
    await expect(admin.getByTestId("daily-material-qty")).toContainText("커튼월 유닛");

    // 본사가 넣은 기록은 현장소장이 취소할 수 없다 · 다른 현장 이름으로 보낼 수 없다 (서버 권한)
    const call = (page: Page, name: string, args: unknown) => page.evaluate(async ([n, a]) => (await fetch("/api/commands", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: n, args: a }) })).status, [name, args] as const);
    const st = await admin.evaluate(async () => (await (await fetch("/api/state")).json()).db);
    const itemId = st.sites.find((x: { id: string }) => x.id === siteId).materials[0].id;
    expect(await call(admin, "recordMaterial", { siteId, itemId, kind: "in", qty: 5, note: "본사 송장 입력" })).toBe(200);
    const hqMove = (await admin.evaluate(async () => (await (await fetch("/api/state")).json()).db.materialMoves)).find((m: { note?: string }) => m.note === "본사 송장 입력");
    expect(await call(fp, "voidMaterialMove", { moveId: hqMove.id, reason: "테스트" })).toBe(403);
    expect(await call(fp, "recordMaterial", { siteId: "site-nope", itemId, kind: "in", qty: 1 })).toBe(403);
    expect(await call(fp, "setSiteMaterials", { siteId, items: [] })).toBe(403);
    await admin.context().close();
    await fp.context().close();
  });

  test("발주처: 첫 로그인 후 공개 현장만, 요청 등록, 내부 정보 없음", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await page.goto("/login");
    await page.locator("#l-email").fill(PARTNER.email);
    await page.locator("#l-pw").fill(partnerTemp);
    await page.getByTestId("login-submit").click();
    await expect(page).toHaveURL(/\/account/);
    await page.locator("#a-cur").fill(partnerTemp);
    await page.locator("#a-new").fill(PARTNER.password);
    await page.locator("#a-new2").fill(PARTNER.password);
    await page.getByTestId("password-submit").click();
    await expect(page).toHaveURL(/\/partner/);
    const portal = page.getByTestId("partner-portal");
    await expect(portal).toContainText("물류센터");
    const text = (await portal.innerText()).replace(/\s+/g, " ");
    expect(text).not.toMatch(/\d+(\.\d+)?억|이익률|EAC|총원가/);
    // 견적 문의(S7): 품목 없이 보내면 거부 → 품목·수량 넣고 접수
    await page.locator("#p-title").fill("1층 로비 고정창 추가 견적 문의");
    await page.locator("#p-desc").fill("대략적인 금액과 시공 가능 시기를 알려주세요.");
    await page.getByTestId("partner-submit").click();
    await expect(page.getByText("품목·사양을 입력해주세요.")).toBeVisible();
    await page.getByTestId("p-item").fill("24mm 로이 복층유리");
    await page.getByTestId("p-qty").fill("약 18㎡");
    await page.getByTestId("partner-submit").click();
    await expect(page.getByTestId("partner-sent")).toBeVisible();
    await expect(page.getByTestId("partner-request-item").first()).toContainText("견적 문의");
    await expect(page.getByTestId("partner-request-item").first()).toContainText("24mm 로이 복층유리 · 약 18㎡");
    const st = await page.evaluate(async () => (await (await fetch("/api/state")).json()).db);
    expect(st.scope).toBe("partner");
    expect(st.costEntries).toHaveLength(0);
    // 자재 기록·품목(내부 운영 정보)도 받지 않는다 (D-62)
    expect(st.materialMoves).toHaveLength(0);
    expect(st.sites.every((x: { materials?: unknown }) => x.materials === undefined)).toBe(true);
    expect(st.actions).toHaveLength(0);
    // 사진 원본·관리 API 차단
    expect((await page.request.get("/api/photos/anything")).status()).toBe(404);
    // 변경공사 증빙 파일(D-88)은 주소를 알아도 못 받고 데이터에도 없다
    expect(evidenceIds).toHaveLength(2);
    for (const id of evidenceIds) expect((await page.request.get(`/api/photos/${id}`)).status()).toBe(404);
    const pv = await page.evaluate(async () => (await (await fetch("/api/state")).json()).db);
    expect(pv.coEvidence ?? []).toEqual([]);
    expect((await page.request.post("/api/commands", { data: { name: "removeChangeOrderEvidence", args: { evidenceId: evidenceIds[0], reason: "x" } } })).status()).toBe(403);
    expect((await page.request.post("/api/commands", { data: { name: "submitFieldReport", args: { siteId } } })).status()).toBe(403);
    expect((await page.request.post("/api/commands", { data: { name: "setCompanySettings", args: { teamRates: [] } } })).status()).toBe(403);
    await ctx.close();
    // 본사: 처리 대기 → 요청함에 품목·수량과 함께 도착 → 회신
    const hq = await login(browser, CEO.email, CEO.password);
    await hq.goto("/dashboard");
    await expect(hq.getByTestId("pending-partner").locator("b")).toHaveText("1");
    await hq.goto("/insights#requests");
    const req = hq.getByTestId("partner-inbox").getByTestId("partner-request").filter({ hasText: "1층 로비 고정창 추가" });
    await expect(req).toContainText("견적 문의");
    await expect(req.getByTestId("request-goods")).toContainText("24mm 로이 복층유리 · 약 18㎡");
    await req.getByTestId("request-reply").click();
    await hq.locator("#rp-text").fill("실측 후 사양별 견적서를 보내드리겠습니다.");
    await hq.getByTestId("reply-confirm").click();
    await expect(req).toHaveAttribute("data-status", "answered");
  });

  test("하자보수(D-68): 발주처 사진 첨부 → 본사 작업지시 → 현장 완료 사진 → 보수 사진 회신 → 발주처 확인 · 사진 권한 · 월간 보고서", async ({ browser }) => {
    const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const cmd = async (page: Page, name: string, args: unknown) => {
      const r = await page.request.post("/api/commands", { data: { name, args } });
      return { status: r.status(), body: await r.json().catch(() => null) };
    };
    const state = async (page: Page) => (await (await page.request.get("/api/state")).json()).db;
    const partner = await login(browser, PARTNER.email, PARTNER.password);
    const made = await cmd(partner, "createPartnerRequest", { idempotencyKey: "e2e-defect-1", siteId, type: "defect", title: "3층 거실 창 누수", description: "비 올 때 창틀 아래로 물이 샙니다.", location: "3층 302호 거실 창", photoDataUrls: [PNG] });
    expect(made.status).toBe(200);
    let pst = await state(partner);
    const req = pst.partnerRequests.find((r: { title: string }) => r.title === "3층 거실 창 누수");
    expect(req.photoIds).toHaveLength(1);
    const attached = req.photoIds[0];
    // 본인이 첨부한 사진은 다시 볼 수 있다 (사진은 DB 사진 저장소로, 주소만 기록)
    expect(pst.photos.find((p: { id: string }) => p.id === attached).dataUrl).toBe(`/api/photos/${attached}`);
    expect((await partner.request.get(`/api/photos/${attached}`)).status()).toBe(200);
    // 본사: 작업지시로 보낸다
    const hq = await login(browser, CEO.email, CEO.password);
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    const fieldId = (await (await field.request.get("/api/auth/me")).json()).me.id;
    const wo = await cmd(hq, "createWorkOrder", { siteId, title: "하자보수 · 3층 거실 창 누수", detail: "위치: 3층 302호", assigneeUserId: fieldId, partnerRequestId: req.id, idempotencyKey: "e2e-defect-wo" });
    expect(wo.status).toBe(200);
    const woId = wo.body.result.workOrderId;
    pst = await state(partner);
    expect(pst.partnerRepairs[req.id]).toMatchObject({ stage: "assigned" });
    expect(pst.partnerRequests.find((r: { id: string }) => r.id === req.id).linkedWorkOrderId).toBeUndefined();
    expect(pst.workOrders).toHaveLength(0);
    // 현장: 휴대폰 작업지시 카드에 ‘하자보수’와 발주처 사진 → 완료(사진)
    await field.goto("/my-actions");
    const card = field.locator(`[data-wo="${woId}"]`);
    await expect(card).toContainText("하자보수");
    await expect(card.getByTestId("wo-ref-photos").locator("img")).toHaveCount(1);
    expect((await cmd(field, "workOrderStep", { workOrderId: woId, action: "complete", note: "실리콘 재시공", photoDataUrls: [PNG] })).status).toBe(200);
    const done = (await state(hq)).workOrders.find((w: { id: string }) => w.id === woId);
    const donePhoto = done.donePhotoIds[0];
    // 회신 전에는 보수 사진을 발주처가 받을 수 없다
    expect((await partner.request.get(`/api/photos/${donePhoto}`)).status()).toBe(404);
    expect((await cmd(hq, "updatePartnerRequest", { requestId: req.id, patch: { status: "answered", reply: "보수 완료했습니다. 살수 시험으로 누수 없음 확인.", sharePhotoIds: [donePhoto] } })).status).toBe(200);
    expect((await partner.request.get(`/api/photos/${donePhoto}`)).status()).toBe(200);
    // 발주처 화면: 보수 완료 · 보수 사진 · 확인 버튼
    await partner.goto("/partner#my-requests");
    const item = partner.getByTestId("partner-request-item").filter({ hasText: "3층 거실 창 누수" });
    await expect(item.getByTestId("partner-repair")).toHaveAttribute("data-stage", "done");
    await expect(item.getByTestId("partner-reply-photos").locator("img")).toHaveCount(1);
    await item.getByTestId("partner-confirm").click();
    await expect(item.getByTestId("partner-confirmed")).toBeVisible();
    expect((await cmd(partner, "confirmPartnerRequest", { requestId: req.id })).status).toBe(409);
    // 발주처는 작업지시·사진 공개를 할 수 없다
    expect((await cmd(partner, "createWorkOrder", { siteId, title: "x", partnerRequestId: req.id })).status).toBe(403);
    expect((await cmd(partner, "setPhotoShare", { photoIds: [attached], shared: true })).status).toBe(403);
    // 월간 보고서: 금액 없이 하자보수 처리 기록
    await partner.goto("/partner/report");
    const rep = partner.getByTestId("report-body");
    await expect(rep.getByTestId("report-request").filter({ hasText: "3층 거실 창 누수" })).toContainText("확인 완료");
    expect((await rep.innerText()).replace(/\s+/g, " ")).not.toMatch(/\d+(\.\d+)?억|\d[\d,]*만 원|이익률|원가/);
    // 본사 하자보수: 발주처 확인 완료 (요청함에는 하자가 없다 · D-76)
    await hq.goto("/insights#requests");
    await expect(hq.getByTestId("partner-inbox")).not.toContainText("3층 거실 창 누수");
    await hq.goto("/defects?view=all");
    await expect(hq.getByTestId("defect-row").filter({ hasText: "3층 거실 창 누수" })).toHaveAttribute("data-next", "closed");
    for (const p of [partner, hq, field]) await p.context().close();
  });

  test("이미 로그인된 휴대폰에서 다른 사람이 로그인 쪽지 QR로 로그인 (D-68): 틀리면 앞 사람 그대로, 맞으면 앞 사람 세션 종료", async ({ browser }) => {
    const page = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    const oldCookie = (await page.context().cookies()).find((c) => c.name === "tk_session")!;
    await page.goto(`/login?id=${encodeURIComponent(PARTNER.email)}`);
    await expect(page.getByTestId("login-current")).toContainText("로그인되어 있어요");
    await expect(page.locator("#l-email")).toHaveValue(PARTNER.email);
    // 비밀번호를 틀리면 앞 사람(현장 직원)은 그대로
    await page.locator("#l-pw").fill("wrong-password-1");
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("login-error")).toBeVisible();
    expect((await (await page.request.get("/api/auth/me")).json()).me.email).toBe(FIELD.email);
    // 맞게 넣으면 발주처로 바뀌고, 앞 사람 세션은 서버에서 끝난다
    await page.locator("#l-pw").fill(PARTNER.password);
    await page.getByTestId("login-submit").click();
    await page.waitForURL(/\/partner/);
    expect((await (await page.request.get("/api/auth/me")).json()).me.email).toBe(PARTNER.email);
    const stale = await browser.newContext();
    await stale.addCookies([{ name: oldCookie.name, value: oldCookie.value, domain: oldCookie.domain, path: oldCookie.path }]);
    expect((await stale.request.get(new URL("/api/auth/me", page.url()).toString())).status()).toBe(401);
    await stale.close();
    // 같은 사람이면 ‘계속하기’로 바로 홈
    await page.goto("/login");
    await page.getByTestId("login-continue").click();
    await expect(page).toHaveURL(/\/partner/);
    await page.context().close();
  });

  test("휴대폰 알림: 내 정보의 알림 카드 · 공식 푸시 서버만 등록 · 켜기/끄기 · 다른 사이트 요청 차단", async ({ browser }) => {
    const page = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    const st = await (await page.request.get("/api/push")).json();
    expect(st).toMatchObject({ enabled: true, subscribed: 0 });
    expect(st.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    await page.goto("/my");
    const card = page.getByTestId("push-card");
    await expect(card).toBeVisible();
    await expect(card).not.toHaveAttribute("data-state", "loading");
    expect(["off", "unsupported", "denied"]).toContain(await card.getAttribute("data-state"));
    // 서버 API: 임의 주소는 거부, 공식 푸시 서버 주소만 저장
    const keys = await page.evaluate(async () => {
      const k = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const raw = new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey));
      const b64u = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      return { p256dh: b64u(raw), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) };
    });
    const bad = await page.request.post("/api/push", { data: { subscription: { endpoint: "https://evil.example.com/x", keys } } });
    expect(bad.status()).toBe(400);
    const ok = await page.request.post("/api/push", { data: { subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/e2e-test-token", keys } } });
    expect(ok.status()).toBe(200);
    expect((await ok.json()).count).toBe(1);
    expect((await (await page.request.get("/api/push")).json()).subscribed).toBe(1);
    // 다른 사이트에서 보낸 등록 요청은 차단
    expect((await page.request.post("/api/push", { headers: { Origin: "https://evil.example" }, data: { subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys } } })).status()).toBe(403);
    // 본사가 지시를 보내도(발송은 시험 주소라 실패) 명령은 정상 처리
    const hq = await login(browser, CEO.email, CEO.password);
    const wo = await hq.request.post("/api/commands", { data: { name: "createWorkOrder", args: { siteId, title: "알림 시험 지시", detail: "", assigneeUserId: (await (await page.request.get("/api/auth/me")).json()).me.id } } });
    expect(wo.status()).toBe(200);
    // 끄기 → 0
    const off = await page.request.delete("/api/push", { data: { endpoint: "https://fcm.googleapis.com/fcm/send/e2e-test-token" } });
    expect((await off.json()).count).toBe(0);
    // 로그인 안 한 요청은 거부
    const anon = await browser.newContext();
    expect((await anon.request.get(new URL("/api/push", page.url()).toString())).status()).toBe(401);
    await anon.close();
  });

  test("인터넷이 끊겨도 보고가 사라지지 않음: 사진까지 휴대폰에 보관 → 첫 화면 안내 → 연결되면 보내기 → 본사에 1건만 도착", async ({ browser }) => {
    const hq = await login(browser, CEO.email, CEO.password);
    const countReports = async () => ((await (await hq.request.get("/api/state")).json()).db.reports as { siteId: string; photoIds: string[] }[]).filter((r) => r.siteId === siteId).length;
    const before = await countReports();
    const page = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    await page.goto("/field");
    await page.getByTestId("easy-go-photo").click();
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    await page.getByTestId("photo-album").setInputFiles({ name: "basement.png", mimeType: "image/png", buffer: png });
    await page.getByTestId("easy-next").click();
    // 지하층: 서버로 가는 요청만 끊긴 상태
    await page.route("**/api/commands", (r) => r.abort("internetdisconnected"));
    await page.getByTestId("submit-report").click();
    await expect(page.getByTestId("report-queued")).toBeVisible();
    await expect(page.getByTestId("report-done")).toContainText("앱을 닫아도 괜찮아요");
    // 앱을 다시 열어도(새로고침) 남아 있다
    await page.goto("/field");
    await expect(page.getByTestId("outbox-waiting")).toContainText("아직 못 보낸 보고 1건");
    await expect(page.getByTestId("outbox-waiting")).toContainText("사진 1장");
    expect(await countReports()).toBe(before);
    // 신호가 잡힘 → 지금 보내기
    await page.unroute("**/api/commands");
    await sendOutbox(page);
    await expect(page.getByTestId("outbox")).toHaveCount(0);
    expect(await countReports()).toBe(before + 1);
    // 한 번 더 보내도 중복으로 쌓이지 않는다 (같은 중복 방지 키)
    await page.reload();
    await expect(page.getByTestId("easy-go-report")).toBeVisible();
    expect(await countReports()).toBe(before + 1);
    const st = (await (await hq.request.get("/api/state")).json()).db;
    const last = (st.reports as { siteId: string; photoIds: string[]; createdAt: string }[]).filter((r) => r.siteId === siteId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    expect(last.photoIds).toHaveLength(1);
  });

  test("앱을 닫아도 보냄 (D-95): 끊긴 채 보관한 보고 → 브라우저에 백그라운드 보내기 예약 → 앱을 닫은 뒤 신호가 돌아오면 서비스워커가 보냄 → 본사에 1건 · 다시 열면 보관함 비어 있음", async ({ browser }) => {
    const hq = await login(browser, CEO.email, CEO.password);
    const countReports = async () => ((await (await hq.request.get("/api/state")).json()).db.reports as { siteId: string }[]).filter((r) => r.siteId === siteId).length;
    const before = await countReports();
    // 기본 시험 브라우저(헤드리스 셸)에는 백그라운드 동기화가 빠져 있다 → 실제 크롬과 같은 전체 Chromium으로
    // (Playwright가 설치한 chromium · 다른 경로면 PW_CHROMIUM_PATH)
    // 서비스워커가 보내는 요청도 시험에서 끊고 이을 수 있게 (Playwright 실험 옵션 — 이 시험 브라우저에만 영향)
    process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1";
    const full = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : { channel: "chromium" });
    test.info().annotations.push({ type: "browser", description: `full chromium ${full.version()}` });
    const page = await login(full, FIELD.email, FIELD.password, { width: 390, height: 844 });
    // 시험 브라우저는 백그라운드 동기화 권한이 기본으로 꺼져 있다 (안드로이드 크롬은 기본 허용)
    await page.context().grantPermissions(["background-sync"]);
    await page.goto("/field");
    // 운영판은 모든 휴대폰에 서비스워커를 올린다 (D-77) — 준비될 때까지
    await page.evaluate(async () => void (await navigator.serviceWorker.ready));
    await page.getByTestId("easy-go-photo").click();
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    await page.getByTestId("photo-album").setInputFiles({ name: "basement2.png", mimeType: "image/png", buffer: png });
    await page.getByTestId("easy-next").click();
    // 지하층: 휴대폰 전체가 인터넷 안 됨 (화면·서비스워커 모두 — 브라우저 단위로 서버 요청을 끊는다)
    const ctx = page.context();
    await ctx.route("**/api/**", (r) => r.abort("internetdisconnected"));
    await page.getByTestId("submit-report").click();
    await expect(page.getByTestId("report-queued")).toBeVisible();
    // 보관하면서 브라우저에 ‘신호가 돌아오면 보내기’를 맡겼다 (브라우저가 바로 한 번 시도하지만 끊겨 있어 못 보냄 → 나중에 다시)
    expect(await page.evaluate(async () => "sync" in (await navigator.serviceWorker.ready))).toBe(true);
    await page.waitForTimeout(2000);
    expect(await countReports()).toBe(before);
    // 앱을 닫는다 (화면 코드는 더 이상 돌지 않음) → 신호가 돌아온 뒤 브라우저가 서비스워커의 백그라운드 보내기를 다시 부른다
    const origin = new URL(page.url()).origin;
    await page.close();
    await ctx.unroute("**/api/**");
    const blank = await ctx.newPage();
    const cdp = await ctx.newCDPSession(blank);
    const regs: { registrationId: string; scopeURL: string; isDeleted: boolean }[] = [];
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e: { registrations: typeof regs }) => regs.push(...e.registrations));
    await cdp.send("ServiceWorker.enable");
    await expect.poll(() => regs.some((r) => r.scopeURL === `${origin}/` && !r.isDeleted)).toBe(true);
    const reg = regs.find((r) => r.scopeURL === `${origin}/` && !r.isDeleted)!;
    await cdp.send("ServiceWorker.dispatchSyncEvent", { origin, registrationId: reg.registrationId, tag: "tk-outbox", lastChance: false });
    await expect.poll(countReports, { timeout: 15_000 }).toBe(before + 1);
    // 앱을 다시 열면 보관함이 비어 있고, 한 번 더 보내도 중복으로 쌓이지 않는다
    const again = await ctx.newPage();
    await again.goto("/field");
    await expect(again.getByTestId("easy-go-report")).toBeVisible();
    await expect(again.getByTestId("outbox")).toHaveCount(0);
    expect(await countReports()).toBe(before + 1);
    await cdp.send("ServiceWorker.dispatchSyncEvent", { origin, registrationId: reg.registrationId, tag: "tk-outbox", lastChance: false });
    await again.waitForTimeout(1500);
    expect(await countReports()).toBe(before + 1);
    // 휴대폰 점검 (D-97): 이 휴대폰은 ‘앱을 닫아도 보내기’가 됨 → 본사 사용 현황에 표시
    await ctx.grantPermissions(["geolocation", "background-sync"]);
    await ctx.setGeolocation({ latitude: 37.5012, longitude: 127.0396, accuracy: 15 });
    const chk = await ctx.newPage();
    await chk.goto("/field/check");
    await chk.getByTestId("device-start").click();
    await expect(chk.locator('[data-testid="device-item"][data-key="bgsend"]')).toHaveAttribute("data-status", "ok", { timeout: 30_000 });
    await chk.getByTestId("device-photo-skip").click();
    await chk.getByTestId("device-send").click();
    await expect(chk.getByTestId("device-sent")).toBeVisible();
    await hq.goto("/usage");
    await expect(hq.getByTestId("usage-user").filter({ hasText: "박현장" }).getByTestId("usage-bgsend")).toHaveText("앱을 닫아도 보냄");
    await full.close();
    delete process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS;
  });

  test("통신이 끊겨도 자재 기록이 사라지지 않음 (D-63): 휴대폰에 보관 → 첫 화면 안내 → 연결되면 보내기 → 본사에 1건만", async ({ browser }) => {
    const hq = await login(browser, CEO.email, CEO.password);
    const moves = async () => ((await (await hq.request.get("/api/state")).json()).db.materialMoves as { siteId: string; qty: number }[]).filter((m) => m.siteId === siteId);
    const before = (await moves()).length;
    const page = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    await page.goto("/field");
    await page.getByTestId("easy-go-material").click();
    await page.getByTestId("material-kind-install").click();
    await page.locator('[data-testid^="material-item-"]').filter({ hasText: "커튼월 유닛" }).click();
    await page.getByTestId("material-qty-input").fill("7");
    await page.getByTestId("easy-next").click();
    await page.getByTestId("easy-next").click();
    await page.route("**/api/commands", (r) => r.abort("internetdisconnected"));
    await page.getByTestId("material-send").click();
    await expect(page.getByTestId("material-queued")).toBeVisible();
    // 다시 자재 화면을 열면 ‘오늘 내가 남긴 기록’에 ‘보내는 중’으로 보인다 (D-64)
    await page.getByTestId("material-again").click();
    await expect(page.getByTestId("material-today-waiting")).toContainText("자재 설치 커튼월 유닛 7 EA");
    await page.goto("/field");
    await expect(page.getByTestId("outbox-waiting")).toContainText("아직 못 보낸 기록 1건");
    await expect(page.getByTestId("outbox-waiting")).toContainText("자재 설치 커튼월 유닛 7 EA");
    expect((await moves()).length).toBe(before);
    await page.unroute("**/api/commands");
    await sendOutbox(page);
    await expect(page.getByTestId("outbox")).toHaveCount(0);
    expect((await moves()).length).toBe(before + 1);
    await page.reload();
    await expect(page.getByTestId("easy-go-material")).toBeVisible();
    expect((await moves()).length).toBe(before + 1);
    await hq.context().close();
    await page.context().close();
  });

  test("통신 불량 출근: 휴대폰에 저장(누른 시각·첫 동의 포함) → 신호가 잡히면 보내기 → 기록은 받은 시각 · 본사에 ‘통신 불량 · 자동’ 확인 요청 → 승인하면 누른 시각으로", async ({ browser }) => {
    // 새 현장 직원 (물류센터 담당)
    const hq = await login(browser, CEO.email, CEO.password);
    await hq.goto("/admin?tab=members");
    await hq.getByTestId("member-new").click();
    await hq.locator("#mf-name").fill("지하현장");
    await hq.locator("#mf-email").fill("b1@taekang.test");
    await pick(hq, "mf-role-field");
    await hq.getByTestId("member-form").getByText("물류센터").click();
    await hq.getByTestId("member-save").click();
    await expect(hq.getByTestId("issued-password")).toContainText("b1@taekang.test");
    const temp = /임시 비밀번호\s*(\S+)/.exec(await hq.getByTestId("issued-password").innerText())![1];
    const page = await login(browser, "b1@taekang.test", temp, { width: 390, height: 844 });
    await page.locator("#a-cur").fill(temp);
    await page.locator("#a-new").fill("Basement2026");
    await page.locator("#a-new2").fill("Basement2026");
    await page.getByTestId("password-submit").click();
    await expect(page).toHaveURL(/\/field/);
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation({ latitude: 37.5014, longitude: 127.0398, accuracy: 20 });

    // 지하에서 출근을 누르고 약 10분 뒤에 신호가 잡힌 상황 (휴대폰 시계 = 10분 전)
    const pressed = new Date(Date.now() - 10 * 60_000);
    await page.clock.setFixedTime(pressed);
    await page.route("**/api/commands", (r) => r.abort("internetdisconnected"));
    await page.getByTestId("att-in").click();
    await page.getByTestId("att-consent-yes").click();
    await expect(page.getByTestId("att-result")).toContainText("휴대폰에 저장했어요");
    await expect(page.getByTestId("att-queued")).toContainText("휴대폰에 저장됨");
    await expect(page.getByTestId("att-queued").getByTestId("att-out")).toBeVisible(); // 저장된 출근 다음엔 퇴근 버튼
    await expect(page.getByTestId("outbox-waiting")).toContainText("아직 못 보낸 기록 1건");
    // 새로고침해도 남아 있다
    await page.reload();
    await expect(page.getByTestId("att-queued")).toContainText("휴대폰에 저장됨");
    // 신호가 잡힘 → 휴대폰이 알아서 보낸다 (30초마다 다시 보내기와 겹쳐도 결과가 같도록 ‘연결됨’ 신호로)
    await page.unroute("**/api/commands");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByTestId("outbox")).toHaveCount(0, { timeout: 40_000 });
    await expect(page.getByTestId("att-status")).toContainText("물류센터 출근");

    const rec = async () =>
      ((await (await hq.request.get("/api/state")).json()).db.attendance as { siteId: string; inAt: string; inSentLater?: { pressedAt: string; requestId?: string } }[]).find((r) => r.siteId === siteId && r.inSentLater)!;
    const r0 = await rec();
    // 기록은 서버가 받은 시각 (누른 시각보다 9분 넘게 늦음) · 첫 동의도 함께 기록
    expect(Date.parse(r0.inAt) - Date.parse(r0.inSentLater!.pressedAt)).toBeGreaterThan(9 * 60_000);
    expect(r0.inSentLater!.requestId).toBeTruthy();
    await hq.goto("/orders?tab=fixes");
    const row = hq.getByTestId("fix-row").filter({ hasText: "통신 불량 · 자동" });
    await expect(row).toContainText("누른 시각 확인");
    await expect(row).toContainText("지하현장");
    await row.getByTestId("fix-confirm").click();
    await expect(hq.getByTestId("fix-row").filter({ hasText: "통신 불량 · 자동" })).toHaveAttribute("data-status", "approved");
    const r1 = await rec();
    // 승인하면 누른 시각(분 단위)으로
    expect(Math.abs(Date.parse(r1.inAt) - pressed.getTime())).toBeLessThan(60_000);
    await hq.context().close();
    await page.context().close();
  });

  test("개인위치정보: 대표가 보관 기간·열람 범위를 정함 → 현장소장 ‘내 위치 기록’ → 그만두기 → 서버에서 좌표 삭제", async ({ browser }) => {
    const ceo = await login(browser, CEO.email, CEO.password);
    await ceo.goto("/admin?tab=privacy");
    await expect(ceo.getByTestId("admin-privacy")).toContainText("보관 기간이 정해지지 않았습니다");
    await ceo.getByTestId("privacy-days").selectOption("365");
    await pick(ceo, "privacy-viewers-ceo");
    await ceo.getByTestId("privacy-save").click();
    await expect(ceo.getByTestId("privacy-notice")).toContainText("1년이 지나면 좌표를 자동으로 지웁니다");
    const park = ceo.locator('[data-testid="privacy-person"]').filter({ hasText: "박현장" }).first();
    await expect(park).toContainText("다시 동의 필요");
    // 대표는 서버에서 좌표를 받는다
    const before = await (await ceo.request.get("/api/state")).json();
    expect(JSON.stringify(before.db.attendance)).toMatch(/"lat"/);

    // 현장소장: ‘기간 미정’으로 동의했으므로 기간이 정해지면 다음 출근 때 한 번 다시 묻는다(D-49) → 그만두기
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    await field.goto("/my");
    await expect(field.getByTestId("my-location-state")).toHaveAttribute("data-state", "outdated");
    await expect(field.getByTestId("my-location")).toContainText("1년 지나면 좌표 자동 삭제");
    await expect(field.getByTestId("my-location-row").first()).toBeVisible();
    await field.getByTestId("my-location-withdraw").click();
    await field.getByTestId("my-location-withdraw-yes").click();
    await expect(field.getByTestId("my-location-msg")).toContainText("위치 기록을 그만뒀어요");
    await expect(field.getByTestId("my-location-state")).toHaveAttribute("data-state", "none");
    // 규칙·삭제는 대표만 (현장 직원이 직접 보내도 서버가 거부)
    const origin = new URL(field.url()).origin;
    const denied = await field.request.post("/api/commands", { headers: { Origin: origin }, data: { name: "setLocationPolicy", args: { retentionDays: 30, viewers: "hq" } } });
    expect(denied.status()).toBe(403);

    // 서버 DB에서 좌표가 지워졌다 (대표가 받아도 없음) · 판정은 남음
    const after = await (await ceo.request.get("/api/state")).json();
    const mine = (after.db.attendance as { userId: string; inGeo: { status: string; lat?: number; purged?: boolean } }[]).filter((r) => r.userId === after.db.users.find((u: { name: string }) => u.name === "박현장")?.id);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.inGeo.lat === undefined && !!r.inGeo.status)).toBe(true);
    expect(mine.some((r) => r.inGeo.purged)).toBe(true);
    await ceo.reload();
    await expect(park).toContainText("동의 안 함");
    await ceo.context().close();
    await field.context().close();
  });

  test("오류·의견: 화면 오류 자동 기록(개인정보 지움) · 현장 의견 → 대표 반영 → 현장에 결과 · 로그인 없이 보내기 차단", async ({ browser }) => {
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    await field.goto("/my");
    // 화면에서 예상 못 한 오류 (전화번호가 섞인 문구)
    // 오류 감지는 화면이 다 뜬 뒤(useEffect) 붙는다 — 느린 실행에서 그 전에 던지면 못 잡으므로 잡힐 때까지 다시 던진다 (같은 문구는 1번만 보내므로 번호를 붙임)
    let tries = 0;
    await expect(async () => {
      tries += 1;
      const sentErr = field.waitForResponse((r) => r.url().endsWith("/api/client-error") && r.request().method() === "POST", { timeout: 3_000 });
      await field.evaluate((n) => setTimeout(() => { throw new Error(`테스트 화면 오류 010-1234-5678 (시도 ${n})`); }, 0), tries);
      expect((await sentErr).status()).toBe(200);
    }).toPass({ timeout: 30_000 });
    // 현장 의견
    await field.getByTestId("fb-cat-photo").click();
    await field.getByTestId("fb-send").click();
    await expect(field.getByTestId("fb-msg")).toContainText("보냈어요");

    const ceo = await login(browser, CEO.email, CEO.password);
    await ceo.goto("/quality");
    const err = ceo.getByTestId("quality-error").filter({ hasText: "테스트 화면 오류" }).first();
    await expect(err).toHaveAttribute("data-source", "client");
    await expect(err).toContainText("[숫자]");
    await expect(err).not.toContainText("1234-5678");
    await expect(err).toContainText("/my");
    const fb = ceo.getByTestId("quality-fb").filter({ hasText: "사진이 잘 안 올라가요" });
    await fb.getByTestId("fb-status-done").click();
    await fb.getByTestId("fb-reply").fill("사진 크기를 줄여 더 빨리 올라가게 했습니다");
    await fb.getByTestId("fb-save").click();
    await expect(fb).toHaveAttribute("data-status", "done");
    // 현장 직원은 오류 기록을 볼 수 없다 / 로그인 없이 오류 보내기 차단
    expect((await field.request.get("/api/errors")).status()).toBe(403);
    const anon = await browser.newContext();
    expect((await anon.request.post(new URL("/api/client-error", ceo.url()).toString(), { data: { message: "x" } })).status()).toBe(401);
    await anon.close();
    await field.reload();
    await expect(field.locator('[data-testid="fb-mine-item"][data-status="done"]')).toContainText("사진 크기를 줄여");
    await ceo.context().close();
    await field.context().close();
  });

  test("검수 확인서·그림 안내: 운영 기록으로 근거(출근·앱 오류 횟수) · 가상 데이터 표시 없음 · 현장 직원은 확인서 못 봄", async ({ browser }) => {
    const ceo = await login(browser, CEO.email, CEO.password);
    await ceo.goto("/acceptance");
    await ceo.getByTestId("acc-stage-2").click();
    const s1 = ceo.locator('[data-testid="acc-item"][data-key="S1"]');
    await expect(s1.locator('[data-has="1"]').first()).toContainText("출근 기록");
    await expect(ceo.getByTestId("acc-foot")).not.toContainText("DEMO");
    await ceo.getByTestId("acc-stage-4").click();
    // 앞 시험에서 기록된 화면 오류를 서버 오류 기록에서 센다
    await expect(ceo.locator('[data-testid="acc-item"][data-key="feedback"]')).toContainText(/기록된 앱 오류\s*[1-9]\d*회/);
    const text = (await ceo.getByTestId("acc-doc").innerText()).replace(/\s+/g, " ");
    expect(text).not.toMatch(/\d[\d,]*\s*(만\s*)?원(?![가-힣])|\d\s*억/);
    await ceo.context().close();

    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    await field.goto("/acceptance");
    await expect(field.getByTestId("access-denied")).toBeVisible();
    await field.goto("/help");
    await field.getByTestId("help-quick-link").click();
    await expect(field.getByTestId("quick-step")).toHaveCount(6);
    for (const el of await field.getByTestId("quick-img").all()) {
      await el.scrollIntoViewIfNeeded();
      await expect.poll(() => el.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
    }
    await field.context().close();
  });

  test("시범 운영 준비: 직원별 첫 로그인·첫 출근 · 첫 로그인 전 직원은 임시 비밀번호를 새로 만들어 쪽지로 → 그 비밀번호로 로그인", async ({ browser }) => {
    const ceo = await login(browser, CEO.email, CEO.password);
    await ceo.goto("/admin?tab=members");
    await ceo.getByTestId("member-new").click();
    await ceo.locator("#mf-name").fill("신입현장");
    await ceo.locator("#mf-email").fill("new@taekang.test");
    await pick(ceo, "mf-role-field");
    await ceo.getByTestId("member-save").click();
    await expect(ceo.getByTestId("issued-password")).toContainText("new@taekang.test");

    await ceo.goto("/launch");
    await expect(ceo.getByTestId("launch-summary")).toBeVisible();
    await expect(ceo.getByTestId("launch-site")).toHaveCount(1);
    await expect(ceo.locator('[data-testid="launch-site"] [data-key="geo"]')).toHaveAttribute("data-status", "ok");
    const park = ceo.locator('[data-testid="launch-person"]').filter({ hasText: "박현장" });
    await expect(park).toContainText("첫 로그인 끝");
    await expect(park).toContainText("첫 출근");
    await expect(park).toContainText("park@taekang.test");
    const fresh = ceo.locator('[data-testid="launch-person"]').filter({ hasText: "신입현장" });
    await expect(fresh).toContainText("첫 로그인 전");
    await expect(fresh).toContainText("담당 현장 없음");
    await expect(ceo.getByTestId("launch-blockers")).toContainText("신입현장 담당 현장");
    await fresh.getByTestId("launch-pick").check();
    await ceo.getByTestId("launch-slips").click();
    await expect(ceo.getByTestId("launch-reset-ask")).toContainText("신입현장");
    await ceo.getByTestId("launch-reset-yes").click();
    const pw = (await ceo.getByTestId("slip-dialog").getByTestId("slip-password").innerText()).trim();
    expect(pw).toMatch(/^[A-Za-z2-9]{10}$/);
    await expect(ceo.getByTestId("slip-dialog")).toContainText("new@taekang.test");
    await ceo.context().close();
    // 쪽지의 임시 비밀번호로 로그인 → 새 비밀번호 정하기 화면
    const n = await login(browser, "new@taekang.test", pw, { width: 390, height: 844 });
    await expect(n).toHaveURL(/\/account/);
    await n.context().close();
  });

  test("휴대폰 분실: 대표가 ‘모든 기기 로그아웃’ → 그 휴대폰은 바로 로그인 풀림 → 활동 이력에 남음", async ({ browser }) => {
    const phone = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    expect((await phone.request.get("/api/state")).status()).toBe(200);
    const ceo = await login(browser, CEO.email, CEO.password);
    await ceo.goto("/admin?tab=members");
    const row = ceo.getByTestId("member-row").filter({ hasText: "박현장" });
    await expect(row.getByTestId("member-devices")).toContainText("로그인된 기기");
    await expect(row.getByTestId("member-devices")).toContainText("마지막 사용");
    await row.getByTestId("member-signout").click();
    await row.getByTestId("member-signout-yes").click();
    await expect(row.getByTestId("member-devices")).toHaveAttribute("data-devices", "0");
    expect((await phone.request.get("/api/state")).status()).toBe(401);
    await ceo.goto("/audit");
    await expect(ceo.locator('[data-testid="audit-row"][data-type="member"]').filter({ hasText: "모든 기기 로그아웃 — 박현장" })).toHaveCount(1);
    await phone.context().close();
    await ceo.context().close();
  });

  test("다른 사이트에서 보낸 쓰기 요청은 차단 (Origin 확인)", async ({ browser }) => {
    const page = await login(browser, CEO.email, CEO.password);
    // 형식이 틀린 본문(null·배열)은 서버 오류(500)가 아니라 400
    for (const body of ["null", "[]", "1"]) expect((await page.request.post("/api/commands", { headers: { "Content-Type": "application/json" }, data: body })).status()).toBe(400);
    const r = await page.request.post("/api/commands", { headers: { Origin: "https://evil.example" }, data: { name: "setThresholds", args: {} } });
    expect(r.status()).toBe(403);
  });

  // 현장소장 계정을 쓰므로 ‘비활성화’ 시험보다 앞에 (D-74)
  test("하자 접수 링크(D-74): 본사가 만든 주소로 로그인 없는 휴대폰이 접수(사진·연락처) → 진행 확인 주소 → 연락처는 본사와 배정된 보수 담당자만 → 보수 사진 회신 → 접수자 확인 → 장난 접수 버리기(사진 원본까지) → 주소 바꾸기 → 닫으면 410·다시 열기", async ({ browser }) => {
    const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const PNG_FILE = { name: "leak.png", mimeType: "image/png", buffer: Buffer.from(PNG.split(",")[1], "base64") };
    const cmd = async (page: Page, name: string, args: unknown) => {
      const r = await page.request.post("/api/commands", { data: { name, args } });
      return { status: r.status(), body: await r.json().catch(() => null) };
    };
    const state = async (page: Page) => (await (await page.request.get("/api/state")).json()).db;
    const hq = await login(browser, CEO.email, CEO.password);

    // 본사: 현장 상세에서 접수 링크 만들기 → QR·주소
    await hq.goto(`/sites/${siteId}?tab=requests`);
    const card = hq.getByTestId("intake-card");
    await card.getByTestId("intake-label").fill("관리사무소용");
    await card.getByTestId("intake-create").click();
    await expect(hq.getByTestId("intake-dialog").getByRole("img", { name: "하자 접수 QR" })).toBeVisible();
    const url = await hq.getByTestId("intake-url").inputValue();
    expect(url).toMatch(/\/r\/[A-Za-z0-9_-]{22}$/);
    const token = url.split("/r/")[1];
    await hq.getByTestId("intake-dialog-done").click();
    const row = card.getByTestId("intake-row");
    await expect(row).toHaveAttribute("data-state", "open");

    // 로그인하지 않은 휴대폰 — 로그인 화면으로 보내지 않고 접수 화면만
    const anonCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const anon = await anonCtx.newPage();
    const res = await anon.goto(url);
    expect(res!.status()).toBe(200);
    expect(res!.headers()["referrer-policy"]).toBe("no-referrer");
    expect(res!.headers()["x-robots-tag"]).toContain("noindex");
    const form = anon.getByTestId("intake-page");
    await expect(form).toHaveAttribute("data-state", "open");
    await expect(anon).toHaveURL(url);
    await expect(anon.getByTestId("public-demo")).toHaveCount(0);
    await expect(anon.getByTestId("intake-site")).not.toBeEmpty();
    // 접수 주소로는 아무것도 읽지 못한다 — 회사·현장 이름과 공개 대표 번호뿐 (D-77: 첫 설정에서 대표 번호가 필수가 되어 늘 들어 있다)
    const open = await anon.request.get(`/api/intake/${token}`);
    expect(open.headers()["cache-control"]).toBe("private, no-store");
    expect(open.headers()["x-robots-tag"]).toContain("noarchive");
    const openBody = await open.json();
    expect(Object.keys(openBody).sort()).toEqual(["company", "phone", "siteName"]);
    expect(openBody.phone).toBe("031-123-4567");
    expect((await anon.request.get("/api/state")).status()).toBe(401);
    expect((await anon.request.get(`/api/intake/${flip(token)}`)).status()).toBe(404);
    // 서버가 다시 확인한다: 동의 없이·기계가 채운 칸이 있으면 받지 않는다
    const base = { idempotencyKey: "e2e-intake-bad", location: "1층", description: "x", name: "홍길동", phone: "010-1234-5678", photoDataUrls: [] };
    expect((await anon.request.post(`/api/intake/${token}`, { data: { ...base, consent: false } })).status()).toBe(400);
    expect((await anon.request.post(`/api/intake/${token}`, { data: { ...base, consent: true, website: "http://spam.test" } })).status()).toBe(400);
    expect((await anon.request.post(`/api/intake/${token}`, { data: { ...base, consent: true }, headers: { origin: "https://evil.test" } })).status()).toBe(403);
    expect((await state(hq)).partnerRequests.some((r: { intake?: unknown }) => r.intake)).toBe(false);

    // 접수 (사진 1장)
    await anon.getByTestId("intake-location").fill("5층 501호 발코니 창");
    await anon.getByTestId("intake-description").fill("창이 끝까지 닫히지 않습니다.");
    await anon.getByTestId("intake-photo-input").setInputFiles(PNG_FILE);
    await expect(anon.getByTestId("intake-photo")).toHaveCount(1);
    await anon.getByTestId("intake-name").fill("홍길동");
    await anon.getByTestId("intake-phone").fill("010-1234-5678");
    await anon.getByTestId("intake-org").fill("관리사무소");
    await anon.getByTestId("intake-consent").check();
    await anon.getByTestId("intake-submit").click();
    await expect(anon.getByTestId("intake-done")).toBeVisible();
    const no = await anon.getByTestId("intake-no").innerText();
    const statusUrl = await anon.getByTestId("intake-status-url").inputValue();
    expect(statusUrl).toMatch(/\/r\/s\/[A-Za-z0-9_-]{32}$/);
    const key = statusUrl.split("/r/s/")[1];

    // 본사 데이터: 접수자 이름·연락처와 진행 확인 주소(접수자에게 다시 알려 줄 수 있게)는 있고, 주소 찾기용 해시·내부 표시는 없다
    const s1 = await state(hq);
    const req = s1.partnerRequests.find((r: { location?: string }) => r.location === "5층 501호 발코니 창");
    expect(req.intake).toMatchObject({ no, org: "관리사무소", name: "홍길동", phone: "010-1234-5678" });
    expect(req.partnerUserId).toBe("");
    expect(req.title).toBe("창이 끝까지 닫히지 않습니다.");
    expect(req.statusToken).toBe(key);
    for (const k of ["statusKey", "intakeKey", "intakeSrc"]) expect(req[k]).toBeUndefined();
    const sentId = req.photoIds[0];
    expect(s1.intakes[0]).toMatchObject({ label: "관리사무소용", count: 1 });
    // 활동 이력에는 이름·연락처를 적지 않는다
    const log = s1.activityLogs.find((l: { summary: string }) => l.summary.includes("하자 접수(링크)"));
    expect(log.summary).toContain(`접수 번호 ${no}`);
    expect(JSON.stringify(s1.activityLogs)).not.toMatch(/홍길동|1234-5678|501호/);
    // 현장 직원·발주처 계정은 접수 링크도, 접수자도, 진행 확인 주소도, (작업지시 전에는) 접수 사진도 받지 않는다
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    const partner = await login(browser, PARTNER.email, PARTNER.password);
    for (const p of [field, partner]) {
      const s = await state(p);
      expect(s.intakes).toEqual([]);
      expect(JSON.stringify(s)).not.toMatch(/홍길동|1234-5678/);
      expect(JSON.stringify(s)).not.toContain(token);
      expect(JSON.stringify(s)).not.toContain(key);
      expect(s.photos.some((x: { id: string }) => x.id === sentId)).toBe(false);
      expect((await p.request.get(`/api/photos/${sentId}`)).status()).toBe(404);
      expect((await cmd(p, "discardIntakeRequests", { requestIds: [req.id], reason: "spam" })).status).toBe(403);
      expect((await cmd(p, "registerPhoneDefect", { siteId, location: "x", description: "y" })).status).toBe(403);
      expect((await cmd(p, "createIntake", { siteId })).status).toBe(403);
      expect((await cmd(p, "closeIntake", { intakeId: s1.intakes[0].id })).status).toBe(403);
      expect((await cmd(p, "renewIntakeStatus", { requestId: req.id })).status).toBe(403);
    }

    // 진행 확인 (로그인 없음): 접수 단계 · 보낸 사진은 장수만(원본을 다시 내주지 않는다) · 이름·연락처 없음
    await anon.getByTestId("intake-status-open").click();
    const status = anon.getByTestId("intake-status");
    await expect(status).toHaveAttribute("data-state", "step-0");
    await expect(anon.getByTestId("status-no")).toHaveText(no);
    await expect(anon.getByTestId("status-sent-photos")).toContainText("보낸 사진 1장");
    const api = await anon.request.get(`/api/intake/status/${key}`);
    expect(api.headers()["cache-control"]).toBe("private, no-store");
    const view = await api.json();
    // 공개 대표 번호는 첫 설정에서 필수 (D-77) — 그 밖의 키는 그대로
    expect(Object.keys(view).sort()).toEqual(["canConfirm", "canReopen", "company", "createdAt", "description", "hint", "label", "location", "no", "phone", "photos", "sentPhotos", "siteName", "step", "steps"]);
    expect(view).toMatchObject({ sentPhotos: 1, photos: [] });
    expect(JSON.stringify(view)).not.toMatch(/홍길동|1234-5678/);
    expect(JSON.stringify(view)).not.toContain(sentId);
    expect((await anon.request.get(`/api/photos/${sentId}`)).status()).toBe(401);
    expect((await anon.request.get(`/api/intake/status/${key}/photo/${sentId}`)).status()).toBe(404);
    expect((await anon.request.get(`/api/intake/status/${flip(key)}`)).status()).toBe(404);
    // 회신 전에는 ‘확인’할 수 없다
    expect((await anon.request.post(`/api/intake/status/${key}/confirm`, { data: {} })).status()).toBe(409);

    // 본사: 하자보수에 접수자 이름·전화 → 작업지시 → 현장 완료(사진) → 보수 사진과 회신 (요청함이 아니라 하자보수 · D-76)
    const fieldId = (await (await field.request.get("/api/auth/me")).json()).me.id;
    // 작업지시는 하자보수 화면에서 바로 (D-75) — 메뉴 배지에 본사 할 일, 줄의 ‘작업지시 보내기’ → 창 → 보내기
    await hq.goto("/defects?view=todo");
    await expect(hq.getByTestId("nav-defects")).toContainText(/\d/);
    const drow = hq.getByTestId("defect-row").filter({ hasText: "5층 501호 발코니 창" });
    const item = drow;
    await drow.getByTestId("defect-more").click();
    await expect(drow.getByTestId("request-intake-who")).toHaveText("관리사무소 홍길동");
    await expect(drow.getByTestId("request-intake-phone")).toHaveAttribute("href", "tel:01012345678");
    await expect(drow).toHaveAttribute("data-next", "assign");
    await drow.getByTestId("defect-order").click();
    const om = hq.getByTestId("defect-order-modal");
    await om.getByTestId("defect-order-assignee").selectOption(fieldId);
    await expect(om.getByTestId("defect-order-contact")).toBeChecked();
    await om.getByTestId("defect-order-send").click();
    await expect(om).toHaveCount(0);
    await expect.poll(async () => (await state(hq)).workOrders.some((w: { sourcePartnerRequestId?: string }) => w.sourcePartnerRequestId === req.id)).toBe(true);
    const woId = (await state(hq)).workOrders.find((w: { sourcePartnerRequestId?: string }) => w.sourcePartnerRequestId === req.id).id;
    // 펼친 그대로 ‘진행 중’ 보기에서 처리 이력에 ‘작업지시’가 남는다
    await hq.getByTestId("defect-view-open").click();
    await expect(drow.getByTestId("defect-more")).toHaveAttribute("aria-expanded", "true");
    await expect(drow.getByTestId("defect-timeline")).toContainText("작업지시");
    // 작업지시를 받은 현장 휴대폰: 접수 사진과, 본사가 ‘연락처 보여 주기’를 골랐으므로 방문 전 연락할 분 — 요청 자체·진행 확인 주소는 없다
    await field.goto("/my-actions");
    const woCard = field.locator(`[data-wo="${woId}"]`);
    await expect(woCard.getByTestId("wo-ref-photos").locator("img")).toHaveCount(1);
    await expect(woCard.getByTestId("wo-contact")).toContainText("관리사무소 홍길동");
    await expect(woCard.getByTestId("wo-contact-phone")).toHaveAttribute("href", "tel:01012345678");
    const fs = await state(field);
    expect(fs.partnerRequests).toEqual([]);
    expect(JSON.stringify(fs)).not.toContain(key);
    expect((await field.request.get(`/api/photos/${sentId}`)).status()).toBe(200);
    await anon.getByTestId("status-refresh").click();
    await expect(status).toHaveAttribute("data-state", "step-1");
    expect((await cmd(field, "workOrderStep", { workOrderId: woId, action: "complete", note: "창 레일 조정", photoDataUrls: [PNG] })).status).toBe(200);
    const donePhoto = (await state(hq)).workOrders.find((w: { id: string }) => w.id === woId).donePhotoIds[0];
    // 회신에 붙이기 전에는 보수 사진을 받을 수 없다
    expect((await anon.request.get(`/api/intake/status/${key}/photo/${donePhoto}`)).status()).toBe(404);
    expect((await cmd(hq, "updatePartnerRequest", { requestId: req.id, patch: { status: "answered", reply: "창 레일을 조정했습니다. 여닫이 확인했습니다.", sharePhotoIds: [donePhoto] } })).status).toBe(200);
    expect((await anon.request.get(`/api/intake/status/${key}/photo/${donePhoto}`)).status()).toBe(200);

    // 접수자: 회신·보수 사진 → ‘보수 확인했습니다’ (한 번만)
    await anon.getByTestId("status-refresh").click();
    await expect(anon.getByTestId("status-reply")).toContainText("창 레일을 조정했습니다");
    await expect(anon.getByTestId("status-repair-photos").locator("img")).toHaveCount(1);
    await anon.getByTestId("status-note").fill("감사합니다");
    await anon.getByTestId("status-confirm-btn").click();
    await expect(anon.getByTestId("status-confirmed")).toBeVisible();
    await expect(status).toHaveAttribute("data-state", "confirmed");
    expect((await anon.request.post(`/api/intake/status/${key}/confirm`, { data: {} })).status()).toBe(409);
    expect((await anon.request.post(`/api/intake/status/${key}/reopen`, { data: { note: "다시 안 닫힙니다" } })).status()).toBe(409);
    expect(await anon.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await hq.goto("/defects?view=all");
    await expect(item).toHaveAttribute("data-next", "closed");
    await item.getByTestId("defect-more").click();
    await expect(item.getByTestId("defect-timeline")).toContainText("접수자 확인");
    await expect(item.getByTestId("defect-timeline")).toContainText("감사합니다");
    // 본사가 작업지시를 확인하면 현장 휴대폰에 접수자 연락처를 더 보내지 않는다
    expect((await cmd(hq, "reviewWorkOrder", { workOrderId: woId, decision: "confirm" })).status).toBe(200);
    expect(JSON.stringify(await state(field))).not.toMatch(/홍길동|1234-5678/);

    // 장난 접수: 사진과 함께 들어온 것을 본사가 버리면 접수·사진 기록·사진 원본이 모두 지워진다
    const junk = await anon.request.post(`/api/intake/${token}`, { data: { ...base, idempotencyKey: "e2e-intake-junk-0123456789", location: "ㅁㄴㅇㄹ", description: "광고", consent: true, photoDataUrls: [PNG] } });
    expect(junk.status()).toBe(200);
    const junkKey = (await junk.json()).statusToken;
    const js = await state(hq);
    const junkReq = js.partnerRequests.find((r: { location?: string }) => r.location === "ㅁㄴㅇㄹ");
    const junkPhoto = junkReq.photoIds[0];
    expect((await hq.request.get(`/api/photos/${junkPhoto}`)).status()).toBe(200);
    expect((await cmd(hq, "discardIntakeRequests", { requestIds: [junkReq.id], reason: "spam" })).body.result).toEqual({ discarded: 1 });
    expect((await hq.request.get(`/api/photos/${junkPhoto}`)).status()).toBe(404);
    expect((await anon.request.get(`/api/intake/status/${junkKey}`)).status()).toBe(404);
    expect((await state(hq)).partnerRequests.some((r: { id: string }) => r.id === junkReq.id)).toBe(false);
    // 작업지시를 보낸 접수는 버릴 수 없다
    expect((await cmd(hq, "discardIntakeRequests", { requestIds: [req.id], reason: "spam" })).status).toBe(409);

    // 본사: 진행 확인 주소 바꾸기 → 앞의 주소는 404, 새 주소는 열린다
    const renewed = await cmd(hq, "renewIntakeStatus", { requestId: req.id });
    expect(renewed.status).toBe(200);
    expect(renewed.body.result.statusToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect((await anon.request.get(`/api/intake/status/${key}`)).status()).toBe(404);
    expect((await anon.request.get(`/api/intake/status/${key}/photo/${donePhoto}`)).status()).toBe(404);
    expect((await anon.request.get(`/api/intake/status/${renewed.body.result.statusToken}`)).status()).toBe(200);

    // 닫으면 바로 접수되지 않는다 (화면 안내 · API 410)
    await hq.goto(`/sites/${siteId}?tab=requests`);
    hq.once("dialog", (d) => d.accept());
    await row.getByTestId("intake-close").click();
    await expect(row).toHaveAttribute("data-state", "closed");
    const gone = await anon.request.get(`/api/intake/${token}`);
    expect(gone.status()).toBe(410);
    expect((await gone.json()).code).toBe("closed");
    expect((await anon.request.post(`/api/intake/${token}`, { data: { ...base, idempotencyKey: "e2e-intake-closed", consent: true } })).status()).toBe(410);
    await anon.goto(url);
    await expect(form).toHaveAttribute("data-state", "closed");
    await expect(anon.getByTestId("public-gone-company")).not.toBeEmpty();
    // 잘못 닫았으면 다시 연다 — 같은 주소로 다시 접수된다
    await card.getByTestId("intake-reopen").click();
    await expect(card.getByTestId("intake-list").getByTestId("intake-row")).toHaveAttribute("data-state", "open");
    expect((await anon.request.get(`/api/intake/${token}`)).status()).toBe(200);
    for (const c of [anonCtx, partner.context(), field.context(), hq.context()]) await c.close();
  });

  test("보고를 쓰는 도중 로그인이 풀릴 때(D-131): 다시 로그인하면 쓰던 보고를 그 질문부터 이어서", async ({ browser }) => {
    const page = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    await page.goto("/field/report");
    await expect(page.getByTestId("easy-report")).toHaveAttribute("data-step", "work");
    const chip = page.getByTestId("work-chip").first();
    await chip.click();
    const picked = (await chip.innerText()).trim();
    await page.getByTestId("easy-next").click();
    await expect(page.getByTestId("easy-report")).not.toHaveAttribute("data-step", "work");
    const step = await page.getByTestId("easy-report").getAttribute("data-step");
    await page.context().clearCookies();
    await page.waitForURL((u) => u.pathname === "/login", { timeout: 20_000 });
    await page.locator("#l-email").fill(FIELD.email);
    await page.locator("#l-pw").fill(FIELD.password);
    await page.getByTestId("login-submit").click();
    // 보던 화면으로 돌아온다
    await page.waitForURL((u) => u.pathname === "/field/report");
    await page.getByTestId("resume-yes").click();
    await expect(page.getByTestId("easy-report")).toHaveAttribute("data-step", step!);
    await page.getByRole("button", { name: "이전", exact: true }).click();
    await expect(page.getByTestId("work-chip").filter({ hasText: picked }).first()).toHaveAttribute("aria-pressed", "true");
    await page.context().close();
  });

  test("비활성화하면 그 사람의 로그인이 즉시 끊긴다", async ({ browser }) => {
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    expect((await field.request.get("/api/state")).status()).toBe(200);
    const admin = await login(browser, CEO.email, CEO.password);
    await admin.goto("/admin?tab=members");
    await admin.getByTestId("member-row").filter({ hasText: "박현장" }).getByRole("button", { name: "일시 정지" }).click();
    // 버튼이 ‘다시 사용’으로 바뀐 것(처리 완료)을 기다린다 (D-90: 비활성 → 일시 정지)
    await expect(admin.getByTestId("member-row").filter({ hasText: "박현장" }).getByRole("button", { name: "다시 사용", exact: true })).toBeVisible();
    expect((await field.request.get("/api/state")).status()).toBe(401);
  });

  test("로그아웃 후 데이터 접근 불가 / 화면 가로 넘침 없음", async ({ browser }) => {
    for (const w of [390, 1440]) {
      const page = await login(browser, CEO.email, CEO.password, { width: w, height: 900 });
      for (const r of ["/dashboard", `/sites/${siteId}`, "/admin", "/admin?tab=members", "/report", "/settings", "/labor", "/attendance", "/orders", "/schedule", "/data", "/usage", "/help", "/audit", "/daily", "/quality", "/acceptance", "/launch", "/design", "/help/quick", "/admin?tab=privacy", "/field/check", "/my"]) {
        await page.goto(r);
        await page.waitForTimeout(300);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(over, `${r} @${w}`).toBeLessThanOrEqual(1);
      }
      if (w === 1440) {
        await page.getByTestId("user-menu").click();
        await page.getByTestId("logout").click();
        await expect(page).toHaveURL(/\/login/);
        expect((await page.request.get("/api/state")).status()).toBe(401);
      }
    }
  });

  test("보고서 링크(D-73): 본사가 만든 주소를 로그인 없는 브라우저에서 열기 → 공개 사진만 → 열어 본 횟수 → 공개를 끄면 사진 404 → 닫으면 410 · 발주처는 만들 수 없음", async ({ browser }) => {
    const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const cmd = async (page: Page, name: string, args: unknown) => {
      const r = await page.request.post("/api/commands", { data: { name, args } });
      return { status: r.status(), body: await r.json().catch(() => null) };
    };
    const state = async (page: Page) => (await (await page.request.get("/api/state")).json()).db;
    const hq = await login(browser, CEO.email, CEO.password);
    const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    // 사진 2장 중 1장만 발주처 공개
    const rep = await cmd(hq, "submitFieldReport", { idempotencyKey: "e2e-share-1", siteId, reportDate: today, workDone: "보고서 링크용 사진", photos: [{ dataUrl: PNG }, { dataUrl: PNG }] });
    expect(rep.status).toBe(200);
    const [p1, p2] = (await state(hq)).photos.filter((p: { reportId?: string }) => p.reportId === rep.body.result.reportId).map((p: { id: string }) => p.id);
    expect((await cmd(hq, "setPhotoShare", { photoIds: [p1], shared: true, caption: "링크용 공개 사진" })).status).toBe(200);

    // 본사: 월간 보고서 → 링크로 보내기 (7일)
    await hq.goto(`/partner/report?site=${siteId}`);
    await hq.getByTestId("share-open").click();
    await hq.getByTestId("share-days-7").click();
    await hq.getByTestId("share-create").click();
    const url = await hq.getByTestId("share-url").inputValue();
    expect(url).toMatch(/\/s\/[A-Za-z0-9_-]{32}$/);
    const token = url.split("/s/")[1];
    await expect(hq.getByTestId("share-demo-note")).toHaveCount(0);
    await expect(hq.getByTestId("share-message")).toHaveValue(/공정 보고서입니다/);
    // 복사하지 않고 닫으면 한 번 더 묻는다 → 닫기
    hq.once("dialog", (d) => void d.accept());
    await hq.getByTestId("share-done").click();
    await expect(hq.getByTestId("share-dialog")).toHaveCount(0);
    // 화면 데이터에는 목록만 — 보고서 내용·주소 비밀값 없음
    const s1 = await state(hq);
    expect(s1.shares).toHaveLength(1);
    expect(s1.shares[0].snapshot).toBeUndefined();
    expect(s1.shares[0].views).toBe(0);
    expect(JSON.stringify(s1)).not.toContain(token);

    // 본사가 ‘열어 보기’(주소 뒤 #preview)로 확인한 것은 세지 않는다 — 받는 분이 열기 전에 ‘처음 열림’ 알림이 나가지 않게
    const pre = await hq.context().newPage();
    await pre.goto(`${url}#preview`);
    await expect(pre.getByTestId("share-preview-note")).toBeVisible();
    await expect(pre.getByTestId("report-body")).toBeVisible();
    await pre.waitForTimeout(800);
    expect((await state(hq)).shares[0].views).toBe(0);
    await pre.close();

    // 로그인하지 않은 다른 브라우저(휴대폰) — 로그인 화면으로 보내지 않고 문서만
    const anonCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const anon = await anonCtx.newPage();
    const res = await anon.goto(url);
    expect(res!.status()).toBe(200);
    expect(res!.headers()["referrer-policy"]).toBe("no-referrer");
    expect(res!.headers()["x-robots-tag"]).toContain("noindex");
    const share = anon.getByTestId("share-page");
    await expect(share).toHaveAttribute("data-state", "open");
    await expect(anon).toHaveURL(url);
    await expect(anon.getByTestId("report-body")).toContainText("월간 공정 보고서");
    await expect(anon.getByTestId("report-photo")).toHaveCount(1);
    const img = anon.getByTestId("report-photo").locator("img");
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    await expect(anon.getByTestId("report-request-counts")).toBeVisible();
    await expect(anon.getByTestId("report-requests")).toHaveCount(0);
    const text = (await share.innerText()).replace(/\s+/g, " ");
    expect(text).not.toMatch(/\d+(\.\d+)?억|\d[\d,]*만 원|이익률|원가/);
    expect(text).not.toContain("3층 거실 창 누수");
    expect(text).not.toContain("DEMO");
    expect(await anon.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    // 그 브라우저는 주소에 든 것만 본다 — 회사 데이터·다른 사진은 못 받는다
    expect((await anon.request.get("/api/state")).status()).toBe(401);
    expect((await anon.request.get(`/api/photos/${p1}`)).status()).toBe(401);
    expect((await anon.request.get(`/api/share/${token}/photo/${p1}`)).status()).toBe(200);
    expect((await anon.request.get(`/api/share/${token}/photo/${p2}`)).status()).toBe(404);
    const api = await anon.request.get(`/api/share/${token}`);
    expect(api.headers()["cache-control"]).toBe("private, no-store");
    expect(Object.keys(await api.json()).sort()).toEqual(["createdAt", "doc", "expiresAt", "hiddenPhotos", "title"]);
    expect(api.headers()["referrer-policy"]).toBe("no-referrer");
    expect(api.headers()["x-robots-tag"]).toContain("noarchive");
    expect((await anon.request.get(`/api/share/${flip(token)}`)).status()).toBe(404);

    // 열어 본 횟수: 본사 화면에 1번 (다시 열어도 30분 안에는 한 번)
    await expect.poll(async () => (await state(hq)).shares[0].views).toBe(1);
    await anon.reload();
    await expect(share).toHaveAttribute("data-state", "open");
    await hq.goto(`/sites/${siteId}?tab=requests`);
    const row = hq.getByTestId("shares-card").getByTestId("share-row");
    await expect(row.getByTestId("share-views")).toContainText("1번 열어 봄");
    expect((await state(hq)).activityLogs.some((l: { type: string; summary: string }) => l.type === "share" && l.summary.includes("처음 열림"))).toBe(true);

    // 공개를 끄면 링크의 사진도 바로 막힌다
    expect((await cmd(hq, "setPhotoShare", { photoIds: [p1], shared: false })).status).toBe(200);
    expect((await anon.request.get(`/api/share/${token}/photo/${p1}`)).status()).toBe(404);
    await anon.reload();
    await expect(anon.getByTestId("report-photo")).toHaveCount(0);
    await expect(anon.getByTestId("share-hidden-photos")).toContainText("1장");
    // 공개를 끈 사진은 번호·설명도 나가지 않는다
    const after = await (await anon.request.get(`/api/share/${token}`)).text();
    expect(after).not.toContain(p1);
    expect(after).not.toContain("링크용 공개 사진");
    expect(JSON.parse(after).hiddenPhotos).toBe(1);

    // 발주처 계정: 링크를 만들거나 닫을 수 없고, 목록도 받지 않는다
    const partner = await login(browser, PARTNER.email, PARTNER.password);
    expect((await cmd(partner, "createShare", { kind: "monthly", siteId })).status).toBe(403);
    expect((await cmd(partner, "revokeShare", { shareId: s1.shares[0].id })).status).toBe(403);
    expect((await state(partner)).shares).toEqual([]);

    // 닫으면 바로 열리지 않는다 (문서 410 · 사진 404)
    hq.once("dialog", (d) => d.accept());
    await row.getByTestId("share-revoke").click();
    await expect(row).toHaveAttribute("data-state", "revoked");
    const gone = await anon.request.get(`/api/share/${token}`);
    expect(gone.status()).toBe(410);
    expect((await gone.json()).code).toBe("revoked");
    expect((await anon.request.get(`/api/share/${token}/photo/${p1}`)).status()).toBe(404);
    await anon.reload();
    await expect(share).toHaveAttribute("data-state", "revoked");
    await expect(anon.getByTestId("report-body")).toHaveCount(0);
    for (const c of [anonCtx, partner.context(), hq.context()]) await c.close();
  });

  test("두 사람이 같은 현장을 고칠 때(D-131): 내가 안 고친 칸은 그 사이 바뀐 값을 지키고, 둘 다 고친 칸은 지금 값을 보여 주고 한 번 더", async ({ browser }) => {
    const page = await login(browser, CEO.email, CEO.password);
    const other = await login(browser, CEO.email, CEO.password);
    const st = async () => (await (await other.request.get("/api/state")).json()).db;
    const contract = async () => (await st()).contracts.find((c: { siteId: string }) => c.siteId === siteId).contractAmount as number;
    const first = await contract();
    const region = (await st()).sites.find((x: { id: string }) => x.id === siteId).region as string;
    /** 다른 자리(다른 로그인)에서 계약금액을 바꿔 저장한다 */
    const change = async (won: string) => {
      await other.goto("/admin?tab=sites");
      await other.getByTestId("admin-site-row").filter({ hasText: "물류센터" }).getByTestId("site-edit").click();
      await other.locator("#sf-contract").fill(won);
      await other.getByTestId("site-save").click();
      await expect(other.getByTestId("site-form")).toHaveCount(0);
    };
    const open = async () => {
      await page.goto("/admin?tab=sites");
      await page.getByTestId("admin-site-row").filter({ hasText: "물류센터" }).getByTestId("site-edit").click();
      await expect(page.getByTestId("site-form")).toBeVisible();
    };
    // ① 창을 열어 둔 사이 계약금액이 바뀌었다 — 지역만 고쳐 저장해도 계약금액은 그대로
    await open();
    await change("8억 5천만");
    await page.locator("#sf-region").fill("경기 이천");
    await page.getByTestId("site-save").click();
    await expect(page.getByTestId("site-form")).toHaveCount(0);
    expect(await contract()).toBe(850_000_000);
    expect((await st()).sites.find((x: { id: string }) => x.id === siteId).region).toBe("경기 이천");
    // ② 둘 다 계약금액을 고쳤다 — 저장하지 않고 지금 값을 보여 준다. 보고 다시 누르면 내 값
    await open();
    await change("8억 7천만");
    await page.locator("#sf-contract").fill("8억 2천만");
    await page.getByTestId("site-save").click();
    await expect(page.getByTestId("site-form")).toContainText("지금은 870,000,000원");
    expect(await contract()).toBe(870_000_000);
    await page.getByTestId("site-save").click();
    await expect(page.getByTestId("site-form")).toHaveCount(0);
    expect(await contract()).toBe(820_000_000);
    // 다음 시험을 위해 처음 값으로
    await open();
    await page.locator("#sf-contract").fill(String(first));
    await page.locator("#sf-region").fill(region);
    await page.getByTestId("site-save").click();
    await expect(page.getByTestId("site-form")).toHaveCount(0);
    expect(await contract()).toBe(first);
    for (const p of [page, other]) await p.context().close();
  });

  // 현장 상태를 바꾸므로 맨 끝에 (D-71)
  test("하자보증(D-71): 현장 ‘준공’으로 바꾸며 준공일 → 매일 점검(비밀값 필요)이 만료 30일 전 알림 기록 · 발주처에는 알림 기록 없음", async ({ browser }) => {
    const page = await login(browser, CEO.email, CEO.password);
    const r = await page.request.post("/api/commands", { data: { name: "setSiteWarranty", args: { siteId, months: 1 } } });
    expect(r.status()).toBe(200);
    await page.goto("/admin?tab=sites");
    await page.getByTestId("admin-site-row").filter({ hasText: "물류센터" }).getByTestId("site-edit").click();
    const form = page.getByTestId("site-form");
    await form.locator("#sf-status").selectOption("completed");
    await expect(form.getByTestId("sf-warranty")).toContainText("하자보증 1개월 시작");
    const today = await form.getByTestId("sf-warranty-done").inputValue();
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await form.getByTestId("site-save").click();
    await expect(form).toHaveCount(0);
    let site = (await (await page.request.get("/api/state")).json()).db.sites.find((s: { id: string }) => s.id === siteId);
    expect(site).toMatchObject({ status: "completed", warranty: { months: 1, completedDate: today } });
    // 매일 점검: 비밀값 없으면 거절, 맞으면 숫자만
    expect((await page.request.get("/api/cron/daily")).status()).toBe(401);
    const cron = await page.request.get("/api/cron/daily", { headers: { authorization: `Bearer ${process.env.E2E_CRON_SECRET}` } });
    expect(cron.status()).toBe(200);
    const body = await cron.json();
    expect(body).toMatchObject({ ok: true, companies: 1, warrantyNotices: 1, failed: 0 });
    expect(JSON.stringify(body)).not.toContain("물류센터");
    site = (await (await page.request.get("/api/state")).json()).db.sites.find((s: { id: string }) => s.id === siteId);
    expect(site.warranty.notices.map((n: { days: number }) => n.days)).toEqual([60, 30]);
    // 두 번째 점검은 아무것도 보내지 않는다
    expect(await (await page.request.get("/api/cron/daily", { headers: { authorization: `Bearer ${process.env.E2E_CRON_SECRET}` } })).json()).toMatchObject({ warrantyNotices: 0 });
    await page.goto(`/sites/${siteId}?tab=requests`);
    await expect(page.getByTestId("warranty-card")).toHaveAttribute("data-state", "soon");
    await expect(page.getByTestId("warranty-notices")).toContainText("보낸 알림: 30일 전");
    const partner = await login(browser, PARTNER.email, PARTNER.password);
    const pst = (await (await partner.request.get("/api/state")).json()).db;
    expect(JSON.stringify(pst.sites)).not.toContain("notices");
  });

  test("돈 기록 바로잡기(D-89): 기성 → 입금 + 지체상금 공제 → 미수·예상이익 줄어듦(서버 저장) → 잘못 넣은 입금 취소(이유) · 현장소장·발주처는 403·데이터 없음", async ({ browser }) => {
    const page = await login(browser, CEO.email, CEO.password);
    const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    const cmd = (name: string, args: unknown) => page.request.post("/api/commands", { data: { name, args } });
    const st = async () => (await (await page.request.get("/api/state")).json()).db;
    expect((await cmd("addBilling", { siteId, amount: 100_000_000, billedDate: today, idempotencyKey: "live-89-b" })).status()).toBe(200);
    const before = (await st()).payments.length;
    // 입금 9,700만 + 지체상금 300만 (한 번에)
    const r = await cmd("addPayment", { siteId, amount: 97_000_000, receivedDate: today, withheld: { kind: "deduction", deductionType: "delay_penalty", amount: 3_000_000, note: "공기 지연 6일" }, idempotencyKey: "live-89-p" });
    expect(r.status()).toBe(200);
    let db = await st();
    expect(db.payments.length).toBe(before + 1);
    expect(db.receivableAdjustments).toHaveLength(1);
    expect(db.profitAdjustments.some((a: { text: string; amount: number }) => a.text.startsWith("발주처 공제") && a.amount === -3_000_000)).toBe(true);
    await page.goto("/finance");
    await expect(page.getByTestId("fin-total-outstanding")).toContainText("발주처 공제");
    await expect(page.getByTestId("withheld-deductions")).toContainText("공기 지연 6일");
    // 잘못 넣은 입금 취소 (화면에서) — 함께 넣은 공제도 같이 취소(기본 체크) → 예상이익이 돌아오고 ‘공제 취소’가 서버에 남는다 (D-89 사용성 점검)
    const row = page.getByTestId("payment-row").filter({ hasText: "9,700만" }).first();
    await row.getByTestId("money-void").click();
    const vm = page.getByTestId("money-void-modal");
    await expect(vm.getByTestId("money-void-linked")).toContainText("공제 · 지체상금 300만");
    await expect(vm.getByTestId("money-void-linked-check")).toBeChecked();
    await vm.getByTestId("money-void-reason").fill("입금일 잘못 — 다시 넣음");
    await vm.getByTestId("money-void-confirm").click();
    await expect(vm).toHaveCount(0);
    await page.reload();
    db = await st();
    expect(db.payments.length).toBe(before);
    expect(db.voidedMoney.map((v: { reason: string }) => v.reason)).toContain("입금일 잘못 — 다시 넣음");
    expect(db.receivableAdjustments[0].voidReason).toBe("입금 취소와 함께 — 입금일 잘못 — 다시 넣음");
    expect(db.profitAdjustments.some((a: { text: string; amount: number }) => a.text.startsWith("공제 취소") && a.text.endsWith("(입금 취소와 함께)") && a.amount === 3_000_000)).toBe(true);
    await expect(page.getByTestId("withheld-deductions")).toHaveCount(0);
    // 현장소장·발주처: 명령 403 · 데이터에 없음 — 앞 시험(비활성화)에서 끈 현장소장을 다시 켠다
    const members = (await (await page.request.get("/api/admin/members")).json()).members as { id: string; email: string; active: boolean }[];
    const park = members.find((m) => m.email === FIELD.email)!;
    if (!park.active) expect((await page.request.patch(`/api/admin/members/${encodeURIComponent(park.id)}`, { data: { active: true } })).status()).toBe(200);
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    const partner = await login(browser, PARTNER.email, PARTNER.password, { width: 390, height: 844 });
    for (const who of [field, partner]) {
      expect((await who.request.post("/api/commands", { data: { name: "voidMoneyRecord", args: { kind: "billing", id: db.billings[0].id, reason: "x" } } })).status()).toBe(403);
      expect((await who.request.post("/api/commands", { data: { name: "addReceivableAdjustment", args: { siteId, kind: "deduction", deductionType: "other", amount: 1, date: today, note: "xx" } } })).status()).toBe(403);
      const v = (await (await who.request.get("/api/state")).json()).db;
      expect(v.receivableAdjustments ?? []).toEqual([]);
      expect(v.voidedMoney ?? []).toEqual([]);
    }
  });

  test("받을 돈(D-111 · D-112): 받기로 한 날·연락 기록이 서버에 저장 → 다시 열어도 그대로 · 거래처 내역서 남은 금액 = 미수금 · 현장소장·발주처는 403·데이터 없음 · 활동 이력에 연락 내용 없음", async ({ browser }) => {
    const page = await login(browser, CEO.email, CEO.password);
    const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    const cmd = (who: Page, name: string, args: unknown) => who.request.post("/api/commands", { data: { name, args } });
    const st = async (who: Page) => (await (await who.request.get("/api/state")).json()).db;
    expect((await cmd(page, "addBilling", { siteId, amount: 44_000_000, billedDate: today, dueDate: today, idempotencyKey: "live-111-b" })).status()).toBe(200);
    const bill = (await st(page)).billings.find((b: { amount: number }) => b.amount === 44_000_000);
    expect(bill.dueDate).toBe(today);
    // 화면에서 기록을 남기고 다시 연다
    await page.goto("/finance");
    const row = page.getByTestId("collect-row").filter({ hasText: "오늘 받기로 함" }).first();
    await row.getByTestId("collect-open").click();
    const modal = page.getByTestId("collect-modal");
    await modal.getByLabel("연락 내용").fill("통화함 — 비밀연락내용");
    await modal.getByTestId("collect-save").click();
    await expect(modal).toHaveCount(0);
    await page.reload();
    await expect(row.getByTestId("collect-last")).toContainText("비밀연락내용");
    const db = await st(page);
    expect(db.billings.find((b: { id: string }) => b.id === bill.id).collect).toHaveLength(1);
    // 잘못된 날짜는 서버가 막는다
    expect((await cmd(page, "noteCollection", { billingId: bill.id, dueDate: "2026-02-31" })).status()).toBe(400);
    // 내역서의 남은 금액 = 기성 − 입금 − 공제
    const live = (xs: { siteId: string; amount: number }[]) => xs.filter((x) => x.siteId === siteId).reduce((a, x) => a + x.amount, 0);
    const left = live(db.billings) - live(db.payments) - live((db.receivableAdjustments ?? []).filter((a: { voidedAt?: string; kind: string }) => !a.voidedAt && a.kind === "deduction"));
    await row.getByTestId("collect-open").click();
    await modal.getByTestId("collect-to-statement").click();
    await expect(page.getByTestId("statement-closing")).toContainText(left.toLocaleString("ko-KR"));
    await expect(page.getByTestId("statement-doc")).not.toContainText("비밀연락내용");
    await expect(page.getByTestId("statement-doc")).not.toContainText("DEMO");
    await expect(page.getByTestId("statement-to-name")).toHaveText("○○건설(주) 귀중");
    await expect(page).toHaveTitle(/^거래처내역서_○○건설\(주\)_/);
    // 이 기성의 청구서 (D-114) — 서버에 저장된 값 그대로
    await page.goto(`/finance/invoice?id=${bill.id}`);
    await expect(page.getByTestId("invoice-pay")).toContainText("일금 사천팔백사십만원정 (₩48,400,000)");
    await expect(page.getByTestId("invoice-doc")).toContainText("○○건설(주) 귀중");
    await expect(page.getByTestId("invoice-doc")).not.toContainText(/DEMO|비밀연락내용/);
    // 활동 이력에는 ‘기록했다’만
    expect(JSON.stringify(db.activityLogs)).not.toContain("비밀연락내용");
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    const partner = await login(browser, PARTNER.email, PARTNER.password, { width: 390, height: 844 });
    for (const who of [field, partner]) {
      expect((await cmd(who, "noteCollection", { billingId: bill.id, note: "x" })).status()).toBe(403);
      expect(JSON.stringify(await st(who))).not.toContain("비밀연락내용");
      await who.goto("/finance/statement");
      await expect(who.getByTestId("statement-doc")).toHaveCount(0);
      await who.goto(`/finance/invoice?id=${bill.id}`);
      await expect(who.locator("body")).not.toContainText("48,400,000");
      await expect(who.getByTestId("invoice-doc")).toHaveCount(0);
    }
    // 뒤 시험에 남지 않게 되돌린다
    expect((await cmd(page, "voidMoneyRecord", { kind: "billing", id: bill.id, reason: "시험 정리" })).status()).toBe(200);
  });

  test("회원가입 승인(D-90): 로그인 화면 → 가입 신청 → 로그인하면 ‘승인 대기’ → 대표 권한이 승인(역할·현장) → 로그인 · 다른 신청은 승인 안 함 → 로그인 막힘 · 일시 정지하면 바로 끊김 · 승인 담당이 아니면 403", async ({ browser }) => {
    // 1) 로그인 없는 휴대폰에서 신청
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await ctx.newPage();
    await phone.goto("/login");
    await phone.getByTestId("login-signup").click();
    await expect(phone).toHaveURL(/\/signup$/);
    const apply = async (name: string, email: string, kind: string) => {
      await phone.locator("#su-name").fill(name);
      await phone.locator("#su-phone").fill("010-2222-3333");
      await phone.locator("#su-email").fill(email);
      await phone.locator("#su-pw").fill("Signup2026a");
      await phone.locator("#su-pw2").fill("Signup2026a");
      await pick(phone, `su-kind-${kind}`);
      await phone.getByTestId("signup-submit").click();
      // 동의 안 하면 막힘
      await expect(phone.getByTestId("signup-error")).toContainText("동의");
      await phone.getByTestId("su-agree").click();
      await phone.getByTestId("signup-submit").click();
      await expect(phone.getByTestId("signup-done")).toBeVisible();
    };
    await apply("최신입", "newbie@taekang.test", "field");
    expect(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    // 2) 승인 전 로그인 → ‘승인 대기’ 안내 (비밀번호가 맞을 때만)
    await phone.getByTestId("signup-to-login").click();
    await phone.locator("#l-email").fill("newbie@taekang.test");
    await phone.locator("#l-pw").fill("Signup2026a");
    await phone.getByTestId("login-submit").click();
    await expect(phone.getByTestId("login-error")).toContainText("승인하면 로그인");
    await expect(phone.getByTestId("login-error")).toHaveAttribute("data-blocked", "true");
    // 3) 대표 권한: 메뉴·탭에 가입 신청 수 → 승인(현장소장 · 물류센터)
    const ceo = await login(browser, CEO.email, CEO.password);
    await ceo.goto("/admin?tab=members");
    await expect(ceo.getByTestId("admin-tab-members")).toContainText("가입 신청 1");
    // 다른 것을 저장해도 신청 수가 사라지지 않는다 (D-120) — 저장 답에 서버 알림이 빠져 있던 문제
    await ceo.getByTestId("admin-tab-settings").click();
    const saved = ceo.waitForResponse((r) => r.url().includes("/api/commands"));
    await ceo.getByTestId("settings-save").click();
    // 바뀐 것만 받는다: 가진 묶음 표시를 보냈고
    const res = await saved;
    expect(res.request().headers()["x-tk-have"]).toBeTruthy();
    const body = await res.json();
    expect(body.sync).toBe(1);
    // 그대로인 현장 목록은 표시만, 한 줄 늘어난 활동 이력은 내용까지
    expect(body.db.sites.l.map((p: unknown[]) => p.length)).toEqual([1]);
    expect(body.db.activityLogs.l.some((p: unknown[]) => p.length === 2)).toBe(true);
    await expect(ceo.getByText("운영 설정을 저장했습니다")).toBeVisible();
    await expect(ceo.getByTestId("admin-tab-members")).toContainText("가입 신청 1");
    await ceo.getByTestId("admin-tab-members").click();
    const row = ceo.getByTestId("signup-row").filter({ hasText: "최신입" });
    await expect(row).toContainText("010-2222-3333");
    await row.getByTestId("signup-approve").click();
    const form = ceo.getByTestId("approve-form");
    await pick(ceo, "ap-role-field");
    await form.getByText("물류센터").click();
    await form.getByTestId("approve-save").click();
    await expect(form).toHaveCount(0);
    await expect(ceo.getByTestId("member-row").filter({ hasText: "최신입" })).toContainText("현장직원");
    await expect(ceo.getByTestId("member-row").filter({ hasText: "최신입" })).toContainText("물류센터");
    // 4) 승인되면 본인 비밀번호로 바로 로그인 (임시 비밀번호 없음)
    const newbie = await login(browser, "newbie@taekang.test", "Signup2026a", { width: 390, height: 844 });
    expect(new URL(newbie.url()).pathname).not.toBe("/account");
    expect((await newbie.request.get("/api/state")).status()).toBe(200);
    // 5) 다른 신청은 승인 안 함(이유) → 로그인 막힘
    await phone.goto("/signup");
    await apply("모르는사람", "stranger@taekang.test", "other");
    await ceo.reload();
    const r2 = ceo.getByTestId("signup-row").filter({ hasText: "모르는사람" });
    await r2.getByTestId("signup-reject").click();
    await r2.getByTestId("signup-reject-reason").fill("회사 직원 아님");
    await r2.getByTestId("signup-reject-yes").click();
    await expect(ceo.getByTestId("signup-row").filter({ hasText: "모르는사람" })).toHaveCount(0);
    const deny = await ceo.request.post("/api/auth/login", { data: { email: "stranger@taekang.test", password: "Signup2026a" } });
    expect(deny.status()).toBe(403);
    expect((await deny.json()).error).toContain("승인되지 않았습니다");
    // 6) 일시 정지 → 그 사람의 로그인이 바로 끊기고, 다시 로그인하면 ‘일시 정지’ 안내
    await ceo.getByTestId("member-row").filter({ hasText: "최신입" }).getByTestId("member-suspend").click();
    // 버튼 글자에도 ‘일시 정지’가 있어 처리 전에 통과하지 않게 — 버튼이 ‘다시 사용’으로 바뀐 것(처리 완료)을 기다린다
    await expect(ceo.getByTestId("member-row").filter({ hasText: "최신입" }).getByRole("button", { name: "다시 사용", exact: true })).toBeVisible();
    expect((await newbie.request.get("/api/state")).status()).toBe(401);
    const again = await ceo.request.post("/api/auth/login", { data: { email: "newbie@taekang.test", password: "Signup2026a" } });
    expect((await again.json()).error).toContain("일시 정지");
    // 7) 승인 담당이 아닌 사람(현장소장)은 가입 처리 API가 막힘
    const members = (await (await ceo.request.get("/api/admin/members")).json()).members as { id: string; email: string; active: boolean }[];
    const park = members.find((m) => m.email === FIELD.email)!;
    if (!park.active) await ceo.request.patch(`/api/admin/members/${encodeURIComponent(park.id)}`, { data: { active: true } });
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    const stranger = members.find((m) => m.email === "stranger@taekang.test")!;
    expect((await field.request.post(`/api/admin/members/${encodeURIComponent(stranger.id)}/signup`, { data: { action: "approve", role: "field" } })).status()).toBe(403);
    await ctx.close();
  });

  test("시범 운영 시작(D-91): 회사 휴대폰 알림 상태(환경변수 키) · 대표만 켜기 API · 직원 가입 안내(누구용 주소·보낼 글·QR·A4 안내문) → 신청 화면에 미리 골라짐 · 준비 점검에 알림 항목", async ({ browser }) => {
    const ceo = await login(browser, CEO.email, CEO.password);
    await ceo.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    // 1) 회사 휴대폰 알림 — 이 시험 서버는 환경변수 키로 돈다: 켜짐 + 환경변수 표시, 대표 화면에서 내 기기 알림 카드까지
    await ceo.goto("/admin?tab=settings");
    const card = ceo.getByTestId("company-push");
    await expect(card).toHaveAttribute("data-state", "on");
    await expect(card.getByTestId("company-push-source")).toContainText("서버 설정으로 켜져 있습니다");
    await expect(card.getByTestId("push-card")).toBeVisible();
    // 설정 화면 (D-105): 본사는 묶음 — 계정·알림은 펼쳐져 있고, 접어 두었어도 #push 주소로 오면 펼쳐진다. 시연용 묶음은 없다
    await ceo.goto("/settings");
    await expect(ceo.getByTestId("fold-account").getByTestId("push-card")).toBeVisible();
    for (const id of ["role", "demo", "brief", "privacy"]) await expect(ceo.getByTestId(`fold-${id}`)).toHaveCount(0);
    await ceo.getByTestId("fold-account-toggle").click();
    await expect(ceo.getByTestId("push-card")).toBeHidden();
    await ceo.evaluate(() => (window.location.hash = "push"));
    await expect(ceo.getByTestId("push-card")).toBeVisible();
    const st = await (await ceo.request.get("/api/push")).json();
    expect(st).toMatchObject({ enabled: true, source: "env", canEnable: true });
    expect(JSON.stringify(st)).not.toMatch(/privateKey/i);
    const en = await ceo.request.post("/api/push/enable");
    expect(en.status()).toBe(200);
    expect(await en.json()).toMatchObject({ source: "env", created: false });
    // 현장소장은 회사 알림을 켤 수 없다 (403) · 다른 사이트에서 보낸 요청도 차단
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    expect((await field.request.post("/api/push/enable")).status()).toBe(403);
    expect((await (await field.request.get("/api/push")).json()).canEnable).toBe(false);
    // 현장 직원 설정: 접는 묶음 없이 짧은 카드 그대로
    await field.goto("/settings");
    await expect(field.getByRole("button", { name: "내 계정 · 비밀번호 변경" })).toBeVisible();
    await expect(field.locator('[data-testid^="fold-"]')).toHaveCount(0);
    expect((await ceo.request.post("/api/push/enable", { headers: { Origin: "https://evil.example" } })).status()).toBe(403);
    // 2) 직원 가입 안내 — 누구용을 바꾸면 주소·보낼 글이 바뀐다
    await ceo.goto("/admin?tab=members");
    const inv = ceo.getByTestId("invite-card");
    await expect(inv.getByTestId("invite-url")).toHaveValue(/\/signup\?k=field$/);
    await inv.getByTestId("invite-kind-manager").click();
    await expect(inv.getByTestId("invite-url")).toHaveValue(/\/signup\?k=manager$/);
    const url = await inv.getByTestId("invite-url").inputValue();
    await inv.getByTestId("invite-copy-message").click();
    await expect(inv.getByTestId("invite-status")).toContainText("복사했습니다");
    const copied = await ceo.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(url);
    expect(copied).toContain("‘본사 직원’을 확인하고");
    expect(copied).toContain("승인 대기");
    await inv.getByTestId("invite-qr").click();
    await expect(ceo.getByTestId("invite-qr-dialog").locator("svg[role=img]")).toBeVisible();
    await ceo.keyboard.press("Escape");
    // 3) A4 안내문 (발주처용) — QR·주소·전화
    await ceo.goto("/admin/invite?k=partner");
    await expect(ceo.getByTestId("invite-notice-who")).toHaveText("발주처·협력사용");
    await expect(ceo.getByTestId("invite-notice-url")).toHaveText(/\/signup\?k=partner$/);
    await expect(ceo.getByTestId("invite-notice-body").locator("svg[role=img]")).toBeVisible();
    // 현장 직원은 안내문을 볼 수 없다
    await field.goto("/admin/invite?k=field");
    await expect(field.getByTestId("invite-notice")).toHaveCount(0);
    // 4) 로그인 없는 휴대폰에서 받은 주소 → ‘어떤 일로’가 미리 골라져 있다(바꿀 수 있음)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await ctx.newPage();
    await phone.goto("/signup?k=partner");
    await expect(phone.getByTestId("su-kind-partner")).toBeChecked();
    await pick(phone, "su-kind-field");
    await expect(phone.getByTestId("su-kind-partner")).not.toBeChecked();
    await phone.goto("/signup?k=ceo");
    await expect(phone.getByTestId("su-kind-field")).not.toBeChecked();
    await expect(phone.locator("input[name=su-kind]:checked")).toHaveCount(0);
    await ctx.close();
    // 5) 시범 운영 준비 — 회사 휴대폰 알림이 켜짐으로
    await ceo.goto("/launch");
    await expect(ceo.getByTestId("launch-company")).toContainText("회사 휴대폰 알림");
    await expect(ceo.getByTestId("launch-company")).toContainText("켜짐");
  });

  test("D-97 점검: 같은 이메일 가입 신청은 새 신청과 같은 답 · 일반 본사관리자는 쓰던 계정 비밀번호 초기화·이메일·역할 변경 403 · 다른 사이트에서 연 백업 403 · 로그인 기록 · 로그인 전 화면 ‘본사에 전화’", async ({ browser }) => {
    const ceo = await login(browser, CEO.email, CEO.password);
    // 1) 로그인 전 화면: 회사 대표 번호(운영 설정의 공개 번호)로 ‘본사에 전화’
    const setup = await (await ceo.request.get("/api/setup")).json();
    expect(setup.needsSetup).toBe(false);
    expect(setup.phone).toMatch(/^0\d/);
    const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await anon.newPage();
    await phone.goto("/signup");
    await expect(phone.getByTestId("signup-call")).toHaveAttribute("href", /^tel:0\d+$/);
    // 보내기 전에 휴대폰·비밀번호 규칙을 알려 준다
    await phone.locator("#su-name").fill("시험");
    await phone.locator("#su-phone").fill("12");
    await phone.locator("#su-email").fill("x97@taekang.test");
    await phone.locator("#su-pw").fill("abcdefgh");
    await phone.locator("#su-pw2").fill("abcdefgh");
    await phone.getByTestId("signup-submit").click();
    // 칸마다 빨간 글씨 + 맨 아래 안내는 화면 맨 위 칸(휴대폰)부터 · 나머지 몇 곳인지 (비밀번호·하는 일·동의)
    await expect(phone.getByText("휴대폰 번호를 확인해 주세요. (예: 010-1234-5678)", { exact: true })).toBeVisible();
    await expect(phone.getByText("비밀번호에 영문과 숫자를 함께 넣어 주세요.", { exact: true })).toBeVisible();
    await expect(phone.getByTestId("signup-error")).toHaveText("휴대폰 번호를 확인해 주세요. (예: 010-1234-5678) 그 밖에 3곳도 빨간 글씨를 확인해 주세요.");
    // 2) 이미 있는 계정의 이메일로 신청 — 새 신청과 같은 답(가입 여부를 알 수 없음) · 아무것도 바뀌지 않음
    const form = (email: string) => ({ name: "누군가", email, password: "Probe2026a", phone: "010-4444-5555", title: "", kind: "field", note: "", agree: true });
    const a = await anon.request.post("/api/auth/signup", { data: form(FIELD.email) });
    const b = await anon.request.post("/api/auth/signup", { data: form("brand-new-97@taekang.test") });
    expect(a.status()).toBe(b.status());
    expect(await a.json()).toEqual(await b.json());
    expect((await anon.request.post("/api/auth/login", { data: { email: FIELD.email, password: "Probe2026a" } })).status()).toBe(401);
    // 3) 일반 본사관리자(가입 승인 담당 아님)는 쓰던 계정의 비밀번호·이메일·역할을 못 바꾼다
    const mk = await ceo.request.post("/api/admin/members", { data: { name: "공무97", email: "mgr97@taekang.test", role: "manager", password: "Mgr97temp1", siteIds: [] } });
    expect(mk.status()).toBe(200);
    const mgrPage = await login(browser, "mgr97@taekang.test", "Mgr97temp1");
    if (new URL(mgrPage.url()).pathname === "/account") {
      expect((await mgrPage.request.post("/api/auth/password", { data: { current: "Mgr97temp1", next: "Mgr97mine2" } })).status()).toBeLessThan(300);
    }
    const members = (await (await ceo.request.get("/api/admin/members")).json()).members as { id: string; email: string; active: boolean }[];
    const park = members.find((m) => m.email === FIELD.email)!;
    if (!park.active) await ceo.request.patch(`/api/admin/members/${encodeURIComponent(park.id)}`, { data: { active: true } });
    for (const body of [{ password: "Take2026over" }, { email: "other97@taekang.test" }, { role: "manager" }])
      expect((await mgrPage.request.patch(`/api/admin/members/${encodeURIComponent(park.id)}`, { data: body })).status(), JSON.stringify(body)).toBe(403);
    // 같은 값(직함)만 고치는 것은 된다 — 위 403이 ‘비밀번호를 먼저 바꿔 주세요’ 때문이 아님을 함께 확인
    const parkTitle = ((await (await ceo.request.get("/api/admin/members")).json()).members as { id: string; title: string }[]).find((m) => m.id === park.id)!.title;
    expect((await mgrPage.request.patch(`/api/admin/members/${encodeURIComponent(park.id)}`, { data: { title: parkTitle, role: "field", email: FIELD.email } })).status()).toBe(200);
    // 가입 신청은 일반 본사관리자 목록에 나오지 않는다
    const seen = (await (await mgrPage.request.get("/api/admin/members")).json()).members as { email: string }[];
    expect(seen.some((m) => m.email === "brand-new-97@taekang.test")).toBe(false);
    expect(((await (await ceo.request.get("/api/admin/members")).json()).members as { email: string }[]).some((m) => m.email === "brand-new-97@taekang.test")).toBe(true);
    // 4) 다른 사이트에서 연 백업 내려받기는 거절 (백업 알림이 몰래 꺼지지 않게)
    expect((await ceo.request.get("/api/export", { headers: { "sec-fetch-site": "cross-site" } })).status()).toBe(403);
    // 5) 로그인 기록 — 활동 이력 ‘로그인 — 기기’ (기기 종류·브라우저 이름만)
    await expect
      .poll(async () => ((await (await ceo.request.get("/api/state")).json()).db.activityLogs as { type: string; summary: string }[]).filter((l) => l.type === "login").map((l) => l.summary).join("|"), { timeout: 15_000 })
      .toMatch(/로그인 — (PC|아이폰|안드로이드)/);
    await anon.close();
  });

  test("노무비 명세서(D-98): 본사가 세무사 명세서를 올림 → 서버로 가는 요청에 이름·주민번호·계좌·전화·주소 없음 → 현장 원가에 실제 노무비 → 보고서·월 마감 → 취소 · 시연용 가상 명세서 없음 · 현장소장·발주처는 403·데이터 없음", async ({ browser }) => {
    const page = await login(browser, CEO.email, CEO.password);
    // 지난 달 (한국 시각) — 끝난 달만 올릴 수 있다
    const [y, m] = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 7).split("-").map(Number);
    const month = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
    const NAMES = ["홍길동", "김철수", "이영희"];
    const xml = buildSamplePayrollXml({
      month,
      company: "(주)태강지엘텍",
      withTotal: true,
      brokenComment: true,
      sheets: [
        {
          code: "00087",
          client: "○○건설",
          name: "물류센터 커튼월 창호 공사",
          workers: [
            { name: NAMES[0], job: "용접공", birth: "800101-1", rate: 250_000, days: { 3: 1, 4: 1, 5: 1, 6: 1 } },
            { name: NAMES[1], job: "", birth: "750505-1", rate: 200_000, days: { 3: 1, 10: 0.5 } },
          ],
        },
        { code: "00001", client: "", name: "본사", workers: [{ name: NAMES[2], job: "", birth: "650303-2", rate: 180_000, days: { 7: 1 } }] },
      ],
    });
    await page.goto("/payroll");
    await expect(page.getByTestId("payroll-intro")).toBeVisible();
    // 운영판에는 시연용 가상 명세서가 없다
    await expect(page.getByTestId("payroll-try-sample")).toHaveCount(0);
    await expect(page.getByTestId("payroll-demo")).toHaveCount(0);
    await page.getByTestId("payroll-file").setInputFiles({ name: `${month.replace("-", "")}_노무비_지급명세서.xls`, mimeType: "application/vnd.ms-excel", buffer: Buffer.from(xml) });
    const pv = page.getByTestId("payroll-preview");
    await expect(pv.getByTestId("payroll-check")).toHaveCount(10);
    await expect(pv.locator('[data-testid="payroll-check"][data-level="warn"]')).toHaveCount(0);
    // 현장 이름이 비슷해 우리 현장으로 골라진다 · 본사는 넣지 않음
    await expect(pv.getByTestId("payroll-site-select").nth(0)).toHaveValue(siteId);
    await expect(pv.getByTestId("payroll-site-select").nth(1)).toHaveValue("");
    const gross = 250_000 * 4 + 200_000 * 1.5;
    // 서버로 가는 요청 본문을 그대로 확인
    const req = page.waitForRequest((r) => r.url().endsWith("/api/commands") && (r.postData() ?? "").includes("importLaborStatement"));
    await pv.getByTestId("payroll-submit").click();
    const body = (await req).postData() ?? "";
    for (const pii of [...NAMES, "800101", "750505", "650303", "000-0000-0000", "010-0000-0000", "가상시 가상구", "가상은행"]) expect(body, `보내면 안 되는 값: ${pii}`).not.toContain(pii);
    await expect(page.getByTestId("payroll-report")).toHaveAttribute("data-month", month);
    // 서버 저장: 집계만 · 현장 원가에 실제 노무비 (공제 전 지급액)
    let db = (await (await page.request.get("/api/state")).json()).db;
    expect(db.laborStatements).toHaveLength(1);
    const st = db.laborStatements[0];
    expect(st).toMatchObject({ month, people: 3, manDays: 6.5, gross: gross + 180_000 });
    expect(JSON.stringify(st)).not.toMatch(/홍길동|김철수|이영희|\d{6}-[1-4]/);
    const entry = db.costEntries.find((e: { id: string }) => e.id === st.entryIds[0]);
    expect(entry).toMatchObject({ siteId, category: "labor", status: "active", settle: { month, basis: "statement" } });
    expect(entry.amount).toBe(gross - st.sites[0].applied.before);
    // 월 마감 화면 — 그 달 노무는 ‘명세서 기준’
    await page.goto(`/close?month=${month}`);
    await expect(page.locator(`[data-testid="close-labor-row"][data-site="${siteId}"]`).getByTestId("close-statement")).toContainText("명세서 기준");
    // 대시보드 ‘실제 노무비’ 카드 · 현장 상세 ‘원가’ 달별 실제 지급 (D-99) — 본사 시트는 현장에 넣지 않음
    await page.goto("/dashboard");
    const dash = page.getByTestId("dash-payroll");
    await expect(dash).toHaveAttribute("data-month", month);
    await expect(dash.getByTestId("dash-payroll-site")).toHaveCount(1);
    await expect(dash).toContainText("현장 밖(본사 등) 18만 원");
    await expect(dash.getByTestId("dash-payroll-due")).toHaveCount(0);
    await page.goto(`/sites/${siteId}?tab=cost`);
    await expect(page.locator(`[data-testid="site-payroll-row"][data-month="${month}"]`)).toContainText("130만 원");
    // 노무비 속도 (D-100) — 실제 서버 데이터로도 카드가 뜬다 (단계는 이 현장 공정률에 따라 다름)
    await expect(page.getByTestId("site-pace")).toHaveAttribute("data-level", /^(over|under|ok|stale|na)$/);
    // D-101 그대로 두기 명령이 서버에 있음 — 멈춘 적 없는 현장 ‘다시 알리기’는 상태 오류(409), 이유 없이 멈추기는 400
    expect((await page.request.post("/api/commands", { data: { name: "setLaborPaceAck", args: { siteId, clear: true } } })).status()).toBe(409);
    expect((await page.request.post("/api/commands", { data: { name: "setLaborPaceAck", args: { siteId, note: "" } } })).status()).toBe(400);
    // 현장소장·발주처: 명령 403 · 데이터에 없음 · 화면 없음
    const members = (await (await page.request.get("/api/admin/members")).json()).members as { id: string; email: string; active: boolean }[];
    const park = members.find((x) => x.email === FIELD.email)!;
    if (!park.active) expect((await page.request.patch(`/api/admin/members/${encodeURIComponent(park.id)}`, { data: { active: true } })).status()).toBe(200);
    const field = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    const partner = await login(browser, PARTNER.email, PARTNER.password, { width: 390, height: 844 });
    for (const who of [field, partner]) {
      expect((await who.request.post("/api/commands", { data: { name: "removeLaborStatement", args: { statementId: st.id } } })).status()).toBe(403);
      expect((await who.request.post("/api/commands", { data: { name: "importLaborStatement", args: { statement: st } } })).status()).toBe(403);
      expect((await who.request.post("/api/commands", { data: { name: "setLaborPaceAck", args: { siteId, note: "현장에서 멈추기 시도" } } })).status()).toBe(403);
      const v = (await (await who.request.get("/api/state")).json()).db;
      expect(v.laborStatements ?? []).toEqual([]);
      await who.goto("/payroll");
      await expect(who.getByTestId("payroll-intro")).toHaveCount(0);
      await expect(who.getByTestId("payroll-report")).toHaveCount(0);
    }
    // 취소 → 넣은 노무비 무효 · 기록은 ‘취소함’
    await page.goto("/payroll");
    await page.getByTestId("payroll-undo").click();
    await page.getByTestId("payroll-undo-confirm").click();
    await expect(page.getByTestId("payroll-intro")).toBeVisible();
    await modalSettled(page);
    db = (await (await page.request.get("/api/state")).json()).db;
    expect(db.laborStatements[0].undoneAt).toBeTruthy();
    expect(db.costEntries.find((e: { id: string }) => e.id === st.entryIds[0]).status).toBe("voided");
    // 취소하면 대시보드 카드도 사라진다
    await page.goto("/dashboard");
    await expect(page.locator("main h1").first()).toBeVisible();
    await expect(page.getByTestId("dash-payroll")).toHaveCount(0);
  });

  test("PC 화면 상단 띠가 본문을 덮지 않음 (D-92 긴급): 운영판에는 시연 조작 바가 없으므로 띠·메뉴가 맨 위에 붙고, 본문은 띠 아래에서 시작 · 첫 버튼을 누를 수 있음", async ({ browser }) => {
    for (const vp of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
      const ceo = await login(browser, CEO.email, CEO.password, vp);
      for (const path of ["/dashboard", "/field", "/daily", "/photos", "/labor", "/finance", "/admin"]) {
        await ceo.goto(path);
        await expect(ceo.locator("main h1").first()).toBeVisible();
        const m = await ceo.evaluate(() => {
          const hdr = [...document.querySelectorAll("header")].find((h) => getComputedStyle(h).position === "sticky" && h.getBoundingClientRect().height > 0)!;
          const main = document.querySelector("main")!;
          const aside = document.querySelector("aside");
          return {
            bar: getComputedStyle(document.documentElement).getPropertyValue("--demo-bar-h").trim(),
            hdrTop: hdr.getBoundingClientRect().top,
            hdrBottom: hdr.getBoundingClientRect().bottom,
            mainTop: main.getBoundingClientRect().top,
            asideTop: aside ? aside.getBoundingClientRect().top : 0,
          };
        });
        expect(m.bar, path).toBe("0px");
        expect(m.hdrTop, path).toBe(0);
        expect(m.asideTop, path).toBe(0);
        expect(m.mainTop, path).toBeGreaterThanOrEqual(m.hdrBottom - 1);
        // 본문 맨 위 줄(제목)이 띠에 가려지지 않아 바로 눌리고 읽힌다
        const covered = await ceo.evaluate(() => {
          const h1 = document.querySelector("main h1")!;
          const r = h1.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + 4, r.top + 2);
          return !hit || !h1.contains(hit);
        });
        expect(covered, path).toBe(false);
      }
      await ceo.context().close();
    }
  });

  test("안내 영상(D-102): 로그인 전 401 · 현장소장·발주처 403(주소 없음) · 대표: 저장소에 영상 없음 → 연결 안내 → 영상 올림 → ‘다시 확인’ → 원본 재생·목차로 건너뛰기·휴대폰용·내려받기 (서버가 Vercel 공식 라이브러리로 저장소 목록을 읽음 · 가짜 저장소)", async ({ browser, request }) => {
    const MOCK = `http://127.0.0.1:${process.env.MOCK_BLOB_PORT ?? 3399}`;
    const BLOB = "https://e2etest123.public.blob.vercel-storage.com";
    const CLIP = readFileSync("tests/e2e/fixtures/guide-video-test.webm");
    expect((await request.get("/api/guide-video")).status()).toBe(401);
    for (const who of [FIELD, PARTNER]) {
      const p = await login(browser, who.email, who.password);
      const r = await p.request.get("/api/guide-video");
      expect(r.status(), who.email).toBe(403);
      expect(await r.text()).not.toContain("blob.vercel-storage");
      await p.context().close();
    }
    await request.post(`${MOCK}/__state?files=0`);
    const ceo = await login(browser, CEO.email, CEO.password);
    // 브라우저가 받는 영상 파일은 합성 webm — 실제 Vercel Blob처럼 구간 요청(Range)에 206
    await ceo.route(`${BLOB}/**`, (r) => {
      const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers()["range"] ?? "");
      if (!m) return r.fulfill({ status: 200, headers: { "Content-Type": "video/webm", "Accept-Ranges": "bytes" }, body: CLIP });
      const from = Number(m[1]);
      const to = Math.min(m[2] ? Number(m[2]) : CLIP.length - 1, CLIP.length - 1);
      return r.fulfill({ status: 206, headers: { "Content-Type": "video/webm", "Accept-Ranges": "bytes", "Content-Range": `bytes ${from}-${to}/${CLIP.length}` }, body: CLIP.subarray(from, to + 1) });
    });
    await ceo.goto("/payroll");
    await ceo.getByTestId("payroll-video-link").click();
    await expect(ceo).toHaveURL(/\/payroll\/video$/);
    // 저장소는 연결(키 있음)됐지만 영상 없음 → 대표에게 연결 안내
    await expect(ceo.getByTestId("guide-video-status")).toHaveAttribute("data-status", "no_files");
    await expect(ceo.getByTestId("guide-video-setup")).toContainText("저장소는 연결되었습니다");
    await expect(ceo.getByTestId("guide-video-chapter").first()).toBeDisabled();
    // 영상을 올린 뒤 ‘다시 확인’(15초에 한 번까지 새로 읽음)
    await request.post(`${MOCK}/__state?files=1`);
    await ceo.waitForTimeout(15_500);
    await ceo.getByTestId("guide-video-recheck").click();
    const video = ceo.getByTestId("guide-video");
    await expect(video).toBeVisible();
    await expect(video).toHaveAttribute("src", `${BLOB}/taekang_payroll_v3_1080p60.mp4`);
    await expect(ceo.getByTestId("guide-video-setup")).toHaveCount(0);
    await ceo.getByTestId("guide-video-chapter").nth(9).click();
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThanOrEqual(216.4);
    await expect(ceo.getByTestId("guide-video-now")).toContainText("지금 10. 지키는 원칙");
    await ceo.getByTestId("guide-video-q-phone").click();
    await expect(video).toHaveAttribute("src", `${BLOB}/taekang_payroll_v3_phone720p.mp4`);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThanOrEqual(216.4);
    await expect(ceo.getByTestId("guide-video-download-original")).toHaveAttribute("href", `${BLOB}/taekang_payroll_v3_1080p60.mp4?download=1`);
    await expect(ceo.getByTestId("guide-video-download-phone")).toHaveAttribute("href", `${BLOB}/taekang_payroll_v3_phone720p.mp4?download=1`);
    // 서버가 키를 붙여 저장소를 읽었다 (키가 틀린 요청 없음) · 응답에 키가 없다
    const st = (await (await request.get(`${MOCK}/__state`)).json()) as { calls: number; badAuth: number };
    expect(st.calls).toBeGreaterThanOrEqual(2);
    expect(st.badAuth).toBe(0);
    const api = await ceo.request.get("/api/guide-video");
    expect(api.status()).toBe(200);
    expect(await api.text()).not.toContain("vercel_blob_rw_");
    await ceo.context().close();
  });

  test("한 브라우저에서 사람이 바뀜 (D-124): 대표가 열어 둔 탭에 현장소장이 로그인 → 그 탭의 금액이 사라지고 현장 첫 화면으로 · 적던 저장은 남의 이름으로 안 됨 · 로그아웃 뒤 ‘뒤로’에도 안 보임", async ({ browser }) => {
    const a = await login(browser, CEO.email, CEO.password);
    const errors: string[] = [];
    a.on("pageerror", (e) => errors.push(e.message));
    await a.goto("/finance");
    // 대표·본사만 보는 숫자 (현장소장은 자기가 보낸 보고의 금액만 본다)
    const money = /\d+(\.\d+)?억|이익률|미수/;
    await expect(a.locator("main")).toContainText(money);
    const before = ((await (await a.request.get("/api/state")).json()) as { db: { me: string } }).db.me;
    // 같은 브라우저의 다른 탭에서 현장소장이 로그인
    const b = await a.context().newPage();
    await b.goto("/login");
    await b.locator("#l-email").fill(FIELD.email);
    await b.locator("#l-pw").fill(FIELD.password);
    await b.getByTestId("login-submit").click();
    await b.waitForURL((u) => !u.pathname.startsWith("/login"));
    // 회사 자료는 그대로인데도(번호가 같음) 앞사람 탭이 바뀐다
    await expect(a).toHaveURL(/\/m(\/|$|\?)|\/easy|\/field/, { timeout: 15_000 });
    await expect(a.locator("main")).toBeVisible();
    // 화면에 보이는 글만 (body에는 안 보이는 코드 글자도 들어 있다)
    await expect.poll(() => a.locator("body").innerText()).not.toMatch(money);
    const st = (await (await a.request.get("/api/state")).json()) as { db: { me: string; billings: unknown[] } };
    expect(st.db.billings).toEqual([]);
    // 앞사람 화면이 보낸 저장은 받지 않는다
    const r = await a.request.post("/api/commands", { headers: { "x-tk-me": before }, data: { name: "setCompanySettings", args: {} } });
    expect(r.status()).toBe(409);
    expect(((await r.json()) as { code: string }).code).toBe("SWITCHED");
    await a.context().close();
    // 로그아웃 → ‘뒤로’
    const c = await login(browser, CEO.email, CEO.password);
    c.on("pageerror", (e) => errors.push(e.message));
    await c.goto("/finance");
    await expect(c.locator("main")).toContainText(money);
    await c.getByTestId("user-menu").click();
    await c.getByTestId("logout").click();
    await expect(c).toHaveURL(/\/login/);
    await c.goBack().catch(() => {});
    await expect.poll(() => c.locator("body").innerText()).not.toMatch(money);
    await expect(c).toHaveURL(/\/login/, { timeout: 15_000 });
    expect(errors).toEqual([]);
    await c.context().close();
  });

  test("서버까지 닿지 않을 때 (D-125): 처음 여는 휴대폰은 회색 상자 대신 안내 · 다시 닿으면 저절로 열림 · 보던 중이면 언제 자료인지", async ({ browser }) => {
    const page = await login(browser, FIELD.email, FIELD.password, { width: 390, height: 844 });
    await expect(page.getByTestId("easy-home")).toBeVisible();
    await page.route("**/api/state*", (r) => r.abort());
    // 보던 중: 화면은 그대로 두고 언제 자료인지
    await expect(page.getByTestId("stale-banner")).toContainText(/\d\d:\d\d/, { timeout: 25_000 });
    await expect(page.getByTestId("easy-home")).toBeVisible();
    // 새로 열면: 안내와 다시 받기
    await page.reload();
    await expect(page.getByTestId("load-trouble")).toContainText("아직 자료를 받지 못했어요");
    await page.getByTestId("load-retry").click();
    await expect(page.getByTestId("load-retry")).toContainText("지금 다시 받기");
    await expect(page.getByTestId("load-trouble")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.unroute("**/api/state*");
    await expect(page.getByTestId("easy-home")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("stale-banner")).toHaveCount(0);
    await page.context().close();
  });
});
