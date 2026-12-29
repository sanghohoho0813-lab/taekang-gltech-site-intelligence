"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2, LogIn } from "lucide-react";
import { AuthFrame } from "@/components/auth/AuthFrame";
import { Notice, cx } from "@/components/ui/primitives";
import { BigLabel, HangulWarning, HqCall, PasswordInput, bigInputCls } from "@/components/auth/BigInputs";
import { api } from "@/lib/live/api";
import { announceSession } from "@/lib/data/store";
import { canAccess, homeFor } from "@/lib/nav";
import { safeNext } from "@/lib/live/safeNext";
import type { RoleId } from "@/lib/domain/types";


const LAST_ID = "tk-site-intel:last-login";

function LoginForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 이 기기에서 틀린 횟수 — 8번 틀리면 10분 잠기므로 미리 알린다 (서버는 계정 유무를 드러내지 않게 같은 문구만 준다 · D-77 리허설)
  const [fails, setFails] = useState(0);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  // 회사 대표 번호 (운영 설정에 넣었을 때만) — 승인 대기·여러 번 틀림일 때 ‘본사에 전화’ (D-97)
  const [phone, setPhone] = useState<string | null>(null);
  // 이 휴대폰에 이미 로그인된 사람 — 로그인 쪽지 QR로 다른 사람이 들어오면 앞 사람을 정리하고 바꾼다 (D-68)
  const [current, setCurrent] = useState<{ id: string; email: string; name: string; role: RoleId; mustChangePassword: boolean } | null>(null);

  useEffect(() => {
    void api<{ needsSetup: boolean; phone?: string | null }>("/api/setup").then((r) => {
      setNeedsSetup(!!r.data?.needsSetup);
      setPhone(r.data?.phone ?? null);
    });
    void api<{ me: { id: string; email: string; name: string; role: RoleId; mustChangePassword: boolean } }>("/api/auth/me").then((r) => setCurrent(r.ok && r.data?.me ? r.data.me : null));
    // 이 휴대폰에서 마지막으로 쓴 아이디를 미리 채워 둔다 (비밀번호는 저장하지 않음)
    // 로그인 쪽지 QR로 들어오면 그 사람 아이디를 채운다 (D-67) — 없으면 이 휴대폰에서 마지막으로 쓴 아이디
    const fromQr = params.get("id")?.trim().toLowerCase();
    if (fromQr && /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(fromQr)) {
      setEmail(fromQr);
      // 아이디가 채워졌으니 바로 비밀번호 칸으로 (D-68 점검 반영)
      window.setTimeout(() => document.getElementById("l-pw")?.focus(), 50);
      return;
    }
    try {
      const last = localStorage.getItem(LAST_ID);
      if (last) setEmail(last);
    } catch {
      // 무시
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!email.trim() || !password) {
      setError(!email.trim() ? "아이디(이메일)를 넣어 주세요." : "비밀번호를 넣어 주세요.");
      return;
    }
    setBusy(true);
    setError(null);
    // 다른 사람으로 바꿔 로그인: 로그인에 성공한 뒤에만 앞 사람 정리 — 서버가 앞 사람 세션·이 기기 알림을 지우고, 휴대폰은 보관 중인 출퇴근 좌표를 지운다 (D-68 점검 반영: 비밀번호를 틀리면 앞 사람은 그대로)
    const switching = !!current && current.email.toLowerCase() !== email.trim().toLowerCase();
    const endpoint = switching ? await import("@/lib/browser/push").then((m) => m.deviceEndpoint()).catch(() => undefined) : undefined;
    const r = await api<{ me: { role: RoleId; mustChangePassword: boolean }; replaced?: string }>("/api/auth/login", { body: { email: email.trim(), password, ...(endpoint ? { deviceEndpoint: endpoint } : {}) } });
    if (!r.ok || !r.data) {
      setError(r.error);
      // 비밀번호는 맞지만 승인 대기·승인 안 함·일시 정지 (D-90) — 오류가 아니라 안내로
      setBlocked(r.status === 403 && /승인|일시 정지/.test(r.error ?? ""));
      if (/비밀번호가 맞지/.test(r.error ?? "")) setFails((n) => n + 1);
      setBusy(false);
      return;
    }
    if (r.data.replaced) {
      const prevId = r.data.replaced;
      await import("@/lib/browser/outbox").then((m) => m.scrubQueuedLocation(prevId)).catch(() => {});
      await import("@/lib/browser/push").then((m) => m.dropBrowserSubscription()).catch(() => {});
    }
    try {
      localStorage.setItem(LAST_ID, email.trim().toLowerCase());
    } catch {
      // 무시
    }
    // 이 브라우저에 열려 있던 앞사람의 다른 탭이 바로 바뀌게 (D-124)
    announceSession();
    const { role, mustChangePassword } = r.data.me;
    // 다른 사람으로 바꿔 로그인했거나, 그 역할이 못 여는 화면이면 ‘next’를 따르지 않고 그 사람의 첫 화면으로 (D-68 점검 반영)
    const next = switching ? null : safeNext(params.get("next"));
    const target = next && canAccess(role, next.split("?")[0].split("#")[0]) ? next : homeFor(role);
    window.location.assign(mustChangePassword ? "/account?force=1" : target);
  };

  return (
    <AuthFrame title="로그인" desc="아이디(이메일)와 비밀번호를 넣으세요.">
      {needsSetup && (
        <Notice tone="info" title="아직 회사 설정 전입니다">
          처음 사용이라면{" "}
          <Link href="/setup" className="font-bold underline">
            회사 설정
          </Link>
          부터 진행하세요.
        </Notice>
      )}
      {current && (
        <div className="mt-3 rounded-2xl border-2 border-line bg-surface-2 px-4 py-3.5 text-[1.05rem]" data-testid="login-current">
          <p className="font-bold text-ink">이 기기는 지금 {current.name}님으로 로그인되어 있어요.</p>
          <button
            type="button"
            onClick={() => {
              const next = safeNext(params.get("next"));
              window.location.assign(current.mustChangePassword ? "/account?force=1" : next && canAccess(current.role, next.split("?")[0].split("#")[0]) ? next : homeFor(current.role));
            }}
            className="press mt-2.5 inline-flex min-h-12 w-full items-center justify-center rounded-full border-2 border-line-strong bg-surface px-4 text-[1.08rem] font-extrabold"
            data-testid="login-continue"
          >
            {current.name}님으로 계속하기
          </button>
          {current.email.toLowerCase() !== email.trim().toLowerCase() && (
            <p className="mt-2 text-[0.98rem] text-ink-2">다른 분이면 아래에 아이디·비밀번호를 넣으세요. 로그인되면 앞 사람은 이 기기에서 로그아웃됩니다.</p>
          )}
        </div>
      )}
      <form onSubmit={submit} className="mt-3 space-y-5" noValidate data-testid="login-form">
        <div>
          <BigLabel htmlFor="l-email">아이디 (이메일)</BigLabel>
          <input id="l-email" type="email" autoComplete="username" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} className={bigInputCls} value={email} onChange={(e) => setEmail(e.target.value)} required />
          <HangulWarning value={email} />
        </div>
        <div>
          <BigLabel htmlFor="l-pw">비밀번호</BigLabel>
          <PasswordInput id="l-pw" value={password} onChange={setPassword} autoComplete="current-password" show={show} onToggle={() => setShow((v) => !v)} />
        </div>
        {error && (
          <p className={cx("rounded-2xl px-4 py-3 text-[1.08rem] font-bold leading-relaxed", blocked ? "bg-warn-bg text-ink" : "bg-err-bg text-err")} role="alert" data-testid="login-error" data-blocked={blocked || undefined}>
            {error}
            {/* 비밀번호가 틀렸을 때만 — 인터넷·서버 오류에는 엉뚱한 안내가 되지 않게 (D-65) */}
            {/비밀번호가 맞지/.test(error) && <span className="mt-1 block text-[0.98rem] font-semibold text-ink-2">‘보기’를 눌러 비밀번호를 확인해 보세요. 영어 대문자·소문자를 구분합니다.</span>}
            {/비밀번호가 맞지/.test(error) && fails >= 3 && (
              <span className="mt-1 block text-[0.98rem] font-bold text-err" data-testid="login-lock-warning">
                여러 번 틀리면 10분 동안 잠깁니다. 모르면 본사에 전화해 임시 비밀번호를 새로 받으세요.
              </span>
            )}
          </p>
        )}
        {error && (blocked || fails >= 3) && <HqCall phone={phone} testId="login-call" />}
        <button type="submit" disabled={busy} aria-busy={busy || undefined} className="press inline-flex h-[4rem] w-full items-center justify-center gap-2 rounded-full bg-cta text-[1.3rem] font-extrabold text-cta-text shadow-card disabled:opacity-60" data-testid="login-submit">
          {busy ? <Loader2 size={22} className="animate-spin" aria-hidden /> : <LogIn size={22} aria-hidden />}
          로그인
        </button>
        <p className="text-center text-[1rem] leading-relaxed text-ink-2">
          한 번 로그인하면 쓰는 동안 이 휴대폰에서 계속 유지돼요.
          <br />
          비밀번호를 잊었다면 회사 관리자에게 초기화를 요청하세요.
        </p>
        {!needsSetup && (
          <Link href="/signup" className="press flex h-[3.4rem] w-full items-center justify-center rounded-full border-2 border-line-strong bg-surface text-[1.12rem] font-extrabold text-ink" data-testid="login-signup">
            처음이면 회원가입 신청
          </Link>
        )}
      </form>
    </AuthFrame>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
