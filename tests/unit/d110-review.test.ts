/** D-110 독립 점검에서 나온 것 — 한 해 보고서의 남은 돈·빈 달·바뀐 달, 노무비 속도, 첫 사용일, 처리 대기 순서, 오래된 브라우저 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { COMMANDS } from "@/lib/data/registry";
import { saveSite, updateProgress, type SaveSiteInput } from "@/lib/data/adminCommands";
import { importData } from "@/lib/data/importCommands";
import { portfolioTotals } from "@/lib/domain/calc";
import { firstUseDate } from "@/lib/domain/closeRecord";
import { laborPace } from "@/lib/domain/laborPace";
import { monthClose } from "@/lib/domain/monthClose";
import { pendingItems } from "@/lib/domain/pending";
import { bankAmountOf, vatExcludedPayment } from "@/lib/domain/receivables";
import { sitePlan } from "@/lib/domain/schedule";
import { readXlsx, writeXlsx } from "@/lib/domain/xlsx";
import { monthRanges, yearReport } from "@/lib/domain/yearReport";
import { verifyYearFile, yearWorkbook } from "@/lib/domain/yearWorkbook";
import { OLD_BROWSER_KEY, OLD_BROWSER_SCRIPT } from "@/lib/browser/oldBrowser";
import type { DemoDB, Site } from "@/lib/domain/types";

const NOW = new Date("2026-12-29T03:00:00Z");
const TODAY = "2026-12-29";
const M = 1_000_000;

/** 기록이 거의 없는 회사 — 현장 하나(진행 중), 돈 기록 없음 */
function bare(): { db: DemoDB; site: Site } {
  const db = createSeed(NOW);
  const site = db.sites[0];
  db.sites = [{ ...site, startDate: "2026-02-01", endDate: "2027-06-30" }];
  db.contracts = db.contracts.filter((c) => c.siteId === site.id);
  Object.assign(db, { billings: [], payments: [], costEntries: [], reports: [], attendance: [], monthCloses: [], laborStatements: [], changeOrders: [], forecastChanges: [], profitAdjustments: [], receivableAdjustments: [] });
  return { db, site: db.sites[0] };
}
function addOld(db: DemoDB, over: Partial<Site>, billed: number, received: number, contract = billed) {
  const s: Site = { ...db.sites[0], id: "old", shortName: "옛현장", name: "옛현장 공사", startDate: "2025-02-01", ...over };
  db.sites.push(s);
  db.contracts.push({ ...db.contracts[0], siteId: "old", contractAmount: contract });
  db.billings.push({ id: "b-old", siteId: "old", round: 1, amount: billed, billedDate: "2025-08-31", status: "confirmed" });
  if (received) db.payments.push({ id: "p-old", siteId: "old", amount: received, receivedDate: "2025-09-30" });
  return s;
}

describe("한 해 보고서 — 그해 끝에 남은 돈", () => {
  it("작년에 준공하고 올해 움직임이 없던 현장의 못 받은 돈도 ‘미수’에 들어간다 (대시보드와 같은 금액)", () => {
    const { db } = bare();
    db.billings.push({ id: "b1", siteId: db.sites[0].id, round: 1, amount: 100 * M, billedDate: "2026-06-30", status: "confirmed" });
    addOld(db, { status: "completed", endDate: "2025-10-31" }, 500 * M, 420 * M);
    const r = yearReport(db, 2026, TODAY);
    expect(r.totals.outstandingAtEnd).toBe(180 * M);
    expect(r.totals.outstandingAtEnd).toBe(portfolioTotals(db).outstanding);
    expect(r.sites.find((s) => s.site.id === "old")).toMatchObject({ quiet: true, billed: 0, received: 0, costTotal: 0, outstandingAtEnd: 80 * M });
    // 다 받은 준공 현장은 해마다 따라다니지 않는다
    db.payments.push({ id: "p2", siteId: "old", amount: 80 * M, receivedDate: "2025-12-01" });
    expect(yearReport(db, 2026, TODAY).sites.map((s) => s.site.id)).not.toContain("old");
  });

  it("보류 현장의 다음 해로 넘어가는 계약이 실적신고 표에서 빠지지 않는다", () => {
    const { db } = bare();
    addOld(db, { status: "hold", endDate: "2025-12-31" }, 200 * M, 200 * M, 500 * M);
    const s = yearReport(db, 2026, TODAY).sites.find((x) => x.site.id === "old")!;
    expect(s.left).toBe(300 * M);
    expect(s.outstandingAtEnd).toBe(0);
  });

  it("월 마감 — 이 달에 움직임이 없던 현장의 미수를 따로 알린다 (합계·마감 기록은 그대로)", () => {
    const { db } = bare();
    addOld(db, { status: "completed", endDate: "2025-10-31" }, 500 * M, 420 * M);
    const r = monthClose(db, "2026-11", TODAY);
    expect(r.quietAr).toEqual({ n: 1, amount: 80 * M });
    expect(r.totals.outstandingAtEnd + r.quietAr.amount).toBe(portfolioTotals(db).outstanding);
  });
});

describe("한 해 보고서 — 숫자를 보기 전에", () => {
  const used = (db: DemoDB, createdAt: string, date: string, over = {}) =>
    db.costEntries.push({ id: `e-${createdAt}`, siteId: db.sites[0].id, category: "material", amount: 10 * M, date, forecastImpact: "within_forecast", reason: "planned", note: "", source: "PC", createdBy: "u-ceo", createdAt, status: "active", ...over } as DemoDB["costEntries"][number]);

  it("앱을 쓰기 전 달은 등록된 현장이 없어도 ‘일한 현장 없음’이 아니라 ‘기록 없음’으로 알린다", () => {
    const { db } = bare();
    db.sites[0] = { ...db.sites[0], startDate: "2026-09-01" };
    used(db, "2026-11-05T03:00:00Z", "2026-11-05");
    const r = yearReport(db, 2026, TODAY);
    expect(monthRanges(r.gaps.noData)).toBe("1~10월");
    expect(r.months.some((m) => m.state === "none")).toBe(false);
    const info = yearWorkbook(db, r).sheets[0].rows.flat().join("\n");
    expect(info).toContain("기록이 없는 달: 1~10월");
    expect(info).not.toContain("빠진 달·확인 대기 원가 없음");
  });

  it("마감·확인 뒤에 숫자가 바뀐 달은 ‘마감·확인’으로 두지 않는다", () => {
    const { db } = bare();
    used(db, "2026-11-05T03:00:00Z", "2026-11-05");
    const close = COMMANDS.closeMonth(db, { month: "2026-11", note: "남은 일은 다음 달에 정리" } as never, { userId: "u-manager", now: new Date("2026-12-02T03:00:00Z") });
    const ok = COMMANDS.confirmMonthClose(close.db, { month: "2026-11" } as never, { userId: "u-ceo", now: new Date("2026-12-03T03:00:00Z") }).db;
    expect(yearReport(ok, 2026, TODAY).months[10]).toMatchObject({ state: "confirmed", changes: 0 });
    used(ok, "2026-12-10T03:00:00Z", "2026-11-20");
    const r = yearReport(ok, 2026, TODAY);
    expect(r.months[10].changes).toBeGreaterThan(0);
    expect(r.gaps.changed).toEqual(["2026-11"]);
    const w = yearWorkbook(ok, r);
    expect(w.sheets.find((s) => s.name === "달마다")!.rows[11][6]).toMatch(/^확인 뒤 바뀜 \d+건$/);
    expect(w.sheets[0].rows.flat().join("\n")).toContain("숫자가 바뀐 달: 11월");
  });

  it("해가 지난 뒤 원 계약금액을 고치면, 그해 표의 계약이 고친 뒤 금액이라고 알린다", () => {
    const { db } = bare();
    used(db, "2026-11-05T03:00:00Z", "2026-11-05");
    const s = db.sites[0];
    const c = db.contracts[0].contractAmount;
    const budgets = Object.fromEntries(db.budgets.filter((b) => b.siteId === s.id).map((b) => [b.category, b.amount])) as SaveSiteInput["budgets"];
    const edit: SaveSiteInput = { id: s.id, name: s.name, shortName: s.shortName, clientName: s.clientName, workType: s.workType, region: s.region, status: "active", startDate: s.startDate, endDate: s.endDate, contractAmount: c + 300 * M, budgets };
    const next = COMMANDS.saveSite(db, edit, { userId: "u-ceo", now: new Date("2027-02-10T03:00:00Z") }).db;
    const r = yearReport(next, 2026, "2027-02-10");
    expect(r.gaps.contractEdited).toEqual([s.shortName]);
    expect(yearReport(next, 2027, "2027-02-10").gaps.contractEdited).toEqual([]);
    const w = yearWorkbook(next, r);
    expect(w.sheets[1].rows[0]).toContain("원 계약금액(지금)");
    expect(w.sheets[0].rows.flat().join("\n")).toContain("2026년 말 계약서와 맞춰 보세요");
  });

  it("앱을 처음 쓴 날은 한국 날짜 — 1일 아침 7시 첫 출근이 앞 달로 잡히지 않는다", () => {
    const { db } = bare();
    used(db, "2026-11-30T22:05:00Z", "2026-12-01");
    expect(firstUseDate(db)).toBe("2026-12-01");
  });
});

describe("한 해 정리 엑셀", () => {
  it("소수 공수도 숫자 칸으로 — 엑셀에서 더하면 화면과 같다 · 발주처 공제 칸 · 지체상금을 뗀 입금의 통장 금액", async () => {
    const { db } = bare();
    const id = db.sites[0].id;
    const st = (month: string, manDays: number) => ({ id: `st-${month}`, month, gross: 10 * M, manDays, people: 3, sites: [], uploadedAt: "2026-12-01T00:00:00Z", uploadedBy: "u-ceo" });
    db.laborStatements = [st("2026-10", 40), st("2026-11", 52.5)] as unknown as DemoDB["laborStatements"];
    db.billings.push({ id: "b1", siteId: id, round: 1, amount: 100 * M, billedDate: "2026-06-30", status: "confirmed" });
    db.payments.push({ id: "p1", siteId: id, amount: 97 * M, receivedDate: "2026-07-30" });
    db.receivableAdjustments = [{ id: "a1", siteId: id, kind: "deduction", deductionType: "delay_penalty", amount: 3 * M, date: "2026-07-30", note: "", paymentId: "p1", createdAt: "2026-07-30T00:00:00Z", createdBy: "u-ceo" }];
    const w = yearWorkbook(db, yearReport(db, 2026, TODAY));
    expect(w.ok).toBe(true);
    const bytes = writeXlsx(w.sheets);
    expect((await verifyYearFile(bytes, w)).every((c) => c.ok)).toBe(true);
    const back = await readXlsx(bytes);
    expect(back.find((s) => s.name === "노무비 명세서")!.rows.map((x) => x[2])).toEqual(["공수", "40", "52.5", "92.5"]);
    // 글자가 아니라 숫자 칸 (엑셀 SUM에 잡힘) — 파일은 압축하지 않은 zip이라 그대로 보인다
    expect(new TextDecoder().decode(bytes)).toContain("<v>52.5</v>");
    const site = w.sheets[1];
    const col = site.rows[0].indexOf("2026년 발주처 공제(못 받는 돈)");
    expect(site.rows[1][col]).toBe(String(3 * M));
    // 통장 1억 700만 = 1.1 × 9,700만 + 0.1 × 지체상금 300만 — 넣을 때 쓰는 규칙과 거꾸로 맞는다
    expect(w.sheets.find((s) => s.name === "입금")!.rows[1][4]).toBe(String(107 * M));
    expect(vatExcludedPayment(bankAmountOf(db, db.payments[0]).bank, 3 * M)).toBe(97 * M);
  });
});

describe("노무비 속도 — 앱을 쓰기 전 노무비", () => {
  const input = (): SaveSiteInput => ({
    name: "한빛병원 증축 창호공사", shortName: "한빛병원", clientName: "한빛건설", workType: "창호", region: "", status: "active", startDate: "2026-09-01", endDate: "2027-03-31", contractAmount: 500 * M,
    budgets: { material: 200 * M, labor: 100 * M, subcontract: 0, equipment: 0, overhead: 20 * M }, progressPct: 55,
  });
  const make = () => {
    const r = saveSite(createSeed(NOW), input(), { userId: "u-ceo", now: NOW });
    return { db: r.db, site: r.db.sites.find((s) => s.shortName === "한빛병원")! };
  };
  const cost = (siteId: string, date: string, amount: number) => ({ id: `c-${date}`, siteId, category: "labor", amount, date, forecastImpact: "within_forecast", reason: "planned", note: "", source: "PC", createdBy: "u-ceo", createdAt: `${date}T03:00:00Z`, status: "active" }) as DemoDB["costEntries"][number];

  it("노무비가 석 달 빠진 현장을 ‘예상과 비슷합니다’라고 하지 않는다", () => {
    const { db, site } = make();
    db.costEntries.push(cost(site.id, "2026-12-20", 52 * M));
    expect(laborPace(db, site, TODAY).level).toBe("na");
  });

  it("지난 노무비를 한 줄 합계로 가져와도 ‘노무비가 없습니다’가 사라지고 계산한다", () => {
    const { db, site } = make();
    db.costEntries.push(cost(site.id, "2026-12-20", 5 * M));
    expect(laborPace(db, site, TODAY).level).toBe("na");
    const done = importData(db, { kind: "cost", text: "현장,날짜,항목,금액,성격,사유,메모\n한빛병원,2026-11-30,노무,30000000,계획 내,계획,9~11월 노무비 합계" } as never, { userId: "u-ceo", now: NOW }).db;
    const p = laborPace(done, done.sites.find((s) => s.id === site.id)!, TODAY);
    expect(p.level).toBe("under");
    expect(p.incurred).toBe(35 * M);
  });

  it("본사가 저장한 0%는 활동 이력이 지워져도 기록으로 남는다", () => {
    const { db } = make();
    const s = db.sites.find((x) => x.shortName === "한빛병원")!;
    s.progressPct = 0;
    expect(sitePlan(db, s, TODAY).status).toBe("no_progress");
    const set = updateProgress(db, { siteId: s.id, progressPct: 0, stages: [] }, { userId: "u-ceo", now: NOW }).db;
    set.activityLogs = [];
    expect(sitePlan(set, set.sites.find((x) => x.id === s.id)!, TODAY).status).toBe("behind");
  });

  it("공정 단계의 공정률도 숫자만 받는다", () => {
    for (const bad of ["abc", {}, Number.NaN, null]) {
      const st = [{ name: "골조", startDate: "2026-09-01", endDate: "2026-10-31", progressPct: bad as never }];
      expect(() => saveSite(createSeed(NOW), { ...input(), stages: st }, { userId: "u-ceo", now: NOW })).toThrow("입력값을 확인해주세요.");
    }
  });
});

describe("처리 대기 순서", () => {
  it("사람이 기다리는 일이 달마다 하는 일보다 앞 — 휴대폰은 앞의 4가지만 펼친다", () => {
    const db = createSeed(NOW);
    const keys = pendingItems(db, TODAY, true, "ceo").map((i) => i.key);
    const at = (k: string) => keys.indexOf(k as never);
    expect(at("wo-late")).toBeGreaterThanOrEqual(0);
    for (const first of ["wo-late", "defect", "partner", "fix", "cost"]) for (const later of ["labor", "warranty", "ready", "feedback"]) expect(at(first), `${first} < ${later}`).toBeLessThan(at(later));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("오래된 브라우저 안내", () => {
  /** 그 브라우저인 척 스크립트를 돌려 무엇이 뜨는지 본다 */
  function open(o: { ua: string; lookbehind?: boolean; layer?: boolean; mix?: boolean; platform?: string; touch?: number; store?: Record<string, string> }) {
    const store = o.store ?? {};
    const body: { kids: El[] } = { kids: [] };
    interface El { tag: string; id: string; text: string; attrs: Record<string, string>; kids: El[]; style: Record<string, string>; onclick?: () => void; parentNode?: { removeChild: (e: El) => void } }
    const el = (tag: string): El & { setAttribute: (k: string, v: string) => void; appendChild: (e: El) => void } => {
      const e = { tag, id: "", text: "", attrs: {} as Record<string, string>, kids: [] as El[], style: {} as Record<string, string>, setAttribute: (k: string, v: string) => void (e.attrs[k] = v), appendChild: (c: El) => void (c.tag === "#text" ? (e.text += c.text) : e.kids.push(c)) } as never as El & { setAttribute: (k: string, v: string) => void; appendChild: (e: El) => void };
      return e;
    };
    const doc = { readyState: "complete", getElementById: () => null, createElement: el, createTextNode: (text: string) => ({ tag: "#text", text }), addEventListener: () => {}, body: { appendChild: (e: El) => { e.parentNode = { removeChild: (x) => void (body.kids = body.kids.filter((k) => k !== x)) }; body.kids.push(e); } } };
    const R = class { constructor(s: string) { if (o.lookbehind === false && s.includes("(?<!")) throw new SyntaxError("x"); } };
    const win = { CSS: {}, ...(o.layer === false ? {} : { CSSLayerBlockRule: class {} }) };
    new Function("window", "document", "navigator", "CSS", "RegExp", "localStorage", OLD_BROWSER_SCRIPT)(win, doc, { userAgent: o.ua, platform: o.platform ?? "", maxTouchPoints: o.touch ?? 0 }, { supports: () => o.mix !== false }, R, { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) });
    const box = body.kids[0];
    const text = (e?: El): string => (e ? [e.text, ...e.kids.map(text)].join(" ") : "");
    return { kind: box?.attrs["data-kind"], text: text(box), close: () => box?.kids.at(-1)?.onclick?.(), left: () => body.kids.length, store };
  }
  const WIN7 = "Mozilla/5.0 (Windows NT 6.1; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36";

  it("새 브라우저에는 뜨지 않는다", () => expect(open({ ua: WIN7 }).left()).toBe(0));

  it("색만 조금 다른 브라우저(윈도우 7의 크롬 109)는 화면을 가리지 않는 띠만 — 닫으면 다시 뜨지 않는다", () => {
    const a = open({ ua: WIN7, mix: false });
    expect(a.kind).toBe("tint");
    expect(a.text).toContain("조금 다르게 보일 수 있습니다");
    a.close();
    expect(a.left()).toBe(0);
    expect(a.store[OLD_BROWSER_KEY]).toBe("1");
    expect(open({ ua: WIN7, mix: false, store: a.store }).left()).toBe(0);
    // 앱이 열리지 않는 브라우저에는 닫은 적이 있어도 알린다
    expect(open({ ua: WIN7, mix: false, layer: false, store: a.store }).kind).toBe("blocked");
  });

  it("아이패드(컴퓨터인 척하는 사파리)에는 크롬이 아니라 iPadOS 업데이트를 안내한다", () => {
    const p = open({ ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_6) AppleWebKit/605.1.15 Version/15.6 Safari/605.1.15", platform: "MacIntel", touch: 5, lookbehind: false });
    expect(p.kind).toBe("blocked");
    expect(p.text).toContain("iPadOS를 16.4 이상으로");
    expect(p.text).not.toContain("크롬");
  });

  it("‘다른 브라우저로 열기’는 안드로이드 카카오톡에서만 — 아이폰은 어느 브라우저든 같다", () => {
    const ios = open({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) KAKAOTALK 10", lookbehind: false });
    expect(ios.text).toContain("iOS를 16.4 이상으로");
    expect(ios.text).not.toContain("다른 브라우저로 열기");
    expect(open({ ua: "Mozilla/5.0 (Linux; Android 9) Chrome/80 KAKAOTALK 9", layer: false }).text).toContain("다른 브라우저로 열기");
  });
});
