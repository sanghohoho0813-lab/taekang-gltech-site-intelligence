/** D-107 대표 보고서 ‘한 해’ — 열두 달 합 = 한 해 = 현장별 합, 엑셀 대조, 기록 없는 달 알림 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { COST_CATEGORIES } from "@/lib/domain/labels";
import { siteFinancials } from "@/lib/domain/calc";
import { monthClose } from "@/lib/domain/monthClose";
import { monthRanges, yearOptions, yearReport } from "@/lib/domain/yearReport";
import { verifyYearFile, yearWorkbook } from "@/lib/domain/yearWorkbook";
import { writeXlsx, readXlsx } from "@/lib/domain/xlsx";
import type { DemoDB } from "@/lib/domain/types";
import { simulate } from "./moneySim";

const TODAY = "2026-12-29";
const seed = () => createSeed(new Date("2026-12-29T03:00:00Z"));
const monthsOf = (y: number) => Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, "0")}`);
const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);

/** 월 마감 열두 달을 더한 것과 한 해 숫자가 같은지 */
function sameAsMonths(db: DemoDB, year: number, today: string) {
  const r = yearReport(db, year, today);
  const past = monthsOf(year).filter((m) => `${m}-01` <= today);
  const closes = past.map((m) => monthClose(db, m, today));
  expect(sum(closes.map((c) => c.totals.billed)), "기성").toBe(r.totals.billed);
  expect(sum(closes.map((c) => c.totals.received)), "입금").toBe(r.totals.received);
  expect(sum(closes.map((c) => c.totals.costTotal)), "원가").toBe(r.totals.cost);
  expect(sum(closes.map((c) => c.totals.changeApproved)), "변경공사").toBe(r.totals.changeApproved);
  expect(sum(closes.map((c) => c.totals.deducted)), "공제").toBe(r.totals.deducted);
  expect(Math.round(sum(closes.flatMap((c) => c.profit.map((p) => p.net))) - r.totals.profitNet), "이익").toBe(0);
  // 마지막 달 월말 미수 = 한 해 끝 미수 (그달에 있던 현장끼리)
  for (const m of closes.at(-1)?.money ?? []) {
    const y = r.sites.find((s) => s.site.id === m.site.id);
    expect(y?.outstandingAtEnd, m.site.name).toBe(m.outstandingAtEnd);
    expect(y?.retentionAtEnd, m.site.name).toBe(m.retentionAtEnd);
  }
  // 달마다·현장별·거래처별·항목별이 모두 같은 합
  for (const [mk, sk] of [["billed", "billed"], ["received", "received"], ["cost", "costTotal"]] as const) expect(sum(r.months.map((m) => m[mk]))).toBe(sum(r.sites.map((s) => s[sk])));
  expect(sum(r.clients.map((c) => c.billed))).toBe(r.totals.billed);
  expect(sum(r.costByCategory.map((c) => c.amount))).toBe(r.totals.cost);
  return r;
}

describe("D-107 한 해 정리", () => {
  it("시드 — 열두 달 합 = 한 해 = 현장별 합, 이번 해 끝 이익 = 지금 이익", () => {
    const db = seed();
    const r = sameAsMonths(db, 2026, TODAY);
    expect(r.ended).toBe(false);
    expect(r.to).toBe(TODAY);
    expect(r.totals.billed).toBeGreaterThan(0);
    for (const s of r.sites) {
      const f = siteFinancials(db, s.site.id);
      expect(Math.round(s.profitAtEnd - f.expectedProfit)).toBe(0);
      expect(s.adjusted).toBe(f.adjustedContract);
      expect(s.billedTotal).toBe(f.billed);
      expect(s.outstandingAtEnd).toBe(f.outstanding);
    }
  });

  it("무작위 운영 자료 — 해를 넘겨도 두 해가 저마다 달 합과 같고, 앞 해까지 기성이 이어진다", () => {
    for (const s of [71, 72, 73]) {
      const res = simulate(s, 120, { receivables: true, close: true, imports: true });
      const today = "2027-01-28";
      const y26 = sameAsMonths(res.db, 2026, today);
      const y27 = sameAsMonths(res.db, 2027, today);
      expect(y26.ended).toBe(true);
      expect(y27.totals.billed + y27.totals.received + y27.totals.cost).toBeGreaterThan(0);
      for (const now of y27.sites) {
        const was = y26.sites.find((x) => x.site.id === now.site.id);
        if (was) expect(now.billedBefore, now.site.name).toBe(was.billedTotal);
      }
      // 앞 해 비교는 앞 해 보고서와 같은 숫자
      expect(y27.prev).toEqual({ billed: y26.totals.billed, received: y26.totals.received, cost: y26.totals.cost });
    }
  }, 120_000);

  it("엑셀 — 시트끼리·화면·실제 파일이 모두 같고, 실적신고에 쓸 칸이 있다", async () => {
    const res = simulate(74, 100, { receivables: true, imports: true });
    for (const [db, today] of [[seed(), TODAY], [res.db, "2027-01-08"]] as const) {
      const r = yearReport(db, 2026, today);
      const w = yearWorkbook(db, r, { now: new Date("2026-12-29T03:00:00Z") });
      expect(w.checks.filter((c) => !c.ok)).toEqual([]);
      const bytes = writeXlsx(w.sheets);
      const file = await verifyYearFile(bytes, w);
      expect(file.filter((c) => !c.ok)).toEqual([]);
      const site = (await readXlsx(bytes)).find((x) => x.name === "현장별")!.rows;
      expect(site[0]).toEqual(expect.arrayContaining(["공사명", "발주처(거래처)", "지역", "착공일", "2025년까지 기성 누계", "2026년 기성"]));
      expect(site).toHaveLength(r.sites.length + 2);
      // 협회 서식이 아니라는 안내가 파일 안에 있다
      expect(w.sheets[0].rows.flat().join(" ")).toContain("협회 신고 서식이 아닙니다");
    }
    // 진행 중인 해는 파일 이름에 날짜
    expect(yearWorkbook(seed(), yearReport(seed(), 2026, TODAY)).filename).toContain("2026-12-29까지");
  });

  it("숫자를 고치면 엑셀 대조가 잡아낸다", async () => {
    const db = seed();
    const w = yearWorkbook(db, yearReport(db, 2026, TODAY));
    const bill = w.sheets.find((s) => s.name === "기성")!;
    bill.rows[bill.rows.length - 1][4] = "1";
    const file = await verifyYearFile(writeXlsx(w.sheets), w);
    expect(file.some((c) => !c.ok)).toBe(true);
  });

  it("앱을 쓰기 전 달·마감 전 달·명세서 빠진 달을 알린다", () => {
    const db = seed();
    // 첫 현장이 3월에 시작했는데 앱은 12월부터 쓴 회사
    const s = db.sites[0];
    db.sites = [{ ...s, startDate: "2026-03-01" }];
    db.billings = [];
    db.payments = [];
    db.reports = [];
    db.attendance = [];
    db.monthCloses = [];
    db.laborStatements = [];
    db.costEntries = db.costEntries.filter((e) => e.siteId === s.id).slice(0, 1).map((e) => ({ ...e, source: "FIELD", date: "2026-12-05", createdAt: "2026-11-05T03:00:00Z" }) as typeof e);
    const r = yearReport(db, 2026, TODAY);
    // 등록된 현장이 없던 1~2월도 ‘일한 현장 없음’으로 단정하지 않는다 — 앱 전에 끝나 등록하지 않은 공사가 있을 수 있다 (D-110)
    expect(r.months.filter((m) => m.state === "none")).toEqual([]);
    expect(monthRanges(r.gaps.noData)).toBe("1~10월");
    expect(r.gaps.open).toEqual(["2026-11"]);
    expect(r.months.at(-1)!.state).toBe("running");
    expect(r.gaps.noStatement).toEqual([]);
  });

  it("고를 수 있는 해 — 기록이 있는 해부터, 최대 5년", () => {
    const db = seed();
    expect(yearOptions(db, "2027-01-03")[0]).toBe(2027);
    db.sites = [{ ...db.sites[0], startDate: "2015-01-01" }];
    expect(yearOptions(db, TODAY)).toEqual([2026, 2025, 2024, 2023, 2022]);
    expect(monthRanges(["2026-01", "2026-02", "2026-04", "2026-12"])).toBe("1~2월, 4월, 12월");
  });

  it("음수 원가(차감)·초과 기성·거래처 없음도 그대로 센다", () => {
    const db = seed();
    const id = db.sites[0].id;
    db.sites[0] = { ...db.sites[0], clientName: "" };
    db.billings.push({ ...db.billings[0], id: "b-over", siteId: id, status: "confirmed", amount: 99_000_000_000, billedDate: "2026-12-01", round: 99 });
    db.costEntries.push({ ...db.costEntries[0], id: "c-minus", siteId: id, status: "active", amount: -5_000_000, date: "2026-12-02" });
    const r = sameAsMonths(db, 2026, TODAY);
    expect(r.sites.find((s) => s.site.id === id)!.left).toBeLessThan(0);
    expect(r.clients.some((c) => c.client === "거래처 미입력")).toBe(true);
    expect(yearWorkbook(db, r).ok).toBe(true);
    expect(COST_CATEGORIES.length).toBeGreaterThan(3);
  });
});
