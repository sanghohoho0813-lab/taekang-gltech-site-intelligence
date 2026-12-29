/**
 * 저장소 — 모드에 따라 두 가지.
 * DEMO: 브라우저 로컬 저장소 (운영 DB 아님). 같은 Origin의 PC 화면과 Mobile Frame(iframe)이 같은 localStorage를 공유하고,
 *       BroadcastChannel + storage 이벤트로 변경을 즉시 동기화한다 (v4.1 Same Data / Same State).
 * LIVE: 서버 DB. 화면은 /api/state 로 역할별 데이터를 받고(5초 간격·포커스 시 갱신), 쓰기는 /api/commands 로 서버에서 실행한다.
 * 화면 코드는 모드와 관계없이 useDb()로 읽고 run(명령, 인자)로 쓴다.
 */
import { useSyncExternalStore } from "react";
import type { DemoDB, RoleId } from "@/lib/domain/types";
import { COMMANDS, applyIntakeRetention, applyLocationRetention, applyShareRetention, createSeed } from "@/lib/data/demoEngine";
import { ROLE_DEFAULT_USER } from "./demoScenario";
import { CommandError } from "./commands";
import { HAVE_HEADER, ME_HEADER, applySync, haveOf, isSyncBody, type SyncSnap } from "./sync";
import type { CommandArgs, CommandName, CommandResult } from "./registry";
import { DEFAULT_THEME, type ThemeId } from "@/lib/theme/themes";
import { IS_LIVE } from "@/lib/mode";

import { DB_KEY, PREFS_KEY } from "./keys";
export { DB_KEY, PREFS_KEY };
const CHANNEL = "tk-site-intel";

export type DeviceView = "pc" | "mobile" | "dual";
export type FontScale = "sm" | "md" | "lg" | "xl";

export interface Prefs {
  theme: ThemeId;
  fontScale: FontScale;
  reduceMotion: boolean;
  role: RoleId;
  deviceView: DeviceView;
  /** PC+Mobile 시연에서 모바일 Frame에 적용할 역할. same = PC와 동일 */
  mobilePersona: "same" | RoleId;
  tutorialDone: boolean;
  /** 기본 화면 보기 개정 번호. 2 = PC+Mobile 기본 (이전 버전에서 저장된 설정도 한 번은 PC+Mobile로 시작) */
  viewRev?: number;
}

const VIEW_REV = 2;

export const DEFAULT_PREFS: Prefs = {
  theme: DEFAULT_THEME,
  fontScale: "md",
  reduceMotion: false,
  role: "ceo",
  deviceView: "dual", // 넓은 화면은 처음부터 PC+Mobile 나란히 (1024px 미만은 DeviceStage가 PC 화면으로 표시)
  mobilePersona: "same",
  tutorialDone: false,
  viewRev: VIEW_REV,
};

export interface Repository {
  load(): DemoDB;
  save(db: DemoDB): void;
  reset(): DemoDB;
  readonly kind: "DEMO_LOCAL" | "SUPABASE";
}

type Listener = () => void;
const listeners = new Set<Listener>();
let dbCache: DemoDB | null = null;
let dbRaw: string | null = null;
let prefsCache: Prefs = DEFAULT_PREFS;
let prefsRaw: string | null = null;
let started = false;
let channel: BroadcastChannel | null = null;
let lastSavedAt: string | null = null;

const isBrowser = () => typeof window !== "undefined";

export function isFrameContext(): boolean {
  if (!isBrowser()) return false;
  try {
    return window.self !== window.top;
  } catch {
    return true; // cross-origin 접근 예외 = 프레임 안
  }
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch (e) {
    const quota = e instanceof DOMException && (e.name === "QuotaExceededError" || e.code === 22);
    throw new CommandError(
      quota ? "브라우저 저장 공간이 부족합니다. 사진 수를 줄이거나 오른쪽 위 ‘데모 초기화’ 뒤 다시 시도해주세요." : "브라우저 저장소에 쓸 수 없습니다 (사생활 보호 모드 확인).",
      "STATE",
    );
  }
}

function readDb(): DemoDB {
  const raw = safeGet(DB_KEY);
  if (raw && raw === dbRaw && dbCache) return dbCache;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as DemoDB;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.sites)) {
        dbRaw = raw;
        dbCache = parsed;
        return parsed;
      }
    } catch {
      // 손상된 데이터 → 시드로 복구
    }
  }
  const seed = createSeed();
  const s = JSON.stringify(seed);
  try {
    window.localStorage.setItem(DB_KEY, s);
  } catch {
    // 저장 불가 환경에서도 메모리로 시연은 가능
  }
  dbRaw = s;
  dbCache = seed;
  return seed;
}

function readPrefs(): Prefs {
  const raw = safeGet(PREFS_KEY);
  if (raw === prefsRaw) return prefsCache;
  prefsRaw = raw;
  try {
    const saved = raw ? (JSON.parse(raw) as Partial<Prefs>) : null;
    if (saved && (saved.viewRev ?? 1) < VIEW_REV) {
      saved.deviceView = "dual";
      saved.viewRev = VIEW_REV;
    }
    prefsCache = saved ? { ...DEFAULT_PREFS, ...saved } : DEFAULT_PREFS;
  } catch {
    prefsCache = DEFAULT_PREFS;
  }
  return prefsCache;
}

function emit() {
  listeners.forEach((l) => l());
}

function refreshFromStorage() {
  const beforeDb = dbCache;
  const beforePrefs = prefsCache;
  readDb();
  readPrefs();
  if (beforeDb !== dbCache || beforePrefs !== prefsCache) {
    applyPrefsToDocument(prefsCache);
    emit();
  }
}

function start() {
  if (started || !isBrowser()) return;
  started = true;
  if (IS_LIVE) {
    readPrefs();
    // 로그인·최초 설정·계정 화면에서는 회사 데이터를 받지 않는다 (로그인 전 401 → 새로고침 반복 방지)
    if (!isStandalonePath(window.location.pathname)) startLive();
    return;
  }
  readDb();
  readPrefs();
  window.addEventListener("storage", (e) => {
    if (e.key === DB_KEY || e.key === PREFS_KEY || e.key === null) refreshFromStorage();
  });
  try {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => refreshFromStorage();
  } catch {
    channel = null;
  }
  // 다른 탭/프레임에서 바뀐 뒤 포커스 복귀 시 재확인
  window.addEventListener("focus", refreshFromStorage);
}

// ───────────────────────── LIVE (서버 DB) ─────────────────────────

export const STANDALONE_PATHS = ["/login", "/setup", "/signup", "/account", "/kiosk"];
/** 회사 데이터를 받지 않는 화면 — 로그인·설정·태블릿, 그리고 로그인 없이 여는 보고서 링크(/s/…, D-73)·하자 접수 링크(/r/…, D-74) */
export const isStandalonePath = (pathname: string) => STANDALONE_PATHS.includes(pathname) || /^\/[sr](\/|$)/.test(pathname);

let liveDb: DemoDB | null = null;
let liveRev = -1;
let liveError: string | null = null;
let liveSyncedAt: string | null = null;
/** 이어서 몇 번 못 받았나 */
let liveFails = 0;
/** 두 번 넘게 못 받고 있으면 화면에 보이는 것이 언제 자료인지 (D-125) */
let liveStale: string | null = null;
/** 이만큼 기다려도 대답이 없으면 끊고 다시 묻는다 — 신호가 바뀐 휴대폰은 끊긴 줄 모르고 몇 분씩 기다린다. 받기 시작한 뒤에는 끊지 않는다 */
const ANSWER_MS = 25_000;
let inflight: Promise<void> | null = null;
/** 이 자료를 누구에게, 어떤 권한으로 준 것인지 서버가 붙인 표시 (D-124) — 다음에 물을 때 함께 보낸다 */
let liveWho: string | null = null;
/** 바뀐 만큼만 받기를 끔 (합치지 못한 적이 있을 때) */
let syncOff = false;

function startLive() {
  window.addEventListener("storage", (e) => {
    if (e.key === PREFS_KEY || e.key === null) refreshFromStorage();
  });
  try {
    channel = new BroadcastChannel(CHANNEL);
    // 같은 브라우저의 다른 탭·프레임이 저장하면 바로 다시 읽는다
    channel.onmessage = (ev: MessageEvent<{ kind?: string }>) => (ev.data?.kind === "db" ? void liveFetch(true) : refreshFromStorage());
  } catch {
    channel = null;
  }
  void liveFetch();
  window.setInterval(() => {
    if (document.visibilityState === "visible") void liveFetch();
  }, 5000);
  window.addEventListener("focus", () => void liveFetch());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void liveFetch();
  });
}

function goLogin() {
  if (isStandalonePath(window.location.pathname) && window.location.pathname !== "/account") return;
  const next = window.location.pathname + window.location.search;
  // 로그인이 풀렸으면 자료도 지운다 — ‘뒤로’를 눌러도 되살아나지 않게 (D-124)
  forgetLive();
  window.location.assign(`/login${next && next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`);
}

/** 인증 문제면 화면 이동 후 true */
function handleAuth(status: number, body: { code?: string } | null): boolean {
  if (status === 401) {
    goLogin();
    return true;
  }
  if (status === 403 && body?.code === "MUST_CHANGE_PASSWORD") {
    if (window.location.pathname !== "/account") window.location.assign("/account?force=1");
    return true;
  }
  return false;
}

/** 화면이 가진 묶음 — 다음 요청에 알려 바뀐 것만 받는다 (D-120) */
let liveSnap: SyncSnap | null = null;

/** 답을 회사 자료로. 가진 묶음과 합칠 때는 **보낼 때 가지고 있던 것**(base)과 합친다 — 기다리는 사이 다른 답이 먼저 왔을 수 있다 */
function readLive(body: unknown, base: SyncSnap | null): LiveAnswer {
  const b = body as { db: DemoDB; rev: number; who?: unknown };
  const who = typeof b.who === "string" ? b.who : null;
  if (!isSyncBody(body)) return { db: b.db, rev: Number(b.rev), snap: null, who };
  const snap = applySync(base, body);
  return { db: snap.db, rev: Number(body.rev), snap, who };
}

/** 가지고 있던 회사 자료를 화면에서 지운다 */
function forgetLive() {
  liveDb = null;
  liveRev = -1;
  liveWho = null;
  liveSnap = null;
  emit();
}

/** 같은 브라우저에서 다른 사람이 로그인했다 — 앞사람 자료를 지우고 새 사람의 첫 화면으로 (D-124) */
function switchPerson() {
  forgetLive();
  window.location.replace("/");
}

/** 로그인·로그아웃을 같은 브라우저의 다른 탭에 바로 알린다 — 앞사람 화면이 남아 있지 않게 (D-124) */
export function announceSession() {
  if (channel) return broadcast("db");
  try {
    const c = new BroadcastChannel(CHANNEL);
    c.postMessage({ kind: "db" });
    c.close();
  } catch {
    // 없는 브라우저 — 그 탭을 다시 볼 때 알게 된다
  }
}

interface LiveAnswer {
  db: DemoDB;
  rev: number;
  snap: SyncSnap | null;
  who: string | null;
}

/**
 * asked: 물어볼 때 화면이 가지고 있던 번호. 기다리는 사이 더 새 답을 받았으면 늦게 온 옛 답은 버린다.
 * 물어볼 때보다도 낮은 번호가 오면 DB를 예전 시점으로 되돌린 것이다 — 버리면 저장한 것도 화면에 안 보여 또 넣게 된다 (D-124)
 */
function applyLive({ db, rev, snap, who }: LiveAnswer, asked: number) {
  if (rev < liveRev && rev >= asked) return;
  liveDb = db;
  liveRev = rev;
  liveWho = who;
  liveSnap = snap;
  liveError = null;
  liveFails = 0;
  liveStale = null;
  liveSyncedAt = new Date().toISOString();
  lastSavedAt = liveSyncedAt;
  emit();
}

/** again: 이미 받고 있으면 그것이 끝난 뒤 한 번 더 — 받고 있던 답은 방금 바뀐 것보다 먼저 만들어졌을 수 있다 */
function liveFailed(message: string) {
  liveError = message;
  liveFails += 1;
  liveStale = liveFails >= 2 ? liveSyncedAt : null;
  emit();
}

export function liveFetch(again = false): Promise<void> {
  if (inflight) return again ? inflight.then(() => liveFetch()) : inflight;
  inflight = (async () => {
    try {
      const base = liveSnap;
      const asked = liveRev;
      const stop = typeof AbortController === "undefined" ? null : new AbortController();
      const timer = window.setTimeout(() => stop?.abort(), ANSWER_MS);
      const r = await fetch(`/api/state${asked >= 0 ? `?rev=${asked}${liveWho ? `&who=${encodeURIComponent(liveWho)}` : ""}` : ""}`, { cache: "no-store", credentials: "same-origin", headers: syncOff ? {} : { [HAVE_HEADER]: haveOf(base) }, signal: stop?.signal }).finally(() => window.clearTimeout(timer));
      if (r.status === 204) {
        liveSyncedAt = new Date().toISOString();
        liveFails = 0;
        if (liveError) {
          liveError = null;
          liveStale = null;
          emit();
        }
        return;
      }
      const body = await r.json().catch(() => null);
      if (handleAuth(r.status, body)) return;
      if (!r.ok || !body?.db) return liveFailed(body?.error ?? "서버에서 데이터를 받지 못했습니다.");
      let next;
      try {
        next = readLive(body, base);
      } catch {
        // 합치지 못하면(있어서는 안 되는 일) 다음부터 예전처럼 전부 받는다 — 틀린 자료를 보여 주지 않는다
        syncOff = true;
        liveSnap = null;
        liveRev = -1;
        return;
      }
      if (liveDb && liveDb.me !== next.db.me) return switchPerson();
      applyLive(next, asked);
    } catch {
      liveFailed("서버에 연결할 수 없습니다. 인터넷 연결을 확인해주세요.");
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** 서버와의 연결 상태 (화면 밖에서 볼 때) */
export const liveState = () => ({ syncedAt: liveSyncedAt, error: liveError, stale: liveStale });

export function useLiveStatus(): { syncedAt: string | null; error: string | null; stale: string | null } {
  const syncedAt = useSyncExternalStore(subscribe, () => liveSyncedAt, () => null);
  const error = useSyncExternalStore(subscribe, () => liveError, () => null);
  const stale = useSyncExternalStore(subscribe, () => liveStale, () => null);
  return { syncedAt, error, stale };
}

export async function logout() {
  try {
    // 휴대폰에 저장해 둔 출퇴근의 위치 좌표는 지운다 (기록은 다음 로그인 때 ‘위치 없음’으로 보냄)
    await import("@/lib/browser/outbox").then((m) => m.scrubQueuedLocation()).catch(() => {});
    // 이 휴대폰의 알림 구독은 로그아웃 전에 지운다 (로그인된 상태여야 서버에서 지울 수 있음 · D-67)
    await import("@/lib/browser/push").then((m) => m.unsubscribeThisDevice()).catch(() => {});
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
  } finally {
    announceSession();
    // 로그아웃한 뒤 ‘뒤로’를 눌러도 앞의 화면이 되살아나지 않게
    forgetLive();
    window.location.assign("/login");
  }
}

function broadcast(kind: "db" | "prefs") {
  try {
    channel?.postMessage({ kind, at: Date.now() });
  } catch {
    // 무시
  }
}

export const localRepository: Repository = {
  kind: "DEMO_LOCAL",
  load: () => readDb(),
  save(db) {
    const s = JSON.stringify(db);
    safeSet(DB_KEY, s);
    dbRaw = s;
    dbCache = db;
    lastSavedAt = new Date().toISOString();
    broadcast("db");
    emit();
  },
  reset() {
    const seed = createSeed();
    this.save(seed);
    return seed;
  },
};

function subscribe(l: Listener) {
  start();
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getDb(): DemoDB {
  start();
  if (IS_LIVE) return liveDb as DemoDB;
  return readDb();
}

/** LIVE에서는 서버 데이터를 처음 받기 전까지 null (화면은 로딩 표시) */
export function useDb(): DemoDB | null {
  return useSyncExternalStore(
    subscribe,
    () => (isBrowser() ? (IS_LIVE ? (start(), liveDb) : getDb()) : null),
    () => null,
  );
}

export function getPrefs(): Prefs {
  start();
  return readPrefs();
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    subscribe,
    () => (isBrowser() ? getPrefs() : DEFAULT_PREFS),
    () => DEFAULT_PREFS,
  );
}

export function setPrefs(patch: Partial<Prefs>) {
  const next = { ...getPrefs(), ...patch };
  const s = JSON.stringify(next);
  try {
    window.localStorage.setItem(PREFS_KEY, s);
  } catch {
    // 저장 불가 → 메모리만
  }
  prefsRaw = s;
  prefsCache = next;
  applyPrefsToDocument(next);
  broadcast("prefs");
  emit();
}

const FONT_ROOT: Record<FontScale, string> = { sm: "0.9", md: "1", lg: "1.12", xl: "1.25" };

export function applyPrefsToDocument(p: Prefs) {
  if (!isBrowser()) return;
  const el = document.documentElement;
  el.dataset.theme = p.theme;
  el.dataset.font = p.fontScale;
  el.style.setProperty("--font-scale", FONT_ROOT[p.fontScale]);
  el.dataset.motion = p.reduceMotion ? "reduce" : "full";
}

/** 실제 화면에 적용되는 역할. LIVE = 로그인 사용자 역할 / DEMO = 역할 프리뷰 (PC+Mobile 시연 시 모바일 Frame 역할 옵션 반영) */
export function effectiveRole(p: Prefs): RoleId {
  if (IS_LIVE) {
    // 데이터를 받기 전에는 가장 좁은 권한으로 가정
    return liveDb?.users.find((u) => u.id === liveDb?.me)?.role ?? "field";
  }
  if (isFrameContext() && p.deviceView === "dual" && p.mobilePersona !== "same") return p.mobilePersona;
  return p.role;
}

export function useRole(): RoleId {
  return useSyncExternalStore(
    subscribe,
    () => (isBrowser() ? effectiveRole(getPrefs()) : IS_LIVE ? "field" : DEFAULT_PREFS.role),
    () => (IS_LIVE ? "field" : DEFAULT_PREFS.role),
  );
}

export function currentUserId(): string {
  if (IS_LIVE) return liveDb?.me ?? "";
  return ROLE_DEFAULT_USER[effectiveRole(getPrefs())];
}

/** DEMO 전용 저수준 쓰기 — 화면은 run()을 쓴다 */
export function dispatch<R>(fn: (db: DemoDB, ctx: { userId: string; now: Date }) => { db: DemoDB; result: R }): R {
  if (IS_LIVE) throw new Error("LIVE 모드에서는 run()을 사용하세요.");
  const db = getDb();
  const { db: next, result } = fn(db, { userId: currentUserId(), now: new Date() });
  localRepository.save(next);
  return result;
}

/**
 * 모든 쓰기 — 이름 있는 명령 실행.
 * DEMO: 브라우저에서 즉시 실행·저장. LIVE: 서버가 권한 확인 후 실행·저장하고 새 데이터를 돌려준다.
 * 실패하면 CommandError (fieldErrors 포함)를 던진다.
 */
/** 지금 보내는 중인 저장 (저장 번호 → 보낸 내용과 답) */
const sending = new Map<string, { args: unknown; answer: Promise<unknown> }>();

/** 저장 단추를 두 번 누르면 같은 저장 번호로 두 번 간다 — 둘째는 첫째의 답을 함께 기다린다. 저장은 됐는데 ‘이미 저장된 요청’이라는 빨간 글이 뜨던 문제 (D-126) */
export function run<N extends CommandName>(name: N, args: CommandArgs<N>): Promise<CommandResult<N>> {
  const key = (args as { idempotencyKey?: unknown } | undefined)?.idempotencyKey;
  if (!IS_LIVE || typeof key !== "string") return runOnce(name, args);
  const id = `${name}:${key}`;
  const before = sending.get(id);
  // 내용까지 같을 때만 함께 기다린다 — 보내는 사이 금액을 고쳐 다시 누른 것은 따로 보내 서버가 ‘이미 저장됨’으로 알리게 (고친 금액이 저장된 줄 알게 되면 안 된다)
  if (before) return JSON.stringify(before.args) === JSON.stringify(args) ? (before.answer as Promise<CommandResult<N>>) : runOnce(name, args);
  const answer = runOnce(name, args).finally(() => sending.delete(id));
  sending.set(id, { args, answer });
  return answer;
}

async function runOnce<N extends CommandName>(name: N, args: CommandArgs<N>): Promise<CommandResult<N>> {
  if (!IS_LIVE) {
    const fn = COMMANDS[name] as unknown as (d: DemoDB, a: CommandArgs<N>, c: { userId: string; now: Date }) => { db: DemoDB; result: CommandResult<N> };
    // 하루 한 번 보관 기간이 지난 위치 좌표 정리 (서버와 같은 규칙 · D-43)
    // 기한이 지난 보고서 링크의 내용도 함께 정리 (서버와 같은 규칙 · D-73)
    return dispatch((d, ctx) => fn(applyIntakeRetention(applyShareRetention(applyLocationRetention(d, ctx.now), ctx.now), ctx.now), args, ctx));
  }
  let r: Response;
  const base = liveSnap;
  const asked = liveRev;
  const me = liveDb?.me;
  try {
    r = await fetch("/api/commands", { method: "POST", headers: { "Content-Type": "application/json", ...(me ? { [ME_HEADER]: me } : {}), ...(syncOff ? {} : { [HAVE_HEADER]: haveOf(base) }) }, credentials: "same-origin", body: JSON.stringify({ name, args }) });
  } catch {
    throw new CommandError("서버에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도해주세요.", "NETWORK");
  }
  const body = await r.json().catch(() => null);
  if (handleAuth(r.status, body)) throw new CommandError("로그인이 필요합니다.", "STATE");
  if (body?.code === "SWITCHED") {
    // 앞사람이 적은 것을 뒷사람 이름으로 저장하지 않는다. ‘연결 안 됨’으로 다뤄 휴대폰 보관함에 앞사람 것으로 남게 하고, 담을 틈을 준 뒤 화면을 바꾼다
    window.setTimeout(switchPerson, 1500);
    throw new CommandError(body.error, "NETWORK");
  }
  // 서버가 잠시 바쁨(5xx·요청 제한·게이트웨이 오류) — 다시 보내면 되는 경우라 ‘연결 안 됨’과 같이 다룬다 (리뷰 반영)
  if (!r.ok && (r.status >= 500 || r.status === 429 || !body)) throw new CommandError("서버가 잠시 응답하지 않습니다. 잠시 뒤 다시 시도해주세요.", "NETWORK");
  if (!r.ok) {
    const code = ["VALIDATION", "DUPLICATE", "NOT_FOUND", "STATE"].includes(body?.code) ? body.code : "STATE";
    throw new CommandError(body?.error ?? "저장하지 못했습니다.", code, body?.fieldErrors ?? {});
  }
  if (!body?.db) {
    // 저장은 끝났는데 답이 오다가 끊긴 경우 — 화면을 다시 읽어 저장된 모습을 보여 준다 (D-120)
    void liveFetch(true);
    throw new CommandError("저장한 뒤 답을 받다가 연결이 끊겼습니다. 화면에 저장됐는지 확인한 뒤, 안 되어 있으면 다시 시도해주세요.", "NETWORK");
  }
  try {
    applyLive(readLive(body, base), asked);
  } catch {
    // 저장은 됐다 — 화면만 전부 다시 받는다
    syncOff = true;
    liveSnap = null;
    liveRev = -1;
    await liveFetch();
  }
  broadcast("db");
  return body.result as CommandResult<N>;
}

export function resetDemo(): DemoDB {
  if (IS_LIVE) throw new Error("LIVE 모드에서는 데모 초기화를 할 수 없습니다.");
  start();
  return localRepository.reset();
}

export function getLastSavedAt() {
  return lastSavedAt;
}
