/** D-112 거래처 내역서 — 남은 금액이 미수금과 같고, 거래처에 보이면 안 되는 글이 없다 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { siteFinancials } from "@/lib/domain/calc";
import { clientLedger, ledgerClients, ledgerWorkbook } from "@/lib/domain/clientLedger";
import { clientKey } from "@/lib/domain/collections";
import { outstandingOn } from "@/lib/domain/receivables";
import { readXlsx, writeXlsx } from "@/lib/domain/xlsx";
import { simulate } from "./moneySim";
import type { DemoDB, ReceivableAdjustment } from "@/lib/domain/types";

const NOW = new Date("2026-12-10T03:00:00Z");
const TODAY = "2026-12-10";
const M = 1_000_000;

/** 한 거래처의 현장 둘 */
function make(): DemoDB {
  const db = createSeed(NOW);
  db.sites = db.sites.slice(0, 2).map((s) => ({ ...s, clientName: "가상건설 " }));
  const [a, b] = db.sites.map((s) => s.id);
  db.receivableAdjustments = [];
  db.billings = [
    { id: "b1", siteId: a, round: 1, amount: 100 * M, billedDate: "2025-11-30", status: "confirmed" },
    { id: "b2", siteId: a, round: 2, amount: 100 * M, billedDate: "2026-09-30", status: "confirmed", dueDate: "2026-12-20", collect: [{ id: "n", at: NOW.toISOString(), by: "u-ceo", note: "비밀 통화 내용" }] },
    { id: "b3", siteId: b, round: 1, amount: 50 * M, billedDate: "2026-09-30", status: "confirmed" },
    { id: "bx", siteId: b, round: 2, amount: 999 * M, billedDate: "2026-10-31", status: "draft" },
  ];
  db.payments = [
    { id: "p1", siteId: a, amount: 90 * M, receivedDate: "2026-01-15" },
    { id: "p2", siteId: b, amount: 47 * M, receivedDate: "2026-10-30" },
  ];
  return db;
}
const adj = (o: Partial<ReceivableAdjustment>): ReceivableAdjustment => ({ id: "r1", siteId: "site-a", kind: "retention", amount: 10 * M, date: "2026-01-15", note: "비밀 메모", createdAt: "2026-01-15T00:00:00Z", createdBy: "u-ceo", ...o });

describe("거래처 내역서", () => {
  it("같은 거래처의 현장을 모아 날짜순으로 이어 더하고, 기간 전은 ‘이월’로", () => {
    const db = make();
    expect(ledgerClients(db, TODAY)).toEqual([{ key: "가상건설", sites: 2, left: 113 * M, since: "2025-11-30" }]);
    const all = clientLedger(db, "가상건설", "2025-11-30", TODAY);
    expect(all.opening).toBe(0);
    expect(all.lines.map((l) => [l.date, l.label, l.balance / M])).toEqual([["2025-11-30", "1차 기성", 100], ["2026-01-15", "입금", 10], ["2026-09-30", "2차 기성", 110], ["2026-09-30", "1차 기성", 160], ["2026-10-30", "입금", 113]].map(([d, l, b]) => [d, l, b]));
    const y = clientLedger(db, "가상건설", "2026-01-01", TODAY);
    expect(y).toMatchObject({ opening: 100 * M, billed: 150 * M, received: 137 * M, deducted: 0, closing: 113 * M });
    // 지난 날짜 기준 — 그 뒤 입금은 들어가지 않는다
    expect(clientLedger(db, "가상건설", "2025-01-01", "2025-12-31")).toMatchObject({ closing: 100 * M, received: 0 });
    expect(all.bySite.map((s) => s.left)).toEqual([110 * M, 3 * M]);
  });

  it("유보금은 남은 금액 안에 있고, 받을 날이 안 된 것만 빼서 알린다", () => {
    const db = make();
    db.receivableAdjustments = [adj({ dueDate: "2027-06-30" }), adj({ id: "r2", amount: 3 * M, siteId: db.sites[1].id, date: "2026-10-30", dueDate: "2026-12-01" })];
    const l = clientLedger(db, "가상건설", "2025-01-01", TODAY);
    expect(l).toMatchObject({ closing: 113 * M, retentionTotal: 13 * M, retentionNotDue: 10 * M, payable: 103 * M });
    expect(l.retentions.map((r) => r.due)).toEqual([false, true]);
  });

  it("부가세 환산 — 지체상금을 떼고 받은 입금은 통장 금액으로 · 따로 넣은 지체상금이 있으면 남은 금액의 환산은 내지 않는다", () => {
    const db = make();
    db.receivableAdjustments = [adj({ id: "d1", kind: "deduction", deductionType: "delay_penalty", amount: 3 * M, siteId: db.sites[1].id, date: "2026-10-30", paymentId: "p2" })];
    const l = clientLedger(db, "가상건설", "2025-01-01", TODAY);
    // 5,000만 기성(부가세 포함 5,500만) − 지체상금 300만 = 통장 5,200만
    expect(l.lines.find((x) => x.id === "p2")!.withVat).toBe(52 * M);
    expect(l.lines.find((x) => x.id === "d1")).toMatchObject({ label: "공제 — 지체상금", amount: 3 * M });
    expect(l.closing).toBe(110 * M);
    expect(l.closingWithVat).toBe(121 * M);
    db.receivableAdjustments[0].paymentId = undefined;
    expect(clientLedger(db, "가상건설", "2025-01-01", TODAY).closingWithVat).toBeUndefined();
  });

  it("더 받은 거래처는 받을 금액을 음수로 내지 않는다", () => {
    const db = make();
    db.payments.push({ id: "p3", siteId: "site-a", amount: 200 * M, receivedDate: "2026-12-01" });
    expect(clientLedger(db, "가상건설", "2025-01-01", TODAY)).toMatchObject({ closing: -87 * M, payable: 0 });
  });

  it("엑셀 — 화면과 같고, 연락 기록·메모·약속일·이익은 어디에도 없다", async () => {
    const db = make();
    db.receivableAdjustments = [adj({}), adj({ id: "d1", kind: "deduction", deductionType: "setoff", amount: M, note: "비밀 사유" })];
    const l = clientLedger(db, "가상건설", "2026-01-01", TODAY);
    const f = ledgerWorkbook(db, l, NOW);
    expect(f.ok).toBe(true);
    expect(f.filename).toBe("거래처내역서_가상건설_2026-12-10.xlsx");
    const back = await readXlsx(writeXlsx(f.sheets));
    const rows = back.find((s) => s.name === "날짜순 내역")!.rows;
    expect(rows.at(-1)!.slice(4, 8).map(Number)).toEqual([150 * M, 137 * M, M, l.closing]);
    const text = JSON.stringify(back) + JSON.stringify(l.lines.map((x) => ({ ...x, site: x.site.name })));
    for (const no of ["비밀", "2026-12-20", String(siteFinancials(db, "site-a").expectedProfit)]) expect(text).not.toContain(no);
    expect(ledgerWorkbook(db, clientLedger({ ...db, sites: db.sites.map((s) => ({ ...s, clientName: "가/상:건설 (주)" })) }, "가/상:건설 (주)", "2026-01-01", TODAY)).filename).toBe("거래처내역서_가_상_건설_(주)_2026-12-10.xlsx");
  });

  it("무작위 운영 자료 — 어느 기간으로 잘라도 이월 + 내역 = 미수금 합, 모든 거래처를 더하면 회사 미수금", () => {
    let lines = 0;
    for (let seed = 201; seed < 204; seed++) {
      const db = simulate(seed, 70, { receivables: true, imports: true }).db;
      for (const [from, to] of [["2020-01-01", "2030-12-31"], ["2026-11-20", "2026-12-15"], ["2026-12-01", "2026-12-01"]]) {
        const clients = [...new Set(db.sites.map(clientKey))];
        let total = 0;
        for (const c of clients) {
          const l = clientLedger(db, c, from, to);
          lines += l.lines.length;
          expect(l.closing, `${seed} ${c} ${to}`).toBe(l.sites.reduce((s, x) => s + outstandingOn(db, x.id, to), 0));
          expect(l.opening + l.billed - l.received - l.deducted).toBe(l.closing);
          expect(l.bySite.reduce((s, x) => s + x.left, 0)).toBe(l.closing);
          expect(ledgerWorkbook(db, l).ok).toBe(true);
          total += l.closing;
        }
        if (to > "2030") expect(total).toBe(db.sites.reduce((s, x) => s + siteFinancials(db, x.id).outstanding, 0));
      }
    }
    expect(lines).toBeGreaterThan(30);
  }, 60_000);
});
