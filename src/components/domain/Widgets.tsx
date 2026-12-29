"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { AlertTriangle, CircleAlert, CircleCheck, Info, Sparkles, Database } from "lucide-react";
import { Badge, Button, cx } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/Modal";
import type { Health } from "@/lib/data/hooks";
import { useDb } from "@/lib/data/store";
import { fmtTime } from "@/lib/domain/format";
import { IS_LIVE } from "@/lib/mode";

export function HealthPill({ health }: { health: Health }) {
  const m = {
    ok: { tone: "ok" as const, t: "정상", I: CircleCheck },
    low: { tone: "info" as const, t: "확인", I: Info },
    medium: { tone: "warn" as const, t: "주의", I: CircleAlert },
    high: { tone: "err" as const, t: "경고", I: AlertTriangle },
  }[health];
  return (
    <Badge tone={m.tone} icon={<m.I size={13} aria-hidden />}>
      {m.t}
    </Badge>
  );
}

export function MethodChip({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[0.7rem] font-bold text-ink-2", className)}>
      규칙 기반 진단 (AI 아님)
    </span>
  );
}

export function Freshness({ className }: { className?: string }) {
  const db = useDb();
  return (
    <span className={cx("inline-flex items-center gap-1.5 text-[0.75rem] text-ink-3", className)} data-testid="freshness">
      <Database size={13} aria-hidden />
      {IS_LIVE ? "운영 DB · 마지막 변경" : "DEMO · 브라우저 로컬 저장소 · 마지막 업데이트"} <span className="num font-semibold text-ink-2">{db ? fmtTime(db.updatedAt, true) : "—"}</span>
    </span>
  );
}

/** AI Ready 마커 — 실제 AI API는 연결되지 않았음을 정직하게 설명 */
export function AiReadyButton({ context = "risk", force = false }: { context?: "risk" | "report"; force?: boolean }) {
  const [open, setOpen] = useState(false);
  // 운영판(LIVE) 업무 화면에는 ‘연결 예정’ 칩을 두지 않는다 — 영업용 표시가 매일 쓰는 화면에 남던 문제 (D-77 리허설). 설정의 ‘AI 연결 상태’ 카드에서만 보인다.
  if (IS_LIVE && !force) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press inline-flex items-center gap-1.5 rounded-full border border-dashed border-line-strong bg-surface px-2.5 py-1 text-[0.75rem] font-bold text-ink-2 hover:border-active hover:text-theme-ink"
        data-testid="ai-ready"
      >
        <Sparkles size={14} aria-hidden /> AI 요약 · 연결 예정
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="이 자리에는 나중에 AI를 연결할 수 있습니다 (지금은 연결 안 됨)"
        size="md"
        footer={<Button onClick={() => setOpen(false)}>확인</Button>}
      >
        <div className="space-y-4 text-[0.88rem] text-ink-2">
          <Section title="지금 이 화면은 무엇으로 판단하나요?">
            <p>
              <b>규칙 기반 진단</b>입니다. 이익률 하락 3%p, 원가항목 예산 5% 초과, 설계변경 원가의 변경공사 미등록, 미수 60일 초과 같은 <b>명확한 기준</b>으로 코드가 계산합니다. 금액·이익률 계산은 AI에 맡기지 않습니다.
            </p>
          </Section>
          <Section title={context === "risk" ? "AI가 들어가면 무엇을 하나요? (1개 기능만)" : "보고서에서 AI의 역할"}>
            <ul className="list-disc space-y-1 pl-5">
              <li>여러 위험 신호와 현장보고 문장을 함께 읽고 <b>대표에게 먼저 말할 3가지</b>를 자연어로 요약</li>
              <li>근거(사용한 데이터·수치)를 함께 표시하고, 실행은 반드시 사람이 승인 (L3)</li>
            </ul>
          </Section>
          <Section title="AI에 보낼 데이터 범위 (예정)">
            <p>현장 약칭·위험 신호 제목·근거 수치·현장보고 요약. 발주처 실명·개인정보·도면은 보내지 않습니다. API Key는 서버에만 보관합니다.</p>
          </Section>
          <Section title="연결 조건">
            <p>대표자 명시 승인 + API Key 제공 + 응답 시간 제한(타임아웃)·오류 시 규칙 기반 결과 유지. 현재 이 시스템은 외부 AI를 호출하지 않습니다.</p>
          </Section>
        </div>
      </Modal>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1 font-bold text-ink">{title}</p>
      {children}
    </div>
  );
}

/** 글자 폭 어림 (글자 크기 = 1) — 숫자 0.62 · 한글 0.95 · 점·쉼표 0.3 · 빈칸 0.26 */
const textEm = (s: string) => [...s].reduce((a, c) => a + (/[.,·]/.test(c) ? 0.3 : c === " " ? 0.26 : /[가-힣]/.test(c) ? 0.95 : 0.62), 0);

/**
 * 한 줄 숫자 — 칸보다 길면 글자를 줄여 칸 안에 넣는다 (D-108).
 * 큰 글씨·작은 휴대폰에서 ‘231.72억 원’이 칸 밖으로 나가 화면이 옆으로 밀리던 문제. 칸이 넉넉하면 원래 크기 그대로.
 */
/** fit: 움직이는 숫자(CountUp)처럼 글이 아닌 값이면 끝났을 때의 글을 넘긴다 */
export function FitNumber({ children, rem, fit = typeof children === "string" ? children : undefined }: { children: ReactNode; rem: number; fit?: string }) {
  if (!fit) return <span style={{ fontSize: `${rem}rem` }}>{children}</span>;
  return (
    <span className="block min-w-0 [container-type:inline-size]">
      <span className="block whitespace-nowrap" style={{ fontSize: `min(${rem}rem, ${Math.floor(960 / Math.max(1, textEm(fit))) / 10}cqi)` }}>
        {children}
      </span>
    </span>
  );
}

export function StatCard({
  label,
  value,
  sub,
  icon,
  group = "ops",
  href,
  testId,
  extra,
  className,
  fit,
}: {
  label: string;
  value: ReactNode;
  /** 움직이는 숫자일 때 끝났을 때의 글 — 칸에 맞춰 글자를 줄이는 데 쓴다 */
  fit?: string;
  sub?: ReactNode;
  icon: ReactNode;
  group?: "ops" | "growth" | "ax" | "admin";
  href?: string;
  testId?: string;
  extra?: ReactNode;
  className?: string;
}) {
  const color = `var(--g-${group})`;
  const body = (
    <div className="flex h-full flex-col gap-2 p-4">
      <div className="flex items-center gap-2.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-full" style={{ background: `color-mix(in srgb, ${color} 14%, var(--n-surface, #fff))`, color }} aria-hidden>
          {icon}
        </span>
        <p className="min-w-0 text-[0.8rem] font-semibold leading-snug text-ink-3 [word-break:keep-all]">{label}</p>
      </div>
      <div className="min-w-0">
        <p className="font-extrabold leading-tight tracking-[-0.01em] text-ink num">
          <FitNumber rem={1.55} fit={fit}>
            {value}
          </FitNumber>
        </p>
        {sub && <div className="mt-1 text-[0.76rem] leading-snug text-ink-3">{sub}</div>}
        {extra}
      </div>
    </div>
  );
  const cls = cx("block min-w-0 rounded-[1.4rem] border border-line bg-surface shadow-card", className);
  return href ? (
    <Link href={href} className={cx(cls, "lift")} data-testid={testId}>
      {body}
    </Link>
  ) : (
    <div className={cls} data-testid={testId}>
      {body}
    </div>
  );
}

export function Delta({ value, format, invert = false, zeroText = "변동 없음" }: { value: number; format: (v: number) => string; invert?: boolean; zeroText?: string }) {
  if (Math.abs(value) < 1e-9) return <span className="text-ink-3">{zeroText}</span>;
  const good = invert ? value < 0 : value > 0;
  return (
    <span className={cx("font-bold num", good ? "text-ok" : "text-err")}>
      {value > 0 ? "▲" : "▼"} {format(Math.abs(value))}
    </span>
  );
}

/** 원형 진행 표시 (공정률 등 · D-60) — 숫자를 가운데에 */
export function ProgressRing({ value, size = 52, label, tone = "theme" }: { value: number; size?: number; label: string; tone?: "theme" | "warn" | "err" }) {
  const v = Math.max(0, Math.min(100, value));
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const color = tone === "err" ? "var(--color-err)" : tone === "warn" ? "var(--color-warn)" : "var(--t-cta)";
  return (
    <span className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }} role="img" aria-label={`${label} ${Math.round(v)}%`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-line)" strokeWidth={6} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} />
      </svg>
      <span className="num absolute text-[0.78rem] font-extrabold text-ink" aria-hidden>
        {Math.round(v)}%
      </span>
    </span>
  );
}

/**
 * 숫자 칸 하나 (D-65) — 화면마다 따로 만들던 Stat·Tile을 하나로. 숫자는 크게, 설명은 작게.
 * 값이 비어 있으면(—) 큰 ‘—’ 대신 작은 ‘아직 없음’ (고장 난 숫자처럼 보이지 않게).
 */
export function MetricTile({ label, value, sub, tone, testId, compact }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "ok" | "warn" | "err"; testId?: string; compact?: boolean }) {
  const empty = value === "—" || value === "" || value === null || value === undefined;
  return (
    <div
      className={cx(
        "min-w-0 rounded-[1.4rem] border shadow-card",
        compact ? "px-4 py-3" : "p-4",
        tone === "err" ? "border-err/30 bg-err-bg" : tone === "warn" ? "border-warn/30 bg-warn-bg" : "border-line bg-surface",
      )}
      data-testid={testId}
    >
      <p className="text-[0.8rem] font-semibold leading-snug text-ink-3">{label}</p>
      {empty ? <p className="mt-1 text-[0.95rem] font-bold text-ink-3">아직 없음</p> : <p className="num mt-0.5 font-extrabold leading-tight tracking-[-0.01em] text-ink"><FitNumber rem={compact ? 1.3 : 1.55}>{value}</FitNumber></p>}
      {sub && <div className="mt-1 text-[0.76rem] leading-snug text-ink-3">{sub}</div>}
    </div>
  );
}
