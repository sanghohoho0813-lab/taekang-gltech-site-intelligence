/**
 * D-102 안내 영상 — 노무비 명세서 화면의 ‘안내 영상 5분’ → 영상 화면: 장별 목차(시각·내용) · 누르면 그 시각으로 · 지금 장 강조
 * · 화질(원본 1080p ↔ 휴대폰용 720p, 보던 위치 그대로) · 내려받기 주소 · 휴대폰 세로(영상이 위에 붙고 가로 넘침 없음)
 * 시연판에는 영상이 연결되어 있지 않다(서버 API 없음) → 영상 주소 응답과 영상 파일은 시험에서 가짜로 준다(합성한 작은 webm · 실제 영상 아님).
 */
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "./demoTest";
import { GUIDE_CHAPTERS } from "../../src/lib/help/guideVideo";

const PREFS = "tk-site-intel:prefs:v1";
const QUALITY = "tk-site-intel:guide-video-quality";
const CLIP = readFileSync("tests/e2e/fixtures/guide-video-test.webm");
const BLOB = "https://e2etest123.public.blob.vercel-storage.com";
const READY = {
  status: "ready",
  original: { url: `${BLOB}/taekang_payroll_v3_1080p60.mp4`, downloadUrl: `${BLOB}/taekang_payroll_v3_1080p60.mp4?download=1`, size: 144_952_722, name: "taekang_payroll_v3_1080p60.mp4", uploadedAt: "2026-12-16T02:00:00.000Z" },
  phone: { url: `${BLOB}/taekang_payroll_v3_phone720p.mp4`, downloadUrl: `${BLOB}/taekang_payroll_v3_phone720p.mp4?download=1`, size: 29_072_589, name: "taekang_payroll_v3_phone720p.mp4", uploadedAt: "2026-12-16T02:00:00.000Z" },
};

async function start(page: Page, role: string) {
  await page.goto("/dashboard");
  await page.evaluate(
    ([pk, qk, r]) => {
      sessionStorage.clear();
      localStorage.removeItem(qk);
      localStorage.setItem(pk, JSON.stringify({ theme: "onyx-gold", fontScale: "md", reduceMotion: true, role: r, deviceView: "pc", mobilePersona: "same", tutorialDone: true, viewRev: 2 }));
    },
    [PREFS, QUALITY, role] as const,
  );
}

/** 영상 주소 응답 + 영상 파일(합성 webm)을 가짜로 — 실제 Blob 주소 모양(https://<id>.public.blob.vercel-storage.com)이라 운영 보안 규칙(CSP media-src)도 함께 시험된다 */
async function fakeBlob(page: Page) {
  const asked: string[] = [];
  await page.route("**/api/guide-video*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(READY) }));
  // 실제 Vercel Blob처럼 구간 요청(Range)에 206으로 답한다 — 건너뛰기 재생에 필요 (운영 저장소가 206을 주는 것은 직접 확인함 · D-102)
  await page.route(`${BLOB}/**`, (r) => {
    asked.push(r.request().url());
    const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers()["range"] ?? "");
    if (!m) return r.fulfill({ status: 200, headers: { "Content-Type": "video/webm", "Accept-Ranges": "bytes" }, body: CLIP });
    const from = Number(m[1]);
    const to = Math.min(m[2] ? Number(m[2]) : CLIP.length - 1, CLIP.length - 1);
    return r.fulfill({ status: 206, headers: { "Content-Type": "video/webm", "Accept-Ranges": "bytes", "Content-Range": `bytes ${from}-${to}/${CLIP.length}` }, body: CLIP.subarray(from, to + 1) });
  });
  return asked;
}

const videoTime = (page: Page) => page.getByTestId("guide-video").evaluate((v: HTMLVideoElement) => v.currentTime);

test("D-102 노무비 명세서 → ‘안내 영상 5분’ → 시연판 안내 · 목차 12장(시각·내용) · 대표·본사 사용 안내에도 · 현장·발주처는 못 봄", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page, "manager");
  await page.goto("/payroll");
  await page.getByTestId("payroll-video-link").click();
  await expect(page).toHaveURL(/\/payroll\/video$/);
  await expect(page.locator("main h1")).toHaveText("노무비 명세서로 생긴 기능");
  // 시연판: 서버가 없어 영상은 연결되지 않음 — 목차·설명은 그대로 보인다
  await expect(page.getByTestId("guide-video-status")).toHaveAttribute("data-status", "demo");
  await expect(page.getByTestId("guide-video-status")).toContainText("운영 주소에서 로그인하면");
  const ch = page.getByTestId("guide-video-chapter");
  await expect(ch).toHaveCount(12);
  await expect(ch.first()).toContainText("0:00");
  await expect(ch.first()).toBeDisabled();
  await expect(ch.nth(7)).toContainText("2:08");
  await expect(ch.nth(7)).toContainText("노무비 속도");
  await expect(ch.nth(11)).toContainText("4:45");
  await expect(page.getByTestId("guide-video-downloads")).toContainText("약 145MB");
  await expect(page.getByTestId("guide-video-about")).toContainText("인공지능이 아니라");
  await expect(page.getByTestId("guide-video-about")).toContainText("시연용 가상 예시");
  // 영상 화면에서 노무비 명세서로 돌아가기
  await page.getByTestId("guide-video-back").click();
  await expect(page).toHaveURL(/\/payroll$/);

  // 사용 안내: 대표·본사에게 카드
  await page.goto("/help");
  await page.getByTestId("help-video-link").click();
  await expect(page).toHaveURL(/\/payroll\/video$/);

  // 현장 직원·발주처: 영상 화면·사용 안내 카드 없음
  for (const role of ["field", "partner"]) {
    await start(page, role);
    await page.goto("/payroll/video");
    await expect(page.getByTestId("guide-video-toc")).toHaveCount(0);
    await page.goto("/help");
    await expect(page.locator("main h1").first()).toBeVisible();
    await expect(page.getByTestId("help-video-link")).toHaveCount(0);
  }
});

test("D-102 영상 연결됨(PC): 원본 1080p로 재생 · 목차를 누르면 그 시각으로 + 지금 장 강조 · 휴대폰용 720p로 바꿔도 보던 위치 그대로 · 내려받기 주소", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const asked = await fakeBlob(page);
  await start(page, "ceo");
  await page.goto("/payroll/video");
  const video = page.getByTestId("guide-video");
  await expect(video).toBeVisible();
  // PC 기본은 원본
  await expect(video).toHaveAttribute("data-quality", "original");
  await expect(video).toHaveAttribute("src", READY.original.url);
  await expect(page.getByTestId("guide-video-now")).toContainText("지금 1.");
  expect(asked.some((u) => u.includes("1080p60"))).toBe(true);

  // 목차 8장(노무비 속도 2:08)을 누르면 그 시각으로 · 강조
  const ch = page.getByTestId("guide-video-chapter");
  await ch.nth(7).click();
  await expect.poll(() => videoTime(page)).toBeGreaterThanOrEqual(GUIDE_CHAPTERS[7].at - 0.01);
  await expect(ch.nth(7)).toHaveAttribute("aria-current", "true");
  await expect(page.getByTestId("guide-video-now")).toContainText("지금 8. 노무비 속도");
  await expect(page.locator('[data-testid="guide-video-chapter"][aria-current="true"]')).toHaveCount(1);

  // 휴대폰용으로 바꾸면 같은 위치에서 이어서
  await page.getByTestId("guide-video-q-phone").click();
  await expect(video).toHaveAttribute("data-quality", "phone");
  await expect(video).toHaveAttribute("src", READY.phone.url);
  await expect.poll(() => videoTime(page)).toBeGreaterThanOrEqual(GUIDE_CHAPTERS[7].at - 0.01);
  await expect(page.getByTestId("guide-video-now")).toContainText("지금 8.");
  expect(await page.evaluate((k) => localStorage.getItem(k), QUALITY)).toBe("phone");

  // 마지막 장
  await ch.nth(11).click();
  await expect.poll(() => videoTime(page)).toBeGreaterThanOrEqual(GUIDE_CHAPTERS[11].at - 0.01);
  await expect(ch.nth(11)).toHaveAttribute("aria-current", "true");

  // 내려받기: 화질 손실 없는 원래 파일 (?download=1 → 저장소가 ‘내려받기’로 응답)
  await expect(page.getByTestId("guide-video-download-original")).toHaveAttribute("href", READY.original.downloadUrl);
  await expect(page.getByTestId("guide-video-download-original")).toContainText("145MB");
  await expect(page.getByTestId("guide-video-download-phone")).toHaveAttribute("href", READY.phone.downloadUrl);
  await expect(page.getByTestId("guide-video-download-phone")).toContainText("29MB");
  // 연결 안내는 영상이 있으면 없음
  await expect(page.getByTestId("guide-video-setup")).toHaveCount(0);
});

test("D-102 휴대폰 세로(390×844): 휴대폰용 720p가 기본 · 영상이 위에 붙어 있고 목차를 내려 마지막 장을 눌러도 영상이 화면 안 · 가로 넘침 없음", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fakeBlob(page);
  await start(page, "ceo");
  await page.goto("/payroll/video");
  const video = page.getByTestId("guide-video");
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("data-quality", "phone");
  // 영상은 위, 목차는 아래
  const vBox = (await video.boundingBox())!;
  const tBox = (await page.getByTestId("guide-video-toc").boundingBox())!;
  expect(tBox.y).toBeGreaterThan(vBox.y + vBox.height - 1);
  expect(vBox.width).toBeGreaterThan(330);
  // 가로 넘침 없음
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // 목차 마지막 장까지 내려서 누름 → 영상은 여전히 화면 안(위에 붙어 있음)
  const last = page.getByTestId("guide-video-chapter").nth(11);
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect.poll(() => videoTime(page)).toBeGreaterThanOrEqual(GUIDE_CHAPTERS[11].at - 0.01);
  const inView = await video.evaluate((v) => {
    const r = v.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight && r.height > 150;
  });
  expect(inView).toBe(true);
  await expect(last).toHaveAttribute("aria-current", "true");
});
