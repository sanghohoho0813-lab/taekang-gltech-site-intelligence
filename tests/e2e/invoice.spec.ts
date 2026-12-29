/** D-114: 기성 청구서 — 기성 이력에서 바로 · 부가세 · 계좌(이 기기) · 인쇄에 안쪽 안내 없음 · 엑셀 · 권한 · 휴대폰 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readXlsx } from "../../src/lib/domain/xlsx";

const PREFS = "tk-site-intel:prefs:v1";
async function start(page: Page, width = 1440, height = 900, role = "ceo", fontScale = "md") {
  await page.clock.install({ time: new Date("2026-11-04T01:00:00Z") });
  await page.setViewportSize({ width, height });
  await page.addInitScript(
    ([k, r, f]) => localStorage.setItem(k, JSON.stringify({ theme: "onyx-gold", fontScale: f, reduceMotion: true, role: r, deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 })),
    [PREFS, role, fontScale] as const,
  );
}

test("기성 이력 → 청구서: 전회·금회·누계, 부가세 바꾸기, 계좌는 이 기기에만, 인쇄와 엑셀", async ({ page }) => {
  await start(page);
  await page.goto("/finance");
  await page.getByRole("link", { name: "B현장 2차 기성 청구서" }).click();
  await expect(page).toHaveURL(/\/finance\/invoice\?id=/);
  await expect(page.getByTestId("invoice-title")).toHaveText("제2차 기성 청구서");
  await expect(page.getByTestId("invoice-pay")).toContainText("일금 일억육천오백만원정 (₩165,000,000)");
  const cell = (label: string) => page.getByTestId("invoice-table").getByRole("row", { name: new RegExp(`^${label}`) });
  await expect(cell("전회까지 기성 누계")).toContainText("150,000,000");
  await expect(cell("금회 기성")).toContainText("150,000,000");
  await expect(cell("기성 누계")).toContainText("300,000,000");
  await page.getByTestId("invoice-vat-exempt").click();
  await expect(page.getByTestId("invoice-pay")).toContainText("(₩150,000,000)");
  await expect(page.getByTestId("invoice-vat")).toContainText("부가세 면세");
  await expect(page.getByTestId("invoice-doc")).toContainText("가상 건축주 B(주) 귀중");
  await expect(page).toHaveTitle(/^기성청구서_.+_2차_\d{4}-\d{2}-\d{2}$/);
  // 차수는 앱에서 센 것 — 발주처와 다르면 고친다 (이 문서에만)
  await page.getByTestId("invoice-round").fill("7");
  await expect(page.getByTestId("invoice-title")).toHaveText("제7차 기성 청구서");
  await page.getByTestId("invoice-bank").fill("가상은행 000-0000 (주)태강지엘텍");
  await expect(page.getByTestId("invoice-bank-line")).toContainText("가상은행 000-0000");
  await page.reload();
  await expect(page.getByTestId("invoice-title")).toHaveText("제2차 기성 청구서");
  await expect(page.getByTestId("invoice-bank-line")).toContainText("가상은행 000-0000");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("invoice-xlsx").click()]);
  const rows = (await readXlsx(readFileSync((await dl.path())!)))[0].rows;
  expect(rows.find((r) => r[0] === "청구 금액")![1]).toBe("165000000");
  // 거래처 문서에는 안쪽 말이 없다 · 인쇄하면 안내와 고르는 칸이 빠지고 한 장
  await expect(page.getByTestId("invoice-doc")).not.toContainText(/이익|원가|공정률|받기로 한 날/);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("invoice-options")).toBeHidden();
  const pdf = await page.pdf({ format: "A4", printBackground: true, margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } });
  expect((pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length).toBe(1);
});

test("면세는 그 현장에만 · 받는 곳을 고치면 이 기기에 기억하고 내역서에도 · 차수를 ‘7차’로 적어도 된다 (독립 점검)", async ({ page }) => {
  await start(page);
  await page.goto("/finance");
  await page.getByRole("link", { name: "C현장 2차 기성 청구서" }).click();
  await page.getByTestId("invoice-vat-exempt").click();
  await expect(page.getByTestId("invoice-pay")).toContainText("₩200,000,000");
  await expect(page.getByTestId("invoice-pick")).toBeVisible(); // evaluateAll은 기다리지 않는다
  const opts = await page.getByTestId("invoice-pick").locator("option").evaluateAll((xs) => xs.map((x) => [(x as HTMLOptionElement).value, x.textContent ?? ""]));
  const pick = (t: string) => page.getByTestId("invoice-pick").selectOption(opts.find((o) => o[1].includes(t))![0]);
  await pick("A현장 3차");
  await expect(page.getByTestId("invoice-pay")).toContainText("₩187,000,000");
  await expect(page.getByTestId("invoice-vat-taxed")).toHaveAttribute("aria-checked", "true");
  // 같은 현장의 다른 기성으로 가면 고른 대로
  await pick("C현장 1차");
  await expect(page.getByTestId("invoice-pay")).toContainText("₩300,000,000");
  await page.getByTestId("invoice-round").fill("7차");
  await expect(page.getByTestId("invoice-title")).toHaveText("제7차 기성 청구서");
  await page.getByTestId("doc-to").fill("가상 C건설(주) 공무부 귀중");
  await expect(page.getByTestId("invoice-doc")).toContainText("가상 C건설(주) 공무부 귀중");
  await page.goto("/finance/statement");
  await expect(page.getByTestId("statement-client")).toBeVisible();
  const st = await page.getByTestId("statement-client").locator("option").evaluateAll((xs) => xs.map((x) => (x as HTMLOptionElement).value));
  await page.getByTestId("statement-client").selectOption(st.find((v) => v.includes("C건설"))!);
  await expect(page.getByTestId("statement-to-name")).toHaveText("가상 C건설(주) 공무부 귀중");
  await page.getByTestId("doc-to").fill("");
  await expect(page.getByTestId("statement-to-name")).toHaveText("가상 C건설(주) 귀중");
  await page.getByTestId("statement-client").selectOption(st.find((v) => !v.includes("C건설"))!);
  await expect(page.getByTestId("statement-to-name")).not.toContainText("C건설");
});

test("없는 기성 주소는 알리고 최근 기성을 · 현장 직원과 발주처는 볼 수 없다", async ({ page, context }) => {
  await start(page);
  await page.goto("/finance/invoice?id=bill-없음");
  await expect(page.getByTestId("invoice-missing")).toBeVisible();
  await expect(page.getByTestId("invoice-doc")).toBeVisible();
  for (const role of ["field", "partner"]) {
    const p = await context.newPage();
    await start(p, 1440, 900, role);
    await p.goto("/finance/invoice");
    await expect(p.locator("body")).not.toContainText("불러오는 중");
    await expect(p.getByTestId("invoice-doc")).toHaveCount(0);
    await p.close();
  }
});

test("청구일 뒤에 승인된 변경공사: 알려 주고, 골라야만 계약금액에 들어간다", async ({ page }) => {
  await start(page);
  await page.goto("/finance/invoice");
  await expect(page.getByTestId("invoice-table")).toBeVisible();
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      let raw;
      try { raw = JSON.parse(localStorage[k]); } catch { continue; }
      const db = raw?.sites && raw?.billings ? raw : raw?.db;
      if (!db?.sites) continue;
      const co = db.changeOrders[0];
      db.changeOrders = [{ ...co, siteId: "site-c", status: "approved", amount: 50000000, approvedAmount: 50000000, decidedAt: "2026-10-28T03:00:00.000Z" }];
      localStorage[k] = JSON.stringify(raw);
    }
  });
  await page.reload();
  const table = page.getByTestId("invoice-table");
  await expect(page.getByTestId("invoice-check")).toContainText("청구일 뒤에 승인된 변경공사가 1건 5,000만 원");
  await expect(table).not.toContainText("승인된 변경공사");
  await page.getByTestId("invoice-later").check();
  await expect(table.getByRole("row", { name: /^승인된 변경공사/ })).toContainText("50,000,000");
  await expect(table.getByRole("row", { name: /^계약금액 \(변경 포함\)/ })).toContainText("1,500,000,000");
});

for (const [w, font] of [[360, "md"], [360, "xl"], [820, "md"]] as const)
  test(`폭 ${w}px·글씨 ${font}: 화면 안에 다 들어온다`, async ({ page }) => {
    await start(page, w, 780, "ceo", font);
    await page.goto("/finance/invoice");
    await expect(page.getByTestId("invoice-table")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
