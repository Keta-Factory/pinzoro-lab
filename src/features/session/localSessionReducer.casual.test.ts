import { describe, expect, it } from "vitest";
import { DEFAULT_CHINCHIRO_HAND_RATE_SETTING } from "@/domain/games/chinchiro/gameSettings";
import {
  INITIAL_LOCAL_SESSION_STATE,
  type LocalSessionConfig,
  localSessionReducer,
} from "@/features/session/localSessionReducer";

const CASUAL_CONFIG: LocalSessionConfig = {
  gameType: "chinchiro",
  chinchiroPlayMode: "casual",
  initialChips: 1000,
  baseBet: 100,
  maxRolls: 3,
  allowVita: true,
  vitaTriggerRate: 0.2,
  presentationFrequency: "normal",
};

describe("localSessionReducer casual chinchiro mode", () => {
  it("お気軽モード開始時はBETフェーズや通常セッションを作らず即プレイを開始する", () => {
    const state = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["アリス", "ボブ", "チャーリー"],
      config: CASUAL_CONFIG,
    });

    expect(state.session).toBeNull();
    expect(state.betPhase).toBeNull();
    expect(state.activeRound).toBeNull();
    expect(state.summary).toEqual([]);
    expect(state.config.chinchiroPlayMode).toBe("casual");
    expect(state.casualMatch?.stage).toEqual({ phase: "ELIMINATION", activePlayerId: "local-1" });
    expect(state.casualMatch?.players.map((p) => p.displayName)).toEqual([
      "アリス",
      "ボブ",
      "チャーリー",
    ]);
  });

  it("お気軽モードのロール進行・決着・決着後ロール無視・再戦・リセットが正しく動く", () => {
    let state = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["P1", "P2"],
      config: CASUAL_CONFIG,
    });
    expect(state.casualMatch?.stage.phase).toBe("FINAL_DUEL");

    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [4, 4, 4] });
    expect(state.casualMatch?.stage.phase).toBe("FINAL_DUEL");

    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [5, 5, 5] });
    expect(state.casualMatch?.stage.phase).toBe("FINISHED");
    expect(state.session).toBeNull();

    const afterIgnoredRoll = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(afterIgnoredRoll.casualMatch).toBe(state.casualMatch);

    const restarted = localSessionReducer(state, { type: "RESTART_CASUAL_MATCH" });
    expect(restarted.casualMatch?.matchNumber).toBe(2);
    expect(restarted.casualMatch?.stage.phase).toBe("FINAL_DUEL");
    expect(restarted.casualMatch?.lostIds).toEqual([]);

    const reset = localSessionReducer(restarted, { type: "RESET" });
    expect(reset).toEqual(INITIAL_LOCAL_SESSION_STATE);
  });

  it("お気軽モード中でも演出頻度・役確率・ビタ押し設定は変更でき、ゲーム切替やチップ操作は無影響", () => {
    let state = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["P1", "P2", "P3"],
      config: CASUAL_CONFIG,
    });

    state = localSessionReducer(state, {
      type: "SET_PRESENTATION_FREQUENCY",
      presentationFrequency: "high",
    });
    expect(state.config.presentationFrequency).toBe("high");

    state = localSessionReducer(state, {
      type: "UPDATE_CHINCHIRO_SETTINGS",
      settings: {
        handRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
        vitaFrequency: "high",
      },
    });
    expect(state.config.vitaFrequency).toBe("high");
    expect(state.config.allowVita).toBe(true);

    expect(localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" })).toBe(state);
    expect(
      localSessionReducer(state, { type: "ADD_CHIPS", participantId: "local-1", amount: 500 }),
    ).toBe(state);
    expect(localSessionReducer(state, { type: "FINISH_SESSION" })).toBe(state);
  });

  it("通常モード開始時は casualMatch が null になり従来通りBETフェーズへ入る", () => {
    const state = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["P1", "P2"],
      config: { ...CASUAL_CONFIG, chinchiroPlayMode: "standard" },
    });

    expect(state.casualMatch).toBeNull();
    expect(state.session?.status).toBe("playing");
    expect(state.betPhase).not.toBeNull();
    expect(localSessionReducer(state, { type: "RESTART_CASUAL_MATCH" })).toBe(state);
  });

  it("ブラックジャックに casual 指定が混ざってもお気軽モードにならず、空白名は既定名へ補完される", () => {
    const bjState = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["P1", "P2"],
      config: { ...CASUAL_CONFIG, gameType: "blackjack", chinchiroPlayMode: "casual" },
    });
    expect(bjState.casualMatch).toBeNull();
    expect(bjState.config.chinchiroPlayMode).toBe("standard");
    expect(bjState.session?.status).toBe("playing");

    const blankNameCasual = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["   ", ""],
      config: CASUAL_CONFIG,
    });
    expect(blankNameCasual.casualMatch?.players.map((p) => p.displayName)).toEqual([
      "PLAYER 1",
      "PLAYER 2",
    ]);
  });
});
