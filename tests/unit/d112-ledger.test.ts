/** D-112 거래처 내역서 — 남은 금액이 미수금과 같고, 거래처에 보이면 안 되는 글이 없다 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { siteFinancials } from "@/lib/domain/calc";
import { clientLedger, ledgerClients, ledgerWorkbook } from "@/lib/domain/clientLedger";
import { clientAddress, clientKey } from "@/lib/domain/collections";
import { outstandingOn, vatExcludedPayment } from "@/lib/domain/receivables";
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
    expect(all.lines.map((l) => [l.date, l.label, l.balance / M])).toEqual([["2025-11-30", "기성", 100], ["2026-01-15", "입금", 10], ["2026-09-30", "기성", 110], ["2026-09-30", "기성", 160], ["2026-10-30", "입금", 113]].map(([d, l, b]) => [d, l, b]));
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

  it("다 받은 거래처에 나누기 끝전 1원이 남아 보이지 않는다 · 부가세 포함 잔액 = 세금계산서 − 통장", () => {
    const db = make();
    db.sites = db.sites.slice(0, 1);
    db.billings = [{ id: "b1", siteId: "site-a", round: 1, amount: 100 * M, billedDate: "2026-09-30", status: "confirmed" }];
    const pay = (...banks: number[]) => (db.payments = banks.map((b, i) => ({ id: `p${i}`, siteId: "site-a", amount: vatExcludedPayment(b * M), receivedDate: `2026-11-0${i + 1}` })));
    pay(30, 30, 50);
    const l = clientLedger(db, "가상건설", "2026-01-01", TODAY);
    expect(l).toMatchObject({ closing: 1, closingWithVat: 0, settled: true });
    const sum = ledgerWorkbook(db, l, NOW).sheets[0].rows;
    expect(sum.find((r) => r[0] === "남은 금액")![1]).toBe("0");
    expect(sum.find((r) => r[0] === "끝전")![1]).toContain("1원은 부가세를 나누어");
    // 통장으로 1,000만 ~ 1억 900만을 받은 모든 경우에 1원도 어긋나지 않는다
    for (let b = 10; b < 110; b++) {
      pay(b);
      const x = clientLedger(db, "가상건설", "2026-01-01", TODAY);
      expect(x.closingWithVat, `${b}`).toBe((110 - b) * M);
      expect(x.settled).toBe(false);
    }
  });

  it("받는 곳 이름에서 우리끼리 쓰는 구분을 뺀다 · 회사는 귀중, 사람은 귀하", () => {
    for (const [name, doc] of [["가상 건축주 B(주) · 직발주", "가상 건축주 B(주) 귀중"], ["가상 C건설(주) · 원청 (공공공사)", "가상 C건설(주) 귀중"], ["가상건설㈜/발주처", "가상건설㈜ 귀중"], ["홍길동 - 건축주", "홍길동 귀하"], ["가상·원앤원 주식회사", "가상·원앤원 주식회사 귀중"], ["가상시설관리공단", "가상시설관리공단 귀중"], ["· 원청", "· 원청 귀하"],
      // D-116 — 괄호·쉼표·앞에 붙은 구분, ‘(주)’ 뒤 한 칸, 회사 꼴 표시가 없는 기관
      ["(주)가상건설 (원청)", "(주)가상건설 귀중"], ["가상건설(주)(원청)", "가상건설(주) 귀중"], ["가상건설(주), 원청", "가상건설(주) 귀중"], ["가상건설(주) 원청", "가상건설(주) 귀중"], ["[원청] 가상건설(주)", "가상건설(주) 귀중"], ["발주처: 가상건설(주)", "가상건설(주) 귀중"],
      ["가상특별시", "가상특별시 귀중"], ["가상대학교", "가상대학교 귀중"], ["가상은행", "가상은행 귀중"], ["가상전자", "가상전자 귀중"], ["ABC", "ABC 귀중"], ["가상아파트 입주자대표회의", "가상아파트 입주자대표회의 귀중"],
      ["이영구", "이영구 귀하"], ["원청", "원청 귀하"], ["Kim Gasang", "Kim Gasang 귀하"]]) expect(clientAddress(name), name).toBe(doc);
    const db = make();
    db.sites = db.sites.map((s) => ({ ...s, clientName: "가상건설(주) · 원청" }));
    const l = clientLedger(db, "가상건설(주) · 원청", "2025-01-01", TODAY);
    const f = ledgerWorkbook(db, l, NOW);
    expect(JSON.stringify(f)).not.toContain("원청");
    expect(f.filename).toBe("거래처내역서_가상건설(주)_2026-12-10.xlsx");
  });

  it("먼저 받은 돈 — 엑셀에 음수나 ‘받을 금액’으로 적지 않는다 · 받을 날 전 유보금 줄은 있을 때만", () => {
    const db = make();
    const keys = (from: string, to: string) => new Map(ledgerWorkbook(db, clientLedger(db, "가상건설", from, to), NOW).sheets[0].rows.map((r) => [r[0], r[1]]));
    expect([...keys("2025-01-01", TODAY).keys()].join()).not.toContain("유보금");
    db.payments.push({ id: "pre", siteId: "site-a", amount: 40 * M, receivedDate: "2026-02-20" });
    const k = keys("2025-01-01", "2026-02-28");
    expect(k.get("기성보다 더 받은 금액")).toBe(String(30 * M));
    expect(k.has("남은 금액")).toBe(false);
  });

  it("나중에 정리한 유보금도 그 전 날짜의 내역서에는 그대로 있다", () => {
    const db = make();
    const r = adj({ date: "2026-03-20", released: [{ paymentId: "p9", amount: 4 * M, date: "2026-07-10" }] as never });
    db.receivableAdjustments = [r];
    const at = () => clientLedger(db, "가상건설", "2025-01-01", "2026-06-30").retentionTotal;
    expect(at()).toBe(10 * M);
    db.receivableAdjustments = [{ ...r, voidedAt: "2026-12-05T01:00:00Z" }];
    expect(at()).toBe(10 * M);
    expect(clientLedger(db, "가상건설", "2025-01-01", TODAY).retentionTotal).toBe(0);
    // 한 번도 안 받고 취소한 것은 잘못 넣은 것 — 어디에도 없다
    db.receivableAdjustments = [{ ...r, released: [], voidedAt: "2026-12-05T01:00:00Z" }];
    expect(at()).toBe(0);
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
          // 처음부터 뽑으면 줄마다 적힌 부가세 포함 금액을 더한 값이 부가세 포함 남은 금액이다
          if (from < "2021" && l.closingWithVat !== undefined) expect(l.lines.reduce((s, x) => s + (x.kind === "billing" ? x.withVat! : -x.withVat!), 0)).toBe(l.closingWithVat);
          total += l.closing;
        }
        if (to > "2030") expect(total).toBe(db.sites.reduce((s, x) => s + siteFinancials(db, x.id).outstanding, 0));
      }
    }
    expect(lines).toBeGreaterThan(30);
  }, 60_000);
});
