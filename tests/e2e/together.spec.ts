/** D-131: 두 사람이 같은 것을 동시에 고칠 때 — 창을 열어 둔 사이 바뀐 값을 옛 값으로 되돌리지 않는다 */
import { test, expect, DEMO_NOW, type Page } from "./demoTest";

const PREFS = "tk-site-intel:prefs:v1";
const DB = "tk-site-intel:db:v1";

async function freshStart(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/dashboard");
  await page.evaluate(
    ([pk, dk]) => {
      localStorage.removeItem(dk);
      sessionStorage.clear();
      localStorage.setItem(pk, JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: "manager", deviceView: "pc", mobilePersona: "same", tutorialDone: true, privacyRead: true }));
    },
    [PREFS, DB] as const,
  );
}
/** 같은 회사 자료를 보는 다른 사람의 화면 */
async function secondScreen(page: Page): Promise<Page> {
  const other = await page.context().newPage();
  await other.clock.install({ time: DEMO_NOW });
  await other.setViewportSize({ width: 1440, height: 900 });
  return other;
}
const saved = <T,>(page: Page, pick: string): Promise<T> => page.evaluate(([k, p]) => new Function("db", `return ${p}`)(JSON.parse(localStorage.getItem(k)!)), [DB, pick] as const) as Promise<T>;

test("원가 수정: 둘 다 금액을 고치면 지금 값을 보여 주고 한 번 더 · 메모만 고치면 바뀐 금액을 지킨다", async ({ page }) => {
  await freshStart(page);
  await page.goto("/dashboard");
  await page.waitForFunction((k) => !!localStorage.getItem(k), DB);
  // 처음 심어 둔 원가는 고칠 수 없다 — 하나를 본사가 어제 넣은 것으로
  await page.evaluate((k) => {
    const db = JSON.parse(localStorage.getItem(k)!);
    Object.assign(db.costEntries.find((e: { siteId: string; category: string; status: string }) => e.siteId === "site-c" && e.category === "material" && e.status === "active"), { source: "PC", date: "2026-11-03", amount: 5_000_000, note: "앵글 추가", team: undefined, settle: undefined });
    localStorage.setItem(k, JSON.stringify(db));
  }, DB);
  await page.goto("/sites/site-c?tab=cost");
  const row = (p: Page) => p.locator("li", { has: p.getByRole("button", { name: "원가 수정" }) }).first();
  await row(page).getByRole("button", { name: "원가 수정" }).click();
  const note = await page.locator("#e-note").inputValue();
  const other = await secondScreen(page);
  const change = async (won: string) => {
    await other.goto("/sites/site-c?tab=cost");
    await row(other).getByRole("button", { name: "원가 수정" }).click();
    await other.locator("#e-amt").fill(won);
    await other.getByRole("dialog").getByRole("button", { name: "저장", exact: true }).click();
    await expect(other.getByRole("dialog")).toHaveCount(0);
  };
  const amount = () => saved<number>(page, `db.costEntries.find((e) => e.siteId === "site-c" && (e.note ?? "").startsWith(${JSON.stringify(note)})).amount`);
  await change("7,000,000");
  await page.locator("#e-amt").fill("6,000,000");
  await page.getByRole("dialog").getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByTestId("edit-clash")).toContainText("7,000,000원");
  expect(await amount()).toBe(7_000_000);
  await page.getByRole("dialog").getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await amount()).toBe(6_000_000);
  // 메모만 고치는 사이 금액이 바뀌면 바뀐 금액 그대로
  await row(page).getByRole("button", { name: "원가 수정" }).click();
  await change("6,500,000");
  await page.locator("#e-note").fill(`${note} (확인)`);
  await page.getByRole("dialog").getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await amount()).toBe(6_500_000);
});

test("잔여예상 다시 잡기: 손대지 않은 항목은 그 사이 바뀐 값 — 미리보기도 저장 결과와 같다", async ({ page }) => {
  await freshStart(page);
  const open = async (p: Page) => {
    await p.goto("/sites/site-c?tab=cost");
    await p.getByTestId("site-pace-forecast").click();
    await expect(p.getByTestId("forecast-form")).toBeVisible();
  };
  await open(page);
  const other = await secondScreen(page);
  await open(other);
  const cell = (p: Page, name: string) => p.getByTestId("forecast-form").getByLabel(`${name} 새 잔여예상`);
  await cell(other, "자재비").fill("123,000,000");
  await other.getByTestId("forecast-save").click();
  await expect(other.getByTestId("forecast-form")).toHaveCount(0);
  await cell(page, "장비비").fill("9,000,000");
  const shown = await page.getByTestId("forecast-form").getByText(/저장하면: 예상 총원가/).innerText();
  await page.getByTestId("forecast-save").click();
  await expect(page.getByTestId("forecast-form")).toHaveCount(0);
  const rem = (c: string) => saved<number>(page, `db.forecasts.find((x) => x.siteId === "site-c" && x.category === "${c}").remaining`);
  expect(await rem("material")).toBe(123_000_000);
  expect(await rem("equipment")).toBe(9_000_000);
  // 미리보기의 예상이익 = 저장된 뒤의 예상이익
  const after = shown.match(/예상이익 .+? → ([^·]+?) ·/)![1];
  const won = Number(/([\d,]+)억/.exec(after)?.[1].replace(/,/g, "") ?? 0) * 1e8 + Number(/([\d,]+)만/.exec(after)?.[1].replace(/,/g, "") ?? 0) * 1e4;
  expect(won).toBeGreaterThan(0);
  await page.goto("/sites/site-c");
  await expect(page.locator("main")).toContainText(`예상이익 ${Math.round(won / 1e6) / 100}억 원 = 변경 반영 계약`);
});
