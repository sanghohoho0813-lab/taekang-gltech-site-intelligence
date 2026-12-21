/** D-98 노무비 지급명세서 — 읽기(엑셀 2003 XML·xlsx·웹 표) · 검산 · 집계(개인정보 없음) · 현장 원가 반영 · 취소 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { saveSite, settleLabor } from "@/lib/data/adminCommands";
import { CommandError } from "@/lib/data/commands";
import { cleanStatementDraft, importLaborStatement, removeLaborStatement } from "@/lib/data/payrollCommands";
import {
  ageFrom,
  buildSamplePayrollXml,
  checkPayroll,
  dailyIncomeTax,
  monthIncomeTax,
  parsePayroll,
  PayrollError,
  readHtmlTables,
  readPayrollFile,
  readSpreadsheetMl,
  splitSiteTitle,
  suggestSite,
  summarizePayroll,
  type SampleSheet,
} from "@/lib/domain/payroll";
import { enteredLabor, rememberedSiteCodes, statementApplyPlan } from "@/lib/domain/payrollApply";
import { writeXlsx } from "@/lib/domain/xlsx";
import { siteFinancials } from "@/lib/domain/calc";
import { authorize, ForbiddenError, viewFor } from "@/server/authz";
import { COLLECTIONS } from "@/server/state";
import type { Member } from "@/server/auth";
import type { DemoDB, LaborStatementDraft } from "@/lib/domain/types";

const NOW = new Date("2026-12-14T03:00:00Z");
const ctx = (userId: string, now = NOW) => ({ userId, now });
const member = (id: string, role: Member["role"], extra: Partial<Member> = {}): Member => ({ id, companyId: "c1", email: `${id}@t.test`, name: id, title: "", role, siteIds: [], partnerSiteIds: [], active: true, mustChangePassword: false, ...extra });
const err = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e as CommandError;
  }
  throw new Error("오류가 나야 합니다");
};
const enc = (s: string) => new TextEncoder().encode(s);

/** 가상 인물 명세서 — 11월, 현장 2곳 + 본사. ‘가나다’는 두 현장(같은 단가), 반 공수 하루 */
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
  {
    code: "00090",
    client: "가상건설",
    name: "세종 생활권 L5",
    workers: [{ name: "가나다", job: "용접공", birth: "800101-1", rate: 250_000, days: { 16: 1, 17: 1, 18: 1 } }],
  },
  { code: "00001", client: "", name: "본사", workers: [{ name: "라마바", job: "", birth: "650303-2", rate: 200_000, days: { 20: 1 } }] },
];
const sampleXml = (extra: Partial<Parameters<typeof buildSamplePayrollXml>[0]> = {}) => buildSamplePayrollXml({ month: "2026-11", company: "가상회사(주)", sheets: SHEETS, withTotal: true, brokenComment: true, ...extra });

async function sampleDraft(): Promise<LaborStatementDraft> {
  const p = parsePayroll(await readPayrollFile(enc(sampleXml())));
  return summarizePayroll(p, "202611_노무비_지급명세서.xls");
}

describe("D-98 명세서 읽기", () => {
  it("엑셀 2003 XML: 깨진 주석·MergeAcross·ss:Index를 읽고 현장 시트·전체 시트를 나눈다", async () => {
    const grids = await readPayrollFile(enc(sampleXml()));
    expect(grids.map((g) => g.name)).toEqual(["전체(2행)", "(00087)가상건설_의왕 금속공사", "(00090)가상건설_세종 생활권 L5", "(00001)본사"]);
    const p = parsePayroll(grids);
    expect(p).toMatchObject({ month: "2026-11", from: "2026-11-01", to: "2026-11-30", company: "가상회사(주)" });
    expect(p.sheets.map((s) => [s.kind, s.code, s.siteName, s.client, s.rows.length])).toEqual([
      ["total", "", "전 체", "", 4],
      ["site", "00087", "의왕 금속공사", "가상건설", 3],
      ["site", "00090", "세종 생활권 L5", "가상건설", 1],
      ["site", "00001", "본사", "", 1],
    ]);
    const r = p.sheets[1].rows[1];
    expect(r).toMatchObject({ no: "2", job: "", manDays: 3.5, dayCount: 4, rate: 300_000, gross: 1_050_000 });
    expect(r.days[27]).toBe(0.5);
    // 16일 이후는 둘째 줄에서 읽는다
    expect(p.sheets[2].rows[0].days.slice(15, 18)).toEqual([1, 1, 1]);
  });

  it("검산: 샘플은 모두 맞고, 지급액을 고치면 그 줄을 이름 없이 알려 준다", async () => {
    const p = parsePayroll(await readPayrollFile(enc(sampleXml())));
    const c = checkPayroll(p);
    expect(c.filter((x) => x.level !== "ok")).toEqual([]);
    expect(c.map((x) => x.key)).toEqual(["mandays", "gross", "net", "deduct", "subtotal", "total", "sameday", "tax", "localtax", "employment"]);
    p.sheets[1].rows[0].gross += 10_000;
    const c2 = checkPayroll(p);
    const g = c2.find((x) => x.key === "gross")!;
    expect(g.level).toBe("warn");
    expect(g.detail).toBe("의왕 금속공사 NO 1");
    expect(JSON.stringify(c2)).not.toContain("가나다");
    expect(c2.find((x) => x.key === "total")!.level).toBe("warn");
  });

  it("같은 사람이 같은 날 두 현장 합 1공수를 넘기면 알린다", async () => {
    const sheets = structuredClone(SHEETS);
    sheets[1].workers[0].days[2] = 1; // 2일에 의왕에도 1공수
    const p = parsePayroll(await readPayrollFile(enc(buildSamplePayrollXml({ month: "2026-11", company: "가상", sheets }))));
    expect(checkPayroll(p).find((x) => x.key === "sameday")).toMatchObject({ level: "warn", label: "같은 사람이 같은 날 두 현장 합 1공수를 넘긴 곳 1건" });
  });

  it("집계에는 이름·주민번호·계좌·주소·전화가 없다 (현장·날짜·직종·단가별 숫자만)", async () => {
    const d = await sampleDraft();
    const json = JSON.stringify(d);
    for (const s of ["가나다", "나다라", "다라마", "라마바", "800101", "000-0000-0000", "010-0000-0000", "가상시", "가상은행"]) expect(json).not.toContain(s);
    expect(d).toMatchObject({ month: "2026-11", people: 4, multiSite: 1, rows: 5, manDays: 19.5, fileName: "202611_노무비_지급명세서.xls" });
    expect(d.gross).toBe(10 * 250_000 + 1_050_000 + 2 * 170_000 + 3 * 250_000 + 200_000);
    const s = d.sites[0];
    expect(s).toMatchObject({ code: "00087", name: "의왕 금속공사", client: "가상건설", rows: 3, people: 3, manDays: 15.5 });
    expect(s.days.find((x) => x.d === 2)).toEqual({ d: 2, people: 2, manDays: 2 });
    expect(s.jobs.map((j) => j.job)).toEqual(["용접공", "", "보통인부"]);
    expect(s.rates.map((r) => r.rate)).toEqual([300_000, 250_000, 170_000]);
    // 2026-11: 1일 일, 7·14·21·28 토 → 나다라 토요일 3.5공수 · 일요일은 없음(28일 0.5는 토)
    expect(s.weekendManDays).toBe(3.5);
    // 직종 빈칸 2줄 (나다라·본사)
    expect(d.quality.blankJob).toBe(2);
    // 60세 미만 · 8일 이상 · 국민연금·건강보험 0원 → 가나다(의왕 10일) 1줄
    expect(d.quality.insuranceHint).toBe(1);
  });

  it("한 사람 한 줄(1행) 엑셀(.xlsx)도 머리글 글자로 칸을 찾는다", async () => {
    const head = ["NO", "직종", "성 명", "주민등록번호", "휴대폰", ...Array.from({ length: 30 }, (_, i) => String(i + 1)), "공수계", "일수계", "노임단가", "지급계", "소득세", "지방세", "고용보험", "공제합계", "실수령액"];
    const row = (no: number, days: number[], rate: number) => {
      const md = days.length;
      const gross = md * rate;
      const it = monthIncomeTax(gross, md);
      const lt = Math.floor(it / 100) * 10;
      const em = Math.floor((gross * 0.009) / 10) * 10;
      return [String(no), "형틀목공", `가상${no}`, "900101-1******", "010-0000-0000", ...Array.from({ length: 30 }, (_, i) => (days.includes(i + 1) ? "1" : "")), String(md), String(md), String(rate), String(gross), String(it), String(lt), String(em), String(it + lt + em), String(gross - it - lt - em)];
    };
    const bytes = writeXlsx([{ name: "11월", rows: [["2026년 11월분 일용노무비 지급명세서"], ["현장명", "", "(00095)가상/광명 현장"], head, row(1, [3, 4, 5], 220_000), row(2, [4, 5], 200_000), ["합 계"]] }]);
    const p = parsePayroll(await readPayrollFile(bytes));
    expect(p.month).toBe("2026-11");
    expect(p.sheets[0]).toMatchObject({ kind: "site", code: "00095", siteName: "광명 현장", client: "가상" });
    expect(p.sheets[0].rows.map((r) => [r.manDays, r.gross, r.days[3]])).toEqual([[3, 660_000, 1], [2, 400_000, 1]]);
    expect(checkPayroll(p).filter((c) => c.level !== "ok")).toEqual([]);
  });

  it("웹 표(.xls로 저장된 HTML) — rowspan·colspan을 펴서 읽는다", () => {
    const g = readHtmlTables(`<table><tr><td rowspan="2">A</td><td colspan="2">B</td></tr><tr><td>C</td><td>D</td></tr></table>`);
    expect(g[0].rows).toEqual([["A", "B", ""], ["A", "C", "D"]]);
  });

  it("예전 이진 엑셀·다른 파일은 알기 쉬운 말로 거절한다", async () => {
    await expect(readPayrollFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]))).rejects.toThrow(/Excel 통합 문서\(\.xlsx\)/);
    await expect(readPayrollFile(enc("그냥 글자"))).rejects.toThrow(PayrollError);
    expect(() => parsePayroll(readSpreadsheetMl(`<Workbook><Worksheet ss:Name="a"><Table><Row><Cell><Data ss:Type="String">메모</Data></Cell></Row></Table></Worksheet></Workbook>`))).toThrow(/NO.*성명/);
  });

  it("소득세·나이·현장 제목 계산", () => {
    expect(dailyIncomeTax(250_000)).toBe(2_700);
    expect(dailyIncomeTax(180_000)).toBe(0); // 810원 → 1,000원 미만은 걷지 않음
    expect(monthIncomeTax(2_500_000, 10)).toBe(27_000);
    expect(ageFrom("800101-1234567", "2026-11-30")).toBe(46);
    expect(ageFrom("021212-3", "2026-11-30")).toBe(23);
    expect(ageFrom("", "2026-11-30")).toBeNull();
    expect(splitSiteTitle("(00087)케이알/의왕월암1A 금속공사")).toEqual({ code: "00087", client: "케이알", name: "의왕월암1A 금속공사" });
    expect(splitSiteTitle("본사")).toEqual({ code: "", client: "", name: "본사" });
  });

  it("현장 추천: 지난번 연결 > 이름 비슷 > 없음 · 본사는 넣지 않음", () => {
    const sites = [
      { id: "s1", name: "의왕 월암 금속공사", shortName: "의왕월암", clientName: "가상건설" },
      { id: "s2", name: "세종 5-1 생활권 L5", shortName: "세종L5", clientName: "가상건설" },
    ];
    expect(suggestSite({ code: "00087", name: "의왕월암1A 금속공사" }, sites, new Map())).toMatchObject({ siteId: "s1", why: "name" });
    expect(suggestSite({ code: "00087", name: "아무 이름" }, sites, new Map([["00087", "s2"]]))).toEqual({ siteId: "s2", why: "remembered" });
    expect(suggestSite({ code: "00001", name: "본사" }, sites, new Map())).toEqual({ siteId: null, why: "hq" });
    expect(suggestSite({ code: "00099", name: "부산 물류센터" }, sites, new Map())).toEqual({ siteId: null, why: "none" });
  });
});

// ───────────────────────── 서버 거르기 ─────────────────────────

describe("D-98 서버가 받는 값", () => {
  it("정해진 칸만 다시 담는다 — 끼워 넣은 이름 목록·사람별 줄은 버린다", async () => {
    const d = await sampleDraft();
    const raw = { ...d, workers: [{ name: "가나다", rrn: "800101-1234567" }], sites: d.sites.map((s) => ({ ...s, names: ["가나다"] })) };
    const c = cleanStatementDraft(raw);
    expect(JSON.stringify(c)).not.toContain("가나다");
    expect(c).not.toHaveProperty("workers");
    expect(c.sites[0]).not.toHaveProperty("names");
    expect(c.gross).toBe(d.gross);
  });
  it("글자 칸에 주민번호·휴대폰 번호 모양이 있으면 가려서 담고(D-103), 가려지지 않는 모양은 받지 않는다", async () => {
    const d = await sampleDraft();
    const c = cleanStatementDraft({ ...d, sites: d.sites.map((s, i) => (i === 0 ? { ...s, name: "800101-1234567" } : s)), checks: [{ key: "gross", level: "warn", label: "010-1234-5678 확인" }] });
    expect(JSON.stringify(c)).not.toMatch(/1234567|5678/);
    const e1 = err(() => cleanStatementDraft({ ...d, sites: d.sites.map((s, i) => (i === 0 ? { ...s, name: "800101  -  1234567" } : s)) }));
    expect(e1.message).toContain("개인정보");
    const e2 = err(() => cleanStatementDraft({ ...d, checks: [{ key: "gross", level: "warn", label: "800101    -1234567 확인" }] }));
    expect(e2.code).toBe("VALIDATION");
    // 파일 이름의 번호는 가린다
    expect(cleanStatementDraft({ ...d, fileName: "홍길동_800101-1234567.xls" }).fileName).toBe("홍길동_******.xls");
  });
  it("현장 합과 전체가 다르거나 형식이 틀리면 거절", async () => {
    const d = await sampleDraft();
    expect(err(() => cleanStatementDraft({ ...d, gross: d.gross + 1_000 })).code).toBe("VALIDATION");
    expect(err(() => cleanStatementDraft({ ...d, month: "2026-13" })).code).toBe("VALIDATION");
    expect(err(() => cleanStatementDraft({ ...d, sites: [] })).code).toBe("VALIDATION");
    expect(err(() => cleanStatementDraft({ ...d, people: -1 })).code).toBe("VALIDATION");
    expect(err(() => cleanStatementDraft("문자")).code).toBe("VALIDATION");
  });
});

// ───────────────────────── 원가 반영 ─────────────────────────

const B = { material: 60_000_000, labor: 30_000_000, subcontract: 5_000_000, equipment: 3_000_000, overhead: 2_000_000 };
/** 10월 착공 현장 두 곳 + 11월 현장 보고 노무비 300만(의왕) */
function twoSites(db0 = createSeed(NOW)) {
  const mk = (db: DemoDB, name: string, shortName: string) => {
    const r = saveSite(db, { name, shortName, workType: "금속", region: "", clientName: "가상건설", status: "active", startDate: "2026-10-01", endDate: "2027-03-31", fieldUserId: "u-field", contractAmount: 300_000_000, budgets: B, stages: [] } as never, ctx("u-manager", new Date("2026-10-01T00:00:00Z")));
    return { db: r.db, id: (r.result as { siteId: string }).siteId };
  };
  const a = mk(db0, "의왕 월암 금속공사", "의왕월암");
  const b = mk(a.db, "세종 5-1 생활권 L5", "세종L5");
  const db = b.db;
  db.costEntries.push({ id: "ce-d98-field", siteId: a.id, category: "labor", amount: 3_000_000, date: "2026-11-10", forecastImpact: "within_forecast", reason: "planned", note: "11월 노무비 일부", source: "FIELD", createdBy: "u-field", createdAt: "2026-11-10T09:00:00Z", status: "active" });
  return { db, a: a.id, b: b.id };
}
async function linkedDraft(a: string, b: string, apply = true) {
  const d = await sampleDraft();
  d.sites[0] = { ...d.sites[0], siteId: a, apply };
  d.sites[1] = { ...d.sites[1], siteId: b, apply };
  return d;
}

describe("D-98 현장 원가 반영", () => {
  it("명세서 지급액 − 이미 들어온 노무비만큼 더한다 (두 번 세지 않음) · 본사 시트는 넣지 않는다", async () => {
    const { db, a, b } = twoSites();
    const d = await linkedDraft(a, b);
    const ga = d.sites[0].gross;
    const gb = d.sites[1].gross;
    const plan = statementApplyPlan(db, "2026-11", d.sites);
    expect(plan.map((p) => [p.siteId, p.before, p.add, p.over])).toEqual([[a, 3_000_000, ga - 3_000_000, 0], [b, 0, gb, 0]]);
    const fBefore = siteFinancials(db, a);
    const r = importLaborStatement(db, { statement: d, idempotencyKey: "idem-d98-0001" }, ctx("u-manager"));
    expect(r.result).toMatchObject({ added: ga - 3_000_000 + gb, applied: 2, over: 0, replaced: false });
    const st = r.db.laborStatements![0];
    expect(st.entryIds).toHaveLength(2);
    const e = r.db.costEntries.find((x) => x.id === st.entryIds[0])!;
    expect(e).toMatchObject({ siteId: a, category: "labor", amount: ga - 3_000_000, date: "2026-11-30", status: "active", source: "PC", settle: { month: "2026-11", actualBefore: 3_000_000, basis: "statement", statementId: st.id } });
    expect(e.note).toContain("11월 노무비 명세서 기준");
    expect(st.sites[0].applied).toMatchObject({ before: 3_000_000, added: ga - 3_000_000, over: 0, entryId: e.id });
    expect(st.sites[2].applied).toBeUndefined();
    // 잔여예상 안의 원가 — 집행(incurred)이 늘고 잔여예상이 그만큼 준다 (settleLabor와 같은 기준)
    expect(siteFinancials(r.db, a).incurred).toBe(fBefore.incurred + (ga - 3_000_000));
    expect(r.db.activityLogs[0]).toMatchObject({ type: "payroll", link: "/payroll" });
    expect(r.db.activityLogs[0].summary).toContain("11월 노무비 명세서 올림 — 4명 · 19.5공수");
    // 지난번 연결을 기억
    expect(rememberedSiteCodes(r.db)).toEqual(new Map([["00087", a], ["00090", b], ["00001", ""]]));
  });

  it("이미 명세서보다 많이 들어와 있으면 빼지 않고 ‘더 들어옴’으로 남긴다", async () => {
    const { db, a, b } = twoSites();
    db.costEntries.find((x) => x.id === "ce-d98-field")!.amount = 9_000_000;
    const d = await linkedDraft(a, b);
    const r = importLaborStatement(db, { statement: d }, ctx("u-manager"));
    expect(r.db.laborStatements![0].sites[0].applied).toMatchObject({ before: 9_000_000, added: 0, over: 9_000_000 - d.sites[0].gross });
    expect(r.result.over).toBe(9_000_000 - d.sites[0].gross);
  });

  it("직접 넣은 노무 정산은 명세서가 대신한다(무효) · 명세서를 취소하면 되살린다", async () => {
    const { db: db0, a, b } = twoSites();
    db0.crewChecks = [...(db0.crewChecks ?? []), { id: "cc-d98", siteId: a, workDate: "2026-11-05", team: "금속팀", kind: "direct", headcount: 4, at: "2026-11-05T00:00:00Z", by: "u-field" }];
    const s = settleLabor(db0, { siteId: a, month: "2026-11", amount: 1_000_000, note: "추정 계상" }, ctx("u-manager"));
    const settleId = s.result.entryId;
    expect(enteredLabor(s.db, a, "2026-11").voidSettles).toEqual([{ id: settleId, amount: 1_000_000 }]);
    const d = await linkedDraft(a, b);
    const r = importLaborStatement(s.db, { statement: d }, ctx("u-manager"));
    expect(r.db.costEntries.find((x) => x.id === settleId)).toMatchObject({ status: "voided", voidReason: "노무비 명세서로 바꿈" });
    expect(r.db.laborStatements![0].voidedSettleIds).toEqual([settleId]);
    // 명세서가 덮은 달에는 정산을 따로 넣지 못한다
    expect(err(() => settleLabor(r.db, { siteId: a, month: "2026-11", amount: 500_000, note: "다시" }, ctx("u-manager"))).message).toContain("노무비 명세서");
    const u = removeLaborStatement(r.db, { statementId: r.db.laborStatements![0].id }, ctx("u-manager"));
    expect(u.result).toEqual({ voided: 2, restored: 1 });
    expect(u.db.costEntries.find((x) => x.id === settleId)).toMatchObject({ status: "active" });
    expect(u.db.costEntries.find((x) => x.id === settleId)!.voidReason).toBeUndefined();
    expect(u.db.laborStatements![0].undoneAt).toBeTruthy();
    expect(siteFinancials(u.db, a).eac).toBe(siteFinancials(s.db, a).eac);
  });

  it("외주 팀 몫이 든 정산은 두고 직영 몫만 이미 들어온 것으로 센다", async () => {
    const { db: db0, a, b } = twoSites();
    db0.crewChecks = [
      ...(db0.crewChecks ?? []),
      { id: "cc-d98-1", siteId: a, workDate: "2026-11-05", team: "금속팀", kind: "direct", headcount: 4, at: "2026-11-05T00:00:00Z", by: "u-field" },
      { id: "cc-d98-2", siteId: a, workDate: "2026-11-05", team: "도장외주", kind: "subcontract", headcount: 2, at: "2026-11-05T00:00:00Z", by: "u-field" },
    ];
    const s = settleLabor(db0, { siteId: a, month: "2026-11", amount: 1_500_000, teams: [{ team: "금속팀", amount: 1_000_000 }, { team: "도장외주", amount: 500_000 }], note: "추정 계상" }, ctx("u-manager"));
    const e = enteredLabor(s.db, a, "2026-11");
    expect(e.keptSettles).toEqual([{ id: s.result.entryId, amount: 1_500_000, subShare: 500_000 }]);
    expect(e.before).toBe(3_000_000 + 1_000_000);
    const r = importLaborStatement(s.db, { statement: await linkedDraft(a, b) }, ctx("u-manager"));
    expect(r.db.costEntries.find((x) => x.id === s.result.entryId)!.status).toBe("active");
  });

  it("같은 달 다시 올리기 — ‘바꾸기’를 골라야 하고, 앞 명세서로 넣은 노무비는 무효로 한 뒤 새로 맞춘다", async () => {
    const { db, a, b } = twoSites();
    const r1 = importLaborStatement(db, { statement: await linkedDraft(a, b) }, ctx("u-manager"));
    const d2 = await linkedDraft(a, b);
    const dup = err(() => importLaborStatement(r1.db, { statement: d2 }, ctx("u-manager")));
    expect(dup.code).toBe("DUPLICATE");
    expect(dup.message).toContain("새 명세서로 바꾸기");
    const r2 = importLaborStatement(r1.db, { statement: d2, replace: true }, ctx("u-manager"));
    const [nw, old] = r2.db.laborStatements!;
    expect(old.replacedAt).toBeTruthy();
    for (const id of old.entryIds) expect(r2.db.costEntries.find((x) => x.id === id)!.voidReason).toBe("노무비 명세서 다시 올림");
    expect(nw.sites[0].applied!.before).toBe(3_000_000);
    expect(siteFinancials(r2.db, a).eac).toBe(siteFinancials(r1.db, a).eac);
    expect(err(() => removeLaborStatement(r2.db, { statementId: old.id }, ctx("u-manager"))).code).toBe("STATE");
  });

  it("끝나지 않은 달·없는 현장·한 현장에 두 번 연결은 거절", async () => {
    const { db, a, b } = twoSites();
    const d = await linkedDraft(a, b);
    expect(err(() => importLaborStatement(db, { statement: d }, ctx("u-manager", new Date("2026-11-20T03:00:00Z")))).message).toContain("끝난 뒤에");
    expect(err(() => importLaborStatement(db, { statement: { ...d, sites: d.sites.map((s, i) => (i === 0 ? { ...s, siteId: "site-x" } : s)) } }, ctx("u-manager"))).code).toBe("VALIDATION");
    expect(err(() => importLaborStatement(db, { statement: { ...d, sites: d.sites.map((s) => (s.siteId ? { ...s, siteId: a } : s)) } }, ctx("u-manager"))).message).toContain("같은 현장");
    // 연결만 하고 반영하지 않으면 원가는 그대로
    const r = importLaborStatement(db, { statement: await linkedDraft(a, b, false) }, ctx("u-manager"));
    expect(r.result.added).toBe(0);
    expect(r.db.costEntries.length).toBe(db.costEntries.length);
    expect(r.db.laborStatements![0].sites[0].siteId).toBe(a);
  });
});

describe("D-98 권한·보관", () => {
  it("본사만 — 현장·발주처는 명세서 명령 거절, 화면 자료에도 없다", async () => {
    const { db, a, b } = twoSites();
    const r = importLaborStatement(db, { statement: await linkedDraft(a, b) }, ctx("u-manager"));
    for (const name of ["importLaborStatement", "removeLaborStatement"] as const) {
      expect(() => authorize(member("u-field", "field", { siteIds: [a] }), name, {}, r.db)).toThrow(ForbiddenError);
      expect(() => authorize(member("u-partner", "partner"), name, {}, r.db)).toThrow(ForbiddenError);
      expect(() => authorize(member("u-manager", "manager"), name, {}, r.db)).not.toThrow();
    }
    expect(viewFor(member("u-field", "field", { siteIds: [a] }), r.db, NOW).laborStatements).toEqual([]);
    expect(viewFor(member("u-ceo", "ceo"), r.db, NOW).laborStatements).toHaveLength(1);
    expect(Object.keys(COLLECTIONS)).toContain("laborStatements");
  });
});
