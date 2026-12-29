/** D-118: 숫자 맞추기 점검이 쓰는 빠른 길(돈만 · 현장별로 나눈 자료)이 화면에 쓰는 월 마감과 같은 숫자를 낸다 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { todayIso } from "@/lib/domain/format";
import { moneyMonths } from "@/lib/domain/integrity";
import { monthClose, siteSlices } from "@/lib/domain/monthClose";
import { monthWorkbook } from "@/lib/domain/monthWorkbook";

const today = "2026-12-10";
const db = createSeed(new Date("2026-12-10T03:00:00Z"));
db.receivableAdjustments = [
  { id: "ra1", siteId: "site-a", kind: "retention", amount: 5_000_000, date: "2026-10-20", note: "", createdAt: "2026-10-20T03:00:00Z", createdBy: "u-ceo", released: [{ date: "2026-12-01", amount: 1_000_000 }] },
  { id: "ra2", siteId: "site-b", kind: "deduction", deductionType: "setoff", amount: 2_000_000, date: "2026-11-05", note: "", createdAt: "2026-11-05T03:00:00Z", createdBy: "u-ceo" },
] as unknown as typeof db.receivableAdjustments;

describe("숫자 맞추기 점검의 빠른 길", () => {
  it("모든 달에서 돈 · 이익이 화면의 월 마감과 같고, 노무 · 출퇴근은 계산하지 않는다", () => {
    const slices = siteSlices(db);
    const months = moneyMonths(db, today);
    expect(months.length).toBeGreaterThan(3);
    for (const m of months) {
      const full = monthClose(db, m, today);
      const fast = monthClose(db, m, today, { moneyOnly: slices });
      expect({ ...fast, labor: 0, people: 0, items: 0, completedSites: 0 }).toEqual({ ...full, labor: 0, people: 0, items: 0, completedSites: 0 });
      expect([fast.labor, fast.people, fast.items]).toEqual([[], [], []]);
      const o = { light: true, now: new Date("2026-12-10T03:00:00Z") };
      expect(monthWorkbook(db, m, today, { ...o, report: fast, slices }).checks).toEqual(monthWorkbook(db, m, today, { ...o, report: full }).checks);
    }
  });

  it("오늘 날짜: 한국 자정에서 바뀐다 (해가 바뀔 때도)", () => {
    expect(todayIso(new Date("2026-12-31T14:59:59.999Z"))).toBe("2026-12-31");
    expect(todayIso(new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
    expect(todayIso(new Date("2028-02-28T15:00:00Z"))).toBe("2028-02-29");
    expect(todayIso(new Date("1980-05-01T12:00:00Z"))).toBe("1980-05-01");
    expect(() => todayIso(new Date("없는 날짜"))).toThrow();
  });
});
