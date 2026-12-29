/** D-111 받을 돈 챙기기 — 받기로 한 날·연락 기록·거래처 입금 습관. 앱이 입금을 예측하지 않는다 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { COMMANDS } from "@/lib/data/registry";
import { hqBrief } from "@/lib/domain/brief";
import { siteFinancials } from "@/lib/domain/calc";
import { changesAfterClose } from "@/lib/domain/closeRecord";
import { COLLECT_MIN, COLLECT_NOTES_MAX, collectDue, collectDueError, collectRows, collectSummary, laterByMonth, payHabits, undatedRetention } from "@/lib/domain/collections";
import { pendingItems } from "@/lib/domain/pending";
import { receivableAging } from "@/lib/domain/risk";
import { simulate } from "./moneySim";
import type { DemoDB, ReceivableAdjustment } from "@/lib/domain/types";

const NOW = new Date("2026-12-10T03:00:00Z");
const TODAY = "2026-12-10";
const M = 1_000_000;
const ctx = (userId = "u-ceo", now = NOW) => ({ userId, now });

/** 현장 하나 · 기성 3건(1억씩) · 입금 1억 5천 → 2차 5천, 3차 1억 남음 */
function make(): DemoDB {
  const db = createSeed(NOW);
  db.sites = [db.sites[0]];
  const siteId = db.sites[0].id;
  Object.assign(db, { receivableAdjustments: [], monthCloses: [] });
  db.billings = ["2026-08-31", "2026-09-30", "2026-10-31"].map((billedDate, i) => ({ id: `b${i + 1}`, siteId, round: i + 1, amount: 100 * M, billedDate, status: "confirmed" as const }));
  db.payments = [{ id: "p1", siteId, amount: 100 * M, receivedDate: "2026-10-10" }, { id: "p2", siteId, amount: 50 * M, receivedDate: "2026-11-20" }];
  return db;
}
const note = (db: DemoDB, a: object, c = ctx()) => COMMANDS.noteCollection(db, a as never, c).db;
const adj = (o: Partial<ReceivableAdjustment>): ReceivableAdjustment => ({ id: "r1", siteId: "site-a", kind: "retention", amount: 10 * M, date: "2026-11-20", note: "", createdAt: "2026-11-20T00:00:00Z", createdBy: "u-ceo", ...o });

describe("목록과 합계", () => {
  it("기성별 남은 돈은 미수 계산과 같다 — 기성 줄 + 유보금 줄 + 날짜 없는 유보금 = 미수금", () => {
    const db = make();
    const total = () => collectSummary(collectRows(db, TODAY), TODAY).total + undatedRetention(db);
    expect(collectRows(db, TODAY).map((r) => [r.id, r.unpaid, r.covered, r.state])).toEqual([["b2", 50 * M, 50 * M, "none"], ["b3", 100 * M, 0, "none"]]);
    expect(total()).toBe(siteFinancials(db, "site-a").outstanding);
    // 날짜 없는 유보금 → 목록 밖 한 줄 · 날짜 있는 유보금 → 따로 한 줄 · 이미 받을 날이 지난 유보금도 한 번만 센다
    for (const dueDate of [undefined, "2027-12-31", "2026-12-01"]) {
      db.receivableAdjustments = [adj({ dueDate })];
      expect(total(), String(dueDate)).toBe(siteFinancials(db, "site-a").outstanding);
      expect(collectRows(db, TODAY).filter((r) => r.retention)).toHaveLength(dueDate ? 1 : 0);
    }
    expect(collectRows(db, TODAY)[0]).toMatchObject({ id: "r1", state: "late", dueIn: -9, unpaid: 10 * M });
    // 공제는 받지 못하는 돈 — 목록에서도 빠진다
    db.receivableAdjustments = [adj({ kind: "deduction", deductionType: "setoff", amount: 20 * M })];
    expect(total()).toBe(130 * M);
  });

  it("무작위 운영 자료 4벌 — 현장마다 목록 합 + 날짜 없는 유보금 = 미수금 (어느 날에 보아도)", () => {
    let rowsSeen = 0;
    let held = 0;
    for (let seed = 101; seed < 105; seed++) {
      const db = simulate(seed, 70, { receivables: true, imports: true }).db;
      for (const day of ["2026-12-31", "2027-06-30", "2028-12-31"]) {
        const rows = collectRows(db, day);
        rowsSeen += rows.length;
        for (const s of db.sites) {
          const f = siteFinancials(db, s.id);
          if (f.outstanding < 0) continue; // 더 받은 현장
          const undated = undatedRetention({ ...db, receivableAdjustments: (db.receivableAdjustments ?? []).filter((a) => a.siteId === s.id) });
          held += undated;
          // 유보금이 미수보다 큰 현장은 없어야 한다 (명령이 막는다)
          expect(rows.filter((r) => r.site.id === s.id).reduce((a, r) => a + r.unpaid, 0) + undated, `${seed} ${s.shortName} ${day}`).toBe(f.outstanding);
        }
        expect(rows.every((r) => r.unpaid > 0 && r.covered >= 0)).toBe(true);
      }
    }
    expect(rowsSeen).toBeGreaterThan(20);
    expect(held).toBeGreaterThan(0);
  }, 60_000);

  it("약속일 지남 → 오늘 → 7일 안 → 예정 → 날짜 없음 순서 · 이달 말일까지/다음 달부터로 나눈다", () => {
    let db = make();
    db.payments = [];
    db.billings.push({ ...db.billings[2], id: "b4", round: 4, billedDate: "2026-11-30" }, { ...db.billings[2], id: "b5", round: 5, billedDate: "2026-12-05" });
    db = note(db, { billingId: "b5", dueDate: "2026-12-09" });
    db = note(db, { billingId: "b4", dueDate: "2026-12-10" });
    db = note(db, { billingId: "b3", dueDate: "2026-12-17" });
    db = note(db, { billingId: "b2", dueDate: "2027-01-15" });
    const rows = collectRows(db, TODAY);
    expect(rows.map((r) => [r.id, r.state, r.dueIn])).toEqual([["b5", "late", -1], ["b4", "today", 0], ["b3", "soon", 7], ["b2", "later", 36], ["b1", "none", undefined]]);
    const one = { n: 1, amount: 100 * M };
    expect(collectSummary(rows, TODAY)).toEqual({ total: 500 * M, late: one, thisMonth: { n: 2, amount: 200 * M }, later: one, none: one });
    // 다음 달부터는 달마다 — 합은 ‘다음 달부터’와 같고, 지났거나 이달·날짜 없는 돈은 넣지 않는다
    expect(laterByMonth(rows, TODAY)).toEqual([{ month: "2027-01", ...one }]);
    db = note(db, { billingId: "b3", dueDate: "2027-01-03" });
    db = note(db, { billingId: "b1", dueDate: "2027-03-31" });
    const later = collectRows(db, TODAY);
    expect(laterByMonth(later, TODAY)).toEqual([{ month: "2027-01", n: 2, amount: 200 * M }, { month: "2027-03", ...one }]);
    expect(laterByMonth(later, TODAY).reduce((a, m) => a + m.amount, 0)).toBe(collectSummary(later, TODAY).later.amount);
  });

  it("다 들어오면 목록과 처리 대기에서 저절로 사라지고, 입금을 취소하면 돌아온다", () => {
    let db = note(make(), { billingId: "b2", dueDate: "2026-12-01", note: "통화함 — 1일 지급 약속" });
    const n = (d: DemoDB) => pendingItems(d, TODAY, true).find((i) => i.key === "collect")?.n ?? 0;
    expect(n(db)).toBe(1);
    expect(collectDue(db, "2026-11-30")).toHaveLength(0);
    expect(hqBrief(db, TODAY, true).lines.find((l) => l.key === "collect")).toMatchObject({ n: 1, href: "/finance#collect", label: "받기로 한 날이 된 돈" });
    db = COMMANDS.addPayment(db, { siteId: "site-a", amount: 50 * M, receivedDate: TODAY } as never, ctx()).db;
    expect(n(db)).toBe(0);
    expect(collectRows(db, TODAY).map((r) => r.id)).toEqual(["b3"]);
    db = COMMANDS.voidMoneyRecord(db, { kind: "payment", id: db.payments.at(-1)!.id, reason: "다른 회사 입금" } as never, ctx()).db;
    expect(n(db)).toBe(1);
  });
});

describe("기록 남기기", () => {
  it("금액·예상이익·마감한 달은 바뀌지 않는다 · 누가 언제 남겼는지 · 활동 이력에 통화 내용은 옮기지 않는다", () => {
    let db = make();
    db = COMMANDS.closeMonth(db, { month: "2026-11", note: "남은 일은 다음 달에 정리", ackOpen: 1 } as never, ctx("u-manager", new Date("2026-12-02T03:00:00Z"))).db;
    const before = siteFinancials(db, "site-a");
    const next = note(db, { billingId: "b3", note: "  김과장 통화 — 20일 지급  ", dueDate: "2026-12-20" }, ctx("u-manager"));
    expect(siteFinancials(next, "site-a")).toEqual(before);
    expect(next.profitAdjustments ?? []).toEqual(db.profitAdjustments ?? []);
    expect(changesAfterClose(next, next.monthCloses![0], TODAY)).toEqual(changesAfterClose(db, db.monthCloses![0], TODAY));
    expect(next.billings[2]).toMatchObject({ dueDate: "2026-12-20", collect: [{ by: "u-manager", at: NOW.toISOString(), note: "김과장 통화 — 20일 지급", dueDate: "2026-12-20" }] });
    expect(JSON.stringify(next.activityLogs)).toContain("받기로 한 날");
    expect(JSON.stringify(next.activityLogs)).not.toContain("김과장");
    // 원본은 그대로 (되돌리기·동시 저장)
    expect(db.billings[2].collect).toBeUndefined();
  });

  it("날짜를 바꾸고 지우면 그때마다 남는다 · 내용만 남기면 날짜는 그대로", () => {
    let db = note(make(), { billingId: "b2", dueDate: "2026-12-01" });
    db = note(db, { billingId: "b2", note: "담당자 부재 — 다시 연락" });
    expect(db.billings[1].dueDate).toBe("2026-12-01");
    db = note(db, { billingId: "b2", dueDate: "2026-12-24", note: "24일로 미뤄 달라고 함" });
    db = note(db, { billingId: "b2", dueDate: null });
    expect(db.billings[1].dueDate).toBeUndefined();
    expect(db.billings[1].collect!.map((n) => [n.note, n.dueDate])).toEqual([["", "2026-12-01"], ["담당자 부재 — 다시 연락", undefined], ["24일로 미뤄 달라고 함", "2026-12-24"], ["", null]]);
  });

  it("잘못된 입력은 막는다", () => {
    const db = make();
    const bad = (a: object, re: RegExp) => {
      try {
        note(db, { billingId: "b2", ...a });
      } catch (e) {
        return expect(Object.values((e as { fieldErrors?: object }).fieldErrors ?? {}).join() || (e as Error).message, JSON.stringify(a)).toMatch(re);
      }
      throw new Error(`막지 못함 ${JSON.stringify(a)}`);
    };
    bad({}, /연락 내용이나/);
    bad({ note: " " }, /연락 내용이나/);
    bad({ note: "ㅇ" }, /2자 이상/);
    bad({ note: "가".repeat(201) }, /200자/);
    bad({ note: { a: 1 } }, /확인해/);
    bad({ dueDate: "2026-09-29" }, /청구한 날보다/);
    bad({ dueDate: "2026-02-30" }, /날짜를 확인/);
    bad({ dueDate: "20261220" }, /날짜를 확인/);
    bad({ dueDate: 20261220 }, /날짜를 확인/);
    bad({ dueDate: "2062-12-20" }, /너무 먼/);
    bad({ billingId: "없음", note: "통화함" }, /기성을 찾을 수 없/);
    bad({ billingId: undefined, retentionId: "없음", note: "통화함" }, /유보금을 찾을 수 없/);
    const once = note(db, { billingId: "b2", note: "통화함", idempotencyKey: "idem-111-1" });
    expect(() => note(once, { billingId: "b2", note: "통화함", idempotencyKey: "idem-111-1" })).toThrow(/이미 저장/);
    once.billings[1].collect = Array.from({ length: COLLECT_NOTES_MAX }, (_, i) => ({ id: `n${i}`, at: NOW.toISOString(), by: "u-ceo", note: "통화함" }));
    expect(() => note(once, { billingId: "b2", note: "통화함" })).toThrow();
    // 기록이 가득 차도 날짜는 미룰 수 있다
    expect(note(once, { billingId: "b2", dueDate: "2027-01-10" }).billings[1].dueDate).toBe("2027-01-10");
  });

  it("기성을 넣을 때 함께 적을 수 있다 (선택)", () => {
    const db = make();
    const add = (o: object) => COMMANDS.addBilling(db, { siteId: "site-a", amount: 10 * M, billedDate: "2026-12-10", ...o } as never, ctx()).db.billings.at(-1)!;
    expect(add({})).not.toHaveProperty("dueDate");
    expect(add({ dueDate: "2027-01-31" }).dueDate).toBe("2027-01-31");
    expect(() => add({ dueDate: "2026-12-01" })).toThrow(/청구한 날보다/);
    expect(collectDueError("2026-12-10", "2026-12-10", TODAY)).toBeNull();
  });
});

describe("독립 점검에서 나온 것", () => {
  it("부가세 나누기에서 남은 몇 원은 ‘약속일 지남’으로 날마다 알리지 않는다 (미수 합에는 그대로)", () => {
    const db = note(make(), { billingId: "b2", dueDate: "2026-12-01" });
    db.payments[1].amount = 50 * M - 6 + 50 * M;
    expect(collectRows(db, TODAY)[0]).toMatchObject({ id: "b2", unpaid: 6, state: "late" });
    expect(collectDue(db, TODAY)).toEqual([]);
    db.payments[1].amount -= COLLECT_MIN;
    expect(collectDue(db, TODAY)).toHaveLength(1);
  });

  it("몇 원씩 모자라게 들어온 거래처도 걸린 날이 두 배가 되지 않는다", () => {
    const db = make();
    db.payments = ["2026-09-30", "2026-10-30", "2026-11-30"].map((receivedDate, i) => ({ id: `p${i}`, siteId: "site-a", amount: 100 * M - 6, receivedDate }));
    expect(payHabits(db).get(db.sites[0].clientName)).toEqual({ days: 30, n: 3 });
  });

  it("일부 받은 유보금의 나머지를 정리해도 습관이 사라지거나 늘어나지 않는다", () => {
    const db = make();
    db.payments = [
      { id: "p1", siteId: "site-a", amount: 90 * M, receivedDate: "2026-09-30" },
      { id: "p2", siteId: "site-a", amount: 4 * M, receivedDate: "2026-10-05", retentionId: "r1" },
      { id: "p3", siteId: "site-a", amount: 106 * M, receivedDate: "2026-10-30" },
    ];
    db.receivableAdjustments = [adj({ date: "2026-09-30", billingId: "b1", paymentId: "p1", released: [{ paymentId: "p2", amount: 4 * M, date: "2026-10-05" }] as never, voidedAt: "2026-10-20T00:00:00Z" })];
    // 1차는 정리한 나머지가 들어온 10/30에 다 받음(60일) · 2차도 10/30(30일) → 가운데 45일
    expect(payHabits(db).get(db.sites[0].clientName)).toEqual({ days: 45, n: 2 });
  });

  it("받을 날이 지난 유보금을 미루고 기록을 남길 수 있다 · 하자보증 뒤에 받는 먼 날짜도 된다", () => {
    let db = make();
    db.receivableAdjustments = [adj({ dueDate: "2026-12-01" })];
    expect(collectDue(db, TODAY).map((r) => r.id)).toEqual(["r1"]);
    const before = siteFinancials(db, "site-a");
    db = note(db, { retentionId: "r1", note: "하자보증서 낸 뒤 지급하겠다고 함", dueDate: "2029-12-31" });
    expect(collectDue(db, TODAY)).toEqual([]);
    expect(siteFinancials(db, "site-a")).toEqual(before);
    expect(db.receivableAdjustments![0]).toMatchObject({ dueDate: "2029-12-31", collect: [{ note: "하자보증서 낸 뒤 지급하겠다고 함", dueDate: "2029-12-31" }] });
    expect(() => note(db, { retentionId: "r1", dueDate: "2026-11-19" })).toThrow();
    expect(() => note(db, { retentionId: "r1", dueDate: "2206-12-31" })).toThrow();
    // 공제는 받을 돈이 아니다
    db.receivableAdjustments = [adj({ kind: "deduction", deductionType: "setoff" })];
    expect(() => note(db, { retentionId: "r1", note: "통화함" })).toThrow(/유보금을 찾을 수 없/);
  });

  it("거래처 이름이 비어 있는 현장끼리 한 거래처로 묶지 않는다", () => {
    const db = make();
    db.sites[0] = { ...db.sites[0], clientName: undefined as never };
    db.payments = [{ id: "p1", siteId: "site-a", amount: 300 * M, receivedDate: "2026-11-30" }];
    expect(payHabits(db).size).toBe(0);
  });

  it("새해 첫 아침에 남긴 작년 날짜는 활동 이력에 연도를 붙인다", () => {
    const db = note(make(), { billingId: "b3", dueDate: "2026-12-31" }, ctx("u-ceo", new Date("2026-12-31T23:00:00Z")));
    expect(db.activityLogs[0].summary ?? JSON.stringify(db.activityLogs[0])).toContain("2026.12.31");
  });
});

describe("거래처 입금 습관 (참고 · 예측 아님)", () => {
  it("기성이 다 채워질 때까지 걸린 날의 가운데 값 · 두 번 넘게 받아 본 거래처만", () => {
    const db = make();
    const name = db.sites[0].clientName;
    expect(payHabits(db).size).toBe(0); // 1차만 다 받음 (40일)
    db.payments.push({ id: "p3", siteId: "site-a", amount: 50 * M, receivedDate: "2026-11-29" }); // 2차 60일
    expect(payHabits(db).get(name)).toEqual({ days: 50, n: 2 });
    db.payments.push({ id: "p4", siteId: "site-a", amount: 100 * M, receivedDate: "2026-12-05" }); // 3차 35일
    expect(payHabits(db).get(name)).toEqual({ days: 40, n: 3 });
  });

  it("유보금을 떼고 준 기성은 그날 받은 것으로 보고, 준공 뒤 받은 유보금은 습관에 섞지 않는다", () => {
    const db = make();
    db.payments = [{ id: "p1", siteId: "site-a", amount: 90 * M, receivedDate: "2026-09-30" }, { id: "p2", siteId: "site-a", amount: 90 * M, receivedDate: "2026-10-30" }];
    db.receivableAdjustments = [adj({ id: "r1", date: "2026-09-30", billingId: "b1", paymentId: "p1" }), adj({ id: "r2", date: "2026-10-30", billingId: "b2", paymentId: "p2" })];
    expect(payHabits(db).get(db.sites[0].clientName)).toEqual({ days: 30, n: 2 });
    // 유보금을 나중에 받아도 3차가 받은 것으로 넘어가지 않는다
    const rel = COMMANDS.releaseRetention(db, { id: "r1", date: "2026-12-09", amount: 10 * M } as never, ctx()).db;
    expect(payHabits(rel).get(db.sites[0].clientName)).toEqual({ days: 30, n: 2 });
    expect(receivableAging(rel, "site-a", NOW).reduce((a, r) => a + r.unpaid, 0)).toBe(100 * M);
  });

  it("청구 전에 먼저 받은 돈으로 채워진 기성은 걸린 날을 세지 않는다", () => {
    const db = make();
    db.payments = [{ id: "p1", siteId: "site-a", amount: 300 * M, receivedDate: "2026-08-01" }];
    expect(payHabits(db).size).toBe(0);
  });
});
