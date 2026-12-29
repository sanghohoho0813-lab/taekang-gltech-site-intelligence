/**
 * 바뀐 만큼만 주고받기 (D-120) — 회사 자료가 쌓여도 화면이 매번 전부를 다시 받지 않게.
 *
 * 서버는 자료를 묶음(목록은 수백 건씩)으로 나눠 묶음마다 ‘내용 표시’를 붙여 보낸다. 화면은 다음 요청에 가진 표시를 함께 보내고,
 * 서버는 표시가 같은 묶음은 표시만 돌려준다. 합친 결과는 전부 받은 것과 똑같다 (시험이 확인).
 * 권한은 바뀌지 않는다: 서버는 늘 그 사람에게 보낼 자료를 먼저 정한 뒤 나눈다. 표시는 내용에서 나온 값이라 가진 척해도 덜 받을 뿐이다.
 */
import type { DemoDB } from "@/lib/domain/types";

export const HAVE_HEADER = "x-tk-have";
/** 화면을 연 사람 — 저장할 때 함께 보낸다 (D-124) */
export const ME_HEADER = "x-tk-me";
/** 처음(가진 것 없음)이라는 표시 — 이 머리말이 아예 없으면 예전 방식(전부)으로 답한다 */
export const HAVE_NONE = "-";
/** 이보다 길면 보내지 않고 전부 받는다 (요청 머리말 한도 안) */
export const HAVE_MAX = 8_000;

/** [표시] 만 있으면 ‘가진 그대로’, [표시, 내용] 이면 새 묶음 */
export type Part = [string] | [string, unknown];
/** 목록은 l(묶음 여러 개), 목록이 아닌 것은 v(하나) */
export type SyncField = { l: Part[] } | { v: Part };
export interface SyncBody {
  sync: 1;
  rev: number;
  db: Record<string, SyncField>;
}
/** 화면이 기억하는 것 — 자료와, 그 자료를 이루는 묶음 */
export interface SyncSnap {
  db: DemoDB;
  parts: Map<string, Map<string, unknown>>;
}

export const isSyncBody = (b: unknown): b is SyncBody => !!b && typeof b === "object" && (b as { sync?: unknown }).sync === 1 && !!(b as { db?: unknown }).db;

export function haveOf(snap: SyncSnap | null): string {
  if (!snap) return HAVE_NONE;
  const s = [...snap.parts].map(([k, m]) => `${k}:${[...m.keys()].join(".")}`).join(";");
  return s.length > HAVE_MAX || !s ? HAVE_NONE : s;
}

export function parseHave(h: string | null): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (!h || h === HAVE_NONE || h.length > HAVE_MAX) return out;
  for (const f of h.split(";")) {
    const i = f.indexOf(":");
    if (i > 0) out.set(f.slice(0, i), new Set(f.slice(i + 1).split(".")));
  }
  return out;
}

/** 받은 묶음 + 가진 묶음 = 새 자료. 가지고 있어야 할 묶음이 없으면 오류 — 부르는 쪽이 전부 다시 받는다 */
export function applySync(base: SyncSnap | null, body: SyncBody): SyncSnap {
  const db: Record<string, unknown> = {};
  const parts: SyncSnap["parts"] = new Map();
  for (const [key, field] of Object.entries(body.db)) {
    const mine = base?.parts.get(key);
    const got = new Map<string, unknown>();
    const take = (p: Part): unknown => {
      const had = mine?.has(p[0]) ?? false;
      if (p.length === 1 && !had) throw new Error(`sync: ${key}`);
      // 내용이 같으면 가지고 있던 것을 그대로 쓴다 (화면이 다시 그릴 것이 줄어든다)
      const v = had ? mine!.get(p[0]) : p[1];
      got.set(p[0], v);
      return v;
    };
    if ("v" in field) db[key] = take(field.v);
    else {
      const lists = field.l.map((p) => take(p) as unknown[]);
      const before = (base?.db as unknown as Record<string, unknown> | undefined)?.[key];
      const same = !!mine && mine.size === got.size && field.l.length === mine.size && [...mine.keys()].every((h, i) => h === field.l[i][0]) && Array.isArray(before) && before.length === lists.reduce((n, l) => n + l.length, 0);
      db[key] = same ? before : lists.length === 1 ? lists[0] : lists.flat();
    }
    parts.set(key, got);
  }
  return { db: db as unknown as DemoDB, parts };
}
