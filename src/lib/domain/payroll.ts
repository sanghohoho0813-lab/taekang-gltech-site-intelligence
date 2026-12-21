/**
 * 일용노무비 지급명세서 읽기·검산·집계 (D-98) — 결정론적 계산, AI 아님
 *
 * 세무사 사무실 프로그램이 내보내는 ‘엑셀 2003 XML(.xls)’, 웹 표(.xls로 저장된 HTML), 엑셀(.xlsx)을 읽는다.
 * - 현장 시트(‘(00087)케이알_…’)마다 사람별 출역(1~31일)·공수·단가·지급액·공제·실수령액
 * - 사람 한 명이 두 줄(2행) 또는 한 줄(1행) — 머리글의 글자(‘공수계’, ‘지급계’ …)로 칸을 찾으므로 칸 위치가 바뀌어도 읽는다
 *
 * 개인정보: 이름·주민등록번호·계좌·주소·전화는 이 파일(브라우저 메모리) 밖으로 내보내지 않는다.
 * summarizePayroll()이 만드는 값에는 현장·날짜·직종·단가별 ‘집계’만 있다 — 서버에는 이것만 보낸다 (서버도 다시 거른다).
 * 같은 사람인지(여러 현장 근무·같은 날 겹침)는 이름+생년월일 앞자리로 메모리 안에서만 맞춰 보고 결과는 숫자(몇 명)로만 남긴다.
 *
 * 소득세·지방세·고용보험 검산은 ‘일반적인 계산과 같은지’ 참고로만 본다 — 세액 확정은 세무사 몫.
 * 화면·서버 어디서나 쓰는 순수 함수 (DOM 없음).
 */
import { decodeXml, readXlsx, sniffSpreadsheet } from "./xlsx";
import type { LaborStatementDraft, LaborStatementSite, PayCheck, PayDeductions } from "./types";

export class PayrollError extends Error {}

export const MAX_PAYROLL_BYTES = 8_000_000;
const MAX_SHEETS = 80;
const MAX_ROWS = 5_000;
const MAX_COLS = 120;

export interface Grid {
  name: string;
  rows: string[][];
  /** 수식 칸 ‘줄:칸’ — 세무 프로그램이 저장한 수식 값은 엑셀을 열 때 다시 계산되므로(저장값이 비었거나 옛 값) 검산에 쓰지 않는다 */
  formulas?: Set<string>;
}

// ───────────────────────── 파일 → 표 ─────────────────────────

/** 칸 수 한도 (시트·줄·칸을 모두 더해) — 손상되거나 일부러 부풀린 파일이 브라우저를 멈추지 않게 (D-103). 실제 명세서는 수만 칸 */
const MAX_CELLS = 2_000_000;

/** 주석 지우기 — 닫히지 않은 주석에서 처음부터 다시 훑지 않게 indexOf로 (D-103: 정규식으로는 부풀린 파일에서 몇 분씩 멈춤) */
function stripComments(t: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const a = t.indexOf("<!--", i);
    if (a < 0) return out + t.slice(i);
    const b = t.indexOf("-->", a + 4);
    if (b < 0) return out + t.slice(i);
    out += t.slice(i, a);
    i = b + 3;
  }
}

/**
 * 태그 묶음 하나씩 — [속성, 안쪽(스스로 닫히면 undefined)].
 * 닫는 태그가 없으면 거기서 멈춘다 (예전 정규식은 열린 태그마다 파일 끝까지 다시 훑어 깨진 파일에서 멈췄다 · D-103)
 */
function* elements(t: string, tag: string, flags = "g"): Generator<[string, string | undefined]> {
  const open = new RegExp(`<${tag}\\b([^>]*?)(/?)>`, flags);
  const close = new RegExp(`</${tag}>`, flags);
  for (let m = open.exec(t); m; m = open.exec(t)) {
    if (m[2] === "/") {
      yield [m[1], undefined];
      continue;
    }
    close.lastIndex = open.lastIndex;
    const c = close.exec(t);
    if (!c) return;
    yield [m[1], t.slice(open.lastIndex, c.index)];
    open.lastIndex = close.lastIndex;
  }
}

/** 엑셀 2003 XML(SpreadsheetML) — 정규식으로 시트·행·칸만 (주석 안 ‘--’ 같은 깨진 XML도 읽게) */
export function readSpreadsheetMl(text: string): Grid[] {
  const t = stripComments(text);
  const out: Grid[] = [];
  let cells = 0;
  const tooMany = () => new PayrollError("파일 칸이 너무 많습니다 — 세무사 사무실에서 받은 노무비 명세서가 맞는지 확인해 주세요.");
  for (const [wsAttrs, wsBody] of elements(t, "(?:ss:)?Worksheet")) {
    if (out.length >= MAX_SHEETS) throw new PayrollError(`시트가 너무 많습니다 (${MAX_SHEETS}개까지).`);
    const name = decodeXml(/ss:Name\s*=\s*"([^"]*)"/.exec(wsAttrs)?.[1] ?? `시트${out.length + 1}`);
    const rows: string[][] = [];
    const formulas = new Set<string>();
    for (const [rowAttrs, rowBody] of elements(wsBody ?? "", "(?:ss:)?Row")) {
      const ri = /ss:Index\s*=\s*"(\d+)"/.exec(rowAttrs);
      if (ri) {
        const target = Number(ri[1]) - 1;
        if (target > MAX_ROWS) throw new PayrollError("시트 줄이 너무 많습니다.");
        while (rows.length < target) rows.push([]);
      }
      const row: string[] = [];
      for (const [cellAttrs, cellBody] of elements(rowBody ?? "", "(?:ss:)?Cell")) {
        const ci = /ss:Index\s*=\s*"(\d+)"/.exec(cellAttrs);
        if (ci) while (row.length < Number(ci[1]) - 1 && row.length < MAX_COLS) row.push("");
        if (/ss:Formula\s*=/.test(cellAttrs)) formulas.add(`${rows.length}:${row.length}`);
        const dm = /<(?:ss:)?Data\b[^>]*>([\s\S]*?)<\/(?:ss:)?Data>/.exec(cellBody ?? "");
        row.push(dm ? decodeXml(dm[1].replace(/<[^>]+>/g, "")).trim() : "");
        const ma = /ss:MergeAcross\s*=\s*"(\d+)"/.exec(cellAttrs);
        if (ma) for (let k = 0; k < Number(ma[1]) && row.length < MAX_COLS; k++) row.push("");
        if (row.length > MAX_COLS) break;
      }
      rows.push(row.slice(0, MAX_COLS));
      cells += Math.min(row.length, MAX_COLS);
      if (cells > MAX_CELLS) throw tooMany();
      if (rows.length > MAX_ROWS) throw new PayrollError("시트 줄이 너무 많습니다.");
    }
    out.push({ name, rows, formulas });
  }
  return out;
}

/** 웹 표(HTML <table>)로 저장된 .xls — colspan·rowspan을 펴서 읽는다 */
export function readHtmlTables(text: string): Grid[] {
  const out: Grid[] = [];
  const t = stripComments(text);
  let cells = 0;
  for (const [, tableBody] of elements(t, "table", "gi")) {
    if (out.length >= MAX_SHEETS) break;
    const rows: string[][] = [];
    // 위 줄에서 rowspan으로 내려오는 칸: 칸 번호 → 남은 줄 수·값
    const spans = new Map<number, { left: number; value: string }>();
    for (const [, trBody] of elements(tableBody ?? "", "tr", "gi")) {
      const row: string[] = [];
      const fill = () => {
        for (let sp = spans.get(row.length); sp && sp.left > 0 && row.length < MAX_COLS; sp = spans.get(row.length)) {
          row.push(sp.value);
          sp.left--;
        }
      };
      for (const [tdAttrs, tdBody] of elements(trBody ?? "", "t[dh]", "gi")) {
        fill();
        if (row.length >= MAX_COLS) break;
        const v = decodeXml((tdBody ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ")).trim();
        const cs = Math.max(1, Math.min(MAX_COLS, Number(/colspan\s*=\s*"?(\d+)/i.exec(tdAttrs)?.[1] ?? 1)));
        const rs = Math.max(1, Math.min(MAX_ROWS, Number(/rowspan\s*=\s*"?(\d+)/i.exec(tdAttrs)?.[1] ?? 1)));
        for (let k = 0; k < cs && row.length < MAX_COLS; k++) {
          if (rs > 1) spans.set(row.length, { left: rs - 1, value: k === 0 ? v : "" });
          row.push(k === 0 ? v : "");
        }
      }
      // 줄 끝 뒤쪽에 남은 rowspan 칸
      const tail = [...spans.entries()].filter(([c, sp]) => c >= row.length && sp.left > 0).sort((a, b) => a[0] - b[0]);
      for (const [c, sp] of tail) {
        while (row.length < c) row.push("");
        row.push(sp.value);
        sp.left--;
      }
      rows.push(row.slice(0, MAX_COLS));
      cells += Math.min(row.length, MAX_COLS);
      if (cells > MAX_CELLS) throw new PayrollError("파일 칸이 너무 많습니다 — 세무사 사무실에서 받은 노무비 명세서가 맞는지 확인해 주세요.");
      if (rows.length > MAX_ROWS) throw new PayrollError("표 줄이 너무 많습니다.");
    }
    out.push({ name: `표${out.length + 1}`, rows });
  }
  return out;
}

function decodeText(b: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(b.subarray(0, 300));
  const enc = /encoding\s*=\s*["']([\w-]+)["']/i.exec(head)?.[1] ?? /charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(enc.toLowerCase() === "ks_c_5601-1987" ? "euc-kr" : enc, { fatal: false }).decode(b);
  } catch {
    return new TextDecoder("utf-8").decode(b);
  }
}

const PASSWORD_HELP = "암호가 걸린 파일입니다. 엑셀에서 암호를 넣어 연 뒤 ‘파일 → 정보 → 통합 문서 보호 → 암호 설정’에서 암호 칸을 비우고 저장해 올려 주세요. (암호는 이 화면에 넣지 않습니다)";

/** 바이트 안에 UTF-16LE 글자가 있는지 (OLE 파일 목록의 스트림 이름) */
function hasUtf16(b: Uint8Array, word: string): boolean {
  const pat = new Uint8Array(word.length * 2);
  for (let i = 0; i < word.length; i++) pat[i * 2] = word.charCodeAt(i);
  outer: for (let i = b.indexOf(pat[0]); i >= 0 && i <= b.length - pat.length; i = b.indexOf(pat[0], i + 1)) {
    for (let k = 1; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer;
    return true;
  }
  return false;
}

/** 파일 내용으로 종류를 보고 표로 바꾼다 (확장자는 믿지 않음 — 세무 프로그램은 XML·HTML도 .xls로 저장한다) */
export async function readPayrollFile(input: ArrayBuffer | Uint8Array): Promise<Grid[]> {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (b.length > MAX_PAYROLL_BYTES) throw new PayrollError("파일이 너무 큽니다 (8MB 이하).");
  const kind = sniffSpreadsheet(b);
  if (kind === "xlsx") return (await readXlsx(b)).map((s) => ({ name: s.name, rows: s.rows }));
  if (kind === "legacy") {
    // 암호 건 엑셀은 .xlsx도 이 모양(OLE)이다 — ‘.xlsx로 저장’ 안내를 따르면 암호가 그대로라 같은 오류가 반복됐다 (D-103)
    if (hasUtf16(b, "EncryptedPackage") || hasUtf16(b, "EncryptionInfo"))
      throw new PayrollError(PASSWORD_HELP);
    throw new PayrollError(`예전 엑셀 형식(.xls · 이진 파일)이라 바로 읽지 못합니다. 엑셀에서 열어 ‘다른 이름으로 저장 → Excel 통합 문서(.xlsx)’로 저장해 올려 주세요. 열 때 암호를 물었다면: ${PASSWORD_HELP}`);
  }
  const text = decodeText(b);
  if (/<(?:ss:)?Workbook\b/.test(text) || /urn:schemas-microsoft-com:office:spreadsheet/.test(text)) {
    const g = readSpreadsheetMl(text);
    if (g.length) return g;
  }
  if (/<table\b/i.test(text)) {
    const g = readHtmlTables(text);
    if (g.length) return g;
  }
  throw new PayrollError("노무비 명세서 파일이 아닙니다. 세무사 사무실에서 받은 명세서(.xls·.xlsx)를 그대로 올려 주세요.");
}

// ───────────────────────── 표 → 명세 ─────────────────────────

/** 메모리 안에서만 쓰는 한 줄 (사람 × 현장) — 서버로 보내지 않는다 */
export interface PayRow {
  sheet: string;
  /** 엑셀 줄 번호 (1부터) */
  line: number;
  no: string;
  job: string;
  /** 같은 사람 맞추기용 (이름+생년월일 앞자리) — 메모리 안에서만 */
  person: string;
  /** 주민번호 앞자리로 본 나이 (없으면 null) */
  age: number | null;
  /** days[0] = 1일 … days[30] = 31일 (공수: 1, 0.5 …) */
  days: number[];
  manDays: number;
  dayCount: number;
  rate: number;
  taxable: number;
  nontax: number;
  gross: number;
  incomeTax: number;
  localTax: number;
  employment: number;
  pension: number;
  health: number;
  care: number;
  other: number;
  deductTotal: number;
  net: number;
  /** 머리글에 칸이 있었는지 */
  has: Partial<Record<Field, boolean>>;
}

export interface PaySheet {
  name: string;
  kind: "site" | "total";
  code: string;
  siteName: string;
  client: string;
  rows: PayRow[];
  /** 시트의 소계 줄 (있으면) */
  subtotal?: { gross: number; manDays: number; net: number };
}

export interface ParsedPayroll {
  month: string;
  from: string;
  to: string;
  company: string;
  /** 기간(시작·끝 날짜)이 파일에 적혀 있었는지 — 없으면 from·to는 달에서 만든 값 (D-103) */
  periodInFile?: boolean;
  /** 제목의 달 (‘2026년 11월’) — 기간과 다르면 검산에서 알린다 (D-103) */
  titleMonth?: string;
  sheets: PaySheet[];
  /** 시트를 읽지 못한 이유 (머리글 없음 등) — 시트 이름만 */
  skipped: string[];
}

type Field =
  | "no" | "job" | "name" | "rrn" | "rate" | "manDays" | "dayCount" | "taxable" | "nontax" | "gross"
  | "incomeTax" | "localTax" | "employment" | "pension" | "health" | "care" | "other" | "deductTotal" | "net";

const LABELS: Record<Field, string[]> = {
  no: ["no", "번호", "순번", "no."],
  job: ["직종", "공종", "직종명"],
  name: ["성명", "이름", "근로자명"],
  rrn: ["주민등록번호", "주민번호", "생년월일"],
  rate: ["노임단가", "단가", "일당", "노임", "일급"],
  manDays: ["공수계", "총공수", "출역공수", "공수"],
  dayCount: ["일수계", "출역일수", "근로일수", "일수"],
  taxable: ["과세소득", "과세"],
  nontax: ["비과세소득", "비과세"],
  gross: ["지급계", "지급합계", "노무비계", "총지급액", "지급총액", "지급액"],
  incomeTax: ["소득세"],
  localTax: ["지방소득세", "지방세", "주민세"],
  employment: ["고용보험"],
  pension: ["국민연금"],
  health: ["건강보험"],
  care: ["요양보험", "장기요양보험", "노인장기요양보험", "장기요양"],
  other: ["기타공제", "기타"],
  deductTotal: ["공제합계", "공제계", "합계"],
  net: ["실수령액", "차인지급액", "실지급액", "실수령"],
};

export const normLabel = (s: string) => (s ?? "").replace(/[\s()（）]/g, "").toLowerCase();

/** 숫자 칸 — 쉼표·‘원’·공백을 빼고 읽는다. 못 읽으면 0 */
export function num(s: string | undefined): number {
  const v = Number((s ?? "").replace(/[,\s원]/g, ""));
  return Number.isFinite(v) ? v : 0;
}
const isNo = (s: string | undefined) => /^\d{1,4}(\.0+)?$/.test((s ?? "").trim());
const r1 = (n: number) => Math.round(n * 10) / 10;

/** 주민번호 앞 7자리로 나이 (그 달 말일 기준) — 뒷자리는 보지 않는다 */
export function ageFrom(rrn: string, asOf: string): number | null {
  const m = /^(\d{2})(\d{2})(\d{2})\s*-?\s*(\d)/.exec((rrn ?? "").trim());
  if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return null;
  const g = Number(m[4]);
  const century = g === 9 || g === 0 ? 1800 : g === 3 || g === 4 || g === 7 || g === 8 ? 2000 : 1900;
  const y = century + Number(m[1]);
  const [ay, am, ad] = asOf.split("-").map(Number);
  let age = ay - y;
  if (am < Number(m[2]) || (am === Number(m[2]) && ad < Number(m[3]))) age--;
  return age >= 0 && age < 120 ? age : null;
}

const DATE_RE = /(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/;
const pad = (n: number) => String(n).padStart(2, "0");
function isoOf(s: string): string | null {
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
/** 그 달 d일의 요일 (0=일 … 6=토) */
export function weekdayOf(month: string, d: number): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** 현장명 칸 ‘(00087)케이알/의왕월암1A 금속공사’ → 번호·발주처·이름 */
export function splitSiteTitle(raw: string): { code: string; client: string; name: string } {
  const s = (raw ?? "").trim();
  const m = /^[([]\s*(\d{1,8})\s*[)\]]\s*(.*)$/.exec(s);
  const code = m ? m[1] : "";
  const rest = (m ? m[2] : s).trim().replace(/^[/_\s]+/, "");
  const slash = rest.search(/[/_]/);
  if (slash > 0 && slash < rest.length - 1) return { code, client: rest.slice(0, slash).trim(), name: rest.slice(slash + 1).trim() };
  return { code, client: "", name: rest };
}

function findHeader(rows: string[][]): number {
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const cells = (rows[r] ?? []).map(normLabel);
    if (cells.some((c) => LABELS.no.includes(c)) && cells.some((c) => LABELS.name.includes(c))) return r;
  }
  return -1;
}

const TOP_LABELS = ["상호", "회사명", "사업장명", "기간", "현장명", "현장", "고용관리책임자", "성명", "주민등록번호", "작성일", "대표자"];
/** 머리글 위쪽에서 ‘라벨’ 오른쪽 칸 값 (예: 상호 → 태강지엘텍(주), 현장명 → (00087)…) — 다른 라벨이 나오면 그 라벨은 값이 비어 있는 것 */
function valueAfter(rows: string[][], upto: number, labels: string[]): string {
  for (let r = 0; r < upto; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++)
      if (labels.includes(normLabel(row[c]))) {
        for (let k = c + 1; k < Math.min(row.length, c + 14); k++) {
          const v = (row[k] ?? "").trim();
          if (!v) continue;
          if (TOP_LABELS.includes(normLabel(v))) break;
          return v;
        }
      }
  }
  return "";
}

function parseSheet(g: Grid, period: { from: string }): { sheet: PaySheet | null; month?: string; from?: string; to?: string; company?: string } {
  const rows = g.rows;
  const hr = findHeader(rows);
  if (hr < 0) return { sheet: null };
  // 첫 데이터 줄 = 번호 칸이 숫자이고 이름 칸이 비지 않은 줄
  const head = rows[hr].map(normLabel);
  const noCol = head.findIndex((c) => LABELS.no.includes(c));
  const nameCol = head.findIndex((c) => LABELS.name.includes(c));
  let first = -1;
  for (let r = hr + 1; r < Math.min(rows.length, hr + 8); r++) {
    if (isNo(rows[r]?.[noCol]) && (rows[r]?.[nameCol] ?? "").trim()) {
      first = r;
      break;
    }
  }
  const headerEnd = first >= 0 ? first : Math.min(rows.length, hr + 3);
  // 날짜 칸 (1~31) — 머리글 줄들에서만
  const dayAt = new Map<number, { row: number; col: number }>();
  const dayRows = new Set<number>();
  for (let r = hr; r < headerEnd; r++)
    (rows[r] ?? []).forEach((v, c) => {
      const t = (v ?? "").trim();
      if (/^\d{1,2}$/.test(t) && c !== noCol) {
        const d = Number(t);
        if (d >= 1 && d <= 31 && !dayAt.has(d)) {
          dayAt.set(d, { row: r, col: c });
          dayRows.add(r);
        }
      }
    });
  const stride = dayRows.size >= 2 ? 2 : 1;
  const lastHead = headerEnd - 1;
  const offOf = (r: number) => (stride === 2 && r === lastHead && r > hr ? 1 : 0);
  // 라벨 → (줄 차이, 칸)
  const at: Partial<Record<Field, { off: number; col: number }>> = {};
  for (const f of Object.keys(LABELS) as Field[]) {
    for (const cand of LABELS[f]) {
      let hit: { off: number; col: number } | undefined;
      for (let r = hr; r < headerEnd && !hit; r++) {
        const c = (rows[r] ?? []).findIndex((v) => normLabel(v) === cand);
        if (c >= 0) hit = { off: offOf(r), col: c };
      }
      if (hit) {
        at[f] = hit;
        break;
      }
    }
  }
  // ‘합계’는 공제 합계일 때만 (지급액 쪽 합계와 헷갈리지 않게 — 공제 칸들 오른쪽이어야)
  if (at.deductTotal && at.incomeTax && at.deductTotal.col < at.incomeTax.col) delete at.deductTotal;
  const dayOff = new Map<number, { off: number; col: number }>();
  for (const [d, p] of dayAt) dayOff.set(d, { off: stride === 2 ? (p.row === Math.max(...dayRows) ? 1 : 0) : 0, col: p.col });

  // 기간·달·상호·현장
  const topText = rows.slice(0, hr).flat().join(" ");
  const dates = rows.slice(0, hr).flat().map((v) => isoOf(v ?? "")).filter((x): x is string => !!x);
  const titleM = /(\d{4})\s*년\s*(\d{1,2})\s*월/.exec(topText);
  const month = titleM ? `${titleM[1]}-${pad(Number(titleM[2]))}` : dates[0]?.slice(0, 7);
  const company = valueAfter(rows, hr, ["상호", "회사명", "사업장명"]);
  const siteCell = valueAfter(rows, hr, ["현장명", "현장"]);
  const sheetTitle = splitSiteTitle(g.name);
  const cellTitle = splitSiteTitle(siteCell);
  const isTotal = /^전\s*체/.test(g.name.trim()) || normLabel(siteCell) === "전체" || /^(합계|총괄)/.test(g.name.trim());
  const code = cellTitle.code || sheetTitle.code;
  const siteName = (cellTitle.code || !sheetTitle.code ? cellTitle.name : "") || sheetTitle.name || g.name;
  const client = cellTitle.code ? cellTitle.client : sheetTitle.client;

  const asOf = period.from || (dates[1] ?? dates[0] ?? "");
  const get = (r: number, f: Field) => {
    const p = at[f];
    return p ? (rows[r + p.off]?.[p.col] ?? "") : "";
  };
  const out: PayRow[] = [];
  let subtotal: PaySheet["subtotal"];
  const start = first >= 0 ? first : headerEnd;
  for (let r = start; r < rows.length; ) {
    const row = rows[r] ?? [];
    if (isNo(row[noCol]) && (row[nameCol] ?? "").trim()) {
      const days: number[] = Array(31).fill(0);
      for (const [d, p] of dayOff) days[d - 1] = num(rows[r + p.off]?.[p.col]);
      const name = get(r, "name").trim();
      const rrn = get(r, "rrn").replace(/\s/g, "");
      const has: PayRow["has"] = {};
      for (const f of Object.keys(at) as Field[]) has[f] = true;
      const sumDays = r1(days.reduce((a, v) => a + v, 0));
      const pr: PayRow = {
        sheet: g.name,
        line: r + 1,
        no: String(Math.round(num(row[noCol]))),
        job: get(r, "job").trim().slice(0, 30),
        person: `${normLabel(name)}|${rrn.replace(/-/g, "").slice(0, 7)}`,
        age: ageFrom(rrn, asOf || (month ? `${month}-01` : "")),
        days,
        manDays: at.manDays ? num(get(r, "manDays")) : sumDays,
        dayCount: at.dayCount ? num(get(r, "dayCount")) : days.filter((v) => v > 0).length,
        rate: num(get(r, "rate")),
        taxable: num(get(r, "taxable")),
        nontax: num(get(r, "nontax")),
        gross: num(get(r, "gross")),
        incomeTax: num(get(r, "incomeTax")),
        localTax: num(get(r, "localTax")),
        employment: num(get(r, "employment")),
        pension: num(get(r, "pension")),
        health: num(get(r, "health")),
        care: num(get(r, "care")),
        other: num(get(r, "other")),
        deductTotal: 0,
        net: num(get(r, "net")),
        has,
      };
      if (!at.gross && at.taxable) pr.gross = pr.taxable + pr.nontax;
      const parts = pr.incomeTax + pr.localTax + pr.employment + pr.pension + pr.health + pr.care + pr.other;
      // 공제 합계 칸이 수식이라 값이 비어 있으면 항목 합으로 (세무 프로그램 명세서는 대개 이렇다)
      const rawTotal = get(r, "deductTotal").trim();
      pr.has.deductTotal = !!rawTotal;
      pr.deductTotal = rawTotal ? num(rawTotal) : parts;
      const rawNet = get(r, "net").trim();
      pr.has.net = !!rawNet;
      out.push(pr);
      r += stride;
      continue;
    }
    const lead = normLabel(row.slice(0, Math.max(noCol, nameCol) + 2).join(""));
    if (/(소계|합계|총계|누계)/.test(lead) && !isNo(row[noCol])) {
      // 소계가 수식이면 저장된 값이 옛 값일 수 있어(엑셀을 열면 다시 계산) 검산에 쓰지 않는다
      const gp = at.gross;
      const formula = !!gp && !!g.formulas?.has(`${r + gp.off}:${gp.col}`);
      if (!formula) subtotal = { gross: num(get(r, "gross")) || num(get(r, "taxable")) + num(get(r, "nontax")), manDays: num(get(r, "manDays")), net: num(get(r, "net")) };
      r += stride;
      continue;
    }
    r++;
  }
  return {
    sheet: { name: g.name, kind: isTotal ? "total" : "site", code, siteName, client, rows: out, subtotal },
    month,
    from: dates[0],
    to: dates[1],
    company,
  };
}

/** 표 묶음 → 명세 (현장 시트 · 전체 시트). 읽을 시트가 없으면 오류 */
export function parsePayroll(grids: Grid[]): ParsedPayroll {
  let month = "";
  let from = "";
  let to = "";
  let company = "";
  const sheets: PaySheet[] = [];
  const skipped: string[] = [];
  // 기간을 먼저 (나이 계산 기준) — 첫 시트 머리글에서
  for (const g of grids) {
    const hr = findHeader(g.rows);
    if (hr < 0) continue;
    const ds = g.rows.slice(0, hr).flat().map((v) => isoOf(v ?? "")).filter((x): x is string => !!x);
    if (ds.length) {
      from = ds[0];
      to = ds[1] ?? "";
      break;
    }
  }
  for (const g of grids) {
    const p = parseSheet(g, { from: to || from });
    if (!p.sheet) {
      if (g.rows.some((r) => r.some((c) => (c ?? "").trim()))) skipped.push(g.name);
      continue;
    }
    if (!p.sheet.rows.length && !p.sheet.subtotal) {
      skipped.push(g.name);
      continue;
    }
    sheets.push(p.sheet);
    month ||= p.month ?? "";
    company ||= p.company ?? "";
  }
  if (!sheets.length) throw new PayrollError("명세서에서 사람별 줄을 찾지 못했습니다. 머리글에 ‘NO’·‘성명’ 칸이 있는 노무비 지급명세서인지 확인해 주세요.");
  // 현장 시트가 하나도 없고 전체 시트만 있으면, 전체 시트를 한 현장처럼 쓴다 (사람이 현장을 고르게)
  if (!sheets.some((s) => s.kind === "site")) {
    const t = sheets.find((s) => s.kind === "total")!;
    t.kind = "site";
  }
  // 기간 = 머리글 위의 시작·끝 날짜가 한 달 안에 있을 때만 (작성일 하나만 있는 파일은 기간으로 보지 않음).
  // 제목의 달과 기간의 달이 다르면 검산이 알리고, 화면은 기간과 다른 달로는 올리지 못하게 한다 (D-103)
  const periodInFile = !!from && !!to && from <= to && from.slice(0, 7) === to.slice(0, 7);
  const titleMonth = month;
  if (!month && from) month = from.slice(0, 7);
  // 기간이 아닌 날짜(작성일 등)는 나이 계산에만 쓰고, 명세서 기간은 달 전체로 둔다
  if (!periodInFile && month) {
    from = `${month}-01`;
    to = `${month}-${pad(daysInMonth(month))}`;
  }
  return { month, from, to, company, sheets, skipped, periodInFile, ...(titleMonth ? { titleMonth } : {}) };
}

// ───────────────────────── 검산 ─────────────────────────

/** 일용근로소득 소득세 — 하루 (일당 − 15만 원) × 6% × (1 − 55%) = 2.7%, 10원 미만 버림, 1,000원 미만이면 걷지 않음 */
export function dailyIncomeTax(dayPay: number): number {
  const t = Math.floor((Math.max(0, dayPay - 150_000) * 0.027) / 10) * 10;
  return t < 1_000 ? 0 : t;
}
/** 한 달 묶음으로 계산하는 프로그램 방식 — (지급액 − 15만 원 × 일수) × 2.7% */
export function monthIncomeTax(gross: number, dayCount: number): number {
  const t = Math.floor((Math.max(0, gross - 150_000 * dayCount) * 0.027) / 10) * 10;
  return t < 1_000 ? 0 : t;
}
const floor10 = (n: number) => Math.floor(n / 10) * 10;

const where = (rows: PayRow[], max = 4) => {
  const short = (s: string) => splitSiteTitle(s).name.slice(0, 14);
  const parts = rows.slice(0, max).map((r) => `${short(r.sheet)} NO ${r.no}`);
  return parts.join(", ") + (rows.length > max ? ` 외 ${rows.length - max}줄` : "");
};

export function checkPayroll(p: ParsedPayroll): PayCheck[] {
  const site = p.sheets.filter((s) => s.kind === "site");
  const total = p.sheets.filter((s) => s.kind === "total");
  const rows = site.flatMap((s) => s.rows);
  const out: PayCheck[] = [];
  const add = (key: string, bad: PayRow[], okText: string, badText: string, level: PayCheck["level"] = "warn") =>
    out.push(bad.length ? { key, level, label: badText.replace("{n}", String(bad.length)), detail: where(bad) } : { key, level: "ok", label: okText });

  // 제목의 달과 기간이 다름 (D-103) — 기간을 따랐지만 어느 달 명세서인지 사람이 확인해야 한다 (맞을 때는 따로 적지 않음)
  if (p.titleMonth && p.periodInFile && p.from.slice(0, 7) !== p.titleMonth)
    out.push({ key: "period", level: "warn", label: `제목은 ${Number(p.titleMonth.slice(5))}월, 명세서 기간은 ${Number(p.from.slice(5, 7))}월로 서로 다릅니다`, detail: "세무사 사무실에 어느 달 명세서인지 확인한 뒤, 기간과 같은 달로 골라 올려 주세요" });
  const hasDays = rows.some((r) => r.days.some((v) => v > 0));
  if (hasDays) add("mandays", rows.filter((r) => Math.abs(r1(r.days.reduce((a, v) => a + v, 0)) - r.manDays) > 0.01), "날짜별 출역 합 = 공수계 (모든 줄)", "날짜별 출역 합과 공수계가 다른 줄 {n}개");
  const rated = rows.filter((r) => r.rate > 0);
  if (rated.length) add("gross", rated.filter((r) => Math.abs(Math.round(r.manDays * r.rate) - r.gross) > 9), "공수 × 노임단가 = 지급액 (모든 줄)", "공수 × 단가와 지급액이 다른 줄 {n}개");
  add("net", rows.filter((r) => r.has.net && Math.abs(r.gross - r.deductTotal - r.net) > 1), "지급액 − 공제 = 실수령액 (모든 줄)", "지급액 − 공제와 실수령액이 다른 줄 {n}개");
  add("deduct", rows.filter((r) => r.has.deductTotal && Math.abs(r.incomeTax + r.localTax + r.employment + r.pension + r.health + r.care + r.other - r.deductTotal) > 1), "공제 항목 합 = 공제 합계 (모든 줄)", "공제 항목 합과 공제 합계가 다른 줄 {n}개");
  const subBad = site.filter((s) => s.subtotal && s.subtotal.gross > 0 && Math.abs(s.subtotal.gross - s.rows.reduce((a, r) => a + r.gross, 0)) > 9);
  if (site.some((s) => s.subtotal))
    out.push(subBad.length ? { key: "subtotal", level: "warn", label: `시트 소계와 줄 합이 다른 현장 ${subBad.length}곳`, detail: subBad.map((s) => s.siteName).join(", ") } : { key: "subtotal", level: "ok", label: "현장별 소계 = 줄 합 (모든 현장)" });
  if (total.length) {
    const t = total[0];
    const tg = t.rows.reduce((a, r) => a + r.gross, 0) || t.subtotal?.gross || 0;
    const sg = rows.reduce((a, r) => a + r.gross, 0);
    const tm = r1(t.rows.reduce((a, r) => a + r.manDays, 0));
    const sm = r1(rows.reduce((a, r) => a + r.manDays, 0));
    const same = Math.abs(tg - sg) <= 9 && (tm === 0 || Math.abs(tm - sm) < 0.05);
    out.push(same ? { key: "total", level: "ok", label: "현장 시트 합 = ‘전체’ 시트 (지급액·공수)" } : { key: "total", level: "warn", label: "현장 시트 합과 ‘전체’ 시트가 다릅니다", detail: `현장 합 ${sg.toLocaleString("ko-KR")}원 · ${sm}공수 / 전체 ${tg.toLocaleString("ko-KR")}원 · ${tm}공수` });
  }
  // 같은 사람이 같은 날 여러 현장 (합이 1공수 넘음)
  const byPerson = new Map<string, PayRow[]>();
  for (const r of rows) byPerson.set(r.person, [...(byPerson.get(r.person) ?? []), r]);
  const overlap: PayRow[] = [];
  for (const list of byPerson.values()) {
    if (list.length < 2) continue;
    for (let d = 0; d < 31; d++) if (list.reduce((a, r) => a + r.days[d], 0) > 1.001) overlap.push(list.find((r) => r.days[d] > 0)!);
  }
  if (hasDays) add("sameday", [...new Set(overlap)], "같은 사람이 같은 날 두 현장에 1공수 넘게 잡힌 곳 없음", "같은 사람이 같은 날 두 현장 합 1공수를 넘긴 곳 {n}건");
  // 세금·보험 (참고)
  const taxed = rows.filter((r) => r.has.incomeTax && r.gross > 0);
  if (taxed.length) {
    const taxOk = (r: PayRow) => {
      const perDay = r.days.reduce((a, v) => a + (v > 0 ? dailyIncomeTax(Math.round(r.rate * v)) : 0), 0);
      return Math.abs(r.incomeTax - monthIncomeTax(r.gross, r.dayCount)) <= 10 || (r.rate > 0 && Math.abs(r.incomeTax - perDay) <= 10);
    };
    add("tax", taxed.filter((r) => !taxOk(r)), "소득세가 일반 계산(일당 15만 원 공제 × 2.7%)과 같음", "소득세가 일반 계산과 다른 줄 {n}개 — 세무사 확인", "info");
    // 지방소득세 — 소득세 합계의 10%, 또는 하루치 소득세의 10%를 날마다 10원 미만 버림해 더한 값 (세무 프로그램마다 다름)
    const localOk = (r: PayRow) =>
      Math.abs(r.localTax - floor10(r.incomeTax * 0.1)) <= 10 ||
      (r.rate > 0 && Math.abs(r.localTax - r.days.reduce((a, v) => a + (v > 0 ? floor10(dailyIncomeTax(Math.round(r.rate * v)) * 0.1) : 0), 0)) <= 10);
    add("localtax", taxed.filter((r) => r.has.localTax && !localOk(r)), "지방소득세 = 소득세의 10%", "지방소득세가 소득세의 10%와 다른 줄 {n}개 — 세무사 확인", "info");
  }
  const emp = rows.filter((r) => r.has.employment && r.gross > 0);
  if (emp.length) add("employment", emp.filter((r) => r.employment > 0 && Math.abs(r.employment - floor10((r.taxable || r.gross) * 0.009)) > 10), "고용보험 = 과세소득의 0.9%", "고용보험이 0.9%와 다른 줄 {n}개 — 세무사 확인", "info");
  return out;
}

// ───────────────────────── 집계 (서버로 보내는 값) ─────────────────────────

const sumBy = (rows: PayRow[], f: (r: PayRow) => number) => rows.reduce((a, r) => a + f(r), 0);

function deductionsOf(rows: PayRow[]): PayDeductions {
  return {
    incomeTax: sumBy(rows, (r) => r.incomeTax),
    localTax: sumBy(rows, (r) => r.localTax),
    employment: sumBy(rows, (r) => r.employment),
    pension: sumBy(rows, (r) => r.pension),
    health: sumBy(rows, (r) => r.health),
    care: sumBy(rows, (r) => r.care),
    other: sumBy(rows, (r) => r.other),
    total: sumBy(rows, (r) => r.deductTotal),
  };
}

function siteSummary(s: PaySheet, month: string): LaborStatementSite {
  const rows = s.rows;
  const nDays = month ? daysInMonth(month) : 31;
  const days: LaborStatementSite["days"] = [];
  let weekend = 0;
  let sunday = 0;
  for (let d = 1; d <= nDays; d++) {
    const on = rows.filter((r) => r.days[d - 1] > 0);
    const md = r1(sumBy(on, (r) => r.days[d - 1]));
    if (on.length) days.push({ d, people: new Set(on.map((r) => r.person)).size, manDays: md });
    if (month) {
      const w = weekdayOf(month, d);
      if (w === 0 || w === 6) weekend += md;
      if (w === 0) sunday += md;
    }
  }
  const group = <K extends string | number>(key: (r: PayRow) => K) => {
    const m = new Map<K, PayRow[]>();
    for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return m;
  };
  const jobs = [...group((r) => r.job || "").entries()]
    .map(([job, rs]) => ({ job, people: new Set(rs.map((r) => r.person)).size, manDays: r1(sumBy(rs, (r) => r.manDays)), gross: sumBy(rs, (r) => r.gross) }))
    .sort((a, b) => b.manDays - a.manDays)
    .slice(0, 30);
  const rates = [...group((r) => r.rate).entries()]
    .filter(([rate]) => rate > 0)
    .map(([rate, rs]) => ({ rate, people: new Set(rs.map((r) => r.person)).size, manDays: r1(sumBy(rs, (r) => r.manDays)) }))
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 30);
  return {
    code: s.code.slice(0, 12),
    name: s.siteName.slice(0, 60),
    client: s.client.slice(0, 40),
    rows: rows.length,
    people: new Set(rows.map((r) => r.person)).size,
    manDays: r1(sumBy(rows, (r) => r.manDays)),
    dayCount: sumBy(rows, (r) => r.dayCount),
    gross: sumBy(rows, (r) => r.gross),
    net: sumBy(rows, (r) => r.net),
    deductTotal: sumBy(rows, (r) => r.deductTotal),
    days,
    jobs,
    rates,
    weekendManDays: r1(weekend),
    sundayManDays: r1(sunday),
  };
}

/**
 * 파일에 기간이 적혀 있지 않아 사람이 달을 고친 경우 (D-103) — 기간과 주말·일요일 공수를 고른 달로 다시 센다.
 * (기간이 적힌 파일은 기간과 다른 달로 올리지 못한다 — 화면·서버가 막음)
 */
export function retimeStatement(d: LaborStatementDraft, month: string): LaborStatementDraft {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month === d.month) return d;
  const n = daysInMonth(month);
  return {
    ...d,
    month,
    from: `${month}-01`,
    to: `${month}-${pad(n)}`,
    sites: d.sites.map((s) => {
      let weekend = 0;
      let sunday = 0;
      for (const x of s.days) {
        if (x.d > n) continue;
        const w = weekdayOf(month, x.d);
        if (w === 0 || w === 6) weekend += x.manDays;
        if (w === 0) sunday += x.manDays;
      }
      return { ...s, weekendManDays: r1(weekend), sundayManDays: r1(sunday) };
    }),
  };
}

/** 명세 → 서버로 보낼 집계 (개인정보 없음) */
export function summarizePayroll(p: ParsedPayroll, fileName: string, checks = checkPayroll(p)): LaborStatementDraft {
  const site = p.sheets.filter((s) => s.kind === "site");
  const rows = site.flatMap((s) => s.rows);
  const sheetsOf = new Map<string, Set<string>>();
  for (const r of rows) sheetsOf.set(r.person, (sheetsOf.get(r.person) ?? new Set()).add(r.sheet));
  const rateOf = new Map<string, Set<number>>();
  for (const r of rows) if (r.rate > 0) rateOf.set(r.person, (rateOf.get(r.person) ?? new Set()).add(r.rate));
  // 사회보험 확인 참고 — 60세 미만 · 한 현장 8일 이상인데 국민연금·건강보험 공제가 모두 0원인 줄 (가입 대상 여부는 노무사·세무사 판단)
  const insuranceHint = rows.filter((r) => r.age !== null && r.age < 60 && r.dayCount >= 8 && r.pension === 0 && r.health === 0 && (r.has.pension || r.has.health)).length;
  return {
    month: p.month,
    from: p.from,
    to: p.to,
    fileName: cleanFileName(fileName),
    people: sheetsOf.size,
    multiSite: [...sheetsOf.values()].filter((s) => s.size > 1).length,
    rows: rows.length,
    manDays: r1(sumBy(rows, (r) => r.manDays)),
    dayCount: sumBy(rows, (r) => r.dayCount),
    gross: sumBy(rows, (r) => r.gross),
    nontax: sumBy(rows, (r) => r.nontax),
    net: sumBy(rows, (r) => r.net),
    deductions: deductionsOf(rows),
    checks,
    quality: {
      blankJob: rows.filter((r) => !r.job).length,
      insuranceHint,
      rateMix: [...rateOf.values()].filter((s) => s.size > 1).length,
    },
    sites: site.map((s) => siteSummary(s, p.month)),
  };
}

/** 파일 이름 — 경로·이상한 글자를 빼고 80자까지 (주민번호·전화번호 같은 숫자 묶음은 가린다) */
/** 숫자 9자리 이상(사이에 - . 공백 허용) — 주민번호·계좌·전화번호 모양 */
const DIGIT_RUN = /\d(?:[\s.-]{0,3}\d){8,}/g;
/**
 * 사람이 적는 글자 칸을 저장하기 전에: 전각 숫자·기호를 보통 글자로 바꾸고(NFKC), 9자리 이상 숫자 묶음은 ●로 가린다 (D-103).
 * 막지 않고 가리는 이유: 직종 칸에 전화번호를 적어 둔 명세서 한 줄 때문에 한 달 명세서 전체를 못 올리면 안 되므로.
 */
export const maskDigits = (s: string): string => s.normalize("NFKC").replace(DIGIT_RUN, (m) => "●".repeat(Math.min(m.replace(/\D/g, "").length, 13)));

export function cleanFileName(name: string): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  return base
    .replace(/[\u0000-\u001f<>]/g, "")
    .replace(/\d{6}\s*-?\s*\d{7}/g, "******")
    .replace(/01\d[-\s]?\d{3,4}[-\s]?\d{4}/g, "***")
    .slice(0, 80) || "명세서";
}

// ───────────────────────── 현장 연결 추천 ─────────────────────────

const bigrams = (s: string) => {
  const t = normLabel(s).replace(/[^\p{L}\p{N}]/gu, "");
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
};
/** 이름 비슷한 정도 (0~1) — 글자 두 개씩 겹치는 비율 */
export function nameScore(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const g of x) if (y.has(g)) n++;
  return (2 * n) / (x.size + y.size);
}

/** 이름 속 숫자 묶음 (L5 · 2공구 · 2026) — 숫자가 다르면 다른 현장으로 본다 */
/** 이름 속 숫자 묶음 (앞자리 0은 뗌) — 순서대로 */
const numsOf = (s: string) => (s.match(/\d+/g) ?? []).map((x) => String(Number(x)));
/** a가 b 안에 순서대로 들어 있는지 (명세서가 ‘5-1’을 빼고 ‘L5’만 적은 경우 등) */
const subseq = (a: string[], b: string[]) => {
  let i = 0;
  for (const x of b) if (i < a.length && a[i] === x) i++;
  return i === a.length;
};

/** 이름이 거의 같아 ‘원가에 맞추기’를 미리 켜도 되는 점수 (그 밖의 이름 추천은 사람이 체크) */
export const STRONG_NAME_MATCH = 0.9;

/**
 * 명세서 현장 → 우리 현장 추천 — 지난 명세서에서 같은 번호를 연결한 현장이 있으면 그것, 없으면 이름이 가장 비슷한 현장(0.35 이상, 1등이 뚜렷할 때)
 * ‘본사’ 시트는 현장에 넣지 않는 것으로 둔다.
 * D-103 (실제 파일 점검):
 * - 이름 속 숫자가 다르면(L5 ↔ L6) 추천하지 않는다 · 명세서 달 전에 끝난 준공 현장은 이름으로 추천하지 않는다
 * - 지난번 ‘현장에 넣지 않음’으로 둔 번호도 이름으로 다시 찾는다 (그 뒤 현장을 등록했을 수 있음 — 예전에는 영영 빠졌다)
 */
export function suggestSite(
  st: { code: string; name: string; client?: string },
  sites: { id: string; name: string; shortName: string; clientName: string; code?: string; status?: string; endDate?: string }[],
  remembered: Map<string, string>,
  month?: string,
): { siteId: string | null; why: "remembered" | "name" | "hq" | "none" | "skipped"; score?: number } {
  const hq = /^본사|^사무실|^관리$/.test(normLabel(st.name));
  let skippedBefore = false;
  if (st.code && remembered.has(st.code)) {
    const id = remembered.get(st.code)!;
    if (id && sites.some((s) => s.id === id)) return { siteId: id, why: "remembered" };
    if (!id) skippedBefore = true;
  }
  if (hq) return { siteId: null, why: "hq" };
  const nums = numsOf(`${st.name}`);
  const scored = sites
    .filter((s) => !(s.status === "completed" && month && s.endDate && s.endDate < `${month}-01`))
    .map((s) => {
      // 숫자가 양쪽에 다 있는데 한쪽 숫자가 다른 쪽에 순서대로 들어 있지 않으면 다른 현장 (5-1생활권 L5 ↔ L6, 1A ↔ 2A)
      const sns = [numsOf(s.name), numsOf(s.shortName)].filter((x) => x.length);
      const numClash = nums.length > 0 && sns.length > 0 && sns.every((sn) => !subseq(nums, sn) && !subseq(sn, nums));
      const score = numClash ? 0 : Math.max(nameScore(st.name, s.name), nameScore(st.name, s.shortName), st.client ? nameScore(`${st.client}${st.name}`, `${s.clientName}${s.name}`) : 0);
      return { s, score };
    })
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (best && best.score >= 0.35 && (scored.length < 2 || best.score - scored[1].score >= 0.08)) return { siteId: best.s.id, why: "name", score: Math.round(best.score * 100) / 100 };
  return { siteId: null, why: skippedBefore ? "skipped" : "none" };
}

// ───────────────────────── 샘플 명세서 (시연·시험용 · 가상 인물) ─────────────────────────

export interface SampleWorker {
  name: string;
  job: string;
  /** 가짜 주민번호 앞자리 (예: 800101-1) — 뒷자리는 *로 채운다 */
  birth: string;
  rate: number;
  /** 일한 날 → 공수 (1 또는 0.5) */
  days: Record<number, number>;
  pension?: number;
  health?: number;
}
export interface SampleSheet {
  code: string;
  client: string;
  name: string;
  workers: SampleWorker[];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 세무사 프로그램과 같은 모양(2행·32칸)의 엑셀 2003 XML 명세서 — 사람은 가상 인물 */
export function buildSamplePayrollXml(opts: { month: string; company: string; sheets: SampleSheet[]; withTotal?: boolean; brokenComment?: boolean }): string {
  const { month } = opts;
  const nDays = daysInMonth(month);
  const [y, m] = month.split("-");
  const title = `${y}년 ${Number(m)}월분 일용노무비 지급명세서`;
  const cell = (v: string | number, extra = "") => (typeof v === "number" ? `<Cell${extra}><Data ss:Type="Number">${Number.isInteger(v) ? `${v}.0` : v}</Data></Cell>` : v === "" ? `<Cell${extra}/>` : `<Cell${extra}><Data ss:Type="String">${esc(v)}</Data></Cell>`);
  const calc = (w: SampleWorker) => {
    const manDays = r1(Object.values(w.days).reduce((a, v) => a + v, 0));
    const dayCount = Object.values(w.days).filter((v) => v > 0).length;
    const gross = Math.round(manDays * w.rate);
    const incomeTax = monthIncomeTax(gross, dayCount);
    const localTax = floor10(incomeTax * 0.1);
    const employment = floor10(gross * 0.009);
    const pension = w.pension ?? 0;
    const health = w.health ?? 0;
    const total = incomeTax + localTax + employment + pension + health;
    return { manDays, dayCount, gross, incomeTax, localTax, employment, pension, health, total, net: gross - total };
  };
  const sheetXml = (name: string, siteTitle: string, workers: SampleWorker[]) => {
    const rows: string[] = [];
    rows.push(`<Row>${cell(title, ' ss:MergeAcross="31"')}</Row>`);
    rows.push(`<Row>${cell("상  호", ' ss:MergeAcross="1"')}${cell(opts.company, ' ss:MergeAcross="2"')}${cell("기  간")}${cell(`${month}-01`)}${cell("현장명", ' ss:Index="14" ss:MergeAcross="4"')}${cell(siteTitle, ' ss:MergeAcross="7"')}${cell("고용관리책임자", ' ss:Index="27" ss:MergeAcross="1"')}${cell("성        명")}</Row>`);
    rows.push(`<Row>${cell(`${month}-${pad(nDays)}`, ' ss:Index="7"')}${cell("주민등록번호", ' ss:Index="29"')}</Row>`);
    rows.push(`<Row>${cell("NO")}${cell("직종")}${cell("성 명")}${cell("주민등록번호")}${cell("은행")}${cell("계좌번호")}${cell("(월) 출 역 상 황", ' ss:MergeAcross="15"')}${cell("노임\n단가", ' ss:Index="24"')}${cell("지급액", ' ss:MergeAcross="1"')}${cell("공제내역", ' ss:MergeAcross="3"')}${cell("실수령액")}${cell("비 고")}</Row>`);
    rows.push(`<Row>${Array.from({ length: 15 }, (_, i) => cell(String(i + 1), i === 0 ? ' ss:Index="7"' : "")).join("")}${cell("*")}${cell("공수계")}${cell("과세소득", ' ss:Index="25"')}${cell("지급계")}${cell("소득세")}${cell("고용보험")}${cell("건강보험")}${cell("기타공제")}</Row>`);
    rows.push(`<Row>${cell("전화번호", ' ss:Index="2"')}${cell("주소", ' ss:Index="4"')}${Array.from({ length: 16 }, (_, i) => cell(String(i + 16), i === 0 ? ' ss:Index="7"' : "")).join("")}${cell("일수계")}${cell("비과세소득", ' ss:Index="25"')}${cell("지방세", ' ss:Index="27"')}${cell("국민연금")}${cell("요양보험")}${cell("합 계")}</Row>`);
    let i = 0;
    const tot = { manDays: 0, gross: 0, net: 0 };
    for (const w of workers) {
      i++;
      const c = calc(w);
      tot.manDays += c.manDays;
      tot.gross += c.gross;
      tot.net += c.net;
      const d = (k: number) => (w.days[k] ? cell(w.days[k]) : cell(""));
      rows.push(
        `<Row>${cell(i)}${cell(w.job)}${cell(w.name)}${cell(`${w.birth}******`)}${cell("가상은행")}${cell("000-0000-0000")}${Array.from({ length: 15 }, (_, k) => d(k + 1)).join("")}${cell("")}${cell(c.manDays)}${cell(w.rate)}${cell(c.gross)}${cell(c.gross)}${cell(c.incomeTax)}${cell(c.employment)}${cell(c.health)}${cell(0)}${cell(c.net)}${cell("")}</Row>`,
      );
      rows.push(`<Row>${cell("", "")}${cell("010-0000-0000")}${cell("")}${cell("가상시 가상구")}${cell("")}${cell("")}${Array.from({ length: 16 }, (_, k) => (k + 16 <= nDays ? d(k + 16) : cell(""))).join("")}${cell(c.dayCount)}${cell("")}${cell(0)}${cell("")}${cell(c.localTax)}${cell(c.pension)}${cell(0)}${cell(c.total)}</Row>`);
    }
    rows.push(`<Row>${cell("소 계", ' ss:MergeAcross="5"')}${cell(r1(tot.manDays), ' ss:Index="23"')}${cell("")}${cell(tot.gross)}${cell(tot.gross)}${cell(0)}${cell(0)}${cell(0)}${cell(0)}${cell(tot.net)}</Row>`);
    return `<Worksheet ss:Name="${esc(name)}"><Table>${rows.join("\n")}</Table></Worksheet>`;
  };
  const parts: string[] = [];
  if (opts.withTotal) {
    // 전체 시트: 사람별로 합친다 (같은 이름+생년월일)
    const merged = new Map<string, SampleWorker>();
    for (const s of opts.sheets)
      for (const w of s.workers) {
        const k = `${w.name}|${w.birth}`;
        const cur = merged.get(k);
        if (!cur) merged.set(k, { ...w, days: { ...w.days } });
        else for (const [d, v] of Object.entries(w.days)) cur.days[Number(d)] = (cur.days[Number(d)] ?? 0) + v;
      }
    // 단가가 현장마다 다르면 전체 시트 지급액이 맞지 않으므로 같은 단가인 사람만 합친다 (샘플은 같은 단가로 만든다)
    parts.push(sheetXml("전체(2행)", "전 체", [...merged.values()]));
  }
  for (const s of opts.sheets) {
    const sheetName = `(${s.code})${s.client ? `${s.client}_` : ""}${s.name}`.slice(0, 31);
    parts.push(sheetXml(sheetName, `(${s.code})${s.client ? `${s.client}/` : ""}${s.name}`, s.workers));
  }
  const comment = opts.brokenComment ? "<!-- 세무 프로그램 주석 -- 깨진 XML 예 -->" : "";
  return `<?xml version='1.0' encoding='UTF-8'?><?mso-application progid='Excel.Sheet'?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${comment}
${parts.join("\n")}
</Workbook>`;
}

/** 가상 인물 이름 (시연용) — 실제 사람과 무관 */
export const SAMPLE_NAMES = ["가나다", "나다라", "다라마", "라마바", "마바사", "바사아", "사아자", "아자차", "자차카", "차카타", "카타파", "타파하", "파하가", "하가나", "가다마", "나라바", "다마사", "라바아", "마사자", "바아차"];
