/**
 * 한 해 정리 엑셀 (D-107) — 세무사·회계 담당에게 넘기거나, 건설공사 실적신고 자료를 준비할 때 보는 표.
 * 협회 신고 서식이 아니다. 신고 항목·기간·증빙은 협회 안내를 따르고, 이 파일은 현장별 숫자를 찾는 시간을 줄이는 데 쓴다.
 * 시트끼리, 그리고 화면(yearReport) 숫자와 맞춰 보고 그 결과를 ‘안내’에 적는다 (월 마감 엑셀 D-87과 같은 방식).
 */
import type { DemoDB } from "./types";
import { COST_CATEGORIES, CATEGORY_LABEL } from "./labels";
import { monthRanges, type YearMonth, type YearMonthState, type YearReport } from "./yearReport";
import { fmtDateTime } from "./format";
import { bankAmountOf } from "./receivables";
import type { SheetSpec } from "./xlsx";
import type { WorkbookCheck } from "./monthWorkbook";

const n = (v: number) => String(Math.round(v));
const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const vat = (v: number) => Math.round(v / 10);
const SITE_STATUS: Record<string, string> = { active: "진행", completed: "준공", hold: "보류" };
export const YEAR_STATE_LABEL: Record<YearMonthState, string> = {
  future: "아직",
  running: "진행 중",
  before: "앱 쓰기 전",
  open: "마감 전",
  closed: "대표 확인 전",
  confirmed: "마감·확인",
  none: "일한 현장 없음",
};
/** 마감 상태 글 — 마감(확인) 뒤 바뀐 달은 ‘마감·확인’으로만 두지 않는다 (D-110) */
export const yearStateText = (m: Pick<YearMonth, "state" | "changes">): string => (m.changes ? `${m.state === "confirmed" ? "확인" : "마감"} 뒤 바뀜 ${m.changes}건` : YEAR_STATE_LABEL[m.state]);

export interface YearWorkbook {
  sheets: SheetSpec[];
  checks: WorkbookCheck[];
  ok: boolean;
  filename: string;
  expect: { billed: number; received: number; cost: number; vat: number };
}

export function yearWorkbook(db: DemoDB, r: YearReport, opts: { by?: string; now?: Date } = {}): YearWorkbook {
  const y = r.year;
  const asOf = r.ended ? `${y}년 말` : `${r.to} 현재`;
  const nameOf = (id: string) => {
    const s = db.sites.find((x) => x.id === id);
    return s?.shortName || s?.name || "";
  };
  const clientOf = (id: string) => db.sites.find((x) => x.id === id)?.clientName ?? "";
  const col = (rows: string[][], c: number) => rows.reduce((a, x) => a + (Number(x[c]) || 0), 0);
  const totalRow = (head: string[], rows: string[][], sums: number[]) => head.map((_, i) => (i === 0 ? "합계" : sums.includes(i) ? n(col(rows, i)) : ""));

  // ── 현장별 (실적신고 준비용) ──
  const siteHead = [
    "공사명", "짧은 이름", "발주처(거래처)", "공종", "지역", "착공일", "준공(예정)일", "상태",
    "원 계약금액(지금)", `승인 변경공사 누계(${asOf})`, "계약금액(원 계약 + 변경)",
    `${y - 1}년까지 기성 누계`, `${y}년 기성`, `기성 누계(${asOf})`, "남은 계약(계약 − 기성 누계)",
    `${y}년 입금`, `${asOf} 미수`, `${y}년 원가`, `${y}년 발주처 공제(못 받는 돈)`, "비고",
  ];
  const siteRows = r.sites.map((s) => [
    s.site.name, s.site.shortName, s.site.clientName ?? "", s.site.workType ?? "", s.site.region ?? "", s.site.startDate, s.completedDate ?? s.site.endDate, SITE_STATUS[s.site.status] ?? s.site.status,
    n(s.contract), n(s.changeTotal), n(s.adjusted), n(s.billedBefore), n(s.billed), n(s.billedTotal), n(s.left), n(s.received), n(s.outstandingAtEnd), n(s.costTotal), n(s.deducted), s.quiet ? `${y}년 움직임 없음 — 남은 돈·계약만` : "",
  ]);
  const siteTotal = totalRow(siteHead, siteRows, [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);

  // ── 기성 · 입금 (자료에서 바로) ──
  const inYear = (d: string) => d >= r.from && d <= r.to;
  const ids = new Set(r.sites.map((s) => s.site.id));
  const bills = db.billings.filter((x) => x.status === "confirmed" && ids.has(x.siteId) && inYear(x.billedDate)).sort((a, b) => a.billedDate.localeCompare(b.billedDate) || nameOf(a.siteId).localeCompare(nameOf(b.siteId)) || a.round - b.round);
  const billHead = ["청구일", "현장", "발주처(거래처)", "회차", "공급가액(원)", "부가세 10%(계산)", "합계(계산)", "비고"];
  const billRows = bills.map((x) => [x.billedDate, nameOf(x.siteId), clientOf(x.siteId), `${x.round}회`, n(x.amount), n(vat(x.amount)), n(x.amount + vat(x.amount)), x.importBatchId ? "자료 이관" : ""]);
  const pays = db.payments.filter((x) => ids.has(x.siteId) && inYear(x.receivedDate)).sort((a, b) => a.receivedDate.localeCompare(b.receivedDate) || nameOf(a.siteId).localeCompare(nameOf(b.siteId)));
  const payHead = ["입금일", "현장", "발주처(거래처)", "입금액(부가세 제외 환산)", "통장 금액 환산(부가세 포함·계산)", "비고"];
  // 지체상금을 떼고 받은 입금은 부가세가 기성 전체에 붙어 ×1.1과 다르다 (D-110)
  const payRows = pays.map((x) => {
    const { bank, penalty: pen } = bankAmountOf(db, x);
    return [x.receivedDate, nameOf(x.siteId), clientOf(x.siteId), n(x.amount), n(bank), [x.importBatchId ? "자료 이관" : "", pen ? `지체상금 ${won(pen)}원 뗌` : ""].filter(Boolean).join(" · ")];
  });

  // ── 거래처별 ──
  const clientHead = ["거래처", "기성 건수", "공급가액(원)", "부가세 10%(계산)", "합계(계산)"];
  const clientRows = r.clients.map((c) => [c.client, n(c.n), n(c.billed), n(c.vat), n(c.billed + c.vat)]);

  // ── 달마다 ──
  const monthHead = ["달", "기성", "입금", "원가(확정)", "예상이익을 바꾼 금액", "승인 변경공사", "마감 상태", "비고"];
  const monthRows = r.months.map((m) => [
    `${Number(m.month.slice(5))}월`,
    ...(m.state === "future" ? ["", "", "", "", ""] : [n(m.billed), n(m.received), n(m.cost), n(m.profitNet), n(m.changeApproved)]),
    yearStateText(m),
    m.state !== "future" && m.state !== "none" && !m.hasMoney ? "기록 없음" : "",
  ]);

  // ── 원가 항목별 · 노무비 명세서 ──
  const catHead = ["현장", ...COST_CATEGORIES.map((c) => CATEGORY_LABEL[c]), "합계(확정)"];
  const catRows = r.sites.map((s) => [s.site.shortName || s.site.name, ...COST_CATEGORIES.map((c) => n(s.cost[c])), n(s.costTotal)]);
  const stHead = ["달", "지급액(공제 전·원)", "공수", "인원"];
  const stRows = r.statements.map((s) => [`${Number(s.month.slice(5))}월`, n(s.gross), String(Math.round(s.manDays * 100) / 100), n(s.people)]);

  const withTotal = (head: string[], rows: string[][], sums: number[]) => [head, ...rows, totalRow(head, rows, sums)];
  // 공수는 소수(52.5)라 정수로 자르지 않고 더한다
  const stTotal = withTotal(stHead, stRows, [1]);
  stTotal[stTotal.length - 1][2] = String(Math.round(col(stRows, 2) * 100) / 100);
  const siteSheet = [siteHead, ...siteRows, siteTotal];
  const billSheet = withTotal(billHead, billRows, [4, 5, 6]);
  const paySheet = withTotal(payHead, payRows, [3, 4]);
  const clientSheet = withTotal(clientHead, clientRows, [1, 2, 3, 4]);
  const monthSheet = withTotal(monthHead, monthRows, [1, 2, 3, 4, 5]);
  const catSheet = withTotal(catHead, catRows, COST_CATEGORIES.map((_, i) => i + 1).concat(COST_CATEGORIES.length + 1));

  const billSum = col(billRows, 4);
  const paySum = col(payRows, 3);
  const catSum = col(catRows, COST_CATEGORIES.length + 1);
  const checks: WorkbookCheck[] = [
    { label: "기성: 기성 시트 = 화면", sheet: billSum, screen: r.totals.billed },
    { label: "기성: 현장별 = 기성 시트", sheet: col(siteRows, 12), screen: billSum },
    { label: "기성: 거래처별 = 기성 시트", sheet: col(clientRows, 2), screen: billSum },
    { label: "기성: 달마다 = 기성 시트", sheet: col(monthRows, 1), screen: billSum },
    { label: "입금: 입금 시트 = 화면", sheet: paySum, screen: r.totals.received },
    { label: "입금: 현장별 = 입금 시트", sheet: col(siteRows, 15), screen: paySum },
    { label: "입금: 달마다 = 입금 시트", sheet: col(monthRows, 2), screen: paySum },
    { label: "원가: 항목별 = 화면", sheet: catSum, screen: r.totals.cost },
    { label: "원가: 달마다 = 항목별", sheet: col(monthRows, 3), screen: catSum },
    { label: "기성 누계 = 앞 해까지 + 올해", sheet: col(siteRows, 13), screen: col(siteRows, 11) + billSum },
    { label: "부가세: 거래처별 = 기성 시트", sheet: col(clientRows, 3), screen: col(billRows, 5) },
  ].map((c) => ({ ...c, ok: Math.round(c.sheet) === Math.round(c.screen) }));
  const ok = checks.every((c) => c.ok);

  const g = r.gaps;
  const gapRows = [
    g.noData.length ? `기록이 없는 달: ${monthRanges(g.noData)} — 앱을 쓰기 전 달입니다. 그때 기성·입금·원가가 있었다면 이 파일의 한 해 합은 실제보다 적습니다.` : "",
    g.changed.length ? `마감·확인 뒤에 숫자가 바뀐 달: ${monthRanges(g.changed)} — 이 파일은 지금 숫자입니다. 무엇이 바뀌었는지는 ‘월 마감’ 화면에 있습니다.` : "",
    g.open.length ? `월 마감 전인 달: ${monthRanges(g.open)} — 숫자가 바뀔 수 있습니다.` : "",
    g.unconfirmed.length ? `마감했지만 대표 확인 전인 달: ${monthRanges(g.unconfirmed)}` : "",
    r.totals.pending.n ? `공무 확인 대기 원가 ${r.totals.pending.n}건 ${won(r.totals.pending.amount)}원 — 원가 합계에 넣지 않았습니다.` : "",
    g.contractEdited.length ? `${y}년이 지난 뒤 원 계약금액을 고친 현장: ${g.contractEdited.join(", ")} — ‘현장별’의 계약금액·남은 계약은 고친 뒤 금액입니다. ${y}년 말 계약서와 맞춰 보세요.` : "",
    g.noStatement.length ? `노무비 명세서를 아직 올리지 않은 달: ${monthRanges(g.noStatement)}` : "",
  ].filter(Boolean);
  const now = opts.now ?? new Date();
  const by = opts.by ? db.users.find((u) => u.id === opts.by)?.name : undefined;
  const info: string[][] = [
    ["항목", "내용"],
    ["자료", `${db.company.name} — ${y}년 한 해 정리`],
    ["기간", `${r.from} ~ ${r.to}${r.ended ? "" : " (진행 중인 해)"}`],
    ["만든 시각", `${fmtDateTime(now.toISOString())}${by ? ` · ${by}` : ""}`],
    ...(gapRows.length ? gapRows.map((t, i) => [i === 0 ? "먼저 볼 것" : "", t]) : [["먼저 볼 것", "앱에 등록된 현장 기준으로 빠진 달·확인 대기 원가 없음 (앱에 등록하지 않은 공사는 알 수 없습니다)"]]),
    ["숫자 대조", ok ? `이 파일의 합계 ${checks.length}개를 프로그램이 서로·화면 숫자와 맞춰 봤습니다 — 모두 같음. (통장·홈택스와 맞춘 것은 아닙니다)` : `서로 다른 숫자 ${checks.filter((c) => !c.ok).length}개 — 보내지 말고 개발 담당에게 알려 주세요: ${checks.filter((c) => !c.ok).map((c) => c.label).join(" · ")}`],
    ["", ""],
    ["금액 기준", "모든 금액은 공급가액(부가세 별도)입니다. 부가세 칸은 10%를 곱한 계산값이라 실제 세금계산서와 원 단위가 다를 수 있습니다."],
    ["날짜 기준", "기성은 청구일 · 입금은 입금일 · 원가는 발생일 기준입니다. 세금계산서 작성일이 청구일과 다른 해·달이면 그만큼 차이가 납니다."],
    ["실적신고에 쓸 때", "‘현장별’ 시트는 공사마다 계약금액·올해 기성·다음 해로 넘어가는 금액을 찾기 쉽게 모은 표이고, 협회 신고 서식이 아닙니다. 신고 항목·기간·증빙(기성실적증명, 매출처별 세금계산서 합계표 등)은 그해 협회 안내를 확인하세요."],
    ["", "‘거래처별’ 시트의 공급가액을 세무사 사무실의 매출처별 세금계산서 합계표와 맞춰 보고, 다르면 ‘기성’ 시트에서 빠진 회차나 청구일이 다른 건을 찾으세요."],
    ["", "발주처가 준 자재(관급·지급자재)를 기성에 넣어 두었다면 신고할 때 빼야 하는지 확인하세요 — 이 파일은 구분하지 않습니다."],
    ["지금 기준인 칸", "‘현장별’의 원 계약금액 · 준공(예정)일 · 상태는 이 파일을 만든 때의 값입니다."],
    ["관리용 숫자", "‘예상이익을 바꾼 금액’은 경영 관리용이고 장부 숫자가 아닙니다."],
    ["", ""],
    ["시트", "현장별 · 거래처별 · 달마다 · 기성 · 입금 · 원가 항목별 · 노무비 명세서"],
  ];

  const sheets: SheetSpec[] = [
    { name: "안내", rows: info, widths: [18, 110], header: true, wrap: true, typed: false },
    { name: "현장별", rows: siteSheet, widths: [34, 14, 24, 18, 14, 12, 12, 8, 15, 18, 20, 18, 15, 18, 20, 15, 16, 15, 18, 30], header: true, textCols: [0, 1, 2, 3, 4, 7, 19] },
    { name: "거래처별", rows: clientSheet, widths: [30, 10, 18, 18, 18], header: true, textCols: [0] },
    { name: "달마다", rows: monthSheet, widths: [8, 15, 15, 15, 20, 15, 14, 12], header: true, textCols: [0, 6, 7] },
    { name: "기성", rows: billSheet, widths: [12, 16, 24, 8, 16, 16, 16, 12], header: true, textCols: [1, 2, 3, 7] },
    { name: "입금", rows: paySheet, widths: [12, 16, 24, 22, 28, 24], header: true, textCols: [1, 2, 5] },
    { name: "원가 항목별", rows: catSheet, widths: [16, ...COST_CATEGORIES.map(() => 14), 16], header: true, textCols: [0] },
    { name: "노무비 명세서", rows: stRows.length ? stTotal : [stHead, ["올린 명세서 없음", "", "", ""]], widths: [16, 20, 10, 10], header: true, textCols: [0], decimalCols: [2] },
  ];
  const company = (db.company.name || "회사").replace(/[^\w가-힣]/g, "");
  return { sheets, checks, ok, expect: { billed: r.totals.billed, received: r.totals.received, cost: r.totals.cost, vat: col(billRows, 5) }, filename: `한해정리_${y}년${r.ended ? "" : `_${r.to}까지`}_${company}.xlsx` };
}

/** 실제로 쓴 엑셀 파일을 다시 읽어 합계가 화면과 같은지 */
export async function verifyYearFile(bytes: Uint8Array, w: YearWorkbook): Promise<WorkbookCheck[]> {
  const { readXlsx } = await import("./xlsx");
  const sheets = await readXlsx(bytes);
  const last = (name: string, c: number) => {
    const rows = sheets.find((x) => x.name === name)?.rows ?? [];
    return Number((rows[rows.length - 1] ?? [])[c] ?? NaN);
  };
  return [
    { label: "파일: 현장별 기성", sheet: last("현장별", 12), screen: w.expect.billed },
    { label: "파일: 거래처별 공급가액", sheet: last("거래처별", 2), screen: w.expect.billed },
    { label: "파일: 거래처별 부가세", sheet: last("거래처별", 3), screen: w.expect.vat },
    { label: "파일: 기성", sheet: last("기성", 4), screen: w.expect.billed },
    { label: "파일: 입금", sheet: last("입금", 3), screen: w.expect.received },
    { label: "파일: 달마다 원가", sheet: last("달마다", 3), screen: w.expect.cost },
    { label: "파일: 원가 항목별", sheet: last("원가 항목별", COST_CATEGORIES.length + 1), screen: w.expect.cost },
  ].map((c) => ({ ...c, ok: Number.isFinite(c.sheet) && Math.round(c.sheet) === Math.round(c.screen) }));
}

