/** 시연판에서 쓰는 작은 값 — 가상 회사 자료(seed.ts · 큼)와 떼어 두어, 운영판 화면이 이것 때문에 자료 전부를 받지 않게 한다 (D-125) */

/** 시연판에서 역할마다 누구로 볼지 */
export const ROLE_DEFAULT_USER: Record<string, string> = {
  ceo: "u-ceo",
  manager: "u-manager",
  field: "u-field",
  partner: "u-partner",
};

/** 미팅 시나리오 입력값 — '데모 값 채우기' 버튼에서 사용 */
export const DEMO_SCENARIO = {
  siteId: "site-a",
  workDone: "3층 남측 커튼월 유닛 10개 설치. 원청 요청(건축주 지시)으로 3층 남측 회의실 구간 유리 사양 상향 — 로이복층 → 삼중 로이유리, 글레이징 부자재 변경 포함.",
  issues: "사양 변경으로 유리 차액·부자재와 추가 인력 투입 발생. 원청 서면 작업지시서 미수령 — 변경공사 청구 근거 확보 필요.",
  tomorrowPlan: "3층 남측 실링 작업, 변경 구간 시공 사진·물량 정리.",
  costs: [
    { category: "material" as const, amount: 30_000_000, note: "변경 구간 유리 차액(로이복층→삼중)·글레이징 부자재 (개략)" },
    { category: "labor" as const, amount: 10_000_000, note: "변경 구간 추가 투입 인원 (약 30공수, 연장 작업)" },
  ],
  reason: "design_change" as const,
};
