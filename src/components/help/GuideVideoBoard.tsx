"use client";

/**
 * 안내 영상 화면 (D-102) — 노무비 명세서 기능 영상: 재생(원본 1080p · 휴대폰용 720p) · 장별 목차(누르면 그 시각으로) · 내려받기 · 설명.
 * 휴대폰 세로: 영상이 위에 붙어 있고 그 아래로 목차가 넘어간다. ‘가로로 크게’는 전체 화면(가능하면 가로 고정).
 * 영상 주소는 /api/guide-video가 로그인한 대표·본사에게만 준다 (공개 저장소·화면 데이터에 없음).
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Download, ListVideo, Maximize, RefreshCw } from "lucide-react";
import { PageBody, PageHeader } from "@/components/shell/AppShell";
import { Button, Card, Notice, Segmented, cx } from "@/components/ui/primitives";
import { useRole } from "@/lib/data/store";
import { IS_LIVE } from "@/lib/mode";
import { GUIDE_CHAPTERS, GUIDE_EFFECTS, GUIDE_VIDEO, chapterIndexAt, fmtClock, fmtDuration, fmtMB, type GuideVideoFile, type GuideVideoResult } from "@/lib/help/guideVideo";

type Quality = "original" | "phone";
type Load = { state: "loading" } | { state: "demo" } | { state: "failed"; message: string } | { state: "done"; result: GuideVideoResult };

const QUALITY_KEY = "tk-site-intel:guide-video-quality";
const POSTER = "/guide/payroll-video-poster.jpg";

function defaultQuality(): Quality {
  try {
    const saved = localStorage.getItem(QUALITY_KEY);
    if (saved === "original" || saved === "phone") return saved;
  } catch {
    // 무시
  }
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  return saveData || window.matchMedia("(max-width: 767px)").matches ? "phone" : "original";
}

export function GuideVideoBoard() {
  const role = useRole();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [checking, setChecking] = useState(false);
  const fetchSources = useCallback(async (refresh = false) => {
    setChecking(true);
    try {
      const res = await fetch(`/api/guide-video${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      if (res.status === 404 && !IS_LIVE) return setLoad({ state: "demo" });
      const body = (await res.json().catch(() => null)) as (GuideVideoResult & { error?: string }) | null;
      if (!res.ok || !body?.status) return setLoad({ state: "failed", message: body?.error ?? "영상 정보를 받지 못했습니다. 잠시 후 다시 열어 주세요." });
      setLoad({ state: "done", result: body });
    } catch {
      setLoad({ state: "failed", message: "인터넷 연결을 확인한 뒤 다시 열어 주세요." });
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    void fetchSources();
  }, [fetchSources]);

  const ready = load.state === "done" && load.result.status === "ready" ? load.result : null;
  const files = { original: ready?.original ?? null, phone: ready?.phone ?? null };
  const [quality, setQuality] = useState<Quality | null>(null);
  useEffect(() => setQuality(defaultQuality()), []);
  // 고른 화질 파일이 없으면 있는 쪽으로
  const q: Quality = quality && files[quality] ? quality : files.original ? "original" : "phone";
  const file = files[q];

  const videoRef = useRef<HTMLVideoElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const pending = useRef<{ at: number; play: boolean } | null>(null);
  const [cur, setCur] = useState(0);
  const [canSeek, setCanSeek] = useState(false);
  const tocRef = useRef<HTMLElement>(null);
  // PC에서 목차가 자체 스크롤이면, 재생 중인 장이 목차 안에서 보이게 (휴대폰은 화면 전체가 넘어가므로 건드리지 않음)
  useEffect(() => {
    const box = tocRef.current;
    if (!box || box.scrollHeight <= box.clientHeight + 1) return;
    const item = box.querySelectorAll<HTMLElement>('[data-testid="guide-video-chapter"]')[cur];
    if (!item) return;
    const top = item.offsetTop - box.offsetTop;
    if (top < box.scrollTop + 48) box.scrollTop = Math.max(0, top - 48);
    else if (top + item.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + item.offsetHeight - box.clientHeight + 8;
  }, [cur]);

  const changeQuality = (next: Quality) => {
    const v = videoRef.current;
    if (v && next !== q) pending.current = { at: v.currentTime, play: !v.paused };
    setQuality(next);
    try {
      localStorage.setItem(QUALITY_KEY, next);
    } catch {
      // 무시
    }
  };
  const onMeta = () => {
    const v = videoRef.current;
    setCanSeek(true);
    const p = pending.current;
    pending.current = null;
    if (!v || !p) return;
    v.currentTime = p.at;
    if (p.play) void v.play().catch(() => {});
  };
  const seek = (at: number) => {
    const v = videoRef.current;
    if (!v || !file) return;
    if (v.readyState < 1) {
      pending.current = { at, play: true };
      v.load();
    } else {
      v.currentTime = at;
      void v.play().catch(() => {});
    }
    setCur(chapterIndexAt(at));
    // 휴대폰에서 목차를 내려 본 뒤 누르면 영상이 보이게
    const box = playerRef.current?.getBoundingClientRect();
    if (box && (box.top < 0 || box.bottom > window.innerHeight)) playerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const big = async () => {
    const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!v) return;
    try {
      if (v.requestFullscreen) await v.requestFullscreen();
      else v.webkitEnterFullscreen?.();
      await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock?.("landscape");
    } catch {
      // 가로 고정이 안 되는 기기(아이폰 등) — 전체 화면만
    }
  };

  const status = load.state === "done" ? load.result.status : load.state;
  const isCeo = role === "ceo";

  return (
    <PageBody>
      <PageHeader
        eyebrow={<span>안내 영상</span>}
        title={GUIDE_VIDEO.title}
        desc={`${fmtDuration(GUIDE_VIDEO.durationSec)} · 장마다 몇 분 몇 초에 무슨 이야기를 하는지 목차에서 바로 갈 수 있습니다. 원본 그대로 보거나 내려받을 수 있습니다.`}
        right={
          <Link href="/payroll" className="no-print press inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-[0.82rem] font-semibold text-ink hover:bg-surface-2" data-testid="guide-video-back">
            <ArrowLeft size={15} aria-hidden />
            노무비 명세서
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_23rem] lg:grid-rows-[auto_auto_auto_auto_1fr]">
        {/* 영상 — 휴대폰 세로에서는 위에 붙어 있고 목차가 그 아래로 넘어간다 */}
        <div ref={playerRef} className="sticky top-[calc(var(--demo-bar-h)+3.6rem)] z-20 -mx-4 bg-canvas px-4 pb-2 pt-1 @min-[760px]:-mx-7 @min-[760px]:px-7 lg:static lg:z-auto lg:col-start-1 lg:mx-0 lg:bg-transparent lg:p-0" data-testid="guide-video-player">
          <div className="relative overflow-hidden rounded-2xl bg-black shadow-card aspect-video">
            {file ? (
              <video
                ref={videoRef}
                key="guide-video"
                src={file.url}
                poster={POSTER}
                controls
                playsInline
                preload="metadata"
                className="absolute inset-0 size-full"
                onLoadedMetadata={onMeta}
                onTimeUpdate={(e) => setCur(chapterIndexAt(e.currentTarget.currentTime))}
                onSeeked={(e) => setCur(chapterIndexAt(e.currentTarget.currentTime))}
                data-testid="guide-video"
                data-quality={q}
              >
                이 브라우저는 영상 재생을 지원하지 않습니다. 아래 ‘내려받기’로 받아서 보세요.
              </video>
            ) : (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={POSTER} alt="" className="absolute inset-0 size-full object-cover opacity-25" />
                <div className="absolute inset-0 grid place-items-center bg-black/45 p-4 text-center" data-testid="guide-video-status" data-status={status}>
                  <p className="max-w-md text-[0.9rem] font-semibold leading-relaxed text-white">
                    {status === "loading"
                      ? "영상을 불러오는 중…"
                      : status === "demo"
                        ? "시연판에는 영상이 연결되어 있지 않습니다. 운영 주소에서 로그인하면 볼 수 있습니다."
                        : status === "failed"
                          ? load.state === "failed" && load.message
                          : status === "error" && load.state === "done" && load.result.status === "error"
                            ? load.result.message
                            : isCeo
                              ? "영상 연결이 아직 끝나지 않았습니다 — 아래 ‘영상 연결 방법’을 봐 주세요."
                              : "영상 준비 중입니다. 대표님이 영상 연결을 마치면 여기에서 볼 수 있습니다."}
                  </p>
                </div>
              </>
            )}
          </div>
          {file && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {files.original && files.phone && (
                <Segmented
                  label="화질"
                  size="sm"
                  value={q}
                  onChange={changeQuality}
                  options={[
                    { value: "original", label: "원본 1080p", testId: "guide-video-q-original" },
                    { value: "phone", label: "휴대폰용 720p", testId: "guide-video-q-phone" },
                  ]}
                />
              )}
              <Button size="sm" variant="ghost" icon={<Maximize size={15} />} onClick={big} data-testid="guide-video-big">
                가로로 크게
              </Button>
              <p className="hidden min-w-0 flex-1 truncate text-right text-[0.8rem] text-ink-3 sm:block" data-testid="guide-video-now">
                {canSeek ? `지금 ${cur + 1}. ${GUIDE_CHAPTERS[cur].title}` : `${fmtDuration(GUIDE_VIDEO.durationSec)} · 장 ${GUIDE_CHAPTERS.length}개`}
              </p>
            </div>
          )}
        </div>

        {/* 목차 — PC는 오른쪽에 붙어 있고, 휴대폰은 영상 아래 */}
        <section ref={tocRef} tabIndex={0} aria-label="목차" className="min-w-0 rounded-[1.35rem] border border-line bg-surface shadow-card lg:col-start-2 lg:row-start-1 lg:row-span-5 lg:self-start lg:sticky lg:top-[calc(var(--demo-bar-h)+5rem)] lg:max-h-[calc(100dvh-var(--demo-bar-h)-6rem)] lg:overflow-y-auto scroll-thin" data-testid="guide-video-toc">
          <div className="flex items-center gap-2 px-4 pt-4 pb-2">
            <ListVideo size={18} className="text-theme-ink" aria-hidden />
            <h2 className="text-[1rem] font-extrabold text-ink">목차</h2>
            <span className="text-[0.8rem] text-ink-3">· {GUIDE_CHAPTERS.length}장 · 누르면 그 장면부터</span>
          </div>
          <ol className="px-2 pb-3">
            {GUIDE_CHAPTERS.map((c, i) => {
              const on = !!file && i === cur;
              return (
                <li key={c.at}>
                  <button
                    type="button"
                    onClick={() => seek(c.at)}
                    disabled={!file}
                    aria-current={on ? "true" : undefined}
                    className={cx("press flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left disabled:cursor-default", on ? "bg-active-soft" : "hover:bg-surface-2")}
                    data-testid="guide-video-chapter"
                    data-at={c.at}
                  >
                    <span className={cx("num mt-0.5 inline-flex h-6 min-w-[3.1rem] shrink-0 items-center justify-center rounded-md px-1.5 text-[0.78rem] font-bold", on ? "bg-solid text-white" : "bg-surface-3 text-ink-2")}>{fmtClock(c.at)}</span>
                    <span className="min-w-0">
                      <span className={cx("block text-[0.9rem] font-bold leading-snug", on ? "text-theme-ink" : "text-ink")}>
                        {i + 1}. {c.title}
                      </span>
                      <span className="mt-0.5 block text-[0.8rem] leading-relaxed text-ink-3">{c.desc}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>

        {/* 내려받기 */}
        <Card className="p-4 lg:col-start-1" data-testid="guide-video-downloads">
          <h2 className="flex items-center gap-2 text-[1rem] font-extrabold text-ink">
            <Download size={17} className="text-theme-ink" aria-hidden />
            내려받기
          </h2>
          {ready ? (
            <>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(["original", "phone"] as const).map((k) => {
                  const f: GuideVideoFile | null = files[k];
                  const meta = GUIDE_VIDEO[k];
                  return f ? (
                    <a key={k} href={f.downloadUrl} rel="noopener" className="press flex items-center gap-3 rounded-xl border border-line-strong bg-surface px-3.5 py-3 hover:bg-surface-2" data-testid={`guide-video-download-${k}`}>
                      <Download size={20} className="shrink-0 text-theme-ink" aria-hidden />
                      <span className="min-w-0">
                        <span className="block text-[0.92rem] font-bold text-ink">
                          {meta.label} 받기 · {fmtMB(f.size)}
                        </span>
                        <span className="block text-[0.78rem] text-ink-3">{meta.spec} · mp4</span>
                      </span>
                    </a>
                  ) : null;
                })}
              </div>
              <p className="mt-2 text-[0.78rem] leading-relaxed text-ink-3">받은 파일은 화질 손실 없는 원래 파일입니다. 휴대폰 데이터로 받으면 요금이 나올 수 있어 와이파이에서 받기를 권합니다. 받은 파일은 회사 밖으로 보내지 말아 주세요.</p>
            </>
          ) : (
            <p className="mt-2 text-[0.85rem] text-ink-3">영상이 연결되면 원본({GUIDE_VIDEO.original.spec} · 약 {GUIDE_VIDEO.original.approxMB}MB)과 휴대폰용({GUIDE_VIDEO.phone.spec} · 약 {GUIDE_VIDEO.phone.approxMB}MB)을 받을 수 있습니다.</p>
          )}
        </Card>

        {/* 연결 안내 (대표) */}
        {IS_LIVE && load.state === "done" && load.result.status !== "ready" && isCeo && <SetupGuide status={load.result.status} onCheck={() => void fetchSources(true)} checking={checking} />}

        {/* 이 영상에 대해 */}
        <Card className="p-4 lg:col-start-1" data-testid="guide-video-about">
          <h2 className="text-[1rem] font-extrabold text-ink">이 영상에 대해</h2>
          <p className="mt-1 text-[0.85rem] text-ink-2">{GUIDE_VIDEO.sub}</p>
          <h3 className="mt-3 text-[0.85rem] font-bold text-ink">이 기능으로 달라지는 점</h3>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[0.85rem] text-ink-2">
            {GUIDE_EFFECTS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p className="mt-1 text-[0.78rem] text-ink-3">기대하는 변화이며, 실제 효과는 운영하면서 확인합니다.</p>
          <h3 className="mt-3 text-[0.85rem] font-bold text-ink">알아 두실 점</h3>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[0.85rem] text-ink-2">
            <li>영상 속 현장·이름·금액은 모두 시연용 가상 예시입니다.</li>
            <li>‘노무비 속도’는 인공지능이 아니라 정해진 규칙으로 하는 단순 비례 계산입니다. 참고용으로 보시고 판단은 현장 사정을 기준으로 해 주세요.</li>
            <li>
              {GUIDE_VIDEO.madeOn} 기준({GUIDE_VIDEO.basis})으로 만든 영상이라, 화면이 고쳐지면 영상과 조금 다를 수 있습니다.
            </li>
          </ul>
        </Card>
      </div>
    </PageBody>
  );
}

function SetupGuide({ status, onCheck, checking }: { status: GuideVideoResult["status"]; onCheck: () => void; checking: boolean }) {
  return (
    <Card className="p-4 lg:col-start-1" data-testid="guide-video-setup">
      <h2 className="text-[1rem] font-extrabold text-ink">영상 연결 방법 (대표님 · 한 번만)</h2>
      {status === "private_store" && (
        <Notice tone="warn" className="mt-2">
          영상이 ‘비공개(Private)’ 저장소에 있습니다. 브라우저가 바로 재생할 수 있게 ‘공개(Public)’ 저장소를 새로 만들어 올려 주세요. (주소는 로그인한 대표·본사에게만 보입니다)
        </Notice>
      )}
      {status === "no_files" && (
        <Notice tone="info" className="mt-2">
          저장소는 연결되었습니다. 이제 영상 파일 2개를 올려 주세요(아래 2번).
        </Notice>
      )}
      <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[0.85rem] leading-relaxed text-ink-2">
        <li>
          Vercel에서 이 프로젝트를 열고 왼쪽 메뉴 <b>Storage</b> → <b>Create Storage</b> → <b>Blob</b> → <b>Continue</b>. 접근은 <b>Public</b>을 고르고 이름을 정한 뒤, ‘<b>Add a read-write token env var to this connection</b>’을 체크하고 <b>Create</b>를 누릅니다.
        </li>
        <li>
          만든 저장소의 <b>Browser</b> 화면에서 받은 영상 2개(이름에 <b>1080p60</b>·<b>phone720p</b>가 든 mp4)를 올립니다. 올리는 버튼이 보이지 않으면 개발 담당에게 알려 주세요. 다른 방법으로 올릴 수 있습니다.
        </li>
        <li>
          왼쪽 메뉴 <b>Deployments</b> → 맨 위 배포의 <b>⋯</b> → <b>Redeploy</b> → 확인 창에서 한 번 더 <b>Redeploy</b>(연결 설정이 적용됨).
        </li>
        <li>몇 분 뒤 아래 ‘다시 확인’을 누릅니다.</li>
      </ol>
      <p className="mt-2 text-[0.78rem] text-ink-3">무료 요금제(저장 1GB · 한 달 전송 10GB ≈ 원본 70번 재생) 안에서는 비용이 들지 않습니다. 넘어도 요금은 청구되지 않고, 영상만 최대 30일 멈추며 앱은 그대로입니다.</p>
      <Button size="sm" className="mt-3" icon={<RefreshCw size={15} />} onClick={onCheck} loading={checking} data-testid="guide-video-recheck">
        다시 확인
      </Button>
    </Card>
  );
}
