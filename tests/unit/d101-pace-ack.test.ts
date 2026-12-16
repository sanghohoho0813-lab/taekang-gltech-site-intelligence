/** D-101 노무비 속도 → 이익 영향 · 처리 대기 · 이유 적고 그대로 두기(31일 · 더 나빠지면 다시) · 현장 직원·발주처에게 안 보냄 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { setLaborPaceAck, updateForecast } from "@/lib/data/adminCommands";
import { CommandError } from "@/lib/data/commands";
import { categoryBreakdown, siteFinancials } from "@/lib/domain/calc";
import { activeAck, laborPace, laborPaceTodo, PACE_ACK_DAYS } from "@/lib/domain/laborPace";
import { pendingItems } from "@/lib/domain/pending";
import { hqBrief } from "@/lib/domain/brief";
import { viewFor } from "@/server/authz";
import type { Member } from "@/server/auth";
import type { CostCategory, DemoDB } from "@/lib/domain/types";

const NOW = new Date("2026-11-04T03:00:00Z");
const TODAY = "2026-11-04";
const ctx = (userId: string, now = NOW) => ({ userId, now });
const site = (db: DemoDB, id: string) => db.sites.find((s) => s.id === id)!;
const remainingOf = (db: DemoDB, id: string) => Object.fromEntries(categoryBreakdown(db, id).map((x) => [x.category, x.remaining])) as Record<CostCategory, number>;
const member = (id: string, role: Member["role"], extra: Partial<Member> = {}): Member => ({ id, companyId: "c1", email: `${id}@t.test`, name: id, title: "", role, siteIds: [], partnerSiteIds: [], active: true, mustChangePassword: false, ...extra });

describe("D-101 이익 영향", () => {
  it("이 속도대로라면 예상 이익 = 지금 예상 이익 − 노무 차이 · 이익률도 같은 매출 기준", () => {
    const db = createSeed(NOW);
    const c = laborPace(db, site(db, "site-c"), TODAY);
    const f = siteFinancials(db, "site-c");
    const revenue = f.expectedProfit + f.eac;
    expect(c.profit).toEqual({
      now: f.expectedProfit,
      atPace: f.expectedProfit - c.gap,
      marginNow: Math.round((f.expectedProfit / revenue) * 1000) / 10,
      marginAtPace: Math.round(((f.expectedProfit - c.gap) / revenue) * 1000) / 10,
    });
    expect(c.profit!.atPace).toBeLessThan(c.profit!.now);
    // 계약이 없는 현장은 이익 영향 없음 (오류 없이)
    const noContract: DemoDB = { ...db, contracts: db.contracts.filter((x) => x.siteId !== "site-c") };
    expect(laborPace(noContract, site(noContract, "site-c"), TODAY).profit).toBeUndefined();
  });
});

describe("D-101 처리 대기 · 그대로 두기", () => {
  it("노무비가 빨리 나가는 현장은 처리 대기 → 이유 적고 그대로 두면 빠짐 · 금액 없이 비율만 남김 · 이력 · 아침 알림에는 없음", () => {
    const db = createSeed(NOW);
    const item = pendingItems(db, TODAY, false, "ceo").find((p) => p.key === "pace")!;
    expect(item).toMatchObject({ n: 1, href: "/sites/site-c?tab=cost" });
    expect(pendingItems(db, TODAY, false, "field").find((p) => p.key === "pace")).toBeUndefined();
    expect(hqBrief(db, TODAY, false).lines.some((l) => l.key === "pace")).toBe(false);

    // 이유는 2자 이상
    expect(() => setLaborPaceAck(db, { siteId: "site-c", note: " " }, ctx("u-manager"))).toThrow(CommandError);
    const c = laborPace(db, site(db, "site-c"), TODAY);
    const r = setLaborPaceAck(db, { siteId: "site-c", note: "앞 공정에 사람이 몰리는 구간" }, ctx("u-manager"));
    const ack = site(r.db, "site-c").laborPaceAck!;
    expect(ack).toEqual({ at: NOW.toISOString(), by: "u-manager", note: "앞 공정에 사람이 몰리는 구간", level: "over", gapPct: Math.round((c.gap / c.eac) * 1000) / 10 });
    expect(JSON.stringify(ack)).not.toMatch(/\d{6,}/); // 금액 없음
    expect(r.db.activityLogs[0].summary).toBe(`C현장 노무비 속도 알림 ${PACE_ACK_DAYS}일 그대로 두기 — 앞 공정에 사람이 몰리는 구간`);
    const after = laborPace(r.db, site(r.db, "site-c"), TODAY);
    expect(after.level).toBe("over"); // 판단은 그대로, 알림만 멈춤
    expect(after.ack?.until).toBe("2026-12-05");
    expect(pendingItems(r.db, TODAY, false, "ceo").find((p) => p.key === "pace")).toBeUndefined();
    // 잔여예상·이익은 바뀌지 않음
    expect(siteFinancials(r.db, "site-c").expectedProfit).toBe(siteFinancials(db, "site-c").expectedProfit);

    // 다시 알리기
    const back = setLaborPaceAck(r.db, { siteId: "site-c", clear: true }, ctx("u-ceo"));
    expect(site(back.db, "site-c").laborPaceAck).toBeUndefined();
    expect(back.db.activityLogs[0].summary).toBe("C현장 노무비 속도 — 다시 알리기");
    expect(pendingItems(back.db, TODAY, false, "ceo").find((p) => p.key === "pace")?.n).toBe(1);
    expect(() => setLaborPaceAck(back.db, { siteId: "site-c", clear: true }, ctx("u-ceo"))).toThrow(CommandError);
  });

  it("31일이 지나거나 차이가 노무 예상의 5%(최소 500만) 넘게 더 나빠지면 다시 알림 · 조금 나빠지면 그대로", () => {
    const db = createSeed(NOW);
    const r = setLaborPaceAck(db, { siteId: "site-c", note: "외주 전환 예정" }, ctx("u-manager"));
    const c = laborPace(r.db, site(r.db, "site-c"), TODAY);
    const ack = site(r.db, "site-c").laborPaceAck;
    expect(activeAck(ack, c, "2026-12-05")).toBeDefined();
    expect(activeAck(ack, c, "2026-12-06")).toBeUndefined();
    const step = Math.max(c.eac * 0.05, 5_000_000);
    expect(activeAck(ack, { ...c, gap: c.gap + step - 200_000 }, TODAY)).toBeDefined();
    expect(activeAck(ack, { ...c, gap: c.gap + step + 200_000 }, TODAY)).toBeUndefined();
    // 좋아지는 쪽은 그대로 (더 좋아져 ‘비슷함’이 되면 그대로 두기는 의미 없음)
    expect(activeAck(ack, { ...c, gap: c.gap - step * 2 }, TODAY)).toBeDefined();
    expect(activeAck(ack, { ...c, level: "ok" }, TODAY)).toBeUndefined();
    // 실제로 노무비가 더 들어와 더 나빠지면 처리 대기에 다시
    const worse: DemoDB = structuredClone(r.db);
    const base = worse.costEntries.find((e) => e.siteId === "site-c" && e.category === "labor" && e.status === "active")!;
    worse.costEntries.push({ ...base, id: "ce-d101-more", amount: 30_000_000, forecastImpact: "additional" } as DemoDB["costEntries"][number]);
    expect(laborPace(worse, site(worse, "site-c"), TODAY).ack).toBeUndefined();
    expect(laborPaceTodo(worse, TODAY).over.map((p) => p.site.id)).toEqual(["site-c"]);
  });

  it("노무 잔여예상을 다시 잡으면 그대로 두기는 끝 · 다른 항목만 고치면 그대로 · 알림이 없으면 그대로 둘 수 없음", () => {
    const db = createSeed(NOW);
    const r = setLaborPaceAck(db, { siteId: "site-c", note: "외주 전환 예정" }, ctx("u-manager"));
    const rem = remainingOf(r.db, "site-c");
    const other = updateForecast(r.db, { siteId: "site-c", remaining: { ...rem, equipment: rem.equipment + 1_000_000 }, note: "장비 추가" }, ctx("u-manager"));
    expect(site(other.db, "site-c").laborPaceAck).toBeDefined();
    const lab = updateForecast(other.db, { siteId: "site-c", remaining: { ...rem, labor: laborPace(db, site(db, "site-c"), TODAY).suggestRemaining }, note: "노무비 속도 기준" }, ctx("u-manager"));
    expect(site(lab.db, "site-c").laborPaceAck).toBeUndefined();
    expect(laborPace(lab.db, site(lab.db, "site-c"), TODAY).level).toBe("ok");
    expect(() => setLaborPaceAck(lab.db, { siteId: "site-c", note: "그냥" }, ctx("u-manager"))).toThrow("지금은 그대로 둘 노무비 속도 알림이 없습니다");
  });

  it("공정률이 한 달 넘게 그대로인 현장은 ‘공정률 확인’ 처리 대기 (현장이 여럿이면 투입·인건비 표로)", () => {
    const db = createSeed(NOW);
    site(db, "site-c").progressAt = "2026-09-20T01:00:00.000Z";
    site(db, "site-a").progressAt = "2026-09-01T01:00:00.000Z";
    db.reports = db.reports.filter((r) => !(r.siteId === "site-a" && r.progress));
    db.activityLogs = db.activityLogs.filter((l) => !(l.siteId === "site-a" && l.type === "progress"));
    const items = pendingItems(db, TODAY, false, "manager");
    expect(items.find((p) => p.key === "pace")).toBeUndefined();
    expect(items.find((p) => p.key === "pace-stale")).toMatchObject({ n: 2, href: "/labor#labor-pace" });
  });

  it("그대로 두기 메모·비율은 현장 직원·발주처 화면 자료에 없다", () => {
    const db = createSeed(NOW);
    site(db, "site-a").laborPaceAck = { at: NOW.toISOString(), by: "u-manager", note: "본사 판단 메모", level: "over", gapPct: 12.3 };
    for (const m of [member("u-field", "field"), member("u-partner", "partner", { partnerSiteIds: ["site-a"] })]) {
      const v = viewFor(m, db, NOW);
      const a = v.sites.find((s) => s.id === "site-a");
      expect(a, m.role).toBeDefined();
      expect(a!.laborPaceAck, m.role).toBeUndefined();
      expect(JSON.stringify(v)).not.toContain("본사 판단 메모");
    }
    expect(viewFor(member("u-manager", "manager"), db, NOW).sites.find((s) => s.id === "site-a")!.laborPaceAck?.note).toBe("본사 판단 메모");
  });
});
