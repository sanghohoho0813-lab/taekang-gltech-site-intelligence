/**
 * 받아 둔 백업 파일 확인 (D-123) — 서버가 따로 백업하지 않는 동안에는 내려받은 파일이 회사가 가진 유일한 사본이다.
 * 정말 열리는지, 우리 회사 것인지, 그 뒤로 무엇이 더 생겼는지를 본다. 비교는 모두 브라우저 안에서 하고 파일은 서버로 가지 않는다.
 */
import type { DemoDB } from "./types";
import { fmtDateTime } from "./format";
import { photoMonth } from "./photoBackup";

export interface BackupCheck {
  tone: "ok" | "warn" | "err";
  title: string;
  lines: string[];
}

const KINDS: [keyof DemoDB, string][] = [
  ["sites", "현장"],
  ["billings", "기성"],
  ["payments", "입금"],
  ["changeOrders", "변경공사"],
  ["costEntries", "원가"],
  ["reports", "현장 보고"],
  ["attendance", "출퇴근"],
  ["workOrders", "작업지시"],
  ["partnerRequests", "고객 요청"],
  ["laborStatements", "노무비 명세서"],
  ["photos", "사진 기록"],
];
const idsOf = (v: unknown) => (Array.isArray(v) ? v.map((x) => (x as { id?: unknown } | null)?.id).filter((x): x is string => typeof x === "string") : []);
const n = (v: number) => v.toLocaleString("ko-KR");

/** 전체 자료 백업(.json.gz)을 푼 내용 — 회사 백업인지는 앞에서 확인했다 */
export function checkDataBackup(j: { exportedAt?: unknown; counts?: unknown; members?: unknown; data?: unknown }, db: DemoDB): BackupCheck {
  const data = (j.data && typeof j.data === "object" ? j.data : {}) as Record<string, unknown>;
  const counts = (j.counts && typeof j.counts === "object" ? j.counts : {}) as Record<string, unknown>;
  // 파일이 스스로 적어 둔 건수와 실제로 든 건수
  const short = Object.entries(counts).filter(([k, c]) => (Array.isArray(data[k]) ? (data[k] as unknown[]).length : -1) !== c);
  const members = Array.isArray(j.members) ? (j.members as { role?: string; active?: boolean }[]) : [];
  if (short.length || !Object.keys(counts).length || !members.some((m) => m?.role === "ceo" && m.active !== false))
    return { tone: "err", title: "빠진 자료가 있는 파일입니다", lines: ["안에 적힌 건수와 실제로 든 자료가 맞지 않습니다. ‘전체 자료 내려받기’로 다시 받아 주세요."] };
  const total = Object.entries(data).reduce((a, [k, v]) => a + (k !== "users" && Array.isArray(v) ? v.length : 0), 0);
  const at = typeof j.exportedAt === "string" && Number.isFinite(Date.parse(j.exportedAt)) ? fmtDateTime(j.exportedAt) : "날짜 모름";
  const company = String((data.company as { name?: unknown } | undefined)?.name ?? "");
  const head = `${at}에 받은 ${company || "회사"} 자료 ${n(total)}건 · 사용자 ${n(members.length)}명`;
  const mine = new Set(idsOf(data.sites));
  if (db.sites.length && !db.sites.some((s) => mine.has(s.id)))
    return { tone: "warn", title: "파일은 열리지만 지금 회사 자료와 겹치는 현장이 없습니다", lines: [head, "다른 회사나 예전 시스템의 파일일 수 있습니다."] };
  const added = KINDS.map(([k, label]) => {
    const old = new Set(idsOf(data[k]));
    return { label, count: idsOf(db[k]).filter((id) => !old.has(id)).length };
  }).filter((x) => x.count);
  const sum = added.reduce((a, x) => a + x.count, 0);
  return {
    tone: "ok",
    title: "잘 열리는 백업입니다",
    lines: [head, sum ? `받은 뒤 새로 생긴 기록 ${n(sum)}건은 이 파일에 없습니다 — ${added.map((x) => `${x.label} ${n(x.count)}`).join(" · ")}` : "지금 시스템에 있는 기록이 모두 들어 있습니다.", "사진 원본은 달마다 받는 사진 백업(.zip)에 따로 있습니다."],
  };
}

/** 사진 백업(.zip)을 하나씩 풀어 본 결과 */
export function checkPhotoBackup(r: { month: string; ids: string[]; broken: number }, db: DemoDB): BackupCheck {
  const month = /^\d{4}-\d{2}$/.test(r.month) && r.month !== "0000-00" ? `${r.month.slice(0, 4)}년 ${Number(r.month.slice(5))}월` : "날짜 없는";
  const good = r.ids.length - r.broken;
  if (r.broken) return { tone: "err", title: `${month} 사진 ${n(r.ids.length)}장 가운데 ${n(r.broken)}장이 깨졌거나 없습니다`, lines: ["그 달 사진 백업을 다시 받아 주세요."] };
  const all = [...db.photos, ...(db.coEvidence ?? [])];
  const known = new Set(all.map((p) => p.id));
  if (good && !r.ids.some((id) => known.has(id))) return { tone: "warn", title: `${month} 사진 ${n(good)}장이 모두 열리지만 지금 회사 기록에 없는 사진입니다`, lines: ["다른 회사나 예전 시스템의 파일일 수 있습니다."] };
  const has = new Set(r.ids);
  const lack = all.filter((p) => photoMonth(p.createdAt) === r.month && !has.has(p.id)).length;
  return { tone: lack ? "warn" : "ok", title: `${month} 사진 ${n(good)}장이 모두 열립니다`, lines: [lack ? `그 달 사진 ${n(lack)}장은 이 파일에 없습니다(받은 뒤 올라왔거나 원본이 없는 사진) — 다시 받아 주세요.` : "그 달 사진이 빠짐없이 들어 있습니다."] };
}
