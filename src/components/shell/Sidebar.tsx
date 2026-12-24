"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { GROUPS, menuLayout, navFor, navLabel, type MenuGroup, type NavItem } from "@/lib/nav";
import { NavIcon } from "@/components/ui/Icon";
import { cx } from "@/components/ui/primitives";
import { Logo } from "./Logo";
import { useNavBadges } from "./navBadges";
import { useNavFolds } from "./navFolds";
import { useDb, useRole, usePrefs, useLiveStatus } from "@/lib/data/store";
import { THEMES } from "@/lib/theme/themes";
import { fmtTime } from "@/lib/domain/format";
import { useEffect, useRef } from "react";
import { ChevronRight } from "lucide-react";
import { IS_LIVE } from "@/lib/mode";

export function isActivePath(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + "/");
}

export function GroupIcon({ item, active, size = 18 }: { item: Pick<NavItem, "icon" | "group">; active?: boolean; size?: number }) {
  const g = GROUPS.find((x) => x.id === item.group)!;
  return (
    <span
      className="grid size-[1.5rem] shrink-0 place-items-center rounded-lg transition-colors"
      style={{
        background: `color-mix(in srgb, ${g.color} ${active ? "30%" : "var(--t-icon-tint)"}, transparent)`,
        color: g.color,
      }}
      aria-hidden
    >
      <NavIcon name={item.icon} size={size} />
    </span>
  );
}

export function Sidebar({ compact }: { compact: boolean }) {
  const pathname = usePathname();
  // 메뉴가 길어 지금 화면 항목이 아래에 가려지면 보이는 곳으로 (D-65)
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [pathname]);
  const role = useRole();
  const db = useDb();
  const prefs = usePrefs();
  const items = navFor(role);
  const theme = THEMES.find((t) => t.id === prefs.theme);
  // 지금 손댈 건수 — 휴대폰 전체 메뉴와 같은 계산 (D-75)
  const badgeFor = useNavBadges();
  // 본사: 자주 쓰는 메뉴만 늘 보이고 나머지는 쉬운 이름 묶음에 접어 둔다 (D-104)
  const { pinned, before, after } = menuLayout(role, items);
  const folds = useNavFolds();

  const link = (item: NavItem) => {
    const active = isActivePath(pathname, item.href);
    const badge = badgeFor(item.href);
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          title={compact ? `${navLabel(item, role)} — ${item.desc}` : item.desc}
          aria-current={active ? "page" : undefined}
          data-testid={`nav-${item.href.slice(1)}`}
          className={cx(
            "press group relative flex items-center gap-2.5 rounded-xl py-[0.34rem] text-[0.86rem] font-semibold",
            compact ? "justify-center px-1.5" : "px-2.5",
            active ? "bg-shell-active text-shell-strong" : "text-shell-text hover:bg-shell-hover hover:text-shell-strong",
          )}
        >
          {active && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-active" aria-hidden />}
          <GroupIcon item={item} active={active} size={16} />
          {!compact && <span className="truncate">{navLabel(item, role)}</span>}
          {badge > 0 && (
            <span
              className={cx(
                "num grid min-w-[1.25rem] h-5 place-items-center rounded-full bg-solid px-1 text-[0.68rem] font-bold text-white",
                compact ? "absolute -top-0.5 right-1" : "ml-auto",
              )}
              aria-label={`${badge}건`}
            >
              {badge}
            </span>
          )}
        </Link>
      </li>
    );
  };

  const plainGroup = (g: MenuGroup) => (
    <div key={g.id}>
      {!compact ? <p className="px-2.5 pb-1 text-[0.68rem] font-bold tracking-[0.14em] text-shell-muted">{g.label}</p> : <div className="mx-3 mb-2 h-px bg-shell-line" aria-hidden />}
      <ul className={cx("space-y-0.5", g.id === "portal" && !compact && "rounded-xl border border-shell-line bg-shell-card p-1")}>{g.items.map(link)}</ul>
    </div>
  );

  return (
    <aside
      className={cx(
        "no-print hidden lg:flex shrink-0 flex-col bg-shell text-shell-text border-r border-shell-line",
        "sticky top-[var(--demo-bar-h)] h-[calc(100dvh-var(--demo-bar-h))]",
        compact ? "w-[4.6rem]" : "w-[14.2rem] 2xl:w-[15.2rem]",
      )}
      aria-label="주 메뉴"
      data-testid="sidebar"
    >
      <div className={cx("flex h-16 shrink-0 items-center border-b border-shell-line", compact ? "justify-center px-2" : "px-4")}>
        <Link href="/dashboard" className="press rounded-lg" aria-label={compact ? "TAEKANG GLTECH 홈" : undefined}>
          <Logo compact={compact} onDark={!theme?.shellLight} />
        </Link>
      </div>
      <nav ref={navRef} className="flex-1 overflow-y-auto scroll-thin px-2.5 py-3 space-y-3">
        {before.map(plainGroup)}
        {pinned.length > 0 && (
          <div data-testid="nav-pinned">
            {compact ? <div className="mx-3 mb-2 h-px bg-shell-line" aria-hidden /> : <p className="px-2.5 pb-1 text-[0.68rem] font-bold tracking-[0.14em] text-shell-muted">자주 쓰는 메뉴</p>}
            <ul className="space-y-0.5">{pinned.map(link)}</ul>
          </div>
        )}
        {compact
          ? after.map(plainGroup)
          : after.length > 0 && (
              <div className="space-y-0.5 border-t border-shell-line pt-3">
                {after.map((g) => {
                  const hasActive = g.items.some((i) => isActivePath(pathname, i.href));
                  const open = folds.isOpen(g.id, hasActive);
                  // 접혀 있어도 안에 손댈 일이 있으면 묶음 옆에 숫자 (D-104)
                  const sum = g.items.reduce((a, i) => a + badgeFor(i.href), 0);
                  return (
                    <div key={g.id}>
                      <button
                        type="button"
                        onClick={() => folds.toggle(g.id, hasActive)}
                        aria-expanded={open}
                        className="press flex w-full items-center gap-2 rounded-xl px-2.5 py-[0.34rem] text-left text-[0.82rem] font-semibold text-shell-muted hover:bg-shell-hover hover:text-shell-text"
                        data-testid={`nav-group-${g.id}`}
                      >
                        <ChevronRight size={15} className={cx("shrink-0 transition-transform", open && "rotate-90")} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{g.label}</span>
                        {!open && sum > 0 ? (
                          <span className="num grid min-w-[1.25rem] h-5 place-items-center rounded-full bg-solid px-1 text-[0.68rem] font-bold text-white" aria-label={`${sum}건`}>
                            {sum}
                          </span>
                        ) : (
                          <span className="num text-[0.72rem] font-medium">{g.items.length}</span>
                        )}
                      </button>
                      {open && <ul className="mb-1.5 ml-2.5 mt-0.5 space-y-0.5 border-l border-shell-line pl-1.5">{g.items.map(link)}</ul>}
                    </div>
                  );
                })}
              </div>
            )}
      </nav>
      {!compact && (
        <div className="m-2.5 rounded-xl border border-shell-line bg-shell-card px-3 py-2.5 text-[0.7rem] leading-relaxed text-shell-muted" data-testid="data-freshness">
          {IS_LIVE ? (
            <LiveFreshness />
          ) : (
            <>
              <p><b className="text-shell-strong">DEMO</b> · 로컬 저장소 (운영 DB 아님)</p>
              <p>
                업데이트 <span className="num text-shell-text">{db ? fmtTime(db.updatedAt, true) : "—"}</span> · 규칙 기반 진단
              </p>
            </>
          )}
        </div>
      )}
    </aside>
  );
}

/** LIVE: 서버 동기화 상태 (5초 간격 확인) */
function LiveFreshness() {
  const { syncedAt, error } = useLiveStatus();
  return error ? (
    <p className="font-semibold text-[#F3B07E]" role="status">⚠ {error}</p>
  ) : (
    <>
      <p><b className="text-shell-strong">운영 DB</b> · 자동 동기화</p>
      <p>
        확인 <span className="num text-shell-text">{syncedAt ? fmtTime(syncedAt, true) : "—"}</span> · 규칙 기반 진단
      </p>
    </>
  );
}
