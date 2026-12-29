/** D-120: 바뀐 묶음만 받아 합친 자료가, 전부 받은 자료와 늘 똑같다 · 큰 답은 흘려보낸다 */
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { applySync, haveOf, HAVE_HEADER, HAVE_NONE, parseHave, type SyncBody, type SyncSnap } from "@/lib/data/sync";
import type { DemoDB } from "@/lib/domain/types";
import { stateJson } from "@/server/http";
import { chunksOf, syncPieces } from "@/server/stateSync";

let seed = 11;
const R = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
type Bag = Record<string, { id: string; [k: string]: unknown }[]>;
const plain = (db: DemoDB) => JSON.parse(JSON.stringify(db)) as DemoDB;
const send = (view: DemoDB, have: string | null) => {
  const text = syncPieces(view, have, { rev: view.rev }).join("");
  return { body: JSON.parse(text) as SyncBody, size: text.length };
};

/** 출퇴근 6천 · 보고 3천 건이 쌓인 회사 */
function big(): DemoDB {
  const db = createSeed(new Date("2026-12-10T03:00:00Z"));
  const b = db as unknown as Bag;
  const a = b.attendance[0] ?? { id: "at" };
  b.attendance = Array.from({ length: 6000 }, (_, i) => ({ ...a, id: `at-${i}`, note: `메모 ${i}` }));
  b.reports = Array.from({ length: 3000 }, (_, i) => ({ ...b.reports[0], id: `rp-${3000 - i}`, note: `“따옴표”·줄\n바꿈 ${i}` }));
  return db;
}

describe("바뀐 만큼만 주고받기", () => {
  it("넣기·고치기·지우기·끼워 넣기를 200번 섞어도 합친 자료 = 전부 받은 자료", () => {
    let db = big();
    let snap: SyncSnap | null = null;
    let small = 0;
    const whole = send(db, HAVE_NONE).size;
    for (let i = 0; i < 200; i++) {
      const { body, size } = send(db, haveOf(snap));
      if (i && size < whole / 5) small++;
      snap = applySync(snap, body);
      if (i % 10 === 0 || i < 5) expect(snap.db).toEqual(plain(db));
      else expect((snap.db as unknown as Bag).attendance.length).toBe((db as unknown as Bag).attendance.length);
      const next = { ...db, rev: db.rev + 1 } as unknown as Bag & DemoDB;
      const key = ["attendance", "reports", "costEntries", "billings"][Math.floor(R() * 4)];
      const list = [...next[key]];
      const at = Math.floor(R() * list.length);
      const what = R();
      if (what < 0.3) list.push({ ...list[0], id: `new-${i}` });
      else if (what < 0.5) list.unshift({ ...list[0], id: `top-${i}` });
      else if (what < 0.6) list.splice(at, 0, { ...list[0], id: `mid-${i}` });
      else if (what < 0.75) list.splice(at, 1);
      else list[at] = { ...list[at], note: `고침 ${i}` };
      next[key] = list;
      if (R() < 0.1) next.settings = { ...next.settings, helpName: `이름 ${i}` } as DemoDB["settings"];
      if (R() < 0.05) delete (next as unknown as Record<string, unknown>).materialMoves;
      db = next;
    }
    expect(small).toBeGreaterThan(190);
  }, 30_000);

  it("바뀌지 않은 목록은 가지고 있던 것 그대로 (화면이 다시 그리지 않게) · 빈 목록과 없는 값도 맞다", () => {
    const db = big();
    const one = applySync(null, send(db, HAVE_NONE).body);
    const two = applySync(one, send({ ...db, rev: 2, billings: [], me: "u-ceo" } as DemoDB, haveOf(one)).body);
    expect(two.db.attendance).toBe(one.db.attendance);
    expect(two.db.reports).toBe(one.db.reports);
    expect(two.db.billings).toEqual([]);
    expect(two.db.rev).toBe(2);
    expect(haveOf(two).length).toBeLessThan(4000);
  });

  it("가지고 있지 않은 묶음을 ‘가진 그대로’라고 하면 오류 — 틀린 자료를 만들지 않는다", () => {
    const db = big();
    const one = applySync(null, send(db, HAVE_NONE).body);
    const { body } = send({ ...db, rev: 9 } as DemoDB, haveOf(one));
    expect(() => applySync(null, body)).toThrow();
    expect(parseHave(null).size).toBe(0);
    expect(parseHave("엉터리;:;a").size).toBe(0);
    expect(parseHave("a:".padEnd(9000, "x")).size).toBe(0);
  });

  it("묶음 하나는 2,048건을 넘지 않고 빠짐없이 이어진다", () => {
    for (const list of [[], [{ id: "a" }], Array.from({ length: 9000 }, (_, i) => ({ id: `x${i}` })), Array.from({ length: 9000 }, () => ({}))]) {
      const c = chunksOf(list);
      expect(c[0][0]).toBe(0);
      expect(c[c.length - 1][1]).toBe(list.length);
      c.forEach(([a, b], i) => {
        expect(b - a).toBeLessThanOrEqual(2048);
        if (i) expect(a).toBe(c[i - 1][1]);
      });
    }
  });
});

describe("큰 답은 흘려보낸다 (서버 한도 4.5MB)", () => {
  const req = (h: Record<string, string>) => new NextRequest("https://t.test/api/state", { headers: h });
  it("예전 화면(머리말 없음)에는 전부를 예전 모양 그대로 — 길이를 미리 말하지 않고, 압축은 앞단에 맡긴다", async () => {
    const db = big();
    const r = stateJson(req({ "accept-encoding": "gzip, br" }), db, { rev: db.rev, who: "w" });
    expect(r.headers.get("content-length")).toBeNull();
    expect(r.headers.get("content-encoding")).toBeNull();
    expect(await r.json()).toEqual({ rev: db.rev, who: "w", db: plain(db) });
  });
  it("명령의 답에도 바뀐 묶음만 · 결과가 함께 온다", async () => {
    const db = big();
    const body = (await stateJson(req({ [HAVE_HEADER]: HAVE_NONE }), db, { rev: 3, who: "w", result: { ok: "가" } }).json()) as SyncBody & { result: unknown };
    expect(body.result).toEqual({ ok: "가" });
    const snap = applySync(null, body);
    expect(snap.db).toEqual(plain(db));
    const text = await stateJson(req({ [HAVE_HEADER]: haveOf(snap) }), db, { rev: 3, who: "w" }).text();
    expect(text.length).toBeLessThan(5000);
    expect(applySync(snap, JSON.parse(text) as SyncBody).db).toEqual(plain(db));
  });
});
