/**
 * 시험용 가짜 Vercel Blob API (D-102) — LIVE E2E에서 운영판 서버가 Vercel 공식 라이브러리(@vercel/blob)로 목록을 읽게 한다.
 * 서버는 VERCEL_BLOB_API_URL=http://127.0.0.1:<port>/api/blob 로 이곳을 부른다. 실제 Vercel·실제 영상은 쓰지 않는다.
 * - GET /api/blob?…  : 읽기·쓰기 키(Bearer)가 맞으면 파일 목록 (영상 있음/없음은 아래 상태로)
 * - POST /__state?files=1|0 : 영상을 ‘올림’/‘없음’ · GET /__state : 상태·호출 수
 */
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_BLOB_PORT ?? 3399);
const TOKEN = process.env.E2E_BLOB_TOKEN ?? "";
const HOST = "https://e2etest123.public.blob.vercel-storage.com";
let files = false;
let calls = 0;
let badAuth = 0;

const entry = (pathname, size) => ({
  pathname,
  url: `${HOST}/${pathname}`,
  downloadUrl: `${HOST}/${pathname}?download=1`,
  size,
  uploadedAt: "2026-12-16T02:00:00.000Z",
  etag: `"${pathname.length}"`,
});

createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://127.0.0.1");
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (u.pathname === "/__state") {
    if (req.method === "POST") files = u.searchParams.get("files") === "1";
    return send(200, { files, calls, badAuth });
  }
  if (u.pathname.startsWith("/api/blob")) {
    calls++;
    if (!TOKEN || req.headers.authorization !== `Bearer ${TOKEN}`) {
      badAuth++;
      return send(403, { error: { code: "forbidden", message: "Access denied" } });
    }
    const blobs = files ? [entry("taekang_payroll_v3_1080p60.mp4", 144_952_722), entry("taekang_payroll_v3_phone720p.mp4", 29_072_589), entry("notes/readme.txt", 120)] : [];
    return send(200, { blobs, hasMore: false });
  }
  send(404, { error: { code: "not_found", message: "not found" } });
}).listen(PORT, "127.0.0.1");
