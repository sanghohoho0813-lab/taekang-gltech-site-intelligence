"use client";

/**
 * 찾기 칸 (D-117) — PC 위쪽 줄과 휴대폰 전체 메뉴가 함께 쓴다. 무엇을 찾아 주는지는 lib/domain/finder.
 * 휴대폰에는 찾기가 없어 메뉴를 끝까지 훑어야 했다.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { announceGoto } from "@/lib/browser/urlTab";
import { useDb, useRole } from "@/lib/data/store";
import { FIND_MAX, findAll, findFirst, type FindItem, type FindOptions } from "@/lib/domain/finder";
import { intakeVia } from "@/lib/domain/intake";
import type { DemoDB, RoleId } from "@/lib/domain/types";
import { IS_LIVE } from "@/lib/mode";
import { canAccess, navFor, navLabel } from "@/lib/nav";
import { cx } from "@/components/ui/primitives";

const pathOf = (href: string) => href.split(/[?#]/)[0];

/** 조치·요청·보고 — 글 속의 말로 찾는다 */
function records(db: DemoDB, q: string, hq: boolean): FindItem[] {
  const k = q.trim().toLowerCase();
  if (!k) return [];
  const out: FindItem[] = [];
  const short = (id: string) => db.sites.find((s) => s.id === id)?.shortName ?? "";
  if (hq) {
    for (const a of db.actions) if (a.title.toLowerCase().includes(k)) out.push({ href: "/insights", label: a.title, sub: short(a.siteId), kind: "조치", score: 2 });
    // 링크·전화 접수는 접수 번호·위치·접수자 이름·전화번호·소속으로도 찾는다 (전화가 오면 번호만 듣고 찾을 수 있게 · D-74 점검 10차)
    const digits = k.replace(/[^\d]/g, "");
    for (const r of db.partnerRequests) {
      const c = r.intake;
      const hit =
        r.title.toLowerCase().includes(k) ||
        (!!c && ([c.no, r.location ?? "", c.name ?? "", c.org ?? ""].some((x) => x.toLowerCase().includes(k)) || (digits.length >= 4 && (c.phone ?? "").replace(/[^\d]/g, "").includes(digits))));
      // 하자는 하자보수 화면에서 그 줄을 펼쳐 이력과 함께 (점검 11차)
      if (hit) out.push({ href: r.type === "defect" ? `/defects?req=${r.id}` : `/insights?req=${r.id}#requests`, label: r.title, sub: `${r.type === "defect" ? "하자 · " : ""}${c ? `${intakeVia(c)} · 접수 번호 ${c.no}` : "발주처"} · ${short(r.siteId)}`, kind: "요청", score: 2 });
    }
  }
  for (const r of db.reports)
    if (r.status === "submitted" && !r.importBatchId && (r.workDone + r.issues).toLowerCase().includes(k))
      out.push({ href: `/sites/${r.siteId}?tab=reports#report-${r.id}`, label: r.workDone.slice(0, 40), sub: `현장보고 · ${short(r.siteId)} · ${r.reportDate}`, kind: "보고", score: 4 });
  return out;
}

const isHq = (role: RoleId) => role === "ceo" || role === "manager";

export function Finder({ variant, className, onGo }: { variant: "bar" | "menu"; className?: string; onGo?: () => void }) {
  const db = useDb();
  const role = useRole();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const hq = isHq(role);
  const items = useMemo(() => {
    if (!db) return [];
    const can = (href: string) => canAccess(role, pathOf(href));
    const o: FindOptions = { hq, ceo: role === "ceo", mode: IS_LIVE ? "live" : "demo", can, menu: navFor(role).map((n) => ({ href: n.href, label: navLabel(n, role), desc: n.desc })) };
    return q.trim() ? findAll(db, q, { ...o, extra: records(db, q, hq).filter((x) => can(x.href)) }).slice(0, FIND_MAX) : findFirst(o);
  }, [db, q, role, hq]);
  useEffect(() => {
    if (!open || variant === "menu") return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, variant]);
  const typed = !!q.trim();
  const shown = open && (typed || (variant === "bar" && items.length > 0));
  const done = (href: string) => {
    setOpen(false);
    setQ("");
    setAt(-1);
    announceGoto(href);
    onGo?.();
  };
  // 지운 뒤에도 바로 다시 칠 수 있게 글쇠는 찾기 칸에 둔다
  const clear = () => {
    setQ("");
    setAt(-1);
    setOpen(false);
    input.current?.focus({ preventScroll: true });
  };
  const list = shown && (
    <div
      className={cx(
        variant === "bar" ? "anim-pop absolute left-0 right-0 top-[calc(100%+6px)] z-40 max-h-[min(34rem,calc(100dvh-7rem))] overflow-y-auto rounded-2xl border border-line bg-surface shadow-pop scroll-thin" : "mt-2 overflow-hidden rounded-2xl bg-surface text-ink",
      )}
    >
      {!typed && <p className="px-4 pb-0.5 pt-3 text-[0.75rem] font-bold text-ink-3">하려는 일을 적어도 찾습니다</p>}
      {items.length === 0 ? (
        <p className="px-4 py-4 text-[0.85rem] text-ink-3" role="status">
          ‘{q.trim()}’ 검색 결과가 없습니다.{hq && " ‘청구서’, ‘하자’처럼 짧게 적어 보세요."}
        </p>
      ) : (
        <div id={listId} role="listbox" aria-label="찾은 것" className="py-1.5">
          {items.map((r, i) => (
            <Link
              key={`${r.kind}${r.href}${r.label}`}
              id={`${listId}-${i}`}
              href={r.href}
              role="option"
              tabIndex={-1}
              aria-selected={at === i}
              onClick={() => done(r.href)}
              className={cx("row-hover flex min-h-11 items-center gap-3 px-4 py-2", at === i && "bg-surface-3")}
              data-testid="find-item"
            >
              <span className="shrink-0 rounded-md bg-surface-3 px-1.5 py-0.5 text-[0.7rem] font-bold text-ink-2">{r.kind}</span>
              <span className="min-w-0 flex-1">
                <span className={cx("block text-[0.88rem] font-semibold text-ink", variant === "bar" && "truncate")}>{r.label}</span>
                <span className="block truncate text-[0.75rem] text-ink-3">{r.sub}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
  return (
    <div
      ref={box}
      className={cx("relative", className)}
      onBlur={(e) => {
        // 탭으로 다른 곳에 가면 목록을 닫는다 (목록 안으로 가는 것은 빼고)
        if (variant === "bar" && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && (q || (variant === "bar" && open))) {
          // 휴대폰 메뉴에서는 메뉴가 아니라 찾기부터 비운다 (빈 칸이면 메뉴가 닫힌다)
          e.nativeEvent.stopImmediatePropagation();
          clear();
        }
      }}
    >
      <label className="relative block">
        <span className="sr-only">{hq ? "현장·화면·보고 찾기" : "현장·보고 찾기"}</span>
        <Search size={18} className={cx("pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2", variant === "bar" ? "text-ink-3" : "text-shell-muted")} aria-hidden />
        <input
          ref={input}
          value={q}
          role="combobox"
          aria-expanded={shown && items.length > 0}
          aria-controls={shown && items.length > 0 ? listId : undefined}
          aria-activedescendant={shown && at >= 0 && at < items.length ? `${listId}-${at}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          enterKeyHint="go"
          maxLength={60}
          onChange={(e) => {
            setQ(e.target.value);
            setAt(-1);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={(e) => {
            // 한글을 조합하는 중에는 화살표가 두 번 들어온다
            if (!e.nativeEvent.isComposing && shown && items.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setAt((n) => (n < 0 ? (step > 0 ? 0 : items.length - 1) : (n + step + items.length) % items.length));
              return;
            }
            if (e.key === "Enter") {
              const pick = items[at] ?? (typed ? items[0] : undefined);
              if (!pick || !shown) return;
              e.preventDefault();
              router.push(pick.href);
              e.currentTarget.blur();
              done(pick.href);
            }
          }}
          placeholder={hq ? "현장이나 할 일 찾기 (예: 청구서)" : "현장명, 보고 내용 검색"}
          className={cx(
            "h-11 w-full rounded-xl border pl-10 focus:outline-none focus:ring-3",
            variant === "bar"
              ? "border-line bg-surface-2 pr-3 text-[0.88rem] text-ink placeholder:text-ink-3 focus:border-active focus:bg-surface focus:ring-active/15"
              : "border-shell-line bg-shell-hover pr-11 text-[0.95rem] text-shell-strong placeholder:text-shell-muted focus:border-shell-strong focus:ring-white/15",
          )}
          data-testid={variant === "bar" ? "global-search" : "menu-search"}
        />
        {variant === "menu" && q && (
          <button type="button" onClick={clear} className="press absolute right-0 top-0 grid size-11 place-items-center rounded-xl text-shell-muted" aria-label="찾기 지우기">
            <X size={18} aria-hidden />
          </button>
        )}
      </label>
      {list}
    </div>
  );
}
