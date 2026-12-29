"use client";

import Link from "next/link";
import { helpPhoneOf } from "@/lib/domain/companyPhone";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Lock, Menu, MoreHorizontal, Phone, WifiOff, X } from "lucide-react";
import { NAV, bottomNavFor, canAccess, homeFor, menuGroupLabel, menuLayout, navFor, navLabel, type NavItem } from "@/lib/nav";
import { useNavBadges } from "./navBadges";
import { useNavFolds } from "./navFolds";
import { liveFetch, useDb, useLiveStatus, usePrefs, useRole, currentUserId, setPrefs, type FontScale } from "@/lib/data/store";
import { hhmm } from "@/lib/domain/attendance";
import { fmtDateTimeShort, todayIso } from "@/lib/domain/format";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { NavIcon } from "@/components/ui/Icon";
import { BriefText, BriefTextContext, Button, cx, DemoBadge, PageSkeleton } from "@/components/ui/primitives";
import { IS_LIVE } from "@/lib/mode";
import { useToast } from "@/components/ui/Toast";
import { Sidebar, GroupIcon, isActivePath } from "./Sidebar";
import { Clock } from "./Clock";
import { Finder } from "./Finder";
import { NotificationBell, UserMenu } from "./HeaderTools";
import { LogoMark } from "./Logo";
import { OutboxRunner } from "@/components/easy/Outbox";
import { installErrorReporter } from "@/lib/browser/errorReport";
import { registerOfflinePage } from "@/lib/browser/push";

/** 내부(Business AX) Surface 셸. /partner는 별도 Customer Surface 셸을 사용한다. */
export function AppShell({ children, compactSidebar }: { children: ReactNode; compactSidebar: boolean }) {
  const pathname = usePathname();
  const role = useRole();
  // 운영 모드: 화면 오류를 본사 오류 기록으로 자동 보냄 (D-47)
  useEffect(() => installErrorReporter(), []);
  // 운영 모드: 지하에서 홈 화면 아이콘으로 열어도 한국어 ‘인터넷 연결 없음’ 안내가 뜨게 (D-77 리허설)
  useEffect(() => registerOfflinePage(IS_LIVE), []);
  const isPartnerSurface = pathname === "/partner" || pathname.startsWith("/partner/");
  // 로그인·최초 설정 화면은 메뉴 없이
  if (isPartnerSurface || pathname === "/login" || pathname === "/setup" || pathname === "/signup" || pathname === "/account") return <>{children}</>;
  return (
    <div className="app-frame flex min-h-[calc(100dvh-var(--demo-bar-h))] w-full min-w-0">
      <Sidebar compact={compactSidebar} />
      <div className="@container/shell flex min-w-0 flex-1 flex-col">
        <DesktopHeader />
        {role === "field" ? <FieldMobileHeader /> : <MobileHeader />}
        <main id="main" className="@container min-w-0 flex-1 pb-[calc(5.4rem+env(safe-area-inset-bottom))] lg:pb-10">
          <OfflineBanner />
          <SampleDataBanner />
          {/* 본사 화면만 긴 설명을 한 줄로 (D-104·D-105) */}
          <BriefTextContext.Provider value={role === "ceo" || role === "manager"}>
            <AccessGate>{children}</AccessGate>
          </BriefTextContext.Provider>
        </main>
        {role === "field" ? <FieldBottomNav /> : <BottomNav />}
        {role === "field" && IS_LIVE && <FieldOutbox />}
      </div>
    </div>
  );
}

/** 운영(LIVE) 서버인데 '가상 현장으로 시작'한 회사 — 실제 데이터로 오해하지 않도록 모든 화면·인쇄물에 표시 */
/** 인터넷이 끊기면 화면 맨 위에 알린다 — 끊긴 줄 모르고 계속 누르다 실패하던 문제 (D-67) */
export function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  const { stale } = useLiveStatus();
  const toast = useToast();
  useEffect(() => {
    let was = !navigator.onLine;
    const sync = () => {
      const now = !navigator.onLine;
      // 스크롤한 상태에서 끊겨도 알 수 있게, 끊기는 순간 한 번 알림도 띄운다 (D-67 점검 반영)
      if (now && !was) toast.push({ tone: "err", title: "인터넷이 끊겼어요", desc: IS_LIVE ? "보고·출퇴근·자재 기록은 휴대폰에 보관했다가 연결되면 자동으로 보내요." : "시연판은 이 기기에 저장되어 계속 쓸 수 있어요." });
      was = now;
      setOffline(now);
    };
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  // 휴대폰은 연결됐다고 하는데 서버까지 닿지 않는 때 — 보이는 숫자가 언제 것인지 알린다 (D-125)
  if (!offline && stale)
    return (
      <div role="status" aria-live="polite" className="no-print border-b border-warn/40 bg-warn-bg px-4 py-2.5 text-center text-[0.95rem] font-bold text-ink" data-testid="stale-banner">
        서버와 연결이 안 되고 있어요 — 지금 보이는 것은 {todayIso(new Date(stale)) === todayIso() ? hhmm(stale) : fmtDateTimeShort(stale)}에 확인한 자료예요. 연결되면 저절로 새로 보여요.
      </div>
    );
  if (!offline) return null;
  return (
    <div role="status" aria-live="polite" className="no-print border-b border-warn/40 bg-warn-bg px-4 py-2.5 text-center text-[0.95rem] font-bold text-ink" data-testid="offline-banner">
      인터넷이 끊겼어요 —{" "}
      {IS_LIVE ? "보고·출퇴근·자재 기록은 휴대폰에 보관했다가 연결되면 자동으로 보내요. 작업 인원·수정 요청은 연결된 뒤 다시 보내 주세요." : "시연판은 이 기기에 저장되어 계속 쓸 수 있어요."}
    </div>
  );
}

export function SampleDataBanner() {
  const db = useDb();
  if (!IS_LIVE || !db?.settings?.sampleData) return null;
  return (
    <div role="note" className="border-b border-[#E7C66A] bg-[#FFF6DA] px-4 py-2 text-center text-[0.8rem] font-semibold text-[#6B4E00]" data-testid="sample-data-banner">
      DEMO · 가상 시연 데이터로 시작한 회사입니다 — 현장·금액·인물은 실제가 아닙니다
    </div>
  );
}

function DesktopHeader() {
  return (
    <header className="no-print sticky top-[var(--demo-bar-h)] z-30 hidden h-16 items-center gap-3 border-b border-line bg-surface/92 px-5 backdrop-blur lg:flex">
      <Finder variant="bar" className="w-full min-w-[11rem] max-w-[26rem]" />
      <div className="ml-auto flex items-center gap-2">
        <span className="hidden text-[0.85rem] text-ink-2 @3xl/shell:inline">
          <Clock />
        </span>
        <span className="text-[0.78rem] text-ink-2 @3xl/shell:hidden">
          <Clock compact />
        </span>
        <NotificationBell />
        <UserMenu />
      </div>
    </header>
  );
}

/** 현장 휴대폰: 보내지 못한 보고를 자동으로 다시 보낸다 (D-39) */
function FieldOutbox() {
  const db = useDb();
  return <OutboxRunner userId={db?.me || undefined} />;
}

/** 현장 직원 휴대폰 머리글 — 메뉴·시계·알림 대신 ‘글자 크게’와 ‘본사 전화’만 */
function FieldMobileHeader() {
  const prefs = usePrefs();
  const db = useDb();
  const phone = helpPhoneOf(db?.settings);
  const order: FontScale[] = ["md", "lg", "xl"];
  const cur: FontScale = prefs.fontScale === "sm" ? "md" : prefs.fontScale;
  const next = order[(order.indexOf(cur) + 1) % order.length];
  return (
    <header className="no-print sticky top-[var(--demo-bar-h)] z-30 flex h-[4.1rem] items-center gap-2 border-b border-line bg-surface/95 px-3 backdrop-blur pt-[env(safe-area-inset-top)] lg:hidden" data-testid="mobile-header">
      <Link href="/field" className="flex min-h-11 min-w-11 items-center justify-center gap-2" aria-label="TAEKANG 처음 화면">
        <LogoMark size={28} />
        {/* 아주 큰 글씨의 작은 휴대폰에서는 글자 대신 로고만 — ‘T..’로 잘리던 문제 (D-70) */}
        <span className="truncate text-[0.95rem] font-extrabold tracking-[0.06em] text-ink max-[400px]:[html[data-font=xl]_&]:hidden">TAEKANG</span>
      </Link>
      <DemoBadge compact className="max-[340px]:[html[data-font=xl]_&]:hidden" />
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPrefs({ fontScale: next })}
          className="press inline-flex h-12 items-center gap-1.5 whitespace-nowrap rounded-xl border-2 border-line-strong bg-surface px-3 font-bold text-ink max-[340px]:gap-1 max-[340px]:px-2"
          data-testid="font-toggle"
        >
          <span className="text-[1.35rem] font-extrabold leading-none" aria-hidden>
            가
          </span>
          <span className="text-[0.95rem]">{cur === "xl" ? "보통으로" : "글자 크게"}</span>
        </button>
        {phone && (
          <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="press grid size-12 place-items-center rounded-xl bg-ok-bg text-ok" aria-label={`본사에 전화 ${phone}`}>
            <Phone size={24} aria-hidden />
          </a>
        )}
      </div>
    </header>
  );
}

/** 현장 직원 하단 메뉴 — 4개, 크게, 이름 그대로 */
function FieldBottomNav() {
  const pathname = usePathname();
  const items = bottomNavFor("field");
  const active = items
    .map((i) => i.href)
    .filter((h) => isActivePath(pathname, h))
    .sort((a, b) => b.length - a.length)[0];
  // 사이드바·전체 메뉴와 같은 숫자 (점검 11차)
  const open = useNavBadges()("/my-actions");
  return (
    <nav className="field-bottom-nav no-print fixed inset-x-0 bottom-0 z-40 border-t-2 border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="하단 메뉴" data-testid="bottom-nav">
      <ul className="mx-auto flex max-w-xl">
        {items.map((it) => {
          const on = it.href === active;
          return (
            <li key={it.href} className="min-w-0 flex-1">
              <Link href={it.href} aria-current={on ? "page" : undefined} className={cx("press relative flex h-[4.9rem] flex-col items-center justify-center gap-1 text-[0.98rem] font-extrabold", on ? "text-theme-ink" : "text-ink-2")} data-testid={`fieldnav-${it.href.replace(/\//g, "-").slice(1)}`}>
                <span className={cx("grid h-9 w-14 max-w-full place-items-center rounded-full", on && "bg-active-soft")}>
                  <NavIcon name={it.icon} size={26} />
                </span>
                {it.label}
                {it.href === "/my-actions" && open > 0 && (
                  <span className="absolute right-[calc(50%-2.3rem)] top-1.5 grid min-w-6 place-items-center rounded-full bg-err px-1.5 text-[0.85rem] font-extrabold leading-6 text-white" aria-label={`해야 할 요청 ${open}건`}>
                    {open}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function MobileHeader() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  return (
    <>
      <header className="no-print sticky top-[var(--demo-bar-h)] z-30 flex h-[3.6rem] items-center gap-2 border-b border-line bg-surface/95 px-3 backdrop-blur pt-[env(safe-area-inset-top)] lg:hidden" data-testid="mobile-header">
        <button type="button" onClick={() => setOpen(true)} className="press grid size-11 shrink-0 place-items-center rounded-xl text-ink hover:bg-surface-3" aria-label="전체 메뉴 열기" data-testid="mobile-menu-button">
          <Menu size={23} />
        </button>
        <Link href="/dashboard" className="flex items-center gap-2 min-w-0" aria-label="홈">
          <LogoMark size={26} />
          <span className="truncate text-[0.85rem] font-extrabold tracking-[0.06em] text-ink max-[400px]:[html[data-font=xl]_&]:hidden">TAEKANG</span>
        </Link>
        <div className="ml-auto flex items-center gap-1.5">
          <div className="flex flex-col items-end leading-tight">
            <DemoBadge compact />
            <span className="mt-0.5 text-[0.7rem] text-ink-3">
              <Clock compact />
            </span>
          </div>
          <NotificationBell />
        </div>
      </header>
      <MobileDrawer open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** 모바일 전체 메뉴 — PC Sidebar와 같은 Group·색 체계 */
export function MobileDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const badgeFor = useNavBadges();
  const role = useRole();
  const pathname = usePathname();
  const db = useDb();
  const items = navFor(role);
  const { pinned, before, after } = menuLayout(role, items);
  const folds = useNavFolds();
  const user = db?.users.find((u) => u.id === currentUserId());
  const panelRef = useRef<HTMLDivElement>(null);
  const row = (item: NavItem) => {
    const active = isActivePath(pathname, item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={onClose}
        aria-current={active ? "page" : undefined}
        className={cx("press flex items-center gap-3 rounded-xl px-2.5 py-2.5 text-[0.95rem] font-semibold", active ? "bg-shell-active text-shell-strong" : "hover:bg-shell-hover")}
        data-testid={`drawer-${item.href.slice(1)}`}
      >
        <GroupIcon item={item} active={active} />
        <span className="min-w-0 flex-1 truncate">{navLabel(item, role)}</span>
        {badgeFor(item.href) > 0 && (
          <span className="num grid h-6 min-w-[1.5rem] shrink-0 place-items-center rounded-full bg-solid px-1.5 text-[0.74rem] font-bold text-white" aria-label={`${badgeFor(item.href)}건`} data-testid={`drawer-badge-${item.href.slice(1)}`}>
            {badgeFor(item.href)}
          </span>
        )}
      </Link>
    );
  };
  useEffect(() => {
    if (!open) return;
    document.documentElement.classList.add("tk-scroll-lock");
    // 열면 메뉴 안으로 초점, Tab은 메뉴 안에서만 돌고, 닫으면 연 버튼으로 돌아간다 (D-67 점검 반영)
    const back = document.activeElement as HTMLElement | null;
    const focusables = () => Array.from(panelRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input") ?? []);
    window.setTimeout(() => focusables()[0]?.focus(), 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab") return;
      const f = focusables();
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.classList.remove("tk-scroll-lock");
      document.removeEventListener("keydown", onKey);
      if (back && document.contains(back)) back.focus({ preventScroll: true });
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div ref={panelRef} className="fixed inset-0 z-[60] lg:hidden" role="dialog" aria-modal="true" aria-label="전체 메뉴" data-testid="mobile-drawer">
      <button type="button" className="absolute inset-0 bg-black/45 anim-fade-up" onClick={onClose} aria-label="메뉴 닫기" />
      <div className="absolute inset-y-0 left-0 flex w-[min(20rem,86vw)] flex-col bg-shell text-shell-text shadow-pop [animation:tk-fade-up_200ms_ease-out_both]">
        <div className="flex h-[3.6rem] items-center justify-between border-b border-shell-line px-4 pt-[env(safe-area-inset-top)]">
          <span className="flex items-center gap-2 font-extrabold tracking-[0.06em] text-shell-strong">
            <LogoMark size={24} /> TAEKANG GLTECH
          </span>
          <button type="button" onClick={onClose} className="press grid size-10 place-items-center rounded-xl hover:bg-shell-hover" aria-label="메뉴 닫기">
            <X size={21} />
          </button>
        </div>
        <div className="border-b border-shell-line px-4 py-3 text-[0.8rem]">
          <p className="font-bold text-shell-strong">{user ? `${user.name} ${user.title}` : ""}</p>
          <p className="text-shell-muted">{ROLE_LABEL[role]}{IS_LIVE ? "" : " · 권한 프리뷰 (설정에서 전환)"}</p>
        </div>
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {(role === "ceo" || role === "manager") && <Finder variant="menu" onGo={onClose} />}
          {/* 숫자가 붙은 메뉴는 맨 위에 한 번 더 — 열자마자 할 일이 보이게 (하자보수가 열두 번째라 아래에 숨던 문제 · 점검 11차) */}
          {(() => {
            const todo = items.filter((i) => badgeFor(i.href) > 0);
            if (!todo.length) return null;
            return (
              <div data-testid="drawer-todo">
                <p className="px-2.5 pb-1.5 text-[0.7rem] font-bold tracking-[0.14em] text-shell-muted">지금 할 일</p>
                {todo.map((item) => (
                  <Link key={item.href} href={item.href} onClick={onClose} className="press flex items-center gap-3 rounded-xl px-2.5 py-2 text-[0.95rem] font-bold text-shell-strong hover:bg-shell-hover" data-testid={`drawer-todo-${item.href.slice(1)}`}>
                    <GroupIcon item={item} active={false} />
                    <span className="min-w-0 flex-1">{navLabel(item, role)}</span>
                    <span className="num shrink-0 rounded-full bg-solid px-2 py-0.5 text-[0.76rem] font-bold text-white">{badgeFor(item.href)}건</span>
                  </Link>
                ))}
              </div>
            );
          })()}
          {/* 본사: 자주 쓰는 메뉴 + 접는 묶음 — 사이드바와 같은 배치·같은 기억 (D-104). 설명 줄은 빼서 한눈에 */}
          {before.map((g) => (
            <div key={g.id}>
              <p className="px-2.5 pb-1.5 text-[0.7rem] font-bold tracking-[0.14em] text-shell-muted">{g.label}</p>
              {g.items.map(row)}
            </div>
          ))}
          {pinned.length > 0 && (
            <div data-testid="drawer-pinned">
              <p className="px-2.5 pb-1.5 text-[0.7rem] font-bold tracking-[0.14em] text-shell-muted">자주 쓰는 메뉴</p>
              {pinned.map(row)}
            </div>
          )}
          {after.length > 0 && (
            <div className="space-y-1 border-t border-shell-line pt-3">
              {after.map((g) => {
                const hasActive = g.items.some((i) => isActivePath(pathname, i.href));
                const shown = folds.isOpen(g.id, hasActive);
                const sum = g.items.reduce((a, i) => a + badgeFor(i.href), 0);
                if (!g.fold)
                  return (
                    <div key={g.id}>
                      <p className="px-2.5 pb-1.5 text-[0.7rem] font-bold tracking-[0.14em] text-shell-muted">{g.label}</p>
                      {g.items.map(row)}
                    </div>
                  );
                return (
                  <div key={g.id}>
                    <button type="button" onClick={() => folds.toggle(g.id, hasActive)} aria-expanded={shown} className="press flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left text-[0.92rem] font-semibold text-shell-muted hover:bg-shell-hover hover:text-shell-text" data-testid={`drawer-group-${g.id}`}>
                      <ChevronRight size={18} className={cx("shrink-0 transition-transform", shown && "rotate-90")} aria-hidden />
                      <span className="min-w-0 flex-1">{g.label}</span>
                      {!shown && sum > 0 ? (
                        <span className="num grid h-6 min-w-[1.5rem] shrink-0 place-items-center rounded-full bg-solid px-1.5 text-[0.74rem] font-bold text-white" aria-label={`${sum}건`}>
                          {sum}
                        </span>
                      ) : (
                        <span className="num text-[0.78rem] font-medium">{g.items.length}</span>
                      )}
                    </button>
                    {shown && <div className="ml-3 border-l border-shell-line pl-1.5">{g.items.map(row)}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </nav>
        <p className="border-t border-shell-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-[0.72rem] text-shell-muted">{IS_LIVE ? (role === "ceo" || role === "manager" ? "운영 DB · 규칙 기반 진단" : (db?.company.name ?? "")) : "DEMO · 가상 시연 데이터 · 규칙 기반 진단"}</p>
      </div>
    </div>
  );
}

function BottomNav() {
  const role = useRole();
  const pathname = usePathname();
  const [more, setMore] = useState(false);
  const items = bottomNavFor(role);
  const badgeFor = useNavBadges();
  // 아래 메뉴에 없는 화면의 할 일(예: 하자보수)은 ‘더보기’에 숫자로 (D-75)
  const moreBadge = navFor(role)
    .filter((n) => !items.some((it) => it.href === n.href))
    .reduce((a, n) => a + badgeFor(n.href), 0);
  return (
    <>
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/97 backdrop-blur pb-[env(safe-area-inset-bottom)] lg:hidden"
        aria-label="하단 메뉴"
        data-testid="bottom-nav"
      >
        <ul className="mx-auto flex max-w-xl">
          {items.map((it) => {
            const active = isActivePath(pathname, it.href);
            return (
              <li key={it.href} className="min-w-0 flex-1">
                <Link
                  href={it.href}
                  aria-current={active ? "page" : undefined}
                  className={cx("press flex h-[3.9rem] flex-col items-center justify-center gap-0.5 text-[0.7rem] font-semibold", active ? "text-theme-ink" : "text-ink-3")}
                >
                  <span className={cx("relative grid h-7 w-12 max-w-full place-items-center rounded-full transition-colors", active && "bg-active-soft")}>
                    <NavIcon name={it.icon} size={21} />
                    {badgeFor(it.href) > 0 && (
                      <span className="num absolute -right-0.5 -top-1 grid h-[1.1rem] min-w-[1.1rem] place-items-center rounded-full bg-solid px-1 text-[0.64rem] font-bold text-white" aria-label={`${badgeFor(it.href)}건`}>
                        {badgeFor(it.href)}
                      </span>
                    )}
                  </span>
                  {it.label}
                </Link>
              </li>
            );
          })}
          <li className="min-w-0 flex-1">
            <button type="button" onClick={() => setMore(true)} className="press flex h-[3.9rem] w-full flex-col items-center justify-center gap-0.5 text-[0.7rem] font-semibold text-ink-3" aria-haspopup="dialog" data-testid="bottom-more">
              <span className="relative grid h-7 w-12 max-w-full place-items-center rounded-full">
                <MoreHorizontal size={21} />
                {moreBadge > 0 && (
                  <span className="num absolute -right-0.5 -top-1 grid h-[1.1rem] min-w-[1.1rem] place-items-center rounded-full bg-solid px-1 text-[0.64rem] font-bold text-white" aria-label={`할 일 ${moreBadge}건`} data-testid="bottom-more-badge">
                    {moreBadge}
                  </span>
                )}
              </span>
              더보기
            </button>
          </li>
        </ul>
      </nav>
      {/* 더보기 = 전체 메뉴 Drawer (단일 화면 이동 금지 — Navigation Semantics Gate) */}
      <MobileDrawer open={more} onClose={() => setMore(false)} />
    </>
  );
}

/** 권한 프리뷰 게이트 — 실제 보안이 아니라 역할별 화면 노출 제어 */
function AccessGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const role = useRole();
  const prefs = usePrefs();
  const router = useRouter();
  const db = useDb();
  // LIVE: 로그인 사용자를 확인하기 전에는 '권한 없음'을 띄우지 않는다
  if (IS_LIVE && !db) return <Waiting />;
  if (canAccess(role, pathname)) return <>{children}</>;
  const home = homeFor(role);
  // 역할 때문이 아니라 ‘실제 운영(LIVE)에서만 / 시연(DEMO)에서만’ 쓰는 화면이면 그렇게 알린다 (D-65)
  const item = NAV.find((n) => pathname === n.href || pathname.startsWith(n.href + "/"));
  const modeOnly = item?.only && (item.only === "live") !== IS_LIVE;
  if (modeOnly)
    return (
      <div className="mx-auto max-w-xl px-5 py-16 text-center" data-testid="mode-only">
        <div className="mx-auto mb-4 grid size-14 place-items-center rounded-full bg-surface-3 text-ink-2">
          <Lock size={26} />
        </div>
        <h1 className="text-[1.3rem] font-bold">{item.only === "live" ? "실제 운영에서만 쓰는 화면입니다" : "시연(DEMO)에서만 쓰는 화면입니다"}</h1>
        <p className="mt-2 text-[0.9rem] text-ink-3">
          {item.only === "live"
            ? `‘${item.label}’은(는) 로그인한 회사 데이터로만 동작합니다. 시연에서는 비슷한 내용을 ‘설정’ 화면에서 볼 수 있습니다.`
            : `‘${item.label}’은(는) 시연용 화면이라 실제 운영에서는 보이지 않습니다.`}
        </p>
        <Button variant="cta" size="lg" className="mt-6" onClick={() => router.push(IS_LIVE ? home : "/settings#role")}>
          {IS_LIVE ? `${ROLE_LABEL[role]} 화면으로 이동` : "설정으로 이동"}
        </Button>
      </div>
    );
  return (
    <div className="mx-auto max-w-xl px-5 py-16 text-center" data-testid="access-denied">
      <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-surface-3 text-ink-2">
        <Lock size={26} />
      </div>
      <h1 className="text-[1.3rem] font-bold">{ROLE_LABEL[role]} 역할에서는 볼 수 없는 화면입니다</h1>
      <p className="mt-2 text-[0.9rem] text-ink-3">
        {IS_LIVE
          ? role === "partner"
            ? "이 화면은 태강지엘텍 내부용입니다. 공사 현황은 ‘발주처 포털’에서 확인하세요."
            : "이 화면은 대표자·본사관리자만 볼 수 있습니다. 필요한 권한은 관리자에게 요청하세요."
          : "권한 프리뷰(DEMO): 현장 손익·이익률·정산 정보는 대표자·본사관리자에게만 표시됩니다. 실제 운영(LIVE)에서는 서버에서 동일하게 차단됩니다."}
      </p>
      {prefs.mobilePersona !== "same" && prefs.deviceView === "dual" && (
        <p className="mt-2 text-[0.8rem] text-ink-3">PC+Mobile 시연 중 모바일 화면은 ‘{ROLE_LABEL[role]}’ 관점으로 표시됩니다.</p>
      )}
      <Button variant="cta" size="lg" className="mt-6" onClick={() => router.push(home)}>
        {ROLE_LABEL[role]} 화면으로 이동
      </Button>
    </div>
  );
}

/**
 * 화면 제목. 제목 위 한 줄은 모든 화면이 같은 규칙 (D-66):
 * 메뉴 묶음 이름(현장 기록·분석·성과·관리·문서 — 본사의 자주 쓰는 메뉴는 없음 · D-104) → DEMO 표시(시연판에서만) → 화면별 추가 정보(eyebrow).
 * 화면마다 DEMO 표시를 제목 위·오른쪽·본문 등 제각각 두던 것을 여기 한 곳으로 모았다.
 */
/** 회사 자료를 처음 받는 동안. 못 받았으면 회색 상자만 두지 않고 알린다 — 휴대폰에는 아무 말이 없었다 (D-125) */
function Waiting() {
  const { error } = useLiveStatus();
  const [busy, setBusy] = useState(false);
  if (!error) return <PageSkeleton />;
  return (
    <div className="mx-auto max-w-xl px-5 py-14 text-center" role="alert" data-testid="load-trouble">
      <div className="mx-auto mb-4 grid size-14 place-items-center rounded-full bg-warn-bg text-warn">
        <WifiOff size={28} aria-hidden />
      </div>
      <h1 className="text-[1.3rem] font-bold">아직 자료를 받지 못했어요</h1>
      <p className="mx-auto mt-2 max-w-md text-[1rem] text-ink-2">{error} 이 화면을 켜 두면 저절로 다시 받아요.</p>
      <Button
        variant="cta"
        size="lg"
        className="mt-6"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void liveFetch(true).finally(() => setBusy(false));
        }}
        data-testid="load-retry"
      >
        {busy ? "받는 중…" : "지금 다시 받기"}
      </Button>
    </div>
  );
}

export function PageHeader({ eyebrow, title, sub, desc, right, className, group = true }: { eyebrow?: ReactNode; title: ReactNode; /** 제목 바로 아래 한 줄 (접지 않음) */ sub?: ReactNode; desc?: ReactNode; right?: ReactNode; className?: string; group?: boolean }) {
  const pathname = usePathname() ?? "";
  const role = useRole();
  const item = NAV.find((n) => pathname === n.href || pathname.startsWith(n.href + "/"));
  // 본사의 ‘자주 쓰는 메뉴’ 화면은 묶음 이름을 달지 않는다 — 메뉴에서 찾는 자리만 알려 준다 (D-104)
  const groupLabel = group ? menuGroupLabel(role, item) : undefined;
  const hasLine = !!groupLabel || !IS_LIVE || !!eyebrow;
  return (
    <div className={cx("flex flex-col gap-3 @min-[760px]:flex-row @min-[760px]:items-end @min-[760px]:justify-between", className)}>
      <div className="min-w-0">
        {hasLine && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.82rem] font-semibold text-ink-3" data-testid="page-eyebrow">
            {groupLabel && <span className="print:hidden">{groupLabel}</span>}
            <DemoBadge compact />
            {eyebrow}
          </p>
        )}
        <h1 className="mt-0.5 text-[1.55rem] @min-[760px]:text-[1.85rem] font-extrabold leading-tight tracking-[-0.01em] text-ink">{title}</h1>
        {sub && <div className="mt-1.5">{sub}</div>}
        {desc && <PageDesc>{desc}</PageDesc>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

/**
 * 화면 설명 (D-104) — 본사 화면은 한 줄만 보이고, 길면 ‘자세히’로 펼친다.
 * 휴대폰 첫 화면의 1/4을 설명이 차지하던 문제. 현장 직원·발주처 화면은 그대로 다 보이고, 인쇄할 때도 다 나온다.
 */
function PageDesc({ children }: { children: ReactNode }) {
  return (
    <div className="mt-1.5 max-w-3xl">
      <BriefText scope="all" className="text-[0.9rem] text-ink-3" testId="page-desc">
        {children}
      </BriefText>
    </div>
  );
}

export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("mx-auto w-full max-w-[1680px] px-4 py-5 @min-[760px]:px-7 @min-[760px]:py-7 space-y-5 anim-fade-up", className)}>{children}</div>;
}
