/** D-114 기성 청구서 — 전회·금회·누계·잔여가 앱의 기성과 같고, 승인 전 변경공사와 안쪽 숫자는 나가지 않는다 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { billInvoice, billingsInOrder, invoiceTitle, invoiceVat, invoiceWorkbook, koreanAmount } from "@/lib/domain/billInvoice";
import { siteFinancials } from "@/lib/domain/calc";
import { readXlsx, writeXlsx } from "@/lib/domain/xlsx";
import { simulate } from "./moneySim";
import type { ChangeOrder, DemoDB } from "@/lib/domain/types";

const NOW = new Date("2026-12-10T03:00:00Z");
const M = 1_000_000;

function make(): DemoDB {
  const db = createSeed(NOW);
  const co = (id: string, o: Partial<ChangeOrder>): ChangeOrder => ({ ...db.changeOrders[0], id, siteId: "site-a", decidedAt: undefined, approvedAmount: undefined, ...o });
  db.contracts = db.contracts.map((c) => (c.siteId === "site-a" ? { ...c, contractAmount: 1000 * M } : c));
  db.changeOrders = [
    co("c1", { status: "approved", amount: 60 * M, approvedAmount: 50 * M, decidedAt: "2026-09-01T03:00:00Z" }),
    // 한국 시각으로 10월 1일 새벽에 승인 — 9월 30일 청구서에는 없다
    co("c2", { status: "approved", amount: 20 * M, decidedAt: "2026-09-30T16:00:00Z" }),
    co("c3", { status: "submitted", amount: 7 * M }),
    co("c4", { status: "rejected", amount: 9 * M }),
  ];
  db.billings = [
    { id: "b2", siteId: "site-a", round: 2, amount: 210 * M, billedDate: "2026-09-30", status: "confirmed", dueDate: "2026-12-20", collect: [{ id: "n", at: NOW.toISOString(), by: "u-ceo", note: "비밀 통화" }] },
    { id: "b1", siteId: "site-a", round: 1, amount: 100 * M, billedDate: "2026-09-30", status: "confirmed" },
    { id: "b0", siteId: "site-a", round: 0, amount: 200 * M, billedDate: "2026-05-31", status: "confirmed" },
    { id: "b3", siteId: "site-a", round: 3, amount: 600 * M, billedDate: "2026-11-30", status: "confirmed" },
    { id: "bd", siteId: "site-a", round: 4, amount: 999 * M, billedDate: "2026-08-01", status: "draft" },
    { id: "bx", siteId: "site-b", round: 1, amount: 5 * M, billedDate: "2026-05-01", status: "confirmed" },
  ];
  return db;
}

describe("기성 청구서", () => {
  it("전회까지 = 먼저 청구한 확정 기성 (같은 날은 차수) · 계약 = 청구일까지 승인된 변경공사", () => {
    const db = make();
    expect(billingsInOrder(db, "site-a").map((b) => b.id)).toEqual(["b0", "b1", "b2", "b3"]);
    const i = billInvoice(db, "b2")!;
    expect(i).toMatchObject({ contract: 1000 * M, change: 50 * M, adjusted: 1050 * M, before: 300 * M, now: 210 * M, total: 510 * M, left: 540 * M });
    expect(i.pct).toEqual({ before: 28.6, now: 20, total: 48.6 });
    expect(i.check).toEqual({ over: 0, waiting: { n: 1, amount: 7 * M }, later: { n: 1, amount: 20 * M }, verbal: { n: 0, amount: 0 } });
    // 앱에 늦게 적은 승인은 골라 넣을 수 있다 · 승인 전·반려는 넣을 수 없다
    expect(billInvoice(db, "b2", { withLater: true })).toMatchObject({ change: 70 * M, adjusted: 1070 * M, left: 560 * M });
    expect(invoiceTitle("2")).toBe("제2차 기성 청구서");
    expect(invoiceTitle(" ")).toBe("기성 청구서");
  });

  it("누계가 계약을 넘으면 잔여는 음수, 본사에만 알린다 · 확정이 아니거나 없는 기성은 만들지 않는다", () => {
    const db = make();
    const i = billInvoice(db, "b3")!;
    expect(i).toMatchObject({ adjusted: 1070 * M, total: 1110 * M, left: -40 * M });
    expect(i.check.over).toBe(40 * M);
    expect(billInvoice(db, "bd")).toBeNull();
    expect(billInvoice(db, "없음")).toBeNull();
    db.contracts = [];
    const none = billInvoice(db, "b3")!;
    expect(none.pct).toBeUndefined();
    expect(none.check.over).toBe(0);
    expect(invoiceWorkbook(db, none, { mode: "taxed", round: "" }).sheets[0].rows.map((r) => r[0]).filter((x) => /계약/.test(x))).toEqual([]);
  });

  it("한글 금액 — 자리마다 ‘일’을 적는다", () => {
    for (const [v, s] of [[0, "영"], [10_000, "일만"], [113_560, "일십일만삼천오백육십"], [187_000_000, "일억팔천칠백만"], [100_000_000, "일억"], [1_000_000_000_000, "일조"], [231_000_000_001, "이천삼백일십억일"], [1_234_567_890, "일십이억삼천사백오십육만칠천팔백구십"]] as const) expect(koreanAmount(v)).toBe(s);
  });

  it("엑셀 — 화면과 같은 값 · 면세면 부가세 0 · 메모·이익은 없다", async () => {
    const db = make();
    const i = billInvoice(db, "b2")!;
    const get = async (mode: "taxed" | "exempt", bank = "") => {
      const f = invoiceWorkbook(db, i, { mode, round: "2", bank });
      return { f, rows: (await readXlsx(writeXlsx(f.sheets)))[0].rows };
    };
    const { f, rows } = await get("taxed", "가상은행 123-456");
    const cell = (r: string[][], k: string) => r.find((x) => x[0] === k)?.[1];
    expect(f.filename).toMatch(/^기성청구서_.+_2차_2026-09-30\.xlsx$/);
    expect([cell(rows, "계약금액(변경 포함)"), cell(rows, "전회까지 기성 누계"), cell(rows, "금회 기성"), cell(rows, "기성 누계"), cell(rows, "잔여 계약금액"), cell(rows, "부가세"), cell(rows, "청구 금액")].map(Number)).toEqual([1050, 300, 210, 510, 540, 21, 231].map((x) => x * M));
    expect(cell(rows, "받는 곳")).not.toMatch(/원청|직발주/);
    expect(cell(rows, "입금 계좌")).toBe("가상은행 123-456");
    expect(cell((await get("taxed", "0012345678")).rows, "입금 계좌")!.trim()).toBe("0012345678");
    const ex = await get("exempt");
    expect(Number(cell(ex.rows, "부가세"))).toBe(0);
    expect(Number(cell(ex.rows, "청구 금액"))).toBe(210 * M);
    expect(invoiceVat(210 * M, "exempt")).toBe(0);
    const text = JSON.stringify([rows, i]).replace(/"collect":\[.*?\]/, "");
    expect(JSON.stringify(rows)).not.toContain("비밀");
    expect(text).not.toContain(String(siteFinancials(db, "site-a").expectedProfit));
  });

  it("감액의 부가세는 같은 금액의 증액과 같다 · 차수는 ‘3차’로 적어도 제3차 · 말로만 승인받은 변경공사를 알린다 (독립 점검)", () => {
    for (const v of [15, 5, 15_000_005, 14_545_455]) expect(invoiceVat(-v, "taxed")).toBe(-invoiceVat(v, "taxed"));
    expect(Object.is(invoiceVat(0, "taxed"), 0)).toBe(true);
    for (const r of ["3차", "제3", "제3차", "3회", "３", " 3 "]) expect(invoiceTitle(r)).toBe("제3차 기성 청구서");
    expect(invoiceTitle("차")).toBe("기성 청구서");
    const db = createSeed(new Date("2026-12-10T03:00:00Z"));
    const bill = db.billings.find((b) => b.siteId === "site-a" && b.status === "confirmed")!;
    const co: ChangeOrder = { ...db.changeOrders[0], id: "v", siteId: "site-a", status: "approved", amount: 7_000_000, decidedAt: "2020-01-01T03:00:00Z", approvalBasis: "verbal" };
    db.changeOrders = [co, { ...co, id: "c", approvalBasis: "contract" }];
    expect(billInvoice(db, bill.id)!.check.verbal).toEqual({ n: 1, amount: 7_000_000 });
    db.changeOrders[0].paperKept = { at: "2026-12-01T00:00:00Z", by: "u-ceo", note: "캐비닛" };
    expect(billInvoice(db, bill.id)!.check.verbal.n).toBe(0);
  });

  it("무작위 운영 자료 — 마지막 청구서의 누계 = 현장 기성, 한 장의 누계가 다음 장의 전회가 된다", () => {
    let n = 0;
    for (let seed = 301; seed < 304; seed++) {
      const db = simulate(seed, 60, { receivables: true, imports: true }).db;
      for (const s of db.sites) {
        const all = billingsInOrder(db, s.id).map((b) => billInvoice(db, b.id)!);
        all.forEach((i, k) => {
          n += 1;
          expect(i.before).toBe(k ? all[k - 1].total : 0);
          expect(i.left).toBe(i.adjusted - i.total);
        });
        if (all.length) expect(all.at(-1)!.total).toBe(siteFinancials(db, s.id).billed);
      }
    }
    expect(n).toBeGreaterThan(20);
  }, 60_000);
});
