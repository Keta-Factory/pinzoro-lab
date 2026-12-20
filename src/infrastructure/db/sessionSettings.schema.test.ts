import { describe, expect, it } from "vitest";
import {
  parseSessionSettings,
  safeParseSessionSettings,
} from "@/infrastructure/db/sessionSettings.schema";

describe("parseSessionSettings", () => {
  it("空オブジェクトからデフォルト設定を補完する", () => {
    expect(parseSessionSettings({})).toEqual({
      gameType: "chinchiro",
      initialChips: 1000,
      baseBet: 100,
      maxRolls: 3,
      allowVita: false,
      vitaTriggerRate: 0.15,
      presentationFrequency: "normal",
      chipTheme: "classic",
    });
  });

  it("gameTypeとpresentationFrequencyの正当値をパースできる", () => {
    expect(parseSessionSettings({ gameType: "blackjack" }).gameType).toBe("blackjack");
    expect(parseSessionSettings({ presentationFrequency: "high" }).presentationFrequency).toBe(
      "high",
    );
    expect(parseSessionSettings({ presentationFrequency: "normal" }).presentationFrequency).toBe(
      "normal",
    );
    expect(parseSessionSettings({ presentationFrequency: "none" }).presentationFrequency).toBe(
      "none",
    );
  });

  it("不正なベット額や確率値・未対応ゲーム種別で例外を送出する", () => {
    expect(() => parseSessionSettings({ baseBet: 0 })).toThrow();
    expect(() => parseSessionSettings({ baseBet: "100" })).toThrow();
    expect(() => parseSessionSettings({ vitaTriggerRate: 1.5 })).toThrow();
    expect(() => parseSessionSettings({ gameType: "poker" })).toThrow();
    expect(() => parseSessionSettings({ baseBet: 0, presentationFrequency: "turbo" })).toThrow();
  });

  it("未知・不正なpresentationFrequencyのみnormalへフォールバックし他の設定や精算状態を保持する", () => {
    const lineup = {
      roundNo: 2,
      cycleNo: 1,
      gameType: "chinchiro" as const,
      parentId: "p1",
      childIds: ["p2"],
      baseBet: 250,
    };
    const pending = {
      roundNo: 2,
      cycleNo: 1,
      gameType: "chinchiro" as const,
      parentParticipantId: "p1",
      chipDeltas: { p1: 250, p2: -250 },
      appliedParticipantIds: ["p1"],
    };
    for (const invalidFrequency of ["turbo", "", null, 123, { mode: "high" }, undefined]) {
      const parsed = parseSessionSettings({
        baseBet: 250,
        activeRoundLineup: lineup,
        pendingSettlement: pending,
        shortageSpectatorIds: ["p3"],
        presentationFrequency: invalidFrequency,
      });
      expect(parsed.presentationFrequency).toBe("normal");
      expect(parsed.baseBet).toBe(250);
      expect(parsed.activeRoundLineup).toEqual(lineup);
      expect(parsed.pendingSettlement).toEqual(pending);
      expect(parsed.shortageSpectatorIds).toEqual(["p3"]);
    }
    expect(() =>
      parseSessionSettings({
        pendingSettlement: { ...pending, roundNo: 0 },
        presentationFrequency: "turbo",
      }),
    ).toThrow();
  });

  it("safeParseSessionSettingsは壊れた設定でも例外を出さずデフォルトへフォールバックする", () => {
    expect(safeParseSessionSettings({ baseBet: 250 }).baseBet).toBe(250);
    expect(safeParseSessionSettings({ presentationFrequency: "high" }).presentationFrequency).toBe(
      "high",
    );
    const partial = safeParseSessionSettings({ baseBet: 250, presentationFrequency: "invalid" });
    expect(partial.baseBet).toBe(250);
    expect(partial.presentationFrequency).toBe("normal");
    expect(safeParseSessionSettings({ baseBet: 0 })).toEqual(parseSessionSettings({}));
    expect(safeParseSessionSettings("broken")).toEqual(parseSessionSettings({}));
    expect(safeParseSessionSettings(null)).toEqual(parseSessionSettings({}));
  });

  it("activeRoundLineupの確定メンバー・null・不正値を検証する", () => {
    const lineup = {
      roundNo: 2,
      cycleNo: 1,
      gameType: "chinchiro" as const,
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
    };
    expect(parseSessionSettings({ activeRoundLineup: lineup }).activeRoundLineup).toEqual(lineup);
    expect(parseSessionSettings({ activeRoundLineup: null }).activeRoundLineup).toBeNull();
    expect(parseSessionSettings({}).activeRoundLineup).toBeUndefined();

    expect(() =>
      parseSessionSettings({ activeRoundLineup: { ...lineup, childIds: [] } }),
    ).toThrow();
    expect(() => parseSessionSettings({ activeRoundLineup: { ...lineup, roundNo: 0 } })).toThrow();
    expect(() => parseSessionSettings({ activeRoundLineup: { ...lineup, baseBet: 0 } })).toThrow();
    expect(safeParseSessionSettings({ activeRoundLineup: { ...lineup, childIds: [] } })).toEqual(
      parseSessionSettings({}),
    );
  });

  it("pendingSettlementの正当値・null・未指定・不正値を検証する", () => {
    const pending = {
      roundNo: 3,
      cycleNo: 2,
      gameType: "blackjack" as const,
      parentParticipantId: "p1",
      chipDeltas: { p1: 200, p2: -200 },
      appliedParticipantIds: ["p1"],
    };
    expect(parseSessionSettings({ pendingSettlement: pending }).pendingSettlement).toEqual(pending);
    const pendingWithTargets = { ...pending, targetBaseChips: { p1: 1200, p2: -200 } };
    expect(
      parseSessionSettings({ pendingSettlement: pendingWithTargets }).pendingSettlement,
    ).toEqual(pendingWithTargets);
    expect(parseSessionSettings({ pendingSettlement: null }).pendingSettlement).toBeNull();
    expect(parseSessionSettings({}).pendingSettlement).toBeUndefined();

    expect(() => parseSessionSettings({ pendingSettlement: { ...pending, roundNo: 0 } })).toThrow();
    expect(() =>
      parseSessionSettings({ pendingSettlement: { ...pending, parentParticipantId: "" } }),
    ).toThrow();
    expect(() =>
      parseSessionSettings({
        pendingSettlement: { ...pending, chipDeltas: { p1: 12.5 } },
      }),
    ).toThrow();
    expect(() =>
      parseSessionSettings({
        pendingSettlement: { ...pending, appliedParticipantIds: [""] },
      }),
    ).toThrow();
    expect(() =>
      parseSessionSettings({
        pendingSettlement: { ...pending, targetBaseChips: { p1: 12.5 } },
      }),
    ).toThrow();
    expect(() =>
      parseSessionSettings({
        pendingSettlement: { ...pending, targetBaseChips: { "": 800 } },
      }),
    ).toThrow();
    expect(safeParseSessionSettings({ pendingSettlement: { ...pending, roundNo: 0 } })).toEqual(
      parseSessionSettings({}),
    );
    expect(
      safeParseSessionSettings({
        pendingSettlement: { ...pending, targetBaseChips: { p1: 12.5 } },
      }),
    ).toEqual(parseSessionSettings({}));
  });

  it("shortageSpectatorIdsの正常値・省略・不正値を検証する", () => {
    expect(
      parseSessionSettings({ shortageSpectatorIds: ["p1", "p2"] }).shortageSpectatorIds,
    ).toEqual(["p1", "p2"]);
    expect(parseSessionSettings({ shortageSpectatorIds: [] }).shortageSpectatorIds).toEqual([]);
    expect(parseSessionSettings({}).shortageSpectatorIds).toBeUndefined();

    expect(() => parseSessionSettings({ shortageSpectatorIds: [""] })).toThrow();
    expect(() => parseSessionSettings({ shortageSpectatorIds: ["p1", ""] })).toThrow();
    expect(safeParseSessionSettings({ shortageSpectatorIds: [""] })).toEqual(
      parseSessionSettings({}),
    );
  });
});
