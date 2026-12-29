"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";

/** 찾기에서 고른 화면으로 가는 중 — 탭과 접힌 곳이 이 신호를 듣는다 */
export const GOTO = "tk-goto";

/**
 * 고른 주소가 열리면 그 탭·그 자리로 맞춘다 (D-117). 이미 보고 있는 화면이거나 같은 주소를 다시 골라도
 * 움직이게 — 화면 이동만으로는 같은 화면 안의 다른 자리로 가지 않을 때가 있었다.
 */
export function announceGoto(href: string) {
  const to = new URL(href, window.location.href);
  const id = decodeURIComponent(to.hash.slice(1));
  let left = 40;
  let told = false;
  const tick = () => {
    const here = window.location;
    const el = id ? document.getElementById(id) : null;
    const there = here.pathname === to.pathname && here.search === to.search && here.hash === to.hash;
    // 그 자리가 다른 탭에 있으면 먼저 탭이 열려야 나타난다 — 한 번 알리고 기다린다
    if (there && !told && id && !el) {
      told = true;
      window.dispatchEvent(new Event(GOTO));
    }
    if (there && (!id || el)) {
      window.dispatchEvent(new Event(GOTO));
      if (el) el.scrollIntoView({ block: "start" });
      // 자리가 없는 주소면 화면 맨 위로 — 이미 그 화면의 아래쪽을 보고 있었다면 아무 일도 없는 것처럼 보인다
      else window.scrollTo({ top: 0 });
    } else if (--left > 0) window.setTimeout(tick, 50);
  };
  window.setTimeout(tick, 0);
}

/**
 * 주소의 ?tab= 에 맞춰 탭을 연다 (D-62 → D-117). 처음 들어올 때뿐 아니라,
 * 같은 화면에 있으면서 다른 탭으로 가는 링크를 눌러도 바뀐다 — 전에는 주소만 바뀌고 화면은 그대로였다.
 * ‘뒤로’로 ?tab= 이 없는 주소에 돌아오거나 그 화면 자체를 고르면 첫 탭(base)으로.
 */
export function useUrlTab<T extends string>(ids: readonly T[], open: (t: T) => void, base: T) {
  const params = useSearchParams();
  const now = useRef({ ids, open, base });
  const had = useRef(false);
  useEffect(() => {
    now.current = { ids, open, base };
  });
  useEffect(() => {
    const read = (picked: boolean) => {
      const t = new URLSearchParams(window.location.search).get("tab") as T | null;
      const ok = !!t && now.current.ids.includes(t);
      if (ok) now.current.open(t);
      // 처음 들어온 화면은 그대로 둔다 — 손으로 고른 탭을 되돌리지 않게
      else if (picked || had.current) now.current.open(now.current.base);
      had.current = ok;
    };
    const again = () => read(true);
    read(false);
    window.addEventListener(GOTO, again);
    return () => window.removeEventListener(GOTO, again);
  }, [params]);
}
