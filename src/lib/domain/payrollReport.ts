/**
 * 노무비 명세서 보고서 (D-98) — 결정론적 계산, AI 아님
 * - 현장별: 인원·공수·지급액·평균 일당·주말 공수 · 출력 기준 추정과 비교 · 노무 예산 진행
 * - 날짜 대조: 명세서 그날 인원 ↔ 현장소장 ‘작업 인원(직영)’ 알림 ↔ 앱 출근(참고). 사람이 맞춰 볼 곳을 찾는 용도 — 근로 여부를 단정하지 않는다
 * - 점검(규칙 기반): 평균 일당 vs 회사 기본 일당 · 여러 현장 근무 · 주말 비중 · 직종 빈칸 · 사회보험 확인 참고 · 지난달 대비
 */
import type { DemoDB, LaborStatement, LaborStatementSite, Site } from "./types";
import { DEFAULT_SETTINGS } from "./types";
import { laborEstimate } from "./labor";
import { activeStatements, statementMonthBounds } from "./payrollApply";
import { weekdayOf } from "./payroll";

export type CrossKind = "no_record" | "no_crew" | "more_than_crew" | "less_than_crew" | "crew_only";
export const CROSS_LABEL: Record<CrossKind, string> = {
  no_record: "그날 현장 기록 없음",
  no_crew: "작업 인원 알림 없음",
  more_than_crew: "명세서가 알림보다 많음",
  less_than_crew: "명세서가 알림보다 적음",
  crew_only: "알림만 있고 지급 없음",
};

export interface CrossDay {
  d: number;
  date: string;
  /** 명세서 그날 인원 */
  statement: number;
  /** 현장소장 작업 인원(직영) 알림 합 — 그 달 직영 알림이 하나도 없으면 null */
  crew: number | null;
  /** 앱으로 출근한 사람 수 (참고 — 일용직은 대개 앱을 쓰지 않음) */
  app: number;
  flag?: CrossKind;
}

export interface CrossSite {
  hasCrew: boolean;
  days: CrossDay[];
  flags: { d: number; kind: CrossKind; text: string }[];
  /** 대조한 날 · 맞은 날 */
  compared: number;
  matched: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 명세서 현장 하나를 우리 현장 기록과 날짜별로 맞춰 본다 */
export function crossCheck(db: Pick<DemoDB, "crewChecks" | "attendance">, month: string, s: LaborStatementSite): CrossSite | null {
  if (!s.siteId) return null;
  const { to } = statementMonthBounds(month);
  const nDays = Number(to.slice(8));
  const crew = (db.crewChecks ?? []).filter((c) => c.siteId === s.siteId && c.kind === "direct" && c.workDate.startsWith(month));
  const hasCrew = crew.length > 0;
  const att = (db.attendance ?? []).filter((r) => r.siteId === s.siteId && r.workDate.startsWith(month));
  const days: CrossDay[] = [];
  const flags: CrossSite["flags"] = [];
  let compared = 0;
  let matched = 0;
  for (let d = 1; d <= nDays; d++) {
    const date = `${month}-${pad(d)}`;
    const st = s.days.find((x) => x.d === d)?.people ?? 0;
    const cr = hasCrew ? crew.filter((c) => c.workDate === date).reduce((a, c) => a + c.headcount, 0) : null;
    const app = new Set(att.filter((r) => r.workDate === date).map((r) => r.userId)).size;
    const day: CrossDay = { d, date, statement: st, crew: cr, app };
    if (cr !== null && (st > 0 || cr > 0)) {
      compared++;
      let kind: CrossKind | undefined;
      let text = "";
      if (st > 0 && cr === 0 && app === 0) [kind, text] = ["no_record", `명세서 ${st}명 — 그날 작업 인원 알림·앱 출근 기록이 모두 없습니다`];
      else if (st > 0 && cr === 0) [kind, text] = ["no_crew", `명세서 ${st}명 — 작업 인원 알림이 없습니다 (앱 출근 ${app}명)`];
      else if (st > cr) [kind, text] = ["more_than_crew", `명세서 ${st}명 > 작업 인원 알림 ${cr}명`];
      else if (st > 0 && st < cr) [kind, text] = ["less_than_crew", `명세서 ${st}명 < 작업 인원 알림 ${cr}명 (외주 인원이 섞였거나 지급이 다른 달)`];
      else if (st === 0 && cr > 0) [kind, text] = ["crew_only", `작업 인원 알림 ${cr}명인데 명세서에 그날 지급이 없습니다`];
      if (kind) {
        day.flag = kind;
        flags.push({ d, kind, text });
      } else matched++;
    }
    days.push(day);
  }
  return { hasCrew, days, flags, compared, matched };
}

export interface ReportSite {
  s: LaborStatementSite;
  site?: Site;
  avgRate: number;
  /** 직영 출력 기준 추정 (그 달 · 직영 팀 작업 인원 알림 × 팀 단가) — 직영 기록이 없으면 0 */
  estimate: number;
  /** 노무 실행예산 · 누계 노무비 (지금 기준) */
  laborBudget: number;
  laborToDate: number;
  cross: CrossSite | null;
}

export interface ReportInsight {
  tone: "ok" | "warn" | "info";
  key: string;
  text: string;
  /** 회사 기본 일당을 이 값으로 바꾸기 (원 · 1만 원 단위) */
  setRate?: number;
}

export interface StatementReport {
  st: LaborStatement;
  prev?: LaborStatement;
  sites: ReportSite[];
  avgRate: number;
  dayRate: number;
  weekendManDays: number;
  sundayManDays: number;
  /** 원가에 반영한 현장 — 명세서 전에 들어와 있던 노무비 · 더한 금액 · 지급액 */
  applied: { n: number; before: number; added: number; over: number; gross: number };
  jobs: { job: string; people: number; manDays: number; gross: number; avgRate: number }[];
  rates: { rate: number; people: number; manDays: number }[];
  insights: ReportInsight[];
  trend: { month: string; gross: number; manDays: number; people: number; avgRate: number }[];
}

const man = (n: number) => `${Math.round(n / 10_000).toLocaleString("ko-KR")}만 원`;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

export function statementReport(db: DemoDB, st: LaborStatement): StatementReport {
  const { from, to } = statementMonthBounds(st.month);
  const all = activeStatements(db);
  const prev = all.filter((x) => x.month < st.month)[0];
  const dayRate = db.settings?.laborDayRate ?? DEFAULT_SETTINGS.laborDayRate;
  const sites: ReportSite[] = st.sites.map((s) => {
    const site = s.siteId ? db.sites.find((x) => x.id === s.siteId) : undefined;
    const est = site ? laborEstimate(db, site, from, to) : undefined;
    return {
      s,
      site,
      avgRate: s.manDays > 0 ? Math.round(s.gross / s.manDays) : 0,
      // 명세서는 직영 노무비 — 외주 팀 출력은 빼고 직영 팀만 비교한다
      estimate: est ? est.teams.filter((t) => t.kind === "direct").reduce((a, t) => a + t.estimate, 0) : 0,
      laborBudget: est?.laborBudget ?? 0,
      laborToDate: est?.laborToDate ?? 0,
      cross: site ? crossCheck(db, st.month, s) : null,
    };
  });
  const avgRate = st.manDays > 0 ? Math.round(st.gross / st.manDays) : 0;
  const weekendManDays = Math.round(st.sites.reduce((a, s) => a + s.weekendManDays, 0) * 10) / 10;
  const sundayManDays = Math.round(st.sites.reduce((a, s) => a + s.sundayManDays, 0) * 10) / 10;
  const ap = st.sites.filter((s) => s.applied);
  const applied = { n: ap.length, before: ap.reduce((a, s) => a + s.applied!.before, 0), added: ap.reduce((a, s) => a + s.applied!.added, 0), over: ap.reduce((a, s) => a + s.applied!.over, 0), gross: ap.reduce((a, s) => a + s.gross, 0) };
  // 직종·단가 — 현장을 합친다 (같은 사람이 두 현장이면 두 번 셀 수 있어 ‘명·현장’)
  const jm = new Map<string, { job: string; people: number; manDays: number; gross: number }>();
  for (const s of st.sites)
    for (const j of s.jobs) {
      const cur = jm.get(j.job) ?? { job: j.job, people: 0, manDays: 0, gross: 0 };
      cur.people += j.people;
      cur.manDays += j.manDays;
      cur.gross += j.gross;
      jm.set(j.job, cur);
    }
  const jobs = [...jm.values()].map((j) => ({ ...j, manDays: Math.round(j.manDays * 10) / 10, avgRate: j.manDays > 0 ? Math.round(j.gross / j.manDays) : 0 })).sort((a, b) => b.manDays - a.manDays);
  const rm = new Map<number, { rate: number; people: number; manDays: number }>();
  for (const s of st.sites)
    for (const r of s.rates) {
      const cur = rm.get(r.rate) ?? { rate: r.rate, people: 0, manDays: 0 };
      cur.people += r.people;
      cur.manDays += r.manDays;
      rm.set(r.rate, cur);
    }
  const rates = [...rm.values()].map((r) => ({ ...r, manDays: Math.round(r.manDays * 10) / 10 })).sort((a, b) => b.rate - a.rate);

  const insights: ReportInsight[] = [];
  if (applied.n > 0) {
    const share = pct(applied.before, applied.gross);
    insights.push({
      tone: applied.added > 0 ? "warn" : "ok",
      key: "applied",
      text:
        applied.added > 0
          ? `명세서를 올리기 전 현장 ${applied.n}곳에 들어와 있던 노무비는 ${man(applied.before)} — 실제 지급액 ${man(applied.gross)}의 ${share}%였습니다. 빠져 있던 ${man(applied.added)}을 이번에 원가에 맞췄습니다.`
          : `현장 ${applied.n}곳의 노무비가 이미 명세서 지급액만큼 들어와 있었습니다 (더한 금액 없음).`,
    });
  }
  if (applied.over >= 10_000) insights.push({ tone: "warn", key: "over", text: `몇몇 현장은 들어와 있던 노무비가 명세서보다 ${man(applied.over)} 많습니다 — 현장 보고·공무 입력이 겹쳤는지 원가 목록에서 확인하세요.` });
  if (avgRate > 0) {
    const gap = (avgRate - dayRate) / dayRate;
    const to1 = Math.round(avgRate / 10_000) * 10_000;
    if (Math.abs(gap) >= 0.1 && to1 !== dayRate)
      insights.push({
        tone: "warn",
        key: "rate",
        text: `명세서 평균 일당 ${man(avgRate)} — 회사 기본 일당 ${man(dayRate)}보다 ${Math.abs(Math.round(gap * 100))}% ${gap < 0 ? "낮습니다. 출력 기준 추정이 실제보다 크게" : "높습니다. 출력 기준 추정이 실제보다 작게"} 나옵니다 (팀 단가가 없는 팀).`,
        setRate: to1,
      });
    else insights.push({ tone: "ok", key: "rate", text: `명세서 평균 일당 ${man(avgRate)} — 회사 기본 일당 ${man(dayRate)}과 비슷합니다.` });
  }
  if (st.multiSite > 0) {
    const same = st.checks.find((c) => c.key === "sameday");
    insights.push({ tone: same?.level === "warn" ? "warn" : "info", key: "multi", text: `${st.people}명 중 ${st.multiSite}명이 두 현장 이상에서 일했습니다${same ? (same.level === "warn" ? ` — ${same.label}` : " — 같은 날 겹친 곳은 없습니다") : ""}.` });
  }
  if (weekendManDays > 0) insights.push({ tone: "info", key: "weekend", text: `주말 출역 ${weekendManDays}공수 (전체의 ${pct(weekendManDays, st.manDays)}%)${sundayManDays > 0 ? ` · 그중 일요일 ${sundayManDays}공수` : ""}.` });
  if (st.quality.blankJob > 0) insights.push({ tone: "info", key: "job", text: `직종이 비어 있는 줄 ${st.quality.blankJob}개 (${pct(st.quality.blankJob, st.rows)}%) — 세무사 사무실에 직종을 채워 달라고 하면 직종별 단가 비교가 정확해집니다.` });
  if (st.quality.insuranceHint > 0)
    insights.push({ tone: "info", key: "insurance", text: `참고: 60세 미만이고 한 현장에서 8일 이상 일했는데 국민연금·건강보험 공제가 0원인 줄이 ${st.quality.insuranceHint}개 있습니다. 일용근로자 사회보험 가입 대상인지 노무사·세무사에게 확인해 보세요 (이 화면은 판단하지 않습니다).` });
  const crossed = sites.filter((x) => x.cross?.hasCrew);
  const flagDays = crossed.reduce((a, x) => a + x.cross!.flags.length, 0);
  if (crossed.length) {
    const where = crossed.length === 1 ? `${crossed[0].site?.shortName ?? crossed[0].s.name}` : `현장 ${crossed.length}곳`;
    const compared = crossed.reduce((a, x) => a + x.cross!.compared, 0);
    insights.push({
      tone: flagDays ? "warn" : "ok",
      key: "cross",
      text: flagDays
        ? `${where}의 직영 작업 인원 알림과 날짜별로 맞춰 보니 ${compared}일 중 ${flagDays}일이 다릅니다 — 아래 날짜 대조에서 그날을 확인하세요.`
        : `${where}의 직영 작업 인원 알림과 날짜별 인원이 ${compared}일 모두 맞습니다.`,
    });
  }
  if (prev) {
    const g = st.gross - prev.gross;
    insights.push({ tone: "info", key: "prev", text: `지난 명세서(${Number(prev.month.slice(5))}월)보다 지급액 ${g >= 0 ? "+" : "−"}${man(Math.abs(g))} (${g >= 0 ? "+" : "−"}${Math.abs(pct(g, prev.gross))}%) · 공수 ${prev.manDays} → ${st.manDays} · 인원 ${prev.people} → ${st.people}명.` });
  }
  const trend = [...all]
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-12)
    .map((x) => ({ month: x.month, gross: x.gross, manDays: x.manDays, people: x.people, avgRate: x.manDays > 0 ? Math.round(x.gross / x.manDays) : 0 }));
  return { st, prev, sites, avgRate, dayRate, weekendManDays, sundayManDays, applied, jobs, rates, insights, trend };
}

/** 한 현장의 달별 실제 노무비 (D-99 · 현장 상세 ‘원가’) — 쓰는 명세서 중 이 현장에 연결한 것만, 최신 달부터 */
export interface SiteStatementRow {
  month: string;
  people: number;
  manDays: number;
  gross: number;
  avgRate: number;
  weekendManDays: number;
  /** 원가에 반영했는지 · 그때 더한 금액 · 이미 더 들어와 있던 금액 */
  applied: boolean;
  added: number;
  over: number;
}
export interface SiteStatementHistory {
  rows: SiteStatementRow[];
  gross: number;
  manDays: number;
  /** 노무 실행예산 · 지금까지 들어온 노무비 (명세서로 넣은 것 포함) */
  laborBudget: number;
  laborToDate: number;
}

export function siteStatementHistory(db: Pick<DemoDB, "laborStatements" | "budgets" | "costEntries">, siteId: string): SiteStatementHistory {
  const rows: SiteStatementRow[] = [];
  for (const st of activeStatements(db)) {
    const s = st.sites.find((x) => x.siteId === siteId);
    if (!s) continue;
    rows.push({ month: st.month, people: s.people, manDays: s.manDays, gross: s.gross, avgRate: s.manDays > 0 ? Math.round(s.gross / s.manDays) : 0, weekendManDays: s.weekendManDays, applied: !!s.applied, added: s.applied?.added ?? 0, over: s.applied?.over ?? 0 });
  }
  const laborBudget = db.budgets.find((b) => b.siteId === siteId && b.category === "labor")?.amount ?? 0;
  const laborToDate = db.costEntries.filter((e) => e.siteId === siteId && e.category === "labor" && e.status === "active").reduce((a, e) => a + e.amount, 0);
  return { rows, gross: rows.reduce((a, r) => a + r.gross, 0), manDays: Math.round(rows.reduce((a, r) => a + r.manDays, 0) * 10) / 10, laborBudget, laborToDate };
}

/** 그 달 d일이 주말인지 (토·일) */
export const isWeekend = (month: string, d: number) => {
  const w = weekdayOf(month, d);
  return w === 0 || w === 6;
};

/** 현장별 집계 CSV 줄 — 개인정보 없음 */
export function statementCsvRows(r: StatementReport): (string | number)[][] {
  const head = ["달", "명세서 현장 번호", "명세서 현장", "우리 현장", "사람 수", "공수", "출역 일수", "지급액(원)", "공제(원)", "실수령액(원)", "평균 일당(원)", "주말 공수", "일요일 공수", "출력 기준 추정(원)", "명세서 전 입력(원)", "더한 노무비(원)", "명세서보다 더 들어옴(원)"];
  const rows = r.sites.map((x) => [r.st.month, x.s.code, [x.s.client, x.s.name].filter(Boolean).join(" / "), x.site?.shortName ?? "현장에 넣지 않음", x.s.people, x.s.manDays, x.s.dayCount, x.s.gross, x.s.deductTotal, x.s.net, x.avgRate, x.s.weekendManDays, x.s.sundayManDays, x.estimate, x.s.applied?.before ?? "", x.s.applied?.added ?? "", x.s.applied?.over ?? ""]);
  const total = [r.st.month, "", "합계", "", r.st.people, r.st.manDays, r.st.dayCount, r.st.gross, r.st.deductions.total, r.st.net, r.avgRate, r.weekendManDays, r.sundayManDays, "", r.applied.before, r.applied.added, r.applied.over];
  return [head, ...rows, total];
}
