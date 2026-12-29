"use client";

import { useEffect } from "react";

/**
 * 이 화면이 열려 있는 동안 탭 이름을 바꾼다 — 인쇄 머리글과 PDF 기본 파일 이름이 이것을 쓴다.
 * 화면 틀이 뒤늦게 넣는 기본 제목에 덮이지 않게 지켜보고, 나갈 때 되돌린다. 없으면(null) 그대로 둔다.
 */
export function useDocTitle(title: string | null) {
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      mo.disconnect();
      document.title = before;
    };
  }, [title]);
}
