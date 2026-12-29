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
import type { DemoDB, LaborPaceAck, Site } from "./types";
import { categoryBreakdown, siteFinancials } from "./calc";
import { fmtMan, todayIso } from "./format";

export const PACE_MIN_PROGRESS = 10;
export const PACE_STALE_DAYS = 31;
/** 착공 뒤 이만큼 노무비 기록이 없으면 ‘앱을 쓰기 전 노무비가 빠졌을 수 있음’으로 본다 (D-108) */
export const PACE_MISSING_DAYS = 31;
/** 이만큼 넘게 다르면 알린다: 노무 예상 총원가의 10%와 500만 원 중 큰 값 */
export const PACE_GAP_RATIO = 0.1;
export const PACE_GAP_WON = 5_000_000;

/** ‘이유 적고 그대로 두기’는 이만큼 지나면 다시 알린다 (D-101) */
export const PACE_ACK_DAYS = 31;
/** 그대로 둔 뒤 차이가 노무 예상의 5%와 500만 원 중 큰 값 넘게 더 나빠지면 그 전이라도 다시 알린다 */
export const PACE_ACK_WORSE_RATIO = 0.05;

export type PaceLevel = "over" | "under" | "ok" | "stale" | "na";

/** 이 속도대로 가면 현장 예상 이익이 어떻게 되는지 (D-101) — 다른 원가는 지금 잡힌 예상 그대로라고 보고 노무 차이만 반영 */
export interface PaceProfit {
  now: number;
  atPace: number;
  marginNow: number;
  marginAtPace: number;
}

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
  /** 이익 영향 (계약이 없는 현장은 없음) */
  profit?: PaceProfit;
  /** 지금 유효한 ‘그대로 두기’ (기간이 지났거나 더 나빠졌으면 없음) */
  ack?: LaborPaceAck & { until: string };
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

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const pct1 = (gap: number, eac: number) => (eac > 0 ? Math.round((gap / eac) * 1000) / 10 : 0);

/** 차이 ÷ 노무 예상 (%) — ‘그대로 두기’에 금액 대신 남기는 값 */
export const paceGapPct = (p: Pick<LaborPace, "gap" | "eac">) => pct1(p.gap, p.eac);

/** ‘그대로 두기’가 아직 유효한지 — 같은 방향(많이/적게)이고, 31일 안이고, 그때보다 노무 예상의 5%(최소 500만 원) 넘게 더 나빠지지 않았으면 */
export function activeAck(ack: LaborPaceAck | undefined, p: Pick<LaborPace, "level" | "gap" | "eac">, today: string): (LaborPaceAck & { until: string }) | undefined {
  if (!ack || (p.level !== "over" && p.level !== "under") || ack.level !== p.level) return undefined;
  const until = addDays(todayIso(new Date(ack.at)), PACE_ACK_DAYS);
  if (today > until) return undefined;
  const then = (ack.gapPct / 100) * p.eac;
  const worse = p.level === "over" ? p.gap - then : then - p.gap;
  if (worse >= Math.max(p.eac * PACE_ACK_WORSE_RATIO, PACE_GAP_WON)) return undefined;
  return { ...ack, until };
}

function paceProfit(db: DemoDB, siteId: string, gap: number): PaceProfit | undefined {
  if (!db.contracts.some((c) => c.siteId === siteId)) return undefined;
  const f = siteFinancials(db, siteId);
  const revenue = f.expectedProfit + f.eac;
  const atPace = f.expectedProfit - gap;
  const m = (v: number) => (revenue > 0 ? Math.round((v / revenue) * 1000) / 10 : 0);
  return { now: f.expectedProfit, atPace, marginNow: m(f.expectedProfit), marginAtPace: m(atPace) };
}

/**
 * 착공 뒤 노무비가 비어 있는 날 수 (첫 노무비까지 · 취소·반려 제외).
 * 지난 노무비를 가져왔거나 시작 전 원가로 넣은 현장은 0 — ‘9~11월 노무비 합계’처럼 한 줄로 넣어도 이미 넣은 것이다 (D-110)
 */
function missingLaborDays(db: DemoDB, site: Site): number {
  const labor = db.costEntries.filter((e) => e.siteId === site.id && e.category === "labor" && e.status === "active");
  if (!labor.length || labor.some((e) => e.importBatchId || e.source === "SEED")) return 0;
  return days(site.startDate, labor.reduce((a, e) => (e.date < a ? e.date : a), labor[0].date));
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
  const judged = (level: "over" | "under" | "ok", text: string): LaborPace => {
    const p = { ...base, level, text, profit: paceProfit(db, site.id, gap) };
    const ack = activeAck(site.laborPaceAck, p, today);
    return ack ? { ...p, ack } : p;
  };
  if (site.status !== "active") return { ...base, level: "na", text: "진행 중인 현장만 봅니다" };
  if (progress < PACE_MIN_PROGRESS) return { ...base, level: "na", text: `공정률 ${PACE_MIN_PROGRESS}% 미만 — 속도로 보기에는 이릅니다` };
  if (c.incurred <= 0) return { ...base, level: "na", text: "들어온 노무비가 아직 없습니다" };
  if (staleDays !== undefined && staleDays > PACE_STALE_DAYS)
    return { ...base, level: "stale", text: `공정률을 ${staleDays}일 동안 바꾸거나 확인하지 않았습니다 — 공정률을 최신으로 고치면 속도가 맞게 나옵니다` };
  const tol = Math.max(c.eac * PACE_GAP_RATIO, PACE_GAP_WON);
  if (gap >= tol) return judged("over", `이 속도면 완공 노무비 ${man(projected)} — 지금 잡힌 노무 예상 ${man(c.eac)}보다 ${man(gap)} 많습니다`);
  // 공사 중에 앱을 쓰기 시작하면 그 전 노무비가 없어 ‘적게 든다’나 ‘비슷하다’로 보인다 — 실제로는 많이 나가고 있을 수 있어 비교하지 않는다 (D-108 · ‘비슷하다’도 D-110)
  const quiet = missingLaborDays(db, site);
  if (quiet >= PACE_MISSING_DAYS)
    return { ...base, level: "na", text: `착공 뒤 ${quiet}일 동안의 노무비가 없습니다 — 앱을 쓰기 전 노무비가 빠졌다면 속도가 실제보다 낮게 나와 비교하지 않습니다. ‘자료 이관·점검’에서 지난 원가를 가져오면 계산합니다` };
  if (-gap >= tol) {
    return judged("under", `이 속도면 완공 노무비 ${man(projected)} — 지금 잡힌 노무 예상 ${man(c.eac)}보다 ${man(-gap)} 적습니다 (잔여예상이 넉넉하면 이익이 실제보다 작게 보입니다)`);
  }
  return judged("ok", `이 속도면 완공 노무비 ${man(projected)} — 지금 잡힌 노무 예상과 비슷합니다`);
}

/** 진행 중 현장 전체 (차이가 큰 순 · 그대로 두기로 한 현장은 같은 단계 안에서 뒤로 · 볼 수 없는 현장은 뒤로) */
export function laborPaceAll(db: DemoDB, today: string): LaborPace[] {
  const rank: Record<PaceLevel, number> = { over: 0, under: 1, stale: 2, ok: 3, na: 4 };
  return db.sites
    .filter((s) => s.status === "active")
    .map((s) => laborPace(db, s, today))
    .sort((a, b) => rank[a.level] - rank[b.level] || Number(!!a.ack) - Number(!!b.ack) || Math.abs(b.gap) - Math.abs(a.gap));
}

/** 처리 대기 (D-101) — 노무비가 공정보다 빨리 나가는데 아무도 보지 않은 현장 · 공정률이 오래돼 속도를 볼 수 없는 현장 */
export function laborPaceTodo(db: DemoDB, today: string): { over: LaborPace[]; stale: LaborPace[] } {
  const all = laborPaceAll(db, today);
  return { over: all.filter((p) => p.level === "over" && !p.ack), stale: all.filter((p) => p.level === "stale") };
}
