/**
 * 도메인 명령 — 순수 함수: (db, input, ctx) → { db, result }
 * 모든 쓰기 경로는 여기를 거친다 (검증·중복저장 방지·활동로그·Proof Event).
 * 저장소(Repository)는 결과 db를 영속화만 한다.
 */
import { pdfLooksReal, photoLooksReal } from "@/lib/domain/photoSniff";
import { judgeGeo, validSample, type GeoSample } from "@/lib/domain/geo";
import { hasConsent, stampTerms } from "@/lib/domain/privacy";
import { siteProgressDelta, stagesWeightedPct, syncStageDone } from "@/lib/domain/schedule";
import type {
  ActionItem,
  ActionKpiSnapshot,
  ActionStatus,
  ChangeOrder,
  ChangeOrderStatus,
  CostCategory,
  CostEntry,
  CostReason,
  DemoDB,
  FieldReport,
  ForecastImpact,
  GeoStamp,
  PartnerRequest,
  PartnerRequestStatus,
  ProofEvent,
  RiskSignal,
  RiskThresholds,
  SitePhoto,
} from "@/lib/domain/types";
import { worksOnSite } from "@/lib/domain/types";
import { siteFinancials, type SiteFinancials } from "@/lib/domain/calc";
import { ACTION_STATUS_LABEL, CATEGORY_LABEL, COST_CATEGORIES, PARTNER_STATUS_LABEL, PARTNER_TYPE_LABEL, REASON_LABEL } from "@/lib/domain/labels";
import { fmtEok, fmtMan, fmtPct, fmtWon, todayIso } from "@/lib/domain/format";
import { CLASH_MESSAGE, EditMerge } from "@/lib/domain/mergeEdit";
import { shiftDate } from "@/lib/domain/attendance";
import { collectDueError } from "@/lib/domain/collections";
import { DECISION_METHOD } from "@/lib/domain/risk";
import { uid } from "@/lib/domain/ids";
import { APPROVAL_BASIS_LABEL, coByEntry, followUpError, pushCoLog } from "@/lib/domain/changeOrders";
import { IS_LIVE } from "@/lib/mode";
import { partnerRepairView, repairConfirmable, repliedAfterDone } from "@/lib/domain/partnerFeed";

export interface Ctx {
  userId: string;
  now?: Date;
}

/** 화면에 보여 줄 오류 문구 — 서버가 항목별로 알려 준 이유가 있으면 그것을 (‘입력값을 확인해주세요’만 보이던 문제 · D-66) */
export function errorMessage(e: unknown, fallback = "처리하지 못했습니다. 다시 눌러 주세요."): string {
  if (e instanceof CommandError) {
    const detail = Object.values(e.fieldErrors ?? {}).filter((v) => typeof v === "string" && v.length >= 6);
    if (detail.length) return [...new Set(detail)].join(" · ");
    return e.message || fallback;
  }
  return e instanceof Error && e.message ? e.message : fallback;
}

export class CommandError extends Error {
  constructor(
    message: string,
    public code: "VALIDATION" | "DUPLICATE" | "NOT_FOUND" | "STATE" | "NETWORK" = "VALIDATION",
    public fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = "CommandError";
  }
}

export const MAX_AMOUNT = 5_000_000_000; // 1건 50억 원 상한 (입력 오류 방지)
/** 사진은 휴대폰에서 줄인 JPEG·PNG·WEBP 데이터만 (다른 주소를 넣어 본사 화면이 내부 주소를 불러오게 하는 것 방지 · D-41) */
export const PHOTO_DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
export const MAX_PHOTO_CHARS = 3_500_000; // 약 2.5MB
/** 형식과 크기, 그리고 앞 바이트가 정말 그 사진 형식인지 (사진이라 적고 다른 파일을 올리지 못하게 · D-74 점검 10차) */
export const validPhoto = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_PHOTO_CHARS && PHOTO_DATA_URL.test(v) && photoLooksReal(v);
/** PDF (변경공사 증빙 · D-88) — 3MB(base64 4MB) 이하, 앞 바이트가 ‘%PDF-’ */
export const PDF_DATA_URL = /^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/;
export const MAX_PDF_CHARS = 4_000_100;
export const validPdf = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_PDF_CHARS && pdfLooksReal(v) && PDF_DATA_URL.test(v);
/** base64 data: 주소의 원본 바이트 수 */
export function dataUrlBytes(v: string): number {
  const b64 = v.slice(v.indexOf(",") + 1);
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

/** DB(jsonb)가 받지 못하는 글자를 뺀다 — NUL은 지우고 짝 없는 서로게이트는 대체 문자로 (그대로 두면 저장할 때 서버 오류) */
export function cleanText(s: string): string {
  if (!/[\u0000\uD800-\uDFFF]/.test(s)) return s;
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0) continue;
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = s.charCodeAt(i + 1);
      if (n >= 0xdc00 && n <= 0xdfff) {
        out += s[i] + s[i + 1];
        i++;
      } else out += "\ufffd";
    } else if (c >= 0xdc00 && c <= 0xdfff) out += "\ufffd";
    else out += s[i];
  }
  return out;
}

export function clone(db: DemoDB): DemoDB {
  return structuredClone(db);
}
export function nowIso(ctx: Ctx): string {
  return (ctx.now ?? new Date()).toISOString();
}
export function userName(db: DemoDB, id: string): string {
  const u = db.users.find((x) => x.id === id);
  return u ? `${u.name} ${u.title}`.trim() : id;
}
export function log(db: DemoDB, ctx: Ctx, type: string, summary: string, siteId?: string, link?: string) {
  db.activityLogs.unshift({ id: uid("log"), at: nowIso(ctx), by: ctx.userId, type, siteId, summary, link });
  if (db.activityLogs.length > 300) db.activityLogs.length = 300;
}
export function touch(db: DemoDB, ctx: Ctx) {
  db.rev += 1;
  db.updatedAt = nowIso(ctx);
}
export const IDEMPOTENCY_KEEP = 3000;
export function claimKey(db: DemoDB, key: string | undefined) {
  if (!key) return;
  if (db.idempotencyKeys.includes(key)) throw new CommandError("이미 저장된 요청입니다. (중복 저장 방지)", "DUPLICATE");
  db.idempotencyKeys.push(key);
  // 통신 불량으로 며칠 보관했다가 보내는 기록도 중복으로 막을 수 있게 넉넉히 (예전 500개는 하루 이틀 치 · D-67)
  if (db.idempotencyKeys.length > IDEMPOTENCY_KEEP) db.idempotencyKeys.splice(0, db.idempotencyKeys.length - IDEMPOTENCY_KEEP);
}
export function requireSite(db: DemoDB, siteId: string) {
  const s = db.sites.find((x) => x.id === siteId);
  if (!s) throw new CommandError("현장을 찾을 수 없습니다.", "NOT_FOUND");
  return s;
}
/** 계약금액 상한 — 1건 금액(50억)과 따로, 대형 현장(100억 넘는 커튼월 등)도 등록되게 (D-66 점검 반영) */
export const MAX_CONTRACT = 100_000_000_000;

/** 실제 달력 날짜이고 오늘(한국 시간) 이후가 아닌지 — ‘2025-13-01’·미래 입금일 거부 (D-66 점검 반영) */
export function pastCalendarDate(v: unknown, ctx: Ctx): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v <= todayIso(ctx.now);
}

export function validateAmount(v: unknown, field = "amount", max = MAX_AMOUNT): number {
  if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v)) {
    throw new CommandError("금액은 원 단위 정수로 입력해주세요.", "VALIDATION", { [field]: "원 단위 정수" });
  }
  if (v <= 0) throw new CommandError("금액은 0보다 커야 합니다.", "VALIDATION", { [field]: "0보다 큰 금액" });
  if (v > max) throw new CommandError(`${max === MAX_AMOUNT ? "1건 금액은 " : ""}${fmtEok(max)} 이하로 입력해주세요.`, "VALIDATION", { [field]: "상한 초과" });
  return v;
}

export function kpiSnapshot(f: SiteFinancials, at: string): ActionKpiSnapshot {
  return {
    at,
    eac: f.eac,
    expectedProfit: f.expectedProfit,
    marginPct: f.marginPct,
    adjustedContract: f.adjustedContract,
    pendingClaimAmount: f.pendingChangeAmount,
  };
}

// ───────────────────────── 현장 보고 + 원가 이벤트 ─────────────────────────

export interface CostLineInput {
  category: CostCategory;
  amount: number;
  forecastImpact: Exclude<ForecastImpact, "baseline">;
  note?: string;
  /** 노무비를 공수 × 일당으로 입력한 경우 (금액 = 공수 × 일당) */
  qty?: { manDays: number; dayRate: number };
  /** 어느 팀 몫인지 (D-81 · 노무비·외주비만) */
  team?: string;
  /** 이 비용의 이유 (D-126) — 없으면 보고의 이유 */
  reason?: CostReason;
}

/** 팀 이름 정리 (D-81) — 노무비·외주비에만, 40자까지. 비우면 없음 */
/** 이름 다듬기 — 폭 없는 문자·짝 없는 서로게이트를 빼고 공백을 하나로, 글자(코드 포인트) 단위로 자른다 (이모지 반쪽이 저장 오류를 내던 문제 · D-81 점검) */
export function tidyName(v: string, max: number): string {
  const t = v
    // 폭 없는 문자·글자 방향 바꾸기 문자(U+202A–202E·2066–2069)는 지우고, 이모지를 잇는 ZWJ(👨‍👩‍👧)는 이모지 사이에서만 남긴다 (D-84 버그 배시)
    .replace(/[\u200B\u200C\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/(?<![\uD800-\uDFFF\uFE0F])\u200D|\u200D(?![\uD800-\uDFFF])/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(t).slice(0, max).join("");
}

export const TEAM_MAX = 40;

/** 원가에 붙일 팀 — 노무비·외주비만 (그 밖의 항목이면 버림) */
export function cleanTeam(category: CostCategory, team: unknown): string | undefined {
  if (category !== "labor" && category !== "subcontract") return undefined;
  return typeof team === "string" ? tidyName(team, TEAM_MAX) || undefined : undefined;
}

/** 팀 값 검사 — 글자·null·없음만, 40자까지. 문제가 없으면 undefined */
export function teamError(team: unknown): string | undefined {
  if (team === undefined || team === null) return undefined;
  if (typeof team !== "string") return "팀 이름 형식을 확인해 주세요.";
  if (Array.from(tidyName(team, 1000)).length > TEAM_MAX) return `팀 이름은 ${TEAM_MAX}자까지예요.`;
  return undefined;
}

/** 현장 보고에 쓸 수 있는 날짜 범위 (오늘부터 며칠 전까지) */
export const REPORT_DATE_WINDOW_DAYS = 60;

export interface FieldReportInput {
  idempotencyKey: string;
  siteId: string;
  reportDate: string;
  workDone: string;
  issues?: string;
  tomorrowPlan?: string;
  photos?: { dataUrl: string; caption?: string }[];
  costs?: CostLineInput[];
  reason?: CostReason;
  reasonNote?: string;
  source?: "FIELD" | "PC";
  /** 오늘 기준 공정률 (선택, 0~100) */
  progressPct?: number;
  /** 관련 본사 작업지시 (선택) */
  workOrderId?: string;
  /** 오늘 작업한 공정 단계의 진척 (선택) — 현장 공정률에는 단계 기간 가중으로 변화량만 더한다 */
  stageProgress?: { stageId: string; progressPct: number }[];
  /** 보고를 보낸 곳 — 휴대폰 위치 (서버가 현장 안/밖을 다시 판정) */
  geo?: { sample?: GeoSample | null; noLocation?: GeoStamp["reason"] };
  /** 사진만·추가 비용만 보낸 보고 (D-65) — 없으면 하루 작업 보고 */
  kind?: "photo" | "cost";
}

export interface FieldReportResult {
  reportId: string;
  entryIds: string[];
  before: SiteFinancials;
  after: SiteFinancials;
  /** 공무 확인 대기로 저장되어 아직 손익에 반영되지 않았는지 */
  pendingReview?: boolean;
}

export function submitFieldReport(db0: DemoDB, input: FieldReportInput, ctx: Ctx): { db: DemoDB; result: FieldReportResult } {
  const errors: Record<string, string> = {};
  requireSite(db0, input.siteId);
  const costs = input.costs ?? [];
  if (!input.workDone?.trim() && costs.length === 0) errors.workDone = "오늘의 작업 내용을 입력하거나 비용을 추가해주세요.";
  // ‘추가 비용’ 보고인데 비용이 0건이면 받지 않는다 (D-66 점검 반영)
  if (input.kind === "cost" && costs.length === 0) errors.costs = "비용을 하나 이상 넣어 주세요.";
  if ((input.workDone ?? "").length > 500) errors.workDone = "작업 내용은 500자 이내";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.reportDate ?? "")) errors.reportDate = "보고일을 선택해주세요.";
  else {
    // 보고 날짜는 오늘부터 60일 전까지만 (미래·아주 오래된 날짜가 ‘최근 보고’ 맨 위에 쌓이던 문제 · D-65 점검 반영)
    const today = todayIso(ctx.now);
    if (input.reportDate > today) errors.reportDate = "오늘 이후 날짜로는 보고할 수 없습니다.";
    else if (input.reportDate < shiftDate(today, -REPORT_DATE_WINDOW_DAYS)) errors.reportDate = `${REPORT_DATE_WINDOW_DAYS}일보다 오래된 날짜로는 보고할 수 없습니다. 본사에 알려 주세요.`;
  }
  costs.forEach((c, i) => {
    if (!COST_CATEGORIES.includes(c.category)) errors[`costs.${i}.category`] = "비용 항목을 선택해주세요.";
    if (!Number.isInteger(c.amount) || c.amount <= 0) errors[`costs.${i}.amount`] = "0보다 큰 금액(원)을 입력해주세요.";
    else if (c.amount > MAX_AMOUNT) errors[`costs.${i}.amount`] = `${fmtEok(MAX_AMOUNT)} 이하로 입력해주세요.`;
    if (c.forecastImpact !== "additional" && c.forecastImpact !== "within_forecast") errors[`costs.${i}.impact`] = "비용 성격을 선택해주세요.";
    const te = teamError(c.team);
    if (te) errors[`costs.${i}.team`] = te;
    if (c.qty) {
      const { manDays, dayRate } = c.qty;
      if (!(manDays > 0) || manDays > 10_000 || !(dayRate > 0) || !Number.isInteger(dayRate)) errors[`costs.${i}.amount`] = "공수와 일당을 확인해주세요.";
      else if (Math.round(manDays * dayRate) !== c.amount) errors[`costs.${i}.amount`] = "금액이 공수 × 일당과 다릅니다.";
    }
  });
  if (input.progressPct !== undefined && (!Number.isFinite(input.progressPct) || input.progressPct < 0 || input.progressPct > 100)) errors.progressPct = "공정률은 0~100 사이";
  const siteForStages = db0.sites.find((s) => s.id === input.siteId);
  (input.stageProgress ?? []).forEach((c, i) => {
    if (!siteForStages?.stages.some((st) => st.id === c?.stageId)) errors[`stageProgress.${i}`] = "공정 단계를 찾을 수 없습니다.";
    else if (!Number.isFinite(c.progressPct) || c.progressPct < 0 || c.progressPct > 100) errors[`stageProgress.${i}`] = "공정률은 0~100 사이";
  });
  if ((input.stageProgress ?? []).length > 20) errors.stageProgress = "공정 단계가 너무 많습니다.";
  if (input.workOrderId && !(db0.workOrders ?? []).some((w) => w.id === input.workOrderId && w.siteId === input.siteId)) errors.workOrderId = "작업지시를 찾을 수 없습니다.";
  costs.forEach((c, i) => {
    if (c.reason !== undefined && !(c.reason in REASON_LABEL)) errors[`costs.${i}.reason`] = "비용 발생 사유를 다시 골라 주세요.";
  });
  if (costs.some((c) => !c.reason) && !input.reason) errors.reason = "비용 발생 사유를 선택해주세요.";
  if ((input.photos ?? []).length > 3) errors.photos = "사진은 최대 3장";
  else if ((input.photos ?? []).some((p) => !p || !validPhoto(p.dataUrl) || (p.caption !== undefined && (typeof p.caption !== "string" || p.caption.length > 80)))) errors.photos = "사진 형식을 확인해 주세요 (JPEG·PNG·WEBP, 2.5MB 이하)";
  if (Object.keys(errors).length) throw new CommandError("입력값을 확인해주세요.", "VALIDATION", errors);

  const db = clone(db0);
  claimKey(db, input.idempotencyKey);
  const at = nowIso(ctx);
  const before = siteFinancials(db0, input.siteId);
  const reportId = uid("rpt");

  const photoIds: string[] = [];
  for (const p of input.photos ?? []) {
    const photo: SitePhoto = {
      id: uid("ph"),
      siteId: input.siteId,
      reportId,
      dataUrl: p.dataUrl,
      caption: p.caption ?? "현장 사진",
      createdAt: at,
      createdBy: ctx.userId,
    };
    db.photos.push(photo);
    photoIds.push(photo.id);
  }

  // 회사 설정이 '공무 확인 후 반영'이면 현장 입력 원가는 확인 대기로 저장 (손익 미반영)
  const pendingReview = (db.settings?.costApproval ?? "immediate") === "review" && (input.source ?? "FIELD") === "FIELD";
  const entryIds: string[] = [];
  for (const c of costs) {
    // 이유는 비용마다 (D-126) — 비용마다 묻지 않은 옛 화면·본사 PC 입력은 보고의 이유 하나를 함께 쓴다
    const reason = c.reason ?? input.reason ?? "other";
    const entry: CostEntry = {
      id: uid("ce"),
      siteId: input.siteId,
      category: c.category,
      amount: c.amount,
      date: input.reportDate,
      forecastImpact: c.forecastImpact,
      reason,
      note: [c.note?.trim(), input.reasonNote?.trim()].filter(Boolean).join(" · ") || REASON_LABEL[reason],
      source: input.source ?? "FIELD",
      reportId,
      createdBy: ctx.userId,
      createdAt: at,
      status: pendingReview ? "pending" : "active",
      ...(c.qty ? { qty: { manDays: c.qty.manDays, dayRate: c.qty.dayRate } } : {}),
      ...(cleanTeam(c.category, c.team) ? { team: cleanTeam(c.category, c.team) } : {}),
    };
    db.costEntries.push(entry);
    entryIds.push(entry.id);
  }

  const report: FieldReport = {
    id: reportId,
    siteId: input.siteId,
    reportDate: input.reportDate,
    workDone: input.workDone?.trim() ?? "",
    issues: input.issues?.trim() ?? "",
    tomorrowPlan: input.tomorrowPlan?.trim() ?? "",
    photoIds,
    costEntryIds: entryIds,
    createdBy: ctx.userId,
    createdAt: at,
    status: "submitted",
    ...(input.kind === "photo" || input.kind === "cost" ? { kind: input.kind } : {}),
    // 본사가 PC로 넣은 보고는 본사가 이미 안 것 — ‘확인 안 한 현장 보고’로 자기 입력을 다시 확인하던 문제 (D-82 공무 점검)
    ...((input.source ?? "FIELD") === "PC" ? { review: { status: "confirmed" as const, at, by: ctx.userId, note: "본사 입력" } } : {}),
  };
  if (input.geo) {
    // 위치 기록 동의가 있을 때만 좌표를 남긴다. 판정은 서버(이 함수)가 다시 한다.
    const consented = hasConsent(db, ctx.userId);
    const site = db.sites.find((s) => s.id === input.siteId);
    report.geo = validSample(input.geo.sample) && consented ? stampTerms(db, judgeGeo(site, input.geo.sample)) : judgeGeo(site, null, consented ? (input.geo.noLocation ?? "unavailable") : "skipped");
  }
  if (input.workOrderId) {
    report.workOrderId = input.workOrderId;
    // 작업지시가 아직 접수·시작 전이면 보고와 함께 ‘진행 중’으로
    const wo = (db.workOrders ?? []).find((w) => w.id === input.workOrderId);
    if (wo && (wo.status === "sent" || wo.status === "received")) report.workOrderFrom = wo.status;
    db.workOrders = (db.workOrders ?? []).map((w) =>
      w.id === input.workOrderId && (w.status === "sent" || w.status === "received") ? { ...w, status: "in_progress", history: [...w.history, { at, by: ctx.userId, to: "in_progress", note: "현장 보고로 진행 시작" }] } : w,
    );
  }
  db.reports.unshift(report);

  const site = requireSite(db, input.siteId);
  const progressFrom = site.progressPct;
  // 공정률은 그 현장 담당(현장소장)과 본사만 — 다른 현장 직원의 보고에 담긴 공정률은 반영하지 않는다 (보고 자체는 받는다 · D-77 리허설)
  const actor = db.users.find((u) => u.id === ctx.userId);
  const mayProgress = !actor || actor.role !== "field" || site.fieldUserId === actor.id;
  const stageChanges = (mayProgress ? (input.stageProgress ?? []) : []).map((c) => ({ stageId: c.stageId, progressPct: Math.round(c.progressPct) })).filter((c) => site.stages.find((st) => st.id === c.stageId)?.progressPct !== c.progressPct);
  if (stageChanges.length) {
    // 현장 공정률이 갑자기 튀지 않도록 단계 변화량만 기간 가중으로 더한다 (현장 공정률을 직접 고친 경우는 그 값 우선)
    const delta = siteProgressDelta(site, stageChanges);
    // 본사가 전체 공정률을 따로 정하지 않았으면 바꾼 뒤의 단계 가중값으로 맞춘다 —
    // 보고마다 변화량을 반올림해 더해 한 달에 7%p쯤 부풀던 문제 (D-78 첫 달 리허설). 이미 부푼 현장도 다음 보고에서 바로잡힌다
    const tracksStages = site.stages.length > 0 && !site.progressManual;
    const names = stageChanges.map((c) => {
      const st = site.stages.find((x) => x.id === c.stageId)!;
      return `${st.name} ${st.progressPct}% → ${c.progressPct}%`;
    });
    report.stages = stageChanges.map((c) => {
      const st = site.stages.find((x) => x.id === c.stageId)!;
      return { stageId: c.stageId, name: st.name, from: st.progressPct, to: c.progressPct };
    });
    site.stages = site.stages.map((st) => {
      const c = stageChanges.find((x) => x.stageId === st.id);
      return c ? { ...st, progressPct: c.progressPct } : st;
    });
    if (input.progressPct === undefined) site.progressPct = tracksStages ? (stagesWeightedPct(site.stages) ?? site.progressPct) : Math.max(0, Math.min(100, Math.round(site.progressPct + delta)));
    log(db, ctx, "progress", `${site.shortName} 공정 진척 — ${names.join(", ")} (현장보고)`, input.siteId, `/sites/${input.siteId}`);
  }
  if (mayProgress && input.progressPct !== undefined && Math.round(input.progressPct) !== site.progressPct) {
    log(db, ctx, "progress", `${site.shortName} 공정률 ${site.progressPct}% → ${Math.round(input.progressPct)}% (현장보고)`, input.siteId, `/sites/${input.siteId}`);
    site.progressPct = Math.round(input.progressPct);
  }
  if (site.progressPct !== progressFrom) {
    report.progress = { from: progressFrom, to: site.progressPct };
    site.progressAt = nowIso(ctx);
  }
  // 100%가 된 단계의 완료일 = 보고 날짜 (D-72)
  if (stageChanges.length) syncStageDone(site, report.reportDate);
  const after = siteFinancials(db, input.siteId);
  const costSum = costs.reduce((s, c) => s + c.amount, 0);
  log(
    db,
    ctx,
    "report",
    costs.length
      ? pendingReview
        ? `${site.shortName} 현장보고 + 원가 ${costs.length}건 ${fmtMan(costSum)} 등록 → 본사 공무 확인 대기 (손익 미반영)`
        : `${site.shortName} 현장보고 + 원가 ${costs.length}건 ${fmtMan(costSum)} 등록 → 예상 총원가 ${fmtEok(before.eac)} → ${fmtEok(after.eac)}`
      : `${site.shortName} 현장보고 등록 (원가 변동 없음)`,
    input.siteId,
    `/sites/${input.siteId}`,
  );
  touch(db, ctx);
  return { db, result: { reportId, entryIds, before, after, pendingReview } };
}

export function voidCostEntry(db0: DemoDB, entryId: string, reason: string, ctx: Ctx) {
  const db = clone(db0);
  const e = db.costEntries.find((x) => x.id === entryId);
  if (!e) throw new CommandError("원가 이벤트를 찾을 수 없습니다.", "NOT_FOUND");
  if (e.status === "voided") throw new CommandError("이미 무효 처리된 원가입니다.", "STATE");
  if (e.status === "rejected") throw new CommandError("공무가 반려한 원가는 무효 처리할 필요가 없습니다.", "STATE");
  if (e.source === "SEED") throw new CommandError("시스템 시작 전 발생원가는 무효 처리할 수 없습니다. 시연에서는 ‘데모 초기화’를 쓰세요.", "STATE");
  // 진행 중·승인된 변경공사의 근거 원가는 무효로 하지 않는다 — 변경공사가 근거 없이 남던 문제 (D-84 버그 배시 M1)
  const claim = coByEntry(db0).get(e.id);
  if (claim) throw new CommandError(`변경공사 ‘${claim.title}’의 근거 원가입니다. 잘못 넣은 원가면 그 변경공사를 먼저 반려(사유)하거나, 금액을 고치세요.`, "STATE");
  const before = siteFinancials(db0, e.siteId);
  e.status = "voided";
  e.voidedAt = nowIso(ctx);
  e.voidedBy = ctx.userId;
  e.voidReason = reason || "되돌리기";
  const after = siteFinancials(db, e.siteId);
  log(db, ctx, "cost_void", `${CATEGORY_LABEL[e.category]} ${fmtMan(e.amount)} 무효 처리 (${e.voidReason}) → 예상 총원가 ${fmtEok(before.eac)} → ${fmtEok(after.eac)}`, e.siteId, `/sites/${e.siteId}`);
  touch(db, ctx);
  return { db, result: { before, after } };
}

/**
 * 엑셀로 옮긴 지난 공정 기록 한 건을 빼기 전에, 바로 뒤의 이관 기록이 이 기록 값에서 시작했으면 앞 값에서 시작하도록 다시 잇는다 (D-71 점검 반영)
 * — 이 기록이 첫 기록이었으면 뒤 기록이 첫 기록(그날 값)이 된다. 현장 보고(이관 아님)는 건드리지 않는다.
 */
export function unlinkImportedProgress(db: DemoDB, r: FieldReport) {
  const keyed = [...(r.stages ?? []).map((c) => ({ key: c.stageId as string | null, c })), ...(r.progress ? [{ key: null as string | null, c: r.progress }] : [])];
  for (const { key, c } of keyed) {
    const next = db.reports
      .filter((x) => x.id !== r.id && x.siteId === r.siteId && x.status !== "voided" && (x.reportDate > r.reportDate || (x.reportDate === r.reportDate && x.createdAt > r.createdAt)) && (key ? x.stages?.some((s) => s.stageId === key) : !!x.progress))
      .sort((a, b) => a.reportDate.localeCompare(b.reportDate) || a.createdAt.localeCompare(b.createdAt))[0];
    if (!next?.importBatchId) continue;
    const nc = key ? next.stages!.find((s) => s.stageId === key)! : next.progress!;
    if (nc.from === c.to) nc.from = c.from === c.to ? nc.to : c.from;
  }
}

/** 현장보고 전체 되돌리기 (보고에 포함된 원가 이벤트를 모두 무효 처리) */
export function voidReport(db0: DemoDB, reportId: string, ctx: Ctx) {
  const db = clone(db0);
  const r = db.reports.find((x) => x.id === reportId);
  if (!r) throw new CommandError("현장보고를 찾을 수 없습니다.", "NOT_FOUND");
  if (r.status === "voided") throw new CommandError("이미 되돌린 보고입니다.", "STATE");
  // 이 보고의 비용을 변경공사로 청구했으면 되돌리지 않는다 (D-84 — 청구 근거가 사라지던 문제)
  const claimedBy = coByEntry(db0);
  const claimed = r.costEntryIds.map((id) => claimedBy.get(id)).find(Boolean);
  if (claimed) throw new CommandError(`이 보고의 비용으로 변경공사 ‘${claimed.title}’를 청구했습니다. 되돌리려면 본사에 요청해주세요.`, "STATE");
  const before = siteFinancials(db0, r.siteId);
  if (r.importBatchId) unlinkImportedProgress(db, r);
  r.status = "voided";
  // 이 보고의 사진은 발주처 공개도 끈다 (D-67 점검 반영)
  for (const p of db.photos) if (p.reportId === r.id && p.shared) delete p.shared;
  for (const id of r.costEntryIds) {
    const e = db.costEntries.find((x) => x.id === id);
    if (e && (e.status === "active" || e.status === "pending")) {
      e.status = "voided";
      e.voidedAt = nowIso(ctx);
      e.voidedBy = ctx.userId;
      e.voidReason = "현장보고 되돌리기";
    }
  }
  const after = siteFinancials(db, r.siteId);
  const site = requireSite(db, r.siteId);
  // 이 보고로 바뀐 공정률·공정 단계·작업지시도 되돌린다 — 그 뒤 다른 사람이 바꾸지 않았을 때만 (D-65 점검 반영)
  // 엑셀로 옮긴 지난 기록은 지금 공정률을 바꾼 적이 없으므로 기록만 취소한다 (D-71)
  const undone: string[] = [];
  for (const c of r.importBatchId ? [] : (r.stages ?? [])) {
    const st = site.stages.find((x) => x.id === c.stageId);
    if (st && st.progressPct === c.to) {
      site.stages = site.stages.map((x) => (x.id === c.stageId ? { ...x, progressPct: c.from } : x));
      undone.push(`${c.name} ${c.to}% → ${c.from}%`);
    }
  }
  syncStageDone(site, todayIso(ctx.now));
  if (!r.importBatchId && r.progress && site.progressPct === r.progress.to) {
    site.progressPct = r.progress.from;
    undone.push(`공정률 ${r.progress.to}% → ${r.progress.from}%`);
  }
  if (r.workOrderId && r.workOrderFrom) {
    db.workOrders = (db.workOrders ?? []).map((w) => {
      const last = w.history.at(-1);
      if (w.id !== r.workOrderId || w.status !== "in_progress" || last?.to !== "in_progress" || last.note !== "현장 보고로 진행 시작") return w;
      undone.push(`작업지시 ‘${w.title}’ 진행 중 → ${r.workOrderFrom === "sent" ? "보냄" : "접수"}`);
      return { ...w, status: r.workOrderFrom!, history: [...w.history, { at: nowIso(ctx), by: ctx.userId, to: r.workOrderFrom!, note: "현장 보고 되돌리기" }] };
    });
  }
  log(db, ctx, "report_void", `${site.shortName} 현장보고 되돌리기 → 예상 총원가 ${fmtEok(before.eac)} → ${fmtEok(after.eac)}${undone.length ? ` · ${undone.join(", ")}` : ""}`, r.siteId, `/sites/${r.siteId}`);
  touch(db, ctx);
  return { db, result: { before, after } };
}

export interface CostPatch {
  amount: number;
  category: CostCategory;
  note: string;
  forecastImpact?: Exclude<ForecastImpact, "baseline">;
  reason?: CostReason;
  team?: string | null;
  date?: string;
}

/** 수정 창을 연 사이 다른 사람이 바꾼 칸을 합친다 — 본사가 확정한 금액을 옛 금액으로 되돌리지 않게 (D-131) */
function mergeCostPatch(e: CostEntry, sent: CostPatch & { seen?: CostPatch; confirmed?: Record<string, string> }): CostPatch {
  const { seen, confirmed, ...mine } = sent;
  if (!seen || typeof seen !== "object") return mine;
  const m = new EditMerge(confirmed);
  const out: CostPatch = {
    ...mine,
    amount: m.pick("amount", mine.amount, seen.amount, e.amount, fmtWon),
    category: m.pick("category", mine.category, seen.category, e.category, (v) => `‘${CATEGORY_LABEL[v]}’`),
    note: m.pick("note", typeof mine.note === "string" ? mine.note.trim() : "", seen.note, e.note, (v) => (v ? `‘${v}’` : "비어 있음")),
    ...(mine.date !== undefined ? { date: m.pick("date", mine.date, seen.date, e.date, (v) => v.replace(/-/g, ".")) } : {}),
    ...(mine.team !== undefined ? { team: m.pick("team", mine.team ?? "", seen.team ?? "", e.team ?? "", (v) => (v ? `‘${v}’` : "팀 없음")) } : {}),
    ...(mine.forecastImpact !== undefined && e.forecastImpact !== "baseline"
      ? { forecastImpact: m.pick("impact", mine.forecastImpact, seen.forecastImpact, e.forecastImpact, (v) => (v === "additional" ? "‘추가 원가’" : "‘계획 안 집행’")) }
      : {}),
  };
  if (m.clashed) throw new CommandError(CLASH_MESSAGE, "VALIDATION", m.clashes);
  return out;
}

export function editCostEntry(
  db0: DemoDB,
  entryId: string,
  sent: CostPatch & { seen?: CostPatch; confirmed?: Record<string, string> },
  ctx: Ctx,
) {
  const db = clone(db0);
  const e = db.costEntries.find((x) => x.id === entryId);
  if (!e) throw new CommandError("원가 이벤트를 찾을 수 없습니다.", "NOT_FOUND");
  if (e.status !== "active" && e.status !== "pending") throw new CommandError("무효·반려된 원가는 수정할 수 없습니다.", "STATE");
  if (e.source === "SEED") throw new CommandError("시스템 시작 전 발생원가는 수정할 수 없습니다.", "STATE");
  const patch = mergeCostPatch(e, sent);
  validateAmount(patch.amount);
  if (!COST_CATEGORIES.includes(patch.category)) throw new CommandError("비용 항목을 선택해주세요.");
  if (patch.reason !== undefined && !(patch.reason in REASON_LABEL)) throw new CommandError("비용 발생 사유를 다시 골라 주세요.", "VALIDATION", { reason: "사유 확인" });
  // 변경공사 근거 원가는 ‘추가 원가’로 남아야 한다 — 계획 안 집행으로 바꾸면 청구 근거가 흐려진다 (D-84 버그 배시)
  const claim = coByEntry(db0).get(e.id);
  if (claim && patch.forecastImpact !== undefined && patch.forecastImpact !== "additional") throw new CommandError(`변경공사 ‘${claim.title}’의 근거 원가는 ‘추가 원가’로 둡니다. 바꾸려면 변경공사를 먼저 정리하세요.`, "VALIDATION", { forecastImpact: "변경공사 근거" });
  // 노무 정산 건은 노무비로만 — 항목을 바꾸면 ‘정산함’으로 남아 그 달 노무가 잠겼다 (D-79 버그 배시 m-2)
  if (e.settle && patch.category !== "labor") throw new CommandError("노무 정산 건은 항목을 바꿀 수 없습니다. 되돌린 뒤 다시 넣어 주세요.", "VALIDATION", { category: "노무 정산" });
  const te = teamError(patch.team);
  if (te) throw new CommandError(te, "VALIDATION", { team: te });
  // 팀별로 나눠 넣은 정산은 금액을 바꾸면 팀별 합이 어긋난다 (D-81)
  if (e.settle?.teams?.length && patch.amount !== e.amount) throw new CommandError("팀별로 나눠 넣은 노무 정산은 금액을 바꿀 수 없습니다. 되돌린 뒤 다시 넣어 주세요.", "VALIDATION", { amount: "팀별 정산" });
  // 발생일 고치기 (D-82 공무 점검 — 마감한 달 원가를 다음 달로 옮길 길이 없었다) · 본사만 · 정산 건은 안 됨
  const newDate = patch.date !== undefined && patch.date !== e.date ? patch.date : undefined;
  if (newDate !== undefined) {
    const role = db0.users.find((u) => u.id === ctx.userId)?.role;
    if (role !== "ceo" && role !== "manager") throw new CommandError("발생일은 본사만 고칠 수 있습니다.", "VALIDATION", { date: "본사만" });
    if (e.settle) throw new CommandError("노무 정산 건은 발생일을 바꿀 수 없습니다. 되돌린 뒤 다시 넣어 주세요.", "VALIDATION", { date: "노무 정산" });
    if (!pastCalendarDate(newDate, ctx)) throw new CommandError("발생일을 확인해 주세요 (오늘 이후 날짜는 안 됩니다).", "VALIDATION", { date: "날짜 확인" });
  }
  const before = siteFinancials(db0, e.siteId);
  e.editHistory = [...(e.editHistory ?? []), { at: nowIso(ctx), by: ctx.userId, before: { amount: e.amount, category: e.category, note: e.note, ...(e.team ? { team: e.team } : {}), ...(newDate ? { date: e.date } : {}), ...(patch.reason && patch.reason !== e.reason ? { reason: e.reason } : {}) } }];
  const oldDate = e.date;
  if (newDate) e.date = newDate;
  e.amount = patch.amount;
  e.category = patch.category;
  e.note = patch.note.trim() || e.note;
  if (patch.forecastImpact) e.forecastImpact = patch.forecastImpact;
  if (patch.reason) e.reason = patch.reason;
  // 팀 (D-81) — 보내면 바꾸고(null·빈 값이면 지움), 노무비·외주비가 아니게 되면 지운다
  // 노무 정산 건은 팀을 정산 창에서만 정한다
  if (e.settle) delete e.team;
  else if (patch.team !== undefined) {
    const t = cleanTeam(e.category, patch.team);
    if (t) e.team = t;
    else delete e.team;
  } else if (e.team && !cleanTeam(e.category, e.team)) delete e.team;
  e.editedAt = nowIso(ctx);
  const after = siteFinancials(db, e.siteId);
  log(db, ctx, "cost_edit", `원가 수정 ${CATEGORY_LABEL[e.category]} → ${fmtMan(e.amount)}${newDate ? ` · 발생일 ${oldDate} → ${newDate}` : ""} · 예상 총원가 ${fmtEok(before.eac)} → ${fmtEok(after.eac)}`, e.siteId, `/sites/${e.siteId}`);
  touch(db, ctx);
  return { db, result: { before, after } };
}

// ───────────────────────── 위험 → 조치 → 결과 → Proof Event ─────────────────────────

export function createAction(
  db0: DemoDB,
  input: { signal: RiskSignal; title?: string; description?: string; assigneeUserId?: string; dueDate?: string; idempotencyKey?: string },
  ctx: Ctx,
) {
  const db = clone(db0);
  claimKey(db, input.idempotencyKey);
  const s = input.signal;
  const title = (input.title ?? s.recommendation.actionTitle).trim();
  if (!title) throw new CommandError("조치 제목을 입력해주세요.", "VALIDATION", { title: "필수" });
  const dup = db.actions.find((a) => a.signalKey === s.key && a.title === title && !["done", "dismissed"].includes(a.status));
  if (dup) throw new CommandError("같은 신호에 같은 조치가 이미 진행 중입니다.", "DUPLICATE");
  if (input.assigneeUserId) checkAssignee(db, input.signal.siteId, input.assigneeUserId);
  const at = nowIso(ctx);
  const f = siteFinancials(db0, s.siteId);
  const status: ActionStatus = input.assigneeUserId ? "assigned" : "recommended";
  const action: ActionItem = {
    id: uid("act"),
    signalKey: s.key,
    rule: s.rule,
    siteId: s.siteId,
    title,
    description: (input.description ?? s.recommendation.description).trim(),
    signalTitle: s.title,
    signalWhy: s.why,
    signalDetectedAt: s.detectedAt,
    causeEntryIds: s.causeEntryIds,
    assigneeUserId: input.assigneeUserId,
    dueDate: input.dueDate,
    status,
    createdAt: at,
    createdBy: ctx.userId,
    approvedBy: ctx.userId,
    kpiBefore: kpiSnapshot(f, at),
    notes: [],
    history: [{ at, by: ctx.userId, to: status, note: "규칙 기반 추천을 사람이 승인해 조치 생성" }],
  };
  db.actions.unshift(action);
  db.signalStates[s.key] = { status: "acknowledged", updatedAt: at, by: ctx.userId };
  const site = requireSite(db, s.siteId);
  log(
    db,
    ctx,
    "action",
    `${site.shortName} 조치 생성: ${title}${input.assigneeUserId ? ` → ${userName(db, input.assigneeUserId)} 배정` : ""}`,
    s.siteId,
    "/insights",
  );
  touch(db, ctx);
  return { db, result: { actionId: action.id } };
}

function requireAction(db: DemoDB, id: string) {
  const a = db.actions.find((x) => x.id === id);
  if (!a) throw new CommandError("조치를 찾을 수 없습니다.", "NOT_FOUND");
  return a;
}

/** 조치 담당자 — 본사 직원이거나 그 현장을 맡은 현장 직원만 (발주처에게 내부 조치가 가던 문제 · D-66 점검 반영) */
function checkAssignee(db: DemoDB, siteId: string, userId: string) {
  const u = db.users.find((x) => x.id === userId);
  if (!u) throw new CommandError("담당자를 찾을 수 없습니다.");
  const site = db.sites.find((s) => s.id === siteId);
  const ok = !u.inactive && (u.role === "ceo" || u.role === "manager" || (u.role === "field" && !!site && worksOnSite(u, site)));
  if (!ok) throw new CommandError(`${u.name}님은 이 조치의 담당자가 될 수 없습니다 — 본사 직원이나 이 현장 담당을 고르세요.`, "VALIDATION", { assigneeUserId: "담당 불가" });
}

export function assignAction(db0: DemoDB, actionId: string, assigneeUserId: string, dueDate: string | undefined, ctx: Ctx) {
  const db = clone(db0);
  const a = requireAction(db, actionId);
  if (a.status === "done") throw new CommandError("완료된 조치는 재배정할 수 없습니다.", "STATE");
  checkAssignee(db, a.siteId, assigneeUserId);
  const from = a.status;
  a.assigneeUserId = assigneeUserId;
  a.dueDate = dueDate || a.dueDate;
  if (a.status === "recommended" || a.status === "on_hold") a.status = "assigned";
  a.history.push({ at: nowIso(ctx), by: ctx.userId, from, to: a.status, note: `담당자 ${userName(db, assigneeUserId)}` });
  log(db, ctx, "action", `조치 담당 배정: ${a.title} → ${userName(db, assigneeUserId)}`, a.siteId, "/insights");
  touch(db, ctx);
  return { db, result: {} };
}

const ALLOWED: Record<ActionStatus, ActionStatus[]> = {
  recommended: ["assigned", "in_progress", "on_hold", "dismissed"],
  assigned: ["in_progress", "on_hold", "dismissed"],
  in_progress: ["on_hold", "assigned"],
  on_hold: ["assigned", "in_progress", "dismissed"],
  done: [],
  dismissed: ["recommended"],
};

export function setActionStatus(db0: DemoDB, actionId: string, to: ActionStatus, note: string | undefined, ctx: Ctx) {
  const db = clone(db0);
  const a = requireAction(db, actionId);
  if (to === "done") throw new CommandError("완료는 결과 입력과 함께 처리합니다.", "STATE");
  if (!ALLOWED[a.status].includes(to)) {
    throw new CommandError(`'${ACTION_STATUS_LABEL[a.status]}' → '${ACTION_STATUS_LABEL[to]}' 변경은 할 수 없습니다.`, "STATE");
  }
  if (to === "dismissed" && !note?.trim()) throw new CommandError("무시 사유를 입력해주세요.", "VALIDATION", { note: "필수" });
  const from = a.status;
  a.status = to;
  a.history.push({ at: nowIso(ctx), by: ctx.userId, from, to, note });
  log(db, ctx, "action", `조치 상태: ${a.title} ${ACTION_STATUS_LABEL[from]} → ${ACTION_STATUS_LABEL[to]}`, a.siteId, "/insights");
  touch(db, ctx);
  return { db, result: {} };
}

export function addActionNote(db0: DemoDB, actionId: string, text: string, photoDataUrl: string | undefined, ctx: Ctx) {
  const db = clone(db0);
  const a = requireAction(db, actionId);
  if (typeof text !== "string" || text.length > 500) throw new CommandError("메모는 500자 이내", "VALIDATION");
  if (!text.trim() && !photoDataUrl) throw new CommandError("메모 또는 사진을 추가해주세요.");
  if (photoDataUrl !== undefined && !validPhoto(photoDataUrl)) throw new CommandError("사진 형식을 확인해 주세요 (JPEG·PNG·WEBP, 2.5MB 이하)", "VALIDATION");
  let photoId: string | undefined;
  if (photoDataUrl) {
    photoId = uid("ph");
    db.photos.push({ id: photoId, siteId: a.siteId, actionId, dataUrl: photoDataUrl, caption: "조치 확인 사진", createdAt: nowIso(ctx), createdBy: ctx.userId });
  }
  a.notes.push({ at: nowIso(ctx), by: ctx.userId, text: text.trim(), photoId });
  log(db, ctx, "action_note", `조치 메모: ${a.title}`, a.siteId, "/my-actions");
  touch(db, ctx);
  return { db, result: {} };
}

export interface CompleteActionInput {
  result: string;
  claimAmount?: number;
  registerChangeOrder?: boolean;
  confirm?: boolean; // 관리자/대표가 결과 확인까지 함께 처리
  idempotencyKey?: string;
}

/** 변경공사 청구 건 이름: 조치 이름이 아니라 공사 범위로 (예: 설계변경 추가공사 — 변경 구간 유리 차액…) */
function changeOrderTitle(db: DemoDB, a: ActionItem): string {
  if (a.rule !== "UNBILLED_CHANGE") return `${a.title} — 청구 검토분`;
  const note = db.costEntries.find((e) => a.causeEntryIds.includes(e.id) && e.note.trim())?.note.replace(/\s*\(개략\)\s*$/, "").trim();
  return `설계변경 추가공사${note ? ` — ${note}` : ""}`;
}

export function completeAction(db0: DemoDB, actionId: string, input: CompleteActionInput, ctx: Ctx) {
  const db = clone(db0);
  claimKey(db, input.idempotencyKey);
  const a = requireAction(db, actionId);
  if (a.status === "done") throw new CommandError("이미 완료된 조치입니다.", "STATE");
  if (a.status === "dismissed") throw new CommandError("무시된 조치는 완료할 수 없습니다.", "STATE");
  if (!input.result?.trim()) throw new CommandError("조치 결과를 입력해주세요.", "VALIDATION", { result: "필수" });
  if (input.registerChangeOrder) validateAmount(input.claimAmount, "claimAmount");
  const at = nowIso(ctx);
  const site = requireSite(db, a.siteId);

  let coId: string | undefined;
  // 같은 원가를 두 번 청구하지 않게 — 기성·수금의 변경공사 보드에서 이미 청구한 원가면 새 건을 만들지 않는다 (D-84 버그 배시 B1 · 이익이 이중으로 잡히던 문제).
  // 현장 직원 화면에는 변경공사가 안 보여 미리 알 수 없으므로 오류로 막지 않고 조치만 완료한다
  const claimedBy = coByEntry(db0);
  const dup = a.causeEntryIds.map((id) => claimedBy.get(id)).find(Boolean);
  if (input.registerChangeOrder && input.claimAmount && !dup) {
    const co: ChangeOrder = {
      id: uid("co"),
      siteId: a.siteId,
      title: changeOrderTitle(db, a),
      amount: input.claimAmount,
      status: "review",
      requestedAt: at,
      sourceEntryIds: a.causeEntryIds,
      sourceActionId: a.id,
      note: "조치 결과로 등록된 변경공사 청구 검토 건 (직접비 기준) — 원청(발주처) 승인 전까지 계약·이익 미반영",
    };
    db.changeOrders.push(co);
    coId = co.id;
  }

  const from = a.status;
  a.status = "done";
  a.result = input.result.trim();
  a.claimAmount = input.registerChangeOrder && !dup ? input.claimAmount : undefined;
  a.changeOrderId = coId ?? (input.registerChangeOrder && dup ? dup.id : undefined);
  a.completedAt = at;
  a.completedBy = ctx.userId;
  a.history.push({ at, by: ctx.userId, from, to: "done", note: input.result.trim() });

  const fAfter = siteFinancials(db, a.siteId);
  const responseMinutes = Math.max(0, Math.round((new Date(at).getTime() - new Date(a.signalDetectedAt).getTime()) / 60000));
  const confirmed = !!input.confirm;
  const proof: ProofEvent = {
    proof_event_id: uid("pe"),
    event_type: "RISK_RESPONSE",
    site_id: a.siteId,
    trigger: a.signalTitle,
    decision: a.title,
    decision_method: DECISION_METHOD,
    why: a.signalWhy,
    human_approval: { by: a.approvedBy, at: a.createdAt },
    action: `${a.title}${a.assigneeUserId ? ` (담당: ${userName(db, a.assigneeUserId)})` : ""}`,
    action_id: a.id,
    result: input.result.trim() + (coId ? ` · 변경공사 청구 검토 ${fmtMan(input.claimAmount ?? 0)} 등록(승인 전, 이익 미반영)` : input.registerChangeOrder && dup ? ` · 이미 변경공사 ‘${dup.title}’로 청구함` : ""),
    kpi_before: {
      "예상이익률": fmtPct(a.kpiBefore.marginPct),
      "예상이익": fmtEok(a.kpiBefore.expectedProfit),
      "예상 총원가": fmtEok(a.kpiBefore.eac),
      "청구 검토·승인대기 변경공사": fmtMan(a.kpiBefore.pendingClaimAmount),
    },
    kpi_after: {
      "예상이익률": fmtPct(fAfter.marginPct),
      "예상이익": fmtEok(fAfter.expectedProfit),
      "예상 총원가": fmtEok(fAfter.eac),
      "청구 검토·승인대기 변경공사": fmtMan(fAfter.pendingChangeAmount),
    },
    data_source: IS_LIVE ? "LIVE" : "DEMO_LOCAL",
    user_id: ctx.userId,
    created_at: at,
    result_confirmed_at: confirmed ? at : undefined,
    confirmed_by: confirmed ? ctx.userId : undefined,
    evidence_link: `/sites/${a.siteId}`,
    status: confirmed ? "confirmed" : "recorded",
    response_minutes: responseMinutes,
  };
  db.proofEvents.unshift(proof);
  a.proofEventId = proof.proof_event_id;
  log(db, ctx, "proof", `${site.shortName} 조치 완료 → 성과 기록 (${confirmed ? "결과 확인" : "확인 대기"})`, a.siteId, "/evidence");
  touch(db, ctx);
  return { db, result: { proofEventId: proof.proof_event_id, changeOrderId: coId } };
}

export function confirmProofEvent(db0: DemoDB, proofId: string, ctx: Ctx) {
  const db = clone(db0);
  const p = db.proofEvents.find((x) => x.proof_event_id === proofId);
  if (!p) throw new CommandError("조치 성과 기록을 찾을 수 없습니다.", "NOT_FOUND");
  if (p.status === "confirmed") throw new CommandError("이미 결과 확인된 기록입니다.", "STATE");
  p.status = "confirmed";
  p.result_confirmed_at = nowIso(ctx);
  p.confirmed_by = ctx.userId;
  log(db, ctx, "proof", `조치 성과 기록 결과 확인: ${p.decision}`, p.site_id, "/evidence");
  touch(db, ctx);
  return { db, result: {} };
}

// ───────────────────────── 파트너 포털 Closed Loop ─────────────────────────

export function createPartnerRequest(
  db0: DemoDB,
  input: { idempotencyKey: string; siteId: string; title: string; description: string; desiredDate?: string; type?: PartnerRequest["type"]; item?: string; qty?: string; location?: string; photoDataUrls?: string[]; reopenedFrom?: string },
  ctx: Ctx,
) {
  const errors: Record<string, string> = {};
  const type = input.type ?? "change_review";
  // ‘toString’ 같은 이름이 유형으로 들어가지 않게 (D-68 점검 반영)
  if (typeof type !== "string" || !Object.hasOwn(PARTNER_TYPE_LABEL, type)) throw new CommandError("요청 유형을 확인해주세요.", "VALIDATION", { type: "알 수 없는 유형" });
  // 하자보수 (D-68): 위치는 꼭, 사진은 3장까지
  const defect = type === "defect";
  const location = defect ? String(input.location ?? "").trim() : "";
  const photos = defect && Array.isArray(input.photoDataUrls) ? input.photoDataUrls : [];
  if (defect && !location) errors.location = "하자가 있는 곳을 적어주세요. (예: 3층 302호 창호)";
  if (location.length > 60) errors.location = "위치는 60자 이내";
  if (photos.length > 3) errors.photos = "사진은 3장까지 보낼 수 있습니다.";
  else if (photos.some((p) => !validPhoto(p))) errors.photos = "사진 형식을 확인해 주세요 (JPEG·PNG·WEBP, 2.5MB 이하)";
  const goods = type === "quote" || type === "order";
  const item = goods ? String(input.item ?? "").trim() : "";
  const qty = goods ? String(input.qty ?? "").trim() : "";
  if (goods && !item) errors.item = "품목·사양을 입력해주세요.";
  if (item.length > 60) errors.item = "품목·사양은 60자 이내";
  if (type === "order" && !qty) errors.qty = "주문 수량을 입력해주세요.";
  if (qty.length > 30) errors.qty = "수량은 30자 이내";
  if (input.desiredDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.desiredDate)) errors.desiredDate = "날짜 형식을 확인해주세요.";
  // 이미 지난 희망일은 받지 않는다 — 본사 화면에서 말없이 빠지던 문제 (D-68 점검 반영)
  else if (input.desiredDate && input.desiredDate < todayIso(ctx.now)) errors.desiredDate = "희망일은 오늘이나 그 뒤로 골라 주세요.";
  // ‘아직 문제가 있어요’ 재요청: 본인이 보낸 같은 현장의 하자보수 요청만 (D-68 점검 반영)
  const reopened = defect && typeof input.reopenedFrom === "string" ? db0.partnerRequests.find((x) => x.id === input.reopenedFrom) : undefined;
  if (input.reopenedFrom && (!reopened || reopened.type !== "defect" || reopened.siteId !== input.siteId || reopened.partnerUserId !== ctx.userId)) throw new CommandError("다시 요청할 원래 요청을 찾을 수 없습니다.", "NOT_FOUND");
  const user = db0.users.find((u) => u.id === ctx.userId);
  if (user?.role === "partner" && !user.partnerSiteIds?.includes(input.siteId)) throw new CommandError("이 현장에 대한 요청 권한이 없습니다.", "STATE");
  requireSite(db0, input.siteId);
  if (!input.title?.trim()) errors.title = "요청 제목을 입력해주세요.";
  if (input.title?.length > 80) errors.title = "제목은 80자 이내";
  if (!input.description?.trim()) errors.description = "요청 내용을 입력해주세요.";
  if (input.description?.length > 800) errors.description = "내용은 800자 이내";
  if (Object.keys(errors).length) throw new CommandError("입력값을 확인해주세요.", "VALIDATION", errors);
  const db = clone(db0);
  claimKey(db, input.idempotencyKey);
  const at = nowIso(ctx);
  const req: PartnerRequest = {
    id: uid("pr"),
    siteId: input.siteId,
    partnerUserId: ctx.userId,
    type,
    title: input.title.trim(),
    description: input.description.trim(),
    ...(item ? { item } : {}),
    ...(qty ? { qty } : {}),
    ...(location ? { location } : {}),
    ...(reopened ? { reopenedFrom: reopened.id } : {}),
    desiredDate: input.desiredDate || undefined,
    status: "received",
    createdAt: at,
    updatedAt: at,
    history: [{ at, status: "received", by: ctx.userId }],
  };
  if (photos.length) {
    req.photoIds = photos.map((dataUrl) => {
      const id = uid("ph");
      db.photos.push({ id, siteId: input.siteId, partnerRequestId: req.id, dataUrl, caption: `발주처 첨부 · ${req.title}`.slice(0, 80), createdAt: at, createdBy: ctx.userId });
      return id;
    });
  }
  db.partnerRequests.unshift(req);
  const site = requireSite(db, input.siteId);
  log(db, ctx, "partner", `발주처 ${PARTNER_TYPE_LABEL[type]} 접수: ${site.shortName} · ${req.title}`, input.siteId, type === "defect" ? "/defects" : "/insights#requests");
  touch(db, ctx);
  return { db, result: { requestId: req.id } };
}

export function updatePartnerRequest(
  db0: DemoDB,
  requestId: string,
  input: { status: PartnerRequestStatus; reply?: string; registerChangeOrder?: { title: string; amount: number }; sharePhotoIds?: string[]; closeWithoutRepair?: boolean },
  ctx: Ctx,
) {
  const db = clone(db0);
  const r = db.partnerRequests.find((x) => x.id === requestId);
  if (!r) throw new CommandError("요청을 찾을 수 없습니다.", "NOT_FOUND");
  // 보수 완료 사진 (D-68): 이 요청으로 만든 작업지시의 완료 사진만, 회신과 함께 발주처에 공개
  const share = Array.isArray(input.sharePhotoIds) ? [...new Set(input.sharePhotoIds.map(String))] : [];
  if (share.length) {
    if (input.status !== "answered") throw new CommandError("보수 사진은 회신할 때 함께 보냅니다.", "STATE");
    const wo = (db.workOrders ?? []).find((w) => w.id === r.linkedWorkOrderId);
    // 보완 요청으로 되돌린 작업지시의 예전 사진은 보내지 않는다 (D-68 점검 반영)
    if (!wo || (wo.status !== "done" && wo.status !== "confirmed")) throw new CommandError("보수 작업지시가 끝난 뒤에 보수 사진을 보낼 수 있습니다.", "STATE");
    const allowed = new Set(wo.donePhotoIds ?? []);
    if (share.length > 3 || share.some((id) => !allowed.has(id))) throw new CommandError("보수 작업지시의 완료 사진만 3장까지 보낼 수 있습니다.", "VALIDATION", { sharePhotoIds: "사진 확인" });
  }
  // 하자보수: 보수 전에 일정 안내로 회신했어도, 보수가 끝나면 보수 사진과 함께 한 번 더 회신할 수 있다 (D-68 점검 반영)
  // (현장이 다시 끝냈는데 아직 회신하지 않은 경우 = ‘마무리 확인 중’도 사진 없이 다시 회신할 수 있다)
  // 점검 11차: 보수가 끝났는데 그 뒤 회신이 없으면(일정 안내 회신 뒤 작업지시 화면에서 완료 확인) 보수 완료 회신을 받는다 ·
  // 일정 안내만 하고 작업지시 없이 끝내는 회신(‘처리 끝’)도 받는다 (하자보수 화면의 ‘작업지시 없이 회신하기’가 늘 막히던 문제)
  const liveWo = r.linkedWorkOrderId ? (db.workOrders ?? []).find((w) => w.id === r.linkedWorkOrderId) : undefined;
  const repairStage = partnerRepairView(db, r)?.stage;
  const followUp =
    r.status === "answered" &&
    input.status === "answered" &&
    r.type === "defect" &&
    (share.length > 0 || repairStage === "checking" || (repairStage === "done" && !!liveWo && !repliedAfterDone(liveWo, r)) || (input.closeWithoutRepair === true && !liveWo && !r.closedWithoutRepair));
  const order: PartnerRequestStatus[] = ["received", "reviewing", "answered"];
  if (!followUp && order.indexOf(input.status) <= order.indexOf(r.status)) throw new CommandError("이미 처리된 단계입니다.", "STATE");
  if (input.status === "answered" && !input.reply?.trim()) throw new CommandError("회신 내용을 입력해주세요.", "VALIDATION", { reply: "필수" });
  const at = nowIso(ctx);
  if (input.registerChangeOrder) {
    // 요청 하나에 변경공사는 하나 — 검토·회신 단계에서 두 번 등록되던 문제 (D-66 점검 반영)
    if (r.linkedChangeOrderId && db.changeOrders.some((c) => c.id === r.linkedChangeOrderId)) throw new CommandError("이 요청으로 이미 등록한 변경공사가 있습니다.", "DUPLICATE");
    if (typeof input.registerChangeOrder.title !== "string") input.registerChangeOrder.title = "";
    if (input.registerChangeOrder.title.length > 80) throw new CommandError("변경공사 제목은 80자 이내", "VALIDATION", { coTitle: "80자 이내" });
    validateAmount(input.registerChangeOrder.amount, "coAmount");
    const co: ChangeOrder = {
      id: uid("co"),
      siteId: r.siteId,
      title: input.registerChangeOrder.title.trim() || r.title,
      amount: input.registerChangeOrder.amount,
      status: "review",
      requestedAt: at,
      sourceEntryIds: [],
      sourcePartnerRequestId: r.id,
      note: "발주처 요청에서 등록된 변경공사 검토 건 — 승인 전 계약·이익 미반영",
    };
    db.changeOrders.push(co);
    r.linkedChangeOrderId = co.id;
  }
  r.status = input.status;
  r.updatedAt = at;
  if (input.reply?.trim()) {
    r.reply = input.reply.trim();
    r.repliedBy = ctx.userId;
  }
  // 접수 → 바로 회신: ‘검토 중’ 단계도 같은 시각으로 남긴다 (회신 창이 두 번 나눠 보내다 막히던 문제 · D-68 점검 반영)
  if (input.status === "answered" && !r.history.some((h) => h.status === "reviewing")) r.history.push({ at, status: "reviewing", by: ctx.userId });
  r.history.push({ at, status: input.status, by: ctx.userId, note: input.reply?.trim() });
  // 하자보수를 작업지시 없이 끝냄 — 이렇게 표시해야 ‘처리 끝’으로 본다 (일정 안내 회신만으로 ‘보수 완료’가 되던 문제 · D-69 점검 반영)
  if (input.closeWithoutRepair === true) {
    // 작업지시가 지워졌으면(번호만 남음) 작업지시 없는 것으로 본다 (점검 11차)
    if (r.type !== "defect" || input.status !== "answered" || liveWo) throw new CommandError("작업지시 없이 끝내기는 작업지시를 보내지 않은 하자보수 회신에서만 됩니다.", "STATE");
    r.closedWithoutRepair = true;
  }
  if (share.length) {
    const caption = `보수 완료 · ${r.title}`.slice(0, 60);
    for (const p of db.photos) if (share.includes(p.id)) Object.assign(p, { shared: { at, by: ctx.userId, caption }, sharedOnce: true as const });
    // 앞서 보낸 보수 사진도 그대로 그 발주처에게만 (목록에서 빠지면 ‘공정 사진’으로 섞여 보이므로 합친다)
    r.replyPhotoIds = [...new Set([...(r.replyPhotoIds ?? []), ...share])];
  }
  const site = requireSite(db, r.siteId);
  log(db, ctx, "partner", `발주처 요청 ${PARTNER_STATUS_LABEL[input.status]}: ${site.shortName} · ${r.title}`, r.siteId, "/partner");
  touch(db, ctx);
  return { db, result: {} };
}

/** 발주처: 회신(보수 완료)을 확인했다고 남긴다 — 하자 이력의 마지막 단계 (D-68) */
export function confirmPartnerRequest(db0: DemoDB, input: { requestId: string; note?: string }, ctx: Ctx) {
  const db = clone(db0);
  const r = db.partnerRequests.find((x) => x.id === input.requestId);
  if (!r) throw new CommandError("요청을 찾을 수 없습니다.", "NOT_FOUND");
  if (r.partnerUserId !== ctx.userId) throw new CommandError("본인이 보낸 요청만 확인할 수 있습니다.", "STATE");
  if (r.status !== "answered") throw new CommandError("회신을 받은 뒤에 확인할 수 있습니다.", "STATE");
  if (r.confirmedAt) throw new CommandError("이미 확인한 요청입니다.", "STATE");
  // 하자보수는 보수 작업이 끝난 뒤에 확인 (일정 안내 회신만 받고 ‘보수 확인’이 되던 문제 · D-68 점검 반영)
  const repair = partnerRepairView(db, r);
  // 보수 완료 회신을 받은 뒤에 — 일정 안내 회신만 있는데 본사가 작업지시를 확인한 경우는 아직 아님 (점검 11차)
  if (repair && !repairConfirmable(db, r)) throw new CommandError("보수가 끝난 뒤에 확인할 수 있습니다.", "STATE");
  // 작업지시 없는 하자보수는 본사가 ‘처리 끝’으로 회신했을 때만 확인 (일정 안내 회신에는 확인 버튼 없음 · D-69 점검 반영)
  if (r.type === "defect" && !repair && !r.closedWithoutRepair) throw new CommandError("보수가 끝난 뒤에 확인할 수 있습니다.", "STATE");
  if (db.partnerRequests.some((x) => x.reopenedFrom === r.id)) throw new CommandError("다시 요청한 건으로 이어서 처리 중입니다.", "STATE");
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (note.length > 200) throw new CommandError("남길 말은 200자 이내", "VALIDATION", { note: "200자 이내" });
  const at = nowIso(ctx);
  r.confirmedAt = at;
  if (note) r.confirmNote = note;
  r.updatedAt = at;
  r.history.push({ at, status: "answered", by: ctx.userId, note: note ? `발주처 확인 · ${note}` : "발주처 확인" });
  const site = requireSite(db, r.siteId);
  log(db, ctx, "partner", `발주처 확인: ${site.shortName} · ${r.title}`, r.siteId, r.type === "defect" ? "/defects" : "/insights#requests");
  touch(db, ctx);
  return { db, result: {} };
}

// ───────────────────────── 정산: 변경공사·기성·입금 ─────────────────────────

/** 상태를 바꿀 때 함께 남기는 것 (D-84) — 메모(일부 승인·반려는 사유 필수) · 발주처 청구 때 다음 확인할 날 */
export interface ChangeOrderStatusExtra {
  note?: string;
  followUp?: string;
  /** 실제로 청구·승인·반려한 날 (YYYY-MM-DD · 없으면 오늘) — 금요일 청구를 월요일에 넣어도 며칠째·이익 반영 달이 맞게 (D-84 공무 점검) */
  date?: string;
  /** 승인 근거 (D-84 대표 점검) */
  basis?: "contract" | "letter" | "verbal";
}

const APPROVAL_BASES = new Set(["contract", "letter", "verbal"]);

export function setChangeOrderStatus(db0: DemoDB, coId: string, status: ChangeOrderStatus, approvedAmount: number | undefined, ctx: Ctx, addedCost?: { category: CostCategory; amount: number }, extra: ChangeOrderStatusExtra = {}) {
  const db = clone(db0);
  const co = db.changeOrders.find((x) => x.id === coId);
  if (!co) throw new CommandError("변경공사를 찾을 수 없습니다.", "NOT_FOUND");
  if (co.status === "approved" || co.status === "rejected") throw new CommandError("이미 결정된 변경공사입니다.", "STATE");
  if (status === "review") throw new CommandError("검토 단계로 되돌릴 수 없습니다.", "STATE");
  if (!(["submitted", "approved", "rejected"] as string[]).includes(status)) throw new CommandError("상태를 확인해 주세요.", "VALIDATION", { status: "청구·승인·반려" });
  if (status === "submitted" && co.status === "submitted") throw new CommandError("이미 발주처에 청구한 변경공사입니다.", "STATE");
  // 사유·다음 확인할 날 (D-84) — 일부 승인·반려는 왜 그런지 남긴다(나중에 다시 청구·협의할 근거)
  const note = typeof extra.note === "string" ? tidyName(extra.note, 1000) : "";
  if (Array.from(note).length > 200) throw new CommandError("사유는 200자 이내로 적어 주세요.", "VALIDATION", { note: "200자 이내" });
  // 승인 금액을 먼저 본다 — 비우거나 0이면 사유 칸이 아니라 금액 칸에 오류 (D-84 버그 배시)
  if (status === "approved" && approvedAmount !== undefined) {
    validateAmount(typeof approvedAmount === "number" ? Math.abs(approvedAmount) : approvedAmount, "approvedAmount");
    // 청구보다 많이 승인하는 일은 드물고, 0 하나 더 누른 실수가 계약·이익에 바로 들어간다 — 더 받으면 새 변경공사로
    if (Math.abs(approvedAmount) > Math.abs(co.amount)) throw new CommandError(`승인 금액이 청구 금액(${fmtMan(Math.abs(co.amount))})보다 큽니다. 더 받기로 했으면 차액은 새 변경공사로 만드세요.`, "VALIDATION", { approvedAmount: "청구 금액 이하" });
  }
  const partial = status === "approved" && approvedAmount !== undefined && Math.abs(approvedAmount) !== Math.abs(co.amount);
  if ((status === "rejected" || partial) && Array.from(note).length < 2)
    throw new CommandError(status === "rejected" ? "반려 사유를 적어 주세요 (예: 원청 설계 범위 안이라 불인정 — 다시 청구 근거)." : "요청과 다른 금액으로 승인한 사유를 적어 주세요 (예: 원청 단가 협의로 5% 감액).", "VALIDATION", { note: "사유 필수" });
  if (extra.followUp !== undefined && status !== "submitted") throw new CommandError("다음 확인할 날은 발주처에 청구할 때만 정합니다.", "VALIDATION", { followUp: "청구 때만" });
  const fe = followUpError(extra.followUp, todayIso(ctx.now));
  if (fe) throw new CommandError(fe, "VALIDATION", { followUp: fe });
  if (extra.basis !== undefined && status !== "approved") throw new CommandError("승인 근거는 승인할 때만 고릅니다.", "VALIDATION", { basis: "승인 때만" });
  if (extra.basis !== undefined && !APPROVAL_BASES.has(extra.basis as string)) throw new CommandError("승인 근거를 골라 주세요.", "VALIDATION", { basis: "근거" });
  // 실제로 한 날 — 오늘이나 지난 날, 등록한 날(결정은 청구한 날) 이후
  const kstDay = (iso: string) => todayIso(new Date(iso));
  const today = todayIso(ctx.now);
  let when = nowIso(ctx);
  let day = today;
  if (extra.date !== undefined && extra.date !== today) {
    if (!pastCalendarDate(extra.date, ctx)) throw new CommandError("날짜는 오늘이나 지난 날로 적어 주세요.", "VALIDATION", { date: "오늘 이전" });
    const floor = status !== "submitted" && co.submittedAt ? kstDay(co.submittedAt) : kstDay(co.requestedAt);
    if (extra.date < floor) throw new CommandError(`날짜는 ${status !== "submitted" && co.submittedAt ? "발주처에 청구한 날" : "변경공사를 등록한 날"}(${floor}) 이후로 적어 주세요.`, "VALIDATION", { date: "등록·청구 이후" });
    day = extra.date;
    when = `${extra.date}T03:00:00.000Z`; // 그날 한국 시간 정오
  }
  // 승인할 때 이 공사에 들어갈 예상 원가(선택) — 잔여예상원가에 더한다. 없으면 승인액 전부가 이익으로 잡히던 문제 (D-78 첫 달 리허설)
  if (addedCost !== undefined && addedCost !== null) {
    if (status !== "approved") throw new CommandError("예상 원가는 승인할 때만 넣습니다.", "VALIDATION", { addedCost: "승인 때만" });
    if (typeof addedCost !== "object" || !COST_CATEGORIES.includes(addedCost.category)) throw new CommandError("원가 항목을 골라 주세요.", "VALIDATION", { addedCostCategory: "항목" });
    validateAmount(addedCost.amount, "addedCostAmount");
  }
  const before = siteFinancials(db0, co.siteId);
  co.status = status;
  // 감액 변경공사(가져온 이력의 − 금액, D-77): 승인 금액도 감액으로 — 크기만 검사한다
  if (status === "approved") co.approvedAmount = co.amount < 0 ? -validateAmount(Math.abs(approvedAmount ?? co.amount), "approvedAmount") : validateAmount(approvedAmount ?? co.amount, "approvedAmount");
  if (status === "approved" || status === "rejected") co.decidedAt = when;
  if (status === "submitted") co.submittedAt = when;
  if (status === "approved" && extra.basis) co.approvalBasis = extra.basis;
  if (status === "approved") {
    // 승인 전 문구가 승인 뒤에도 남던 문제 — 결정 기록으로 바꾼다
    co.note = co.note.replace(/\s*—?\s*(원청\(발주처\) )?승인 전(까지)? 계약·이익 미반영/, "").trim();
    if (addedCost) {
      const fc = db.forecasts.find((f) => f.siteId === co.siteId && f.category === addedCost.category);
      if (fc) fc.remaining += addedCost.amount;
      else db.forecasts.push({ siteId: co.siteId, category: addedCost.category, remaining: addedCost.amount, basisDate: todayIso(ctx.now), basisAt: nowIso(ctx), note: `변경공사 ‘${co.title}’ 예상 원가` });
      co.addedCost = { category: addedCost.category, amount: addedCost.amount };
    }
  }
  co.statusChangedAt = nowIso(ctx);
  if (status === "submitted") {
    if (extra.followUp) co.nextFollowUp = extra.followUp;
  } else {
    delete co.nextFollowUp;
    if (note) co.decisionNote = note;
  }
  pushCoLog(co, {
    at: nowIso(ctx),
    by: ctx.userId,
    date: day,
    kind: status,
    note:
      status === "approved"
        ? `${partial ? `요청 ${fmtMan(co.amount)} → ` : ""}승인 ${fmtMan(co.approvedAmount ?? co.amount)}${extra.basis ? ` · ${APPROVAL_BASIS_LABEL[extra.basis]}` : ""}${note ? ` — ${note}` : ""}`
        : note,
  });
  const after = siteFinancials(db, co.siteId);
  const site = requireSite(db, co.siteId);
  log(
    db,
    ctx,
    "change_order",
    status === "approved"
      ? `${site.shortName} 변경공사 ${co.amount < 0 ? "감액 " : ""}승인 ${fmtMan(co.approvedAmount ?? 0)}${co.addedCost ? ` (예상 원가 ${CATEGORY_LABEL[co.addedCost.category]} ${fmtMan(co.addedCost.amount)})` : ""} → 변경 반영 계약 ${fmtEok(before.adjustedContract)} → ${fmtEok(after.adjustedContract)}, 이익률 ${fmtPct(before.marginPct)} → ${fmtPct(after.marginPct)}`
      : `${site.shortName} 변경공사 ${status === "submitted" ? "발주처 청구" : "반려"}: ${co.title}`,
    co.siteId,
    "/finance",
  );
  touch(db, ctx);
  return { db, result: { before, after } };
}

export function addBilling(db0: DemoDB, input: { siteId: string; amount: number; billedDate: string; /** 받기로 한 날 (선택 · D-111) */ dueDate?: string; idempotencyKey?: string }, ctx: Ctx) {
  requireSite(db0, input.siteId);
  validateAmount(input.amount);
  if (!pastCalendarDate(input.billedDate, ctx)) throw new CommandError("청구일을 확인해주세요 (오늘 이후 날짜는 안 됩니다).", "VALIDATION", { billedDate: "날짜 확인" });
  if (input.dueDate !== undefined) {
    const e = collectDueError(input.dueDate, input.billedDate, todayIso(ctx.now));
    if (e) throw new CommandError(`받기로 한 날: ${e}`, "VALIDATION", { dueDate: e });
  }
  {
    // 확정 기성 합계가 변경 반영 계약금액의 120%를 넘으면 단위 실수로 본다
    const f = siteFinancials(db0, input.siteId);
    const cap = Math.max(f.adjustedContract + f.pendingChangeAmount, f.adjustedContract) * 1.2;
    if (f.adjustedContract > 0 && f.billed + input.amount > cap)
      throw new CommandError(`기성 합계가 계약금액(변경 포함)의 120%를 넘습니다 (${fmtEok(f.billed + input.amount)}) — 금액 단위를 확인해주세요.`, "VALIDATION", { amount: "계약 대비 과다" });
  }
  const db = clone(db0);
  claimKey(db, input.idempotencyKey);
  const round = db.billings.filter((b) => b.siteId === input.siteId).length + 1;
  db.billings.push({ id: uid("bill"), siteId: input.siteId, round, amount: input.amount, billedDate: input.billedDate, status: "confirmed", ...(input.dueDate ? { dueDate: input.dueDate } : {}), createdAt: nowIso(ctx), createdBy: ctx.userId });
  // 차수는 날짜 순서로 (지난 날짜로 넣으면 ‘3차 9/28’이 ‘1차 9/30’보다 앞서던 문제 · 가져오기와 같은 규칙 · D-83 버그 배시)
  db.billings
    .filter((b) => b.siteId === input.siteId)
    .sort((a, b) => a.billedDate.localeCompare(b.billedDate) || (a.round || 999) - (b.round || 999))
    .forEach((b, i) => (b.round = i + 1));
  const site = requireSite(db, input.siteId);
  log(db, ctx, "billing", `${site.shortName} ${round}차 기성청구 확정 ${fmtMan(input.amount)}`, input.siteId, "/finance");
  touch(db, ctx);
  return { db, result: {} };
}

// 입금 등록은 moneyCommands.addPayment (D-89 — 발주처가 뗀 유보금·공제와 함께)

export function setThresholds(db0: DemoDB, t: Partial<RiskThresholds>, ctx: Ctx) {
  const vals = Object.values(t);
  if (vals.some((v) => typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 365)) throw new CommandError("기준값은 0~365 범위 숫자");
  // 0이면 차이가 조금만 있어도 모든 현장이 ‘경고’가 된다 (리뷰 반영 D-63)
  if (t.billingLagPp !== undefined && t.billingLagPp < 1) throw new CommandError("공정 대비 기성 청구 지연 기준은 1%p 이상");
  const db = clone(db0);
  // 고친 기준만 받아도 나머지는 그대로 (D-131)
  db.thresholds = { ...db.thresholds, ...t };
  log(db, ctx, "settings", "위험 판단 기준(DEMO) 변경");
  touch(db, ctx);
  return { db, result: {} };
}

// ───────────────────────── CSV 가져오기 ─────────────────────────

export interface CsvCostRow {
  line: number;
  site_code: string;
  date: string;
  category: CostCategory;
  amount: number;
  forecast_impact: Exclude<ForecastImpact, "baseline">;
  reason: CostReason;
  note: string;
}

export function importCostRows(db0: DemoDB, rows: CsvCostRow[], idempotencyKey: string, ctx: Ctx) {
  if (!Array.isArray(rows) || !rows.length) throw new CommandError("가져올 행이 없습니다.");
  if (rows.length > 500) throw new CommandError("한 번에 최대 500행까지 가져올 수 있습니다.");
  // 서버는 브라우저 검증을 믿지 않고 행마다 다시 확인한다
  const IMPACTS = ["additional", "within_forecast"];
  const REASONS = ["design_change", "price_increase", "quantity_increase", "rework", "schedule", "planned", "other"];
  rows.forEach((r, i) => {
    const at = `${r?.line ?? i + 2}행`;
    if (!r || typeof r !== "object") throw new CommandError(`${at}: 형식 오류`, "VALIDATION");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date))) throw new CommandError(`${at}: 날짜 형식 YYYY-MM-DD`, "VALIDATION");
    if (!COST_CATEGORIES.includes(r.category)) throw new CommandError(`${at}: 알 수 없는 원가 항목`, "VALIDATION");
    if (!Number.isInteger(r.amount) || r.amount <= 0 || r.amount > MAX_AMOUNT) throw new CommandError(`${at}: 금액 확인`, "VALIDATION");
    if (!IMPACTS.includes(r.forecast_impact)) throw new CommandError(`${at}: 성격(additional·within_forecast) 확인`, "VALIDATION");
    if (!REASONS.includes(r.reason)) throw new CommandError(`${at}: 사유 확인`, "VALIDATION");
    if (typeof r.note !== "string" || r.note.length > 200) throw new CommandError(`${at}: 메모 200자 이내`, "VALIDATION");
  });
  const db = clone(db0);
  claimKey(db, idempotencyKey);
  const at = nowIso(ctx);
  const touched = new Set<string>();
  for (const r of rows) {
    const site = db.sites.find((s) => s.code === r.site_code);
    if (!site) throw new CommandError(`${r.line}행: 현장코드를 찾을 수 없습니다.`);
    db.costEntries.push({
      id: uid("ce"),
      siteId: site.id,
      category: r.category,
      amount: r.amount,
      date: r.date,
      forecastImpact: r.forecast_impact,
      reason: r.reason,
      note: r.note || "CSV 가져오기",
      source: "CSV",
      createdBy: ctx.userId,
      createdAt: at,
      status: "active",
    });
    touched.add(site.shortName);
  }
  log(db, ctx, "csv", `CSV 원가 ${rows.length}건 가져오기 (${[...touched].join(", ")})`, undefined, "/settings");
  touch(db, ctx);
  return { db, result: { count: rows.length } };
}
