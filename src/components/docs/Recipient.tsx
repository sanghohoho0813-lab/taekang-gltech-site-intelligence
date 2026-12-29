"use client";

/**
 * 거래처에 나가는 문서의 ‘받는 곳’ (D-116) — 현장에 적은 이름으로 ‘귀중/귀하’를 붙이지만, 이름만으로는 틀릴 때가 있다.
 * 고친 이름은 거래처마다 이 기기에만 기억하고, 내역서·청구서·변경공사 문서가 함께 쓴다. 현장에 적은 이름은 바뀌지 않는다.
 */
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { clientAddress } from "@/lib/domain/collections";
import { cx, inputCls } from "@/components/ui/primitives";

const KEY = (client: string) => `tk-site-intel:doc-to:${client}`;
const read = (client: string): string => {
  try {
    return typeof window === "undefined" ? "" : (localStorage.getItem(KEY(client)) ?? "");
  } catch {
    return "";
  }
};

export function useRecipient(client: string): { to: string; field: ReactNode } {
  const auto = client ? clientAddress(client) : "";
  const saved = useMemo(() => read(client), [client]);
  const [typed, setTyped] = useState<{ client: string; v: string } | null>(null);
  const value = typed?.client === client ? typed.v : saved || auto;
  const change = (v: string) => {
    setTyped({ client, v });
    try {
      if (v.trim() && v.trim() !== auto) localStorage.setItem(KEY(client), v);
      else localStorage.removeItem(KEY(client));
    } catch {
      /* 기억하지 못해도 이번 문서에는 들어간다 */
    }
  };
  return {
    to: value.trim() || auto,
    field: (
      <label className="block text-[0.82rem] font-semibold">
        받는 곳 <span className="font-normal text-ink-3">(고치면 이 기기에 기억 · 비우면 처음 이름)</span>
        <input className={cx(inputCls, "mt-1")} value={value} maxLength={60} onChange={(e) => change(e.target.value)} placeholder={auto || "예) ○○건설(주) 귀중"} autoComplete="off" data-testid="doc-to" />
      </label>
    ),
  };
}

/** 문서에 찍히는 전화번호 알림 — 아직 임시 번호면 그대로 나가지 않게 */
export function PhoneNote({ phone }: { phone?: string }) {
  if (!phone) return null;
  return (
    <>
      {" "}
      전화번호 <b className="num text-ink-2">{phone}</b>이 문서에 나갑니다 — 다르면 <Link href="/settings" className="font-semibold underline underline-offset-2">설정</Link>에서 고치세요.
    </>
  );
}
