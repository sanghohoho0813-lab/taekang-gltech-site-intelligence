"use client";

import { GOTO } from "@/lib/browser/urlTab";
import { createContext, forwardRef, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, CircleAlert, CircleCheck, Info, Loader2 } from "lucide-react";
import type { Severity } from "@/lib/domain/types";
import { SEVERITY_LABEL } from "@/lib/domain/labels";
import { IS_LIVE } from "@/lib/mode";
import { olderIndexes } from "@/lib/ui/recent";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

type Variant = "cta" | "primary" | "outline" | "ghost" | "danger" | "soft";
type Size = "sm" | "md" | "lg";

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean; icon?: ReactNode; block?: boolean }
>(function Button({ variant = "outline", size = "md", loading, icon, block, className, children, disabled, ...rest }, ref) {
  const base =
    "press inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap select-none disabled:opacity-50 disabled:pointer-events-none";
  const sizes: Record<Size, string> = {
    sm: "h-9 px-3 text-[0.82rem]",
    md: "h-11 px-4 text-[0.9rem]",
    lg: "h-[3.1rem] px-5 text-[1rem] font-bold",
  };
  const variants: Record<Variant, string> = {
    cta: "bg-cta text-cta-text font-bold shadow-card hover:brightness-[1.06] active:brightness-95",
    primary: "bg-primary text-white hover:brightness-110",
    outline: "bg-surface text-ink border border-line-strong hover:bg-surface-2 hover:border-ink-3",
    ghost: "text-ink-2 hover:bg-surface-3",
    danger: "bg-surface text-err border border-err/40 hover:bg-err-bg",
    soft: "bg-active-soft text-theme-ink hover:brightness-[0.98] border border-transparent",
  };
  return (
    <button
      ref={ref}
      className={cx(base, sizes[size], variants[variant], block && "w-full", className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Loader2 className="animate-spin" size={18} aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function Card({ className, children, as: As = "section", ...rest }: { className?: string; children: ReactNode; as?: "section" | "div" | "article" } & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={cx("min-w-0 rounded-[1.35rem] border border-line bg-surface shadow-card", className)} {...rest}>
      {children}
    </As>
  );
}

/** 본사 화면이면 true — 화면 틀(AppShell)이 정한다. 현장 직원·발주처·로그인 전 화면은 기본값(false)이라 설명이 늘 다 보인다 (D-105) */
export const BriefTextContext = createContext(false);

/**
 * 긴 설명 한 줄 + ‘자세히’ (D-104 화면 설명 · D-105 카드 설명). 넘칠 때만 단추가 생기고, 인쇄에는 다 나온다.
 * scope "all" = 넓은 화면에서도 한 줄 · "phone" = 휴대폰 폭에서만 한 줄
 */
export function BriefText({ children, scope, className, testId }: { children: ReactNode; scope: "all" | "phone"; className?: string; testId: string }) {
  const brief = useContext(BriefTextContext);
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !brief || open) return;
    const check = () => setLong(el.scrollHeight > el.clientHeight + 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [brief, open, children]);
  if (!brief) return <p className={className}>{children}</p>;
  return (
    <div className="flex items-start gap-2">
      <p ref={ref} className={cx("min-w-0 flex-1 print:line-clamp-none", className, !open && (scope === "all" ? "line-clamp-1" : "line-clamp-1 @min-[760px]/shell:line-clamp-none"))} data-testid={testId}>
        {children}
      </p>
      {(long || open) && (
        // 글자는 작아도 누르는 자리는 32px (위아래로 넓힌 만큼 당겨 줄 높이는 그대로)
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={cx("no-print press -my-1.5 min-h-8 shrink-0 rounded-md px-1.5 text-[0.82rem] font-semibold text-theme-ink hover:underline", scope === "phone" && "@min-[760px]/shell:hidden")} data-testid={`${testId}-toggle`}>
          {open ? "접기" : "자세히"}
        </button>
      )}
    </div>
  );
}

/** subFull: 할 일·주의가 담긴 설명은 휴대폰에서도 접지 않는다 (D-105) */
export function CardHeader({ title, sub, subFull, right, className }: { title: ReactNode; sub?: ReactNode; subFull?: boolean; right?: ReactNode; className?: string }) {
  const subCls = "text-[0.82rem] text-ink-3";
  return (
    <div className={cx("card-head flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-5 pt-4 pb-3", className)}>
      <div className="min-w-[min(100%,11rem)] flex-1 @min-[760px]/shell:min-w-[min(100%,13rem)]">
        <h2 className="text-[1.05rem] font-bold text-ink leading-snug">{title}</h2>
        {sub && (
          <div className="mt-0.5">
            {subFull ? (
              <p className={subCls}>{sub}</p>
            ) : (
              <BriefText scope="phone" className={subCls} testId="card-sub">
                {sub}
              </BriefText>
            )}
          </div>
        )}
      </div>
      {/* max-w-full: 오른쪽 단추가 여러 개면 줄을 바꾼다 — 휴대폰에서 카드가 화면 밖으로 넓어지던 문제 (D-78 첫 달 리허설) */}
      {right && <div className="flex max-w-full shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}

/**
 * 주소 끝 #이름표가 바뀔 때마다 알려 준다 — 접힌 곳에 있는 줄로 가는 링크가 헛돌지 않게 (D-105).
 * 화면 안 링크(Next Link)는 hashchange를 내지 않아, 누른 뒤에도 한 번 확인한다. 맞으면 펼친 뒤 그 자리로 옮긴다.
 */
function useHashTarget(names: string, onHit: () => void) {
  const hit = useRef(onHit);
  // 한 번 찾아간 주소는 기억한다 — 목록이 바뀔 때마다 그 자리로 다시 끌려가지 않게 (D-110)
  const seen = useRef({ raw: "", done: false });
  useEffect(() => {
    hit.current = onHit;
  });
  useEffect(() => {
    if (!names) return;
    const list = names.split("\n");
    const check = () => {
      const raw = window.location.hash.slice(1);
      if (raw !== seen.current.raw) seen.current = { raw, done: false };
      if (seen.current.done) return;
      let h = raw;
      try {
        h = decodeURIComponent(raw);
      } catch {
        // 깨진 주소는 있는 그대로 비교
      }
      if (!h || !list.includes(h)) return;
      seen.current.done = true;
      hit.current();
      window.setTimeout(() => document.getElementById(h)?.scrollIntoView({ block: "start" }), 60);
    };
    const later = () => window.setTimeout(check, 0);
    // 찾기에서 같은 곳을 다시 골랐을 때도 연다 (D-117)
    const again = () => {
      seen.current = { raw: "", done: false };
      check();
    };
    check();
    window.addEventListener(GOTO, again);
    window.addEventListener("hashchange", check);
    window.addEventListener("click", later);
    return () => {
      window.removeEventListener(GOTO, again);
      window.removeEventListener("hashchange", check);
      window.removeEventListener("click", later);
    };
  }, [names]);
}

/**
 * 긴 이력은 최근 몇 건만 (D-105). 숨긴 줄도 문서에는 남아 있어 인쇄하면 다 나온다.
 * 줄마다 className={cx("flex …", older.cls(i))} · 목록 아래 {older.button}
 * anchor: 줄의 id — 그 줄로 가는 링크(#…)로 들어오면 저절로 펼친다.
 */
export function useOlder<T>(items: readonly T[], { limit = 5, keep, anchor, noun = "건", testId }: { limit?: number; keep?: (x: T) => boolean; anchor?: (x: T) => string; noun?: string; testId: string }) {
  const [open, setOpen] = useState(false);
  const older = olderIndexes(items, limit, keep);
  useHashTarget(anchor ? items.filter((_, i) => older.has(i)).map(anchor).join("\n") : "", () => setOpen(true));
  return {
    cls: (i: number) => (!open && older.has(i) ? "not-print:hidden" : ""),
    button: older.size ? (
      <div className="no-print px-5 pb-3">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="press inline-flex min-h-10 w-full items-center justify-center gap-1 rounded-xl bg-surface-2 px-3 text-[0.84rem] font-semibold text-ink-2 hover:bg-surface-3" data-testid={testId}>
          {open ? "최근 것만 보기" : `모두 보기 (${items.length}${noun})`}
          <ChevronDown size={16} className={cx("transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      </div>
    ) : null,
  };
}

/**
 * 접는 묶음 (D-105) — 제목 줄에 지금 상태(hint)를 적어, 열지 않아도 무엇으로 되어 있는지 보인다.
 * - 한 번 연 내용은 접어도 그대로 남아 있다 (적던 글이 지워지지 않게).
 * - 주소 끝 #id 로 들어오면 저절로 열린다. anchors: 안에 든 다른 이름표(#push 등)로 와도 연다.
 * - remember: 이 브라우저가 열어 둔 상태를 기억한다.
 */
export function Fold({ id, title, hint, icon, defaultOpen = false, remember = false, anchors, card = false, tour, children }: { id: string; title: ReactNode; hint?: ReactNode; icon?: ReactNode; defaultOpen?: boolean; remember?: boolean; anchors?: string[]; card?: boolean; tour?: string; children: ReactNode }) {
  const key = `tk-site-intel:fold:${id}`;
  const body = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [seen, setSeen] = useState(defaultOpen);
  const show = (v: boolean) => {
    setOpen(v);
    if (v) setSeen(true);
  };
  useEffect(() => {
    if (!remember) return;
    try {
      const v = localStorage.getItem(key);
      if (v) show(v === "1");
    } catch {
      // 저장소를 못 써도 기본 상태로 동작
    }
  }, [key, remember]);
  useHashTarget([id, ...(anchors ?? [])].join("\n"), () => show(true));
  const toggle = () => {
    show(!open);
    if (!remember) return;
    try {
      localStorage.setItem(key, open ? "0" : "1");
    } catch {
      // 위와 같음
    }
  };
  return (
    <section id={id} className={cx("scroll-mt-24", card && "rounded-[1.35rem] border border-line bg-surface shadow-card")} data-testid={`fold-${id}`} data-open={open ? "1" : "0"} data-tour={tour}>
      <h2>
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={body} className={cx("press flex min-h-14 w-full items-center gap-3 rounded-[1.35rem] px-5 py-3 text-left hover:bg-surface-2", !card && "border border-line bg-surface shadow-card")} data-testid={`fold-${id}-toggle`}>
          {icon && (
            <span className="shrink-0 text-ink-3" aria-hidden>
              {icon}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-[1rem] font-bold leading-snug text-ink">{title}</span>
            {hint && <span className="block text-[0.8rem] leading-snug text-ink-3">{hint}</span>}
          </span>
          <ChevronDown size={18} className={cx("shrink-0 text-ink-3 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      </h2>
      <div id={body} hidden={!open} className={card ? "border-t border-line pt-4" : "mt-3 space-y-5"}>
        {seen && children}
      </div>
    </section>
  );
}

type Tone = "neutral" | "ok" | "warn" | "err" | "info" | "theme" | "demo" | "dark";
export function Badge({ tone = "neutral", children, className, icon, ...rest }: { tone?: Tone; children: ReactNode; className?: string; icon?: ReactNode } & Omit<React.HTMLAttributes<HTMLSpanElement>, "children" | "className">) {
  const tones: Record<Tone, string> = {
    neutral: "bg-surface-3 text-ink-2 border-line",
    ok: "bg-ok-bg text-ok border-ok/20",
    warn: "bg-warn-bg text-warn border-warn/25",
    err: "bg-err-bg text-err border-err/25",
    info: "bg-info-bg text-info border-info/20",
    theme: "bg-active-soft text-theme-ink border-transparent",
    demo: "bg-[#FFF7D6] text-[#7A5200] border-[#F2D27A]",
    dark: "bg-ink text-white border-ink",
  };
  return (
    <span {...rest} className={cx("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[0.75rem] font-semibold leading-5 whitespace-nowrap", tones[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export function DemoBadge({ compact = false, className }: { compact?: boolean; className?: string }) {
  // 실제 운영(LIVE) 데이터에는 가상 데이터 표시를 하지 않는다
  if (IS_LIVE) return null;
  return (
    <Badge tone="demo" className={className}>
      <span aria-hidden className="inline-block size-1.5 rounded-full bg-[#C98A00]" />
      {compact ? "DEMO" : "DEMO · 가상 시연 데이터"}
    </Badge>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const map = {
    high: { tone: "err" as const, Icon: AlertTriangle },
    medium: { tone: "warn" as const, Icon: CircleAlert },
    low: { tone: "info" as const, Icon: Info },
  }[severity];
  return (
    <Badge tone={map.tone} icon={<map.Icon size={13} aria-hidden />}>
      {SEVERITY_LABEL[severity]}
    </Badge>
  );
}

export function StatusDot({ tone }: { tone: "ok" | "warn" | "err" | "neutral" }) {
  const c = { ok: "bg-ok", warn: "bg-warn", err: "bg-err", neutral: "bg-ink-3" }[tone];
  return <span aria-hidden className={cx("inline-block size-2 rounded-full", c)} />;
}

export function ProgressBar({ value, tone = "theme", label, className, animate = true }: { value: number; tone?: "theme" | "ok" | "warn" | "err" | "neutral"; label?: string; className?: string; animate?: boolean }) {
  const v = Math.max(0, Math.min(100, value));
  const c = { theme: "bg-active", ok: "bg-ok", warn: "bg-warn", err: "bg-err", neutral: "bg-ink-3" }[tone];
  return (
    <div className={cx("h-2 w-full rounded-full bg-surface-3 overflow-hidden", className)} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={cx("h-full rounded-full", c, animate && "anim-bar")} style={{ width: `${v}%` }} />
    </div>
  );
}

/** 값이 바뀌면 이전 값에서 새 값으로 숫자가 이동 (계산 결과를 보여주는 표시용 — 숫자를 지어내지 않는다) */
export function CountUp({ value, format, duration = 650, className }: { value: number; format: (v: number) => string; duration?: number; className?: string }) {
  const [shown, setShown] = useState(value);
  const prev = useRef(value);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    const from = prev.current;
    const to = value;
    prev.current = value;
    if (from === to) return;
    const reduce = document.documentElement.dataset.motion === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 2300);
    if (reduce) {
      setShown(to);
      return () => clearTimeout(t);
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const e = 1 - Math.pow(1 - p, 3);
      setShown(p < 1 ? from + (to - from) * e : to);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [value, duration]);
  return (
    <span className={cx("num rounded-md transition-colors", flash && "bg-active-soft", className)} data-value={value}>
      {format(shown)}
    </span>
  );
}

export function EmptyState({ icon, title, desc, action }: { icon?: ReactNode; title: string; desc?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center gap-2 py-10 px-6">
      {icon && <div className="text-ink-3 mb-1">{icon}</div>}
      <p className="font-semibold text-ink">{title}</p>
      {desc && <p className="text-[0.85rem] text-ink-3 max-w-sm">{desc}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-xl bg-surface-3", className)} />;
}

export function PageSkeleton() {
  return (
    <div className="p-5 md:p-8 space-y-5" aria-busy="true" aria-label="불러오는 중">
      <Skeleton className="h-10 w-72" />
      {/* 신호가 약한 휴대폰은 처음 열 때 10초도 걸린다 — 회색 상자만 보이면 고장으로 여긴다. 화면 코드가 아직 안 와도 뜨게 CSS로만 (D-125) */}
      <p className="anim-late text-[1rem] font-semibold text-ink-2">불러오고 있어요. 신호가 약하면 처음에는 조금 걸려요.</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}

export function Notice({ tone = "info", title, children, className }: { tone?: "info" | "warn" | "err" | "ok"; title?: ReactNode; children?: ReactNode; className?: string }) {
  const m = {
    info: { c: "bg-info-bg border-info/20 text-ink-2", I: Info, ic: "text-info" },
    warn: { c: "bg-warn-bg border-warn/25 text-ink-2", I: AlertTriangle, ic: "text-warn" },
    err: { c: "bg-err-bg border-err/25 text-ink-2", I: CircleAlert, ic: "text-err" },
    ok: { c: "bg-ok-bg border-ok/20 text-ink-2", I: CircleCheck, ic: "text-ok" },
  }[tone];
  return (
    <div className={cx("flex gap-2.5 rounded-xl border px-3.5 py-3 text-[0.85rem]", m.c, className)} role={tone === "err" ? "alert" : undefined}>
      <m.I size={18} className={cx("shrink-0 mt-0.5", m.ic)} aria-hidden />
      <div className="min-w-0">
        {title && <p className="font-semibold text-ink">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function Field({ label, htmlFor, required, hint, error, children, counter }: { label: string; htmlFor: string; required?: boolean; hint?: ReactNode; error?: string; children: ReactNode; counter?: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={htmlFor} className="text-[0.88rem] font-semibold text-ink">
          {label}
          {required && <span className="text-err ml-0.5" aria-hidden>*</span>}
        </label>
        {counter && <span className="text-[0.75rem] text-ink-3 num">{counter}</span>}
      </div>
      {children}
      {error ? (
        <p className="text-[0.8rem] font-medium text-err" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[0.78rem] text-ink-3">{hint}</p>
      ) : null}
    </div>
  );
}

export const inputCls =
  "w-full rounded-xl border border-line-strong bg-surface px-3.5 py-2.5 text-[0.95rem] text-ink placeholder:text-ink-3/80 transition-colors focus:border-active focus:outline-none focus:ring-3 focus:ring-active/20 disabled:bg-surface-3";

export function Segmented<T extends string>({ value, onChange, options, label, size = "md" }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; icon?: ReactNode; testId?: string }[]; label: string; size?: "sm" | "md" | "lg" }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-xl border border-line bg-surface-2 p-1 gap-1">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            data-testid={o.testId}
            onClick={() => onChange(o.value)}
            className={cx(
              "press inline-flex items-center gap-1.5 rounded-lg font-semibold whitespace-nowrap",
              size === "sm" ? "h-8 px-2.5 text-[0.78rem]" : size === "lg" ? "h-12 px-4 text-[1.05rem]" : "min-h-11 px-3 text-[0.85rem]",
              on ? "bg-surface text-ink shadow-sm ring-1 ring-line-strong" : "text-ink-3 hover:text-ink hover:bg-surface",
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function KeyValue({ k, v, className }: { k: ReactNode; v: ReactNode; className?: string }) {
  return (
    <div className={cx("flex items-baseline justify-between gap-3 py-1.5", className)}>
      <dt className="text-[0.85rem] text-ink-3">{k}</dt>
      <dd className="text-[0.92rem] font-semibold text-ink num text-right">{v}</dd>
    </div>
  );
}
