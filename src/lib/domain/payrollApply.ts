/**
 * 노무비 지급명세서 → 현장 원가 반영 계획 (D-98) — 결정론적 계산, AI 아님
 *
 * 명세서의 현장별 지급액(지급계)이 그 달 그 현장의 ‘직영 노무비’ 실제값이다.
 * 이미 들어와 있는 노무비(현장 보고·공무 입력·CSV·직접 넣은 노무 정산)를 빼고 모자란 만큼만 더한다 — 두 번 세지 않게.
 * - 직접 넣은 노무 정산(출력 기준 추정)은 명세서가 대신하므로 무효로 한다 (외주 팀 몫이 들어 있으면 그 정산은 두고 직영 몫만 뺀다)
 * - 이미 들어온 노무비가 명세서보다 많으면 빼지 않고 ‘더 들어옴’으로 알린다 (중복 입력인지 사람이 본다)
 * 화면(미리보기)과 명령(저장)이 같은 함수를 쓴다.
 */
import type { CostEntry, DemoDB, LaborStatement, LaborStatementSite } from "./types";
import { teamKey } from "./labor";

const pad = (n: number) => String(n).padStart(2, "0");
export function statementMonthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}` };
}

/** 그 달에 지금 쓰는 명세서 (취소·바꿈 아닌 것) */
export function activeStatement(db: Pick<DemoDB, "laborStatements">, month: string): LaborStatement | undefined {
  return (db.laborStatements ?? []).find((s) => s.month === month && !s.undoneAt && !s.replacedAt);
}

/** 쓰는 명세서 전체 (달 최신 순) */
export function activeStatements(db: Pick<DemoDB, "laborStatements">): LaborStatement[] {
  return (db.laborStatements ?? []).filter((s) => !s.undoneAt && !s.replacedAt).sort((a, b) => b.month.localeCompare(a.month));
}

/**
 * 올릴 차례인 명세서 달 (D-99) — 명세서를 한 번이라도 쓴 회사에서, 끝난 지난 달 명세서가 아직 없으면 그 달.
 * 처음 올린 달보다 앞선 달은 묻지 않는다 (앱을 쓰기 전 달까지 채우라고 하지 않게). 대시보드·처리 대기가 같은 계산을 쓴다.
 */
export function statementDue(db: Pick<DemoDB, "laborStatements">, today: string): string | null {
  const [y, m] = today.slice(0, 7).split("-").map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
  const first = activeStatements(db).map((x) => x.month).sort()[0];
  return first && prev >= first && !activeStatement(db, prev) ? prev : null;
}

/** 그 현장·그 달을 덮는 명세서 현장 (없으면 undefined) */
export function statementSiteFor(db: Pick<DemoDB, "laborStatements">, siteId: string, month: string): { statement: LaborStatement; site: LaborStatementSite } | undefined {
  const st = activeStatement(db, month);
  // 원가에 반영한 현장만 (연결만 하고 반영하지 않은 현장은 출력 기준 정산을 그대로 쓴다)
  const site = st?.sites.find((x) => x.siteId === siteId && !!x.applied);
  return st && site ? { statement: st, site } : undefined;
}

export interface ApplyPlanSite {
  siteId: string;
  /** 명세서 지급액 (지급계) */
  gross: number;
  /** 이미 들어와 있는 직영 노무비 (명세서 반영 전) */
  before: number;
  /** 더할 금액 · 명세서보다 더 들어와 있는 금액 */
  add: number;
  over: number;
  /** 명세서가 대신해 무효로 할 노무 정산(직접 입력) */
  voidSettles: { id: string; amount: number }[];
  /** 외주 팀 몫이 있어 두는 노무 정산 — 직영 몫만 before에 셈 */
  keptSettles: { id: string; amount: number; subShare: number }[];
  /** 이미 들어와 있는 것의 내역 */
  parts: { field: number; office: number; csv: number; pending: number; count: number };
}

const live = (e: CostEntry) => e.status === "active" || e.status === "pending";

/** 그 현장에서 출력 기록상 외주 팀인 이름들 (명세서는 직영 일용직만 담으므로 외주 팀 몫은 비교에서 뺀다) */
function subcontractTeams(db: Pick<DemoDB, "crewChecks">, siteId: string): Set<string> {
  const kinds = new Map<string, string>();
  for (const c of db.crewChecks ?? []) if (c.siteId === siteId) kinds.set(teamKey(c.team), c.kind);
  return new Set([...kinds].filter(([, k]) => k === "subcontract").map(([t]) => t));
}

/**
 * 명세서 반영 때 ‘이미 들어온 직영 노무비’로 센 원가인지 (D-103)
 * — 그 달 날짜 · 정산이 아님 · 외주 팀 몫이 아님 · 명세서를 올리기 전에 들어온 것.
 * 이런 대기 원가는 명세서가 이미 빼고 더했으므로 승인해야 맞다 (반려하면 명세서보다 적게 잡힘).
 */
export function countedByStatement(db: Pick<DemoDB, "crewChecks">, statementEntry: Pick<CostEntry, "createdAt" | "settle">, e: Pick<CostEntry, "siteId" | "category" | "date" | "createdAt" | "settle" | "team">): boolean {
  const s = statementEntry.settle;
  if (s?.basis !== "statement" || e.category !== "labor" || e.settle) return false;
  const { from, to } = statementMonthBounds(s.month);
  if (e.date < from || e.date > to || e.createdAt > statementEntry.createdAt) return false;
  return !(e.team && subcontractTeams(db, e.siteId).has(teamKey(e.team)));
}

/** 그 현장·그 달에 이미 들어와 있는 직영 노무비와 내역 (이 달 명세서로 넣은 건은 뺀다) */
export function enteredLabor(db: Pick<DemoDB, "costEntries" | "crewChecks">, siteId: string, month: string): Omit<ApplyPlanSite, "siteId" | "gross" | "add" | "over"> {
  const { from, to } = statementMonthBounds(month);
  const sub = subcontractTeams(db, siteId);
  const out: Omit<ApplyPlanSite, "siteId" | "gross" | "add" | "over"> = { before: 0, voidSettles: [], keptSettles: [], parts: { field: 0, office: 0, csv: 0, pending: 0, count: 0 } };
  for (const e of db.costEntries) {
    if (e.siteId !== siteId || e.category !== "labor" || !live(e)) continue;
    if (e.settle) {
      if (e.settle.month !== month || e.settle.basis === "statement") continue;
      const subShare = (e.settle.teams ?? []).filter((t) => sub.has(teamKey(t.team))).reduce((a, t) => a + t.amount, 0);
      if (subShare > 0) {
        out.keptSettles.push({ id: e.id, amount: e.amount, subShare });
        out.before += e.amount - subShare;
        out.parts.office += e.amount - subShare;
        out.parts.count++;
      } else out.voidSettles.push({ id: e.id, amount: e.amount });
      continue;
    }
    if (e.date < from || e.date > to) continue;
    // 외주 팀을 붙인 노무비는 명세서(직영 일용직) 밖 — 직영으로 세면 명세서가 그만큼 덜 더해 조용히 모자랐다 (D-103)
    if (e.team && sub.has(teamKey(e.team))) continue;
    out.before += e.amount;
    out.parts.count++;
    if (e.status === "pending") out.parts.pending += e.amount;
    if (e.source === "FIELD") out.parts.field += e.amount;
    else if (e.source === "CSV") out.parts.csv += e.amount;
    else out.parts.office += e.amount;
  }
  return out;
}

/** 반영 계획 — 반영하기로 한 현장(siteId·apply)만 */
export function statementApplyPlan(db: Pick<DemoDB, "costEntries" | "crewChecks">, month: string, sites: Pick<LaborStatementSite, "siteId" | "apply" | "gross">[]): ApplyPlanSite[] {
  return sites
    .filter((s) => s.siteId && s.apply)
    .map((s) => {
      const e = enteredLabor(db, s.siteId!, month);
      return { siteId: s.siteId!, gross: s.gross, ...e, add: Math.max(0, s.gross - e.before), over: Math.max(0, e.before - s.gross) };
    });
}

/** 그 달이 마감되어 있는지 (다시 열지 않은 마감) */
export function monthIsClosed(db: Pick<DemoDB, "monthCloses">, month: string): boolean {
  return (db.monthCloses ?? []).some((r) => r.month === month && !r.reopenedAt);
}

/** 지난 명세서에서 연결한 현장 번호 → 우리 현장 (최근 것 우선 · 빈 값은 현장에 넣지 않음) */
export function rememberedSiteCodes(db: Pick<DemoDB, "laborStatements">): Map<string, string> {
  const m = new Map<string, string>();
  const list = [...(db.laborStatements ?? [])].filter((s) => !s.undoneAt).sort((a, b) => b.at.localeCompare(a.at));
  // 빈 값("") = 지난번에 ‘현장에 넣지 않음’으로 둔 번호 (본사 등)
  for (const st of list) for (const s of st.sites) if (s.code && !m.has(s.code)) m.set(s.code, s.siteId ?? "");
  return m;
}
