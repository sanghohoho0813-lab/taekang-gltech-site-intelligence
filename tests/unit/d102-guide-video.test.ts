/**
 * D-102 안내 영상 — 목차 시각·표시, 저장소 파일 중 틀 영상 고르기(공개 저장소 mp4만 · payroll 우선 · 720/phone → 휴대폰용 · 최근 것),
 * 저장소 연결 판단(환경변수), 찾은 결과 기억(무료 요금제 작업 횟수 아끼기)·오류 때 키·주소를 화면에 내보내지 않음.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GUIDE_CHAPTERS, GUIDE_VIDEO, chapterIndexAt, fmtClock, fmtDuration, fmtMB, pickGuideVideo, type BlobEntry } from "@/lib/help/guideVideo";
import { blobConnection, findGuideVideo, resetGuideVideoCache } from "@/server/guideVideo";

const PUB = "https://abc123xyz.public.blob.vercel-storage.com";
const blob = (pathname: string, uploadedAt = "2026-12-16T02:00:00.000Z", host = PUB, size = 1000): BlobEntry => ({
  pathname,
  url: `${host}/${pathname}`,
  downloadUrl: `${host}/${pathname}?download=1`,
  size,
  uploadedAt,
});

describe("D-102 목차", () => {
  it("12장 · 0초에서 시작 · 시각이 커지는 순서 · 영상 길이 안 · 표시 시각", () => {
    expect(GUIDE_CHAPTERS).toHaveLength(12);
    expect(GUIDE_CHAPTERS[0].at).toBe(0);
    for (let i = 1; i < GUIDE_CHAPTERS.length; i++) expect(GUIDE_CHAPTERS[i].at).toBeGreaterThan(GUIDE_CHAPTERS[i - 1].at + 5);
    expect(GUIDE_CHAPTERS.at(-1)!.at).toBeLessThan(GUIDE_VIDEO.durationSec - 10);
    expect(GUIDE_CHAPTERS.map((c) => fmtClock(c.at))).toEqual(["0:00", "0:15", "0:30", "0:46", "0:57", "1:14", "1:44", "2:08", "2:50", "3:36", "4:00", "4:45"]);
    for (const c of GUIDE_CHAPTERS) {
      expect(c.title.length).toBeGreaterThan(3);
      expect(c.desc.length).toBeGreaterThan(10);
    }
  });
  it("‘노무비 속도’는 인공지능이 아니라고 적혀 있다 (AI라고 부르지 않음)", () => {
    const rules = GUIDE_CHAPTERS.find((c) => c.title.includes("원칙"))!;
    expect(rules.desc).toContain("인공지능이 아닌");
    expect(GUIDE_CHAPTERS.map((c) => c.title + c.desc).join(" ")).not.toMatch(/\bAI\b/);
  });
  it("재생 위치 → 장 · 시간 표시", () => {
    expect(chapterIndexAt(0)).toBe(0);
    expect(chapterIndexAt(15.05)).toBe(1); // 장 시작 직전 50ms 안이면 그 장
    expect(chapterIndexAt(128.9)).toBe(7);
    expect(chapterIndexAt(170)).toBe(7);
    expect(chapterIndexAt(299)).toBe(11);
    expect(fmtClock(61.99)).toBe("1:01");
    expect(fmtClock(-3)).toBe("0:00");
    expect(fmtDuration(301)).toBe("5분 1초");
    expect(fmtDuration(300)).toBe("5분");
    expect(fmtDuration(42)).toBe("42초");
    expect(fmtMB(144_952_722)).toBe("145MB");
    expect(fmtMB(29_072_589)).toBe("29MB");
  });
});

describe("D-102 틀 영상 고르기", () => {
  it("원본·휴대폰용을 이름으로 나눈다 (1080p → 원본, 720p·phone → 휴대폰용)", () => {
    const r = pickGuideVideo([blob("taekang_payroll_v3_1080p60.mp4", undefined, PUB, 144_952_722), blob("taekang_payroll_v3_phone720p.mp4", undefined, PUB, 29_072_589), blob("note.txt")]);
    expect(r.status).toBe("ready");
    if (r.status !== "ready") return;
    expect(r.original?.name).toBe("taekang_payroll_v3_1080p60.mp4");
    expect(r.original?.size).toBe(144_952_722);
    expect(r.original?.downloadUrl).toBe(`${PUB}/taekang_payroll_v3_1080p60.mp4?download=1`);
    expect(r.phone?.name).toBe("taekang_payroll_v3_phone720p.mp4");
  });
  it("대시보드로 올려 이름 뒤에 임의 글자가 붙거나 폴더에 넣어도 찾는다", () => {
    const r = pickGuideVideo([blob("videos/taekang_payroll_v3_1080p60-AbC123xYz.mp4"), blob("videos/taekang_payroll_v3_phone720p-QwE987.MP4")]);
    expect(r.status === "ready" && r.original?.name).toBe("taekang_payroll_v3_1080p60-AbC123xYz.mp4");
    expect(r.status === "ready" && r.phone?.name).toBe("taekang_payroll_v3_phone720p-QwE987.MP4");
  });
  it("같은 종류가 여럿이면 가장 최근에 올린 것 · 이름에 payroll이 든 영상이 있으면 다른 영상은 섞지 않음", () => {
    const r = pickGuideVideo([
      blob("taekang_payroll_v2_1080p60.mp4", "2026-12-10T00:00:00.000Z"),
      blob("taekang_payroll_v3_1080p60.mp4", "2026-12-16T00:00:00.000Z"),
      blob("other_intro_1080p.mp4", "2026-12-20T00:00:00.000Z"),
    ]);
    expect(r.status === "ready" && r.original?.name).toBe("taekang_payroll_v3_1080p60.mp4");
    expect(r.status === "ready" && r.phone).toBeNull();
    // payroll 이름이 없으면 아무 mp4나 (최근 것)
    const any = pickGuideVideo([blob("a.mp4", "2026-12-01T00:00:00.000Z"), blob("b.mp4", "2026-12-02T00:00:00.000Z")]);
    expect(any.status === "ready" && any.original?.name).toBe("b.mp4");
  });
  it("휴대폰용만 있어도 재생할 수 있다", () => {
    const r = pickGuideVideo([blob("taekang_payroll_v3_phone720p.mp4")]);
    expect(r).toMatchObject({ status: "ready", original: null, phone: { name: "taekang_payroll_v3_phone720p.mp4" } });
  });
  it("mp4가 없으면 no_files · 비공개 저장소면 private_store · 공개 저장소가 아닌 주소(http·다른 곳)는 쓰지 않음", () => {
    expect(pickGuideVideo([])).toEqual({ status: "no_files" });
    expect(pickGuideVideo([blob("readme.txt")])).toEqual({ status: "no_files" });
    expect(pickGuideVideo([blob("taekang_payroll_v3_1080p60.mp4", undefined, "https://abc123xyz.private.blob.vercel-storage.com")])).toEqual({ status: "private_store" });
    expect(pickGuideVideo([blob("taekang_payroll_v3_1080p60.mp4", undefined, "http://abc123xyz.public.blob.vercel-storage.com")])).toEqual({ status: "no_files" });
    expect(pickGuideVideo([blob("taekang_payroll_v3_1080p60.mp4", undefined, "https://evil.example.com")])).toEqual({ status: "no_files" });
    expect(pickGuideVideo([blob("taekang_payroll_v3_1080p60.mp4", undefined, "https://x.public.blob.vercel-storage.com.evil.com")])).toEqual({ status: "no_files" });
  });
});

describe("D-102 저장소 연결 · 찾은 결과 기억", () => {
  const saved = { token: process.env.BLOB_READ_WRITE_TOKEN, store: process.env.BLOB_STORE_ID };
  afterEach(() => {
    resetGuideVideoCache();
    if (saved.token === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = saved.token;
    if (saved.store === undefined) delete process.env.BLOB_STORE_ID;
    else process.env.BLOB_STORE_ID = saved.store;
    vi.restoreAllMocks();
  });

  it("환경변수로 연결을 안다 — 읽기·쓰기 키가 먼저, 없으면 저장소 ID(OIDC), 둘 다 없으면 not_connected (저장소에 묻지 않음)", async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.BLOB_STORE_ID;
    expect(blobConnection()).toBeNull();
    expect(await findGuideVideo()).toEqual({ status: "not_connected" });
    process.env.BLOB_STORE_ID = "store_abc";
    expect(blobConnection()).toBe("oidc");
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_abc_def";
    expect(blobConnection()).toBe("token");
    process.env.BLOB_READ_WRITE_TOKEN = "   ";
    expect(blobConnection()).toBe("oidc");
  });

  it("영상을 찾으면 10분 동안 다시 묻지 않음 · 찾은 뒤에는 ‘다시 확인’도 기억을 씀 (D-103 — 목록 읽기 한도 보호)", async () => {
    let calls = 0;
    const lister = async () => {
      calls++;
      return [blob("taekang_payroll_v3_1080p60.mp4")];
    };
    const t0 = 1_000_000;
    expect((await findGuideVideo({ lister, now: t0 })).status).toBe("ready");
    expect((await findGuideVideo({ lister, now: t0 + 5 * 60_000 })).status).toBe("ready");
    expect(calls).toBe(1);
    for (let i = 0; i < 20; i++) await findGuideVideo({ lister, now: t0 + 5 * 60_000 + i * 10_000, refresh: true });
    expect(calls).toBe(1);
    await findGuideVideo({ lister, now: t0 + 11 * 60_000 });
    expect(calls).toBe(2);
  });

  it("영상이 없으면 1분만 기억 (올린 뒤 곧 보이게)", async () => {
    let files: BlobEntry[] = [];
    const lister = async () => files;
    const t0 = 2_000_000;
    expect((await findGuideVideo({ lister, now: t0 })).status).toBe("no_files");
    files = [blob("taekang_payroll_v3_phone720p.mp4")];
    expect((await findGuideVideo({ lister, now: t0 + 30_000 })).status).toBe("no_files");
    expect((await findGuideVideo({ lister, now: t0 + 61_000 })).status).toBe("ready");
  });

  it("영상이 아직 없을 때 ‘다시 확인’은 15초 지나면 새로 읽음 (올린 직후 바로 보이게)", async () => {
    let files: BlobEntry[] = [];
    let calls = 0;
    const lister = async () => {
      calls++;
      return files;
    };
    const t0 = 3_000_000;
    expect((await findGuideVideo({ lister, now: t0 })).status).toBe("no_files");
    files = [blob("taekang_payroll_v3_phone720p.mp4")];
    expect((await findGuideVideo({ lister, now: t0 + 10_000, refresh: true })).status).toBe("no_files");
    expect(calls).toBe(1);
    expect((await findGuideVideo({ lister, now: t0 + 16_000, refresh: true })).status).toBe("ready");
    expect(calls).toBe(2);
  });

  it("저장소 오류: 화면에는 일반 안내만 (키·주소·원래 오류 글은 내보내지 않음)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await findGuideVideo({
      lister: async () => {
        throw new Error("Access denied: token vercel_blob_rw_SECRET123 for store_abc");
      },
    });
    expect(r.status).toBe("error");
    expect(JSON.stringify(r)).not.toContain("SECRET123");
    expect(JSON.stringify(r)).not.toContain("store_abc");
    expect(r.status === "error" && r.message).toContain("다시 확인");
    expect(log).toHaveBeenCalled();
  });
});
