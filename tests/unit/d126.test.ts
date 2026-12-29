/** D-126 — 1월 첫 주를 네 사람 처지에서 써 보고 고친 것 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { editCostEntry, submitFieldReport, type FieldReportInput } from "@/lib/data/commands";
import { reviewReport, supplementReport } from "@/lib/data/opsCommands";
import { daysBetween, josa, manToWon, manTyping, parseKoreanWon, todayIso, wonBad, wonOf, wonSettled, wonTyping } from "@/lib/domain/format";
import { oddMoneyDate, oddMoneyDates } from "@/lib/domain/moneyDate";
import { dailyLog } from "@/lib/domain/dailylog";
import { moneyIntegrity } from "@/lib/domain/integrity";
import { flowOrder, resumeStack, type Draft } from "@/components/easy/draft";
import { easyWon } from "@/components/easy/words";
import { monthClose } from "@/lib/domain/monthClose";
import type { DemoDB } from "@/lib/domain/types";

const seed = () => createSeed();
const CEO = { userId: "u-ceo" };

describe("돈 칸 — 한글로 적은 금액", () => {
  it("‘1억2천만’이 12원이 되지 않는다", () => {
    expect(wonOf("1억2천만")).toBe(120_000_000);
    expect(wonOf("420만")).toBe(4_200_000);
    expect(wonOf("6천만")).toBe(60_000_000);
    expect(wonOf("850만원")).toBe(8_500_000);
  });
  it("한 글자씩 쳐도 붙여 넣은 것과 같은 금액 — ‘1.5억’의 점이 지워져 15억이 되던 것", () => {
    const typed = (text: string) => wonOf([...text].reduce((v, c) => wonTyping(v + c), ""));
    expect(typed("1.5억")).toBe(150_000_000);
    expect(typed("2.5천만")).toBe(25_000_000);
    expect(typed("12.5만")).toBe(125_000);
    expect(typed("3천5백만")).toBe(35_000_000);
    expect(typed("1,200,000원")).toBe(1_200_000);
    expect(typed("₩ 4 200 000")).toBe(4_200_000);
    expect(typed("５，０００，０００")).toBe(5_000_000);
    // 엑셀에서 붙인 것 · 음수는 다른 금액으로 바꾸지 않고 막는다
    expect(wonOf(wonTyping("1,200,000.00"))).toBe(1_200_000);
    for (const bad of ["-5,000,000", "(5,000,000)", "1,200.5", "12.34"]) expect(wonBad(wonTyping(bad)), bad).toBe(true);
  });
  it("‘1억 2천’은 1억 2천만 · 짐작할 수 없는 ‘1억 5’는 받지 않는다", () => {
    expect(parseKoreanWon("1억 2천")).toBe(120_000_000);
    expect(parseKoreanWon("1억2천5백만")).toBe(125_000_000);
    expect(parseKoreanWon("3천5백만")).toBe(35_000_000);
    expect(parseKoreanWon("2.5천만")).toBe(25_000_000);
    expect(parseKoreanWon("3,500만 5,000")).toBe(35_005_000);
    expect(parseKoreanWon("1억 20,000,000")).toBe(120_000_000);
    expect(parseKoreanWon("5천")).toBe(5_000);
    for (const bad of ["1억 5000", "만", "억만", "5만3억", "3억2억", "1억.5", "3천5"]) expect(parseKoreanWon(bad), bad).toBeNaN();
    expect(parseKoreanWon("1억 5")).toBeNaN();
    expect(wonOf("1억 5")).toBe(0);
  });
  it("치는 중에는 한글을 지우지 않고, 벗어나면 숫자로 · 못 읽으면 그대로 둔다", () => {
    expect(wonTyping("1ㅇ")).toBe("1ㅇ");
    expect(wonTyping("1억")).toBe("1억");
    expect(wonTyping("0012000")).toBe("12,000");
    expect(wonTyping("12a00")).toBe("12a00"); // 지워서 다른 금액으로 만들지 않는다 — 못 읽는 글은 저장이 막힌다
    expect(wonBad("12a00")).toBe(true);
    expect(wonSettled("1억2천만")).toBe("120,000,000");
    expect(wonSettled("억만")).toBe("억만");
    expect(wonOf("억만")).toBe(0);
  });
});

describe("며칠 지났나 — 아침 9시 전에도 같은 날수", () => {
  it("한국 달력으로 센다", () => {
    expect(daysBetween("2026-12-07", new Date("2027-01-03T22:29:00Z"))).toBe(28); // 1/4 07:29
    expect(daysBetween("2026-12-07", new Date("2027-01-04T00:20:00Z"))).toBe(28); // 1/4 09:20
    expect(daysBetween("2027-01-04", new Date("2027-01-03T22:29:00Z"))).toBe(0);
  });
});

describe("돈 날짜의 연도", () => {
  const today = todayIso();
  const db = seed();
  const site = db.sites.find((s) => db.billings.some((b) => b.siteId === s.id))!;
  const first = db.billings.filter((b) => b.siteId === site.id).map((b) => b.billedDate).sort()[0];
  const yearOff = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;

  it("첫 기성보다 앞선 입금은 묻고, 맞는 연도를 권한다", () => {
    const last = db.billings.filter((b) => b.siteId === site.id).map((b) => b.billedDate).sort().at(-1)!;
    const odd = oddMoneyDate(db, site.id, "payment", yearOff(last), today);
    expect(odd?.why).toContain("첫 기성");
    expect(odd?.fix).toBe(last);
    expect(oddMoneyDate(db, site.id, "payment", today, today)).toBeNull();
    expect(oddMoneyDate(db, site.id, "payment", first, today)?.why ?? "").not.toContain("첫 기성");
  });
  it("착공보다 앞선 기성은 묻는다 · 오늘 이후 날짜는 다른 안내가 맡는다", () => {
    expect(oddMoneyDate(db, site.id, "billing", yearOff(site.startDate), today)?.why).toContain("착공일");
    expect(oddMoneyDate(db, site.id, "billing", "2999-01-01", today)).toBeNull();
  });
  it("이미 저장된 것은 자료 점검에서 보인다 (시연 자료에는 없다)", () => {
    expect(oddMoneyDates(db, today)).toEqual([]);
    const bad: DemoDB = { ...db, payments: [...db.payments, { id: "p-old", siteId: site.id, amount: 1_000_000, receivedDate: yearOff(first), createdAt: new Date().toISOString(), createdBy: "u-ceo" }] };
    const row = moneyIntegrity(bad, today).find((c) => c.key === "dates")!;
    expect(row.level).toBe("warn");
    expect(row.title).toContain("기성·입금 날짜 1건");
  });
});

describe("단위를 빠뜨린 금액 찾기", () => {
  it("12원짜리 기성·420원짜리 원가를 자료 점검이 찾는다 (시연 자료에는 없다)", () => {
    const db = seed();
    const today = todayIso();
    const row = (d: DemoDB) => moneyIntegrity(d, today).find((c) => c.key === "tiny")!;
    expect(row(db).level).toBe("ok");
    const bad: DemoDB = { ...db, billings: [...db.billings, { ...db.billings[0], id: "b12", amount: 12 }], costEntries: [...db.costEntries, { ...db.costEntries[0], id: "c420", source: "PC", status: "active", amount: 420 }] };
    // ‘1500만’이 1,500원으로 저장된 입금도
    const pay: DemoDB = { ...db, payments: [...db.payments, { ...db.payments[0], id: "p1500", amount: 1_500 }] };
    expect(row(pay)).toMatchObject({ level: "warn", detail: expect.stringContaining("1,500원") });
    expect(row(bad)).toMatchObject({ level: "warn", title: expect.stringContaining("2건"), detail: expect.stringContaining("12원") });
  });
});

describe("제때 적은 선급금은 의심하지 않는다", () => {
  it("첫 기성보다 20일 앞선 입금 — 그때 적었으면 자료 점검에 남지 않는다. 1년이 지나도", () => {
    const db = seed();
    const site = db.sites.find((s) => db.billings.some((b) => b.siteId === s.id))!;
    const first = db.billings.filter((b) => b.siteId === site.id).map((b) => b.billedDate).sort()[0];
    const early = new Date(Date.parse(`${first}T00:00:00Z`) - 20 * 86_400_000).toISOString();
    const adv: DemoDB = { ...db, payments: [...db.payments, { id: "adv", siteId: site.id, amount: 30_000_000, receivedDate: early.slice(0, 10), createdAt: early, createdBy: "u-ceo" }] };
    expect(oddMoneyDates(adv, todayIso())).toEqual([]);
    expect(oddMoneyDates(adv, `${Number(todayIso().slice(0, 4)) + 2}-06-01`)).toEqual([]);
  });
});

describe("비용마다 이유", () => {
  const db = seed();
  const site = db.sites.find((s) => s.status === "active")!;
  const base: FieldReportInput = { idempotencyKey: "k1", siteId: site.id, reportDate: todayIso(), workDone: "설치", photos: [], costs: [] };
  it("계획 안 인건비와 설계변경 자재비가 서로 다른 이유로 저장된다", () => {
    const r = submitFieldReport(
      db,
      {
        ...base,
        reason: "planned",
        costs: [
          { category: "labor", amount: 600_000, forecastImpact: "within_forecast", reason: "planned" },
          { category: "material", amount: 4_800_000, forecastImpact: "additional", reason: "design_change" },
        ],
      },
      { userId: site.fieldUserId },
    );
    const made = r.db.costEntries.slice(-2);
    expect(made.map((e) => e.reason)).toEqual(["planned", "design_change"]);
  });
  it("이유를 하나만 보내던 옛 화면·본사 PC 입력도 그대로 된다 · 엉뚱한 이유는 거절", () => {
    const costs = [{ category: "material" as const, amount: 100_000, forecastImpact: "additional" as const }];
    expect(submitFieldReport(db, { ...base, reason: "rework", costs }, { userId: site.fieldUserId }).db.costEntries.at(-1)!.reason).toBe("rework");
    expect(() => submitFieldReport(db, { ...base, costs }, { userId: site.fieldUserId })).toThrow();
    expect(() => submitFieldReport(db, { ...base, costs: [{ ...costs[0], reason: "x" as never }] }, { userId: site.fieldUserId })).toThrow();
  });
  it("본사가 원가 수정에서 사유를 바로잡으면 이력에 남는다", () => {
    const made = submitFieldReport(db, { ...base, reason: "planned", costs: [{ category: "material", amount: 100_000, forecastImpact: "additional" }] }, { userId: site.fieldUserId }).db;
    const e = made.costEntries.at(-1)!;
    const next = editCostEntry(made, e.id, { amount: e.amount, category: e.category, note: e.note, reason: "design_change" }, CEO).db.costEntries.at(-1)!;
    expect(next.reason).toBe("design_change");
    expect(next.editHistory!.at(-1)!.before.reason).toBe("planned");
    expect(() => editCostEntry(made, e.id, { amount: 1, category: e.category, note: "", reason: "nope" as never }, CEO)).toThrow();
  });
});

describe("보완 답이 공사일보에", () => {
  it("본사가 물은 말과 현장 답이 그날 일보에 함께 나온다", () => {
    let db = seed();
    const site = db.sites.find((s) => s.status === "active")!;
    const sent = submitFieldReport(db, { idempotencyKey: "k2", siteId: site.id, reportDate: todayIso(), workDone: "앵커 12개 설치", photos: [], costs: [] }, { userId: site.fieldUserId });
    db = sent.db;
    const id = db.reports.find((r) => r.workDone === "앵커 12개 설치")!.id;
    db = reviewReport(db, { reportId: id, decision: "return", note: "도면은 10개인데요?" }, CEO).db;
    db = supplementReport(db, { reportId: id, text: "10개가 맞습니다" }, { userId: site.fieldUserId }).db;
    expect(dailyLog(db, db.sites.find((s) => s.id === site.id)!, todayIso()).fixes).toEqual(["도면은 10개인데요? → 10개가 맞습니다"]);
  });
});

describe("쓰다 만 보고 이어 쓰기", () => {
  const d = (x: Partial<Draft>): Draft => ({ siteId: "s", reportDate: todayIso(), work: ["배관"], workText: "", progress: null, issueYes: null, issueChips: [], issueText: "", costYes: null, costs: [], reason: "", ...x });
  const cost = { key: "c", category: "material" as const, amountMan: 10, byPeople: false, people: 1, days: 1, dayRate: 0, impact: "" as const };
  it("묻지 않은 질문을 건너뛰지 않는다 — 멈춘 자리부터", () => {
    expect(resumeStack(d({ at: "progress" }), "full", true)).toEqual(["work", "progress"]);
    expect(resumeStack(d({ at: "photo" }), "full", true)).toEqual(["work", "progress", "photo"]);
    expect(resumeStack(d({ at: "issue" }), "full", false)).toEqual(["work", "photo", "issue"]);
  });
  it("확인 화면까지 갔던 것만 확인 화면으로 · 예전 보고(자리 기록 없음)는 처음부터", () => {
    expect(resumeStack(d({ at: "confirm" }), "full", true)).toEqual(["work", "confirm"]);
    expect(resumeStack(d({}), "full", true)).toEqual(["work"]);
  });
  it("비용을 적다 멈췄으면 그 비용의 금액부터 — 처음 값(1명 × 1일)을 적은 것처럼 보내지 않는다", () => {
    const whole = { ...cost, key: "w", impact: "additional" as const };
    expect(resumeStack(d({ at: "cost-amt", costs: [cost] }), "full", true)).toEqual(["work", "progress", "photo", "issue", "cost", "cost-amt"]);
    expect(resumeStack(d({ at: "cost-team", costs: [whole, cost] }), "full", true)).toEqual(["work", "progress", "photo", "issue", "cost", "cost-list", "cost-team"]);
    expect(resumeStack(d({ at: "cost-kind", costs: [cost] }), "cost", true)).toEqual(["cost-cat", "cost-amt"]);
    expect(resumeStack(d({ at: "confirm", costs: [whole, cost] }), "full", true)).toEqual(["work", "confirm", "cost-amt"]);
    // 다 적은 비용만 있으면 목록부터
    expect(resumeStack(d({ at: "cost-list", costs: [whole] }), "full", true).at(-1)).toBe("cost-list");
    expect(resumeStack(d({ at: "cost-cat", costs: [whole] }), "full", true).at(-1)).toBe("cost-list");
    expect(resumeStack(d({ at: "cost-cat" }), "full", true).at(-1)).toBe("cost");
    expect(flowOrder("full", false, true).at(-1)).toBe("confirm");
  });
});

describe("노무비가 하나도 없는 달", () => {
  const db0 = seed();
  const site = db0.sites.find((s) => s.status === "active")!;
  const month = "2026-09";
  const bare: DemoDB = {
    ...db0,
    sites: [{ ...site, startDate: "2026-08-01" }],
    costEntries: [],
    crewChecks: [],
    payrollStatements: [],
    reports: [1, 2, 3].map((n) => ({ ...db0.reports[0], id: `r${n}`, siteId: site.id, status: "submitted", kind: undefined, importBatchId: undefined, reportDate: `${month}-0${n}`, costEntryIds: [], photoIds: [] })),
  } as DemoDB;
  const said = (db: DemoDB) => monthClose(db, month, "2026-10-05").items.filter((i) => i.text.includes("노무비가 하나도 없는"));
  it("현장 보고는 있는데 노무비가 없으면 닫기 전에 알린다", () => {
    expect(said(bare)).toHaveLength(1);
    expect(said(bare)[0].text).toContain(`${site.shortName}(현장 보고 3일)`);
  });
  it("외주로 한 현장·일이 없던 현장·노무비가 있는 달에는 말하지 않는다", () => {
    const cost = (category: string) => [{ id: "c", siteId: site.id, category, amount: 1000, date: `${month}-02`, forecastImpact: "within_forecast", reason: "planned", note: "", source: "PC", createdBy: "u-ceo", createdAt: `${month}-02T00:00:00Z`, status: "active" }];
    expect(said({ ...bare, costEntries: cost("subcontract") } as DemoDB)).toHaveLength(0);
    expect(said({ ...bare, costEntries: cost("labor") } as DemoDB)).toHaveLength(0);
    expect(said({ ...bare, costEntries: cost("material") } as DemoDB)).toHaveLength(1);
    expect(said({ ...bare, reports: [] })).toHaveLength(0);
  });
});

describe("받침에 맞는 말", () => {
  it("현장 이름에 따라 붙는 말이 달라진다", () => {
    expect(josa("한빛물류", "이에요", "예요")).toBe("한빛물류예요");
    expect(josa("새봄병원", "이에요", "예요")).toBe("새봄병원이에요");
    expect(josa("서울", "으로", "로")).toBe("서울로");
    expect(josa("A동", "으로", "로")).toBe("A동으로");
    expect(josa("B2", "을", "를")).toBe("B2를");
  });
});

describe("‘만 원’ 칸 (D-128)", () => {
  const typed = (text: string, digits?: number) => [...text].reduce((v, c) => manTyping(v + c, digits), "");
  it("점을 지우지 않는다 — ‘12.5’가 125만 원이 되던 것", () => {
    expect(typed("12.5")).toBe("12.5");
    expect(typed("8.55")).toBe("8.55");
    expect(typed("8.5.5")).toBe("8.55");
    expect(typed(".5")).toBe("0.5");
    expect(typed("0012")).toBe("12");
    expect(manTyping("1,234")).toBe("1234");
  });
  it("팀 단가 — ‘23.5’·‘23만5천’·‘235,000원’이 아닌 것까지 구별", () => {
    expect(manToWon("23.5")).toBe(235_000);
    expect(manToWon("23만5천")).toBe(235_000);
    expect(manToWon("15.55")).toBe(155_500);
    expect(manToWon("30")).toBe(300_000);
    expect(manToWon("")).toBeNaN();
    expect(manToWon("23a")).toBeNaN();
  });
  it("현장 화면의 금액 읽기 — 만 원이 안 되는 끝전도 말한다", () => {
    expect(easyWon(125_000)).toBe("12만 5,000원");
    expect(easyWon(120_000)).toBe("12만 원");
    expect(easyWon(5_000)).toBe("5,000원");
    expect(easyWon(100_005_000)).toBe("1억 5,000원");
    expect(easyWon(123_450_000)).toBe("1억 2,345만 원");
    expect(easyWon(0)).toBe("0원");
  });
});
