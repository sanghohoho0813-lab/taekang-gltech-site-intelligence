/** 저장 공간 알림 (D-121) · 최근에 생긴 것 (D-122) */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PLAN, fmtBytes, storageOutlook, type StorageUse } from "@/lib/domain/storage";
import { pendingItems } from "@/lib/domain/pending";
import { setCompanySettings } from "@/lib/data/adminCommands";
import { createSeed } from "@/lib/data/seed";
import { WHATS_NEW, whatsNew } from "@/lib/help/whatsNew";

const MB = 1024 * 1024;
const today = "2026-12-30";
const use = (x: Partial<StorageUse>): StorageUse => ({ total: 100 * MB, photos: 60 * MB, count: 500, recent: 0, since: null, ...x });

describe("저장 공간", () => {
  it("최근 90일에 쌓인 양으로 언제 찰지 센다", () => {
    const o = storageOutlook(use({ total: 200 * MB, recent: 90 * MB, since: "2026-01-01" }), "free", today);
    expect(o.perMonth).toBe(30 * MB);
    expect(o.monthsLeft).toBe(10);
    expect(o.fullMonth).toBe("2027-10");
    expect(o.level).toBe("ok");
  });
  it("쓰기 시작한 지 두 주가 안 됐으면 언제 찰지 말하지 않는다", () => {
    const o = storageOutlook(use({ recent: 50 * MB, since: "2026-12-20" }), "free", today);
    expect([o.perMonth, o.fullMonth, o.level]).toEqual([null, null, "ok"]);
  });
  it("쓴 날이 90일이 안 되면 실제로 쓴 날 수로 나눈다", () => {
    expect(storageOutlook(use({ recent: 30 * MB, since: "2026-12-01" }), "free", today).perMonth).toBe(30 * MB);
  });
  it("단계: 60% 지켜보기 · 80% 곧 참 · 95% 거의 참, 덜 찼어도 두 달 안에 차면 곧 참", () => {
    const lv = (mb: number, recent = 0) => storageOutlook(use({ total: mb * MB, recent: recent * MB, since: "2026-01-01" }), "free", today).level;
    expect([299, 300, 400, 475, 600].map((x) => lv(x))).toEqual(["ok", "watch", "soon", "over", "over"]);
    expect(lv(100, 900)).toBe("soon");
  });
  it("요금제를 고르지 않으면 무료로 보고, 유료면 8GB로 센다", () => {
    expect(storageOutlook(use({}), undefined, today)).toMatchObject({ plan: "free", assumed: true, limit: 500 * MB });
    expect(storageOutlook(use({}), "pro", today)).toMatchObject({ assumed: false, limit: PLAN.pro.limit });
  });
  it("처리 대기: 곧 차거나 거의 찼을 때만, 유료면 나오지 않는다", () => {
    const db = createSeed();
    const has = (storage?: StorageUse, dbPlan?: "free" | "pro") => pendingItems({ ...db, storage, settings: { ...db.settings!, dbPlan } }, today, true, "ceo").find((x) => x.key === "storage")?.label;
    expect(has()).toBeUndefined();
    expect(has(use({}))).toBeUndefined();
    expect(has(use({ total: 420 * MB, recent: 90 * MB, since: "2026-01-01" }))).toBe("저장 공간 84% 참 — 지금 속도면 3월쯤 가득");
    expect(has(use({ total: 490 * MB }))).toContain("98% 참 — 넘으면 앱이 멈출 수 있음");
    expect(has(use({ total: 490 * MB }), "pro")).toBeUndefined();
  });
  it("요금제 적어 두기: 다른 설정은 그대로, 엉뚱한 값은 거절", () => {
    const db = { ...createSeed(), settings: { costApproval: "review" as const, laborDayRate: 280_000, helpPhone: "02-1234-5678" } };
    const ctx = { userId: "u-ceo", role: "ceo", name: "대표", now: new Date("2026-12-30T01:00:00Z") } as unknown as Parameters<typeof setCompanySettings>[2];
    const r = setCompanySettings(db, { dbPlan: "pro" }, ctx);
    expect(r.db.settings).toEqual({ ...db.settings, dbPlan: "pro" });
    expect(setCompanySettings(r.db, { laborDayRate: 310_000 }, ctx).db.settings?.dbPlan).toBe("pro");
    expect(() => setCompanySettings(db, { dbPlan: "team" as never }, ctx)).toThrow();
  });
  it("크기 적기", () => {
    expect([500, 3 * 1024, 1.5 * MB, 420.4 * MB, 8 * 1024 * MB].map(fmtBytes)).toEqual(["1KB", "3KB", "1.5MB", "420MB", "8GB"]);
  });
});

describe("최근에 생긴 것", () => {
  const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
  it("모두 실제로 있는 화면으로 가고, 이름표(#)도 있다", () => {
    const code = files("src").filter((f) => /\.tsx$/.test(f)).map((f) => readFileSync(f, "utf8")).join("\n");
    for (const x of WHATS_NEW) {
      const [path, hash] = x.href.split("#");
      expect(existsSync(join("src/app", path, "page.tsx")), x.href).toBe(true);
      if (hash) expect(code.includes(`id="${hash}"`), x.href).toBe(true);
    }
  });
  it("새것부터, 시연판에는 실제 운영에만 있는 것이 없다", () => {
    const days = WHATS_NEW.map((x) => x.on);
    expect(days).toEqual([...days].sort().reverse());
    expect(whatsNew(false).some((x) => x.only === "live")).toBe(false);
    expect(whatsNew(true)).toHaveLength(WHATS_NEW.length);
  });
});
