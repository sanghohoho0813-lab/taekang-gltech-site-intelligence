/**
 * 회사 자료를 묶음으로 나눠 바뀐 것만 보내기 (D-120) — 형식과 까닭은 lib/data/sync.ts.
 * 여기서는 이미 그 사람 몫으로 걸러진 자료(viewFor)만 다룬다.
 */
import { createHash } from "node:crypto";
import type { DemoDB } from "@/lib/domain/types";
import { parseHave } from "@/lib/data/sync";

/** 한 묶음의 크기(대략). 번호에서 나온 값으로 끊어, 앞이나 가운데에 끼어들어도 나머지 묶음은 그대로다 */
const CHUNK = 512;
/** 이만큼 길어지면 번호와 상관없이 끊는다 */
const CHUNK_MAX = 2048;

const mark = (text: string) => createHash("sha1").update(text).digest("base64url").slice(0, 12);

/** 번호 → 고르게 퍼진 수 (FNV-1a + 섞기) */
function spread(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

export function chunksOf(list: readonly unknown[]): [number, number][] {
  if (list.length <= CHUNK) return [[0, list.length]];
  const out: [number, number][] = [];
  let from = 0;
  for (let i = 1; i < list.length; i++) {
    const id = (list[i] as { id?: unknown } | null)?.id;
    if ((typeof id === "string" && spread(id) % CHUNK === 0) || i - from >= CHUNK_MAX) {
      out.push([from, i]);
      from = i;
    }
  }
  out.push([from, list.length]);
  return out;
}

interface Piece {
  at: [number, number];
  mark: string;
}
/** 같은 목록(고치지 않고 새로 만드는 것이 원칙)은 표시를 다시 셈하지 않는다 */
const MARKS = new WeakMap<readonly unknown[], Piece[]>();

/** 보낼 글 조각들. 이어 붙이면 JSON 하나 */
export function syncPieces(view: DemoDB, haveHeader: string | null, head: Record<string, unknown>): string[] {
  const have = parseHave(haveHeader);
  const out: string[] = [];
  const headText = JSON.stringify({ ...head, sync: 1 });
  out.push(`${headText.slice(0, -1)},"db":{`);
  let first = true;
  for (const [key, value] of Object.entries(view)) {
    if (value === undefined || typeof value === "function") continue;
    const mine = have.get(key);
    out.push(`${first ? "" : ","}${JSON.stringify(key)}:`);
    first = false;
    if (!Array.isArray(value)) {
      const text = JSON.stringify(value);
      const m = mark(text);
      out.push(mine?.has(m) ? `{"v":["${m}"]}` : `{"v":["${m}",${text}]}`);
      continue;
    }
    const known = MARKS.get(value);
    const pieces: Piece[] = [];
    out.push('{"l":[');
    (known?.map((p) => p.at) ?? chunksOf(value)).forEach((at, i) => {
      const old = known?.[i].mark;
      if (i) out.push(",");
      if (old && mine?.has(old)) {
        pieces.push(known![i]);
        out.push(`["${old}"]`);
        return;
      }
      const text = JSON.stringify(at[0] === 0 && at[1] === value.length ? value : value.slice(at[0], at[1]));
      const m = old ?? mark(text);
      pieces.push({ at, mark: m });
      out.push(mine?.has(m) ? `["${m}"]` : `["${m}",${text}]`);
    });
    out.push("]}");
    if (!known) MARKS.set(value, pieces);
  }
  out.push("}}");
  return out;
}
