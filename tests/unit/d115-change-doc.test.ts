/** D-115 변경공사 승인 요청서·확인서 — 금액·계약금액 변화가 앱의 계산과 같고, 안쪽 원가·메모는 나가지 않는다 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { changeDoc, changeDocFile, changeDocList, changeDocPhotos, readDraft } from "@/lib/domain/changeDoc";
import { siteFinancials } from "@/lib/domain/calc";
import type { ChangeOrder, DemoDB, SitePhoto } from "@/lib/domain/types";

const M = 1_000_000;
function make(): DemoDB {
  const db = createSeed(new Date("2026-12-10T03:00:00Z"));
  const co = (id: string, o: Partial<ChangeOrder>): ChangeOrder => ({ ...db.changeOrders[0], id, siteId: "site-a", title: id, decidedAt: undefined, approvedAmount: undefined, log: [], ...o });
  db.contracts = db.contracts.map((c) => (c.siteId === "site-a" ? { ...c, contractAmount: 1000 * M } : c));
  db.changeOrders = [
    co("ok1", { status: "approved", amount: 60 * M, approvedAmount: 50 * M, decidedAt: "2026-09-01T03:00:00Z", approvalBasis: "verbal" }),
    co("ok2", { status: "approved", amount: 20 * M, decidedAt: "2026-10-01T03:00:00Z", approvalBasis: "contract", paperKept: { at: "2026-10-02T00:00:00Z", by: "u-ceo", note: "캐비닛" } }),
    co("wait", { status: "submitted", amount: 7 * M, note: "비밀 메모" }),
    co("down", { status: "review", amount: -5 * M }),
    co("no", { status: "rejected", amount: 9 * M }),
    co("other", { siteId: "site-b", status: "approved", amount: 99 * M, decidedAt: "2026-09-01T03:00:00Z" }),
  ];
  return db;
}

describe("변경공사 요청서·확인서", () => {
  it("승인 전 = 요청서: 계약 + 승인된 다른 건 → 이 건을 더한 금액 · 이 건이 승인되면 앱의 계약금액과 같다", () => {
    const db = make();
    const d = changeDoc(db, "wait")!;
    expect(d).toMatchObject({ kind: "request", amount: 7 * M, contract: 1000 * M, others: 70 * M, before: 1070 * M, after: 1077 * M });
    expect(d.check).toMatchObject({ paper: false, waiting: { n: 1, amount: -5 * M }, later: { n: 0 }, memoTitle: false, noDate: false });
    const after = { ...db, changeOrders: db.changeOrders.map((c) => (c.id === "wait" ? { ...c, status: "approved" as const, decidedAt: "2026-12-09T03:00:00Z" } : c)) };
    expect(siteFinancials(after, "site-a").adjustedContract).toBe(d.after);
    expect(changeDoc(db, "down")).toMatchObject({ amount: -5 * M, after: 1065 * M });
  });
  it("승인 뒤 = 확인서: 승인 금액으로, 뒤에 승인된 건은 넣지 않는다", () => {
    const db = make();
    expect(changeDoc(db, "ok1")).toMatchObject({ kind: "confirm", amount: 50 * M, others: 0, before: 1000 * M, after: 1050 * M, approvedOn: "2026-09-01", check: { paper: false } });
    expect(changeDoc(db, "ok2")).toMatchObject({ others: 50 * M, after: 1070 * M, check: { paper: true } });
  });
  it("같은 날 승인된 두 건의 확인서는 이어진다 (서로를 먼저 승인된 것으로 세지 않는다) · 뒤에 승인된 건이 있으면 알린다", () => {
    const db = make();
    const same = { status: "approved" as const, decidedAt: "2026-12-05T03:00:00Z", approvalBasis: "verbal" as const };
    db.changeOrders = [
      { ...db.changeOrders[0], id: "B", amount: 20 * M, approvedAmount: undefined, requestedAt: "2026-12-01T03:01:00Z", ...same },
      { ...db.changeOrders[0], id: "A", amount: 50 * M, approvedAmount: undefined, requestedAt: "2026-12-01T03:00:00Z", ...same },
    ];
    const [a, b] = [changeDoc(db, "A")!, changeDoc(db, "B")!];
    expect([a.before, a.after, b.before, b.after]).toEqual([1000 * M, 1050 * M, 1050 * M, 1070 * M]);
    expect(b.after).toBe(siteFinancials(db, "site-a").adjustedContract);
    expect(a.check.later).toEqual({ n: 1, amount: 20 * M });
    expect(b.check.later.n).toBe(0);
  });
  it("가져온 자료에 결정일이 없던 승인은 날짜를 비운다 · 조치에서 만든 건은 현장 메모가 든 이름을 쓰지 않는다", () => {
    const db = make();
    const day = "2026-03-02T00:00:00Z";
    db.changeOrders = db.changeOrders.map((c) => (c.id === "ok1" ? { ...c, importBatchId: "imp", requestedAt: day, decidedAt: day } : c.id === "wait" ? { ...c, sourceActionId: "act", title: "설계변경 추가공사 — 우리 실측 오류 있음" } : c));
    const old = changeDoc(db, "ok1")!;
    expect(old.approvedOn).toBeUndefined();
    expect(old.check.noDate).toBe(true);
    const memo = changeDoc(db, "wait")!;
    expect(memo.title).toBe("");
    expect(memo.check.memoTitle).toBe(true);
    expect(changeDoc(db, "ok2")!.title).toBe("ok2");
  });
  it("반려·없는 건은 만들지 않는다 · 목록은 승인 전 → 서면 없는 승인 → 나머지", () => {
    const db = make();
    expect(changeDoc(db, "no")).toBeNull();
    expect(changeDoc(db, "없음")).toBeNull();
    const ids = changeDocList(db).map((d) => d.co.id);
    expect(new Set(ids.slice(0, 2))).toEqual(new Set(["wait", "down"]));
    expect(ids).toHaveLength(5);
    expect(ids.at(-1)).toBe("ok2");
    expect(changeDocFile(changeDoc(db, "wait")!, "유리/변경", "2026-12-10")).toMatch(/^변경공사승인요청서_.+_유리_변경_2026-12-10$/);
  });
  it("사진은 그 현장의 공사 사진만 — 작업 인원 단체 사진·발주처가 보낸 사진·다른 현장은 빠진다", () => {
    const db = make();
    const ph = (id: string, o: Partial<SitePhoto>): SitePhoto => ({ id, siteId: "site-a", dataUrl: "x", caption: "", createdAt: "2026-12-01T03:00:00Z", createdBy: "u-field", ...o });
    db.photos = [ph("a", {}), ph("b", { createdAt: "2026-12-05T03:00:00Z" }), ph("crew", { crewId: "c" }), ph("client", { partnerRequestId: "p" }), ph("far", { siteId: "site-b" })];
    expect(changeDocPhotos(db, "site-a").map((e) => e.photo.id)).toEqual(["b", "a"]);
  });
  it("발주처가 앱으로 보낸 요청에서 만든 건이면 그 글을 넣을 수 있다 — 다른 현장의 요청은 아니다", () => {
    const db = make();
    db.partnerRequests = [{ ...db.partnerRequests[0], id: "pr-x", siteId: "site-a", type: "change_review", title: "유리 두께 변경", description: "T28로 바꿔 주세요", item: "접합유리", qty: "142㎡", createdAt: "2026-10-11T16:00:00Z" }];
    db.changeOrders = db.changeOrders.map((c) => (c.id === "wait" ? { ...c, sourcePartnerRequestId: "pr-x" } : c));
    expect(changeDoc(db, "wait")!.ask).toBe("2026.10.12 발주처 요청: 유리 두께 변경\nT28로 바꿔 주세요\n접합유리 · 142㎡");
    db.partnerRequests[0].siteId = "site-b";
    expect(changeDoc(db, "wait")!.ask).toBeUndefined();
  });
  it("쓰던 글 — 깨졌거나 없는 값은 버리고 처음 값으로", () => {
    expect(readDraft(null, "제목")).toEqual({ title: "제목", text: "", period: "", photoIds: [], mode: "taxed" });
    expect(readDraft("{", "제목").title).toBe("제목");
    expect(readDraft(JSON.stringify({ title: 3, text: "가".repeat(900), photoIds: ["1", 2, "3", "4", "5", "6"] }), "제목")).toEqual({ title: "제목", text: "가".repeat(600), period: "", photoIds: ["1", "3", "4", "5"], mode: "taxed" });
    expect(readDraft(JSON.stringify({ title: "", mode: "exempt", approvedOn: "2026-02-31x" }), "제목")).toEqual({ title: "", text: "", period: "", photoIds: [], mode: "exempt" });
  });
});
