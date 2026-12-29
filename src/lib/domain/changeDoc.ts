/**
 * 변경공사 승인 요청서 · 확인서 (D-115) — 변경공사 하나를 발주처에 내고 서명을 받는 한 장.
 * 추가공사비를 못 받는 가장 흔한 까닭은 ‘말로 하라고 했는데 종이가 없는 것’이다. 승인 전에는 요청서, 말로 승인받은 뒤에는 확인서.
 *
 * - 금액은 등록한 변경공사의 청구 금액(승인 뒤에는 승인 금액)을 그대로 쓴다. 새 숫자를 만들지 않는다.
 * - 계약금액의 변화 = 원 계약 + 먼저 승인된 변경공사 → 이 건을 더한 금액. 같은 날 승인된 건은 등록한 순서로 줄 세워 확인서끼리 이어지게 한다.
 * - 거래처에 나가는 문서다: 근거 추가 원가 · 원가 대비 승인 · 안쪽 메모 · 확인 기록은 싣지 않는다. 내용은 본사가 이 문서에 따로 적는다.
 * - 이 문서를 뽑았다고 청구·승인으로 바뀌지 않는다. 서명을 받으면 증빙 파일로 올린다.
 */
import type { VatMode } from "./billInvoice";
import type { ChangeOrder, DemoDB, Site } from "./types";
import { clientKey } from "./collections";
import { coEvidenceOf, coPaperState } from "./changeOrders";
import { fmtDate, todayIso } from "./format";
import { photoLedger, type LedgerEntry } from "./photoLedger";

export type ChangeDocKind = "request" | "confirm";
export const CHANGE_DOC_TITLE: Record<ChangeDocKind, string> = { request: "변경공사 승인 요청서", confirm: "변경공사 확인서" };
/** 문서에 싣는 사진 수 */
export const CHANGE_DOC_PHOTOS = 4;
export const CHANGE_DOC_TEXT = 600;

export interface ChangeDoc {
  co: ChangeOrder;
  site: Site;
  client: string;
  kind: ChangeDocKind;
  /** 이 변경공사 금액 (공급가액 · 감액이면 음수) */
  amount: number;
  /** 원 계약금액 · 0이면 계약 줄을 싣지 않는다 */
  contract: number;
  /** 이 건을 뺀 승인된 변경공사 합 */
  others: number;
  before: number;
  after: number;
  /** 승인한 날 (확인서) · 가져온 자료에 결정일이 없었으면 비운다 (요청일이 대신 들어가 있다) */
  approvedOn?: string;
  /** 문서에 적을 이름의 처음 값 — 조치에서 만든 건은 이름에 현장의 원가 메모가 들어 있어 비워 둔다 */
  title: string;
  /** 발주처가 앱으로 보낸 요청에서 만든 변경공사면 그 글 — 본사가 눌러야 문서에 들어간다 */
  ask?: string;
  /** 본사 화면에서만 */
  check: {
    /** 서면 증빙이 이미 있음 — 다시 받을 필요가 없을 수 있다 */
    paper: boolean;
    /** 아직 승인 전인 다른 변경공사 (계약금액에 없음) */
    waiting: { n: number; amount: number };
    /** 이 건 뒤에 승인된 변경공사 (확인서의 계약금액에 없음) */
    later: { n: number; amount: number };
    /** 이름이 현장 메모에서 온 건 */
    memoTitle: boolean;
    /** 승인한 날을 모르는 건 */
    noDate: boolean;
  };
}

/** 반려된 건은 만들지 않는다 — ‘다시 청구’로 새 건을 만든 뒤에 */
export function changeDoc(db: DemoDB, id: string): ChangeDoc | null {
  const co = db.changeOrders.find((c) => c.id === id);
  const site = co && db.sites.find((s) => s.id === co.siteId);
  if (!co || !site || co.status === "rejected") return null;
  const contract = db.contracts.find((c) => c.siteId === site.id)?.contractAmount ?? 0;
  const mates = db.changeOrders.filter((c) => c.siteId === site.id && c.id !== co.id);
  const approved = co.status === "approved";
  // 확인서는 그때의 계약금액으로 — 승인한 순서(같은 때면 등록한 순서)로 세우고 이 건 앞까지만 넣는다
  const line = db.changeOrders
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.siteId === site.id && c.status === "approved")
    .sort((x, y) => (x.c.decidedAt ?? "").localeCompare(y.c.decidedAt ?? "") || x.c.requestedAt.localeCompare(y.c.requestedAt) || x.i - y.i)
    .map(({ c }) => c);
  const at = approved ? line.findIndex((c) => c.id === co.id) : line.length;
  const sum = (xs: ChangeOrder[]) => xs.reduce((s, c) => s + (c.approvedAmount ?? c.amount), 0);
  const others = sum(line.slice(0, at));
  const after = line.slice(at + 1);
  // 자료 가져오기에서 결정일이 비면 요청일이 들어간다 — 아무도 적지 않은 날짜에 서명받지 않게
  const noDate = approved && (!co.decidedAt || (!!co.importBatchId && co.decidedAt === co.requestedAt));
  const memoTitle = !!co.sourceActionId;
  const waiting = mates.filter((c) => c.status === "review" || c.status === "submitted");
  const amount = approved ? (co.approvedAmount ?? co.amount) : co.amount;
  const paper = coPaperState(co, coEvidenceOf(db, co.id));
  const req = co.sourcePartnerRequestId ? db.partnerRequests.find((r) => r.id === co.sourcePartnerRequestId && r.siteId === site.id) : undefined;
  const ask = req && [`${fmtDate(todayIso(new Date(req.createdAt)))} 발주처 요청: ${req.title.trim()}`, req.description.trim(), [req.item?.trim(), req.qty?.trim()].filter(Boolean).join(" · ")].filter(Boolean).join("\n").slice(0, CHANGE_DOC_TEXT);
  return {
    co,
    site,
    client: clientKey(site),
    kind: approved ? "confirm" : "request",
    amount,
    contract,
    others,
    before: contract + others,
    after: contract + others + amount,
    ...(ask ? { ask } : {}),
    title: memoTitle ? "" : co.title,
    ...(approved && co.decidedAt && !noDate ? { approvedOn: todayIso(new Date(co.decidedAt)) } : {}),
    check: { paper: paper === "ok" || paper === "kept", waiting: { n: waiting.length, amount: waiting.reduce((s, c) => s + c.amount, 0) }, later: { n: after.length, amount: sum(after) }, memoTitle, noDate },
  };
}

/** 문서를 만들 수 있는 변경공사 — 청구 전·승인 대기 먼저, 그다음 서면이 없는 승인 건, 나머지 */
export function changeDocList(db: DemoDB): ChangeDoc[] {
  const rank = (d: ChangeDoc) => (d.kind === "request" ? 0 : d.check.paper ? 2 : 1);
  return db.changeOrders
    .map((c) => changeDoc(db, c.id))
    .filter((d): d is ChangeDoc => !!d)
    .sort((a, b) => rank(a) - rank(b) || b.co.requestedAt.localeCompare(a.co.requestedAt));
}

/** 고를 수 있는 사진 — 그 현장의 공사 사진, 최근 것부터 (작업 인원 단체 사진·발주처가 보낸 사진·취소한 기록의 사진은 빠져 있다) */
export const changeDocPhotos = (db: DemoDB, siteId: string): LedgerEntry[] => photoLedger(db, siteId, "0000-01-01", "9999-12-31").reverse();

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "변경공사";
export const changeDocFile = (d: Pick<ChangeDoc, "kind" | "site">, title: string, day: string): string => `${CHANGE_DOC_TITLE[d.kind].replace(/\s/g, "")}_${safeName(d.site.name)}_${safeName(title)}_${day}`;

/** 이 기기에만 두는 쓰던 글 */
export interface ChangeDraft {
  title: string;
  text: string;
  period: string;
  photoIds: string[];
  /** 부가세 — 다시 열어도 그대로 */
  mode: VatMode;
  /** 확인서의 승인한 날 (고쳤을 때만) */
  approvedOn?: string;
}

export function readDraft(raw: string | null, title: string): ChangeDraft {
  const base: ChangeDraft = { title, text: "", period: "", photoIds: [], mode: "taxed" };
  if (!raw) return base;
  try {
    const v = JSON.parse(raw) as Partial<ChangeDraft>;
    const str = (x: unknown, fallback: string, max: number) => (typeof x === "string" ? x.slice(0, max) : fallback);
    return { title: str(v.title, title, 80), text: str(v.text, "", CHANGE_DOC_TEXT), period: str(v.period, "", 60), photoIds: Array.isArray(v.photoIds) ? v.photoIds.filter((x): x is string => typeof x === "string").slice(0, CHANGE_DOC_PHOTOS) : [], mode: v.mode === "exempt" ? "exempt" : "taxed", ...(typeof v.approvedOn === "string" && /^(\d{4}-\d{2}-\d{2})?$/.test(v.approvedOn) ? { approvedOn: v.approvedOn } : {}) };
  } catch {
    return base;
  }
}
