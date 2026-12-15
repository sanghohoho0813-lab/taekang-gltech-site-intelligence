/** D-100 노무비 속도 — 들어온 노무비 ÷ 공정률 → 이 속도면 완공 노무비 · 오래된 공정률이면 알리지 않음 · 잔여예상 다시 잡기 제안 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { saveSite, updateForecast, updateProgress } from "@/lib/data/adminCommands";
import { submitFieldReport } from "@/lib/data/commands";
import { categoryBreakdown } from "@/lib/domain/calc";
import { laborPace, laborPaceAll, progressDate } from "@/lib/domain/laborPace";
import type { CostCategory, DemoDB } from "@/lib/domain/types";

const NOW = new Date("2026-11-04T03:00:00Z");
const TODAY = "2026-11-04";
const ctx = (userId: string, now = NOW) => ({ userId, now });
const site = (db: DemoDB, id: string) => db.sites.find((s) => s.id === id)!;
const labor = (db: DemoDB, id: string) => categoryBreakdown(db, id).find((c) => c.category === "labor")!;

describe("D-100 노무비 속도", () => {
  it("공정 1%당 노무비 = 들어온 노무비 ÷ 공정률 · 이 속도면 완공 = × 100 · 잡힌 노무 예상과 10%(최소 500만) 넘게 다르면 알림", () => {
    const db = createSeed(NOW);
    const c = laborPace(db, site(db, "site-c"), TODAY);
    const lc = labor(db, "site-c");
    expect(c.progress).toBe(site(db, "site-c").progressPct);
    expect(c.perPct).toBe(Math.round(lc.incurred / c.progress));
    expect(c.projected).toBe(Math.round((lc.incurred / c.progress) * 100));
    expect(c.eac).toBe(lc.eac);
    expect(c.gap).toBe(c.projected - lc.eac);
    expect(c.level).toBe("over");
    expect(c.text).toBe("이 속도면 완공 노무비 3억 4,286만 원 — 지금 잡힌 노무 예상 3억 1,000만 원보다 3,286만 원 많습니다");
    // 제안: 이 속도면 남은 노무비 (10만 원 단위)
    expect(c.suggestRemaining).toBe(Math.round((c.projected - lc.incurred) / 100_000) * 100_000);
    // A·B는 비슷함 · 알림 현장이 먼저
    expect(laborPace(db, site(db, "site-a"), TODAY).level).toBe("ok");
    expect(laborPace(db, site(db, "site-b"), TODAY).level).toBe("ok");
    expect(laborPaceAll(db, TODAY).map((p) => p.site.id)[0]).toBe("site-c");
  });

  it("제안대로 노무 잔여예상을 다시 잡으면 ‘비슷함’ · 사람이 저장하기 전에는 아무것도 바뀌지 않음", () => {
    const db = createSeed(NOW);
    const c = laborPace(db, site(db, "site-c"), TODAY);
    const before = JSON.stringify(db.forecasts);
    expect(JSON.stringify(db.forecasts)).toBe(before);
    const remaining = Object.fromEntries(categoryBreakdown(db, "site-c").map((x) => [x.category, x.remaining])) as Record<CostCategory, number>;
    remaining.labor = c.suggestRemaining;
    const r = updateForecast(db, { siteId: "site-c", remaining, note: "노무비 속도 기준" }, ctx("u-manager"));
    const after = laborPace(r.db, site(r.db, "site-c"), TODAY);
    expect(after.level).toBe("ok");
    expect(Math.abs(after.gap)).toBeLessThan(100_000);
  });

  it("공정률이 31일 넘게 안 바뀌었으면 알리지 않음 → 본사가 공정률을 저장(확인)하면 다시 계산 · 현장 보고로 바뀌어도 기준일", () => {
    const db = createSeed(NOW);
    site(db, "site-c").progressAt = "2026-09-20T01:00:00.000Z";
    const stale = laborPace(db, site(db, "site-c"), TODAY);
    expect(stale).toMatchObject({ level: "stale", progressAt: "2026-09-20", staleDays: 45 });
    expect(stale.text).toBe("공정률을 45일 동안 바꾸거나 확인하지 않았습니다 — 공정률을 최신으로 고치면 속도가 맞게 나옵니다");
    // 값이 같아도 저장하면 ‘확인한 날’
    const u = updateProgress(db, { siteId: "site-c", progressPct: site(db, "site-c").progressPct }, ctx("u-manager"));
    expect(site(u.db, "site-c").progressAt).toBe(NOW.toISOString());
    expect(laborPace(u.db, site(u.db, "site-c"), TODAY)).toMatchObject({ level: "over", progressAt: TODAY, staleDays: 0 });
    // 현장 보고로 공정률이 바뀌면 그 시각
    const later = new Date("2026-11-20T03:00:00Z");
    const f = submitFieldReport(db, { idempotencyKey: "idem-d100-0001", siteId: "site-a", reportDate: "2026-11-20", workDone: "유리 시공", progressPct: 61, costs: [], reason: "none" } as never, ctx("u-field", later));
    expect(site(f.db, "site-a").progressPct).toBe(61);
    expect(site(f.db, "site-a").progressAt).toBe(later.toISOString());
    expect(progressDate(f.db, site(f.db, "site-a"))).toBe("2026-11-20");
  });

  it("공정률 10% 미만·노무비 없음·준공 현장은 보지 않음 · 새 현장은 등록한 날이 기준일", () => {
    const db = createSeed(NOW);
    const s = site(db, "site-c");
    s.progressPct = 8;
    expect(laborPace(db, s, TODAY)).toMatchObject({ level: "na", text: "공정률 10% 미만 — 속도로 보기에는 이릅니다" });
    s.progressPct = 35;
    db.costEntries = db.costEntries.filter((e) => !(e.siteId === "site-c" && e.category === "labor"));
    expect(laborPace(db, s, TODAY)).toMatchObject({ level: "na", text: "들어온 노무비가 아직 없습니다" });
    s.status = "completed";
    expect(laborPace(db, s, TODAY).level).toBe("na");
    expect(laborPaceAll(db, TODAY).some((p) => p.site.id === "site-c")).toBe(false);
    // 새 현장: 등록 시각이 공정률 기준일
    const n = saveSite(db, { name: "시험 현장 창호 공사", shortName: "시험현장", clientName: "가상 발주처", status: "active", startDate: "2026-11-01", endDate: "2027-03-31", contractAmount: 500_000_000, budgets: { material: 100_000_000, labor: 100_000_000, subcontract: 100_000_000, equipment: 10_000_000, overhead: 10_000_000, other: 0 } } as never, ctx("u-manager"));
    const ns = n.db.sites.find((x) => x.shortName === "시험현장")!;
    expect(ns.progressAt).toBe(NOW.toISOString());
  });
});
