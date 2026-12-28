/**
 * 긴 이력은 최근 몇 건만 (D-105) — 1년 쓰면 수십 줄이 되는 기성·입금·활동 이력.
 * - 최근 것이 앞에 오도록 정렬해서 넘긴다.
 * - keep: 앞쪽이 아니어도 늘 보여야 하는 것 (오늘 넣은 것 · 아직 못 받은 기성 · 위험한 현장).
 * - 한 건만 남으면 숨기지 않는다 — 단추 한 줄이나 한 건이나 자리가 같다.
 */
export function olderIndexes<T>(items: readonly T[], limit: number, keep?: (x: T) => boolean): Set<number> {
  const out = new Set<number>();
  items.forEach((x, i) => {
    if (i >= limit && !keep?.(x)) out.add(i);
  });
  return out.size < 2 ? new Set() : out;
}
