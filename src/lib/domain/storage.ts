/**
 * 저장 공간 (D-121) — 현장 사진은 모두 DB에 쌓인다. 요금제 한도를 넘으면 DB 회사(Supabase)가 요청을 막아 앱 전체가 멈출 수 있는데,
 * 그 전에 알려 주는 곳이 없었다. 지금 얼마나 찼는지와, 지금 속도면 언제 찰지를 센다. 짐작이 아니라 최근 석 달에 실제로 쌓인 양으로.
 */
import type { CompanySettings, DemoDB } from "./types";

export type DbPlan = NonNullable<CompanySettings["dbPlan"]>;
const MB = 1024 * 1024;
/** 2026-12 Supabase 요금표 기준. Pro는 넘어도 멈추지 않고 요금이 더해진다 */
export const PLAN: Record<DbPlan, { label: string; limit: number }> = {
  free: { label: "무료 (500MB)", limit: 500 * MB },
  pro: { label: "유료 Pro (8GB)", limit: 8 * 1024 * MB },
};
/** 이만큼 쌓인 날이 있어야 속도를 말한다 */
export const STORAGE_MIN_DAYS = 14;
const DAY = 86_400_000;

export type StorageUse = NonNullable<DemoDB["storage"]>;
export interface StorageOutlook {
  plan: DbPlan;
  /** 대표가 요금제를 고르지 않아 무료로 보고 센 것 */
  assumed: boolean;
  limit: number;
  /** 찬 정도 (0~) */
  ratio: number;
  /** 한 달(30일)에 쌓이는 양 — 아직 두 주가 안 됐으면 null */
  perMonth: number | null;
  /** 한도까지 남은 달 수 — 속도를 모르거나 10년 넘게 남으면 null */
  monthsLeft: number | null;
  /** 찰 것으로 보이는 달 (YYYY-MM) */
  fullMonth: string | null;
  level: "ok" | "watch" | "soon" | "over";
}

export function storageOutlook(use: StorageUse, plan: DbPlan | undefined, today: string): StorageOutlook {
  const p = plan ?? "free";
  const { limit } = PLAN[p];
  const ratio = use.total / limit;
  const t = Date.parse(`${today}T00:00:00Z`);
  // 최근 90일에 쌓인 양 ÷ 실제로 쌓인 날 수 (쓰기 시작한 지 90일이 안 됐으면 시작한 날부터)
  const days = use.since ? Math.min(90, Math.round((t - Date.parse(`${use.since}T00:00:00Z`)) / DAY) + 1) : 0;
  const perMonth = days >= STORAGE_MIN_DAYS && use.recent > 0 ? (use.recent / days) * 30 : null;
  const months = perMonth ? Math.max(0, limit - use.total) / perMonth : null;
  const monthsLeft = months !== null && months <= 120 ? months : null;
  const fullMonth = monthsLeft === null ? null : new Date(t + monthsLeft * 30 * DAY).toISOString().slice(0, 7);
  const level = ratio >= 0.95 ? "over" : ratio >= 0.8 || (monthsLeft !== null && monthsLeft <= 2) ? "soon" : ratio >= 0.6 || (monthsLeft !== null && monthsLeft <= 6) ? "watch" : "ok";
  return { plan: p, assumed: !plan, limit, ratio, perMonth, monthsLeft, fullMonth, level };
}

export function fmtBytes(n: number): string {
  if (n >= 1024 * MB) return `${(n / (1024 * MB)).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}GB`;
  if (n >= 10 * MB) return `${Math.round(n / MB).toLocaleString("ko-KR")}MB`;
  if (n >= MB) return `${(n / MB).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}MB`;
  return `${Math.max(1, Math.round(n / 1024))}KB`;
}
