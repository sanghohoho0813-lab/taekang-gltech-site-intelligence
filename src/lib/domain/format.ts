/** 금액·비율·날짜 표시. 모든 금액은 원 단위 정수, 공급가액(부가세 별도). */

const nf = new Intl.NumberFormat("ko-KR");

/** 30,000,000원 */
export function fmtWon(v: number): string {
  return `${nf.format(Math.round(v))}원`;
}

/** 소수점 이하 0은 지운다: 8.5 → "8.5", 9.0 → "9" */
function trimNum(n: number, digits: number): string {
  const s = n.toFixed(digits);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

/** 억 단위: 850,000,000 → "8.5억 원". 1억 미만이면 만 원 단위로 */
export function fmtEok(v: number, opts: { digits?: number; unit?: boolean; fixed?: boolean } = {}): string {
  const digits = opts.digits ?? 2;
  const unit = opts.unit ?? true;
  const sign = v < 0 ? "−" : "";
  const abs = Math.abs(v);
  // 표 칸(fixed)은 소수 자리를 맞춘다 — ‘8.5’·‘12’·‘0.35’가 섞여 자릿수가 들쭉날쭉하던 문제 (D-68)
  const num = (n: number) => (opts.fixed ? n.toFixed(digits) : trimNum(n, digits));
  // 표 칸: 0은 ‘—’, 0.01억 미만은 만 원으로 (‘0.00억’·‘<0.01억’이 읽기 어렵던 문제 · D-68 점검 반영)
  if (opts.fixed && !unit && abs === 0) return "—";
  if (opts.fixed && !unit && abs < 1_000_000) return sign + fmtMan(abs, { unit: false });
  // 단위 없이(‘단위 억 원’ 표) 쓸 때는 1억 미만도 억으로 — 한 표에 ‘8,060만’과 ‘1.5’가 섞이던 문제 (D-66)
  if (abs < 100_000_000) return unit ? sign + fmtMan(abs, { unit }) : abs > 0 && abs < 1_000_000 ? `${sign}<0.01억` : `${sign}${num(abs / 100_000_000)}억`;
  return `${sign}${num(abs / 100_000_000)}억${unit ? " 원" : ""}`;
}

/** 만 단위: 30,000,000 → "3,000만 원", 1억 이상은 "1억 5,000만 원" */
export function fmtMan(v: number, opts: { unit?: boolean } = {}): string {
  const unit = opts.unit ?? true;
  const sign = v < 0 ? "−" : "";
  const abs = Math.abs(Math.round(v));
  if (abs === 0) return unit ? "0원" : "0";
  if (abs >= 100_000_000) {
    // 만 단위로 먼저 반올림한 뒤 억을 나눈다 — 17억 9,999만 9,982원이 ‘17억 10,000만’으로 찍히던 문제 (D-77 리허설)
    const totalMan = Math.round(abs / 10_000);
    const eok = Math.floor(totalMan / 10_000);
    const rest = totalMan % 10_000;
    return `${sign}${nf.format(eok)}억${rest ? ` ${nf.format(rest)}만` : ""}${unit ? " 원" : ""}`;
  }
  const man = abs / 10_000;
  const s = Number.isInteger(man) ? nf.format(man) : nf.format(Math.round(man * 10) / 10);
  return `${sign}${s}만${unit ? " 원" : ""}`;
}

/** 표 전용 만 원 숫자: 380,000,000 → "38,000" (열 머리에 '단위: 만 원' 표기) */
export function fmtManNum(v: number): string {
  const sign = v < 0 ? "−" : "";
  return sign + nf.format(Math.round(Math.abs(v) / 10_000));
}

/** 증감 표기: +4,000만 원 / −4,000만 원 */
export function fmtDelta(v: number, style: "eok" | "man" = "man"): string {
  if (v === 0) return "변동 없음";
  const sign = v > 0 ? "+" : "−";
  const body = style === "eok" ? fmtEok(Math.abs(v)) : fmtMan(Math.abs(v));
  return sign + body;
}

export function fmtPct(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return "—";
  // 음수는 금액과 같은 ‘−’ 기호로 (한 줄에 ‘−0.30억’과 ‘-5.9%’가 섞이던 문제 · D-68 점검 반영)
  const t = trimNum(v, digits);
  return `${t.startsWith("-") ? (t === "-0" ? "0" : `−${t.slice(1)}`) : t}%`;
}

/** %p 증감: −4%p */
export function fmtPp(v: number, digits = 1): string {
  if (!Number.isFinite(v) || v === 0) return "0%p";
  const sign = v > 0 ? "+" : "−";
  return `${sign}${trimNum(Math.abs(v), digits)}%p`;
}

const tz = "Asia/Seoul";

// 포맷터는 한 번만 만든다 (D-85 — 목록·월 마감에서 매번 만들던 비용)
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function cached(key: string, make: () => Intl.DateTimeFormat): Intl.DateTimeFormat {
  let f = fmtCache.get(key);
  if (!f) fmtCache.set(key, (f = make()));
  return f;
}

export function fmtDate(iso: string): string {
  const d = new Date(iso);
  const p = cached("date", () => new Intl.DateTimeFormat("ko-KR", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}.${g("month")}.${g("day")}`;
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  const time = cached("hm", () => new Intl.DateTimeFormat("ko-KR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false })).format(d);
  return `${fmtDate(iso)} ${time}`;
}

export function fmtTime(iso: string, seconds = false): string {
  return cached(seconds ? "hms" : "hm", () =>
    new Intl.DateTimeFormat("ko-KR", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      second: seconds ? "2-digit" : undefined,
      hour12: false,
    }),
  ).format(new Date(iso));
}

export function fmtRelative(iso: string, now = Date.now()): string {
  const diff = Math.round((now - new Date(iso).getTime()) / 1000);
  if (diff < 45) return "방금 전";
  if (diff < 3600) return `${Math.round(diff / 60)}분 전`;
  if (diff < 86400) return `${Math.round(diff / 3600)}시간 전`;
  const days = Math.round(diff / 86400);
  if (days < 31) return `${days}일 전`;
  return fmtDate(iso);
}

/** Asia/Seoul 기준 YYYY-MM-DD */
// 날짜 포맷터는 한 번만 만든다 — 매번 만들면 1년치 자료에서 월 마감·손익 계산이 수백 ms 느려졌다 (D-85 측정)
let dayFmt: Intl.DateTimeFormat | null = null;
export function todayIso(now = new Date()): string {
  // 한국은 1988년 10월 뒤로 늘 9시간 차이 — 바로 셈한다 (D-118: 날짜 틀 도구는 느려, 달 마감 여러 번이면 이것만 0.2초)
  const t = now.getTime();
  if (t > 600_000_000_000) return new Date(t + 32_400_000).toISOString().slice(0, 10);
  dayFmt ??= new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  return dayFmt.format(now);
}

/**
 * 짧은 날짜 — ‘11/5’, 기준과 해가 다르면 ‘2026.11.5’ (D-106 · 해가 바뀌면 작년 11/5과 올해 11/5이 같은 글자가 되던 문제).
 * ref: 기준 날짜(YYYY-MM-DD) 또는 달(YYYY-MM). 안 주면 오늘. 달 마감 문서는 그 달을 기준으로 해 언제 열어도 글이 같다.
 */
export function fmtMd(date: string, ref: string = todayIso()): string {
  const [y, m, d] = [date.slice(0, 4), Number(date.slice(5, 7)), Number(date.slice(8, 10))];
  return y === ref.slice(0, 4) ? `${m}/${d}` : `${y}.${m}.${d}`;
}
/** 시각까지 — ‘11.05 14:20’, 올해가 아니면 ‘2026.11.05 14:20’ */
export function fmtDateTimeShort(iso: string, ref: string = todayIso()): string {
  const s = fmtDateTime(iso);
  return s.slice(0, 4) === ref.slice(0, 4) ? s.slice(5) : s;
}

/** 며칠 지났나. 날짜만 있으면(‘2026-12-07’) 한국 달력으로 센다 — 아침 9시 전에는 하루가 모자라던 문제 (D-126) */
export function daysBetween(fromIso: string, to = new Date()): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(fromIso)) return Math.round((Date.parse(`${todayIso(to)}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
  return Math.floor((to.getTime() - new Date(fromIso).getTime()) / 86_400_000);
}

/**
 * ‘18억’, ‘1억 8천만’, ‘1.8억’, ‘18억5000만’, ‘3,500만’, ‘1,800,000,000’ → 원 단위 정수. 읽을 수 없으면 NaN.
 * 금액 칸에 ‘18억’을 치면 숫자만 남아 18원으로 저장되고 손익 기준이 망가지던 문제 (D-77 리허설).
 */
export function parseKoreanWon(input: string): number {
  // 전각 숫자(１２３)·전각 쉼표도 같은 글자로 본다. 엑셀에서 붙인 ‘1,200,000.00’은 뒤의 .00만 뗀다
  const s = input.normalize("NFKC").replace(/[,\s원₩]/g, "").replace(/^(\d+)\.0+$/, "$1");
  if (s === "") return NaN;
  if (/^\d+$/.test(s)) return Number(s);
  const SMALL: Record<string, number> = { 천: 1e3, 백: 1e2, 십: 10 };
  const BIG: Record<string, number> = { 조: 1e12, 억: 1e8, 만: 1e4 };
  const re = /(\d+(?:\.\d+)?)?([조억만천백십])?/gy;
  let total = 0;
  /** 아직 조·억·만이 붙지 않은 몫 — ‘3천5백만’의 3천5백 (D-126: 3천 원 + 5백만 원으로 읽던 것) */
  let part = 0;
  let last = Infinity;
  let pos = 0;
  while (pos < s.length) {
    re.lastIndex = pos;
    const m = re.exec(s);
    if (!m || m[0] === "") return NaN;
    const [, num, unit] = m;
    pos = re.lastIndex;
    if (!unit) {
      // 단위 없는 소수(‘18.5’)는 받지 않는다. ‘1억 5’, ‘1억 5000’처럼 억 뒤에 만 없이 적은 수도 짐작하지 않고 다시 묻는다
      if (!num || num.includes(".") || part || pos !== s.length || (last > 1e4 && last !== Infinity && Number(num) < 10_000)) return NaN;
      return Math.round(total + Number(num));
    }
    if (unit in SMALL) {
      if (!num) return NaN;
      part += Number(num) * SMALL[unit];
      continue;
    }
    if ((!num && !part) || BIG[unit] >= last) return NaN;
    total += (part + Number(num ?? 0)) * BIG[unit];
    part = 0;
    last = BIG[unit];
  }
  // ‘1억 2천’은 1억 2천만
  return Math.round(total + part * (last > 1e4 && last !== Infinity ? 1e4 : 1));
}

/** 받침에 맞는 조사 (D-126) — josa("한빛물류", "이에요", "예요") → 한빛물류예요. 한글이 아니면 받침 없는 쪽. ‘으로/로’는 ㄹ 받침도 ‘로’ */
export function josa(word: string, withFinal: string, without: string): string {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  const final = c >= 0 && c < 11172 ? c % 28 : 0;
  return `${word}${final && !(final === 8 && withFinal === "으로") ? withFinal : without}`;
}

/**
 * 금액 칸에 치는 중인 글 (D-126). 숫자뿐이면 쉼표를 붙이고, 다른 글자가 하나라도 있으면 **지우지 않고 그대로 둔다** —
 * ‘억’을 치는 도중의 ‘ㅇ’을 지우면 한글 자판이 끊기고, ‘1.5억’의 점을 지우면 15억이 된다. 못 읽는 글은 저장 때 막힌다(wonBad).
 */
export function wonTyping(text: string): string {
  const d = text.normalize("NFKC").replace(/[,\s₩]/g, "");
  return d === "" ? "" : /^\d+$/.test(d) ? Number(d).toLocaleString("ko-KR") : text;
}

/** 금액 칸을 벗어날 때 — 읽을 수 있으면 숫자로 바꾼다. 못 읽는 글은 그대로 두어 무엇이 틀렸는지 보이게 */
export function wonSettled(text: string): string {
  const n = parseKoreanWon(text);
  return Number.isFinite(n) ? n.toLocaleString("ko-KR") : text;
}

/** ‘만 원’ 칸에 치는 중인 글 (D-128) — 소수 둘째 자리까지. 점을 지우면 ‘12.5’가 125만 원이 된다 */
export function manTyping(text: string, digits = 10): string {
  const s = text.normalize("NFKC").replace(/[^\d.]/g, "");
  const dot = s.indexOf(".");
  const whole = (dot < 0 ? s : s.slice(0, dot)).slice(0, digits).replace(/^0+(?=\d)/, "");
  return dot < 0 ? whole : `${whole || "0"}.${s.slice(dot + 1).replace(/\./g, "").slice(0, 2)}`;
}

/** ‘만 원’ 칸의 글 → 원. ‘23.5’ = 235,000원 · ‘23만5천’도 읽는다. 못 읽으면 NaN (D-128) */
export function manToWon(text: string): number {
  const s = text.normalize("NFKC").replace(/[,\s]/g, "");
  return /^\d+(\.\d*)?$/.test(s) ? Math.round(Number(s) * 10_000) : parseKoreanWon(s);
}

/** 적긴 했는데 금액으로 읽을 수 없는 글 — 비워도 되는 칸에서 말없이 0원이 되지 않게 저장을 막는다 (D-126) */
export const wonBad = (text: string): boolean => text.trim() !== "" && !Number.isFinite(parseKoreanWon(text));

/** 금액 칸의 글 → 원. 비었거나 못 읽으면 0 (저장할 때 ‘금액을 확인’으로 막힌다) */
export function wonOf(text: string): number {
  const n = parseKoreanWon(text);
  return Number.isFinite(n) ? n : 0;
}

/** 입력 문자열 → 원 단위 정수 (쉼표·공백 제거). 잘못된 값이면 NaN */
export function parseWon(input: string): number {
  const cleaned = input.replace(/[,\s원]/g, "");
  if (cleaned === "") return NaN;
  if (!/^\d+$/.test(cleaned)) return NaN;
  return Number(cleaned);
}
