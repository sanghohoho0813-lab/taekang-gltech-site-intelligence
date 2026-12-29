/** D-105: 본사 안쪽 화면 간소화 — 처리 대기 맨 위 · 그래프 접기 · 긴 이력 5건 · 카드 설명 한 줄 · 휴대폰 표 · 설정 묶음 */
import { test, expect, type Page } from "./demoTest";

const PREFS = "tk-site-intel:prefs:v1";
const DB = "tk-site-intel:db:v1";
const PHONE = { width: 390, height: 844 };
const PC = { width: 1440, height: 900 };

async function freshStart(page: Page, prefs: Record<string, unknown> = {}) {
  await page.goto("/dashboard");
  await page.evaluate(
    ([pk, dk, p]) => {
      for (const k of Object.keys(localStorage)) if (k.startsWith("tk-site-intel:fold:")) localStorage.removeItem(k);
      localStorage.removeItem(dk as string);
      sessionStorage.clear();
      localStorage.setItem(pk as string, JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: "manager", deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2, ...(p as object) }));
    },
    [PREFS, DB, prefs] as const,
  );
}
/** 시연 데이터를 만든 뒤 고친다 (화면 이동 전에) */
const patchDb = async (page: Page, fn: string) => {
  // 앱이 시연 데이터를 저장한 뒤에 — 화면이 뜨자마자 고치면 아직 비어 있을 때가 있다 (D-112)
  await page.waitForFunction((dk) => !!localStorage.getItem(dk), DB);
  await page.evaluate(
    ([dk, body]) => {
      const db = JSON.parse(localStorage.getItem(dk)!);
      new Function("db", body)(db);
      localStorage.setItem(dk, JSON.stringify(db));
    },
    [DB, fn] as const,
  );
};
const top = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!.y;

test("대시보드: 처리 대기가 손익 숫자보다 위 · 그래프는 접혀 있다가 펼치면 기억 · 휴대폰은 앞 4가지만", async ({ page }) => {
  await page.setViewportSize(PC);
  await freshStart(page);
  await page.goto("/dashboard");
  await expect(page.getByTestId("pending-board")).toBeVisible();
  expect(await top(page, "pending-board")).toBeLessThan((await page.getByText("예상이익 합계 · 평균 이익률").boundingBox())!.y);
  const charts = page.getByTestId("fold-charts");
  await expect(charts).toHaveAttribute("data-open", "0");
  await expect(charts.locator("svg.recharts-surface, [data-testid$='-bars'], figure")).toHaveCount(0);
  await page.getByTestId("fold-charts-toggle").click();
  await expect(charts).toHaveAttribute("data-open", "1");
  await page.reload();
  await expect(charts).toHaveAttribute("data-open", "1");
  await page.getByTestId("fold-charts-toggle").click();
  await expect(charts).toHaveAttribute("data-open", "0");

  // 넓은 화면: 처리할 것은 전부 보이고 ‘나머지 보기’는 없다
  const rows = page.getByTestId("pending-board").locator("li a");
  const n = await rows.count();
  expect(n).toBeGreaterThan(5);
  for (let i = 0; i < n; i++) await expect(rows.nth(i)).toBeVisible();
  await expect(page.getByTestId("pending-more")).toBeHidden();

  // 휴대폰: 앞의 4가지 + 나머지 N가지
  await page.setViewportSize(PHONE);
  await freshStart(page, { deviceView: "mobile" });
  await page.goto("/dashboard");
  await expect(page.getByTestId("pending-more")).toHaveText(`나머지 ${n - 4}가지 보기`);
  await expect(rows.nth(3)).toBeVisible();
  await expect(rows.nth(4)).toBeHidden();
  await page.getByTestId("pending-more").click();
  await expect(rows.nth(n - 1)).toBeVisible();
});

test("기성·수금: 이력은 최근 5건 + 모두 보기 · 방금 넣은 옛 날짜 기성은 바로 보임 · 인쇄에는 전부", async ({ page }) => {
  await page.setViewportSize(PC);
  await freshStart(page);
  await page.goto("/finance");
  const older = page.getByTestId("billing-older");
  await expect(older).toHaveText("모두 보기 (8건)");
  const rows = page.locator('[data-testid="billing-row"]');
  await expect(rows).toHaveCount(8);
  // 최근 5건 + 오래됐지만 아직 못 받은 기성 1건 (못 받은 기성은 접지 않는다 · D-110)
  await expect(rows.filter({ visible: true })).toHaveCount(6);
  await expect(rows.last()).toBeHidden();
  // 입금 6건: 한 건만 넘치므로 접지 않는다
  await expect(page.getByTestId("payment-older")).toHaveCount(0);
  // 인쇄: 접힌 줄까지 모두, 단추는 없음
  await page.emulateMedia({ media: "print" });
  await expect(rows.filter({ visible: true })).toHaveCount(8);
  await expect(older).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await older.click();
  await expect(rows.filter({ visible: true })).toHaveCount(8);
  await expect(older).toHaveText("최근 것만 보기");

  // 오늘 입력한 것은 날짜가 옛날이어도 접지 않는다 — 넣었는데 안 보인다고 두 번 넣지 않게
  await patchDb(page, `const b = db.billings.slice().sort((x, y) => x.billedDate.localeCompare(y.billedDate))[0]; b.createdAt = "2026-11-04T01:00:00.000Z";`);
  await page.reload();
  // 5건 + 못 받은 기성 1건 + 오늘 넣은 1건 = 7건 — 한 건만 남으면 접지 않으므로 8건 모두 보인다
  await expect(rows.last()).toBeVisible();
  await expect(rows.filter({ visible: true })).toHaveCount(8);
});

test("변경공사: 끝난 건은 최근 5건 · 주소(#co-…)로 오면 접힌 건도 펼쳐서 보여 준다", async ({ page }) => {
  await page.setViewportSize(PC);
  await freshStart(page);
  await page.goto("/finance");
  await patchDb(
    page,
    `const base = db.changeOrders[0];
     for (let i = 1; i <= 8; i++) db.changeOrders.push({ ...base, id: "co-old-" + i, title: "지난 변경공사 " + i, status: "approved", approvedAmount: base.amount, requestedAt: "2026-0" + i + "-01T00:00:00.000Z", decidedAt: "2026-0" + i + "-20T00:00:00.000Z", statusChangedAt: "2026-0" + i + "-20T00:00:00.000Z", log: [], sourceEntryIds: [], ...(i === 2 ? {} : { paperKept: { at: "2026-0" + i + "-20T00:00:00.000Z", by: "u-manager", note: "본사 캐비닛 (가상)" } }) });`,
  );
  await page.reload();
  const older = page.getByTestId("co-older");
  await expect(older).toHaveText("모두 보기 (8건)");
  await expect(page.locator("#co-co-old-8")).toBeVisible();
  await expect(page.locator("#co-co-old-1")).toBeHidden();
  // 서면이 없는 승인 건은 오래돼도 접지 않는다
  await expect(page.locator("#co-co-old-2")).toBeVisible();
  await page.goto("/dashboard");
  await page.goto("/finance#co-co-old-1");
  await expect(page.locator("#co-co-old-1")).toBeInViewport();
});

test("카드 설명: 휴대폰 본사는 한 줄 + 자세히 · 넓은 화면·인쇄·현장 직원은 전부", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await freshStart(page, { deviceView: "mobile" });
  await page.goto("/close");
  const sub = page.getByTestId("card-sub").first();
  const toggle = page.getByTestId("card-sub-toggle").first();
  await expect(toggle).toHaveText("자세히");
  const h = async () => (await sub.boundingBox())!.height;
  const one = await h();
  expect(one).toBeLessThan(28);
  await page.emulateMedia({ media: "print" });
  await expect.poll(h).toBeGreaterThan(one * 1.8);
  await expect(toggle).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await toggle.click();
  await expect.poll(h).toBeGreaterThan(one * 1.8);
  await toggle.click();
  await expect.poll(h).toBeLessThan(28);
  // 넓은 화면: 접지 않는다
  await page.setViewportSize(PC);
  await freshStart(page);
  await page.goto("/close");
  await expect(page.getByTestId("card-sub").first()).toBeVisible();
  await expect(page.getByTestId("card-sub-toggle").filter({ visible: true })).toHaveCount(0);
});

test("휴대폰 표: 월 마감·투입 인건비는 옆으로 밀지 않고 다 보인다 · 인쇄는 표 그대로", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await freshStart(page, { deviceView: "mobile" });
  for (const path of ["/close", "/labor"]) {
    await page.goto(path);
    const tables = page.locator("#main table").filter({ visible: true });
    await expect(tables.first()).toBeVisible();
    const cut = await tables.evaluateAll((els) => els.filter((t) => t.scrollWidth > (t.parentElement?.clientWidth ?? 0) + 1 || t.getBoundingClientRect().right > innerWidth + 1).length);
    expect(cut, `${path} 잘린 표`).toBe(0);
    // 제목 줄 대신 칸마다 이름표
    expect(await tables.first().evaluate((t) => [...t.querySelectorAll("td[data-label]")].some((d) => getComputedStyle(d, "::before").content.length > 2))).toBe(true);
  }
  // A4 폭 인쇄: 진짜 표로
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.goto("/close");
  await page.emulateMedia({ media: "print" });
  const kinds = await page.locator("#main table").evaluateAll((els) => els.map((t) => [getComputedStyle((t as HTMLTableElement).tHead!).display, getComputedStyle(t.querySelector("tbody tr")!).display].join("/")));
  expect(kinds.length).toBeGreaterThan(1);
  expect(new Set(kinds)).toEqual(new Set(["table-header-group/table-row"]));
});

test("설정: 화면·글자 크기만 펼쳐 두고 나머지는 묶음 — 제목 줄에 지금 상태, 접어도 적던 값 유지, 저장하면 상태 바뀜", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await freshStart(page, { deviceView: "mobile", role: "ceo" });
  await page.goto("/settings");
  await expect(page.getByTestId("fold-display")).toHaveAttribute("data-open", "1");
  for (const id of ["brief", "privacy", "role", "demo", "data", "thresholds", "ai"]) await expect(page.getByTestId(`fold-${id}`)).toHaveAttribute("data-open", "0");
  await expect(page.getByTestId("fold-display-toggle")).toContainText("글자 보통 · 테마 Onyx Gold");
  await page.getByTestId("font-lg").click();
  await expect(page.getByTestId("fold-display-toggle")).toContainText("글자 크게");
  await expect(page.getByTestId("fold-ai-toggle")).toContainText("외부 AI 연결 안 됨");
  // 개인위치정보: 안 정했으면 그렇게 적고, 정하면 바뀐다
  await expect(page.getByTestId("fold-privacy-toggle")).toContainText("보관 기간이 아직 정해지지 않았습니다");
  await page.getByTestId("fold-privacy-toggle").click();
  await page.getByTestId("privacy-days").selectOption("365");
  await page.getByTestId("fold-privacy-toggle").click();
  await expect(page.getByTestId("privacy-days")).toBeHidden();
  await page.getByTestId("fold-privacy-toggle").click();
  await expect(page.getByTestId("privacy-days")).toHaveValue("365");
  await page.getByTestId("privacy-save").click();
  await expect(page.getByTestId("fold-privacy-toggle")).toContainText("1년 · 좌표는");
  // 위험 기준도 저장한 값이 제목 줄에
  await page.getByTestId("fold-thresholds-toggle").click();
  await page.locator("#th-targetMarginPct").fill("15");
  await page.getByRole("button", { name: "기준 저장" }).click();
  await expect(page.getByTestId("fold-thresholds-toggle")).toContainText("목표 이익률 15%");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
