/**
 * D-125 — 운영판 화면에 시연용 가상 자료와 저장 규칙이 다시 실리지 않게.
 * 화면(src/app · src/components · 공용 lib)이 큰 자료(seed.ts)나 명령 목록(registry.ts)을 바로 부르면,
 * 현장 휴대폰이 처음 열 때 받는 양이 조용히 늘어난다. 브라우저 쪽에서 부를 수 있는 길은 demoEngine 하나뿐이다.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as engine from "@/lib/data/demoEngine";
import * as live from "@/lib/data/demoEngine.live";

const ROOT = join(__dirname, "../../src");
const files = (readdirSync(ROOT, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => f.replace(/\\/g, "/"));

describe("운영판 화면이 받는 것", () => {
  it("큰 시연 자료와 명령 목록을 화면에서 바로 부르지 않는다", () => {
    // 시연용 발주처 미리보기(samplePortal)는 그 화면에서만 받는다
    const ok = (f: string) => f.startsWith("server/") || f.startsWith("app/api/") || ["lib/data/demoEngine.ts", "lib/data/samplePortal.ts", "lib/data/dailyJobs.ts"].includes(f);
    const bad = files
      .filter((f) => !ok(f))
      .filter((f) => /^import (?!type)[^;]*from "(@\/lib\/data|\.)\/(seed|registry)";/m.test(readFileSync(join(ROOT, f), "utf8")));
    expect(bad).toEqual([]);
  });
  it("바꿔 끼우는 빈자리는 이름이 모두 같고, 잘못 부르면 조용히 넘어가지 않는다", () => {
    expect(Object.keys(live).sort()).toEqual(Object.keys(engine).sort());
    expect(() => live.createSeed()).toThrow("시연용 자료");
  });
  it("운영판을 만들 때만, 브라우저 쪽만 바꿔 끼운다", () => {
    const cfg = readFileSync(join(ROOT, "../next.config.ts"), "utf8");
    expect(cfg).toContain('process.env.NEXT_PUBLIC_DATA_MODE === "live"');
    expect(cfg).toContain('"@/lib/data/demoEngine": { browser: "./src/lib/data/demoEngine.live.ts" }');
    expect(readFileSync(join(ROOT, "lib/data/store.ts"), "utf8")).toContain('from "@/lib/data/demoEngine"');
  });
  it("QR 읽는 부품은 첫 화면과 함께 받지 않는다", () => {
    const bad = files.filter((f) => /^import [^;]*from "jsqr";/m.test(readFileSync(join(ROOT, f), "utf8")));
    expect(bad).toEqual([]);
  });
});
