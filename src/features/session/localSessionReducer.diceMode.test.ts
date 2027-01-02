import { describe, expect, it } from "vitest";
import {
  DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS,
  type OfflineChinchiroDiceSettings,
} from "@/domain/games/chinchiro/diceSettings";
import {
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  DEFAULT_CHINCHIRO_MATCH_SETTINGS,
} from "@/domain/games/chinchiro/gameSettings";
import { extractLocalDiceSettings } from "@/features/session/localChinchiroSettings";
import {
  INITIAL_LOCAL_SESSION_STATE,
  type LocalSessionConfig,
  localSessionReducer,
} from "@/features/session/localSessionReducer";

const LEGACY_CONFIG_WITHOUT_DICE: LocalSessionConfig = {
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

const DICE_MODE_CONFIG: LocalSessionConfig = {
  ...LEGACY_CONFIG_WITHOUT_DICE,
  chinchiroRendererMode: "dice",
  shonbenRatePercent: 25,
};

describe("localSessionReducer dice mode and shonben support", () => {
  it("旧保存形式のconfig（画面・ションベン未指定）を読んでも既定のスロット・0%で壊れない", () => {
    expect(extractLocalDiceSettings(LEGACY_CONFIG_WITHOUT_DICE)).toEqual(
      DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS,
    );

    const started = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["アリス", "ボブ"],
      config: LEGACY_CONFIG_WITHOUT_DICE,
    });
    expect(started.activeRoundDiceSettings).toEqual(DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS);
    expect(extractLocalDiceSettings(started.config)).toEqual(
      DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS,
    );
  });

  it("通常モードでションベンを即確定し、ヒフミvsションベンは1倍精算になる", () => {
    let state = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["親", "子"],
      config: DICE_MODE_CONFIG,
    });
    expect(state.activeRoundDiceSettings).toEqual({
      rendererMode: "dice",
      shonbenRatePercent: 25,
    });

    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    expect(state.activeRound?.gameType).toBe("chinchiro");

    state = localSessionReducer(state, {
      type: "APPLY_ROLL",
      dice: { kind: "shonben", spilledDieIndex: 1, dice: [2, 4, 5] },
    });
    expect(state.activeRound?.gameType).toBe("chinchiro");
    if (state.activeRound?.gameType === "chinchiro") {
      const childId = state.activeRound.state.childIds[0];
      expect(childId).toBeDefined();
      expect(state.activeRound.state.phase).toBe("PARENT_TURN");
      expect(childId ? state.activeRound.state.childHands[childId]?.kind : undefined).toBe(
        "SHONBEN",
      );
    }

    state = localSessionReducer(state, {
      type: "APPLY_ROLL",
      dice: { kind: "dice", dice: [1, 2, 3] },
    });
    expect(state.activeRound?.gameType).toBe("chinchiro");
    if (state.activeRound?.gameType === "chinchiro") {
      const parentId = state.activeRound.state.parentId;
      const childId = state.activeRound.state.childIds[0];
      expect(state.activeRound.state.phase).toBe("SETTLED");
      expect(state.activeRound.state.chipDeltas[parentId]).toBe(100);
      expect(childId ? state.activeRound.state.chipDeltas[childId] : undefined).toBe(-100);
    }
  });

  it("局途中で画面・ションベン確率を変更しても現在局へ影響せず、終了→再開後・次局から反映される", () => {
    let state = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["親", "子"],
      config: LEGACY_CONFIG_WITHOUT_DICE,
    });
    const nextDice: OfflineChinchiroDiceSettings = {
      rendererMode: "dice",
      shonbenRatePercent: 40,
    };

    state = localSessionReducer(state, {
      type: "UPDATE_CHINCHIRO_SETTINGS",
      settings: DEFAULT_CHINCHIRO_MATCH_SETTINGS,
      diceSettings: nextDice,
    });
    expect(extractLocalDiceSettings(state.config)).toEqual(nextDice);
    expect(state.activeRoundDiceSettings).toEqual(DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS);

    const invalid = localSessionReducer(state, {
      type: "UPDATE_CHINCHIRO_SETTINGS",
      settings: DEFAULT_CHINCHIRO_MATCH_SETTINGS,
      diceSettings: { rendererMode: "dice", shonbenRatePercent: 120 },
    });
    expect(invalid).toBe(state);

    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    const finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    const resumed = localSessionReducer(finished, { type: "RESUME_SESSION" });
    expect(resumed.activeRoundDiceSettings).toEqual(DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS);

    let settled = localSessionReducer(resumed, { type: "APPLY_ROLL", dice: [4, 4, 6] });
    settled = localSessionReducer(settled, { type: "APPLY_ROLL", dice: [5, 5, 6] });
    expect(settled.activeRound?.state.phase).toBe("SETTLED");

    const next = localSessionReducer(settled, { type: "NEXT_ROUND" });
    expect(next.activeRoundDiceSettings).toEqual(nextDice);
  });

  it("お気軽モードでもションベンを適用でき、勝ち抜け中は即負け理由shonbenで脱落し残り2名で最終対決へ進む", () => {
    let state = localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
      type: "START_SESSION",
      playerNames: ["A", "B", "C"],
      config: { ...DICE_MODE_CONFIG, chinchiroPlayMode: "casual" },
    });
    expect(state.casualMatch?.stage.phase).toBe("ELIMINATION");

    state = localSessionReducer(state, {
      type: "APPLY_ROLL",
      dice: { kind: "shonben", spilledDieIndex: 0, dice: [1, 3, 6] },
    });
    expect(state.casualMatch?.stage.phase).toBe("FINAL_DUEL");
    expect(state.casualMatch?.lastAction?.outcome).toBe("lost_shonben");
    const firstPlayerId = state.casualMatch?.players[0]?.id;
    expect(firstPlayerId).toBeDefined();
    expect(firstPlayerId ? state.casualMatch?.outcomes[firstPlayerId] : undefined).toMatchObject({
      status: "lost",
      reason: "shonben",
    });
  });
});
