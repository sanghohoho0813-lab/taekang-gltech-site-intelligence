/**
 * D-97 로그인 기록·본사 계정 로그인 알림 — 활동 이력에 ‘로그인 — 기기’(주소·기기 고유값 없음),
 * 대표·본사 관리자에게만 본인 휴대폰 알림, 현장 직원·발주처는 이력만
 */
import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dropTestDatabase, testDatabaseUrl } from "./testDb";

process.env.DATABASE_URL = await testDatabaseUrl("d97login");
delete process.env.VAPID_PUBLIC_KEY;
delete process.env.VAPID_PRIVATE_KEY;
const svc = await import("@/server/service");
const auth = await import("@/server/auth");
const push = await import("@/server/push");
const { getDb } = await import("@/server/sql");

type Member = Awaited<ReturnType<typeof auth.memberFromToken>> & object;
const PW = "Taekang2026!";
let ceo: Member;
let manager: Member;
let field: Member;
const sent: { endpoint: string; payload: { title: string; body: string; url: string } }[] = [];
const b64u = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fakeSub() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${b64u(randomBytes(12))}`, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(randomBytes(16)) } };
}
async function loginAs(email: string) {
  const r = await auth.login(email, PW);
  if (!r.ok) throw new Error(r.error);
  return (await auth.memberFromToken(r.token))!;
}
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const GALAXY = "Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36";
const PC = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const DB_URL = process.env.DATABASE_URL!;
afterAll(async () => {
  push.setPushSender(null);
  await (await getDb()).close();
  await dropTestDatabase(DB_URL);
});
beforeAll(async () => {
  await svc.setupCompany({ companyName: "(주)태강지엘텍", name: "대표", email: "ceo@d97.test", password: PW, withDemoData: true });
  ceo = await loginAs("ceo@d97.test");
  manager = await loginAs("manager@demo.local");
  field = await loginAs("field@demo.local");
  push.setPushSender(async (sub, payload) => {
    sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    return { statusCode: 201 };
  });
});

describe("D-97 로그인 기록", () => {
  it("기기 요약은 종류·브라우저 이름만", () => {
    expect(svc.loginDevice(IPHONE)).toBe("아이폰 · Safari 18.1");
    expect(svc.loginDevice(GALAXY)).toBe("안드로이드 휴대폰 · 삼성 인터넷 27");
    expect(svc.loginDevice(PC)).toBe("PC · Chrome 131");
    expect(svc.loginDevice("")).toBe("PC · 알 수 없는 브라우저");
  });

  it("대표 로그인 → 활동 이력 ‘로그인 — 기기’ + 대표 휴대폰에만 알림(누르면 내 계정)", async () => {
    const ceoSub = fakeSub();
    const fieldSub = fakeSub();
    await push.saveSubscription(ceo, ceoSub);
    await push.saveSubscription(field, fieldSub);
    sent.length = 0;
    const r = await svc.recordLogin(ceo, GALAXY, new Date("2026-12-08T00:42:00Z"));
    expect(r).toEqual({ device: "안드로이드 휴대폰 · 삼성 인터넷 27", notified: 1 });
    expect(sent.map((s) => s.endpoint)).toEqual([ceoSub.endpoint]);
    expect(sent[0].payload).toMatchObject({ title: "내 계정에 새로 로그인했습니다", url: "/account" });
    expect(sent[0].payload.body).toContain("09:42");
    expect(sent[0].payload.body).toContain("비밀번호를 바꾸세요");
    const today = (await import("@/lib/domain/format")).todayIso();
    const { logs } = await svc.listActivity(ceo, { from: "2026-12-01", to: today > "2026-12-08" ? today : "2026-12-08", type: "login" });
    const log = logs.find((l) => l.by === ceo.id);
    expect(log).toMatchObject({ type: "login", summary: "로그인 — 안드로이드 휴대폰 · 삼성 인터넷 27", link: "/audit" });
    // 사용자 에이전트 원문·주소는 남기지 않는다
    expect(JSON.stringify(logs)).not.toContain("SM-S921N");
  });

  it("본사 관리자도 알림, 현장 직원·발주처는 이력만(알림 없음)", async () => {
    await push.saveSubscription(manager, fakeSub());
    sent.length = 0;
    expect((await svc.recordLogin(manager, PC)).notified).toBe(1);
    expect((await svc.recordLogin(field, IPHONE)).notified).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it("로그인 기록은 화면 데이터 버전(rev)을 올리지 않는다 (로그인마다 모든 화면이 다시 받지 않게)", async () => {
    const before = await svc.currentRev(ceo.companyId);
    await svc.recordLogin(field, IPHONE);
    expect(await svc.currentRev(ceo.companyId)).toBe(before);
  });
});
