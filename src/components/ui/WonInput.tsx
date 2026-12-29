"use client";

import { useState, type ComponentProps } from "react";
import { wonBad, wonSettled, wonTyping } from "@/lib/domain/format";
import { cx, inputCls } from "./primitives";

export const WON_HELP = "숫자로 적거나 ‘18억’, ‘1억 8천만’처럼 적어 주세요";

/**
 * 돈을 적는 칸 — 화면 어디서나 같은 것을 쓴다 (D-126). 숫자만 치면 바로 쉼표, ‘1억 2천만’처럼 적으면 칸을 벗어날 때 숫자로.
 * 화면마다 글자를 지우기만 하던 칸에 ‘1억2천만’을 치면 12원으로 저장되던 문제. 금액은 wonOf(글)로 읽고,
 * 비워도 되는 칸은 wonBad(글)이면 저장을 막는다. quiet = 못 읽는 글 안내를 바깥(Field)에서 한다
 */
export function WonInput({ value, onText, className, quiet, ...rest }: Omit<ComponentProps<"input">, "value" | "onChange" | "type"> & { value: string; onText: (v: string) => void; quiet?: boolean }) {
  const [typing, setTyping] = useState(false);
  const bad = !quiet && !typing && wonBad(value);
  return (
    <div className="min-w-0">
      <input
        {...rest}
        inputMode={/^[\d,]*$/.test(value) ? "numeric" : "text"}
        autoComplete="off"
        aria-invalid={bad || undefined}
        className={cx(inputCls, "num text-right", className)}
        value={value}
        onChange={(e) => onText(wonTyping(e.target.value))}
        onFocus={(e) => {
          setTyping(true);
          rest.onFocus?.(e);
        }}
        onBlur={(e) => {
          setTyping(false);
          const t = wonSettled(value);
          if (t !== value) onText(t);
          rest.onBlur?.(e);
        }}
      />
      {bad && (
        <p className="mt-1 text-[0.78rem] font-semibold text-err" role="alert">
          {WON_HELP}
        </p>
      )}
    </div>
  );
}
