/** D-108 실사용 동선 점검 — 공사 중인 현장을 새로 등록했을 때 */
import { describe, expect, it } from "vitest";
import { saveSite, updateProgress, type SaveSiteInput } from "@/lib/data/adminCommands";
import { createSeed } from "@/lib/data/seed";
import { sitePlan } from "@/lib/domain/schedule";
import { siteReadiness } from "@/lib/domain/readiness";
import { launchReport } from "@/lib/domain/launch";
import { laborPace, PACE_MISSING_DAYS } from "@/lib/domain/laborPace";
import type { DemoDB } from "@/lib/domain/types";

const NOW = new Date("2026-12-29T03:00:00Z");
const TODAY = "2026-12-29";
const ctx = { userId: "u-ceo", now: NOW };
const input = (over: Partial<SaveSiteInput> = {}): SaveSiteInput => ({
  name: "한빛병원 증축 창호공사", shortName: "한빛병원", workType: "창호", region: "", clientName: "한빛건설", status: "active",
  startDate: "2026-09-01", endDate: "2027-03-31", contractAmount: 500_000_000,
  budgets: { material: 200_000_000, labor: 100_000_000, subcontract: 0, equipment: 0, overhead: 20_000_000 }, ...over,
});
const make = (over: Partial<SaveSiteInput> = {}) => {
  const r = saveSite(createSeed(), input(over), ctx);
  return { db: r.db, site: r.db.sites.find((s) => s.shortName === "한빛병원")! };
};

describe("공사 중인 현장 등록 (D-108)", () => {
  it("등록할 때 넣은 지금 공정률로 시작한다 · 범위 밖은 거절 · 단계를 넣으면 단계 값이 먼저", () => {
    expect(make({ progressPct: 55 }).site.progressPct).toBe(55);
    expect(make().site.progressPct).toBe(0);
    for (const bad of [-1, 101, Number.NaN, "50" as never]) expect(() => make({ progressPct: bad })).toThrow("입력값을 확인해주세요.");
    const st = [{ name: "골조", startDate: "2026-09-01", endDate: "2026-10-31", progressPct: 100 }, { name: "유리", startDate: "2026-11-01", endDate: "2026-12-31", progressPct: 0 }];
    expect(make({ progressPct: 5, stages: st }).site.progressPct).toBe(50);
  });

  it("이미 있는 현장을 고칠 때는 공정률을 바꾸지 않는다", () => {
    const { db, site } = make({ progressPct: 55 });
    const r = saveSite(db, input({ id: site.id, progressPct: 10 }), ctx);
    expect(r.db.sites.find((s) => s.id === site.id)!.progressPct).toBe(55);
  });

  it("아무도 넣지 않은 0%는 ‘늦음’이 아니라 ‘공정률 기록 없음’ — 넣으면 그때부터 늦음을 계산", () => {
    const { db, site } = make();
    const p = sitePlan(db, site, TODAY);
    expect(p.status).toBe("no_progress");
    const set = updateProgress(db, { siteId: site.id, progressPct: 0, stages: [] }, ctx);
    expect(sitePlan(set.db, set.db.sites.find((s) => s.id === site.id)!, TODAY).status).toBe("behind");
    const ten = updateProgress(db, { siteId: site.id, progressPct: 10, stages: [] }, ctx);
    expect(sitePlan(ten.db, ten.db.sites.find((s) => s.id === site.id)!, TODAY).status).toBe("behind");
    // 착공 직후에는 0%가 정상
    const fresh = make({ startDate: "2026-12-28" });
    expect(sitePlan(fresh.db, fresh.site, TODAY).status).toBe("on_track");
  });

  it("자료 점검·시범 운영 준비에서 공정률이 빠졌다고 알린다", () => {
    const { db, site } = make();
    expect(siteReadiness(db, site, TODAY).items.find((i) => i.key === "progress")?.status).toBe("missing");
    expect(launchReport(db, null).sites.find((s) => s.site.id === site.id)!.items.some((i) => i.key === "progress")).toBe(true);
    const ok = make({ progressPct: 40 });
    expect(siteReadiness(ok.db, ok.site, TODAY).items.some((i) => i.key === "progress")).toBe(false);
    expect(launchReport(ok.db, null).sites.find((s) => s.site.id === ok.site.id)!.items.some((i) => i.key === "progress")).toBe(false);
  });

  it("앱을 쓰기 전 노무비가 빠진 현장은 ‘노무비가 적게 든다’로 보이지 않는다", () => {
    const { db, site } = make({ progressPct: 55 });
    const cost = (date: string, amount: number, id: string): DemoDB["costEntries"][number] => ({ id, siteId: site.id, category: "labor", amount, date, forecastImpact: "within_forecast", reason: "planned" as never, note: "", source: "PC", createdBy: "u-ceo", createdAt: `${date}T09:00:00.000Z`, status: "active" });
    db.costEntries.push(cost("2026-12-20", 12_000_000, "c1"));
    const p = laborPace(db, site, TODAY);
    expect(p.level).toBe("na");
    expect(p.text).toContain("착공 뒤 110일");
    // 지난 노무비를 가져오면 다시 계산한다
    db.costEntries.push(cost("2026-09-10", 8_000_000, "c0"));
    expect(laborPace(db, site, TODAY).level).toBe("under");
    // 많이 드는 쪽은 빠진 노무비가 있어도 더 많아질 뿐이라 그대로 알린다
    const over = make({ progressPct: 20 });
    over.db.costEntries.push({ ...cost("2026-12-20", 60_000_000, "c2"), siteId: over.site.id });
    expect(laborPace(over.db, over.site, TODAY).level).toBe("over");
    expect(PACE_MISSING_DAYS).toBe(31);
  });
});
