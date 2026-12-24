"use client";

/**
 * 왼쪽 메뉴·휴대폰 전체 메뉴의 접는 묶음 상태 (D-104).
 * - 펼친 묶음은 이 브라우저가 기억한다 (사이드바와 휴대폰 메뉴가 같은 기억을 쓴다).
 * - 지금 보는 화면이 들어 있는 묶음은 저절로 펼친다. 거기서 ‘접기’를 누르면 이 화면에서만 접는다.
 * - 예전 ‘관리’ 묶음 기억(D-67)을 이어받는다.
 */
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import type { GroupId } from "@/lib/nav";

const KEY = "tk-site-intel:nav-open:v1";
const OLD_ADMIN_KEY = "tk-site-intel:nav-admin";

function read(): GroupId[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v.filter((x): x is GroupId => typeof x === "string") : [];
    }
    return localStorage.getItem(OLD_ADMIN_KEY) === "1" ? ["admin"] : [];
  } catch {
    return [];
  }
}

export function useNavFolds(): { isOpen: (id: GroupId, hasActive: boolean) => boolean; toggle: (id: GroupId, hasActive: boolean) => void } {
  const pathname = usePathname();
  const [open, setOpen] = useState<GroupId[]>([]);
  // 지금 화면 묶음을 이 화면에서 접은 경우
  const [dismissed, setDismissed] = useState<GroupId[]>([]);
  useEffect(() => setOpen(read()), []);
  useEffect(() => setDismissed([]), [pathname]);
  const isOpen = (id: GroupId, hasActive: boolean) => open.includes(id) || (hasActive && !dismissed.includes(id));
  const toggle = (id: GroupId, hasActive: boolean) => {
    const shown = isOpen(id, hasActive);
    const next = shown ? open.filter((x) => x !== id) : [...open.filter((x) => x !== id), id];
    setOpen(next);
    setDismissed(shown ? [...dismissed.filter((x) => x !== id), id] : dismissed.filter((x) => x !== id));
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // 저장 못 해도 이번 화면에서는 동작
    }
  };
  return { isOpen, toggle };
}
