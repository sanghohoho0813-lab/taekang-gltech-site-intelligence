/**
 * D-96 백업 알림 — 대표가 전체 자료 백업을 받으면 서버가 마지막 시각을 서버 전용 칸에 남기고(rev 올림 · 활동 이력),
 * 대표 화면 데이터에만 lastAt을 준다. 처리 대기는 현장이 있고 7일 넘게 안 받았을 때만.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dropTestDatabase, testDatabaseUrl } from "./testDb";
import { BACKUP_REMIND_DAYS, backupDue, pendingItems } from "@/lib/domain/pending";
import type { DemoDB } from "@/lib/domain/types";

process.env.DATABASE_URL = await testDatabaseUrl("d96");
const svc = await import("@/server/service");
const auth = await import("@/server/auth");
const { getDb } = await import("@/server/sql");

type Member = Awaited<ReturnType<typeof auth.memberFromToken>> & object;
const PW = "Taekang2026!";
let ceo: Member;
let manager: Member;
let field: Member;
async function loginAs(email: string) {
  const r = await auth.login(email, PW);
  if (!r.ok) throw new Error(r.error);
  return (await auth.memberFromToken(r.token))!;
}
const DB_URL = process.env.DATABASE_URL!;
afterAll(async () => {
  await (await getDb()).close();
  await dropTestDatabase(DB_URL);
});
beforeAll(async () => {
  await svc.setupCompany({ companyName: "(주)태강지엘텍", name: "대표", email: "ceo@d96.test", password: PW, withDemoData: true });
  ceo = await loginAs("ceo@d96.test");
  manager = await loginAs("manager@demo.local");
  field = await loginAs("field@demo.local");
});

describe("D-96 백업 알림 — 언제 보이나", () => {
  const db = (lastAt: string | null | undefined, sites = 1) => ({ backup: lastAt === undefined ? undefined : { lastAt }, sites: Array.from({ length: sites }, (_, i) => ({ id: `s${i}` })) }) as unknown as Pick<DemoDB, "backup" | "sites">;
  it("대표 화면(백업 정보 있음) + 현장 있음 + 한 번도 안 받음 → 보임", () => {
    expect(backupDue(db(null), "2026-12-08")).toEqual({ days: null });
  });
  it(`${BACKUP_REMIND_DAYS}일 미만이면 안 보이고, 넘으면 며칠째인지`, () => {
    // 한국 날짜 기준: 12/1 23:30(한국) = 12/1 14:30Z
    expect(backupDue(db("2026-12-01T14:30:00Z"), "2026-12-07")).toBeNull();
    expect(backupDue(db("2026-12-01T14:30:00Z"), "2026-12-08")).toEqual({ days: 7 });
    expect(backupDue(db("2026-11-01T01:00:00Z"), "2026-12-08")).toEqual({ days: 37 });
  });
  it("현장이 없으면(아직 실제 자료 없음)·대표가 아니면(백업 정보 없음) 안 보임", () => {
    expect(backupDue(db(null, 0), "2026-12-08")).toBeNull();
    expect(backupDue(db(undefined), "2026-12-08")).toBeNull();
  });
});

describe("D-96 백업 기록 — 서버", () => {
  it("처음에는 대표 화면에 ‘아직 안 함’, 본사·현장 화면에는 백업 정보 자체가 없음", async () => {
    expect((await svc.getView(ceo)).db.backup).toEqual({ lastAt: null });
    expect((await svc.getView(manager)).db.backup).toBeUndefined();
    expect((await svc.getView(field)).db.backup).toBeUndefined();
    const view = (await svc.getView(ceo)).db;
    const today = new Date().toISOString().slice(0, 10);
    expect(pendingItems(view, today, true, "ceo").find((i) => i.key === "backup")).toMatchObject({ href: "/data#backup", label: "전체 자료 백업 — 아직 한 번도 받지 않음" });
    // 시연판(live=false)에는 없음
    expect(pendingItems(view, today, false, "ceo").find((i) => i.key === "backup")).toBeUndefined();
  });

  it("백업을 받으면 시각이 남고 rev가 올라 화면이 새로 받으며, 활동 이력에 남는다 · 처리 대기에서 사라진다", async () => {
    // 파일 만들기만으로는 남지 않는다 — 내려받기가 끝까지 간 뒤(/api/export의 after)에만 기록 (D-97 점검)
    const before = await svc.currentRev(ceo.companyId);
    await svc.exportCompany(ceo);
    expect(await svc.currentRev(ceo.companyId)).toBe(before);
    expect((await svc.getView(ceo)).db.backup).toEqual({ lastAt: null });
    await svc.recordBackup(ceo);
    expect(await svc.currentRev(ceo.companyId)).toBe(before + 1);
    const { body } = await svc.exportCompany(ceo);
    const view = (await svc.getView(ceo)).db;
    expect(view.backup?.lastAt).toBeTruthy();
    expect(Date.now() - Date.parse(view.backup!.lastAt!)).toBeLessThan(60_000);
    const today = new Date().toISOString().slice(0, 10);
    expect(pendingItems(view, today, true, "ceo").find((i) => i.key === "backup")).toBeUndefined();
    expect(view.activityLogs.some((l) => l.type === "backup" && l.summary === "전체 자료 백업을 내려받았습니다" && l.by === ceo.id)).toBe(true);
    // 서버 전용 칸(마지막 백업 기록)은 백업 파일·화면 데이터에 나가지 않는다 — 칸 이름이 아니라 그 안의 값으로 확인
    const { getDb: g } = await import("@/server/sql");
    const [meta] = await (await g()).query<{ data: unknown }>(`select data from records where company_id = $1 and collection = 'serverMeta' and id = 'lastBackup'`, [ceo.companyId]);
    expect(meta).toBeTruthy();
    expect(body).not.toContain("lastBackup");
    expect(body).not.toContain("serverMeta");
    expect(JSON.stringify(view)).not.toContain("lastBackup");
  });

  it("본사관리자는 백업을 받을 수 없다 (기록도 안 바뀜)", async () => {
    const at = (await svc.getView(ceo)).db.backup?.lastAt;
    await expect(svc.exportCompany(manager)).rejects.toThrow();
    await expect(svc.recordBackup(manager)).rejects.toThrow();
    expect((await svc.getView(ceo)).db.backup?.lastAt).toBe(at);
  });
});
