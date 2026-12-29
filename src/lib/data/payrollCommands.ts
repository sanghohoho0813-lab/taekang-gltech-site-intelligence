/**
 * 노무비 지급명세서 올리기·취소 (D-98) — 본사(대표·본사관리자)만
 *
 * 브라우저가 명세서에서 뽑은 ‘집계’만 받는다. 서버(그리고 DEMO 브라우저)는 여기서 다시 거른다:
 * 정해진 칸만 새로 만들어 담고(그 밖의 값은 버림), 글자 칸에 주민번호·휴대폰 번호 모양이 있으면 받지 않는다.
 *
 * 현장 원가 반영: 명세서 지급액 − 그 달 이미 들어온 직영 노무비 = 더할 노무비 (모자란 만큼만 · payrollApply.ts)
 * 같은 달을 다시 올리면 앞 명세서로 넣은 노무비를 무효로 하고 새로 맞춘다. 취소하면 넣은 노무비를 무효로 하고, 명세서가 대신했던 노무 정산을 되살린다.
 */
import type { CostEntry, DemoDB, LaborStatement, LaborStatementDraft, LaborStatementSite, PayCheck } from "@/lib/domain/types";
import { fmtDate, fmtMan, josa, todayIso } from "@/lib/domain/format";
import { uid } from "@/lib/domain/ids";
import { laborEstimate } from "@/lib/domain/labor";
import { cleanFileName, maskDigits } from "@/lib/domain/payroll";
import { activeStatement, statementApplyPlan, statementMonthBounds } from "@/lib/domain/payrollApply";
import { CommandError, MAX_AMOUNT, claimKey, clone, log, nowIso, touch, type Ctx } from "./commands";

const MAX_SITES = 60;
const MAX_PEOPLE = 5_000;
const MAX_MANDAYS = 200_000;
const MAX_RATE = 5_000_000;
/** 글자 칸에 있으면 안 되는 것 — 주민등록번호·휴대폰 번호 모양 (가린 뒤에도 남으면 받지 않는다) */
const PII = [/\d{6}\s*-\s*[1-8]\d{6}/, /\b\d{6}[1-8]\d{6}\b/, /01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/];

/** 어느 칸이 틀렸는지 사람이 읽을 수 있게 — 화면에 그대로 보인다 */
const LABEL: Record<string, string> = {
  gross: "지급액",
  net: "실지급액",
  nontax: "비과세",
  deductTotal: "공제 합계",
  deductions: "공제액",
  people: "사람 수",
  manDays: "공수",
  rate: "단가",
  rows: "줄 수",
  dayCount: "출력 일수",
};
const labelOf = (field: string) => LABEL[field.split(".").pop() ?? ""] ?? "";
const bad = (field: string): never => {
  throw new CommandError("명세서 집계 형식이 맞지 않습니다. 화면을 새로 고친 뒤 다시 올려 주세요.", "VALIDATION", { statement: field });
};
/** 숫자 칸 — 마이너스·너무 큰 값은 어느 칸인지 말해 준다 (그 밖의 형식 오류는 bad) */
const num = (v: unknown, field: string, max: number): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) return bad(field);
  const l = labelOf(field);
  if (v < 0) throw new CommandError(`명세서의 ${l || "숫자"}에 마이너스 값이 있습니다. 세무사 사무실 명세서에서 마이너스(환급·정정) 줄을 확인한 뒤, 정정된 명세서로 올려 주세요.`, "VALIDATION", { statement: field });
  if (v > max) throw new CommandError(`명세서의 ${l || "숫자"}가 너무 큽니다. 노무비 명세서가 맞는지 확인해 주세요.`, "VALIDATION", { statement: field });
  return v;
};
const int = (v: unknown, field: string, max: number): number => {
  const n = num(v, field, max);
  return Number.isInteger(n) ? n : bad(field);
};
const dec = (v: unknown, field: string, max: number): number => Math.round(num(v, field, max) * 10) / 10;
const text = (v: unknown, field: string, max: number, required = false): string => {
  if (v === undefined || v === null) return required ? bad(field) : "";
  if (typeof v !== "string") return bad(field);
  const s = maskDigits(v.replace(/[\u0000-\u001f]/g, " ")).trim().slice(0, max);
  if (required && !s) return bad(field);
  if (PII.some((re) => re.test(s))) throw new CommandError("개인정보(주민번호·전화번호)로 보이는 글자가 들어 있어 받지 않았습니다. 명세서는 집계만 올립니다.", "VALIDATION", { statement: field });
  return s;
};
const arr = (v: unknown, field: string, max: number): unknown[] => (Array.isArray(v) && v.length <= max ? v : bad(field));
const obj = (v: unknown, field: string): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : bad(field));
const iso = (v: unknown, field: string): string => {
  if (v === "" || v === undefined) return "";
  // 모양뿐 아니라 실제 있는 날짜인지 (2026-13-45 같은 값은 받지 않음)
  const t = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN;
  if (Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v) return v as string;
  return bad(field);
};

/** 받은 집계를 정해진 칸만 다시 만들어 담는다 (그 밖의 값은 버린다) */
export function cleanStatementDraft(raw: unknown): LaborStatementDraft {
  const o = obj(raw, "statement");
  const month = typeof o.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(o.month) ? o.month : bad("month");
  const mb = statementMonthBounds(month);
  const d = obj(o.deductions, "deductions");
  const q = obj(o.quality, "quality");
  if (Array.isArray(o.sites) && o.sites.length > MAX_SITES)
    throw new CommandError(`명세서의 현장(시트)이 ${MAX_SITES}곳을 넘습니다. 한 달 명세서가 맞는지 확인하고, 맞다면 미래AI랩에 알려 주세요.`, "VALIDATION", { statement: "sites" });
  const sites = arr(o.sites, "sites", MAX_SITES).map((x, i): LaborStatementSite => {
    const s = obj(x, `sites.${i}`);
    const seenDay = new Set<number>();
    const days = arr(s.days, `sites.${i}.days`, 31).map((y) => {
      const dd = obj(y, "days");
      const day = int(dd.d, "days.d", 31);
      if (day < 1 || seenDay.has(day)) bad("days.d");
      seenDay.add(day);
      return { d: day, people: int(dd.people, "days.people", MAX_PEOPLE), manDays: dec(dd.manDays, "days.manDays", MAX_PEOPLE) };
    });
    const jobs = arr(s.jobs ?? [], `sites.${i}.jobs`, 30).map((y) => {
      const j = obj(y, "jobs");
      return { job: text(j.job, "jobs.job", 30), people: int(j.people, "jobs.people", MAX_PEOPLE), manDays: dec(j.manDays, "jobs.manDays", MAX_MANDAYS), gross: int(j.gross, "jobs.gross", MAX_AMOUNT) };
    });
    const rates = arr(s.rates ?? [], `sites.${i}.rates`, 30).map((y) => {
      const r = obj(y, "rates");
      return { rate: int(r.rate, "rates.rate", MAX_RATE), people: int(r.people, "rates.people", MAX_PEOPLE), manDays: dec(r.manDays, "rates.manDays", MAX_MANDAYS) };
    });
    const code = text(s.code, "sites.code", 12);
    if (code && !/^[\w-]+$/.test(code)) bad("sites.code");
    const siteId = s.siteId === undefined || s.siteId === null || s.siteId === "" ? undefined : typeof s.siteId === "string" && s.siteId.length <= 80 ? s.siteId : bad("sites.siteId");
    return {
      code,
      name: text(s.name, "sites.name", 60, true),
      client: text(s.client, "sites.client", 40),
      rows: int(s.rows, "sites.rows", MAX_PEOPLE),
      people: int(s.people, "sites.people", MAX_PEOPLE),
      manDays: dec(s.manDays, "sites.manDays", MAX_MANDAYS),
      dayCount: int(s.dayCount, "sites.dayCount", MAX_MANDAYS),
      gross: int(s.gross, "sites.gross", MAX_AMOUNT),
      net: int(s.net, "sites.net", MAX_AMOUNT),
      deductTotal: int(s.deductTotal, "sites.deductTotal", MAX_AMOUNT),
      days,
      jobs,
      rates,
      weekendManDays: dec(s.weekendManDays, "sites.weekendManDays", MAX_MANDAYS),
      sundayManDays: dec(s.sundayManDays, "sites.sundayManDays", MAX_MANDAYS),
      ...(siteId ? { siteId } : {}),
      ...(siteId && s.apply === true ? { apply: true } : {}),
    };
  });
  if (!sites.length) bad("sites");
  const checks = arr(o.checks ?? [], "checks", 20).map((y): PayCheck => {
    const c = obj(y, "checks");
    const key = typeof c.key === "string" && /^[a-z_]{1,20}$/.test(c.key) ? c.key : bad("checks.key");
    const level = c.level === "ok" || c.level === "warn" || c.level === "info" ? c.level : bad("checks.level");
    const detail = text(c.detail, "checks.detail", 200);
    return { key, level, label: text(c.label, "checks.label", 120, true), ...(detail ? { detail } : {}) };
  });
  const from = iso(o.from, "from") || mb.from;
  const to = iso(o.to, "to") || mb.to;
  // 명세서 기간이 고른 달을 벗어나면 받지 않는다 — 다른 달 파일을 이 달로 올리는 것을 막는다 (D-103)
  if (from < mb.from || to > mb.to || from > to)
    throw new CommandError(
      `명세서 기간(${fmtDate(from)}~${fmtDate(to)})이 ${Number(month.slice(5))}월과 다릅니다. 어느 달 명세서인지 확인하고, 기간과 같은 달로 골라 올려 주세요.`,
      "VALIDATION",
      { statement: "month" },
    );
  const out: LaborStatementDraft = {
    month,
    from,
    to,
    // 파일 이름은 번호 묶음을 먼저 가린 뒤 본다 (‘홍길동_800101-…xls’ 같은 이름도 받되 번호는 남기지 않음)
    fileName: text(cleanFileName(typeof o.fileName === "string" ? o.fileName : bad("fileName")), "fileName", 80),
    people: int(o.people, "people", MAX_PEOPLE),
    multiSite: int(o.multiSite, "multiSite", MAX_PEOPLE),
    rows: int(o.rows, "rows", MAX_PEOPLE),
    manDays: dec(o.manDays, "manDays", MAX_MANDAYS),
    dayCount: int(o.dayCount, "dayCount", MAX_MANDAYS),
    gross: int(o.gross, "gross", MAX_AMOUNT),
    nontax: int(o.nontax, "nontax", MAX_AMOUNT),
    net: int(o.net, "net", MAX_AMOUNT),
    deductions: {
      incomeTax: int(d.incomeTax, "deductions", MAX_AMOUNT),
      localTax: int(d.localTax, "deductions", MAX_AMOUNT),
      employment: int(d.employment, "deductions", MAX_AMOUNT),
      pension: int(d.pension, "deductions", MAX_AMOUNT),
      health: int(d.health, "deductions", MAX_AMOUNT),
      care: int(d.care, "deductions", MAX_AMOUNT),
      other: int(d.other, "deductions", MAX_AMOUNT),
      total: int(d.total, "deductions", MAX_AMOUNT),
    },
    checks,
    quality: { blankJob: int(q.blankJob, "quality", MAX_PEOPLE), insuranceHint: int(q.insuranceHint, "quality", MAX_PEOPLE), rateMix: int(q.rateMix, "quality", MAX_PEOPLE) },
    sites,
  };
  // 앞뒤가 맞는지 — 현장 합 = 전체, 사람 수
  if (out.gross <= 0) throw new CommandError("명세서 지급액이 0원입니다. 올바른 명세서인지 확인해 주세요.", "VALIDATION", { statement: "gross" });
  if (Math.abs(sites.reduce((a, s) => a + s.gross, 0) - out.gross) > 10) bad("gross-sum");
  if (out.people > sites.reduce((a, s) => a + s.people, 0) || out.multiSite > out.people) bad("people");
  return out;
}

export interface ImportLaborStatementInput {
  statement: LaborStatementDraft;
  /** 같은 달 명세서가 있으면 새 명세서로 바꾼다 */
  replace?: boolean;
  idempotencyKey?: string;
}

const live = (e: CostEntry) => e.status === "active" || e.status === "pending";
/** 쓰지 않게 된 명세서(바뀜·취소)는 날짜별·직종별·단가별 표를 버리고 합계만 남긴다 — 보고서는 쓰는 중인 명세서만 보므로 기록 목록에는 지장이 없고, 저장 크기가 끝없이 늘지 않는다 (D-103) */
const keepTotalsOnly = (st: LaborStatement) => {
  st.sites = st.sites.map((x) => ({ ...x, days: [], jobs: [], rates: [] }));
};
const mOf = (month: string) => Number(month.slice(5));

/** 명세서가 대신해 무효로 했던 노무 정산을 되살린다 (취소·다시 올림 공통) — 그 사이 같은 현장·같은 달 정산이 새로 들어왔으면 두지 않는다 */
function restoreSettles(db: DemoDB, ids: string[]): number {
  let restored = 0;
  for (const sid of ids) {
    const e = db.costEntries.find((x) => x.id === sid);
    if (!e || e.status !== "voided" || e.voidReason !== "노무비 명세서로 바꿈") continue;
    const other = db.costEntries.some((x) => x.id !== e.id && x.siteId === e.siteId && x.settle?.month === e.settle?.month && live(x));
    if (other) continue;
    e.status = "active";
    delete e.voidedAt;
    delete e.voidedBy;
    delete e.voidReason;
    restored++;
  }
  return restored;
}

export function importLaborStatement(db0: DemoDB, input: ImportLaborStatementInput, ctx: Ctx) {
  if (input?.idempotencyKey && db0.idempotencyKeys.includes(input.idempotencyKey)) throw new CommandError("이미 저장된 요청입니다. (중복 저장 방지)", "DUPLICATE");
  const d = cleanStatementDraft(input?.statement);
  const m = mOf(d.month);
  const { from, to } = statementMonthBounds(d.month);
  if (to >= todayIso(ctx.now)) throw new CommandError(`${m}월이 끝난 뒤에 올릴 수 있습니다 — 그 달 출력·노무비가 아직 들어오는 중입니다.`, "STATE");
  const linked = new Set<string>();
  for (const s of d.sites) {
    if (!s.siteId) continue;
    const site = db0.sites.find((x) => x.id === s.siteId);
    if (!site) throw new CommandError(`‘${s.name}’에 연결한 현장을 찾을 수 없습니다. 현장을 다시 골라 주세요.`, "VALIDATION", { sites: s.code || s.name });
    if (linked.has(site.id)) throw new CommandError(`명세서의 두 현장을 같은 현장(${site.shortName})에 연결했습니다. 하나는 ‘현장에 넣지 않음’으로 두세요.`, "VALIDATION", { sites: s.code || s.name });
    linked.add(site.id);
    if (s.apply && site.startDate > to) throw new CommandError(`${josa(site.shortName, "은", "는")} ${m}월에 아직 착공 전입니다. 연결한 현장을 확인해 주세요.`, "STATE", { sites: s.code || s.name });
  }
  const prev = activeStatement(db0, d.month);
  if (prev && input.replace !== true) throw new CommandError(`${m}월 명세서가 이미 있습니다 (${fmtDate(prev.at)} 올림). 바꾸려면 ‘새 명세서로 바꾸기’를 고르세요.`, "DUPLICATE");

  const db = clone(db0);
  claimKey(db, input.idempotencyKey);
  const at = nowIso(ctx);
  const id = uid("ls");
  const voidIt = (e: CostEntry, reason: string) => {
    e.status = "voided";
    e.voidedAt = at;
    e.voidedBy = ctx.userId;
    e.voidReason = reason;
  };
  if (prev) {
    const p = db.laborStatements!.find((x) => x.id === prev.id)!;
    p.replacedAt = at;
    p.replacedBy = ctx.userId;
    keepTotalsOnly(p);
    for (const eid of p.entryIds) {
      const e = db.costEntries.find((x) => x.id === eid);
      if (e && live(e)) voidIt(e, "노무비 명세서 다시 올림");
    }
    // 앞 명세서가 대신했던 노무 정산은 먼저 되살린다 — 새 명세서가 그 현장을 덮으면 아래 계획이 다시 무효로 한다.
    // 예전에는 무효 목록을 그대로 넘겨, 새 명세서에서 빼거나 다른 현장에 연결한 현장의 노무 정산이 사라졌다 (D-103)
    restoreSettles(db, p.voidedSettleIds ?? []);
  }
  const plan = statementApplyPlan(db, d.month, d.sites);
  const entryIds: string[] = [];
  const voidedSettleIds: string[] = [];
  let added = 0;
  let over = 0;
  for (const pl of plan) {
    const site = db.sites.find((x) => x.id === pl.siteId)!;
    const ss = d.sites.find((x) => x.siteId === pl.siteId)!;
    for (const v of pl.voidSettles) {
      const e = db.costEntries.find((x) => x.id === v.id)!;
      voidIt(e, "노무비 명세서로 바꿈");
      voidedSettleIds.push(v.id);
    }
    let entryId: string | undefined;
    if (pl.add > 0) {
      const est = laborEstimate(db0, site, from, to).estimate;
      const entry: CostEntry = {
        id: uid("ce"),
        siteId: site.id,
        category: "labor",
        amount: pl.add,
        date: to,
        forecastImpact: "within_forecast",
        reason: "planned",
        note: `${m}월 노무비 명세서 기준 (지급 ${fmtMan(ss.gross)} · ${ss.manDays}공수 · ${ss.people}명 − 이미 입력 ${fmtMan(pl.before)})`,
        source: "PC",
        createdBy: ctx.userId,
        createdAt: at,
        status: "active",
        reviewedAt: at,
        reviewedBy: ctx.userId,
        settle: { month: d.month, estimate: est, actualBefore: pl.before, basis: "statement", statementId: id },
      };
      db.costEntries.push(entry);
      entryIds.push(entry.id);
      entryId = entry.id;
      added += pl.add;
    }
    over += pl.over;
    ss.applied = { before: pl.before, added: pl.add, over: pl.over, ...(entryId ? { entryId } : {}), ...(pl.voidSettles.length ? { voided: pl.voidSettles.map((v) => v.id) } : {}) };
  }
  const rec: LaborStatement = { ...d, id, at, by: ctx.userId, entryIds, ...(voidedSettleIds.length ? { voidedSettleIds } : {}) };
  db.laborStatements = [rec, ...(db.laborStatements ?? [])].slice(0, 200);
  log(
    db,
    ctx,
    "payroll",
    `${m}월 노무비 명세서 ${prev ? "다시 " : ""}올림 — ${d.people}명 · ${d.manDays}공수 · 지급 ${fmtMan(d.gross)}${plan.length ? ` · 현장 ${plan.length}곳 원가 맞춤 (더함 ${fmtMan(added)}${over ? ` · 명세서보다 더 들어옴 ${fmtMan(over)}` : ""})` : " · 원가 반영 안 함"}`,
    undefined,
    "/payroll",
  );
  touch(db, ctx);
  return { db, result: { statementId: id, added, over, applied: plan.length, replaced: !!prev } };
}

export function removeLaborStatement(db0: DemoDB, input: { statementId: string }, ctx: Ctx) {
  const st0 = (db0.laborStatements ?? []).find((x) => x.id === input?.statementId);
  if (!st0) throw new CommandError("명세서를 찾을 수 없습니다.", "NOT_FOUND");
  if (st0.undoneAt || st0.replacedAt) throw new CommandError("이미 취소했거나 새 명세서로 바뀐 명세서입니다.", "STATE");
  const db = clone(db0);
  const st = db.laborStatements!.find((x) => x.id === st0.id)!;
  const at = nowIso(ctx);
  let voided = 0;
  for (const eid of st.entryIds) {
    const e = db.costEntries.find((x) => x.id === eid);
    if (e && live(e)) {
      e.status = "voided";
      e.voidedAt = at;
      e.voidedBy = ctx.userId;
      e.voidReason = "노무비 명세서 취소";
      voided++;
    }
  }
  // 명세서가 대신했던 노무 정산을 되살린다 — 그 사이 같은 현장·같은 달 정산이 새로 들어왔으면 두지 않는다
  const restored = restoreSettles(db, st.voidedSettleIds ?? []);
  st.undoneAt = at;
  st.undoneBy = ctx.userId;
  keepTotalsOnly(st);
  log(db, ctx, "payroll", `${mOf(st.month)}월 노무비 명세서 취소 — 넣은 노무비 ${voided}건 무효${restored ? ` · 노무 정산 ${restored}건 되살림` : ""}`, undefined, "/payroll");
  touch(db, ctx);
  return { db, result: { voided, restored } };
}
