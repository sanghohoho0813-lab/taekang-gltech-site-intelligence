/**
 * D-97 휴대폰 점검 ‘앱을 닫아도 보내기’ — 지원 안 함(아이폰)은 판정에 넣지 않고 쓰는 법만, 설정에서 막힘은 확인 권장, 서버는 새 항목을 받는다
 */
import { describe, expect, it } from "vitest";
import { DEVICE_CHECK_KEYS, DEVICE_CHECK_LABEL, deviceFix, deviceVerdict } from "@/lib/domain/device";
import { reportDeviceCheck } from "@/lib/data/deviceCommands";
import { createSeed } from "@/lib/data/seed";

describe("D-97 휴대폰 점검 — 앱을 닫아도 보내기", () => {
  it("항목이 있고 이름이 쉬운 말", () => {
    expect(DEVICE_CHECK_KEYS).toContain("bgsend");
    expect(DEVICE_CHECK_LABEL.bgsend).toBe("앱을 닫아도 보내기");
  });
  it("아이폰(지원 안 함)은 판정을 낮추지 않고, 앱을 열면 보낸다고 알려 준다", () => {
    expect(deviceVerdict({ items: { network: "ok", bgsend: "skip" } })).toBe("ready");
    expect(deviceFix("bgsend", "skip", "ios")).toContain("앱을 한 번 열어 주세요");
    expect(deviceFix("bgsend", "skip", "other")).toContain("크롬이나 삼성 인터넷");
  });
  it("설정에서 막힘은 확인 권장 + 켜는 방법, 됨은 안내 없음", () => {
    expect(deviceVerdict({ items: { network: "ok", bgsend: "warn" } })).toBe("warn");
    expect(deviceFix("bgsend", "warn", "android")).toContain("백그라운드 동기화");
    expect(deviceFix("bgsend", "ok", "android")).toBe("");
  });
  it("서버(명령)가 새 항목을 받아 저장한다 — 예전 앱(항목 없음)도 그대로", () => {
    const db = createSeed();
    const ctx = { userId: "u-field", now: new Date("2026-12-08T01:00:00Z") };
    const a = reportDeviceCheck(db, { platform: "android", browser: "삼성 인터넷 27", items: { network: "ok", push: "ok", bgsend: "ok" } }, ctx);
    expect(a.db.deviceChecks!.find((c) => c.userId === "u-field")!.items.bgsend).toBe("ok");
    const b = reportDeviceCheck(db, { platform: "ios", browser: "Safari 18", items: { network: "ok" } }, ctx);
    expect(b.result.verdict).toBe("ready");
  });
});
