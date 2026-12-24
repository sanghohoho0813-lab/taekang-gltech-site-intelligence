"use client";

/** 대표·관리자 — 처리 대기 (계약 모듈 05: 보고 미처리·근태 예외·작업지시 지연·인건비 불일치·고객 요청) */
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { DemoDB } from "@/lib/domain/types";
import { todayIso } from "@/lib/domain/format";
import { pendingItems, type PendingItem } from "@/lib/domain/pending";
import { IS_LIVE } from "@/lib/mode";
import { useMe } from "@/lib/data/hooks";
import { Card, CardHeader, cx } from "@/components/ui/primitives";

/** 처리 대기 목록 — 대시보드 맨 위 ‘오늘 처리할 일 N건’과 같은 숫자 (D-104) */
export function usePendingItems(db: DemoDB) {
  // 목록 계산은 lib/domain/pending.ts — 아침 알림도 같은 계산을 쓴다 (D-72)
  const { role } = useMe();
  // 자료가 바뀔 때만 다시 센다 (5초 동기화마다 숫자 맞추기 점검까지 다시 돌지 않게 · D-85)
  const today = todayIso();
  return useMemo(() => pendingItems(db, today, IS_LIVE, role), [db, today, role]);
}

export function PendingBoard({ items }: { items: PendingItem[] }) {
  const total = items.reduce((a, b) => a + b.n, 0);
  // 0건 칸은 접어 둔다 — 할 일만 보이게 (D-104). ‘0건 항목 보기’로 무엇을 확인했는지는 볼 수 있다
  const [showZero, setShowZero] = useState(false);
  const todo = items.filter((it) => it.n > 0);
  const zero = items.length - todo.length;
  const shown = showZero ? items : todo;
  return (
    <Card data-testid="pending-board" id="pending" className="scroll-mt-24">
      <CardHeader
        title={total ? `처리 대기 ${total}건` : "처리 대기 없음"}
        sub={total ? "본사가 확인·처리할 일 — 누르면 그 화면으로" : "본사가 확인·처리할 일을 모두 처리했습니다"}
        right={
          zero > 0 && (
            <button type="button" onClick={() => setShowZero(!showZero)} aria-expanded={showZero} className="press rounded-full px-2.5 py-1 text-[0.78rem] font-semibold text-ink-3 hover:bg-surface-3" data-testid="pending-show-zero">
              {showZero ? "0건 항목 숨기기" : `0건 항목 ${zero}개 보기`}
            </button>
          )
        }
      />
      {shown.length > 0 && (
        <ul className="flex flex-wrap gap-px border-t border-line bg-line">
          {shown.map((it) => (
            <li key={it.key} className="min-w-[15rem] flex-1 bg-surface">
              <Link href={it.href} className="row-hover flex items-center gap-2 px-5 py-3" data-testid={`pending-${it.key}`}>
                <span className="min-w-0 flex-1 text-[0.86rem] font-semibold text-ink-2">{it.label}</span>
                <b className={cx("num text-[1.2rem]", it.n ? "text-err" : "text-ink-3")}>{it.n}</b>
                <ChevronRight size={16} className="text-ink-3" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
