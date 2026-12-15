/** D-98 노무비 명세서 — 보고서(현장별·직영 출력 추정·날짜 대조·규칙 기반 알림·추이) · 시연용 가상 명세서 · 월 마감 연결 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { importLaborStatement, removeLaborStatement } from "@/lib/data/payrollCommands";
import { parsePayroll, readPayrollFile, SAMPLE_NAMES, suggestSite, summarizePayroll } from "@/lib/domain/payroll";
import { activeStatement, rememberedSiteCodes, statementDue } from "@/lib/domain/payrollApply";
import { crossCheck, siteStatementHistory, statementCsvRows, statementReport } from "@/lib/domain/payrollReport";
import { pendingItems } from "@/lib/domain/pending";
import { demoSampleSheets, demoSampleXml, nextSampleMonth } from "@/lib/domain/payrollSample";
import { monthClose } from "@/lib/domain/monthClose";
import type { DemoDB, LaborStatementDraft } from "@/lib/domain/types";

/** DEMO 시험과 같은 시각 — 한국 2026-11-04 수 12:00 */
const NOW = new Date("2026-11-04T03:00:00Z");
const TODAY = "2026-11-04";
const ctx = (userId: string) => ({ userId, now: NOW });
const enc = (s: string) => new TextEncoder().encode(s);

/** 시연 명세서를 이 컴퓨터에서 읽어 집계 → 현장 추천대로 연결 (화면과 같은 순서) */
async function demoDraft(db: DemoDB, month: string): Promise<LaborStatementDraft> {
  const p = parsePayroll(await readPayrollFile(enc(demoSampleXml(db, month))));
  const d = summarizePayroll(p, `${month.replace("-", "")}_노무비_지급명세서_가상.xls`);
  const remembered = rememberedSiteCodes(db);
  return { ...d, sites: d.sites.map((s) => {
    const sg = suggestSite(s, db.sites, remembered);
    return { ...s, siteId: sg.siteId ?? undefined, apply: sg.siteId ? true : undefined };
  }) };
}

describe("D-98 시연용 가상 명세서", () => {
  it("세무사 프로그램 모양으로 만들어지고 검산이 모두 맞는다 · 이름은 가상 인물뿐", async () => {
    const db = createSeed(NOW);
    const xml = demoSampleXml(db, "2026-10");
    const p = parsePayroll(await readPayrollFile(enc(xml)));
    const d = summarizePayroll(p, "x.xls");
    expect(d.month).toBe("2026-10");
    expect(d.checks.filter((c) => c.level === "warn")).toEqual([]);
    // 현장 3곳 + 본사, 한 사람은 두 현장
    expect(d.sites.map((s) => s.code)).toEqual(["00101", "00102", "00103", "00001"]);
    expect(d.multiSite).toBe(1);
    // 시트의 사람 이름은 모두 가상 이름 목록에서
    const names = demoSampleSheets(db, "2026-10").flatMap((s) => s.workers.map((w) => w.name));
    expect(names.every((n) => (SAMPLE_NAMES as readonly string[]).includes(n))).toBe(true);
    // 현장 이름이 비슷해 우리 현장으로 추천된다
    const draft = await demoDraft(db, "2026-10");
    expect(draft.sites.map((s) => s.siteId)).toEqual(["site-a", "site-b", "site-c", undefined]);
  });

  it("다음 시연 달 — 지난 달부터 아직 명세서가 없는 달", async () => {
    const db = createSeed(NOW);
    expect(nextSampleMonth(db, TODAY)).toBe("2026-10");
    const r = importLaborStatement(db, { statement: await demoDraft(db, "2026-10"), idempotencyKey: "idem-d98r-0001" }, ctx("u-manager"));
    expect(nextSampleMonth(r.db, TODAY)).toBe("2026-09");
  });
});

describe("D-98 보고서", () => {
  it("현장별 지급액·평균 일당·직영 출력 추정 · 원가에 빠져 있던 노무비 알림", async () => {
    const db = createSeed(NOW);
    const r = importLaborStatement(db, { statement: await demoDraft(db, "2026-10"), idempotencyKey: "idem-d98r-0002" }, ctx("u-manager"));
    const st = activeStatement(r.db, "2026-10")!;
    const rep = statementReport(r.db, st);
    const byId = (id: string) => rep.sites.find((x) => x.site?.id === id)!;
    // A현장: 외주 팀 출력만 있음 → 직영 추정 없음 (명세서는 직영 노무비라 외주 출력과 비교하지 않음)
    expect(byId("site-a").estimate).toBe(0);
    // B현장: 10월 직영 출력 76인일 × 회사 기본 일당
    expect(byId("site-b").estimate).toBe(76 * rep.dayRate);
    expect(byId("site-b").avgRate).toBe(Math.round(byId("site-b").s.gross / byId("site-b").s.manDays));
    // 원가 반영 알림 — 들어와 있던 노무비 대비 실제 지급액
    const applied = rep.insights.find((i) => i.key === "applied")!;
    expect(applied.text).toMatch(/현장 3곳에 들어와 있던 노무비는 .* 실제 지급액 .*의 \d+%였습니다\. 빠져 있던 .*을 이번에 원가에 맞췄습니다/);
    expect(rep.applied.added).toBe(st.sites.reduce((a, s) => a + (s.applied?.added ?? 0), 0));
    // 두 현장에서 일한 사람 · 주말 출역
    expect(rep.insights.find((i) => i.key === "multi")?.text).toContain("1명이 두 현장 이상");
    expect(rep.weekendManDays).toBeGreaterThan(0);
    // CSV — 사람 이름이 들어가지 않는다
    const csv = statementCsvRows(rep).flat().join(" ");
    for (const n of SAMPLE_NAMES) expect(csv).not.toContain(n);
  });

  it("날짜 대조: 직영 작업 인원 알림보다 많은 날·알림은 있는데 지급이 없는 날만 표시 · 근로 여부는 판단하지 않음", async () => {
    const db = createSeed(NOW);
    const r = importLaborStatement(db, { statement: await demoDraft(db, "2026-10"), idempotencyKey: "idem-d98r-0003" }, ctx("u-manager"));
    const st = activeStatement(r.db, "2026-10")!;
    const b = st.sites.find((s) => s.siteId === "site-b")!;
    const c = crossCheck(r.db, "2026-10", b)!;
    expect(c.hasCrew).toBe(true);
    expect(c.compared).toBe(27); // 일요일 4일 쉼
    expect(c.flags.map((f) => [f.d, f.kind])).toEqual([
      [2, "more_than_crew"],
      [31, "crew_only"],
    ]);
    expect(c.flags[0].text).toBe("명세서 4명 > 작업 인원 알림 3명");
    // 직영 알림이 없는 현장은 대조하지 않는다
    const a = st.sites.find((s) => s.siteId === "site-a")!;
    expect(crossCheck(r.db, "2026-10", a)!.hasCrew).toBe(false);
    const rep = statementReport(r.db, st);
    expect(rep.insights.find((i) => i.key === "cross")?.text).toBe("B현장의 직영 작업 인원 알림과 날짜별로 맞춰 보니 27일 중 2일이 다릅니다 — 아래 날짜 대조에서 그날을 확인하세요.");
  });

  it("평균 일당이 회사 기본 일당과 10% 넘게 다르면 바꾸기 제안 · 지난 명세서와 비교 · 추이", async () => {
    let db = createSeed(NOW);
    db = { ...db, settings: { ...db.settings!, laborDayRate: 400_000 } };
    db = importLaborStatement(db, { statement: await demoDraft(db, "2026-10"), idempotencyKey: "idem-d98r-0004" }, ctx("u-manager")).db;
    db = importLaborStatement(db, { statement: await demoDraft(db, "2026-09"), idempotencyKey: "idem-d98r-0005" }, ctx("u-manager")).db;
    const oct = statementReport(db, activeStatement(db, "2026-10")!);
    const rate = oct.insights.find((i) => i.key === "rate")!;
    expect(rate.tone).toBe("warn");
    expect(rate.setRate).toBe(Math.round(oct.avgRate / 10_000) * 10_000);
    expect(oct.prev?.month).toBe("2026-09");
    expect(oct.insights.find((i) => i.key === "prev")?.text).toContain("지난 명세서(9월)보다 지급액");
    // 추이는 올린 명세서 전체 (9월을 볼 때도 10월까지)
    const sep = statementReport(db, activeStatement(db, "2026-09")!);
    expect(sep.trend.map((t) => t.month)).toEqual(["2026-09", "2026-10"]);
  });
});

describe("D-98 월 마감 연결", () => {
  it("명세서로 맞춘 현장은 ‘명세서 기준’ — 노무 정산 제안을 하지 않고, 다음 달 명세서가 없으면 알린다", async () => {
    const db = createSeed(NOW);
    const before = monthClose(db, "2026-10", TODAY);
    const bBefore = before.labor.find((l) => l.site.id === "site-b");
    const r = importLaborStatement(db, { statement: await demoDraft(db, "2026-10"), idempotencyKey: "idem-d98r-0006" }, ctx("u-manager"));
    const after = monthClose(r.db, "2026-10", TODAY);
    const b = after.labor.find((l) => l.site.id === "site-b")!;
    expect(b.statement).toMatchObject({ gross: activeStatement(r.db, "2026-10")!.sites[1].gross, diff: 0 });
    expect(b.canSettle).toBe(false);
    expect(b.reShort).toBe(0);
    // 명세서가 없던 때는 직영 출력 추정이 들어온 노무비보다 많아 정산 제안이 있었을 수 있다 — 명세서가 대신한다
    if (bBefore) expect(after.items.some((i) => i.action?.kind === "settleLabor" && i.action.siteId === "site-b")).toBe(false);
    expect(after.items.some((i) => i.text.includes("노무비 명세서를 아직 올리지 않았습니다"))).toBe(false);
    // 11월이 끝나면 — 11월 명세서가 없다고 알린다 (처음 올린 달부터)
    const dec = monthClose(r.db, "2026-11", "2026-12-02");
    expect(dec.items.some((i) => i.text === "11월 노무비 명세서를 아직 올리지 않았습니다 — 세무사 사무실 명세서를 올리면 현장별 노무비가 실제 지급액으로 맞춰집니다" && i.href === "/payroll?month=2026-11")).toBe(true);
    // 명세서를 한 번도 안 쓴 회사에는 알리지 않는다
    expect(monthClose(db, "2026-11", "2026-12-02").items.some((i) => i.text.includes("노무비 명세서를 아직"))).toBe(false);
    // 취소하면 원래대로
    const st = activeStatement(r.db, "2026-10")!;
    const u = removeLaborStatement(r.db, { statementId: st.id }, ctx("u-manager"));
    expect(monthClose(u.db, "2026-10", TODAY).labor.find((l) => l.site.id === "site-b")!.statement).toBeUndefined();
  });

  it("앱을 쓰기 전 달 명세서 — 그 현장 작업 인원 기록이 다음 달부터 시작해도 월 마감 노무 표에 ‘명세서 기준’으로 나온다 (운영 점검에서 찾음)", async () => {
    const db = createSeed(NOW);
    // A현장은 11월부터 작업 인원을 쓰기 시작했다고 가정 — 10월 기록은 없음
    db.crewChecks = (db.crewChecks ?? []).filter((c) => !(c.siteId === "site-a" && c.workDate < "2026-11-01"));
    db.crewChecks.push({ id: "crew-t-a-1102", siteId: "site-a", workDate: "2026-11-02", team: "직영 (가상)", kind: "direct", headcount: 2, at: "2026-11-02T07:40:00+09:00", by: "u-manager" });
    const r = importLaborStatement(db, { statement: await demoDraft(db, "2026-10"), idempotencyKey: "idem-d98r-0007" }, ctx("u-manager"));
    const a = monthClose(r.db, "2026-10", TODAY).labor.find((l) => l.site.id === "site-a");
    expect(a, "명세서로 넣은 A현장 노무비가 월 마감 노무 표에서 빠지면 안 됨").toBeDefined();
    const cover = activeStatement(r.db, "2026-10")!.sites.find((s) => s.siteId === "site-a")!;
    expect(a!.statement).toMatchObject({ gross: cover.gross, diff: 0 });
    expect(a!.compareFrom).toBe("2026-10-01");
    expect(a!.canSettle).toBe(false);
  });
});

describe("D-99 대시보드·현장 상세·처리 대기", () => {
  it("올릴 차례인 달 — 명세서를 쓰기 시작한 뒤 끝난 지난 달 명세서가 없을 때만 · 처리 대기에 본사만", async () => {
    const db = createSeed(NOW);
    // 한 번도 안 쓴 회사: 묻지 않음
    expect(statementDue(db, "2026-12-02")).toBeNull();
    expect(pendingItems(db, "2026-12-02", true, "ceo").some((i) => i.key === "payroll")).toBe(false);
    const r = importLaborStatement(db, { statement: await demoDraft(db, "2026-10"), idempotencyKey: "idem-d99-0001" }, ctx("u-manager"));
    // 10월을 올린 11월: 지난 달(10월)이 있으므로 없음
    expect(statementDue(r.db, TODAY)).toBeNull();
    // 12월이 되면 11월 차례
    expect(statementDue(r.db, "2026-12-02")).toBe("2026-11");
    const it = pendingItems(r.db, "2026-12-02", true, "manager").find((i) => i.key === "payroll");
    expect(it).toMatchObject({ n: 1, href: "/payroll?month=2026-11", label: "11월 노무비 명세서 — 세무사 사무실에서 받으면 올리기" });
    expect(pendingItems(r.db, "2026-12-02", true, "field").some((i) => i.key === "payroll")).toBe(false);
    // 1월에는 지난해 12월
    expect(statementDue(r.db, "2027-01-05")).toBe("2026-12");
    // 취소하면 다시 ‘안 쓴 회사’
    const u = removeLaborStatement(r.db, { statementId: activeStatement(r.db, "2026-10")!.id }, ctx("u-manager"));
    expect(statementDue(u.db, "2026-12-02")).toBeNull();
  });

  it("현장 상세 — 그 현장에 연결한 명세서만 달별로 · 합계 · 노무 예산 진행", async () => {
    const db = createSeed(NOW);
    expect(siteStatementHistory(db, "site-b").rows).toEqual([]);
    const r1 = importLaborStatement(db, { statement: await demoDraft(db, "2026-09"), idempotencyKey: "idem-d99-0002" }, ctx("u-manager"));
    const r2 = importLaborStatement(r1.db, { statement: await demoDraft(r1.db, "2026-10"), idempotencyKey: "idem-d99-0003" }, ctx("u-manager"));
    const h = siteStatementHistory(r2.db, "site-b");
    expect(h.rows.map((x) => x.month)).toEqual(["2026-10", "2026-09"]);
    const oct = activeStatement(r2.db, "2026-10")!.sites.find((x) => x.siteId === "site-b")!;
    expect(h.rows[0]).toMatchObject({ gross: oct.gross, manDays: oct.manDays, people: oct.people, applied: true, added: oct.applied!.added, avgRate: Math.round(oct.gross / oct.manDays) });
    expect(h.gross).toBe(h.rows[0].gross + h.rows[1].gross);
    expect(h.laborToDate).toBe(r2.db.costEntries.filter((e) => e.siteId === "site-b" && e.category === "labor" && e.status === "active").reduce((a, e) => a + e.amount, 0));
    expect(h.laborBudget).toBe(r2.db.budgets.find((b) => b.siteId === "site-b" && b.category === "labor")!.amount);
    // 연결하지 않은 현장 밖(본사 시트)은 어느 현장에도 안 나옴
    expect(siteStatementHistory(r2.db, "site-x").rows).toEqual([]);
  });
});
