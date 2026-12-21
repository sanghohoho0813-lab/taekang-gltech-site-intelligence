/**
 * D-103 실사용 전 점검 — 돈 계산·실제 파일 모양·보안 점검에서 나온 것을 고친 뒤 다시 틀어지지 않게.
 * 모든 이름·번호는 가상 (실제 명세서는 쓰지 않음).
 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { reviewCostEntry, saveSite, setLaborPaceAck, settleLabor, updateForecast } from "@/lib/data/adminCommands";
import { CommandError } from "@/lib/data/commands";
import { cleanStatementDraft, importLaborStatement, removeLaborStatement } from "@/lib/data/payrollCommands";
import { buildSamplePayrollXml, checkPayroll, maskDigits, parsePayroll, PayrollError, readPayrollFile, retimeStatement, suggestSite, summarizePayroll, type SampleSheet } from "@/lib/domain/payroll";
import { countedByStatement, enteredLabor } from "@/lib/domain/payrollApply";
import { categoryBreakdown } from "@/lib/domain/calc";
import type { CostCategory, CostEntry, DemoDB, LaborStatementDraft } from "@/lib/domain/types";

const NOW = new Date("2026-12-14T03:00:00Z");
const ctx = (userId: string, now = NOW) => ({ userId, now });
const err = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e as CommandError;
  }
  throw new Error("오류가 나야 합니다");
};
const enc = (s: string) => new TextEncoder().encode(s);

const SHEETS: SampleSheet[] = [
  {
    code: "00087",
    client: "가상건설",
    name: "의왕 금속공사",
    workers: [
      { name: "가나다", job: "용접공", birth: "800101-1", rate: 250_000, days: { 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 9: 1, 10: 1, 11: 1, 12: 1, 13: 1 } },
      { name: "나다라", job: "", birth: "700505-1", rate: 300_000, days: { 7: 1, 14: 1, 21: 1, 28: 0.5 } },
      { name: "다라마", job: "보통인부", birth: "021212-3", rate: 170_000, days: { 2: 1, 3: 1 } },
    ],
  },
  { code: "00090", client: "가상건설", name: "세종 생활권 L5", workers: [{ name: "가나다", job: "용접공", birth: "800101-1", rate: 250_000, days: { 16: 1, 17: 1, 18: 1 } }] },
  { code: "00001", client: "", name: "본사", workers: [{ name: "라마바", job: "", birth: "650303-2", rate: 200_000, days: { 20: 1 } }] },
];
const sampleXml = () => buildSamplePayrollXml({ month: "2026-11", company: "가상회사(주)", sheets: SHEETS, withTotal: true, brokenComment: true });
async function sampleDraft(xml = sampleXml()): Promise<LaborStatementDraft> {
  return summarizePayroll(parsePayroll(await readPayrollFile(enc(xml))), "202611_노무비_지급명세서.xls");
}

const B = { material: 60_000_000, labor: 30_000_000, subcontract: 5_000_000, equipment: 3_000_000, overhead: 2_000_000 };
function twoSites(db0 = createSeed(NOW)) {
  const mk = (db: DemoDB, name: string, shortName: string) => {
    const r = saveSite(db, { name, shortName, workType: "금속", region: "", clientName: "가상건설", status: "active", startDate: "2026-10-01", endDate: "2027-03-31", fieldUserId: "u-field", contractAmount: 300_000_000, budgets: B, stages: [] } as never, ctx("u-manager", new Date("2026-10-01T00:00:00Z")));
    return { db: r.db, id: (r.result as { siteId: string }).siteId };
  };
  const a = mk(db0, "의왕 월암 금속공사", "의왕월암");
  const b = mk(a.db, "세종 5-1 생활권 L5", "세종L5");
  const db = b.db;
  db.costEntries.push(labor("ce-d103-field", a.id, 3_000_000, "2026-11-10", "2026-11-10T09:00:00Z"));
  return { db, a: a.id, b: b.id };
}
function labor(id: string, siteId: string, amount: number, date: string, createdAt: string, extra: Partial<CostEntry> = {}): CostEntry {
  return { id, siteId, category: "labor", amount, date, forecastImpact: "within_forecast", reason: "planned", note: "노무비", source: "FIELD", createdBy: "u-field", createdAt, status: "active", ...extra };
}
async function linkedDraft(a: string, b: string, apply = true) {
  const d = await sampleDraft();
  d.sites[0] = { ...d.sites[0], siteId: a, apply };
  d.sites[1] = { ...d.sites[1], siteId: b, apply };
  return d;
}
/** 그 현장 그 달 살아 있는 노무비 합 (승인 대기 제외) */
const novLabor = (db: DemoDB, siteId: string) => db.costEntries.filter((e) => e.siteId === siteId && e.category === "labor" && e.status === "active" && (e.settle ? e.settle.month === "2026-11" : e.date.startsWith("2026-11"))).reduce((s, e) => s + e.amount, 0);

// ───────────────────────── 돈 계산 ─────────────────────────

describe("D-103 명세서 반영 — 돈 계산", () => {
  it("M1 명세서 전에 들어온 승인 대기 노무비는 ‘이미 들어 있음’ → 승인해야 명세서 지급액과 맞는다 (반려하라고 하지 않음)", async () => {
    const { db: db0, a, b } = twoSites();
    db0.costEntries.push(labor("ce-d103-pend", a, 500_000, "2026-11-20", "2026-11-20T09:00:00Z", { status: "pending" }));
    const d = await linkedDraft(a, b);
    const ga = d.sites[0].gross;
    const r = importLaborStatement(db0, { statement: d }, ctx("u-manager"));
    expect(r.db.laborStatements![0].sites[0].applied).toMatchObject({ before: 3_500_000, added: ga - 3_500_000 });
    const stEntry = r.db.costEntries.find((x) => x.siteId === a && x.settle?.basis === "statement")!;
    const pend = r.db.costEntries.find((x) => x.id === "ce-d103-pend")!;
    expect(countedByStatement(r.db, stEntry, pend)).toBe(true);
    // 승인하면 명세서 지급액과 정확히 같다
    const ok = reviewCostEntry(r.db, { entryId: pend.id, decision: "approve" }, ctx("u-manager"));
    expect(novLabor(ok.db, a)).toBe(ga);
    // 반려하면 그만큼 모자란다 (화면이 ‘반려’를 권하면 안 되는 이유)
    const no = reviewCostEntry(r.db, { entryId: pend.id, decision: "reject", note: "중복" }, ctx("u-manager"));
    expect(novLabor(no.db, a)).toBe(ga - 500_000);
    // 명세서를 올린 뒤에 들어온 노무비 · 외주 팀 노무비 · 다른 달은 ‘이미 들어 있음’이 아니다
    expect(countedByStatement(r.db, stEntry, labor("x1", a, 1, "2026-11-25", "2026-12-14T05:00:00Z", { status: "pending" }))).toBe(false);
    r.db.crewChecks = [...(r.db.crewChecks ?? []), { id: "cc-d103-sub", siteId: a, workDate: "2026-11-05", team: "도장외주", kind: "subcontract", headcount: 2, at: "2026-11-05T00:00:00Z", by: "u-field" }];
    expect(countedByStatement(r.db, stEntry, labor("x2", a, 1, "2026-11-25", "2026-11-25T05:00:00Z", { status: "pending", team: "도장외주" }))).toBe(false);
    expect(countedByStatement(r.db, stEntry, labor("x3", a, 1, "2026-12-02", "2026-12-02T05:00:00Z", { status: "pending" }))).toBe(false);
  });

  it("M2 다시 올리기에서 빼거나 다른 현장으로 옮긴 현장의 노무 정산은 되살아난다 (사라지지 않음)", async () => {
    const { db: db0, a, b } = twoSites();
    db0.crewChecks = [...(db0.crewChecks ?? []), { id: "cc-d103", siteId: a, workDate: "2026-11-05", team: "금속팀", kind: "direct", headcount: 4, at: "2026-11-05T00:00:00Z", by: "u-field" }];
    const s = settleLabor(db0, { siteId: a, month: "2026-11", amount: 1_000_000, note: "추정 계상" }, ctx("u-manager"));
    const settleId = s.result.entryId;
    const r1 = importLaborStatement(s.db, { statement: await linkedDraft(a, b) }, ctx("u-manager"));
    expect(r1.db.costEntries.find((x) => x.id === settleId)!.status).toBe("voided");
    // 다시 올리며 의왕 시트를 ‘현장에 넣지 않음’으로 — 정산이 되살아나고 의왕 노무비는 명세서 전과 같다
    const d2 = await linkedDraft(a, b);
    d2.sites[0] = { ...d2.sites[0], siteId: undefined, apply: undefined };
    const r2 = importLaborStatement(r1.db, { statement: d2, replace: true }, ctx("u-manager"));
    expect(r2.db.costEntries.find((x) => x.id === settleId)).toMatchObject({ status: "active" });
    expect(novLabor(r2.db, a)).toBe(3_000_000 + 1_000_000);
    expect(r2.db.laborStatements![0].voidedSettleIds).toBeUndefined();
    // 같은 현장을 다시 덮으면 다시 무효 — 새 명세서 기록에 남아, 새 명세서를 취소하면 되살아난다
    const r3 = importLaborStatement(r1.db, { statement: await linkedDraft(a, b), replace: true }, ctx("u-manager"));
    expect(r3.db.costEntries.find((x) => x.id === settleId)!.status).toBe("voided");
    expect(r3.db.laborStatements![0].voidedSettleIds).toEqual([settleId]);
    const u = removeLaborStatement(r3.db, { statementId: r3.db.laborStatements![0].id }, ctx("u-manager"));
    expect(u.result.restored).toBe(1);
    expect(novLabor(u.db, a)).toBe(3_000_000 + 1_000_000);
  });

  it("M4 외주 팀을 붙인 노무비는 ‘이미 들어온 직영 노무비’에서 뺀다 (명세서가 덜 더하지 않게)", () => {
    const { db, a } = twoSites();
    db.crewChecks = [...(db.crewChecks ?? []), { id: "cc-d103-sub2", siteId: a, workDate: "2026-11-05", team: "도장외주", kind: "subcontract", headcount: 2, at: "2026-11-05T00:00:00Z", by: "u-field" }];
    db.costEntries.push(labor("ce-d103-sub", a, 1_000_000, "2026-11-12", "2026-11-12T09:00:00Z", { team: " 도장외주 " }));
    db.costEntries.push(labor("ce-d103-dir", a, 200_000, "2026-11-13", "2026-11-13T09:00:00Z", { team: "금속팀" }));
    expect(enteredLabor(db, a, "2026-11").before).toBe(3_000_000 + 200_000);
  });

  it("M3 노무를 손대지 않은 재추정(장비만)은 ‘그대로 두기’를 지우지 않는다 — 그 사이 노무비가 들어와 있어도", () => {
    const now = new Date("2026-11-04T03:00:00Z");
    const db = createSeed(now);
    const r = setLaborPaceAck(db, { siteId: "site-c", note: "외주 전환 예정" }, ctx("u-manager", now));
    const stored = r.db.forecasts.find((f) => f.siteId === "site-c" && f.category === "labor")!.remaining;
    r.db.costEntries.push(labor("ce-d103-c", "site-c", 2_000_000, "2026-11-04", "2026-11-04T05:00:00Z", { source: "PC" }));
    const rem = Object.fromEntries(categoryBreakdown(r.db, "site-c").map((x) => [x.category, x.remaining])) as Record<CostCategory, number>;
    expect(rem.labor).toBeLessThan(stored); // 화면에 미리 채워지는 값은 저장된 값과 다르다
    const other = updateForecast(r.db, { siteId: "site-c", remaining: { ...rem, equipment: rem.equipment + 1_000_000 }, note: "장비 추가" }, ctx("u-manager", now));
    expect(other.db.sites.find((s) => s.id === "site-c")!.laborPaceAck).toBeDefined();
    const lab = updateForecast(other.db, { siteId: "site-c", remaining: { ...rem, labor: rem.labor + 5_000_000 }, note: "노무 다시" }, ctx("u-manager", now));
    expect(lab.db.sites.find((s) => s.id === "site-c")!.laborPaceAck).toBeUndefined();
  });

  it("M5 ‘이미 있습니다’ 안내의 올린 날짜는 한국 날짜 (자정 넘어 올린 것이 전날로 보이지 않게)", async () => {
    const { db, a, b } = twoSites();
    const at = new Date("2026-11-30T15:30:00Z"); // 한국 12월 1일 0시 30분
    const r1 = importLaborStatement(db, { statement: await linkedDraft(a, b) }, ctx("u-manager", at));
    const e = err(() => importLaborStatement(r1.db, { statement: { ...(r1.db.laborStatements![0] as LaborStatementDraft) } }, ctx("u-manager")));
    expect(e.code).toBe("DUPLICATE");
    expect(e.message).toContain("2026.12.01 올림");
  });

  it("S3 바뀌거나 취소한 명세서는 합계만 남긴다 (날짜·직종·단가 표는 버림) · 쓰는 중인 명세서는 그대로", async () => {
    const { db, a, b } = twoSites();
    const r1 = importLaborStatement(db, { statement: await linkedDraft(a, b) }, ctx("u-manager"));
    const r2 = importLaborStatement(r1.db, { statement: await linkedDraft(a, b), replace: true }, ctx("u-manager"));
    const [nw, old] = r2.db.laborStatements!;
    expect(old.sites.every((s) => !s.days.length && !s.jobs.length && !s.rates.length)).toBe(true);
    expect(old.sites[0]).toMatchObject({ gross: nw.sites[0].gross, people: nw.sites[0].people, manDays: nw.sites[0].manDays });
    expect(nw.sites[0].days.length).toBeGreaterThan(0);
    const u = removeLaborStatement(r2.db, { statementId: nw.id }, ctx("u-manager"));
    expect(u.db.laborStatements![0].sites.every((s) => !s.days.length)).toBe(true);
  });
});

// ───────────────────────── 서버가 받는 값 ─────────────────────────

describe("D-103 서버가 받는 값", () => {
  it("S1 글자 칸의 긴 숫자(주민번호·전화·계좌 모양, 전각 숫자 포함)는 받지 않고 가려서 담는다 · 띄어 쓴 주민번호는 거절", async () => {
    const d = await sampleDraft();
    const c = cleanStatementDraft({
      ...d,
      sites: d.sites.map((s, i) => (i === 0 ? { ...s, name: "800101-1234567", jobs: [{ ...s.jobs[0], job: "용접 010-1234-5678" }] } : i === 1 ? { ...s, client: "８００１０１１２３４５６７" } : s)),
      checks: [{ key: "gross", level: "warn", label: "010 - 1234 - 5678 확인" }],
    });
    const json = JSON.stringify(c);
    expect(json).not.toMatch(/\d{9,}/);
    expect(json).not.toContain("1234567");
    expect(json).not.toContain("5678");
    expect(c.sites[0].name).toBe("●".repeat(13));
    expect(c.sites[0].jobs[0].job).toBe("용접 " + "●".repeat(11));
    expect(c.sites[1].client).toBe("●".repeat(13));
    expect(c.checks[0].label).toBe(`${"●".repeat(11)} 확인`);
    // 가리는 모양을 벗어나도(띄어쓰기를 크게) 주민번호 모양이면 받지 않는다
    expect(err(() => cleanStatementDraft({ ...d, sites: d.sites.map((s, i) => (i === 0 ? { ...s, name: "800101  -  1234567" } : s)) })).message).toContain("개인정보");
    // 짧은 숫자(현장 번호·동 번호·날짜)는 그대로
    expect(maskDigits("세종 5-1 생활권 L5 · 2026-11-30 · (00087)")).toBe("세종 5-1 생활권 L5 · 2026-11-30 · (00087)");
  });

  it("F5 명세서 기간이 고른 달을 벗어나면 받지 않는다 · 없는 날짜도 받지 않는다", async () => {
    const d = await sampleDraft();
    const e = err(() => cleanStatementDraft({ ...d, from: "2026-10-01", to: "2026-10-31" }));
    expect(e.code).toBe("VALIDATION");
    expect(e.message).toContain("명세서 기간(2026.10.01~2026.10.31)이 11월과 다릅니다");
    expect(err(() => cleanStatementDraft({ ...d, from: "2026-11-20", to: "2026-11-10" })).message).toContain("명세서 기간");
    expect(err(() => cleanStatementDraft({ ...d, to: "2026-11-31" })).code).toBe("VALIDATION");
    expect(cleanStatementDraft({ ...d, from: "", to: "" })).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("F8 마이너스 금액·현장 60곳 초과는 어느 칸인지 알 수 있게 알려 준다", async () => {
    const d = await sampleDraft();
    expect(err(() => cleanStatementDraft({ ...d, sites: d.sites.map((s, i) => (i === 0 ? { ...s, gross: -10_000 } : s)) })).message).toContain("지급액에 마이너스");
    expect(err(() => cleanStatementDraft({ ...d, deductions: { ...d.deductions, incomeTax: -1 } })).message).toContain("마이너스");
    expect(err(() => cleanStatementDraft({ ...d, sites: Array.from({ length: 61 }, () => d.sites[0]) })).message).toContain("60곳");
  });

  it("S6 ‘그대로 두기’ 이유에 적은 긴 숫자는 가려서 남긴다", () => {
    const now = new Date("2026-11-04T03:00:00Z");
    const r = setLaborPaceAck(createSeed(now), { siteId: "site-c", note: "소장님 010-9876-5432 확인함" }, ctx("u-manager", now));
    expect(r.db.sites.find((s) => s.id === "site-c")!.laborPaceAck!.note).toBe(`소장님 ${"●".repeat(11)} 확인함`);
    expect(r.db.activityLogs[0].summary).not.toContain("5432");
  });
});

// ───────────────────────── 실제 파일 모양 ─────────────────────────

describe("D-103 명세서 읽기 — 실제 파일에서 생길 일", () => {
  it("F5 제목은 11월인데 기간이 10월이면 알린다 · 고른 달로 기간·주말 공수를 다시 계산", async () => {
    const xml = sampleXml().replace(/2026-11-01/g, "2026-10-01").replace(/2026-11-30/g, "2026-10-31");
    const p = parsePayroll(await readPayrollFile(enc(xml)));
    expect(p).toMatchObject({ month: "2026-11", titleMonth: "2026-11", periodInFile: true, from: "2026-10-01" });
    expect(checkPayroll(p).find((c) => c.key === "period")).toMatchObject({ level: "warn" });
    // 정상 파일에는 이 알림이 없다
    expect(checkPayroll(parsePayroll(await readPayrollFile(enc(sampleXml())))).some((c) => c.key === "period")).toBe(false);
    const d = await sampleDraft();
    const dec = retimeStatement(d, "2026-12");
    expect(dec).toMatchObject({ month: "2026-12", from: "2026-12-01", to: "2026-12-31" });
    // 11/2(월)~ 근무 → 12월로 보면 요일이 바뀐다: 공수 합은 같고 주말 공수만 다시 계산
    expect(dec.sites[0].manDays).toBe(d.sites[0].manDays);
    expect(retimeStatement(d, "2026-11")).toBe(d);
  });

  it("F4 암호 건 엑셀은 ‘암호를 풀고 저장’ 안내 · 그냥 예전 엑셀은 ‘.xlsx로 저장’ 안내", async () => {
    const ole = (extra: string) => {
      const b = new Uint8Array(4096);
      b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      for (let i = 0; i < extra.length; i++) b[1024 + i * 2] = extra.charCodeAt(i);
      return b;
    };
    const msg = async (b: Uint8Array) => {
      try {
        await readPayrollFile(b);
      } catch (e) {
        expect(e).toBeInstanceOf(PayrollError);
        return (e as Error).message;
      }
      throw new Error("오류가 나야 합니다");
    };
    expect(await msg(ole("EncryptedPackage"))).toMatch(/^암호가 걸린 파일입니다/);
    expect(await msg(ole("Workbook"))).toMatch(/^예전 엑셀 형식/);
  });

  it("S4 닫히지 않은 주석·태그가 잔뜩 든 파일도 금방 끝난다 (브라우저가 멈추지 않게)", async () => {
    const head = '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">';
    for (const body of ["<!--".repeat(40_000), '<Worksheet ss:Name="a"><Table><Row><Cell><Data>1</Data></Cell></Row>'.repeat(20_000), "<Row><Cell>".repeat(60_000)]) {
      const t0 = Date.now();
      await readPayrollFile(enc(head + body)).catch(() => undefined);
      expect(Date.now() - t0).toBeLessThan(3_000);
    }
  });

  it("F1·F2 현장 추천 — 숫자가 다르면 다른 현장 · 지난달 전에 준공한 현장은 빼고 · ‘넣지 않음’ 기억은 새 현장이 있으면 다시 추천", () => {
    const sites = [
      { id: "s5", name: "세종 5-1 생활권 L5", shortName: "세종L5", clientName: "가상건설" },
      { id: "s-old", name: "의왕 월암 금속공사", shortName: "의왕월암", clientName: "가상건설", status: "completed", endDate: "2026-09-30" },
    ];
    expect(suggestSite({ code: "00091", name: "세종 생활권 L6" }, sites, new Map())).toEqual({ siteId: null, why: "none" });
    expect(suggestSite({ code: "00087", name: "의왕월암 금속공사" }, sites, new Map(), "2026-11")).toEqual({ siteId: null, why: "none" });
    expect(suggestSite({ code: "00087", name: "의왕월암 금속공사" }, sites, new Map(), "2026-10")).toMatchObject({ siteId: null }); // 9월 준공 — 10월에도 제외
    expect(suggestSite({ code: "00087", name: "의왕월암 금속공사" }, sites, new Map(), "2026-09")).toMatchObject({ siteId: "s-old", why: "name" });
    // 지난번 ‘넣지 않음’ — 비슷한 현장이 없으면 ‘skipped’, 그 뒤 등록한 현장이 있으면 그 현장을 추천
    expect(suggestSite({ code: "00099", name: "부산 물류센터" }, sites, new Map([["00099", ""]]))).toEqual({ siteId: null, why: "skipped" });
    expect(suggestSite({ code: "00099", name: "세종 생활권 L5" }, sites, new Map([["00099", ""]]))).toMatchObject({ siteId: "s5", why: "name" });
  });
});
