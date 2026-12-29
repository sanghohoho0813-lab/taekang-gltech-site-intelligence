/**
 * 한 해 정리 (D-107) — 대표 보고서 ‘한 해’와 세무·실적신고 준비용 엑셀.
 * 숫자는 월 마감(monthClose)과 같은 기준: 기성 = 확정 기성의 청구일 · 입금 = 입금일 · 원가 = 공무 확인까지 끝난 것의 발생일 · 부가세 별도.
 * 열두 달을 더하면 한 해 합이 되고, 한 해 현장별을 더해도 같다 (시험: d107-year-report).
 * 앱에 들어온 기록만 센다 — 앱을 쓰기 전 달의 기록이 없으면 ‘기록이 없는 달’로 알린다 (한 해 전체인 것처럼 보이지 않게).
 */
import type { CostCategory, DemoDB, Site } from "./types";
import { COST_CATEGORIES } from "./labels";
import { siteFinancials } from "./calc";
import { closeSites, monthBounds, profitEvents, type CloseProfitEvent } from "./monthClose";
import { changesAfterClose, currentClose, firstUseDate } from "./closeRecord";
import { activeAdjustments, deductedTotal, outstandingOn, retentionOpen } from "./receivables";
import { activeStatements } from "./payrollApply";
import { defectRows, defectStats, type DefectStats } from "./defects";
import { todayIso } from "./format";

const kst = (iso: string) => todayIso(new Date(iso));
const inRange = (d: string | undefined, from: string, to: string) => !!d && d >= from && d <= to;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const prevDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export type YearMonthState =
  /** 아직 오지 않은 달 */
  | "future"
  /** 진행 중인 달 */
  | "running"
  /** 앱을 쓰기 전 달 (가져온 지난 자료만) */
  | "before"
  | "open"
  | "closed"
  | "confirmed"
  /** 앱을 쓰기 시작한 뒤인데 그 달에 일한 현장이 없음 */
  | "none";

export interface YearMonth {
  month: string;
  state: YearMonthState;
  billed: number;
  received: number;
  cost: number;
  /** 이 달 예상이익을 바꾼 금액 */
  profitNet: number;
  changeApproved: number;
  /** 기성·입금·원가 기록이 하나라도 있는지 */
  hasMoney: boolean;
  /** 마감(확인) 뒤에 바뀐 것 수 (D-110) */
  changes: number;
}

export interface YearSite {
  site: Site;
  contract: number;
  /** 그해 끝까지 승인된 변경공사 누계 */
  changeTotal: number;
  /** 계약금액 (지금 원 계약 + 그해 끝까지 승인된 변경) */
  adjusted: number;
  /** 전년도 끝까지 확정 기성 누계 */
  billedBefore: number;
  billed: number;
  billedTotal: number;
  /** 다음 해로 넘어가는 계약 (계약 − 기성 누계 · 넘게 청구했으면 0보다 작음) */
  left: number;
  received: number;
  deducted: number;
  outstandingAtEnd: number;
  retentionAtEnd: number;
  cost: Record<CostCategory, number>;
  costTotal: number;
  profitNet: number;
  /** 그해 끝 기준 예상이익 (지금 − 그 뒤 바뀐 것) */
  profitAtEnd: number;
  completedDate?: string;
  /** 그해에 움직임은 없었지만 받을 돈·남은 계약이 있어 넣은 현장 (D-110) */
  quiet?: true;
}

export interface YearClient {
  client: string;
  n: number;
  billed: number;
  /** 부가세 10% — 한 건씩 반올림해 더한 계산값 */
  vat: number;
}

export interface YearTotals {
  billed: number;
  received: number;
  cost: number;
  pending: { n: number; amount: number };
  deducted: number;
  outstandingAtEnd: number;
  retentionAtEnd: number;
  changeApproved: number;
  profitNet: number;
}

export interface YearReport {
  year: number;
  from: string;
  /** 진행 중인 해면 오늘까지 */
  to: string;
  ended: boolean;
  months: YearMonth[];
  sites: YearSite[];
  clients: YearClient[];
  totals: YearTotals;
  /** 앞 해에 기성·입금·원가가 있으면 비교용 (앱에 들어온 것만) */
  prev?: { billed: number; received: number; cost: number };
  costByCategory: { category: CostCategory; amount: number }[];
  /** 이익을 크게 바꾼 일 (금액 큰 순) */
  topEvents: (CloseProfitEvent & { site: Site })[];
  /** 노무비 지급명세서 (올린 달만) */
  statements: { month: string; gross: number; manDays: number; people: number }[];
  changeOrders: { requested: { n: number; amount: number }; approved: { n: number; amount: number }; rejected: { n: number; amount: number }; waiting: { n: number; amount: number } };
  defects: DefectStats;
  /** 믿기 전에 볼 것 — 비어 있으면 빠진 것 없음 */
  gaps: {
    /** 앱을 쓰기 전이고 기성·입금·원가가 하나도 없는 달 */
    noData: string[];
    /** 끝났는데 마감하지 않은 달 */
    open: string[];
    /** 마감(확인) 뒤에 숫자가 바뀐 달 */
    changed: string[];
    /** 그해가 지난 뒤 원 계약금액을 고친 현장 이름 */
    contractEdited: string[];
    /** 마감했는데 대표 확인 전인 달 */
    unconfirmed: string[];
    /** 노무비 명세서를 올리기 시작한 뒤 빠진 달 */
    noStatement: string[];
  };
}

/** 고를 수 있는 해 — 올해부터 기록이 있는 가장 이른 해까지 (최대 5년) */
export function yearOptions(db: Pick<DemoDB, "sites" | "billings" | "payments" | "costEntries">, today: string): number[] {
  const now = Number(today.slice(0, 4));
  let first = now;
  const see = (d?: string) => {
    const y = Number(d?.slice(0, 4));
    if (y && y < first) first = y;
  };
  for (const s of db.sites) see(s.startDate);
  for (const b of db.billings) see(b.billedDate);
  for (const p of db.payments) see(p.receivedDate);
  for (const e of db.costEntries) see(e.date);
  const out: number[] = [];
  for (let y = now; y >= first && out.length < 5; y--) out.push(y);
  return out;
}

/** 그날에 남은 돈이 있는 현장 — 미수, 또는 준공하지 않은 현장의 남은 계약 (준공한 현장의 계약 차이는 정산이 끝난 것으로 본다) */
function carriesOver(db: DemoDB, site: Site, day: string): boolean {
  if (outstandingOn(db, site.id, day) !== 0) return true;
  if (site.status === "completed") return false;
  const approved = db.changeOrders.filter((c) => c.siteId === site.id && c.status === "approved" && c.decidedAt && kst(c.decidedAt) <= day).reduce((a, c) => a + (c.approvedAmount ?? c.amount), 0);
  const billed = db.billings.filter((x) => x.siteId === site.id && x.status === "confirmed" && x.billedDate <= day).reduce((a, x) => a + x.amount, 0);
  return (db.contracts.find((c) => c.siteId === site.id)?.contractAmount ?? 0) + approved - billed > 0;
}

/** 현장 준공일 — 하자보증에 넣은 준공·인도일 (준공 처리한 현장만) */
const completedOn = (s: Site) => (s.status === "completed" ? s.warranty?.completedDate : undefined);

export function yearReport(db: DemoDB, year: number, today = todayIso()): YearReport {
  const from = `${year}-01-01`;
  const last = `${year}-12-31`;
  const to = last < today ? last : today;
  const ended = last < today;
  // 그해에 움직인 현장 + 움직임은 없었지만 그해 끝에 받을 돈이나 남은 계약(보류 현장)이 있는 현장 — 준공한 뒤 못 받은 돈이 다음 해 ‘미수’에서 사라지던 문제 (D-110)
  const moved = new Set(closeSites(db, from, to).map((s) => s.id));
  const yearSites = db.sites.filter((s) => moved.has(s.id) || (s.startDate <= to && carriesOver(db, s, to)));
  const ids = new Set(yearSites.map((s) => s.id));
  const started = firstUseDate(db) ?? today;

  const bills = db.billings.filter((x) => ids.has(x.siteId) && x.status === "confirmed");
  const pays = db.payments.filter((x) => ids.has(x.siteId));
  const costs = db.costEntries.filter((e) => ids.has(e.siteId) && inRange(e.date, from, to));
  const activeCosts = costs.filter((e) => e.status === "active");
  const approvedCos = db.changeOrders.filter((c) => ids.has(c.siteId) && c.status === "approved" && c.decidedAt);
  const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
  const coAmount = (c: (typeof db.changeOrders)[number]) => c.approvedAmount ?? c.amount;

  const events = yearSites.flatMap((site) => profitEvents(db, site.id, from, to).map((e) => ({ ...e, site })));

  // ── 현장별 ──
  const sites: YearSite[] = yearSites.map((site) => {
    const f = siteFinancials(db, site.id);
    const mine = bills.filter((x) => x.siteId === site.id);
    const billedBefore = sum(mine.filter((x) => x.billedDate < from), (x) => x.amount);
    const billed = sum(mine.filter((x) => inRange(x.billedDate, from, to)), (x) => x.amount);
    const recv = pays.filter((x) => x.siteId === site.id);
    const receivedToEnd = sum(recv.filter((x) => x.receivedDate <= to), (x) => x.amount);
    const changeTotal = sum(approvedCos.filter((c) => c.siteId === site.id && kst(c.decidedAt!) <= to), coAmount);
    const adjusted = f.contractAmount + changeTotal;
    const billedTotal = billedBefore + billed;
    const outstandingAtEnd = billedTotal - receivedToEnd - deductedTotal(db, site.id, to);
    const mineCosts = activeCosts.filter((e) => e.siteId === site.id);
    const cost = Object.fromEntries(COST_CATEGORIES.map((c) => [c, sum(mineCosts.filter((e) => e.category === c), (e) => e.amount)])) as Record<CostCategory, number>;
    const after = to < today ? sum(profitEvents(db, site.id, nextDay(to), today), (e) => e.amount) : 0;
    return {
      site,
      contract: f.contractAmount,
      changeTotal,
      adjusted,
      billedBefore,
      billed,
      billedTotal,
      left: adjusted - billedTotal,
      received: sum(recv.filter((x) => inRange(x.receivedDate, from, to)), (x) => x.amount),
      deducted: sum(activeAdjustments(db, site.id).filter((a) => a.kind === "deduction" && inRange(a.date, from, to)), (a) => a.amount),
      outstandingAtEnd,
      // 유보금은 미수 안의 돈 — 미수보다 클 수 없다 (월 마감과 같은 규칙 · D-89)
      retentionAtEnd: Math.min(Math.max(0, outstandingAtEnd), retentionOpen(db, site.id, to)),
      cost,
      costTotal: sum(COST_CATEGORIES, (c) => cost[c]),
      profitNet: sum(events.filter((e) => e.site.id === site.id), (e) => e.amount),
      profitAtEnd: f.expectedProfit - after,
      ...(moved.has(site.id) ? {} : { quiet: true }),
      completedDate: completedOn(site),
    };
  });

  // ── 달마다 ──
  const months: YearMonth[] = Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    const b = monthBounds(month);
    if (b.from > today) return { month, state: "future", billed: 0, received: 0, cost: 0, profitNet: 0, changeApproved: 0, hasMoney: false, changes: 0 };
    const mTo = b.to < today ? b.to : today;
    const mBills = bills.filter((x) => inRange(x.billedDate, b.from, mTo));
    const mPays = pays.filter((x) => inRange(x.receivedDate, b.from, mTo));
    const mCosts = activeCosts.filter((e) => inRange(e.date, b.from, mTo));
    const rec = currentClose(db, month);
    // 앱을 쓰기 전 달은 등록된 현장이 없어도 ‘일한 현장 없음’이라고 하지 않는다 — 앱 전에 끝나 등록하지 않은 공사가 있을 수 있다 (D-110)
    const state: YearMonthState = b.to >= today ? "running" : rec ? (rec.confirmedAt ? "confirmed" : "closed") : b.to < started ? "before" : !closeSites(db, b.from, b.to).length ? "none" : "open";
    return {
      month,
      state,
      billed: sum(mBills, (x) => x.amount),
      received: sum(mPays, (x) => x.amount),
      cost: sum(mCosts, (e) => e.amount),
      profitNet: sum(events.filter((e) => inRange(e.date, b.from, mTo)), (e) => e.amount),
      changeApproved: sum(approvedCos.filter((c) => inRange(kst(c.decidedAt!), b.from, mTo)), coAmount),
      hasMoney: mBills.length + mPays.length + mCosts.length > 0,
      changes: rec && b.to < today ? changesAfterClose(db, rec, today).count : 0,
    };
  });

  // ── 거래처별 (매출처별 세금계산서 합계표와 맞춰 보기) ──
  const byClient = new Map<string, YearClient>();
  for (const x of bills.filter((b) => inRange(b.billedDate, from, to))) {
    const client = (db.sites.find((s) => s.id === x.siteId)?.clientName ?? "").trim() || "거래처 미입력";
    const row = byClient.get(client) ?? { client, n: 0, billed: 0, vat: 0 };
    row.n += 1;
    row.billed += x.amount;
    row.vat += Math.round(x.amount / 10);
    byClient.set(client, row);
  }

  const pend = costs.filter((e) => e.status === "pending");
  const total = (f: (s: YearSite) => number) => sum(sites, f);
  const totals: YearTotals = {
    billed: total((s) => s.billed),
    received: total((s) => s.received),
    cost: total((s) => s.costTotal),
    pending: { n: pend.length, amount: sum(pend, (e) => e.amount) },
    deducted: total((s) => s.deducted),
    outstandingAtEnd: total((s) => s.outstandingAtEnd),
    retentionAtEnd: total((s) => s.retentionAtEnd),
    changeApproved: sum(months, (m) => m.changeApproved),
    profitNet: sum(events, (e) => e.amount),
  };

  // ── 앞 해 (앱에 들어온 것만) ──
  const pFrom = `${year - 1}-01-01`;
  const pTo = prevDay(from);
  const prev = {
    billed: sum(db.billings.filter((x) => x.status === "confirmed" && inRange(x.billedDate, pFrom, pTo)), (x) => x.amount),
    received: sum(db.payments.filter((x) => inRange(x.receivedDate, pFrom, pTo)), (x) => x.amount),
    cost: sum(db.costEntries.filter((e) => e.status === "active" && inRange(e.date, pFrom, pTo)), (e) => e.amount),
  };

  // ── 변경공사 · 하자 · 명세서 ──
  const count = (xs: typeof db.changeOrders, f: (c: (typeof db.changeOrders)[number]) => number) => ({ n: xs.length, amount: sum(xs, f) });
  const cos = db.changeOrders.filter((c) => ids.has(c.siteId));
  const statements = activeStatements(db)
    .filter((s) => s.month.startsWith(`${year}-`))
    .map((s) => ({ month: s.month, gross: s.gross, manDays: s.manDays, people: s.people }))
    .sort((a, b) => a.month.localeCompare(b.month));
  const firstStatement = activeStatements(db).map((s) => s.month).sort()[0];
  const endedMonths = months.filter((m) => m.state !== "future" && m.state !== "running" && m.state !== "none");

  return {
    year,
    from,
    to,
    ended,
    months,
    sites,
    clients: [...byClient.values()].sort((a, b) => b.billed - a.billed),
    totals,
    ...(prev.billed || prev.received || prev.cost ? { prev } : {}),
    costByCategory: COST_CATEGORIES.map((category) => ({ category, amount: total((s) => s.cost[category]) })).filter((x) => x.amount),
    topEvents: [...events].filter((e) => e.amount).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.date.localeCompare(b.date)).slice(0, 6),
    statements,
    changeOrders: {
      requested: count(cos.filter((c) => inRange(kst(c.requestedAt), from, to)), (c) => c.amount),
      approved: count(approvedCos.filter((c) => inRange(kst(c.decidedAt!), from, to)), coAmount),
      rejected: count(cos.filter((c) => c.status === "rejected" && !!c.decidedAt && inRange(kst(c.decidedAt), from, to)), (c) => c.amount),
      // 그해 끝(진행 중이면 오늘)에 아직 결정 전
      waiting: count(cos.filter((c) => kst(c.requestedAt) <= to && (!c.decidedAt || kst(c.decidedAt) > to)), (c) => c.amount),
    },
    defects: defectStats(defectRows(db, today).filter((r) => inRange(r.receivedDate, from, to))),
    gaps: {
      noData: endedMonths.filter((m) => m.state === "before" && !m.hasMoney).map((m) => m.month),
      open: endedMonths.filter((m) => m.state === "open").map((m) => m.month),
      changed: endedMonths.filter((m) => m.changes > 0).map((m) => m.month),
      contractEdited: ended ? contractEditedAfter(db, ids, to) : [],
      unconfirmed: endedMonths.filter((m) => m.state === "closed").map((m) => m.month),
      noStatement: firstStatement ? endedMonths.filter((m) => m.month >= firstStatement && !statements.some((s) => s.month === m.month)).map((m) => m.month) : [],
    },
  };
}

/** 그해가 지난 뒤 원 계약금액을 고친 현장 — 앱은 예전 계약금액을 따로 두지 않아, 그해 표에 고친 뒤 금액이 나온다 (D-110) */
function contractEditedAfter(db: DemoDB, ids: Set<string>, to: string): string[] {
  const hit = new Set((db.profitAdjustments ?? []).filter((a) => ids.has(a.siteId) && kst(a.at) > to && a.text.startsWith("원 계약 변경")).map((a) => a.siteId));
  return db.sites.filter((s) => hit.has(s.id)).map((s) => s.shortName || s.name);
}

/** ‘1~10월, 12월’처럼 이어진 달을 묶어 적는다 */
export function monthRanges(months: string[]): string {
  const ns = months.map((m) => Number(m.slice(5, 7))).sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < ns.length; ) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
    out.push(j > i ? `${ns[i]}~${ns[j]}월` : `${ns[i]}월`);
    i = j + 1;
  }
  return out.join(", ");
}
