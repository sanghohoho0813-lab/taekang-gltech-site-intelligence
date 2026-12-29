/**
 * 시연판이 브라우저 안에서 쓰는 것 — 가상 회사 자료와 저장 규칙 전부 (D-125).
 * 실제 운영에서는 둘 다 서버의 일이라 화면에 실을 까닭이 없다. 운영판을 만들 때 next.config.ts가
 * 브라우저 쪽에서만 이 파일을 demoEngine.live.ts로 바꿔 끼운다 (현장 휴대폰이 처음 열 때 받는 양을 줄인다).
 */
export { createSeed } from "./seed";
export { COMMANDS } from "./registry";
export { applyLocationRetention } from "./privacyCommands";
export { applyShareRetention } from "./shareCommands";
export { applyIntakeRetention } from "./intakeCommands";
