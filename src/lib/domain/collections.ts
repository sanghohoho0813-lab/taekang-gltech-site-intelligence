/**
 * 받을 돈 챙기기 (D-111) — 기성마다 ‘받기로 한 날’과 연락 기록. 정해진 규칙의 계산이며 AI·입금 예측이 아니다.
 *
 * - 미수 금액은 기존 계산(receivableAging: 입금·공제는 오래된 기성부터)을 그대로 쓴다. 새로 세지 않는다.
 * - 유보금은 기성 줄에서 빼고 따로 한 줄로 — 받을 날이 다르기 때문(받을 날을 적은 것만). 기성 줄 합 + 안 받은 유보금 = 미수금.
 * - ‘받기로 한 날’은 사람이 발주처와 정해 적은 날이다. 적지 않으면 추측해서 채우지 않고 ‘날짜 없음’으로 둔다.
 * - 거래처 입금 습관은 지난 기성이 다 들어올 때까지 걸린 날의 가운데 값(참고). 두 번 넘게 받아 본 거래처만 보여 준다.
 */
import type { CollectNote, DemoDB, ProgressBilling, ReceivableAdjustment, Site } from "./types";
import { shiftDate } from "./attendance";
import { receivableAging } from "./risk";
import { activeAdjustments, retentionLeft } from "./receivables";

/** 기성 하나에 남기는 연락 기록 수 */
export const COLLECT_NOTES_MAX = 60;
export const COLLECT_NOTE_LEN = 200;
/** 받기로 한 날은 오늘부터 이만큼 뒤까지 (연도 잘못 침 방지) · 유보금은 하자보증이 끝난 뒤 받기도 해서 더 멀리 */
export const COLLECT_DUE_MAX_DAYS = 730;
export const RETENTION_DUE_MAX_DAYS = 3650;
/** 이보다 적게 남은 돈은 끝전(부가세 나누기에서 생긴 몇 원) — 목록·알림에 올리지 않고 합만 한 줄로 알린다 */
export const COLLECT_MIN = 10_000;
/** 받기로 한 날이 이만큼 안이면 ‘곧’ */
export const COLLECT_SOON_DAYS = 7;

export type CollectState = "late" | "today" | "soon" | "later" | "none";
export const COLLECT_STATE_LABEL: Record<CollectState, string> = { late: "약속일 지남", today: "오늘", soon: "이번 주", later: "예정", none: "날짜 없음" };

export interface CollectRow {
  id: string;
  /** 이 줄이 유보금이면 retention, 기성이면 billing */
  billing?: ProgressBilling;
  retention?: ReceivableAdjustment;
  site: Site;
  unpaid: number;
  /** 일부만 받은 기성이면 이미 받은(또는 공제·유보로 빠진) 금액 */
  covered: number;
  /** 청구한 날 (유보금은 발주처가 뗀 날) */
  since: string;
  ageDays: number;
  dueDate?: string;
  state: CollectState;
  /** 받기로 한 날까지 남은 날 (지났으면 음수) */
  dueIn?: number;
  last?: CollectNote;
}

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function dueState(due: string | undefined, today: string): { state: CollectState; dueIn?: number } {
  if (!due) return { state: "none" };
  const dueIn = days(today, due);
  return { state: dueIn < 0 ? "late" : dueIn === 0 ? "today" : dueIn <= COLLECT_SOON_DAYS ? "soon" : "later", dueIn };
}

/** 받기로 한 날 확인 — 실제 있는 날짜 · 청구한 날부터 · 오늘부터 2년 안 */
export function collectDueError(due: unknown, since: string, today: string, retention = false): string | null {
  if (typeof due !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(`${due}T00:00:00Z`)) || new Date(`${due}T00:00:00Z`).toISOString().slice(0, 10) !== due) return "날짜를 확인해 주세요.";
  if (due < since) return retention ? "발주처가 뗀 날보다 앞선 날짜입니다." : "청구한 날보다 앞선 날짜입니다.";
  if (due > shiftDate(today, retention ? RETENTION_DUE_MAX_DAYS : COLLECT_DUE_MAX_DAYS)) return "너무 먼 날짜입니다. 연도를 확인해 주세요.";
  return null;
}

const ORDER: Record<CollectState, number> = { late: 0, today: 1, soon: 2, later: 3, none: 4 };

/** 유보금을 모두 뺀 기성별 미수 — 받을 날이 된 유보금도 기성 줄에 섞지 않는다 (유보금 줄에서 따로 센다) */
const withoutRetention = (db: DemoDB): DemoDB =>
  (db.receivableAdjustments ?? []).some((a) => a.kind === "retention" && a.dueDate) ? { ...db, receivableAdjustments: db.receivableAdjustments!.map((a) => (a.kind === "retention" ? { ...a, dueDate: undefined } : a)) } : db;

/** 받을 날을 정하지 않은 유보금 합 — 목록에는 넣지 않고 한 줄로 알린다 */
export function undatedRetention(db: DemoDB): number {
  return activeAdjustments(db).reduce((s, a) => s + (a.kind === "retention" && !a.dueDate ? retentionLeft(a) : 0), 0);
}

/** 아직 다 받지 못한 기성과 받을 날을 정한 유보금 — 약속일 지난 것 → 오늘 → 곧 → 예정 → 날짜 없음(오래된 것부터) */
export function collectRows(db: DemoDB, today: string): CollectRow[] {
  const now = new Date(`${today}T12:00:00+09:00`);
  const base = withoutRetention(db);
  return db.sites
    .flatMap((site) => [
      ...receivableAging(base, site.id, now).map((a): CollectRow => {
        const billing = db.billings.find((b) => b.id === a.billingId)!;
        return { id: billing.id, billing, site, unpaid: a.unpaid, covered: billing.amount - a.unpaid, since: billing.billedDate, ageDays: a.ageDays, dueDate: billing.dueDate, ...dueState(billing.dueDate, today), last: billing.collect?.at(-1) };
      }),
      ...activeAdjustments(db, site.id)
        .filter((a) => a.kind === "retention" && a.dueDate && retentionLeft(a) > 0)
        .map((a): CollectRow => ({ id: a.id, retention: a, site, unpaid: retentionLeft(a), covered: a.amount - retentionLeft(a), since: a.date, ageDays: days(a.date, today), dueDate: a.dueDate, ...dueState(a.dueDate, today), last: a.collect?.at(-1) })),
    ])
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.dueDate ?? "").localeCompare(b.dueDate ?? "") || b.ageDays - a.ageDays || b.unpaid - a.unpaid);
}

export interface CollectSummary {
  total: number;
  /** 약속일이 지난 돈 */
  late: { n: number; amount: number };
  /** 오늘 ~ 이달 말일에 받기로 한 돈 */
  thisMonth: { n: number; amount: number };
  /** 다음 달부터 */
  later: { n: number; amount: number };
  none: { n: number; amount: number };
}

export function collectSummary(rows: CollectRow[], today: string): CollectSummary {
  const s: CollectSummary = { total: 0, late: { n: 0, amount: 0 }, thisMonth: { n: 0, amount: 0 }, later: { n: 0, amount: 0 }, none: { n: 0, amount: 0 } };
  for (const r of rows) {
    const k = !r.dueDate ? "none" : r.dueDate < today ? "late" : r.dueDate.slice(0, 7) === today.slice(0, 7) ? "thisMonth" : "later";
    s[k].n += 1;
    s[k].amount += r.unpaid;
    s.total += r.unpaid;
  }
  return s;
}

/** 다음 달부터 받기로 한 돈을 달마다 — 날짜는 사람이 적은 것이고 앱이 어림한 것이 아니다 */
export function laterByMonth(rows: CollectRow[], today: string): { month: string; amount: number; n: number }[] {
  const map = new Map<string, { month: string; amount: number; n: number }>();
  for (const r of rows) {
    const month = r.dueDate?.slice(0, 7);
    if (!month || month <= today.slice(0, 7)) continue;
    const m = map.get(month) ?? { month, amount: 0, n: 0 };
    map.set(month, { month, amount: m.amount + r.unpaid, n: m.n + 1 });
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** 처리 대기 — 받기로 한 날이 오늘이거나 지났는데 아직 다 들어오지 않은 기성 */
export function collectDue(db: DemoDB, today: string): CollectRow[] {
  return collectRows(db, today).filter((r) => (r.state === "late" || r.state === "today") && r.unpaid >= COLLECT_MIN);
}

/** 거래처 이름 (비어 있는 현장끼리 한 거래처로 묶지 않게 빈 이름은 습관에서 뺀다) */
export const clientKey = (site: Pick<Site, "clientName">): string => (site.clientName ?? "").trim();

/**
 * 거래처에 나가는 문서에 적을 이름 — 현장에 적은 ‘○○건설(주) · 원청’의 뒤쪽 구분은 우리끼리 쓰는 말이라 뺀다.
 * 가운뎃점·빗금·줄표 뒤가 정해진 구분 말로 시작할 때만 뺀다 (회사 이름 안의 가운뎃점은 그대로).
 */
const TAG = "(?:원청|원도급|직발주|직접 ?발주|발주처|발주자|건축주|시행사|시공사|하도급|재하도급|공공공사|민간공사|관급)";
// 뒤돌아보기(?<=)는 쓰지 않는다 — 오래된 아이폰(16.4 전)은 그 문법이 있는 파일을 아예 읽지 못한다
const TAG_RULES: [RegExp, string][] = [
  [new RegExp(`\\s*[·•ㆍ,，/|–—-]\\s*${TAG}(?=$|[\\s(（·,/]).*$`), ""], // ○○건설(주) · 원청 / , 원청
  [new RegExp(`\\s*[(（[]\\s*${TAG}[^)）\\]]*[)）\\]]\\s*$`), ""], // ○○건설(주) (원청)
  [new RegExp(`([)）㈜])\\s+${TAG}$`), "$1"], // ○○건설(주) 원청
  [new RegExp(`^\\s*(?:[(（[]\\s*${TAG}\\s*[)）\\]]|${TAG}\\s*[:：])\\s*`), ""], // [원청] ○○건설(주)
];
export const clientDocName = (name: string): string => TAG_RULES.reduce((v, [re, to]) => v.replace(re, to).trim() || v, name.trim());

const COMPANY = /\((주|유|합|재|사|株)\)|㈜|주식회사|유한회사|합자회사|합명회사|조합|재단|법인|공사$|공단$|(시|군|구|도|교육)청$|(특별|광역|특별자치)시$|특별자치도$|건설$|산업$|개발$|전자$|물산$|은행$|신탁$|그룹$|종합|엔지니어링$|학교$|병원$|교회$|협회$|센터$|본부$|대표회의$|관리단$|관리사무소$|^[A-Z][A-Z0-9&. ]+$/;
/** 받는 곳 — 회사·기관은 ‘귀중’, 사람은 ‘귀하’ */
export const clientAddress = (name: string): string => `${clientDocName(name)} ${COMPANY.test(clientDocName(name).normalize("NFKC").replace(/\s+/g, " ")) ? "귀중" : "귀하"}`;

/** 회사 꼴 표시·띄어쓰기·부호를 뺀 이름 — ‘(주)가상건설’ ‘가상건설㈜’ ‘주식회사 가상 건설’ ‘가상건설(주) · 원청’을 같은 이름으로 본다 */
const looseName = (name: string): string =>
  clientDocName(name)
    .normalize("NFKC")
    .replace(/\((주|유|합|재|사)\)|주식회사|유한회사/g, "")
    .replace(/[\s\p{P}\p{S}\u119e]/gu, "")
    .toLowerCase();

/**
 * 이름만 조금 다른 거래처 (D-113) — 현장마다 이름을 조금씩 다르게 적으면 내역서와 입금 기록이 둘로 나뉜다.
 * 같은 회사인지는 앱이 정하지 않는다. 묶지 않고 알리기만 한다.
 */
export function similarClients(sites: Pick<Site, "clientName">[]): string[][] {
  const map = new Map<string, Set<string>>();
  for (const s of sites) {
    const name = clientKey(s);
    const loose = looseName(name);
    if (loose.length < 2) continue;
    map.set(loose, (map.get(loose) ?? new Set()).add(name));
  }
  return [...map.values()].filter((g) => g.size > 1).map((g) => [...g].sort((x, y) => x.localeCompare(y, "ko")));
}

/**
 * 이 기성에 얼마가 들어왔는지 기록만으로 분명한가 (독립 점검).
 * 미수는 입금을 오래된 기성부터 채워 센다. 앞 기성이 덜 들어온 채 뒤 기성 돈이 먼저 들어오면, 그 계산으로 ‘몇 월 기성이 남았다’고 쓰면 거래처가 이미 낸 기성을 말하게 된다.
 * 분명한 것: ① 청구한 뒤 들어온 돈이 없거나 ② 앞 기성을 다 받은 뒤 청구했고 그 돈이 모두 다음 기성을 청구하기 전에 들어왔거나
 *           ③ 지금까지 들어온 돈이 앞 기성들의 합과 꼭 맞아 이 기성은 한 푼도 안 들어온 것 (두 달 늦게 차례로 주는 거래처).
 * 어느 쪽이든 ‘이 돈은 다른 기성 것’이라고 적힌 기록이 있으면 분명하지 않은 것으로 본다.
 */
function billingIsClear(db: DemoDB, bill: ProgressBilling): boolean {
  const bills = db.billings.filter((b) => b.siteId === bill.siteId && b.status === "confirmed").sort((a, b) => a.billedDate.localeCompare(b.billedDate) || a.round - b.round);
  const at = bills.findIndex((b) => b.id === bill.id);
  const money = [
    ...db.payments.filter((p) => p.siteId === bill.siteId && !p.retentionId).map((p) => ({ date: p.receivedDate, amount: p.amount, billingId: p.billingId })),
    ...activeAdjustments(db, bill.siteId).map((a) => ({ date: a.date, amount: a.amount, billingId: a.billingId })),
  ];
  const after = money.filter((m) => m.date >= bill.billedDate);
  if (!after.length) return true;
  const earlier = bills.slice(0, at).reduce((s, b) => s + b.amount, 0);
  const got = money.reduce((s, m) => s + (m.date < bill.billedDate ? m.amount : 0), 0);
  const next = bills[at + 1];
  if (got >= earlier - COLLECT_MIN && after.every((m) => (!next || m.date < next.billedDate) && (!m.billingId || m.billingId === bill.id))) return true;
  const before = new Set(bills.slice(0, at).map((b) => b.id));
  return Math.abs(money.reduce((s, m) => s + m.amount, 0) - earlier) < COLLECT_MIN && money.every((m) => !m.billingId || before.has(m.billingId));
}

export interface MessageFacts {
  /** 기성 하나를 짚어 말해도 되는지 · 아니면 현장 전체의 남은 금액으로 */
  clear: boolean;
  /** 글에 적을 금액 (공급가액) */
  unpaid: number;
  /** 일부가 이미 들어왔는지 */
  part: boolean;
}

export function messageFacts(db: DemoDB, target: ProgressBilling | ReceivableAdjustment, today: string): MessageFacts {
  if (!("billedDate" in target)) return { clear: true, unpaid: retentionLeft(target), part: (target.released ?? []).length > 0 };
  const rows = collectRows(db, today).filter((r) => r.billing && r.site.id === target.siteId);
  const row = rows.find((r) => r.id === target.id);
  if (row && billingIsClear(db, target)) return { clear: true, unpaid: row.unpaid, part: row.covered > 0 };
  return { clear: false, unpaid: rows.reduce((s, r) => s + r.unpaid, 0), part: true };
}

/**
 * 거래처에 보낼 글 (D-113) — 정해진 틀에 기록된 값을 넣은 것이다 (AI가 쓴 글이 아님). 보내는 것은 사람이 한다.
 * 연락 기록에 적은 내용은 넣지 않는다. 금액은 공급가액이라고 밝힌다. 기성 차수는 이 앱에서 센 것이라 거래처와 다를 수 있어 청구한 날로 말한다.
 */
export function collectMessage(o: { company: string; site: string; since: string; retention?: boolean; due?: string; today: string } & MessageFacts): string {
  const d = (iso: string) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;
  // 해가 다르면 연도까지
  const day = (iso: string) => (iso.slice(0, 4) === o.today.slice(0, 4) ? d(iso) : `${iso.slice(0, 4)}년 ${d(iso)}`);
  const amount = `${Math.round(o.unpaid).toLocaleString("ko-KR")}원(부가세 별도)`;
  const left = o.part ? " 중 남은 금액" : "";
  const subject = o.retention ? `‘${o.site}’ 유보금${left} ${amount}` : o.clear ? `‘${o.site}’ ${day(o.since)} 청구 기성${left} ${amount}` : `‘${o.site}’ 기성 대금 중 남은 금액 ${amount}`;
  const due = o.clear ? o.due : undefined;
  const ask = !due
    ? "지급 예정일을 알려 주시기 바랍니다."
    : due < o.today
      ? `${o.retention ? `지급 예정일이 ${day(due)}이었는데` : `${day(due)}에 받기로 했는데`} ${o.part ? "남은 금액의 입금이 아직" : "아직 입금이"} 확인되지 않았습니다. 이미 보내셨다면 알려 주시고, 아니라면 지급 예정일을 알려 주세요.`
      : `${due === o.today ? "오늘" : day(due)} 입금 예정으로 알고 있습니다. 예정대로 진행되는지 확인 부탁드립니다.`;
  return `안녕하세요, ${o.company}입니다.\n${subject} 건으로 연락드립니다.\n${ask}\n감사합니다.`;
}

export interface PayHabit {
  /** 청구일부터 다 들어온 날까지 걸린 날의 가운데 값 */
  days: number;
  n: number;
}

/**
 * 거래처(발주처)별로 기성이 다 들어오기까지 걸린 날 — 같은 거래처의 현장을 모두 본다.
 * 입금·공제를 오래된 기성부터 채우고(미수 계산과 같은 순서), 기성 금액이 다 채워진 날을 ‘받은 날’로 본다.
 * 발주처가 뗀 유보금은 뗀 날 채운 것으로 보고, 나중에 유보금으로 받은 입금은 세지 않는다 — 준공 뒤에 받는 유보금 때문에 ‘늦게 주는 거래처’로 보이지 않게.
 * (남은 유보금을 정리해 취소한 것이면 그때 받은 입금은 보통 입금으로 센다.) 몇 원 모자란 끝전은 다 받은 것으로 본다 — 다음 입금까지 기다린 것으로 잡혀 걸린 날이 두 배가 되지 않게.
 * 청구하기 전에 먼저 받은 돈(선급)으로 채워진 기성은 걸린 날이 없으므로 뺀다.
 */
export function payHabits(db: DemoDB): Map<string, PayHabit> {
  const took = new Map<string, number[]>();
  for (const site of db.sites) {
    const bills = db.billings.filter((b) => b.siteId === site.id && b.status === "confirmed").sort((a, b) => a.billedDate.localeCompare(b.billedDate));
    const adjs = activeAdjustments(db, site.id);
    const held = new Set(adjs.map((a) => a.id));
    const ins = [
      ...db.payments.filter((p) => p.siteId === site.id && !(p.retentionId && held.has(p.retentionId))).map((p) => ({ date: p.receivedDate, amount: p.amount })),
      ...adjs.map((a) => ({ date: a.date, amount: a.amount })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    let need = 0;
    let got = 0;
    let i = 0;
    let last = "";
    for (const b of bills) {
      need += b.amount;
      while (i < ins.length && got <= need - COLLECT_MIN) {
        got += ins[i].amount;
        last = ins[i].date;
        i += 1;
      }
      if (got <= need - COLLECT_MIN) break;
      if (last < b.billedDate) continue;
      const key = clientKey(site);
      if (!key) continue;
      took.set(key, [...(took.get(key) ?? []), days(b.billedDate, last)]);
    }
  }
  const out = new Map<string, PayHabit>();
  for (const [k, xs] of took) {
    if (xs.length < 2) continue;
    const v = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(v.length / 2);
    out.set(k, { days: v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2), n: v.length });
  }
  return out;
}
