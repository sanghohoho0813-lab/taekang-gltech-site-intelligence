"use client";

import Link from "next/link";
import { useMe, useFinancials, useSignals, siteHealth, userLabel } from "@/lib/data/hooks";
import { PageBody, PageHeader } from "@/components/shell/AppShell";
import { Button, EmptyState, PageSkeleton, ProgressBar, cx } from "@/components/ui/primitives";
import { IS_LIVE } from "@/lib/mode";
import { Facade } from "@/components/domain/Facade";
import { HealthPill } from "@/components/domain/Widgets";
import { fmtDate, fmtEok, fmtPct } from "@/lib/domain/format";

export default function SitesPage() {
  const { db, canSeeMoney, role, userId } = useMe();
  const fin = useFinancials(db);
  const signals = useSignals(db);
  if (!db) return <PageSkeleton />;
  // LIVE: 서버가 이미 담당 현장만 보낸다
  const sites = role === "field" && !IS_LIVE ? db.sites.filter((s) => s.fieldUserId === userId) : db.sites;
  // 본사 휴대폰만 작은 카드 (D-104) — 현장 직원의 ‘내 현장’은 그대로 크게
  const slim = role !== "field";
  return (
    <PageBody>
      <PageHeader
        title={role === "field" ? "내 현장" : "현장 관리"}
        desc={IS_LIVE ? `현장 ${sites.length}곳 — 카드를 누르면 손익·원가·공정 상세로 이동합니다.` : "가상 현장 3곳 — 카드를 누르면 손익·원가·공정 상세로 이동합니다."}
        right={
          IS_LIVE && (role === "ceo" || role === "manager") ? (
            <Link href="/admin?tab=sites">
              <Button variant="cta">현장 등록·수정</Button>
            </Link>
          ) : null
        }
      />
      {IS_LIVE && sites.length === 0 && <EmptyState title={role === "field" ? "담당 현장이 아직 없습니다" : "등록된 현장이 없습니다"} desc={role === "field" ? "본사에 현장 담당 지정을 요청하세요." : "운영 관리에서 첫 현장을 등록하세요."} />}
      {/* 휴대폰: 그림을 작게 옆으로 — 한 화면에 현장 한 곳만 보이던 것을 3~4곳 (D-104). 그림 표시는 목록 위 한 줄로 */}
      {slim && sites.length > 0 && <p className="-mt-2 text-[0.75rem] text-ink-3 @min-[760px]:hidden" data-testid="sites-illust-note">카드의 그림은 일러스트입니다 · 실제 현장 사진 아님</p>}
      <div className={cx("grid grid-cols-1 @min-[760px]:grid-cols-2 @min-[760px]:gap-4 @min-[1080px]:grid-cols-3", slim ? "gap-2.5" : "gap-4")}>
        {sites.map((s) => {
          const f = fin[s.id];
          const pill = <HealthPill health={siteHealth(signals, s.id)} />;
          if (slim)
            // 본사: 휴대폰은 작은 그림 + 줄인 내용(현장명·공종·담당·공정률·금액 한 줄), PC는 예전 카드 그대로
            return (
              <Link key={s.id} href={`/sites/${s.id}`} className="lift flex overflow-hidden rounded-2xl border border-line bg-surface shadow-card @min-[760px]:block" data-testid={`site-card-${s.id}`}>
                <Facade kind={s.illustration} className="w-[4.2rem] shrink-0 @min-[760px]:h-36 @min-[760px]:w-auto" labelClassName="hidden @min-[760px]:inline" />
                <div className="min-w-0 flex-1 space-y-1.5 px-3 py-2.5 @min-[760px]:space-y-2.5 @min-[760px]:p-4">
                  <div className="hidden items-center justify-between gap-2 @min-[760px]:flex">
                    <span className="text-[0.75rem] font-semibold text-ink-3">{s.code} · {s.workType}</span>
                    {pill}
                  </div>
                  <div className="flex items-start justify-between gap-2">
                    <p className="line-clamp-2 text-[0.95rem] font-bold leading-snug text-ink @min-[760px]:text-[1rem]">{s.name}</p>
                    <span className="shrink-0 @min-[760px]:hidden">{pill}</span>
                  </div>
                  <p className="truncate text-[0.78rem] text-ink-3">
                    <span className="@min-[760px]:hidden">{s.workType} · </span>
                    {s.region || <span className="@min-[760px]:hidden">{fmtDate(s.endDate)} 준공 예정</span>}
                    <span className="hidden @min-[760px]:inline">{s.region ? " · " : ""}{fmtDate(s.startDate)} ~ {fmtDate(s.endDate)}</span> · 담당 {userLabel(db, s.fieldUserId)}
                  </p>
                  <div className="flex items-center gap-2">
                    <ProgressBar value={s.progressPct} label={`${s.shortName} 공정률`} />
                    <b className="text-[0.8rem] num">{s.progressPct}%</b>
                  </div>
                  {canSeeMoney && (
                    <>
                      <p className="text-[0.78rem] text-ink-3 @min-[760px]:hidden" data-testid={`site-card-money-${s.id}`}>
                        계약 <b className="num text-ink">{fmtEok(f.adjustedContract, { unit: false, digits: 1 })}</b> · 원가 <b className="num text-ink">{fmtEok(f.eac, { unit: false, digits: 1 })}</b> · 이익률 <b className="num text-ink">{fmtPct(f.marginPct)}</b>
                      </p>
                      <dl className="hidden grid-cols-3 gap-2 border-t border-line pt-2.5 text-center @min-[760px]:grid">
                        <div>
                          <dt className="text-[0.7rem] text-ink-3" title="승인된 변경계약 포함">계약금액</dt>
                          <dd className="text-[0.88rem] font-bold num">{fmtEok(f.adjustedContract)}</dd>
                        </div>
                        <div>
                          <dt className="text-[0.7rem] text-ink-3">예상 총원가</dt>
                          <dd className="text-[0.88rem] font-bold num">{fmtEok(f.eac)}</dd>
                        </div>
                        <div>
                          <dt className="text-[0.7rem] text-ink-3">이익률</dt>
                          <dd className="text-[0.88rem] font-bold num">{fmtPct(f.marginPct)}</dd>
                        </div>
                      </dl>
                    </>
                  )}
                </div>
              </Link>
            );
          return (
            <Link key={s.id} href={`/sites/${s.id}`} className="lift block overflow-hidden rounded-2xl border border-line bg-surface shadow-card" data-testid={`site-card-${s.id}`}>
              <Facade kind={s.illustration} className="h-36" />
              <div className="space-y-2.5 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.75rem] font-semibold text-ink-3">{s.code} · {s.workType}</span>
                  {pill}
                </div>
                <p className="text-[1rem] font-bold leading-snug text-ink">{s.name}</p>
                <p className="text-[0.78rem] text-ink-3">{s.region ? `${s.region} · ` : ""}{fmtDate(s.startDate)} ~ {fmtDate(s.endDate)} · 담당 {userLabel(db, s.fieldUserId)}</p>
                <div className="flex items-center gap-2">
                  <ProgressBar value={s.progressPct} label={`${s.shortName} 공정률`} />
                  <b className="text-[0.8rem] num">{s.progressPct}%</b>
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </PageBody>
  );
}
