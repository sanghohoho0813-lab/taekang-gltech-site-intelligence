/**
 * 기성 청구서 (D-114) — 기성 하나를 발주처에 내는 한 장. 앱에 있는 계약·승인된 변경공사·기성만 쓴다. 새 숫자를 만들지 않는다.
 *
 * - 계약금액 = 원 계약 + 청구일까지 승인된 변경공사. 승인 전·청구일 뒤에 승인된 변경공사는 넣지 않고 본사 화면에서만 알린다.
 *   앱에 늦게 적어 승인일이 늦게 남은 변경공사가 있을 수 있어, 청구일 뒤에 승인된 것은 본사가 골라 넣을 수 있다 (승인 전 것은 넣을 수 없다).
 * - 전회까지 누계 = 이 기성보다 먼저 청구한 확정 기성 (날짜 → 차수 → 넣은 순서)
 * - 거래처에 나가는 문서다: 이익·원가·공정률·연락 기록·메모는 없다. 이름 뒤의 우리끼리 구분(‘· 원청’)도 뺀다.
 * - 차수는 이 앱에서 센 것이라 중간부터 쓴 현장은 발주처와 다를 수 있다 — 화면에서 고칠 수 있게 하고, 고친 값은 저장하지 않는다.
 * - 계약일은 싣지 않는다 — 비워 두면 착공일로 채워지는 값이라 실제 계약일이 아닐 수 있다.
 * - 부가세는 고른 대로 계산한 값이다 (면세 공사가 있어 앱이 정하지 않는다). 세금계산서를 대신하지 않는다.
 */
import type { DemoDB, ProgressBilling, Site } from "./types";
import { coEvidenceOf, coPaperState } from "./changeOrders";
import { clientDocName, clientKey } from "./collections";
import { todayIso } from "./format";
import type { SheetSpec } from "./xlsx";

export interface BillInvoice {
  billing: ProgressBilling;
  site: Site;
  client: string;
  /** 원 계약금액 (공급가액) */
  contract: number;
  /** 청구일까지 승인된 변경공사 합 */
  change: number;
  adjusted: number;
  /** 전회까지 기성 누계 */
  before: number;
  now: number;
  total: number;
  /** 잔여 계약금액 (넘치면 음수) */
  left: number;
  /** 계약 대비 비율 (소수 첫째 자리 · 전회 + 금회 = 누계가 되게) · 계약금액이 없으면 없음 */
  pct?: { before: number; now: number; total: number };
  /** 본사 화면에서만 — 보내기 전에 볼 것 */
  check: {
    /** 누계 기성이 계약보다 많음 */
    over: number;
    /** 아직 승인되지 않은 변경공사 */
    waiting: { n: number; amount: number };
    /** 청구일 뒤에 승인된 변경공사 (따로 고르지 않으면 이 청구서의 계약금액에는 없음) */
    later: { n: number; amount: number };
    /** 계약금액에 들어 있는데 말로만 승인받은 변경공사 (서면 없음) */
    verbal: { n: number; amount: number };
  };
}

const kst = (iso: string) => todayIso(new Date(iso));

/** 청구한 순서 — 날짜, 같은 날이면 차수(이관한 0차가 먼저), 그래도 같으면 넣은 순서 */
export function billingsInOrder(db: Pick<DemoDB, "billings">, siteId: string): ProgressBilling[] {
  return db.billings
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.siteId === siteId && b.status === "confirmed")
    .sort((x, y) => x.b.billedDate.localeCompare(y.b.billedDate) || x.b.round - y.b.round || x.i - y.i)
    .map(({ b }) => b);
}

export function billInvoice(db: DemoDB, billingId: string, o: { withLater?: boolean } = {}): BillInvoice | null {
  const billing = db.billings.find((b) => b.id === billingId && b.status === "confirmed");
  const site = billing && db.sites.find((s) => s.id === billing.siteId);
  if (!billing || !site) return null;
  const deal = db.contracts.find((c) => c.siteId === site.id);
  const contract = deal?.contractAmount ?? 0;
  const cos = db.changeOrders.filter((c) => c.siteId === site.id);
  const approved = cos.filter((c) => c.status === "approved");
  const inTime = approved.filter((c) => !c.decidedAt || kst(c.decidedAt) <= billing.billedDate);
  const later = approved.filter((c) => !inTime.includes(c));
  const waiting = cos.filter((c) => c.status === "review" || c.status === "submitted");
  const amountOf = (xs: typeof cos) => xs.reduce((s, c) => s + (c.approvedAmount ?? c.amount), 0);
  const used = o.withLater ? approved : inTime;
  const verbal = used.filter((c) => coPaperState(c, coEvidenceOf(db, c.id)) === "verbal");
  const change = amountOf(used);
  const adjusted = contract + change;
  const order = billingsInOrder(db, site.id);
  const before = order.slice(0, order.findIndex((b) => b.id === billing.id)).reduce((s, b) => s + b.amount, 0);
  const total = before + billing.amount;
  const p = (v: number) => Math.round((v / adjusted) * 1000) / 10;
  return {
    billing,
    site,
    client: clientKey(site),
    contract,
    change,
    adjusted,
    before,
    now: billing.amount,
    total,
    left: adjusted - total,
    // 원 계약금액을 안 넣은 현장은 비율·잔여를 내지 않는다 (변경공사만으로 나누면 엉뚱한 비율이 된다)
    ...(contract > 0 && adjusted > 0 ? { pct: { before: p(before), now: Math.round((p(total) - p(before)) * 10) / 10, total: p(total) } } : {}),
    check: {
      over: contract > 0 ? Math.max(0, total - adjusted) : 0,
      waiting: { n: waiting.length, amount: waiting.reduce((s, c) => s + c.amount, 0) },
      later: { n: later.length, amount: amountOf(later) },
      verbal: { n: verbal.length, amount: amountOf(verbal) },
    },
  };
}

export type VatMode = "taxed" | "exempt";
/** 감액도 같은 금액이면 같은 부가세가 되게 부호를 떼고 반올림한다 */
export const invoiceVat = (amount: number, mode: VatMode): number => (mode === "taxed" ? Math.sign(amount) * Math.round(Math.abs(amount) / 10) || 0 : 0);

/** 금액을 한글로 — 170,500,000 → 일억칠천오십만. 고쳐 쓰지 못하게 ‘일’도 모두 적는다 (공문서 금액 적는 방식) */
export function koreanAmount(value: number): string {
  const v = Math.round(Math.abs(value));
  if (!v) return "영";
  const digit = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"];
  const small = ["", "십", "백", "천"];
  const big = ["", "만", "억", "조", "경"];
  let out = "";
  const s = String(v);
  for (let g = Math.ceil(s.length / 4) - 1; g >= 0; g--) {
    const part = s.slice(Math.max(0, s.length - (g + 1) * 4), s.length - g * 4);
    let t = "";
    for (let i = 0; i < part.length; i++) {
      const d = Number(part[i]);
      if (d) t += digit[d] + small[part.length - 1 - i];
    }
    if (t) out += t + big[g];
  }
  return out;
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "현장";
/** ‘3차’ ‘제3회’로 적어도 3 */
const roundNo = (round: string): string => round.normalize("NFKC").replace(/[제차회\s]/g, "");
/** 차수를 비우면 차수 없이 */
export const invoiceTitle = (round: string): string => (roundNo(round) ? `제${roundNo(round)}차 기성 청구서` : "기성 청구서");
export const invoiceFileTitle = (i: Pick<BillInvoice, "site" | "billing">, round: string): string => `기성청구서_${safeName(i.site.name)}_${roundNo(round) ? `${safeName(roundNo(round))}차_` : ""}${i.billing.billedDate}`;

const n = (v: number) => String(Math.round(v));

/** 엑셀 — 화면과 같은 값. 발주처 양식에 옮겨 적기 쉽게 숫자 칸으로 */
export function invoiceWorkbook(db: DemoDB, i: BillInvoice, o: { mode: VatMode; round: string; bank?: string; to?: string }): { filename: string; sheets: SheetSpec[] } {
  const { mode, round, bank = "" } = o;
  const vat = invoiceVat(i.now, mode);
  const pct = (v?: number) => (v === undefined ? "" : `${v}%`);
  const rows: string[][] = [
    [invoiceTitle(round), "", ""],
    ["받는 곳", o.to ?? clientDocName(i.client), ""],
    ["보내는 곳", db.company.name, ""],
    ["공사명", i.site.name, ""],
    ["청구일", i.billing.billedDate, ""],
    ["", "", ""],
    ["구분", "금액(공급가액)", "계약 대비"],
    ...(i.contract > 0 ? [["원 계약금액", n(i.contract), ""], ["승인된 변경공사", n(i.change), ""], ["계약금액(변경 포함)", n(i.adjusted), i.pct ? "100%" : ""]] : []),
    ["전회까지 기성 누계", n(i.before), pct(i.pct?.before)],
    ["금회 기성", n(i.now), pct(i.pct?.now)],
    ["기성 누계", n(i.total), pct(i.pct?.total)],
    ...(i.contract > 0 ? [["잔여 계약금액", n(i.left), ""]] : []),
    ["", "", ""],
    ["공급가액", n(i.now), ""],
    ["부가세", n(vat), mode === "exempt" ? "면세" : "10%"],
    ["청구 금액", n(i.now + vat), ""],
    // 숫자만 적은 계좌가 숫자 칸으로 바뀌어 앞의 0이 사라지지 않게
    ...(bank.trim() ? [["입금 계좌", /^\d+$/.test(bank.trim()) ? `${bank.trim()} ` : bank.trim(), ""]] : []),
    ["", "", ""],
    ["알림", "세금계산서(면세는 계산서)는 따로 발행합니다.", ""],
  ];
  return { filename: `${invoiceFileTitle(i, round)}.xlsx`, sheets: [{ name: "기성 청구서", rows, widths: [24, 34, 12], wrap: true }] };
}
