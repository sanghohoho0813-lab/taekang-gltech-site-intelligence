/** D-113 거래처에 보낼 글 · 이름만 조금 다른 거래처 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { collectMessage, messageFacts, similarClients } from "@/lib/domain/collections";
import { moneyIntegrity } from "@/lib/domain/integrity";

const TODAY = "2026-12-29";
const base = { company: "(주)태강지엘텍", site: "가상 현장 B", since: "2026-08-01", unpaid: 50_000_000, clear: true, part: false, today: TODAY };
const M = 1_000_000;

describe("거래처에 보낼 글", () => {
  it("받기로 한 날이 지남 · 오늘 · 앞으로 · 없음에 따라 묻는 말이 다르다", () => {
    expect(collectMessage({ ...base, due: "2026-12-20" })).toBe("안녕하세요, (주)태강지엘텍입니다.\n‘가상 현장 B’ 8월 1일 청구 기성 50,000,000원(부가세 별도) 건으로 연락드립니다.\n12월 20일에 받기로 했는데 아직 입금이 확인되지 않았습니다. 이미 보내셨다면 알려 주시고, 아니라면 지급 예정일을 알려 주세요.\n감사합니다.");
    expect(collectMessage({ ...base, due: TODAY })).toContain("오늘 입금 예정으로 알고 있습니다");
    expect(collectMessage({ ...base, due: "2027-01-10" })).toContain("2027년 1월 10일 입금 예정으로 알고 있습니다");
    expect(collectMessage(base)).toContain("지급 예정일을 알려 주시기 바랍니다");
    expect(collectMessage({ ...base, since: "2025-11-30" })).toContain("2025년 11월 30일 청구 기성");
  });
  it("일부를 낸 거래처에 ‘아직 입금이 확인되지 않았다’고 하지 않는다", () => {
    const m = collectMessage({ ...base, part: true, due: "2026-12-20" });
    expect(m).toContain("청구 기성 중 남은 금액 50,000,000원");
    expect(m).toContain("남은 금액의 입금이 아직 확인되지 않았습니다");
  });
  it("유보금은 ‘청구’·‘받기로 했는데’라고 하지 않는다", () => {
    const m = collectMessage({ ...base, retention: true, due: "2026-12-20" });
    expect(m).toContain("‘가상 현장 B’ 유보금 50,000,000원");
    expect(m).toContain("지급 예정일이 12월 20일이었는데");
    expect(m).not.toMatch(/청구|받기로/);
  });
});

describe("어느 기성이 남았는지 분명할 때만 짚어 말한다", () => {
  const make = () => {
    const db = createSeed(new Date(`${TODAY}T03:00:00Z`));
    db.receivableAdjustments = [];
    db.billings = [
      { id: "b1", siteId: "site-a", round: 1, amount: 100 * M, billedDate: "2026-08-01", status: "confirmed" as const },
      { id: "b2", siteId: "site-a", round: 2, amount: 100 * M, billedDate: "2026-10-01", status: "confirmed" as const, dueDate: "2026-12-20" },
    ];
    db.payments = [];
    return db;
  };
  const facts = (db: ReturnType<typeof make>, id: string) => messageFacts(db, db.billings.find((b) => b.id === id)!, TODAY);
  it("뒤 기성 돈이 먼저 들어왔으면 현장 전체의 남은 금액으로", () => {
    const db = make();
    expect(facts(db, "b2")).toEqual({ clear: true, unpaid: 100 * M, part: false });
    db.payments = [{ id: "p", siteId: "site-a", amount: 90 * M, receivedDate: "2026-12-20", billingId: "b2" }];
    db.receivableAdjustments = [{ id: "r", siteId: "site-a", kind: "retention", amount: 10 * M, date: "2026-12-20", billingId: "b2", note: "", createdAt: "2026-12-20T00:00:00Z", createdBy: "u-ceo" }];
    for (const id of ["b1", "b2"]) expect(facts(db, id)).toEqual({ clear: false, unpaid: 100 * M, part: true });
    const m = collectMessage({ ...base, ...facts(db, "b2"), due: "2026-12-20" });
    expect(m).toContain("기성 대금 중 남은 금액 100,000,000원");
    expect(m).not.toMatch(/12월 20일|10월 1일/);
  });
  it("두 달 늦게 차례로 주는 거래처 — 들어온 돈이 앞 기성과 꼭 맞으면 이 기성은 통째로 남은 것이다", () => {
    const db = make();
    db.payments = [{ id: "p1", siteId: "site-a", amount: 100 * M, receivedDate: "2026-10-31" }];
    expect(facts(db, "b2")).toEqual({ clear: true, unpaid: 100 * M, part: false });
    // 같은 금액이라도 ‘2차 기성 입금’이라고 적혀 있으면 어느 것이 남았는지 앱이 정하지 않는다
    db.payments[0].billingId = "b2";
    expect(facts(db, "b2").clear).toBe(false);
  });
  it("앞 기성을 다 받은 뒤 청구한 기성은 일부만 들어와도 분명하다", () => {
    const db = make();
    db.payments = [{ id: "p1", siteId: "site-a", amount: 100 * M - 1, receivedDate: "2026-09-10" }, { id: "p2", siteId: "site-a", amount: 40 * M, receivedDate: "2026-11-10" }];
    expect(facts(db, "b2")).toMatchObject({ clear: true, part: true });
    // 그 뒤에 또 청구했고 입금이 그 뒤에 들어왔으면 어느 것인지 모른다
    db.billings.push({ id: "b3", siteId: "site-a", round: 3, amount: 10 * M, billedDate: "2026-11-05", status: "confirmed" });
    expect(facts(db, "b2").clear).toBe(false);
  });
});

describe("이름만 조금 다른 거래처", () => {
  const S = (...names: string[]) => similarClients(names.map((clientName) => ({ clientName })));
  it("회사 표시·띄어쓰기·부호만 다르면 알린다", () => {
    expect(S("(주)가상건설", "가상건설㈜", "주식회사 가상 건설", "가상건설（주）", "가상건설(주) · 원청")).toHaveLength(1);
    expect(S("(주)가상건설", "가상건설㈜")[0]).toEqual(expect.arrayContaining(["(주)가상건설", "가상건설㈜"]));
  });
  it("다른 회사·같은 이름·빈 이름은 알리지 않는다", () => {
    expect(S("(주)가상건설", "(주)가상건설 ", "가상종합건설(주)", "가상산업", "", " ", "(주)", "주식회사")).toEqual([]);
  });
  it("숫자 맞추기 점검에 ‘확인’으로 나온다 (빨강 아님)", () => {
    const db = createSeed(new Date(`${TODAY}T03:00:00Z`));
    const one = () => moneyIntegrity(db, TODAY).find((c) => c.key === "client-alike")!;
    expect(one().level).toBe("ok");
    db.sites[0].clientName = "(주)가상건설";
    db.sites[1].clientName = "가상건설㈜";
    expect(one()).toMatchObject({ level: "warn" });
    expect(one().detail).toContain("가상건설㈜");
  });
});
