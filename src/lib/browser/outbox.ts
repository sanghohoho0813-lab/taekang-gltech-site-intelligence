/**
 * 보내지 못한 보고함 (D-39) — 인터넷이 끊겨 못 보낸 현장 보고를 사진까지 휴대폰(IndexedDB)에 보관하고,
 * 신호가 잡히면(앱 열기·화면 다시 보기·연결 복구·30초마다) 자동으로 보낸다.
 * - 같은 중복 방지 키로 다시 보내므로, 사실 서버에 이미 저장됐다면 ‘중복’ 응답 → 보낸 것으로 처리
 * - 출근·퇴근도 보관한다 (D-55). 서버는 받은 시각으로 기록하고, 휴대폰이 적어 보낸 ‘누른 시각’은
 *   근태 수정 요청(본사 승인)으로만 반영한다 — 휴대폰 시계를 바꿔도 출퇴근 시각이 바뀌지 않는다.
 * - 자재 반입·설치도 보관한다 (D-63). 누른 시각(휴대폰 시계)은 날짜를 정하는 데만 쓰고, 24시간이 지나면 받은 날짜로 넣는다
 * - 작업 인원은 보관하지 않는다 (그날 사진·위치가 기준)
 */
import { CommandError } from "@/lib/data/commands";

export interface OutboxItem {
  id: string;
  userId: string;
  name: "submitFieldReport" | "checkIn" | "checkOut" | "recordMaterial";
  args: Record<string, unknown>;
  /** 화면에 보일 설명 (예: A현장 · 11월 4일 보고 · 사진 2장) */
  label: string;
  createdAt: string;
  tries: number;
  /** 서버가 거부한 이유 (다시 보내도 안 되는 경우) */
  failed?: string;
}

export interface OutboxStore {
  all(): Promise<OutboxItem[]>;
  put(item: OutboxItem): Promise<void>;
  remove(id: string): Promise<void>;
  /**
   * 아직 보관함에 있을 때만, 지금 저장된 내용 위에 바뀐 칸만 고쳐 쓴다 (D-97 점검).
   * 없으면 put으로 통째로 쓴다(시험용 저장소). 앱 뒤에서 서비스워커가 이미 보낸 기록이 되살아나거나,
   * 로그아웃 때 지운 위치 좌표가 오래된 사본으로 돌아오지 않게.
   */
  patch?(id: string, patch: Partial<OutboxItem>): Promise<void>;
}

/** 서비스워커(public/sw-outbox.js LOCK)와 같은 이름 — 둘이 동시에 보내지 않게 차례로 잡는다 (D-97) */
export const SEND_LOCK = "tk-outbox-send";
export interface LockManagerLike {
  request<T>(name: string, fn: () => Promise<T>): Promise<T>;
}

/** 서버 호출 (테스트에서 바꿔 끼움) */
export type Runner = (name: OutboxItem["name"], args: Record<string, unknown>) => Promise<unknown>;

export interface FlushResult {
  sent: number;
  failed: number;
  waiting: number;
  offline: boolean;
}

const isAtt = (i: Pick<OutboxItem, "name">) => i.name === "checkIn" || i.name === "checkOut";
/** 출퇴근 위치 좌표·동의를 뺀 인자 (보낼 수 없게 된 기록·로그아웃·위치 기록 그만두기 · 리뷰 반영) */
export function withoutLocation(args: Record<string, unknown>): Record<string, unknown> {
  const { sample: _s, consent: _c, consentTerms: _t, ...rest } = args;
  void _s;
  void _c;
  void _t;
  return { ...rest, sample: null, noLocation: "skipped" };
}

/**
 * 보내는 순서: 만든 순서(휴대폰 시계)대로, 단 같은 현장의 출근은 언제나 퇴근보다 먼저
 * (그 사이 휴대폰 시계가 바뀌어도 퇴근이 먼저 가서 실패하지 않게 · 리뷰 반영)
 */
export function sendOrder(items: OutboxItem[]): OutboxItem[] {
  const byTime = [...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const out: OutboxItem[] = [];
  for (const it of byTime) {
    if (it.name === "checkIn") {
      const firstOut = out.findIndex((o) => o.name === "checkOut" && o.args.siteId === it.args.siteId);
      if (firstOut >= 0) {
        out.splice(firstOut, 0, it);
        continue;
      }
    }
    out.push(it);
  }
  return out;
}

/** 오래된 것부터 차례로 보낸다. 인터넷이 아직 안 되면(서버가 잠시 바쁜 것 포함) 멈춘다 */
export async function flushWith(store: OutboxStore, userId: string, runner: Runner): Promise<FlushResult> {
  const save = (it: OutboxItem, patch: Partial<OutboxItem>) => (store.patch ? store.patch(it.id, patch) : store.put({ ...it, ...patch }));
  const items = sendOrder((await store.all()).filter((i) => i.userId === userId && !i.failed));
  let sent = 0;
  let failed = 0;
  let offline = false;
  /** 이번에 받아 주지 않은 출근의 현장 — 그 현장 퇴근은 보내지 않는다 (줄줄이 실패 방지) */
  const failedIn = new Set<unknown>();
  for (const it of items) {
    if (it.name === "checkOut" && failedIn.has(it.args.siteId)) {
      await save(it, { args: withoutLocation(it.args), failed: "앞의 출근이 기록되지 않아 이 퇴근도 보내지 않았어요" });
      failed += 1;
      continue;
    }
    try {
      await runner(it.name, it.args);
      await store.remove(it.id);
      sent += 1;
    } catch (e) {
      if (e instanceof CommandError && e.code === "DUPLICATE") {
        // 끊기기 직전에 이미 저장된 보고
        await store.remove(it.id);
        sent += 1;
      } else if (e instanceof CommandError && e.code === "NETWORK") {
        await save(it, { tries: it.tries + 1 });
        offline = true;
        break;
      } else if (e instanceof CommandError && /로그인/.test(e.message)) {
        // 로그인이 풀림 — 다시 로그인하면 이어서 보낸다
        offline = true;
        break;
      } else {
        // 다시 보내도 안 되는 기록 — 출퇴근이면 휴대폰에 남은 위치 좌표는 지운다
        await save(it, { ...(isAtt(it) ? { args: withoutLocation(it.args) } : {}), tries: it.tries + 1, failed: e instanceof Error ? e.message : "보내지 못했습니다" });
        if (it.name === "checkIn") failedIn.add(it.args.siteId);
        failed += 1;
      }
    }
  }
  const waiting = (await store.all()).filter((i) => i.userId === userId && !i.failed).length;
  return { sent, failed, waiting, offline };
}

// ───────────── 브라우저 IndexedDB 저장소 ─────────────

const DB_NAME = "tk-site-intel-outbox";
const STORE = "items";

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return openIdb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const r = fn(t.objectStore(STORE));
        t.oncomplete = () => {
          db.close();
          resolve(r ? (r.result as T) : undefined);
        };
        t.onerror = () => {
          db.close();
          reject(t.error);
        };
      }),
  );
}

export const idbStore: OutboxStore = {
  all: async () => ((await tx<OutboxItem[]>("readonly", (s) => s.getAll())) ?? []) as OutboxItem[],
  put: async (item) => void (await tx("readwrite", (s) => void s.put(item))),
  remove: async (id) => void (await tx("readwrite", (s) => void s.delete(id))),
  patch: async (id, patch) =>
    void (await tx("readwrite", (s) => {
      const g = s.get(id);
      g.onsuccess = () => {
        if (g.result) s.put({ ...(g.result as OutboxItem), ...patch });
      };
    })),
};

const EVENT = "tk-outbox-change";
export const outboxChanged = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
};
export const onOutboxChange = (fn: () => void) => {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
};

/** 서비스워커 백그라운드 보내기 이름 — public/sw-outbox.js 의 TAG 와 같아야 한다 (D-95) */
export const SYNC_TAG = "tk-outbox";

/**
 * 신호가 돌아오면 앱을 닫아 둬도 보내 달라고 브라우저에 맡긴다 (D-95 · 안드로이드 크롬·삼성 인터넷).
 * 지원하지 않는 브라우저(아이폰 등)·서비스워커가 없으면 아무것도 하지 않는다 — 화면이 열려 있을 때 보내는 방식은 그대로.
 */
export async function requestBackgroundSync(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return false;
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sync = (reg as unknown as { sync?: { register(tag: string): Promise<void> } } | undefined)?.sync;
    if (!sync) return false;
    await sync.register(SYNC_TAG);
    return true;
  } catch {
    return false;
  }
}

export async function outboxAdd(item: Omit<OutboxItem, "tries" | "createdAt">): Promise<boolean> {
  try {
    await idbStore.put({ ...item, tries: 0, createdAt: new Date().toISOString() });
    outboxChanged();
    void requestBackgroundSync();
    return true;
  } catch {
    return false;
  }
}

export async function outboxFor(userId: string): Promise<OutboxItem[]> {
  try {
    return (await idbStore.all()).filter((i) => i.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

/** 저장해 둔 출퇴근의 위치 좌표·동의를 지운다 — 로그아웃·위치 기록 그만두기 때 (기록은 ‘위치 없음’으로 그대로 보냄) */
export async function scrubQueuedLocation(userId?: string): Promise<void> {
  try {
    for (const it of await idbStore.all()) {
      if (!isAtt(it) || (userId && it.userId !== userId)) continue;
      if (!it.args.sample && !it.args.consent) continue;
      // 그 사이 보내져 지워진 기록은 되살리지 않는다 (D-97)
      await idbStore.patch!(it.id, { args: withoutLocation(it.args) });
    }
    outboxChanged();
  } catch {
    // 저장 공간을 못 쓰면 지울 것도 없다
  }
}

export async function outboxRemove(id: string) {
  await idbStore.remove(id).catch(() => {});
  outboxChanged();
}

/**
 * 동시에 두 번 보내지 않게 한 번에 하나만.
 * 보내는 도중에 다시 불리면(예: 끊긴 채 시작한 시도가 아직 도는 중에 ‘연결됨’ 신호) 끝난 뒤 한 번 더 보낸다 —
 * 그렇지 않으면 연결이 돌아와도 다음 30초 재시도까지 기다리게 된다.
 */
export function makeFlusher(store: OutboxStore, onDone: () => void = () => {}, locks: () => LockManagerLike | null = browserLocks) {
  let flushing: Promise<FlushResult> | null = null;
  let again = false;
  // 서비스워커가 보내는 중이면 끝날 때까지 기다렸다가, 그때 남은 것만 보낸다 (D-97 점검)
  const once = (userId: string, runner: Runner) => {
    const l = locks();
    const run = () => flushWith(store, userId, runner);
    return (l ? l.request(SEND_LOCK, run) : run()).catch((): FlushResult => ({ sent: 0, failed: 0, waiting: 0, offline: true }));
  };
  return (userId: string, runner: Runner): Promise<FlushResult> => {
    if (flushing) {
      again = true;
      return flushing;
    }
    again = false;
    flushing = (async () => {
      const first = await once(userId, runner);
      if (!again) return first;
      again = false;
      const more = await once(userId, runner);
      return { sent: first.sent + more.sent, failed: first.failed + more.failed, waiting: more.waiting, offline: more.offline };
    })().finally(() => {
      flushing = null;
      onDone();
    });
    return flushing;
  };
}

function browserLocks(): LockManagerLike | null {
  return typeof navigator !== "undefined" && (navigator as { locks?: LockManagerLike }).locks ? (navigator as unknown as { locks: LockManagerLike }).locks : null;
}

export const flushOutbox = makeFlusher(idbStore, () => outboxChanged());
