/** 받아 둔 백업 파일 확인 (D-123) */
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { checkBackupFile } from "@/lib/browser/backupFiles";
import { PHOTO_BACKUP_FORMAT, photoFileName, photoMonth } from "@/lib/domain/photoBackup";
import { zipStore } from "@/lib/domain/zip";
import { createSeed } from "@/lib/data/seed";
import type { DemoDB } from "@/lib/domain/types";

const seed = createSeed();
const db: DemoDB = {
  ...seed,
  photos: ["2026-12-03", "2026-12-10", "2026-12-28", "2026-11-05"].map((d, i) => ({ id: `ph-${i}`, siteId: seed.sites[0].id, caption: `배관 ${i}`, createdAt: `${d}T03:00:00.000Z`, dataUrl: `/api/photos/ph-${i}` }) as unknown as DemoDB["photos"][number]),
};
/** 서버 exportCompany와 같은 모양 */
function backup(d: DemoDB, patch: Record<string, unknown> = {}) {
  const j = {
    format: "taekang-site-intelligence-backup",
    version: 1,
    exportedAt: "2026-12-30T01:00:00.000Z",
    members: [{ id: "u1", email: "a@b.c", role: "ceo", active: true }],
    counts: Object.fromEntries(Object.entries(d).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).length])),
    data: d,
    ...patch,
  };
  return gzipSync(JSON.stringify(j));
}
const file = (b: Uint8Array, name = "taekang_backup_20261230.json.gz") => new File([b as BlobPart], name);

describe("전체 자료 백업 확인", () => {
  it("방금 받은 파일 — 잘 열리고 빠진 기록이 없다", async () => {
    const r = await checkBackupFile(file(backup(db)), db);
    expect(r.tone).toBe("ok");
    expect(r.lines[0]).toContain(db.company.name);
    expect(r.lines[1]).toBe("지금 시스템에 있는 기록이 모두 들어 있습니다.");
  });
  it("받은 뒤 새로 생긴 기록을 종류별로 센다", async () => {
    const old = { ...db, reports: db.reports.slice(2), billings: db.billings.slice(0, -1) };
    const r = await checkBackupFile(file(backup(old)), db);
    expect(r.tone).toBe("ok");
    expect(r.lines[1]).toBe("받은 뒤 새로 생긴 기록 3건은 이 파일에 없습니다 — 기성 1 · 현장 보고 2");
  });
  it("받다가 끊긴 파일 · 한 글자 깨진 파일은 다시 받으라고 한다", async () => {
    const b = backup(db);
    const cut = await checkBackupFile(file(b.subarray(0, b.length - 500)), db);
    expect([cut.tone, cut.title]).toEqual(["err", "깨진 파일입니다. 내려받다가 끊겼을 수 있습니다 — 다시 받아 주세요."]);
    const flip = Buffer.from(b);
    flip[Math.floor(b.length / 2)] ^= 0xff;
    expect((await checkBackupFile(file(flip), db)).tone).toBe("err");
  });
  it("적힌 건수와 든 자료가 다르면 · 대표가 없으면 잘못된 파일", async () => {
    expect((await checkBackupFile(file(backup(db, { data: { ...db, costEntries: db.costEntries.slice(1) } })), db)).title).toBe("빠진 자료가 있는 파일입니다");
    expect((await checkBackupFile(file(backup(db, { members: [{ role: "manager" }] })), db)).tone).toBe("err");
    expect((await checkBackupFile(file(backup(db, { data: undefined })), db)).tone).toBe("err");
  });
  it("다른 회사 파일 · 백업이 아닌 파일", async () => {
    const other = { ...db, sites: db.sites.map((s) => ({ ...s, id: `x-${s.id}` })) };
    expect((await checkBackupFile(file(backup(other)), db)).tone).toBe("warn");
    for (const b of [Buffer.from("hello"), Buffer.from('{"a":1}'), Buffer.from("null"), Buffer.alloc(0)]) expect((await checkBackupFile(file(b), db)).tone).toBe("err");
  });
});

describe("사진 백업 확인", () => {
  const month = photoMonth(db.photos[0].createdAt);
  const inMonth = db.photos.filter((p) => photoMonth(p.createdAt) === month);
  const zip = (photos: typeof db.photos, miss = 0) => {
    const items = photos.map((p) => ({ file: photoFileName(p, "현장", "image/jpeg"), id: p.id, siteId: p.siteId, site: "현장", date: p.createdAt.slice(0, 10), caption: p.caption, mime: "image/jpeg" }));
    const parts = zipStore([
      { name: "photos.json", data: new TextEncoder().encode(JSON.stringify({ format: PHOTO_BACKUP_FORMAT, version: 1, month, exportedAt: "2026-12-30T01:00:00Z", photos: items })), date: new Date() },
      ...items.slice(miss).map((i) => ({ name: i.file, data: new TextEncoder().encode(`원본-${i.id}`), date: new Date() })),
    ]);
    return Buffer.concat(parts);
  };
  const evidence = (db.coEvidence ?? []).filter((e) => photoMonth(e.createdAt) === month).length;
  it("모두 열리는지, 그 달에 빠진 사진이 있는지", async () => {
    const all = await checkBackupFile(file(zip(inMonth), "p.zip"), { ...db, coEvidence: [] });
    expect([all.tone, all.title]).toEqual(["ok", `${month.slice(0, 4)}년 ${Number(month.slice(5))}월 사진 ${inMonth.length}장이 모두 열립니다`]);
    const less = await checkBackupFile(file(zip(inMonth.slice(1)), "p.zip"), db);
    expect(less.tone).toBe("warn");
    expect(less.lines[0]).toContain(`${1 + evidence}장은 이 파일에 없습니다`);
  });
  it("ZIP 안에서 깨지거나 빠진 사진 · 잘린 ZIP", async () => {
    expect((await checkBackupFile(file(zip(inMonth, 1), "p.zip"), db)).tone).toBe("err");
    const z = zip(inMonth);
    const at = z.indexOf(Buffer.from("원본-"));
    z[at] ^= 0xff;
    expect((await checkBackupFile(file(z, "p.zip"), db)).title).toContain("1장이 깨졌거나 없습니다");
    expect((await checkBackupFile(file(zip(inMonth).subarray(0, 300), "p.zip"), db)).tone).toBe("err");
  });
});
