/**
 * 본사 처리 대기 목록 (대시보드 ‘처리 대기’와 아침 알림이 같은 계산을 쓴다 · D-72)
 * 계약 모듈 05: 보고 미처리·근태 예외·작업지시 지연·인건비 불일치·고객 요청
 */
import { collectDue } from "./collections";
import type { DemoDB } from "./types";
import { laborAttentionCount } from "./labor";
import { shiftDate } from "./attendance";
import { readinessAll } from "./readiness";
import { defectTodoCount } from "./defects";
import { warrantyStatus, WARRANTY_SOON_DAYS } from "./warranty";
import { closeStatuses } from "./closeRecord";
import { coAttentionCount } from "./changeOrders";
import { moneyIntegrity } from "./integrity";
import { storageOutlook } from "./storage";
import { todayIso } from "./format";
import { statementDue } from "./payrollApply";
import { laborPaceTodo } from "./laborPace";

/** 전체 자료 백업 알림 간격 (D-96) — 데이터베이스 자동 백업 요금제를 쓰기 전까지는 회사가 직접 받아 둔 파일이 유일한 사본 */
export const BACKUP_REMIND_DAYS = 7;

/** 대표 처리 대기 ‘전체 자료 백업’ — 실제 자료(현장)가 있고 마지막 백업이 없거나 7일 넘었을 때만 (D-96) */
export function backupDue(db: Pick<DemoDB, "backup" | "sites">, today: string): { days: number | null } | null {
  if (!db.backup || !db.sites.length) return null;
  if (!db.backup.lastAt) return { days: null };
  const last = todayIso(new Date(db.backup.lastAt));
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${last}T00:00:00Z`)) / 86_400_000);
  return days >= BACKUP_REMIND_DAYS ? { days } : null;
}

export type PendingKey = "collect" | "signup" | "backup" | "storage" | "payroll" | "fix" | "report" | "wo-done" | "wo-late" | "partner" | "defect" | "warranty" | "labor" | "feedback" | "ready" | "cost" | "close" | "close-confirm" | "close-change" | "co" | "integrity" | "pace" | "pace-stale";
export interface PendingItem {
  key: PendingKey;
  label: string;
  n: number;
  href: string;
}

/**
 * 보이는 순서 (D-110) — 오늘 사람이 기다리는 일을 앞에, 달마다·주마다 하는 일은 뒤에.
 * 휴대폰은 앞의 4가지만 펼쳐 보여, 연초처럼 백업·마감·명세서가 겹치면 기한 지난 작업지시와 고객 요청이 접힌 곳에 숨던 문제.
 */
const ORDER: PendingKey[] = ["integrity", "signup", "wo-late", "defect", "partner", "collect", "fix", "cost", "report", "wo-done", "co", "close-change", "close", "close-confirm", "payroll", "labor", "pace", "pace-stale", "storage", "backup", "warranty", "feedback", "ready"];
const rank = (k: PendingKey) => (ORDER.includes(k) ? ORDER.indexOf(k) : ORDER.length);

/**
 * role: 대표 확인 대기는 대표 화면에만 (공무 합계를 부풀리지 않게 · D-82 점검). 없으면(아침 알림 등) 모두
 * integrityErrs: 숫자 맞추기 점검을 화면이 따로 돌렸을 때 그 빨간 줄 수 (D-120). 없으면 여기서 돌린다
 */
export function pendingItems(db: DemoDB, today: string, live: boolean, role?: string, integrityErrs?: number): PendingItem[] {
  const wos = db.workOrders ?? [];
  // 끝난 최근 석 달 마감 (D-82) — 아직 마감 안 한 달 · 대표 확인 대기 · 마감(확인) 뒤 바뀐 것. 해당 없으면 줄을 보이지 않는다
  const cs = closeStatuses(db, today);
  const ml = (xs: { month: string }[]) => xs.map((x) => `${Number(x.month.slice(5))}월`).reverse().join("·");
  const open = cs.filter((c) => c.state === "open");
  const waiting = cs.filter((c) => c.state === "closed");
  const changed = cs.filter((c) => c.state !== "open" && c.changes > 0);
  const closeRows: PendingItem[] = [
    ...(open.length ? [{ key: "close" as const, label: `${ml(open)} 아직 마감 안 함`, n: open.length, href: `/close?month=${open[open.length - 1].month}` }] : []),
    ...(waiting.length && role !== "manager" && role !== "field" ? [{ key: "close-confirm" as const, label: `${ml(waiting)} 마감 대표 확인 대기`, n: waiting.length, href: `/close?month=${waiting[0].month}` }] : []),
    ...(changed.length ? [{ key: "close-change" as const, label: `${ml(changed)} 마감 뒤 바뀐 것`, n: changed.reduce((a, c) => a + c.changes, 0), href: `/close?month=${changed[0].month}#close-changes` }] : []),
  ];
  // 숫자 맞추기 점검의 빨간 줄 (D-85) — 화면끼리 숫자가 다르면 생기면 안 되는 일이라 맨 위에
  const integrityErr = integrityErrs ?? moneyIntegrity(db, today).filter((c) => c.level === "err").length;
  const items: PendingItem[] = [
    ...(integrityErr ? [{ key: "integrity" as const, label: "숫자 맞추기 점검 — 화면끼리 다른 숫자 (개발 담당에게 알림)", n: integrityErr, href: "/data#integrity" }] : []),
    // 회원가입 승인 대기 (D-90) — 서버가 승인 담당에게만 숫자를 준다
    ...(db.signup?.canApprove && db.signup.pending ? [{ key: "signup" as const, label: "가입 신청 — 승인 대기", n: db.signup.pending, href: "/admin?tab=members#signups" }] : []),
    // 전체 자료 백업 (D-96) — 대표 화면에만 (서버가 대표에게만 마지막 백업 시각을 줌)
    ...(() => {
      const due = live ? backupDue(db, today) : null;
      return due ? [{ key: "backup" as const, label: due.days === null ? "전체 자료 백업 — 아직 한 번도 받지 않음" : `전체 자료 백업 — 마지막으로 받은 지 ${due.days}일`, n: 1, href: "/data#backup" }] : [];
    })(),
    // 저장 공간 (D-121) — 곧 차거나 거의 찼을 때만 (서버가 본사에게만 줌)
    ...(() => {
      const o = db.storage ? storageOutlook(db.storage, db.settings?.dbPlan, today) : null;
      if (!o || (o.level !== "soon" && o.level !== "over") || o.plan === "pro") return [];
      return [{ key: "storage" as const, label: `저장 공간 ${Math.round(o.ratio * 100)}% 참${o.fullMonth && o.level === "soon" && o.monthsLeft! <= 6 ? ` — 지금 속도면 ${Number(o.fullMonth.slice(5))}월쯤 가득` : " — 넘으면 앱이 멈출 수 있음"}`, n: 1, href: "/data#storage" }];
    })(),
    ...closeRows,
    // 노무비 명세서 (D-99) — 명세서를 쓰기 시작한 회사에서 지난 달 명세서가 아직 없으면 (본사만 · 서버가 현장 직원에게는 명세서를 주지 않음)
    ...(() => {
      const due = role === "field" ? null : statementDue(db, today);
      return due ? [{ key: "payroll" as const, label: `${Number(due.slice(5))}월 노무비 명세서 — 세무사 사무실에서 받으면 올리기`, n: 1, href: `/payroll?month=${due}` }] : [];
    })(),
    // 노무비 속도 (D-101) — 노무비가 공정보다 빨리 나가는데 아직 아무도 보지 않은 현장 · 공정률이 한 달 넘게 그대로라 속도를 볼 수 없는 현장 (본사만 · 있을 때만)
    ...(() => {
      if (role === "field") return [];
      const t = laborPaceTodo(db, today);
      const href = (xs: { site: { id: string } }[]) => (xs.length === 1 ? `/sites/${xs[0].site.id}?tab=cost` : "/labor#labor-pace");
      return [
        ...(t.over.length ? [{ key: "pace" as const, label: "노무비가 공정보다 빨리 나가는 현장 — 노무 잔여예상 확인", n: t.over.length, href: href(t.over) }] : []),
        ...(t.stale.length ? [{ key: "pace-stale" as const, label: "공정률이 한 달 넘게 그대로인 현장 — 공정률 확인", n: t.stale.length, href: href(t.stale) }] : []),
      ];
    })(),
    { key: "fix", label: "근태 수정 요청", n: (db.attendanceRequests ?? []).filter((q) => q.status === "pending").length, href: "/orders?tab=fixes" },
    // 엑셀로 옮긴 지난 기록은 이미 확인된 것 (D-71)
    { key: "report", label: "확인 안 한 현장 보고", n: db.reports.filter((r) => r.status !== "voided" && !r.review && !r.importBatchId).length, href: "/orders?tab=reports" },
    // 하자보수 작업지시는 ‘하자보수 — 본사 할 일’에서 센다 (두 번 세던 문제 · D-69 점검 반영)
    // 발주처가 이미 ‘확인 완료’한 하자의 작업지시는 하자보수 할 일에서 빠지므로 여기서 센다 — 어디에도 안 잡히던 문제 (D-78 첫 달 리허설)
    { key: "wo-done", label: "완료 확인할 작업지시", n: wos.filter((w) => w.status === "done" && (!w.sourcePartnerRequestId || !!db.partnerRequests.find((r) => r.id === w.sourcePartnerRequestId)?.confirmedAt)).length, href: "/orders" },
    { key: "wo-late", label: "기한 지난·미접수 작업지시", n: wos.filter((w) => !["done", "confirmed"].includes(w.status) && ((w.dueDate && w.dueDate < today) || w.status === "sent")).length, href: "/orders" },
    // 받을 돈 (D-111) — 발주처와 정한 ‘받기로 한 날’이 오늘이거나 지났는데 다 들어오지 않은 기성·유보금
    { key: "collect", label: "받기로 한 날이 된 돈 (오늘 · 지남)", n: collectDue(db, today).length, href: "/finance#collect" },
    // 변경공사 (D-84) — 발주처에 확인할 날이 됐거나 날이 없음 · 청구 검토로 7일 넘게 머묾 · 반려 뒤 다시 청구할지 안 정함
    { key: "co", label: "변경공사 챙길 것 (발주처 확인할 날 · 미발송 7일 넘음 · 반려 뒤 결정)", n: coAttentionCount(db, today), href: "/finance#co-board" },
    { key: "partner", label: "회신 안 한 고객 요청 (견적·주문 등)", n: db.partnerRequests.filter((r) => r.status !== "answered" && r.type !== "defect").length, href: "/insights#requests" },
    // 하자보수: 작업지시·회신·남은 보수 확인 — 메뉴 배지와 같은 수 (D-69 · 점검 12차: ‘남은 보수 확인’이 빠져 배지와 달랐다)
    { key: "defect", label: "하자보수 — 본사 할 일", n: defectTodoCount(db, today), href: "/defects?view=todo" },
    // 하자보증 만료 전 점검 (D-70)
    { key: "warranty", label: `하자보증 만료 ${WARRANTY_SOON_DAYS}일 이내 현장 (최종 점검)`, n: db.sites.filter((s) => warrantyStatus(s, today).state === "soon").length, href: "/defects#warranty" },
    { key: "labor", label: "인건비 확인 필요 현장", n: laborAttentionCount(db, shiftDate(today, -29), today), href: "/labor" },
    { key: "feedback", label: "확인 전 현장 앱 의견", n: (db.feedback ?? []).filter((f) => f.status === "new").length, href: "/quality" },
    { key: "ready", label: "빠진 운영 자료 (현장 위치·담당·기성 이력 등)", n: readinessAll(db, today).missing, href: "/data" },
    ...(live ? [{ key: "cost" as const, label: "공무 확인 대기 원가", n: db.costEntries.filter((e) => e.status === "pending").length, href: "/admin?tab=review" }] : []),
  ];
  return items.sort((a, b) => rank(a.key) - rank(b.key));
}
