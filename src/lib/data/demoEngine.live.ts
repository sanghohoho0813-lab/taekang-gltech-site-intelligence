/** 운영판 화면용 빈자리 (D-125) — 운영에서는 저장과 자료가 모두 서버에 있어 부를 일이 없다. 부르면 잘못된 것이므로 바로 알린다. */
import type * as Engine from "./demoEngine";

const none = (): never => {
  throw new Error("운영판 화면에서는 시연용 자료를 쓰지 않습니다.");
};

export const createSeed: typeof Engine.createSeed = none;
export const COMMANDS = {} as typeof Engine.COMMANDS;
export const applyLocationRetention: typeof Engine.applyLocationRetention = none;
export const applyShareRetention: typeof Engine.applyShareRetention = none;
export const applyIntakeRetention: typeof Engine.applyIntakeRetention = none;
