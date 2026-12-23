import { describe, expect, it } from "vitest";
import {
  type ChinchiroMatchSettings,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  DEFAULT_CHINCHIRO_MATCH_SETTINGS,
  getMaxHandRateWarningLevel,
} from "@/domain/games/chinchiro/gameSettings";
import { extractLocalChinchiroSettings } from "@/features/session/localChinchiroSettings";
import {
  INITIAL_LOCAL_SESSION_STATE,
  type LocalSessionConfig,
  localSessionReducer,
} from "@/features/session/localSessionReducer";

const CUSTOM_PINZORO_50: ChinchiroMatchSettings = {
  handRates: {
    mode: "custom",
    rates: { arashi: 50, pinzoro: 50, hifumi: 0, shigoro: 0 },
  },
  vitaFrequency: "always",
};

const CUSTOM_ARASHI_30: ChinchiroMatchSettings = {
  handRates: {
    mode: "custom",
    rates: { arashi: 30, pinzoro: 0, hifumi: 0, shigoro: 0 },
  },
  vitaFrequency: "low",
};

const BASE_CONFIG: LocalSessionConfig = {
  gameType: "chinchiro",
  initialChips: 1000,
  baseBet: 100,
  maxRolls: 3,
  allowVita: true,
  vitaTriggerRate: 0.2,
  presentationFrequency: "normal",
  chinchiroRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  vitaFrequency: "normal",
};

describe("localSessionReducer chinchiro settings next-round isolation and resume", () => {
  it("BET中・親番再投中・子番中・終了再開中に設定を変更しても現在局には影響せず次局から適用される", () => {
    let state = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["アリス", "ボブ", "チャーリー"],
      config: BASE_CONFIG,
    });
    expect(state.activeRoundChinchiroSettings).toEqual(DEFAULT_CHINCHIRO_MATCH_SETTINGS);

    state = localSessionReducer(state, {
      type: "UPDATE_CHINCHIRO_SETTINGS",
      settings: CUSTOM_PINZORO_50,
    });
    expect(extractLocalChinchiroSettings(state.config)).toEqual(CUSTOM_PINZORO_50);
    expect(state.activeRoundChinchiroSettings).toEqual(DEFAULT_CHINCHIRO_MATCH_SETTINGS);
    expect(getMaxHandRateWarningLevel(state.config.chinchiroRates)).toBe("danger");

    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    expect(state.activeRoundChinchiroSettings).toEqual(DEFAULT_CHINCHIRO_MATCH_SETTINGS);

    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 2, 4] });
    expect(state.activeRound?.state.phase).toBe("CHILD_TURNS");
    expect(state.activeRoundChinchiroSettings).toEqual(DEFAULT_CHINCHIRO_MATCH_SETTINGS);

    state = localSessionReducer(state, {
      type: "UPDATE_CHINCHIRO_SETTINGS",
      settings: CUSTOM_ARASHI_30,
    });
    expect(extractLocalChinchiroSettings(state.config)).toEqual(CUSTOM_ARASHI_30);
    expect(state.activeRoundChinchiroSettings).toEqual(DEFAULT_CHINCHIRO_MATCH_SETTINGS);

    const finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    const resumed = localSessionReducer(finished, { type: "RESUME_SESSION" });
    expect(resumed.activeRoundChinchiroSettings).toEqual(DEFAULT_CHINCHIRO_MATCH_SETTINGS);
    expect(extractLocalChinchiroSettings(resumed.config)).toEqual(CUSTOM_ARASHI_30);

    let progressing = localSessionReducer(resumed, { type: "APPLY_ROLL", dice: [2, 2, 4] });
    progressing = localSessionReducer(progressing, { type: "APPLY_ROLL", dice: [3, 3, 5] });
    expect(progressing.activeRound?.state.phase).toBe("PARENT_TURN");
    const settled = localSessionReducer(progressing, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(settled.activeRound?.state.phase).toBe("SETTLED");
    expect(settled.activeRoundChinchiroSettings).toEqual(DEFAULT_CHINCHIRO_MATCH_SETTINGS);

    const nextRound = localSessionReducer(settled, { type: "NEXT_ROUND" });
    expect(nextRound.activeRoundChinchiroSettings).toEqual(CUSTOM_ARASHI_30);
  });

  it("合計100%超の不正設定はUPDATE_CHINCHIRO_SETTINGSで拒否され、演出頻度設定と独立している", () => {
    let state = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["アリス", "ボブ"],
      config: BASE_CONFIG,
    });

    const invalidResult = localSessionReducer(state, {
      type: "UPDATE_CHINCHIRO_SETTINGS",
      settings: {
        handRates: {
          mode: "custom",
          rates: { arashi: 60, pinzoro: 50, hifumi: 0, shigoro: 0 },
        },
        vitaFrequency: "high",
      },
    });
    expect(invalidResult).toBe(state);

    state = localSessionReducer(state, {
      type: "SET_PRESENTATION_FREQUENCY",
      presentationFrequency: "none",
    });
    state = localSessionReducer(state, {
      type: "UPDATE_CHINCHIRO_SETTINGS",
      settings: CUSTOM_PINZORO_50,
    });
    expect(state.config.presentationFrequency).toBe("none");
    expect(extractLocalChinchiroSettings(state.config)).toEqual(CUSTOM_PINZORO_50);
    expect(state.config.allowVita).toBe(true);

    state = localSessionReducer(state, {
      type: "UPDATE_CHINCHIRO_SETTINGS",
      settings: { handRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING, vitaFrequency: "none" },
    });
    expect(state.config.allowVita).toBe(false);
    expect(state.config.presentationFrequency).toBe("none");
  });
});
