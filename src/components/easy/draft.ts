/** 쓰다 만 보고 — 이 휴대폰에만 남는다 (사진 제외). 보고 화면과 첫 화면이 함께 쓴다 */
import type { CostCategory, CostReason } from "@/lib/domain/types";

export type EasyMode = "full" | "photo" | "cost";
export type Impact = "additional" | "within_forecast" | "unknown";

export interface EasyCost {
  key: string;
  category: CostCategory;
  /** 만원 단위 */
  amountMan: number;
  /** 인건비를 사람 수 × 일 수로 계산 */
  byPeople: boolean;
  people: number;
  days: number;
  /** 1인 하루 일당 (원) */
  dayRate: number;
  impact: Impact | "";
  /** 어느 팀 몫 (D-81 · 인건비·외주비) — 비우면 모름·여러 팀 */
  team?: string;
  /** 왜 들었나 — 비용마다 (D-126) */
  reason?: CostReason;
}

export type StepId = "site" | "work" | "progress" | "photo" | "issue" | "cost" | "cost-cat" | "cost-team" | "cost-amt" | "cost-kind" | "cost-reason" | "cost-list" | "confirm";

export interface Draft {
  siteId: string;
  reportDate: string;
  work: string[];
  workText: string;
  progress: number | null;
  /** 공정 단계별 새 진척 (단계 id → %) — 오늘 작업한 단계만 */
  stages?: Record<string, number>;
  /** 관련 본사 작업지시 */
  workOrderId?: string;
  issueYes: boolean | null;
  issueChips: string[];
  issueText: string;
  costYes: boolean | null;
  costs: EasyCost[];
  /** 예전 화면이 보고에 하나만 두던 이유 — 비용에 이유가 없을 때만 쓴다 */
  reason: CostReason | "";
  /** 어느 질문까지 왔나 (D-126) — 이어 쓸 때 묻지 않은 것을 ‘없음’으로 보내지 않게 */
  at?: StepId;
}

/** 적다 만 비용 — ‘예산에 들어 있던 돈인가요?’까지 답하지 않은 것. 처음 값(1명 × 1일)을 현장이 적은 것처럼 보내지 않는다 (D-126) */
export const halfCost = (d: Draft): EasyCost | undefined => d.costs.find((c) => c.impact === "");

/** 사람마다 따로. 휴대폰을 함께 쓰는 곳에서 남의 보고가 내 것으로 뜨지 않게 (D-125) */
export const draftKey = (userId: string, siteId: string, mode: EasyMode) => `tk-site-intel:easy-draft:${userId}:${siteId}:${mode}`;

export const hasContent = (d: Draft) => d.work.length > 0 || !!d.workText.trim() || d.issueYes !== null || d.costs.length > 0 || d.progress !== null;

export function readDraft(userId: string, siteId: string, mode: EasyMode): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(userId, siteId, mode));
    const d = raw ? (JSON.parse(raw) as Draft) : null;
    return d && hasContent(d) ? d : null;
  } catch {
    return null;
  }
}

/** 내 현장에 쓰다 만 보고가 있나 (첫 화면 안내) */
export function openDraft(userId: string, siteIds: string[]): { siteId: string; mode: EasyMode } | null {
  for (const siteId of siteIds) for (const mode of ["full", "cost"] as const) if (readDraft(userId, siteId, mode)) return { siteId, mode };
  return null;
}

/** 이 현장·이 보고에서 묻는 순서 */
export function flowOrder(mode: EasyMode, needSite: boolean, withCost: boolean, withProgress = true): StepId[] {
  const head: StepId[] = needSite ? ["site"] : [];
  const cost: StepId[] = ["cost-cat", "cost-team", "cost-amt", "cost-kind", "cost-reason", "cost-list"];
  if (mode === "photo") return [...head, "photo", "confirm"];
  if (mode === "cost") return [...head, ...cost, "confirm"];
  return [...head, "work", ...(withProgress ? (["progress"] as StepId[]) : []), "photo", "issue", "cost", ...(withCost ? cost : []), "confirm"];
}

export function firstStep(mode: EasyMode, needSite: boolean): StepId {
  if (needSite) return "site";
  return mode === "photo" ? "photo" : mode === "cost" ? "cost-cat" : "work";
}

/**
 * 이어 쓸 때 지나온 질문들 (마지막이 지금 볼 질문). 확인 화면까지 갔던 보고만 확인 화면으로 —
 * 작업만 고르고 멈춘 보고가 묻지도 않은 사진·문제·비용을 ‘없음’으로 보내던 문제 (D-126).
 */
export function resumeStack(d: Draft, mode: EasyMode, withProgress: boolean): StepId[] {
  const first = firstStep(mode, false);
  // 적다 만 비용이 있으면 그 비용의 금액부터 다시 묻는다 (확인 화면에서 하나 더 넣다가 멈춘 것도)
  if (halfCost(d)) {
    const ask: StepId = d.at === "cost-team" ? "cost-team" : "cost-amt";
    if (d.at === "confirm") return [first, "confirm", ask];
    const upTo = mode === "cost" ? [first] : flowOrder(mode, false, false, withProgress).slice(0, -1);
    return d.costs.length > 1 ? [...upTo, "cost-list", ask] : [...upTo, ask];
  }
  if (d.at === "confirm") return [first, "confirm"];
  // 비용을 적다가 멈췄으면 넣은 비용 목록부터 (없으면 ‘비용이 있었나요?’부터)
  const at: StepId = d.at?.startsWith("cost-") ? (d.costs.length ? "cost-list" : mode === "cost" ? "cost-cat" : "cost") : (d.at ?? first);
  const order = flowOrder(mode, false, false, withProgress);
  if (at === "cost-list") return mode === "cost" ? [first, at] : [...order.slice(0, order.indexOf("cost") + 1), at];
  const i = order.indexOf(at);
  return i < 0 ? [first] : order.slice(0, i + 1);
}
