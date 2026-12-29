/**
 * 최근에 생긴 것 (D-122) — 새로 만든 기능은 알려 주지 않으면 있는 줄도 모른다. 본사 사용 안내 맨 위에 접어 둔다.
 * 새로 만든 것을 위에 적고, 석 달이 지난 것은 뺀다. ‘…’ 안의 말은 화면에 실제로 있어야 한다 (시험이 확인).
 */
export interface NewThing {
  /** 앱에 올라간 날 */
  on: string;
  title: string;
  /** 무엇이 편해지나 — 한두 문장 */
  what: string;
  href: string;
  only?: "live";
}

export const WHATS_NEW: NewThing[] = [
  { on: "2026-12-30", title: "금액을 말하듯 적기", what: "기성·입금·변경공사·원가 칸에 ‘1억 2천만’, ‘420만’처럼 적어도 됩니다. 칸을 벗어나면 숫자로 바뀝니다.", href: "/finance" },
  { on: "2026-12-30", title: "하려는 일로 찾기", what: "맨 위 찾기에 ‘청구서’, ‘못 받은 돈’, ‘C현장 사진’처럼 적으면 그 화면으로 바로 갑니다. 휴대폰은 전체 메뉴 맨 위에 있습니다.", href: "/dashboard" },
  { on: "2026-12-30", title: "저장 공간 보기", what: "현장 사진이 쌓여 DB가 얼마나 찼는지, 지금 속도면 언제 찰지 보여 줍니다. 곧 차면 처리 대기에도 나옵니다.", href: "/data#storage", only: "live" },
  { on: "2026-12-30", title: "받아 둔 백업 확인", what: "내려받은 백업 파일을 고르면 정말 열리는지, 받은 뒤 새로 생긴 기록이 몇 건인지 알려 줍니다(대표).", href: "/data#backup-check", only: "live" },
  { on: "2026-12-29", title: "기성 청구서 한 장", what: "넣어 둔 기성에서 발주처에 낼 청구서를 바로 만듭니다. 인쇄·PDF·엑셀.", href: "/finance/invoice" },
  { on: "2026-12-29", title: "변경공사 승인 요청서 · 확인서", what: "바뀐 내용과 금액, 현장 사진을 한 장에 담아 발주처 서명을 받습니다.", href: "/finance/change" },
  { on: "2026-12-29", title: "거래처 내역서", what: "기성·입금·공제를 날짜순으로 정리해 남은 금액을 맞춰 봅니다. 보낼 글도 복사합니다.", href: "/finance/statement" },
  { on: "2026-12-29", title: "받을 돈 챙기기", what: "받기로 한 날과 통화 내용을 적어 두면, 그날이 됐을 때 처리 대기에 나옵니다.", href: "/finance#collect" },
  { on: "2026-12-29", title: "대표 보고서 한 해", what: "한 해를 한 장으로 봅니다. 실적신고 준비용 현장별 표도 엑셀로 받습니다.", href: "/report" },
  { on: "2026-12-15", title: "노무비 명세서 올리기", what: "세무사 사무실에서 받은 엑셀을 그대로 올리면 검산하고 현장별 실제 노무비로 정리합니다. 이름과 주민번호는 PC 밖으로 나가지 않습니다.", href: "/payroll" },
];

export const whatsNew = (live: boolean): NewThing[] => WHATS_NEW.filter((x) => live || !x.only);
