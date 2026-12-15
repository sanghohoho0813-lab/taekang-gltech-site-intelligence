/**
 * 노무비 속도 (D-100) — 결정론적 계산, AI 아님.
 *
 * 들어온 직영 노무비 ÷ 전체 공정률 = 공정 1%당 노무비, × 100 = ‘이 속도면’ 완공 노무비.
 * 지금 잡힌 노무 예상 총원가(발생 + 잔여예상)와 비교해 크게 다르면 ‘노무 잔여예상 다시 잡기’를 권한다 (자동으로 바꾸지 않음).
 *
 * 한계 (화면에 그대로 적는다)
 * - 단순 비례: 공정마다 노무 강도가 달라(예: 골조 설치 구간은 노무가 많음) 실제와 다를 수 있다 — 참고용
 * - 공정률이 오래되면 노무비만 쌓여 속도가 부풀어 보인다 → 31일 넘게 공정률을 바꾸거나 확인하지 않았으면 경고하지 않는다
 * - 공정률 10% 미만은 보지 않는다 (작은 숫자로 나누면 크게 흔들림)
 */
import type { DemoDB, Site } from "./types";
import { categoryBreakdown } from "./calc";
import { fmtMan, todayIso } from "./format";

export const PACE_MIN_PROGRESS = 10;
export const PACE_STALE_DAYS = 31;
/** 이만큼 넘게 다르면 알린다: 노무 예상 총원가의 10%와 500만 원 중 큰 값 */
export const PACE_GAP_RATIO = 0.1;
export const PACE_GAP_WON = 5_000_000;

export type PaceLevel = "over" | "under" | "ok" | "stale" | "na";

export interface LaborPace {
  site: Site;
  progress: number;
  /** 공정률을 마지막으로 바꾸거나 확인한 날 (YYYY-MM-DD · 모르면 없음) */
  progressAt?: string;
  staleDays?: number;
  /** 노무 실행예산 · 들어온 노무비 · 잔여예상 · 노무 예상 총원가 */
  budget: number;
  incurred: number;
  remaining: number;
  eac: number;
  /** 공정 1%당 노무비 · 이 속도면 완공 노무비 · 차이(이 속도 − 지금 잡힌 예상) */
  perPct: number;
  projected: number;
  gap: number;
  level: PaceLevel;
  text: string;
  /** ‘잔여예상 다시 잡기’에 미리 채울 노무 잔여예상 (이 속도면 남은 노무비 · 10만 원 단위) */
  suggestRemaining: number;
}

const man = (n: number) => fmtMan(Math.round(n / 10_000) * 10_000);
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** 공정률 기준일 — 저장된 확인 시각 · 공정률이 바뀐 현장 보고 · 공정률 이력 중 가장 늦은 날 (오래된 현장은 저장된 시각이 없음) */
export function progressDate(db: Pick<DemoDB, "reports" | "activityLogs">, site: Site): string | undefined {
  const c: string[] = [];
  if (site.progressAt) c.push(todayIso(new Date(site.progressAt)));
  for (const r of db.reports) if (r.siteId === site.id && r.progress && r.status !== "voided") c.push(r.reportDate);
  for (const l of db.activityLogs ?? []) if (l.siteId === site.id && l.type === "progress") c.push(todayIso(new Date(l.at)));
  return c.sort().at(-1);
}

export function laborPace(db: DemoDB, site: Site, today: string): LaborPace {
  const c = categoryBreakdown(db, site.id).find((x) => x.category === "labor")!;
  const progress = site.progressPct;
  const progressAt = progressDate(db, site);
  const staleDays = progressAt ? Math.max(0, days(progressAt, today)) : undefined;
  const perPct = progress > 0 ? Math.round(c.incurred / progress) : 0;
  const projected = progress > 0 ? Math.round((c.incurred / progress) * 100) : 0;
  const gap = projected - c.eac;
  const base = { site, progress, progressAt, staleDays, budget: c.budget, incurred: c.incurred, remaining: c.remaining, eac: c.eac, perPct, projected, gap, suggestRemaining: Math.max(0, Math.round((projected - c.incurred) / 100_000) * 100_000) };
  if (site.status !== "active") return { ...base, level: "na", text: "진행 중인 현장만 봅니다" };
  if (progress < PACE_MIN_PROGRESS) return { ...base, level: "na", text: `공정률 ${PACE_MIN_PROGRESS}% 미만 — 속도로 보기에는 이릅니다` };
  if (c.incurred <= 0) return { ...base, level: "na", text: "들어온 노무비가 아직 없습니다" };
  if (staleDays !== undefined && staleDays > PACE_STALE_DAYS)
    return { ...base, level: "stale", text: `공정률을 ${staleDays}일 동안 바꾸거나 확인하지 않았습니다 — 공정률을 최신으로 고치면 속도가 맞게 나옵니다` };
  const tol = Math.max(c.eac * PACE_GAP_RATIO, PACE_GAP_WON);
  if (gap >= tol) return { ...base, level: "over", text: `이 속도면 완공 노무비 ${man(projected)} — 지금 잡힌 노무 예상 ${man(c.eac)}보다 ${man(gap)} 많습니다` };
  if (-gap >= tol) return { ...base, level: "under", text: `이 속도면 완공 노무비 ${man(projected)} — 지금 잡힌 노무 예상 ${man(c.eac)}보다 ${man(-gap)} 적습니다 (잔여예상이 넉넉하면 이익이 실제보다 작게 보입니다)` };
  return { ...base, level: "ok", text: `이 속도면 완공 노무비 ${man(projected)} — 지금 잡힌 노무 예상과 비슷합니다` };
}

/** 진행 중 현장 전체 (차이가 큰 순 · 볼 수 없는 현장은 뒤로) */
export function laborPaceAll(db: DemoDB, today: string): LaborPace[] {
  const rank: Record<PaceLevel, number> = { over: 0, under: 1, stale: 2, ok: 3, na: 4 };
  return db.sites
    .filter((s) => s.status === "active")
    .map((s) => laborPace(db, s, today))
    .sort((a, b) => rank[a.level] - rank[b.level] || Math.abs(b.gap) - Math.abs(a.gap));
}
