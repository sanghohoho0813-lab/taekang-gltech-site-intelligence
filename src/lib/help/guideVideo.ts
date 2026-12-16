/**
 * 안내 영상 (D-102) — ‘노무비 명세서로 생긴 기능’ 영상의 목차·설명과, 저장소(Vercel Blob)에 올린 파일 중 무엇을 틀지 고르는 규칙.
 * 영상 파일과 그 주소는 공개 저장소(GitHub)에 넣지 않는다 — 서버(src/server/guideVideo.ts)가 저장소에서 찾아 로그인한 대표·본사에게만 준다.
 */

export interface GuideChapter {
  /** 이 장으로 건너뛸 때 시작 시각(초) — 앞 문장이 끝난 쉼 안 */
  at: number;
  title: string;
  desc: string;
}

/** 영상 정보 (2026-12-16 확정본 · D-101까지의 화면) */
export const GUIDE_VIDEO = {
  title: "노무비 명세서로 생긴 기능",
  sub: "실제 노무비가 현장 원가로 — 명세서 올리기 · 한 화면 결과 · 노무비 속도 · 이익·알림 정리",
  durationSec: 301,
  madeOn: "2026-12-16",
  basis: "D-101까지의 화면",
  original: { label: "원본", spec: "1920×1080 · 60프레임", approxMB: 145 },
  phone: { label: "휴대폰용", spec: "1280×720 · 60프레임", approxMB: 29 },
} as const;

/** 장별 목차 — 시각은 실제 목소리가 시작하기 직전(쉼 안)으로 잡았다 (영상 제작 때 받아쓰기로 확인한 문장 시작 시각 기준) */
export const GUIDE_CHAPTERS: GuideChapter[] = [
  { at: 0, title: "시작 — 새 기능이 생긴 이유", desc: "실장님이 보내 주신 노무비 지급명세서로 생긴 기능들 · 화면 속 현장·숫자는 모두 시연용 가상 예시" },
  { at: 15.1, title: "지금까지와 달라진 점", desc: "작업 인원 × 일당으로 짐작하던 노무비 → 세무사 사무실 명세서의 실제 지급액이 현장 원가로" },
  { at: 30.6, title: "사용법 — 엑셀을 그대로 올리기", desc: "‘노무비 명세서’ 화면에 세무사 사무실 엑셀을 올리면 날짜별 합계·공수×단가·공제 등 아홉 가지 계산을 다시 해 봄" },
  { at: 46.6, title: "개인정보는 서버로 보내지 않음", desc: "이름·주민번호·계좌·주소·전화는 이 컴퓨터 화면 안에서만 읽고, 서버에는 현장별 합계만 저장" },
  { at: 57.4, title: "현장 짝짓기 · 두 번 잡히지 않게 · 취소", desc: "처음 한 번만 현장을 짝지으면 다음 달부터 자동 연결 · 이미 들어온 노무비는 빼고 모자란 만큼만 · 취소 버튼 하나로 원래대로" },
  { at: 74.9, title: "올린 뒤 보는 결과", desc: "현장별 지급액·평균 일당·날짜별 인원 · 현장소장 작업 인원 알림과 다른 날만 표시 · 기본 일당 맞추기" },
  { at: 104.4, title: "매일 보는 화면에도", desc: "대시보드 ‘실제 노무비’ 카드 · 현장 상세 원가 탭의 달별 지급액 · 지난달 명세서가 없으면 처리 대기 알림" },
  { at: 128.9, title: "노무비 속도", desc: "기름 경고등처럼 — 공정률에 비해 노무비가 빨리 나가면 노란색 · ‘노무 잔여예상 다시 잡기’는 사람이 보고 저장해야 바뀜 · 공정률이 한 달 넘게 그대로면 공정률 확인부터" },
  { at: 170.1, title: "이번에 더한 세 가지", desc: "① 예상 이익·이익률이 어떻게 바뀌는지 한 줄로 ② 대시보드 처리 대기에 올림 ③ ‘이유 적고 그대로 두기’ — 31일 멈춤 · 누가 언제 왜 멈췄는지 기록 · ‘다시 알리기’로 되돌림" },
  { at: 216.5, title: "지키는 원칙", desc: "개인정보는 서버로 보내지 않음 · 원가·예상은 사람이 확인하고 저장해야 바뀜 · 노무비 속도는 인공지능이 아닌 단순 비례 계산 · 참고용" },
  { at: 240.2, title: "실장님께 부탁드리는 것", desc: "11월 명세서를 운영 주소에 직접 올려 보기 · 노무비 원가 기준 확인 · 9·10월 명세서 · 현장소장님 공정률 한 달에 한 번 이상 확인" },
  { at: 285.1, title: "마무리 · 의견 부탁", desc: "짐작하던 노무비가 실제 노무비로 · 화면과 사용법은 아직 부족해 계속 고칩니다 — 불편한 점·궁금한 점을 알려 주세요" },
];

/** 이 기능으로 달라지는 점 — 운영하며 확인할 기대 효과 (측정한 성과가 아님) */
export const GUIDE_EFFECTS: string[] = [
  "현장 노무비를 짐작(인원 × 일당) 대신 세무사 명세서의 실제 지급액으로 봅니다.",
  "명세서 검산(아홉 가지 계산)을 사람이 하나하나 맞춰 보지 않아도 됩니다.",
  "노무비가 공정보다 빨리 나가는 현장을 완공 전에, 이익 영향과 함께 알 수 있습니다.",
];

/** 몇 분 몇 초 (예: 128.9 → "2:08") */
export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** 영상 길이 한국어 (301 → "5분 1초") */
export function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m ? (r ? `${m}분 ${r}초` : `${m}분`) : `${r}초`;
}

/** 지금 재생 위치가 속한 장 (목차에서 강조) */
export function chapterIndexAt(sec: number, chapters: GuideChapter[] = GUIDE_CHAPTERS): number {
  let i = 0;
  for (let k = 0; k < chapters.length; k++) if (sec + 0.05 >= chapters[k].at) i = k;
  return i;
}

export interface BlobEntry {
  pathname: string;
  url: string;
  downloadUrl: string;
  size: number;
  uploadedAt: string;
}

export interface GuideVideoFile {
  url: string;
  downloadUrl: string;
  size: number;
  name: string;
  uploadedAt: string;
}

export type GuideVideoResult =
  /** 영상이 있다 — 원본·휴대폰용 중 하나 이상 */
  | { status: "ready"; original: GuideVideoFile | null; phone: GuideVideoFile | null }
  /** 저장소가 이 프로젝트에 연결되지 않았다 (환경변수 없음 · 연결 후 다시 배포 전) */
  | { status: "not_connected" }
  /** 연결은 됐는데 영상(mp4)이 없다 */
  | { status: "no_files" }
  /** 영상이 ‘비공개(Private)’ 저장소에 있다 — 브라우저가 바로 재생할 수 없다 */
  | { status: "private_store" }
  /** 저장소를 읽지 못했다 (일시 오류·권한) */
  | { status: "error"; message: string };

const PUBLIC_HOST = /^[a-z0-9]+\.public\.blob\.vercel-storage\.com$/i;
const PRIVATE_HOST = /\.private\.blob\.vercel-storage\.com$/i;
const PHONE_NAME = /(720|phone|mobile|휴대폰)/i;

function hostOf(u: string): string {
  try {
    const x = new URL(u);
    return x.protocol === "https:" ? x.hostname : "";
  } catch {
    return "";
  }
}

const fileName = (pathname: string) => pathname.split("/").pop() || pathname;

/**
 * 저장소 파일 목록에서 틀 영상을 고른다.
 * - mp4만 · 공개 저장소 주소(https://<id>.public.blob.vercel-storage.com)만
 * - 이름에 ‘payroll’이 든 파일이 있으면 그것들만 (나중에 다른 영상을 같은 저장소에 올려도 섞이지 않게)
 * - 이름에 720·phone·mobile·휴대폰 → 휴대폰용, 나머지 → 원본 · 같은 종류가 여럿이면 가장 최근에 올린 것
 */
export function pickGuideVideo(blobs: BlobEntry[]): GuideVideoResult {
  const mp4 = blobs.filter((b) => /\.mp4$/i.test(b.pathname));
  if (!mp4.length) return { status: "no_files" };
  const pub = mp4.filter((b) => PUBLIC_HOST.test(hostOf(b.url)) && PUBLIC_HOST.test(hostOf(b.downloadUrl)));
  if (!pub.length) return mp4.some((b) => PRIVATE_HOST.test(hostOf(b.url))) ? { status: "private_store" } : { status: "no_files" };
  const named = pub.filter((b) => /payroll/i.test(fileName(b.pathname)));
  const pool = named.length ? named : pub;
  const latest = (list: BlobEntry[]): GuideVideoFile | null => {
    const b = [...list].sort((a, z) => z.uploadedAt.localeCompare(a.uploadedAt))[0];
    return b ? { url: b.url, downloadUrl: b.downloadUrl, size: b.size, name: fileName(b.pathname), uploadedAt: b.uploadedAt } : null;
  };
  const phone = latest(pool.filter((b) => PHONE_NAME.test(fileName(b.pathname))));
  const original = latest(pool.filter((b) => !PHONE_NAME.test(fileName(b.pathname))));
  return { status: "ready", original, phone };
}

/** 파일 크기 (MB, 소수 없이) */
export function fmtMB(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1_000_000))}MB`;
}
