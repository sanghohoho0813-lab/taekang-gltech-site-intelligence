/**
 * 안내 영상 찾기 (D-102) — Vercel Blob 저장소에서 영상 파일을 찾는다. 서버 전용.
 * - 영상 주소는 공개 저장소(GitHub)·화면 데이터·백업에 넣지 않고, 로그인한 대표·본사가 영상 화면을 열 때만 준다 (/api/guide-video).
 * - 저장소 연결은 Vercel이 넣는 환경변수로 안다: BLOB_READ_WRITE_TOKEN(읽기·쓰기 키) 또는 BLOB_STORE_ID(+ Vercel이 실행 중에 주는 OIDC 키).
 * - 목록 읽기는 Vercel Blob의 ‘고급 작업’(무료 요금제 월 2,000회)이라 결과를 잠시 기억한다.
 */
import { pickGuideVideo, type BlobEntry, type GuideVideoResult } from "@/lib/help/guideVideo";

export type BlobLister = () => Promise<BlobEntry[]>;

/** 저장소가 이 배포에 연결되어 있는가 — 읽기·쓰기 키가 먼저 */
export function blobConnection(): "token" | "oidc" | null {
  if (process.env.BLOB_READ_WRITE_TOKEN?.trim()) return "token";
  if (process.env.BLOB_STORE_ID?.trim()) return "oidc";
  return null;
}

const LIST_TIMEOUT_MS = 8_000;
const MAX_PAGES = 5;

/** Vercel 공식 라이브러리로 파일 목록 읽기 (읽기·쓰기 키가 있으면 그것을, 없으면 OIDC) */
async function vercelBlobList(): Promise<BlobEntry[]> {
  const { list } = await import("@vercel/blob");
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim() || undefined;
  const out: BlobEntry[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await list({ limit: 1000, cursor, token, abortSignal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
    for (const b of r.blobs) out.push({ pathname: b.pathname, url: b.url, downloadUrl: b.downloadUrl, size: b.size, uploadedAt: new Date(b.uploadedAt).toISOString() });
    if (!r.hasMore || !r.cursor) break;
    cursor = r.cursor;
  }
  return out;
}

/**
 * 찾은 결과 기억 — 영상이 있으면 10분, 없거나 오류면 1분 (올린 직후 ‘다시 확인’은 15초 지나면 새로 읽음).
 * 영상을 이미 찾았으면 ‘다시 확인’도 10분 기억을 그대로 쓴다 — 저장소 목록 읽기는 무료 한도가 작은 작업이라,
 * 누가 버튼을 계속 눌러도 한도를 쓰지 않게 (D-103). 영상을 바꿔 올린 뒤에는 최대 10분 뒤 새 영상이 나온다.
 */
const READY_TTL_MS = 10 * 60_000;
const MISS_TTL_MS = 60_000;
const REFRESH_MIN_MS = 15_000;
let cache: { at: number; result: GuideVideoResult } | null = null;

export function resetGuideVideoCache() {
  cache = null;
}

export async function findGuideVideo(opts: { refresh?: boolean; lister?: BlobLister; now?: number } = {}): Promise<GuideVideoResult> {
  const now = opts.now ?? Date.now();
  if (!opts.lister && !blobConnection()) return { status: "not_connected" };
  if (cache) {
    const age = now - cache.at;
    const ttl = cache.result.status === "ready" ? READY_TTL_MS : MISS_TTL_MS;
    if (age < (opts.refresh && cache.result.status !== "ready" ? Math.min(ttl, REFRESH_MIN_MS) : ttl)) return cache.result;
  }
  let result: GuideVideoResult;
  try {
    result = pickGuideVideo(await (opts.lister ?? vercelBlobList)());
  } catch (e) {
    // 키·주소 같은 내용은 화면에 내보내지 않는다 (서버 기록에만)
    console.error("[guide-video]", e instanceof Error ? e.message : e);
    result = { status: "error", message: "영상 저장소를 읽지 못했습니다. 잠시 후 ‘다시 확인’을 눌러 주세요. 계속되면 저장소가 이 프로젝트에 연결되어 있는지 확인해 주세요." };
  }
  cache = { at: now, result };
  return result;
}
