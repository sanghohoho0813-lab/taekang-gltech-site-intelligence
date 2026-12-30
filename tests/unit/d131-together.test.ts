/** D-131 — 두 사람이 같은 것을 동시에 고칠 때: 창을 열어 둔 사이 바뀐 값을 옛 값으로 되돌리지 않는다 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { CommandError, editCostEntry, setThresholds, submitFieldReport, type FieldReportInput } from "@/lib/data/commands";
import { reviewCostEntry, saveSite, setCompanySettings, setSiteWarranty, updateForecast, updateProgress, type SaveSiteInput } from "@/lib/data/adminCommands";
import { setSiteMaterials } from "@/lib/data/materialCommands";
import { siteFinancials } from "@/lib/domain/calc";
import { siteSeen } from "@/lib/domain/mergeEdit";
import { COST_CATEGORIES } from "@/lib/domain/labels";
import { todayIso } from "@/lib/domain/format";
import { writeXlsx, type SheetSpec } from "@/lib/domain/xlsx";
import { readZip, unzipEntry } from "@/lib/domain/zip";
import type { CostCategory, DemoDB } from "@/lib/domain/types";

const CEO = { userId: "u-ceo" };
const HQ = { userId: "u-manager" };
const FIELD = { userId: "u-field" };
let n = 0;
const site = (db: DemoDB) => db.sites.find((s) => s.id === "site-a")!;
/** 수정 창이 저장할 때 보내는 것 — 연 때의 값을 모두 채워 보낸다 */
const form = (db: DemoDB, change: Partial<SaveSiteInput> = {}): SaveSiteInput => {
  const seen = siteSeen(db, site(db));
  return { id: "site-a", ...seen, stages: site(db).stages.map((s) => ({ ...s, basePct: s.progressPct })), seen, ...change };
};
const caught = (fn: () => unknown): CommandError => {
  try {
    fn();
  } catch (e) {
    return e as CommandError;
  }
  throw new Error("막히지 않음");
};
const cost = (db: DemoDB, amount: number, impact: "additional" | "within_forecast", note: string) =>
  submitFieldReport(
    db,
    { idempotencyKey: `d131-${(n += 1)}`, siteId: "site-a", reportDate: todayIso(), workDone: "앵커 설치", costs: [{ category: "material", amount, forecastImpact: impact, reason: "planned", note }], source: "FIELD" } as FieldReportInput,
    FIELD,
  );

describe("현장 수정", () => {
  it("대표가 계약금액을 바꾼 뒤, 옛 창에서 담당만 고쳐 저장해도 계약금액이 돌아가지 않는다", () => {
    const db0 = createSeed();
    const old = form(db0); // 실장님이 먼저 창을 열었다
    const amount = old.contractAmount + 100_000_000;
    const db1 = saveSite(db0, form(db0, { contractAmount: amount }), CEO).db;
    const r = saveSite(db1, { ...old, region: "경기 화성" }, HQ);
    expect(r.db.contracts.find((c) => c.siteId === "site-a")!.contractAmount).toBe(amount);
    expect(site(r.db).region).toBe("경기 화성");
    expect(r.result.kept).toBe(1);
  });
  it("예전 화면(연 때의 값을 안 보냄)은 지금까지처럼 보낸 값 그대로", () => {
    const db0 = createSeed();
    const { seen: _seen, ...old } = form(db0);
    const db1 = saveSite(db0, form(db0, { contractAmount: old.contractAmount + 1_000_000 }), CEO).db;
    expect(saveSite(db1, old, HQ).db.contracts.find((c) => c.siteId === "site-a")!.contractAmount).toBe(old.contractAmount);
  });
  it("둘 다 같은 칸을 다르게 고치면 저장하지 않고 지금 값을 알려 주고, 보고 다시 누르면 내 값", () => {
    const db0 = createSeed();
    const old = form(db0);
    const db1 = saveSite(db0, form(db0, { contractAmount: 1_900_000_000 }), CEO).db;
    const mine = { ...old, contractAmount: 1_850_000_000 };
    const e = caught(() => saveSite(db1, mine, HQ));
    expect(Object.keys(e.fieldErrors)).toEqual(["contractAmount"]);
    expect(e.fieldErrors.contractAmount).toContain("1,900,000,000원");
    expect(saveSite(db1, { ...mine, confirmed: e.fieldErrors }, HQ).db.contracts.find((c) => c.siteId === "site-a")!.contractAmount).toBe(1_850_000_000);
    // 안내를 본 뒤 또 바뀌었으면 다시 알려 준다
    const db2 = saveSite(db1, form(db1, { contractAmount: 1_950_000_000 }), CEO).db;
    expect(caught(() => saveSite(db2, { ...mine, confirmed: e.fieldErrors }, HQ)).fieldErrors.contractAmount).toContain("1,950,000,000원");
  });
  it("실행예산도 항목마다 따로 지킨다", () => {
    const db0 = createSeed();
    const old = form(db0);
    const db1 = saveSite(db0, form(db0, { budgets: { ...old.budgets, labor: old.budgets.labor + 5_000_000 } }), CEO).db;
    const db2 = saveSite(db1, { ...old, budgets: { ...old.budgets, equipment: old.budgets.equipment + 1_000_000 } }, HQ).db;
    const b = (c: CostCategory) => db2.budgets.find((x) => x.siteId === "site-a" && x.category === c)!.amount;
    expect(b("labor")).toBe(old.budgets.labor + 5_000_000);
    expect(b("equipment")).toBe(old.budgets.equipment + 1_000_000);
    expect(db2.contracts.find((c) => c.siteId === "site-a")!.plannedCostTotal).toBe(COST_CATEGORIES.reduce((a, c) => a + b(c), 0));
  });
  it("다른 사람이 더한 공정 단계는 남고, 지운 단계는 되살아나지 않고, 내가 지운 단계는 지워진다", () => {
    const db0 = createSeed();
    const old = form(db0);
    const [first, second, ...rest] = old.stages!;
    // 대표: 첫 단계를 지우고 새 단계를 더했다
    const db1 = saveSite(db0, form(db0, { stages: [second, ...rest, { name: "준공 청소", startDate: first.startDate, endDate: first.endDate, progressPct: 0 }] }), CEO).db;
    // 실장님(옛 창): 둘째 단계를 지웠다
    const names = site(saveSite(db1, { ...old, stages: [first, ...rest] }, HQ).db).stages.map((s) => s.name);
    expect(names).toEqual([...rest.map((s) => s.name), "준공 청소"]);
  });
  it("한 단계에서 두 가지가 겹쳐도 한 번 보고 다시 누르면 저장된다", () => {
    const db0 = createSeed();
    const old = form(db0);
    const at = (name: string, endDate: string) => old.stages!.map((s, i) => (i === 0 ? { ...s, name, endDate } : s));
    const db1 = saveSite(db0, form(db0, { stages: at("앵커 A", "2027-12-01") }), CEO).db;
    const mine = { ...old, stages: at("앵커 B", "2027-12-05") };
    const e = caught(() => saveSite(db1, mine, HQ));
    expect(Object.keys(e.fieldErrors).sort()).toEqual(["stages.0", "stages.0.end"]);
    expect(site(saveSite(db1, { ...mine, confirmed: e.fieldErrors }, HQ).db).stages[0]).toMatchObject({ name: "앵커 B", endDate: "2027-12-05" });
  });
  it("현장 담당을 ‘지정 안 함’으로 바꾸면 정말 비워진다", () => {
    const db0 = createSeed();
    expect(site(db0).fieldUserId).toBeTruthy();
    expect(site(saveSite(db0, form(db0, { fieldUserId: "" }), HQ).db).fieldUserId).toBe("");
  });
});

describe("잔여예상 다시 잡기", () => {
  const rem = (db: DemoDB) => Object.fromEntries(siteFinancials(db, "site-a").categories.map((c) => [c.category, c.remaining])) as Record<CostCategory, number>;
  const spend = (db: DemoDB) => {
    const r = cost({ ...db, settings: { ...db.settings!, costApproval: "immediate" } }, 3_000_000, "within_forecast", "실리콘");
    return r.db;
  };
  it("창을 열어 둔 사이 계획 안 비용이 들어와도 그 비용이 두 번 잡히지 않는다", () => {
    const db0 = createSeed();
    const seen = rem(db0);
    const db1 = spend(db0);
    expect(rem(db1).material).toBe(seen.material - 3_000_000);
    const eac = siteFinancials(db1, "site-a").eac;
    const db2 = updateForecast(db1, { siteId: "site-a", remaining: { ...seen, labor: seen.labor + 1_000_000 }, note: "노무만", seen }, { ...HQ, now: new Date(Date.now() + 60_000) }).db;
    expect(siteFinancials(db2, "site-a").eac).toBe(eac + 1_000_000);
  });
  it("그 칸을 내가 고쳤으면 지금 남은 돈을 보여 주고 묻는다 · 0으로 닫는 것은 묻지 않는다", () => {
    const db0 = createSeed();
    const seen = rem(db0);
    const db1 = spend(db0);
    const e = caught(() => updateForecast(db1, { siteId: "site-a", remaining: { ...seen, material: seen.material + 5_000_000 }, seen }, HQ));
    expect(Object.keys(e.fieldErrors)).toEqual(["remaining.material"]);
    expect(rem(updateForecast(db1, { siteId: "site-a", remaining: { ...seen, material: 0 }, seen }, HQ).db).material).toBe(0);
  });
});

describe("원가", () => {
  const pending = () => {
    const db0 = createSeed();
    const r = cost({ ...db0, settings: { ...db0.settings!, costApproval: "review" } }, 1_000_000, "additional", "앵글 추가");
    const e = r.db.costEntries.find((x) => x.note === "앵글 추가")!;
    expect(e.status).toBe("pending");
    return { db: r.db, e };
  };
  it("승인 창을 열어 둔 사이 현장이 금액을 고쳤으면 모르고 승인하지 않는다", () => {
    const { db, e } = pending();
    const seen = { amount: e.amount, category: e.category };
    const db1 = editCostEntry(db, e.id, { amount: 1_500_000, category: "material", note: e.note }, FIELD).db;
    const err = caught(() => reviewCostEntry(db1, { entryId: e.id, decision: "approve", amount: 1_000_000, seen }, HQ));
    expect(err.fieldErrors.entry).toContain("1,500,000원");
    expect(reviewCostEntry(db1, { entryId: e.id, decision: "approve", amount: 1_500_000, seen, confirmed: err.fieldErrors }, HQ).db.costEntries.find((x) => x.id === e.id)).toMatchObject({ status: "active", amount: 1_500_000 });
  });
  it("본사가 확정한 금액을, 옛 창에서 메모만 고쳐 되돌리지 않는다", () => {
    const { db, e } = pending();
    const seen = { amount: e.amount, category: e.category, note: e.note, team: null, date: e.date, forecastImpact: "additional" as const };
    const db1 = reviewCostEntry(db, { entryId: e.id, decision: "approve", amount: 1_200_000 }, CEO).db;
    const db2 = editCostEntry(db1, e.id, { ...seen, date: undefined, team: undefined, note: "앵글 추가 (3층)", seen }, HQ).db;
    expect(db2.costEntries.find((x) => x.id === e.id)).toMatchObject({ amount: 1_200_000, note: "앵글 추가 (3층)" });
  });
});

describe("설정·공정률·자재·하자보증", () => {
  it("팀 단가: 고친 팀만 바뀐다", () => {
    const db1 = setCompanySettings(createSeed(), { teamRateEdits: [{ team: "유리팀", dayRate: 250_000 }] }, CEO).db;
    const db2 = setCompanySettings(db1, { teamRateEdits: [{ team: "실링팀", dayRate: 230_000 }] }, HQ).db;
    const rates = Object.fromEntries(db2.settings!.teamRates!.map((t) => [t.team, t.dayRate]));
    expect(rates).toMatchObject({ 유리팀: 250_000, 실링팀: 230_000 });
    expect(caught(() => setCompanySettings(db2, { teamRateEdits: [{ team: "실링팀", dayRate: 1 }] }, HQ)).code).toBe("VALIDATION");
  });
  it("위험 기준: 고친 것만 바뀐다", () => {
    const db0 = createSeed();
    const db1 = setThresholds(setThresholds(db0, { targetMarginPct: 14 }, CEO).db, { receivableDays: 45 }, HQ).db;
    expect(db1.thresholds).toEqual({ ...db0.thresholds, targetMarginPct: 14, receivableDays: 45 });
  });
  it("공정률: 손대지 않은 단계는 그 사이 현장이 올린 값", () => {
    const db0 = createSeed();
    const s = site(db0);
    const seen = { progressPct: s.progressPct, stages: s.stages.map(({ id, progressPct }) => ({ id, progressPct })) };
    const [a, b] = s.stages;
    const db1 = updateProgress(db0, { siteId: "site-a", progressPct: s.progressPct, stages: [{ id: a.id, progressPct: 97 }] }, FIELD).db;
    const db2 = updateProgress(db1, { siteId: "site-a", progressPct: s.progressPct, stages: seen.stages.map((x) => (x.id === b.id ? { ...x, progressPct: 33 } : x)), seen }, HQ).db;
    expect(site(db2).stages.find((x) => x.id === a.id)!.progressPct).toBe(97);
    expect(site(db2).stages.find((x) => x.id === b.id)!.progressPct).toBe(33);
  });
  it("자재: 다른 사람이 더한 품목이 지워지지 않고, 고친 수량이 돌아가지 않는다", () => {
    const demo = createSeed();
    const base = { ...demo, materialMoves: [], sites: demo.sites.map((s) => ({ ...s, materials: [] })) };
    const items = (db: DemoDB) => db.sites.find((s) => s.id === "site-b")!.materials ?? [];
    const db0 = setSiteMaterials(base, { siteId: "site-b", items: [{ name: "로이유리", unit: "장", plannedQty: 100 }] }, CEO).db;
    const seen = items(db0).map((i) => ({ ...i }));
    const db1 = setSiteMaterials(db0, { siteId: "site-b", items: [{ ...seen[0], plannedQty: 120 }, { name: "앵커", unit: "개", plannedQty: 40 }], seen }, CEO).db;
    const db2 = setSiteMaterials(db1, { siteId: "site-b", items: [...seen, { name: "실리콘", unit: "통", plannedQty: 10 }], seen }, HQ).db;
    expect(items(db2).map((i) => [i.name, i.plannedQty])).toEqual([["로이유리", 120], ["실리콘", 10], ["앵커", 40]]);
    const e = caught(() => setSiteMaterials(db1, { siteId: "site-b", items: [{ ...seen[0], plannedQty: 90 }], seen }, HQ));
    expect(e.fieldErrors["items.0.plannedQty"]).toContain("120");
  });
  it("하자보증: 그 사이 바뀌었으면 지금 값을 보여 주고 한 번 더", () => {
    const db0 = setSiteWarranty(createSeed(), { siteId: "site-a", months: 24 }, CEO).db;
    const seenAt = site(db0).warranty!.setAt;
    const db1 = setSiteWarranty(db0, { siteId: "site-a", months: 36 }, { ...CEO, now: new Date(Date.now() + 60_000) }).db;
    const e = caught(() => setSiteWarranty(db1, { siteId: "site-a", months: 12, seenAt }, HQ));
    expect(e.fieldErrors.months).toContain("36개월");
    expect(site(setSiteWarranty(db1, { siteId: "site-a", months: 12, seenAt, confirmed: e.fieldErrors }, HQ).db).warranty!.months).toBe(12);
  });
});

describe("엑셀을 인쇄할 때", () => {
  const xml = async (sheets: SheetSpec[], name: string) => {
    const z = readZip(writeXlsx(sheets));
    return new TextDecoder().decode(await unzipEntry(z.find((e) => e.name === name)!));
  };
  it("A4 한 장 너비 · 넓은 표는 가로 · 아주 넓은 표만 두 장(첫 칸 되풀이) · 제목 줄은 장마다", async () => {
    const rows = [["현장", "금액"], ["A현장", "1000"]];
    const sheets: SheetSpec[] = [
      { name: "청구서", rows, widths: [26, 30, 14] },
      { name: "내역", rows, widths: [60, 60], header: true },
      { name: "현장별", rows, widths: Array(20).fill(18), header: true },
    ];
    const setup = async (i: number) => (await xml(sheets, `xl/worksheets/sheet${i}.xml`)).match(/<pageSetup[^>]*>/)![0];
    expect(await setup(1)).toBe('<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>');
    expect(await setup(2)).toContain('orientation="landscape" fitToWidth="1"');
    expect(await setup(3)).toContain('orientation="landscape" fitToWidth="2"');
    const wb = (await xml(sheets, "xl/workbook.xml")).replace(/&apos;|&#39;/g, "'");
    expect(wb).not.toContain('localSheetId="0"');
    expect(wb).toContain("localSheetId=\"1\">'내역'!$1:$1<");
    expect(wb).toContain("localSheetId=\"2\">'현장별'!$A:$A,'현장별'!$1:$1<");
  });
});
