/**
 * API 공통 — LIVE 모드 확인, 세션 사용자, 오류 응답, 세션 쿠키, 같은 출처(Origin) 확인.
 */
import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { IS_LIVE } from "@/lib/mode";
import { CommandError, cleanText } from "@/lib/data/commands";
import { canApprove, memberFromToken, SESSION_COOKIE, SESSION_DAYS, type Member } from "./auth";
import { ForbiddenError } from "./authz";
import { syncPieces } from "./stateSync";
import { HAVE_HEADER } from "@/lib/data/sync";
import type { DemoDB } from "@/lib/domain/types";

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** 이보다 크면 흘려보낸다 (글자 수 · 한글은 글자당 3바이트라 넉넉히 작게) */
const STREAM_OVER = 100_000;

/**
 * 회사 자료처럼 커질 수 있는 답 (D-120). 서버(Vercel)는 한 번에 보내는 답이 4.5MB를 넘으면 오류로 바꾼다 —
 * 흘려보내는 답은 이 한도에 걸리지 않는다. 자료가 몇 달 쌓이면 본사 화면이 통째로 안 열릴 뻔한 것.
 */
export function bigJson(pieces: string[]): NextResponse {
  const init = { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } };
  if (pieces.reduce((n, p) => n + p.length, 0) <= STREAM_OVER) return new NextResponse(pieces.join(""), init);
  // 압축은 여기서 하지 않는다 — 앞단(Vercel · next start)이 한다. 여기서도 하면 두 번 압축돼 화면이 못 읽는다 (재 보다가 찾음)
  return new NextResponse(Readable.toWeb(Readable.from(buffers(pieces))) as unknown as ReadableStream<Uint8Array>, init);
}

/** 잔 조각은 모아서 (조각마다 따로 보내면 느리다) */
function* buffers(pieces: string[]): Generator<Buffer> {
  let hold: string[] = [];
  let size = 0;
  for (const p of pieces) {
    hold.push(p);
    size += p.length;
    if (size < 256_000) continue;
    yield Buffer.from(hold.join(""), "utf8");
    hold = [];
    size = 0;
  }
  if (hold.length) yield Buffer.from(hold.join(""), "utf8");
}

/** 화면이 가진 묶음을 알려 오면 바뀐 것만, 예전 화면(머리말 없음)에는 전부 */
export function stateJson(req: NextRequest, view: DemoDB, head: { rev: number; who: string; result?: unknown }): NextResponse {
  const have = req.headers.get(HAVE_HEADER);
  return bigJson(have === null ? [JSON.stringify({ ...head, db: view })] : syncPieces(view, have, head));
}

/** 최초 설정·백업 복원에 필요한 설정 코드 (배포 환경변수 SETUP_CODE) */
export function setupCode(): string | undefined {
  return process.env.SETUP_CODE?.trim() || undefined;
}

export function notLive(): NextResponse | null {
  return IS_LIVE ? null : json({ error: "LIVE 모드에서만 사용할 수 있습니다." }, 404);
}

/** 다른 사이트에서 보낸 쓰기 요청 차단 (Origin이 있으면 같은 호스트여야 함) */
export function crossSite(req: NextRequest): NextResponse | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;
  try {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (new URL(origin).host === host) return null;
  } catch {
    // 형식 오류 → 차단
  }
  return json({ error: "허용되지 않은 요청 출처입니다." }, 403);
}

const TOO_BIG = "요청이 너무 큽니다. 사진 수를 줄여주세요.";

/** 본문을 읽으면서 크기를 센다 — 길이 머리말(Content-Length)이 없거나 틀려도 한도를 넘으면 그만 읽는다 (D-74 점검 10차) */
async function readText(req: NextRequest, maxBytes: number): Promise<string> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new CommandError(TOO_BIG);
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new CommandError(TOO_BIG);
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** DB(jsonb)가 받지 못하는 글자(NUL·짝 없는 서로게이트)를 모든 글에서 걸러 낸다 — 그대로 두면 저장할 때 서버 오류 */
function cleanJson(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return cleanText(v);
  if (!v || typeof v !== "object") return v;
  if (depth > 40) throw new CommandError("요청 형식이 올바르지 않습니다.");
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = cleanJson(v[i], depth + 1);
    return v;
  }
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) o[k] = cleanJson(o[k], depth + 1);
  return o;
}

export async function readJson(req: NextRequest, maxBytes = 12_000_000): Promise<unknown> {
  const raw = await readText(req, maxBytes);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new CommandError("요청 형식이 올바르지 않습니다.");
  }
  // null·숫자·문자열 본문은 거부 (서버 오류 500 대신 400)
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new CommandError("요청 형식이 올바르지 않습니다.");
  return cleanJson(body);
}

export async function sessionMember(req: NextRequest, onRenew?: (expires: Date) => void): Promise<Member | null> {
  return memberFromToken(req.cookies.get(SESSION_COOKIE)?.value, onRenew);
}

/** 로그인 + (비밀번호 변경 필요 시 차단). onRenew: 로그인 기간을 늘렸을 때 (쿠키를 다시 써야 함 · D-48) */
export async function requireMember(req: NextRequest, allowMustChange = false, onRenew?: (expires: Date) => void): Promise<Member | NextResponse> {
  const m = await sessionMember(req, onRenew);
  if (!m) return json({ error: "로그인이 필요합니다.", code: "UNAUTHENTICATED" }, 401);
  if (m.mustChangePassword && !allowMustChange) return json({ error: "비밀번호를 먼저 바꿔주세요.", code: "MUST_CHANGE_PASSWORD" }, 403);
  return m;
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof CommandError) {
    const status = e.code === "NOT_FOUND" ? 404 : e.code === "DUPLICATE" || e.code === "STATE" ? 409 : 400;
    return json({ error: e.message, code: e.code, fieldErrors: e.fieldErrors }, status);
  }
  if (e instanceof ForbiddenError) return json({ error: e.message, code: "FORBIDDEN" }, 403);
  console.error("[api]", e);
  return json({ error: "서버에서 처리하지 못했습니다. 잠시 후 다시 시도해주세요.", code: "SERVER" }, 500);
}

export function setSessionCookie(res: NextResponse, req: NextRequest, token: string, expires: Date) {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
    path: "/",
    expires,
    // 만료 시각에 맞춘다 (로그인 연장 시 새 만료로 다시 설정 · D-48)
    maxAge: Math.max(0, Math.min(SESSION_DAYS * 86_400, Math.floor((expires.getTime() - Date.now()) / 1000))),
  });
}

/** 로그인 기간을 늘렸으면 같은 토큰으로 쿠키 만료도 늘린다 */
export function renewCookie(res: NextResponse, req: NextRequest, expires: Date | null): NextResponse {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (expires && token) setSessionCookie(res, req, token, expires);
  return res;
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
}

export function meBody(m: Member) {
  return { id: m.id, email: m.email, name: m.name, title: m.title, role: m.role, mustChangePassword: m.mustChangePassword, approver: canApprove(m) };
}
