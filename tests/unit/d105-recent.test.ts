/** D-105: 긴 이력은 최근 몇 건만 — 무엇을 접고 무엇은 늘 보이는지 */
import { describe, expect, it } from "vitest";
import { olderIndexes } from "@/lib/ui/recent";

const hidden = <T,>(items: T[], limit: number, keep?: (x: T) => boolean) => [...olderIndexes(items, limit, keep)];

describe("D-105 최근 것만 보기", () => {
  it("앞의 N건만 남기고 나머지를 접는다", () => {
    expect(hidden([1, 2, 3, 4, 5, 6, 7, 8], 5)).toEqual([5, 6, 7]);
  });

  it("N건 이하이거나 한 건만 넘치면 접지 않는다 (단추 한 줄이나 한 건이나 자리가 같음)", () => {
    expect(hidden([], 5)).toEqual([]);
    expect(hidden([1, 2, 3, 4, 5], 5)).toEqual([]);
    expect(hidden([1, 2, 3, 4, 5, 6], 5)).toEqual([]);
  });

  it("늘 보여야 하는 것(못 받은 기성·오늘 넣은 것)은 뒤에 있어도 접지 않는다", () => {
    const rows = [0, 0, 0, 0, 0, 1, 0, 0, 1].map((unpaid, i) => ({ i, unpaid }));
    expect(hidden(rows, 5, (r) => !!r.unpaid)).toEqual([6, 7]);
    // 남은 접힐 것이 한 건뿐이면 다 보인다
    expect(hidden(rows.slice(0, 7), 5, (r) => !!r.unpaid)).toEqual([]);
  });
});
