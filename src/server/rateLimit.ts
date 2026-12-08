/**
 * 요청 횟수 제한 (서버 1대 기준 메모리 창) — 비밀번호 대입·과도한 요청을 늦춘다.
 * 서버리스에서는 인스턴스마다 따로 세므로 '완전한 차단'이 아니라 속도 저하 장치다.
 * 계정 단위 잠금(8회 실패 → 10분)은 DB에 있으므로 함께 동작한다.
 */
import { NextResponse, type NextRequest } from "next/server";

const buckets = new Map<string, number[]>();
const MAX_KEYS = 20_000;

export interface RateRule {
  /** 구분 이름 (login, setup, commands …) */
  name: string;
  limit: number;
  windowMs: number;
}

export const RULES = {
  /** 실패한 로그인만 센다 — 첫날 같은 와이파이(같은 접속 주소)로 직원 20~30명이 한꺼번에 로그인해도 막히지 않게 (D-57) */
  login: { name: "login", limit: 30, windowMs: 10 * 60_000 },
  setup: { name: "setup", limit: 10, windowMs: 10 * 60_000 },
  password: { name: "password", limit: 10, windowMs: 10 * 60_000 },
  commands: { name: "commands", limit: 120, windowMs: 60_000 },
  members: { name: "members", limit: 60, windowMs: 60_000 },
  /** 회원가입 신청(D-90) — 한 접속 주소에서 1시간에 5번 (현장 사무실 와이파이에서 몇 명이 같이 신청해도 되게) */
  // 접속 주소당 1시간 20건 (받은 신청만 셈 · 현장 사무실 와이파이 하나에서 여러 명 · D-97) — 승인 대기 30건 한도가 따로 있다
  signup: { name: "signup", limit: 20, windowMs: 60 * 60_000 },
  kioskPair: { name: "kioskPair", limit: 20, windowMs: 10 * 60_000 },
  kioskStatus: { name: "kioskStatus", limit: 120, windowMs: 60_000 },
  export: { name: "export", limit: 6, windowMs: 10 * 60_000 },
  /** 큰 백업 조각 올리기(D-86) — 최대 16조각 · 다시 시도 포함 */
  restorePart: { name: "restorePart", limit: 60, windowMs: 10 * 60_000 },
  /** 사진 백업 올리기(D-86) — 1년치 약 3~4천 장을 40장씩 나눠 보낸다 */
  photoRestore: { name: "photoRestore", limit: 600, windowMs: 10 * 60_000 },
  pushTest: { name: "pushTest", limit: 5, windowMs: 10 * 60_000 },
  clientError: { name: "clientError", limit: 30, windowMs: 10 * 60_000 },
  /** 보고서 링크(D-73) — 한 곳에서 여는 횟수 (문서 1번 + 사진 최대 12장이 한 번 열기) */
  share: { name: "share", limit: 240, windowMs: 60_000 },
  /** 없는 주소를 계속 넣어 보는 시도 — 맞는 주소는 이 제한에 걸리지 않는다 (같은 사무실의 다른 사람이 막지 못하게) */
  shareMiss: { name: "shareMiss", limit: 20, windowMs: 10 * 60_000 },
  /** 하자 접수 링크(D-74) — 화면·진행 확인·사진 읽기 */
  intake: { name: "intake", limit: 240, windowMs: 60_000 },
  /** 없는 접수 주소·진행 확인 주소를 계속 넣어 보는 시도 (맞는 주소는 걸리지 않는다) */
  intakeMiss: { name: "intakeMiss", limit: 20, windowMs: 10 * 60_000 },
  /** 접수: 한 곳에서 링크 하나에 10분에 10건 — 내용이 맞는 접수만 센다 (틀린 입력으로 막히지 않게 · 점검 10차). 하루 한도는 DB가 지킨다 */
  intakeSubmit: { name: "intakeSubmit", limit: 10, windowMs: 10 * 60_000 },
  /** ‘잘 고쳐졌습니다’·‘아직 문제가 있습니다’: 접수와 따로 센다 */
  intakeConfirm: { name: "intakeConfirm", limit: 10, windowMs: 10 * 60_000 },
  /** 열어 본 횟수: 같은 곳에서 30분에 한 번만 센다 */
  shareViewer: { name: "shareViewer", limit: 1, windowMs: 30 * 60_000 },

} satisfies Record<string, RateRule>;

/** 이번 요청을 세고, 한도를 넘었으면 다시 시도할 수 있을 때까지 남은 초를 돌려준다 */
export function hit(rule: RateRule, who: string, now = Date.now()): { ok: true } | { ok: false; retryAfter: number } {
  const key = `${rule.name}:${who}`;
  const from = now - rule.windowMs;
  const list = (buckets.get(key) ?? []).filter((t) => t > from);
  if (list.length >= rule.limit) {
    buckets.set(key, list);
    return { ok: false, retryAfter: Math.max(1, Math.ceil((list[0] + rule.windowMs - now) / 1000)) };
  }
  list.push(now);
  buckets.set(key, list);
  if (buckets.size > MAX_KEYS) prune(now);
  return { ok: true };
}

/** 가장 긴 제한 시간 — 그보다 오래 쉰 기록만 치운다 (30분짜리 기록이 10분 만에 지워지던 문제 · 점검 9차) */
const MAX_WINDOW = Math.max(...Object.values(RULES).map((r: RateRule) => r.windowMs));

function prune(now: number) {
  for (const [k, list] of buckets) {
    if (!list.length || list[list.length - 1] < now - MAX_WINDOW) buckets.delete(k);
    if (buckets.size <= MAX_KEYS / 2) break;
  }
}

/**
 * 접속한 곳 (Vercel은 x-forwarded-for 첫 번째 값이 실제 접속 주소).
 * IPv6는 앞 64비트만 본다 — 휴대폰·가정 회선 하나가 /64를 통째로 받으므로, 주소를 바꿔 가며 제한을 피하지 못하게 (D-74 점검 10차).
 */
export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  const ip = (fwd?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "local").trim().slice(0, 64) || "local";
  if (!ip.includes(":") || ip.includes(".")) return ip;
  // :: 줄임을 펴서 앞 4묶음만
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** 세지 않고 지금 막혀 있는지만 본다 (로그인: 실패만 센다 · D-57) */
export function peek(rule: RateRule, who: string, now = Date.now()): { ok: true } | { ok: false; retryAfter: number } {
  const list = (buckets.get(`${rule.name}:${who}`) ?? []).filter((t) => t > now - rule.windowMs);
  if (list.length < rule.limit) return { ok: true };
  return { ok: false, retryAfter: Math.max(1, Math.ceil((list[0] + rule.windowMs - now) / 1000)) };
}

/** 한도를 넘었으면 429 응답, 아니면 null (count=false면 세지 않고 확인만) */
export function limited(rule: RateRule, who: string, count = true): NextResponse | null {
  const r = count ? hit(rule, who) : peek(rule, who);
  if (r.ok) return null;
  return NextResponse.json(
    { error: `요청이 너무 많습니다. ${r.retryAfter >= 60 ? `${Math.ceil(r.retryAfter / 60)}분` : `${r.retryAfter}초`} 뒤에 다시 시도해주세요.`, code: "RATE_LIMIT" },
    { status: 429, headers: { "Retry-After": String(r.retryAfter), "Cache-Control": "no-store" } },
  );
}

/** 테스트용 */
export function resetRateLimits() {
  buckets.clear();
}
