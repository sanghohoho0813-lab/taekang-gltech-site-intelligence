import type { NextRequest } from "next/server";
import { companyPublicPhone, needsSetup, setupCompany, type SetupInput } from "@/server/service";
import { RULES, clientIp, limited } from "@/server/rateLimit";
import { crossSite, errorResponse, json, meBody, notLive, readJson, setSessionCookie, setupCode } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 최초 설정 필요 여부 (회사가 하나도 없으면 true) */
export async function GET() {
  const blocked = notLive();
  if (blocked) return blocked;
  try {
    const needs = await needsSetup();
    // 가입 신청·로그인 화면의 ‘본사에 전화’ (D-97) — 회사가 공개용으로 넣은 대표 번호만
    return json({ needsSetup: needs, codeRequired: !!setupCode(), ...(needs ? {} : { phone: await companyPublicPhone() }) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** 회사 + 대표 계정 생성 (최초 1회만) */
export async function POST(req: NextRequest) {
  const blocked = notLive() ?? crossSite(req) ?? limited(RULES.setup, clientIp(req));
  if (blocked) return blocked;
  try {
    const body = (await readJson(req, 10_000)) as SetupInput;
    // 운영 환경에서는 설정 코드가 있어야 최초 설정 가능 (배포 직후 다른 사람이 먼저 가로채지 못하게)
    const code = setupCode();
    if (!code && process.env.VERCEL && process.env.NODE_ENV === "production") {
      return json({ error: "배포 환경변수 SETUP_CODE를 먼저 등록하고 다시 배포해주세요. (배포 직후 다른 사람이 최초 설정을 가로채지 못하게 막는 장치)", code: "SETUP_CODE_MISSING" }, 503);
    }
    if (code && (body as { setupCode?: string }).setupCode !== code) return json({ error: "설정 코드가 맞지 않습니다.", fieldErrors: { setupCode: "확인 필요" } }, 403);
    const r = await setupCompany(body);
    const res = json({ me: meBody(r.member) });
    setSessionCookie(res, req, r.token, r.expires);
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}

