/**
 * 거래처 내역서 (D-112) — 한 거래처(발주처)의 기성·입금·공제를 날짜순으로 적고, 그날까지 남은 금액을 이어서 보여 준다.
 * 미수 때문에 연락하거나 연말에 잔액을 맞출 때 거래처에 보내는 문서다. 정해진 계산이며 새 숫자를 만들지 않는다.
 *
 * - 남은 금액 = 기성 − 입금 − 공제 (`outstandingOn`과 같은 계산 · 같은 거래처의 현장을 모두 더함)
 * - 유보금은 남은 금액 안에 있다. 받을 날이 아직 안 된 유보금만 빼서 ‘지금 받을 금액’을 따로 적는다.
 * - 거래처에 나가는 문서다: 연락 기록·메모·공제 사유 글·이익·원가·기성의 ‘받기로 한 날’은 넣지 않는다. 종류와 금액만. (유보금의 ‘받을 예정일’은 싣는다.)
 * - 이름 뒤의 우리끼리 구분(‘· 원청’)과 기성 차수(이 앱에서 센 것이라 거래처와 다를 수 있음)도 싣지 않는다.
 * - 부가세 포함 남은 금액 = 기성(부가세 포함) − 통장에 들어온 금액 − 공제(지체상금은 부가세 없음). 공급가액 잔액에 10%를 더하면 나누기 끝전 때문에 1원씩 어긋난다.
 *   입금과 따로 넣은 지체상금이 있으면(부가세를 언제 받았는지 알 수 없어) 내지 않는다.
 * - 다 받은 거래처에 나누기 끝전 몇 원이 남아 보이지 않게, 끝전뿐이면 ‘남은 금액 없음’으로 적고 끝전을 밝힌다.
 */
import type { DemoDB, ReceivableAdjustment, Site } from "./types";
import { shiftDate } from "./attendance";
import { clientDocName, clientKey } from "./collections";
import { todayIso } from "./format";
import { DEDUCTION_LABEL, activeAdjustments, bankAmountOf, outstandingOn, retentionLeft } from "./receivables";
import type { SheetSpec } from "./xlsx";

export type LedgerKind = "billing" | "payment" | "deduction";

export interface LedgerLine {
  id: string;
  date: string;
  site: Site;
  kind: LedgerKind;
  label: string;
  /** 공급가액 (부가세 별도) — 기성은 늘고, 입금·공제는 줄어든다 */
  amount: number;
  /** 부가세 포함 금액 (계산값 · 입금은 통장 금액) · 입금과 따로 넣은 지체상금은 없음 */
  withVat?: number;
  /** 이 줄까지 남은 금액 (공급가액) */
  balance: number;
}

export interface LedgerRetention {
  id: string;
  site: Site;
  date: string;
  left: number;
  dueDate?: string;
  /** 받을 날이 됐는지 (문서 기준일) */
  due: boolean;
}

export interface ClientLedger {
  client: string;
  /** 문서에 적을 이름 — 뒤쪽의 우리끼리 구분을 뺀 것 */
  docName: string;
  sites: Site[];
  from: string;
  to: string;
  /** 기간 시작 전날까지 남은 금액 */
  opening: number;
  lines: LedgerLine[];
  billed: number;
  received: number;
  deducted: number;
  closing: number;
  retentions: LedgerRetention[];
  retentionTotal: number;
  /** 받을 날이 안 된 유보금 */
  retentionNotDue: number;
  /** 지금 받을 금액 = 남은 금액 − 받을 날이 안 된 유보금 */
  payable: number;
  /** 부가세 포함 남은 금액 · 낼 수 없으면 없음 */
  closingWithVat?: number;
  /** 남은 것이 부가세 나누기 끝전 몇 원뿐 — 다 받은 것으로 적는다 */
  settled: boolean;
  bySite: { site: Site; billed: number; received: number; deducted: number; left: number }[];
}

export interface LedgerClient {
  key: string;
  sites: number;
  /** 오늘 남은 금액 */
  left: number;
  /** 첫 기록 날짜 */
  since: string;
}

const vat = (v: number) => v + Math.round(v / 10);
/** 이만큼까지는 부가세를 나누며 생긴 끝전으로 본다 (원) */
export const CENTS = 9;
/** 그날 살아 있던 유보금 — 나중에 ‘남은 금액 정리’로 닫은 것도 그 전 날짜의 내역서에는 그대로 (일부라도 받은 것만 · 잘못 넣어 취소한 것은 빼고) */
const retentionsOn = (db: DemoDB, siteId: string, day: string): ReceivableAdjustment[] =>
  (db.receivableAdjustments ?? [])
    .filter((a) => a.siteId === siteId && a.kind === "retention" && (!a.voidedAt || ((a.released ?? []).length > 0 && todayIso(new Date(a.voidedAt)) > day)))
    .map((a) => (a.voidedAt ? { ...a, voidedAt: undefined } : a));
const KIND_ORDER: Record<LedgerKind, number> = { billing: 0, deduction: 1, payment: 2 };

/** 돈이 오간 적이 있는 거래처 — 남은 금액이 많은 순 */
export function ledgerClients(db: DemoDB, today: string): LedgerClient[] {
  const map = new Map<string, LedgerClient>();
  for (const site of db.sites) {
    const key = clientKey(site);
    const dates = [...db.billings.filter((b) => b.siteId === site.id && b.status === "confirmed").map((b) => b.billedDate), ...db.payments.filter((p) => p.siteId === site.id).map((p) => p.receivedDate), ...activeAdjustments(db, site.id).map((a) => a.date)];
    if (!key || !dates.length) continue;
    const since = dates.reduce((a, b) => (a < b ? a : b));
    const c = map.get(key) ?? { key, sites: 0, left: 0, since };
    map.set(key, { key, sites: c.sites + 1, left: c.left + outstandingOn(db, site.id, today), since: c.since < since ? c.since : since });
  }
  return [...map.values()].sort((a, b) => b.left - a.left || a.key.localeCompare(b.key, "ko"));
}

export function clientLedger(db: DemoDB, client: string, from: string, to: string): ClientLedger {
  const sites = db.sites.filter((s) => clientKey(s) === client);
  const inRange = (d: string) => d >= from && d <= to;
  const penalty = (a: ReceivableAdjustment) => a.deductionType === "delay_penalty";
  const loose = (a: ReceivableAdjustment) => penalty(a) && !(a.paymentId && db.payments.some((p) => p.id === a.paymentId));
  const raw: (Omit<LedgerLine, "balance"> & { round?: number })[] = sites.flatMap((site) => [
    ...db.billings
      .filter((b) => b.siteId === site.id && b.status === "confirmed" && inRange(b.billedDate))
      .map((b) => ({ id: b.id, date: b.billedDate, site, kind: "billing" as const, label: "기성", amount: b.amount, withVat: vat(b.amount), round: b.round })),
    ...db.payments
      .filter((p) => p.siteId === site.id && inRange(p.receivedDate))
      .map((p) => ({ id: p.id, date: p.receivedDate, site, kind: "payment" as const, label: p.retentionId ? "유보금 입금" : "입금", amount: p.amount, withVat: bankAmountOf(db, p).bank })),
    ...activeAdjustments(db, site.id)
      .filter((a) => a.kind === "deduction" && inRange(a.date))
      .map((a) => ({ id: a.id, date: a.date, site, kind: "deduction" as const, label: a.deductionType && a.deductionType !== "other" ? `공제 — ${DEDUCTION_LABEL[a.deductionType]}` : "공제", amount: a.amount, ...(loose(a) ? {} : { withVat: penalty(a) ? a.amount : vat(a.amount) }) })),
  ]);
  raw.sort((a, b) => a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.site.name.localeCompare(b.site.name, "ko") || (a.round ?? 0) - (b.round ?? 0) || a.label.localeCompare(b.label, "ko"));
  const before = shiftDate(from, -1);
  const opening = sites.reduce((s, x) => s + outstandingOn(db, x.id, before), 0);
  let balance = opening;
  const lines = raw.map(({ round: _round, ...l }) => {
    balance += l.kind === "billing" ? l.amount : -l.amount;
    return { ...l, balance };
  });
  const sumOf = (kind: LedgerKind, siteId?: string) => lines.reduce((s, l) => s + (l.kind === kind && (!siteId || l.site.id === siteId) ? l.amount : 0), 0);
  const retentions = sites
    .flatMap((site) =>
      retentionsOn(db, site.id, to)
        .map((a) => ({ a, left: retentionLeft(a, to) }))
        .filter((x) => x.left > 0)
        .map(({ a, left }): LedgerRetention => ({ id: a.id, site, date: a.date, left, dueDate: a.dueDate, due: !!a.dueDate && a.dueDate <= to })),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  const retentionTotal = retentions.reduce((s, r) => s + r.left, 0);
  const retentionNotDue = retentions.reduce((s, r) => s + (r.due ? 0 : r.left), 0);
  const ids = new Set(sites.map((s) => s.id));
  const loosePenalty = activeAdjustments(db).some((a) => ids.has(a.siteId) && a.kind === "deduction" && a.date <= to && loose(a));
  // 처음부터 그날까지 통장 기준으로 다시 센다 (기간 시작과 상관없음)
  const upTo = (siteId: string, day: string) => ids.has(siteId) && day <= to;
  const withVat =
    db.billings.filter((b) => b.status === "confirmed" && upTo(b.siteId, b.billedDate)).reduce((s, b) => s + vat(b.amount), 0) -
    db.payments.filter((p) => upTo(p.siteId, p.receivedDate)).reduce((s, p) => s + bankAmountOf(db, p).bank, 0) -
    activeAdjustments(db).filter((a) => a.kind === "deduction" && upTo(a.siteId, a.date)).reduce((s, a) => s + (penalty(a) ? a.amount : vat(a.amount)), 0);
  return {
    client,
    docName: clientDocName(client),
    sites,
    from,
    to,
    opening,
    lines,
    billed: sumOf("billing"),
    received: sumOf("payment"),
    deducted: sumOf("deduction"),
    closing: balance,
    retentions,
    retentionTotal,
    retentionNotDue,
    payable: Math.max(0, balance - retentionNotDue),
    ...(loosePenalty ? {} : { closingWithVat: withVat }),
    settled: Math.abs(balance) <= CENTS && (loosePenalty || Math.abs(withVat) <= CENTS),
    bySite: sites
      .map((site) => ({ site, billed: sumOf("billing", site.id), received: sumOf("payment", site.id), deducted: sumOf("deduction", site.id), left: outstandingOn(db, site.id, to) }))
      .filter((s) => s.billed || s.received || s.deducted || s.left),
  };
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "거래처";
const n = (v: number) => String(Math.round(v));
/** 끝전 설명 — 화면과 엑셀에 같은 말 */
export const centsNote = (l: Pick<ClientLedger, "closing">): string => `날짜순 내역 끝의 ${n(l.closing)}원은 부가세를 나누어 적으며 생긴 끝전이라 남은 금액으로 보지 않습니다.`;
const KIND_LABEL: Record<LedgerKind, string> = { billing: "기성", payment: "입금", deduction: "공제" };

/** 엑셀 파일 이름이자 인쇄·PDF의 이름 */
export const ledgerTitle = (l: Pick<ClientLedger, "docName" | "to">): string => `거래처내역서_${safeName(l.docName)}_${l.to}`;

export interface LedgerFile {
  filename: string;
  sheets: SheetSpec[];
  /** 엑셀에 적힌 줄을 다시 더한 값과 화면이 같은지 */
  ok: boolean;
}

/** 화면과 같은 내용을 엑셀로 — 적힌 칸을 다시 더해 남은 금액과 맞는지 확인한다 */
export function ledgerWorkbook(db: DemoDB, l: ClientLedger, now = new Date(), to = l.docName): LedgerFile {
  const head = ["날짜", "현장", "구분", "내용", "기성(공급가액)", "입금(공급가액)", "공제", "남은 금액(공급가액)", "부가세 포함 금액(계산)"];
  const rows: string[][] = [
    head,
    [l.from, "", "이월", "이 날짜 전까지 남은 금액", "", "", "", n(l.opening), ""],
    ...l.lines.map((x) => [x.date, x.site.name, KIND_LABEL[x.kind], x.label, x.kind === "billing" ? n(x.amount) : "", x.kind === "payment" ? n(x.amount) : "", x.kind === "deduction" ? n(x.amount) : "", n(x.balance), x.withVat === undefined ? "" : n(x.withVat)]),
    ["합계", "", "", "", n(l.billed), n(l.received), n(l.deducted), n(l.closing), ""],
  ];
  const col = (i: number) => rows.slice(2, -1).reduce((s, r) => s + (Number(r[i]) || 0), 0);
  const summary: string[][] = [
    ["거래처 내역서", ""],
    ["보내는 곳", db.company.name],
    ["받는 곳", to],
    ["기간", `${l.from} ~ ${l.to}`],
    ["작성일", todayIso(now)],
    ["", ""],
    ["기간 전까지 남은 금액", n(l.opening)],
    ["기간 기성", n(l.billed)],
    ["기간 입금", n(l.received)],
    ["기간 공제", n(l.deducted)],
    ...(l.closing < 0 && !l.settled ? [["기성보다 더 받은 금액", n(-l.closing)]] : [["남은 금액", l.settled ? "0" : n(l.closing)]]),
    ...(l.closingWithVat !== undefined && l.closing > 0 && !l.settled ? [["남은 금액 (부가세 포함 · 계산)", n(l.closingWithVat)]] : []),
    ...(l.retentionNotDue > 0 && l.closing > 0 ? [["그중 받을 날이 안 된 유보금", n(l.retentionNotDue)], ["받을 날 전 유보금을 뺀 금액", n(l.payable)]] : []),
    ...(l.settled && l.closing ? [["끝전", centsNote(l)]] : []),
    ["", ""],
    ["알림", "금액은 공급가액(부가세 별도) 원입니다. 저희 장부 기준이며 세금계산서가 아닙니다."],
  ];
  // 거래처가 보는 표 — 긴 현장 이름이 옆 칸에 가려 잘리지 않게 (한글은 두 칸 · D-131)
  const siteWidth = Math.min(64, Math.max(34, ...rows.map((r) => [...r[1]].reduce((a, c) => a + (c > "\u0fff" ? 2 : 1), 2))));
  const sheets: SheetSpec[] = [
    { name: "요약", rows: summary, widths: [30, 44], wrap: true },
    { name: "날짜순 내역", rows, header: true, widths: [12, siteWidth, 8, 24, 16, 16, 14, 18, 20], textCols: [1, 2, 3] },
    ...(l.retentions.length ? [{ name: "유보금", rows: [["뗀 날", "현장", "남은 유보금", "받을 예정일"], ...l.retentions.map((r) => [r.date, r.site.name, n(r.left), r.dueDate ?? "정하지 않음"])], header: true, widths: [12, 34, 16, 14], textCols: [1] }] : []),
  ];
  const ok = l.opening + col(4) - col(5) - col(6) === l.closing && l.closing === l.sites.reduce((s, x) => s + outstandingOn(db, x.id, l.to), 0);
  return { filename: `${ledgerTitle(l)}.xlsx`, sheets, ok };
}
