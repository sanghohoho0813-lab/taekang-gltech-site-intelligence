"use client";

/** 대표 보고서 ‘보기’ — 누계(지금) · 한 해 · 한 달. 세 화면이 같은 칸을 쓴다 (D-83 달별 · D-107 한 해) */
import { cx, inputCls } from "@/components/ui/primitives";

export function ReportPicker({ value, years, months, today, onPick, focus }: { value: string; years: number[]; months: string[]; today: string; onPick: (v: string) => void; focus?: boolean }) {
  return (
    <label className="inline-flex items-center gap-1.5 text-[0.84rem] font-semibold text-ink-2">
      보기
      <select className={cx(inputCls, "h-10 w-auto py-1")} value={value} autoFocus={focus} onChange={(e) => onPick(e.target.value)} data-testid="report-month">
        <option value="">누계 (지금)</option>
        <optgroup label="한 해">
          {years.map((y) => (
            <option key={y} value={String(y)}>
              {y}년 전체{String(y) === today.slice(0, 4) ? " (진행 중)" : ""}
            </option>
          ))}
        </optgroup>
        <optgroup label="한 달">
          {months.map((m) => (
            <option key={m} value={m}>
              {m.slice(0, 4)}년 {Number(m.slice(5))}월{m === today.slice(0, 7) ? " (진행 중)" : ""}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
}
