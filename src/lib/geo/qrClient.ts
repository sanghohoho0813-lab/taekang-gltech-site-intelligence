"use client";

/** QR 그리기(현장 태블릿)·읽기(현장 직원 휴대폰 사진) — 브라우저 전용 */
import qrcode from "qrcode-generator";

/** QR 모듈 배열 → SVG path (라이브러리가 만든 HTML을 그대로 넣지 않는다) */
export function qrPath(text: string): { size: number; d: string } {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return { size: n, d };
}

/** 받아 둔 QR 읽는 부품. 못 받았으면 비워 두어 다음에 다시 받는다 */
let reader: Promise<typeof import("jsqr").default> | null = null;

/** QR 읽는 부품은 커서(약 50KB) 첫 화면과 함께 받지 않는다 — 화면이 뜬 뒤에 미리 받아 두고 찍었을 때 쓴다 (D-125) */
export function loadQrReader() {
  reader ??= import("jsqr").then(
    (m) => m.default,
    (e) => {
      reader = null;
      throw e;
    },
  );
  return reader;
}

/** 휴대폰으로 찍은 사진에서 QR 글자 읽기 (여러 크기로 시도). 읽는 부품을 받지 못했으면 오류 */
export async function decodeQrFromFile(file: File): Promise<string | null> {
  const jsQR = await loadQrReader();
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("image"));
      i.src = url;
    });
    for (const max of [1000, 1600, 700]) {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h);
      const hit = jsQR(data.data, w, h, { inversionAttempts: "attemptBoth" });
      if (hit?.data) return hit.data;
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
