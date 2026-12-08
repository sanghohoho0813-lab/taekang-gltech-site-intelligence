/**
 * D-95 휴대폰 보관함 백그라운드 보내기 — 서비스워커(public/sw-outbox.js)가 화면 쪽(src/lib/browser/outbox.ts flushWith)과
 * 같은 규칙으로 보내는지: 순서·지금 로그인한 사람만·중복은 보낸 것으로·연결 안 됨/서버 바쁨은 멈춤·로그인 풀림은 멈춤·
 * 다시 보내도 안 되는 기록은 ‘보내지 못함’(출퇴근은 위치 좌표 지움)·출근이 거부되면 그 현장 퇴근은 보내지 않음.
 */
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { CommandError } from "@/lib/data/commands";
import { SEND_LOCK, SYNC_TAG, flushWith, makeFlusher, sendOrder, withoutLocation, type LockManagerLike, type OutboxItem, type OutboxStore } from "@/lib/browser/outbox";

interface SwApi {
  TAG: string;
  LOCK: string;
  flushLocked(deps: Parameters<SwApi["flush"]>[0], locks?: LockManagerLike): ReturnType<SwApi["flush"]>;
  sendOrder(items: OutboxItem[]): OutboxItem[];
  withoutLocation(a: Record<string, unknown>): Record<string, unknown>;
  flush(deps: { all(): Promise<OutboxItem[]>; put(i: OutboxItem): Promise<void>; remove(id: string): Promise<void>; fetch(url: string, init?: RequestInit): Promise<Response> }): Promise<{ sent: number; failed: number; stopped?: string }>;
}
const sw = createRequire(import.meta.url)("../../public/sw-outbox.js") as SwApi;

const ME = "u-field";
const at = (m: number) => new Date(Date.UTC(2026, 11, 8, 0, m)).toISOString();
function item(id: string, name: OutboxItem["name"], m: number, extra: Partial<OutboxItem> = {}, args: Record<string, unknown> = {}): OutboxItem {
  const base: Record<string, unknown> = { siteId: "site-a", idempotencyKey: `k-${id}` };
  if (name === "checkIn" || name === "checkOut") Object.assign(base, { sample: { lat: 37.5, lng: 127.0, accuracy: 10 }, consent: true, consentTerms: "v1" });
  return { id, userId: ME, name, args: { ...base, ...args }, label: id, createdAt: at(m), tries: 0, ...extra };
}

function memStore(items: OutboxItem[]) {
  const map = new Map(items.map((i) => [i.id, structuredClone(i)]));
  const store: OutboxStore = {
    all: async () => [...map.values()].map((x) => structuredClone(x)),
    put: async (i) => void map.set(i.id, structuredClone(i)),
    remove: async (id) => void map.delete(id),
  };
  return { store, snapshot: () => [...map.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}

/** 서버 응답 종류 */
type Reply = "ok" | "duplicate" | "invalid" | "notfound" | "server" | "busy" | "network" | "auth" | "mustChange";
const http = (r: Reply): { status: number; body: unknown } | "throw" =>
  r === "ok"
    ? { status: 200, body: { ok: true, rev: 1, db: {}, result: {} } }
    : r === "duplicate"
      ? { status: 409, body: { error: "이미 저장된 기록입니다.", code: "DUPLICATE" } }
      : r === "invalid"
        ? { status: 400, body: { error: "날짜가 올바르지 않습니다.", code: "VALIDATION" } }
        : r === "notfound"
          ? { status: 404, body: { error: "현장을 찾을 수 없습니다.", code: "NOT_FOUND" } }
          : r === "server"
            ? { status: 500, body: { error: "오류" } }
            : r === "busy"
              ? { status: 429, body: { error: "잠시 뒤" } }
              : r === "auth"
                ? { status: 401, body: { error: "로그인이 필요합니다." } }
                : r === "mustChange"
                  ? { status: 403, body: { error: "비밀번호를 바꿔 주세요.", code: "MUST_CHANGE_PASSWORD" } }
                  : "throw";

/** 화면 쪽 run()이 같은 응답을 받았을 때 던지는 오류 (src/lib/data/store.ts run과 같은 규칙) */
function asRunnerError(r: Reply): CommandError | null {
  const h = http(r);
  if (h === "throw") return new CommandError("서버에 연결할 수 없습니다.", "NETWORK");
  if (h.status === 401 || (h.status === 403 && (h.body as { code?: string }).code === "MUST_CHANGE_PASSWORD")) return new CommandError("로그인이 필요합니다.", "STATE");
  if (h.status >= 500 || h.status === 429) return new CommandError("서버가 잠시 응답하지 않습니다.", "NETWORK");
  if (h.status >= 400) {
    const b = h.body as { error: string; code: string };
    return new CommandError(b.error, ["VALIDATION", "DUPLICATE", "NOT_FOUND", "STATE"].includes(b.code) ? (b.code as "VALIDATION") : "STATE");
  }
  return null;
}

async function runBoth(items: OutboxItem[], replies: Record<string, Reply>, me: string | null = ME) {
  // 화면 쪽
  const a = memStore(items);
  const sentA: string[] = [];
  const resA = await flushWith(a.store, ME, async (_name, args) => {
    const id = items.find((i) => i.args.idempotencyKey === args.idempotencyKey)!.id;
    const err = asRunnerError(replies[id] ?? "ok");
    if (err) throw err;
    sentA.push(id);
  });
  // 서비스워커 쪽
  const b = memStore(items);
  const sentB: string[] = [];
  let threw: string | null = null;
  const resB = await sw
    .flush({
      ...b.store,
      fetch: async (url, init) => {
        if (url === "/api/auth/me") return me ? new Response(JSON.stringify({ me: { id: me } }), { status: 200 }) : new Response(JSON.stringify({ error: "로그인" }), { status: 401 });
        const body = JSON.parse(String(init!.body)) as { name: string; args: Record<string, unknown> };
        const id = items.find((i) => i.args.idempotencyKey === body.args.idempotencyKey)!.id;
        const h = http(replies[id] ?? "ok");
        if (h === "throw") throw new TypeError("Failed to fetch");
        if (h.status < 400) sentB.push(id);
        return new Response(JSON.stringify(h.body), { status: h.status, headers: { "Content-Type": "application/json" } });
      },
    })
    .catch((e: Error) => ((threw = e.message), null));
  return { a: a.snapshot(), b: b.snapshot(), sentA, sentB, resA, resB, threw };
}

describe("D-95 백그라운드 보내기 — 화면과 같은 규칙", () => {
  it("이름·순서·위치 지우기가 화면 쪽과 같다", () => {
    expect(sw.TAG).toBe(SYNC_TAG);
    const items = [item("o1", "checkOut", 5), item("r1", "submitFieldReport", 1), item("i1", "checkIn", 9), item("m1", "recordMaterial", 3), item("o2", "checkOut", 7, {}, { siteId: "site-b" }), item("i2", "checkIn", 2, {}, { siteId: "site-b" })];
    expect(sw.sendOrder(items).map((x) => x.id)).toEqual(sendOrder(items).map((x) => x.id));
    // 같은 현장 출근은 퇴근보다 먼저 (휴대폰 시계가 바뀌었어도)
    expect(sw.sendOrder(items).map((x) => x.id)).toEqual(["r1", "i2", "m1", "i1", "o1", "o2"]);
    const args = items[0].args;
    expect(sw.withoutLocation(args)).toEqual(withoutLocation(args));
    expect(sw.withoutLocation(args)).toMatchObject({ sample: null, noLocation: "skipped" });
    expect(sw.withoutLocation(args)).not.toHaveProperty("consent");
  });

  const cases: { name: string; items: OutboxItem[]; replies: Record<string, Reply> }[] = [
    { name: "모두 성공", items: [item("r1", "submitFieldReport", 1), item("i1", "checkIn", 2), item("o1", "checkOut", 3)], replies: {} },
    { name: "끊기기 직전 이미 저장된 보고(중복)는 보낸 것으로", items: [item("r1", "submitFieldReport", 1), item("r2", "submitFieldReport", 2)], replies: { r1: "duplicate" } },
    { name: "연결 안 됨 → 그 자리에서 멈춤", items: [item("r1", "submitFieldReport", 1), item("r2", "submitFieldReport", 2), item("r3", "submitFieldReport", 3)], replies: { r2: "network" } },
    { name: "서버 잠시 바쁨(500) → 멈춤", items: [item("r1", "submitFieldReport", 1), item("r2", "submitFieldReport", 2)], replies: { r1: "server" } },
    { name: "요청 제한(429) → 멈춤", items: [item("r1", "submitFieldReport", 1), item("r2", "submitFieldReport", 2)], replies: { r1: "busy" } },
    { name: "로그인 풀림 → 멈춤(보내지 못함으로 바꾸지 않음)", items: [item("r1", "submitFieldReport", 1), item("r2", "submitFieldReport", 2)], replies: { r1: "auth" } },
    { name: "첫 로그인 비밀번호 바꾸기 전 → 멈춤", items: [item("r1", "submitFieldReport", 1)], replies: { r1: "mustChange" } },
    { name: "다시 보내도 안 되는 기록 → 보내지 못함(출퇴근은 위치 지움) · 다음 것은 계속", items: [item("i1", "checkIn", 1), item("r1", "submitFieldReport", 2), item("m1", "recordMaterial", 3)], replies: { i1: "invalid", m1: "notfound" } },
    { name: "출근이 거부되면 그 현장 퇴근은 보내지 않음 · 다른 현장은 보냄", items: [item("i1", "checkIn", 1), item("o1", "checkOut", 2), item("i2", "checkIn", 3, {}, { siteId: "site-b" }), item("o2", "checkOut", 4, {}, { siteId: "site-b" })], replies: { i1: "invalid" } },
    { name: "이미 ‘보내지 못함’인 기록은 다시 보내지 않음", items: [item("r1", "submitFieldReport", 1, { failed: "예전 실패" }), item("r2", "submitFieldReport", 2)], replies: {} },
  ];
  for (const c of cases)
    it(`같은 결과: ${c.name}`, async () => {
      const r = await runBoth(c.items, c.replies);
      expect(r.b).toEqual(r.a);
      expect(r.sentB).toEqual(r.sentA);
      expect(r.resB?.failed ?? r.resA.failed).toBe(r.resA.failed);
      // 연결 안 됨·서버 바쁨이면 서비스워커는 실패로 끝내 브라우저가 나중에 다시 부르게 한다
      const stop = Object.values(c.replies).some((x) => x === "network" || x === "server" || x === "busy");
      expect(r.threw !== null).toBe(stop);
      if (stop) expect(r.resA.offline).toBe(true);
    });

  it("지금 로그인한 사람의 기록만 보낸다 — 같은 휴대폰을 쓰던 앞 사람 기록은 그대로 둔다", async () => {
    const mine = item("r1", "submitFieldReport", 1);
    const theirs = { ...item("r2", "submitFieldReport", 2), userId: "u-field2" };
    const r = await runBoth([mine, theirs], {});
    expect(r.sentB).toEqual(["r1"]);
    expect(r.b.map((x) => x.id)).toEqual(["r2"]);
  });

  it("로그인이 풀려 있으면(내 정보 401) 아무것도 보내지 않는다", async () => {
    const r = await runBoth([item("r1", "submitFieldReport", 1)], {}, null);
    expect(r.sentB).toEqual([]);
    expect(r.resB).toMatchObject({ sent: 0, stopped: "login" });
    expect(r.b.map((x) => x.id)).toEqual(["r1"]);
  });
});

/** 브라우저 Web Locks처럼 같은 이름은 차례로 (시험용) */
function mutex(): LockManagerLike & { held: () => boolean } {
  let tail: Promise<unknown> = Promise.resolve();
  let n = 0;
  return {
    held: () => n > 0,
    request<T>(name: string, fn: () => Promise<T>) {
      void name;
      const run = tail.then(async () => {
        n += 1;
        try {
          return await fn();
        } finally {
          n -= 1;
        }
      });
      tail = run.catch(() => {});
      return run;
    },
  };
}
/** 진짜 IndexedDB처럼 ‘있을 때만 바뀐 칸만’ 고쳐 쓰는 저장소 */
function patchStore(items: OutboxItem[]) {
  const map = new Map(items.map((i) => [i.id, structuredClone(i)]));
  const store: Required<OutboxStore> = {
    all: async () => [...map.values()].map((x) => structuredClone(x)),
    put: async (i) => void map.set(i.id, structuredClone(i)),
    remove: async (id) => void map.delete(id),
    patch: async (id, p) => {
      const cur = map.get(id);
      if (cur) map.set(id, structuredClone({ ...cur, ...p }));
    },
  };
  return { store, map };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("D-97 점검 — 앱과 서비스워커가 동시에 보내지 않는다", () => {
  it("이름이 같은 잠금을 쓴다", () => {
    expect(sw.LOCK).toBe(SEND_LOCK);
  });

  it("앱이 열린 채 신호가 돌아와 둘이 함께 시작해도, 기록마다 서버에 한 번만 간다 (사진을 두 번 올리지 않음)", async () => {
    const items = [item("r1", "submitFieldReport", 1), item("i1", "checkIn", 2), item("m1", "recordMaterial", 3)];
    const { store, map } = patchStore(items);
    const locks = mutex();
    const posts: string[] = [];
    // 앱 쪽 — 한 건 보내는 데 시간이 걸린다(약한 신호)
    const flushApp = makeFlusher(store, () => {}, () => locks);
    const app = flushApp(ME, async (_n, args) => {
      await tick();
      posts.push(String(args.idempotencyKey));
    });
    // 서비스워커 쪽 — 같은 순간 시작
    const swRun = sw.flushLocked(
      {
        ...store,
        fetch: async (url, init) => {
          if (url === "/api/auth/me") return new Response(JSON.stringify({ me: { id: ME } }), { status: 200 });
          await tick();
          posts.push(String((JSON.parse(String(init!.body)) as { args: { idempotencyKey: string } }).args.idempotencyKey));
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
      },
      locks,
    );
    const [a, b] = await Promise.all([app, swRun]);
    expect(posts.sort()).toEqual(["k-i1", "k-m1", "k-r1"]);
    expect(a.sent + b.sent).toBe(3);
    expect(map.size).toBe(0);
  });

  it("다른 쪽이 이미 보내 지운 기록은, 이쪽이 연결이 끊겨 실패해도 되살아나지 않는다", async () => {
    const { store, map } = patchStore([item("r1", "submitFieldReport", 1)]);
    const r = await flushWith(store, ME, async () => {
      map.delete("r1"); // 그 사이 서비스워커가 보냄
      throw new CommandError("서버에 연결할 수 없습니다.", "NETWORK");
    });
    expect(r.offline).toBe(true);
    expect(map.has("r1")).toBe(false);
  });

  it("보내는 도중 로그아웃으로 지운 위치 좌표가 오래된 사본으로 돌아오지 않는다 (앱·서비스워커 모두)", async () => {
    const a = patchStore([item("i1", "checkIn", 1)]);
    await flushWith(a.store, ME, async () => {
      await a.store.patch("i1", { args: withoutLocation(a.map.get("i1")!.args) }); // 로그아웃
      throw new CommandError("서버에 연결할 수 없습니다.", "NETWORK");
    });
    expect(a.map.get("i1")!.args.sample).toBeNull();
    expect(a.map.get("i1")!.tries).toBe(1);

    const b = patchStore([item("i1", "checkIn", 1)]);
    await sw
      .flush({
        ...b.store,
        fetch: async (url) => {
          if (url === "/api/auth/me") return new Response(JSON.stringify({ me: { id: ME } }), { status: 200 });
          await b.store.patch("i1", { args: withoutLocation(b.map.get("i1")!.args) });
          throw new TypeError("Failed to fetch");
        },
      })
      .catch(() => null);
    expect(b.map.get("i1")!.args.sample).toBeNull();
    expect(b.map.get("i1")!.tries).toBe(1);
  });
});
