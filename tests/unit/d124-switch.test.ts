/**
 * D-124 — 같은 브라우저에서 사람이 바뀔 때 · 늦게 다시 보낸 저장 · DB를 예전으로 되돌린 뒤.
 * 실제 화면 저장소(store.ts)와 실제 API 경로를 이어, 브라우저 자리만 흉내 낸다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dropTestDatabase, testDatabaseUrl } from "./testDb";

process.env.NEXT_PUBLIC_DATA_MODE = "live";
process.env.DATABASE_URL = await testDatabaseUrl("d124");

const went: string[] = [];
let path = "/finance";
let cookie = "";
/** 답을 잠깐 붙잡아 두기 (순서가 뒤바뀌는 경우) */
let hold: ((url: string) => Promise<void> | void) | null = null;
let down = false;
const calls: { url: string; status: number }[] = [];
const loc = { get pathname() { return path; }, search: "", hash: "", replace: (u: string) => void went.push(u), assign: (u: string) => void went.push(u) };
const { NextRequest } = await import("next/server");
const svc = await import("@/server/service");
const auth = await import("@/server/auth");
const { forgetState } = await import("@/server/stateCache");
const { getDb } = await import("@/server/sql");
const { storageUse } = await import("@/server/storage");
const state = await import("@/app/api/state/route");
const commands = await import("@/app/api/commands/route");
// 시험용 DB는 창이 있으면 브라우저로 여기고 다르게 뜬다 — 먼저 연다
await getDb();
vi.stubGlobal("window", { addEventListener: () => {}, setInterval: () => 0, setTimeout: (f: () => void, ms: number) => (ms === 1500 ? f() : undefined, 0), clearTimeout: () => {}, location: loc, localStorage: { getItem: () => null, setItem: () => {} }, parent: null });
vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, documentElement: { dataset: {}, style: { setProperty: () => {} } } });
vi.stubGlobal("fetch", async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
  if (down) throw new TypeError("Failed to fetch");
  const req = new NextRequest(`https://t.test${url}`, { method: init.method ?? "GET", headers: { ...init.headers, cookie: `tk_session=${cookie}` }, body: init.body });
  const r = url.startsWith("/api/state") ? await state.GET(req) : await commands.POST(req);
  calls.push({ url, status: r.status });
  await hold?.(url);
  return r;
});
const store = await import("@/lib/data/store");

const PW = "Taekang2026!";
const session = async (email: string) => {
  const r = await auth.login(email, PW);
  if (!r.ok) throw new Error(r.error);
  return r.token;
};
let ceo = "";
let field = "";
let companyId = "";
const last = () => calls[calls.length - 1];
const settled = () => new Promise((r) => setTimeout(r, 30));

beforeAll(async () => {
  await svc.setupCompany({ companyName: "가상회사", name: "대표", email: "ceo@taekang.test", password: PW, withDemoData: true });
  ceo = await session("ceo@taekang.test");
  field = await session("field@demo.local");
  companyId = (await auth.memberFromToken(ceo))!.companyId;
  cookie = ceo;
  store.getDb();
  await store.liveFetch();
});
afterAll(async () => {
  await (await getDb()).close();
  await dropTestDatabase(process.env.DATABASE_URL!);
});

describe("같은 브라우저에서 다른 사람이 로그인하면", () => {
  it("바뀐 것이 없으면 204 — 같은 사람이면 그대로 가볍다", async () => {
    expect(store.getDb().billings.length).toBeGreaterThan(0);
    await store.liveFetch();
    expect(last().status).toBe(204);
  });
  it("앞사람이 적은 것을 뒷사람 이름으로 저장하지 않는다 · 앞사람 것으로 다시 보낼 수 있게 ‘연결 안 됨’으로 알린다", async () => {
    const [{ n }] = await (await getDb()).query<{ n: number }>(`select count(*)::int as n from records where collection = 'reports'`);
    cookie = field;
    const site = store.getDb().sites[0].id;
    await expect(store.run("submitFieldReport", { idempotencyKey: "sw-1", siteId: site, reportDate: "2026-12-01", workDone: "앞사람이 적던 보고" } as never)).rejects.toMatchObject({ code: "NETWORK" });
    expect(last().status).toBe(409);
    expect((await (await getDb()).query<{ n: number }>(`select count(*)::int as n from records where collection = 'reports'`))[0].n).toBe(n);
    expect(went.pop()).toBe("/");
    cookie = ceo;
    await store.liveFetch();
  });
  it("회사 자료가 그대로여도 앞사람 자료를 지우고 새 사람의 첫 화면으로 간다", async () => {
    expect(store.getDb().me).toBeTruthy();
    went.length = 0;
    cookie = field;
    await store.liveFetch();
    expect(last().status).toBe(200);
    expect(store.getDb()).toBeNull();
    expect(went).toEqual(["/"]);
    // 새로 연 화면은 현장 직원 몫만
    await store.liveFetch();
    expect(store.getDb().billings).toEqual([]);
    cookie = ceo;
    await store.liveFetch();
    await store.liveFetch();
    expect(store.getDb().billings.length).toBeGreaterThan(0);
  });
  it("맡은 현장이 바뀌면 자료 번호가 같아도 다시 준다", async () => {
    const m = (await auth.memberFromToken(field))!;
    expect(svc.viewerKey(m)).not.toBe(svc.viewerKey({ ...m, siteIds: [...m.siteIds, "site-new"] }));
    expect(svc.viewerKey(m)).not.toBe(svc.viewerKey({ ...m, role: "manager" }));
    expect(svc.viewerKey(m)).toBe(svc.viewerKey({ ...m }));
    // 예전 화면(표시를 보내지 않음)에는 예전처럼
    const rev = await svc.currentRev(companyId);
    const get = async (q: string) => (await state.GET(new NextRequest(`https://t.test/api/state?rev=${rev}${q}`, { headers: { cookie: `tk_session=${field}` } }))).status;
    expect([await get(""), await get(`&who=${svc.viewerKey(m)}`), await get("&who=other")]).toEqual([204, 204, 200]);
  });
});

describe("DB를 예전 시점으로 되돌린 뒤", () => {
  it("저장한 것이 화면에 보인다 · 늦게 온 옛 답은 여전히 버린다", async () => {
    const pg = await getDb();
    const rate = () => store.getDb().settings?.laborDayRate;
    await store.run("setCompanySettings", { laborDayRate: 301_000 });
    await store.run("setCompanySettings", { laborDayRate: 302_000 });
    // 늦게 온 옛 답: 읽는 중에 저장이 먼저 끝난다
    await pg.query(`update companies set rev = rev + 1 where id = $1`, [companyId]);
    let release = () => {};
    hold = (url) => (url.startsWith("/api/state") ? new Promise((r) => (release = r)) : undefined);
    const slow = store.liveFetch();
    await settled();
    hold = null;
    await store.run("setCompanySettings", { laborDayRate: 303_000 });
    release();
    await slow;
    expect(rate()).toBe(303_000);
    // 되돌리기: 번호가 내려간다
    await pg.query(`update companies set rev = rev - 3 where id = $1`, [companyId]);
    forgetState();
    await store.run("setCompanySettings", { laborDayRate: 312_345 });
    expect(rate()).toBe(312_345);
    await store.liveFetch();
    expect(last().status).toBe(204);
  });
  it("받고 있는 답이 있을 때 다시 읽으라고 하면, 끝난 뒤 한 번 더 읽는다", async () => {
    let release = () => {};
    hold = () => new Promise((r) => (release = r));
    const n = calls.length;
    void store.liveFetch();
    await settled();
    const again = store.liveFetch(true);
    hold = null;
    release();
    await again;
    expect(calls.length).toBe(n + 2);
  });
});

describe("저장 단추를 두 번 누르면 (D-126)", () => {
  it("한 번만 보내고 둘 다 같은 답을 받는다 · 끝난 뒤 같은 번호로 또 보내면 서버가 막는다", async () => {
    cookie = ceo;
    await store.liveFetch(true);
    const site = store.getDb().sites[0].id;
    const args = { siteId: site, amount: 1_000_000, billedDate: "2026-12-01", idempotencyKey: "twice-1" } as never;
    const n = calls.length;
    const before = store.getDb().billings.length;
    const [a, b] = await Promise.all([store.run("addBilling", args), store.run("addBilling", args)]);
    expect(calls.slice(n).filter((c) => c.url === "/api/commands")).toHaveLength(1);
    expect(a).toBe(b);
    expect(store.getDb().billings.length).toBe(before + 1);
    await expect(store.run("addBilling", args)).rejects.toMatchObject({ code: "DUPLICATE" });
  });
  it("보내는 사이 금액을 고쳐 다시 누르면 — 고친 금액이 저장된 줄 알게 하지 않는다", async () => {
    const site = store.getDb().sites[0].id;
    const args = { siteId: site, amount: 1_000_000, billedDate: "2026-12-02", idempotencyKey: "twice-2" };
    const before = store.getDb().billings.length;
    const [a, b] = await Promise.allSettled([store.run("addBilling", args as never), store.run("addBilling", { ...args, amount: 10_000_000 } as never)]);
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect((a.status === "rejected" ? a : (b as PromiseRejectedResult)).reason).toMatchObject({ code: "DUPLICATE" });
    await store.liveFetch(true);
    expect(store.getDb().billings.length).toBe(before + 1);
  });
});

describe("서버까지 닿지 않을 때 (D-125)", () => {
  it("한 번 놓친 것으로는 말하지 않고, 이어서 못 받으면 보이는 것이 언제 자료인지 알린다 · 다시 닿으면 사라진다", async () => {
    await store.liveFetch();
    down = true;
    await store.liveFetch();
    expect(store.liveState().stale).toBeNull();
    await store.liveFetch();
    expect(store.liveState()).toMatchObject({ error: expect.stringContaining("연결할 수 없습니다"), stale: expect.stringMatching(/^2/) });
    expect(store.getDb().billings.length).toBeGreaterThan(0);
    down = false;
    await store.liveFetch();
    expect(store.liveState()).toMatchObject({ error: null, stale: null });
  });
});

describe("오래 보관했다가 다시 보낸 기록", () => {
  it("그사이 저장이 700건 넘게 있었어도, 서버가 새로 떠도 두 번 저장되지 않는다", async () => {
    const m = (await auth.memberFromToken(ceo))!;
    const args = { idempotencyKey: "late-1", siteId: "site-a", reportDate: "2026-12-01", workDone: "답을 못 받은 보고" };
    await svc.executeCommand(m, "submitFieldReport", args);
    const pg = await getDb();
    await pg.query(`update company_state set idempotency_keys = idempotency_keys || (select jsonb_agg('f-' || i) from generate_series(1, 700) i) where company_id = $1`, [companyId]);
    forgetState();
    await svc.executeCommand(m, "setCompanySettings", { laborDayRate: 305_000 });
    forgetState();
    await expect(svc.executeCommand(m, "submitFieldReport", args)).rejects.toMatchObject({ code: "DUPLICATE" });
  });
});

describe("저장 공간 재기는 저장을 늦추지 않는다", () => {
  const use = { total: 5, photos: 1, count: 1, recent: 1, since: null };
  it("오래 걸리면 1.5초만 기다리고, 1분 동안은 다시 기다리지 않는다 · 늦게 끝난 값은 다음부터 쓴다", async () => {
    let done = (_: typeof use) => {};
    const slow = vi.fn(() => new Promise<typeof use>((r) => (done = r)));
    const t0 = Date.now();
    expect(await storageUse("slow", 1_000, slow)).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(2_500);
    const t1 = Date.now();
    await storageUse("slow", 2_000, slow);
    expect(Date.now() - t1).toBeLessThan(200);
    expect(slow).toHaveBeenCalledTimes(1);
    done(use);
    await settled();
    expect(await storageUse("slow", 3_000, slow)).toEqual(use);
  });
  it("재지 못하면 1분 뒤에 다시 · 먼저 잰 값은 남긴다", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const m = vi.fn<() => Promise<typeof use>>().mockResolvedValueOnce(use).mockRejectedValue(new Error("no"));
    expect(await storageUse("bad", 0, m)).toEqual(use);
    expect(await storageUse("bad", 11 * 60_000, m)).toEqual(use);
    expect(await storageUse("bad", 11 * 60_000 + 30_000, m)).toEqual(use);
    expect(m).toHaveBeenCalledTimes(2);
    await storageUse("bad", 13 * 60_000, m);
    expect(m).toHaveBeenCalledTimes(3);
    err.mockRestore();
  });
});
