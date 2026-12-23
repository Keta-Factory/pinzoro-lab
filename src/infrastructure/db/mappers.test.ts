import { describe, expect, it } from "vitest";
import {
  type ParticipantRecord,
  parseParticipantRow,
  parseRoomEvent,
  parseSessionRow,
  parseSettingsReplay,
  parseUserRow,
  safeParseLastRoundSummary,
  safeParseParticipantRow,
  safeParseSessionHistoryRow,
  safeParseSessionRoundRow,
  toOnlineReplayRounds,
} from "@/infrastructure/db/mappers";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

describe("DB boundary mappers", () => {
  it("ユーザー行をIDaaS疎結合なドメイン型へ変換する", () => {
    const user = parseUserRow({
      id: UUID_1,
      auth_provider: "supabase",
      auth_subject: "sub-abc",
      display_name: "ケイタ",
      friend_code: "PNZ123",
      avatar_url: null,
      created_at: "2026-12-12T00:00:00Z",
    });

    expect(user).toEqual({
      id: UUID_1,
      authProvider: "supabase",
      authSubject: "sub-abc",
      displayName: "ケイタ",
      friendCode: "PNZ123",
      avatarUrl: null,
      createdAt: "2026-12-12T00:00:00Z",
    });
  });

  it("セッション行のsettings_jsonをデフォルト補完付きで変換する", () => {
    const session = parseSessionRow({
      id: UUID_1,
      mode: "online",
      status: "waiting",
      invite_code: "AB12CD",
      host_user_id: UUID_2,
      settings_json: { baseBet: 200 },
      created_at: "2026-12-12T00:00:00Z",
      ended_at: null,
    });

    expect(session.settings.baseBet).toBe(200);
    expect(session.settings.initialChips).toBe(1000);
    expect(session.settings.allowVita).toBe(false);
    expect(session.settings.presentationFrequency).toBe("normal");
  });

  it("未知のpresentationFrequencyを含むセッション行でも部屋読込と未完了精算の復元を継続できる", () => {
    const pendingSettlement = {
      roundNo: 3,
      cycleNo: 1,
      gameType: "chinchiro" as const,
      parentParticipantId: UUID_2,
      chipDeltas: { [UUID_2]: 300, [UUID_1]: -300 },
      appliedParticipantIds: [],
    };
    const session = parseSessionRow({
      id: UUID_1,
      mode: "online",
      status: "playing",
      invite_code: "AB12CD",
      host_user_id: UUID_2,
      settings_json: {
        baseBet: 300,
        presentationFrequency: "future_mode",
        pendingSettlement,
      },
      created_at: "2026-12-12T00:00:00Z",
      ended_at: null,
    });

    expect(session.settings.presentationFrequency).toBe("normal");
    expect(session.settings.baseBet).toBe(300);
    expect(session.settings.pendingSettlement).toEqual(pendingSettlement);
  });

  it("1台回し未登録ゲスト（user_id = null）の参加行を変換できる", () => {
    const participant = parseParticipantRow({
      id: UUID_1,
      session_id: UUID_2,
      user_id: null,
      display_name: "タロウ",
      seat_order: 1,
      initial_chips: 1000,
      added_chips: 500,
      current_chips: 1200,
    });

    expect(participant.userId).toBeNull();
    expect(participant.addedChips).toBe(500);
  });

  it("Realtime Broadcastイベントの妥当性を検証し不正値を拒否する", () => {
    const legacyEvent = parseRoomEvent({
      type: "ROLL_COMPLETED",
      actorParticipantId: UUID_1,
      dice: [1, 1, 1],
    });
    expect(legacyEvent.type).toBe("ROLL_COMPLETED");

    const verifiedEvent = parseRoomEvent({
      type: "ROLL_COMPLETED",
      actorParticipantId: UUID_1,
      roundNo: 2,
      rollIndex: 0,
      dice: [4, 5, 6],
    });
    expect(verifiedEvent).toEqual({
      type: "ROLL_COMPLETED",
      actorParticipantId: UUID_1,
      roundNo: 2,
      rollIndex: 0,
      dice: [4, 5, 6],
    });

    expect(() =>
      parseRoomEvent({
        type: "ROLL_COMPLETED",
        actorParticipantId: UUID_1,
        dice: [1, 1, 7],
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "ROLL_COMPLETED",
        actorParticipantId: UUID_1,
        roundNo: 0,
        dice: [1, 1, 1],
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "ROLL_COMPLETED",
        actorParticipantId: UUID_1,
        rollIndex: -1,
        dice: [1, 1, 1],
      }),
    ).toThrow();
  });

  it("ブラックジャック・ゲーム切替イベントを検証し不正値を拒否する", () => {
    const bjAction = parseRoomEvent({
      type: "BLACKJACK_ACTION",
      actorParticipantId: UUID_1,
      action: "HIT",
    });
    expect(bjAction.type).toBe("BLACKJACK_ACTION");

    const gameChanged = parseRoomEvent({
      type: "GAME_CHANGED",
      gameType: "blackjack",
    });
    expect(gameChanged.type).toBe("GAME_CHANGED");

    expect(() =>
      parseRoomEvent({
        type: "BLACKJACK_ROUND_STARTED",
        roundNo: 1,
        cycleNo: 1,
        deck: [{ suit: "spades", rank: 14 }],
      }),
    ).toThrow();
  });

  it("raw settings_jsonからローカル履歴のreplayをZod検証して復元し不正データは空配列にする", () => {
    expect(
      parseSettingsReplay(
        {
          baseBet: 100,
          replay: [
            { gameType: "chinchiro", deltas: [200, -200] },
            { gameType: "blackjack", deltas: [-100, 100] },
          ],
        },
        2,
      ),
    ).toEqual([
      { gameType: "chinchiro", deltas: [200, -200] },
      { gameType: "blackjack", deltas: [-100, 100] },
    ]);

    expect(parseSettingsReplay({ baseBet: 100 }, 2)).toEqual([]);
    expect(parseSettingsReplay(null, 2)).toEqual([]);
    expect(parseSettingsReplay({ replay: "broken" }, 2)).toEqual([]);
    expect(
      parseSettingsReplay({ replay: [{ gameType: "poker", deltas: [100, -100] }] }, 2),
    ).toEqual([]);
    expect(
      parseSettingsReplay({ replay: [{ gameType: "chinchiro", deltas: [100, 1.5] }] }, 2),
    ).toEqual([]);
    expect(
      parseSettingsReplay({ replay: [{ gameType: "chinchiro", deltas: [100, -100] }] }, 3),
    ).toEqual([]);
    expect(
      parseSettingsReplay({ replay: [{ gameType: "chinchiro", deltas: [100, -100] }] }, 0),
    ).toEqual([]);
  });

  it("session_rounds行を安全に検証し、round_no昇順・参加者順のReplayRoundへ変換する", () => {
    const r2 = safeParseSessionRoundRow({
      session_id: UUID_1,
      game_type: "blackjack",
      round_no: 2,
      result_json: { chipDeltas: { [UUID_3]: -150, [UUID_2]: 150 }, extra: "ignored" },
    });
    const r1 = safeParseSessionRoundRow({
      session_id: UUID_1,
      game_type: "chinchiro",
      round_no: 1,
      result_json: { chipDeltas: { [UUID_2]: -200, "unknown-id": 999 } },
    });

    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
    expect(
      safeParseSessionRoundRow({
        session_id: UUID_1,
        game_type: "poker",
        round_no: 3,
        result_json: { chipDeltas: {} },
      }),
    ).toBeNull();
    expect(
      safeParseSessionRoundRow({
        session_id: UUID_1,
        game_type: "chinchiro",
        round_no: 0,
        result_json: { chipDeltas: {} },
      }),
    ).toBeNull();
    expect(
      safeParseSessionRoundRow({
        session_id: UUID_1,
        game_type: "chinchiro",
        round_no: 1,
        result_json: {},
      }),
    ).toBeNull();
    expect(
      safeParseSessionRoundRow({
        session_id: UUID_1,
        game_type: "chinchiro",
        round_no: 1,
        result_json: { chipDeltas: { [UUID_2]: "bad" } },
      }),
    ).toBeNull();

    const participants: readonly ParticipantRecord[] = [
      {
        id: UUID_2,
        sessionId: UUID_1,
        userId: UUID_1,
        displayName: "ケイタ",
        seatOrder: 0,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 950,
      },
      {
        id: UUID_3,
        sessionId: UUID_1,
        userId: null,
        displayName: "タロウ",
        seatOrder: 1,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 850,
      },
    ];

    const rounds = toOnlineReplayRounds(
      [r2, r1].filter((row) => row !== null),
      participants,
    );
    expect(rounds).toEqual([
      { gameType: "chinchiro", deltas: [-200, 0] },
      { gameType: "blackjack", deltas: [150, -150] },
    ]);
    expect(
      toOnlineReplayRounds(
        [r1].filter((row) => row !== null),
        [],
      ),
    ).toEqual([]);
  });

  it("履歴用の安全パーサーは壊れたsettings_jsonを補完し不正行はnullを返す", () => {
    const recovered = safeParseSessionHistoryRow({
      id: UUID_1,
      mode: "local",
      status: "finished",
      invite_code: null,
      host_user_id: UUID_2,
      settings_json: { baseBet: 0, replay: [{ gameType: "chinchiro", deltas: [100, -100] }] },
      created_at: "2026-12-12T00:00:00Z",
      ended_at: "2026-12-12T01:00:00Z",
    });

    expect(recovered?.session.settings.baseBet).toBe(100);
    expect(parseSettingsReplay(recovered?.rawSettingsJson, 2)).toEqual([
      { gameType: "chinchiro", deltas: [100, -100] },
    ]);
    expect(safeParseSessionHistoryRow({ id: "bad-uuid" })).toBeNull();
    expect(safeParseParticipantRow({ id: "bad-uuid" })).toBeNull();
  });

  it("確定メンバー・アクション番号付きのイベントと直前局サマリーを検証する", () => {
    const nextRoundEvent = parseRoomEvent({
      type: "NEXT_ROUND_STARTED",
      roundNo: 2,
      cycleNo: 1,
      parentId: UUID_1,
      childIds: [UUID_2, UUID_3],
      baseBet: 200,
    });
    expect(nextRoundEvent).toEqual({
      type: "NEXT_ROUND_STARTED",
      roundNo: 2,
      cycleNo: 1,
      parentId: UUID_1,
      childIds: [UUID_2, UUID_3],
      baseBet: 200,
    });

    const bjStartEvent = parseRoomEvent({
      type: "BLACKJACK_ROUND_STARTED",
      roundNo: 3,
      cycleNo: 2,
      deck: [
        { suit: "spades", rank: 1 },
        { suit: "hearts", rank: 10 },
        { suit: "diamonds", rank: 9 },
        { suit: "clubs", rank: 8 },
      ],
      parentId: UUID_2,
      childIds: [UUID_1],
      baseBet: 100,
    });
    expect(bjStartEvent.type).toBe("BLACKJACK_ROUND_STARTED");

    const bjActionEvent = parseRoomEvent({
      type: "BLACKJACK_ACTION",
      actorParticipantId: UUID_1,
      action: "STAND",
      roundNo: 3,
      actionIndex: 0,
    });
    expect(bjActionEvent).toEqual({
      type: "BLACKJACK_ACTION",
      actorParticipantId: UUID_1,
      action: "STAND",
      roundNo: 3,
      actionIndex: 0,
    });

    expect(() =>
      parseRoomEvent({
        type: "NEXT_ROUND_STARTED",
        roundNo: 2,
        cycleNo: 1,
        childIds: [],
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "BLACKJACK_ACTION",
        actorParticipantId: UUID_1,
        action: "HIT",
        actionIndex: -1,
      }),
    ).toThrow();

    expect(
      safeParseLastRoundSummary({
        round_no: 4,
        cycle_no: 2,
        parent_participant_id: UUID_2,
      }),
    ).toEqual({
      roundNo: 4,
      cycleNo: 2,
      parentParticipantId: UUID_2,
    });
    expect(
      safeParseLastRoundSummary({
        round_no: 0,
        cycle_no: 1,
        parent_participant_id: UUID_2,
      }),
    ).toBeNull();
    expect(
      safeParseLastRoundSummary({
        round_no: 1,
        cycle_no: 1,
        parent_participant_id: "not-a-uuid",
      }),
    ).toBeNull();
  });

  it("TURN_BANNER_ACK イベントの妥当性を検証し不正値を拒否する", () => {
    const validEvent = parseRoomEvent({
      type: "TURN_BANNER_ACK",
      turnKey: `1:PARENT_TURN:${UUID_1}`,
      participantId: UUID_2,
    });
    expect(validEvent).toEqual({
      type: "TURN_BANNER_ACK",
      turnKey: `1:PARENT_TURN:${UUID_1}`,
      participantId: UUID_2,
    });

    const replyEvent = parseRoomEvent({
      type: "TURN_BANNER_ACK",
      turnKey: `1:PARENT_TURN:${UUID_1}`,
      participantId: UUID_2,
      isReply: true,
    });
    expect(replyEvent).toEqual({
      type: "TURN_BANNER_ACK",
      turnKey: `1:PARENT_TURN:${UUID_1}`,
      participantId: UUID_2,
      isReply: true,
    });

    const maxLengthEvent = parseRoomEvent({
      type: "TURN_BANNER_ACK",
      turnKey: "a".repeat(160),
      participantId: UUID_1,
    });
    expect(maxLengthEvent.type).toBe("TURN_BANNER_ACK");

    expect(() =>
      parseRoomEvent({
        type: "TURN_BANNER_ACK",
        turnKey: "",
        participantId: UUID_2,
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "TURN_BANNER_ACK",
        turnKey: "a".repeat(161),
        participantId: UUID_2,
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "TURN_BANNER_ACK",
        turnKey: `1:PARENT_TURN:${UUID_1}`,
        participantId: "not-a-uuid",
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "TURN_BANNER_ACK",
        turnKey: `1:PARENT_TURN:${UUID_1}`,
        participantId: UUID_2,
        isReply: "yes",
      }),
    ).toThrow();
  });

  it("CHINCHIRO_SYNC_REQUEST と CHINCHIRO_STATE_SYNC の妥当性を検証し不正値を拒否する", () => {
    expect(
      parseRoomEvent({
        type: "CHINCHIRO_SYNC_REQUEST",
        roundNo: 1,
        requesterParticipantId: UUID_3,
      }),
    ).toEqual({
      type: "CHINCHIRO_SYNC_REQUEST",
      roundNo: 1,
      requesterParticipantId: UUID_3,
    });

    expect(
      parseRoomEvent({
        type: "CHINCHIRO_STATE_SYNC",
        roundNo: 2,
        parentId: UUID_1,
        childIds: [UUID_2, UUID_3],
        rolls: [
          { actorParticipantId: UUID_2, rollIndex: 0, dice: [1, 2, 4] },
          { actorParticipantId: UUID_2, rollIndex: 1, dice: [4, 4, 5] },
        ],
      }),
    ).toEqual({
      type: "CHINCHIRO_STATE_SYNC",
      roundNo: 2,
      parentId: UUID_1,
      childIds: [UUID_2, UUID_3],
      rolls: [
        { actorParticipantId: UUID_2, rollIndex: 0, dice: [1, 2, 4] },
        { actorParticipantId: UUID_2, rollIndex: 1, dice: [4, 4, 5] },
      ],
    });

    expect(() =>
      parseRoomEvent({
        type: "CHINCHIRO_SYNC_REQUEST",
        roundNo: 0,
        requesterParticipantId: UUID_3,
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "CHINCHIRO_SYNC_REQUEST",
        roundNo: 1,
        requesterParticipantId: "not-a-uuid",
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "CHINCHIRO_STATE_SYNC",
        roundNo: 1,
        parentId: UUID_1,
        childIds: [UUID_2],
        rolls: [],
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "CHINCHIRO_STATE_SYNC",
        roundNo: 1,
        parentId: UUID_1,
        childIds: [],
        rolls: [{ actorParticipantId: UUID_1, rollIndex: 0, dice: [1, 2, 4] }],
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "CHINCHIRO_STATE_SYNC",
        roundNo: 1,
        parentId: UUID_1,
        childIds: [UUID_2],
        rolls: [{ actorParticipantId: UUID_1, rollIndex: 5, dice: [1, 2, 4] }],
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "CHINCHIRO_STATE_SYNC",
        roundNo: 1,
        parentId: UUID_1,
        childIds: [UUID_2],
        rolls: [{ actorParticipantId: UUID_1, rollIndex: 0, dice: [1, 2, 7] }],
      }),
    ).toThrow();
    expect(() =>
      parseRoomEvent({
        type: "CHINCHIRO_STATE_SYNC",
        roundNo: 1,
        parentId: UUID_1,
        childIds: [UUID_2],
        rolls: Array.from({ length: 86 }, () => ({
          actorParticipantId: UUID_1,
          rollIndex: 0,
          dice: [1, 2, 4],
        })),
      }),
    ).toThrow();
  });

  it("CHINCHIRO_STATE_SYNC は18人(親1・子17)を含む許可ラインアップと人数×maxRolls上限に整合し過剰履歴や重複IDを拒否する", () => {
    const makeUuid = (index: number) =>
      `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const parentId = makeUuid(1);
    const seventeenChildren = Array.from({ length: 17 }, (_, i) => makeUuid(i + 2));
    const nineteenChildren = Array.from({ length: 19 }, (_, i) => makeUuid(i + 2));
    const eighteenActors = [...seventeenChildren, parentId];
    const buildRolls = (actors: readonly string[], count: number) =>
      Array.from({ length: count }, (_, index) => ({
        actorParticipantId: actors[Math.floor(index / 5)] ?? parentId,
        rollIndex: index % 5,
        dice: [1, 2, 4] as const,
      }));
    const syncEvent = (
      pId: string,
      cIds: readonly string[],
      rolls: readonly {
        readonly actorParticipantId: string;
        readonly rollIndex: number;
        readonly dice: readonly [number, number, number];
      }[],
    ) => ({ type: "CHINCHIRO_STATE_SYNC", roundNo: 1, parentId: pId, childIds: cIds, rolls });

    expect(
      parseRoomEvent(
        syncEvent(parentId, seventeenChildren, [
          { actorParticipantId: seventeenChildren[0] ?? parentId, rollIndex: 0, dice: [1, 2, 4] },
        ]),
      ),
    ).toMatchObject({ type: "CHINCHIRO_STATE_SYNC", parentId, childIds: seventeenChildren });
    expect(
      parseRoomEvent(syncEvent(parentId, seventeenChildren, buildRolls(eighteenActors, 90))).type,
    ).toBe("CHINCHIRO_STATE_SYNC");
    expect(
      parseRoomEvent(
        syncEvent(parentId, nineteenChildren, [
          { actorParticipantId: nineteenChildren[0] ?? parentId, rollIndex: 0, dice: [1, 2, 4] },
        ]),
      ).type,
    ).toBe("CHINCHIRO_STATE_SYNC");
    expect(parseRoomEvent(syncEvent(UUID_1, [UUID_2], buildRolls([UUID_2, UUID_1], 10))).type).toBe(
      "CHINCHIRO_STATE_SYNC",
    );

    const invalidCases = [
      syncEvent(
        UUID_1,
        [UUID_2],
        [
          ...buildRolls([UUID_1, UUID_2], 10),
          { actorParticipantId: UUID_1, rollIndex: 0, dice: [1, 2, 4] },
        ],
      ),
      syncEvent(parentId, seventeenChildren, [
        ...buildRolls(eighteenActors, 90),
        { actorParticipantId: parentId, rollIndex: 0, dice: [1, 2, 4] },
      ]),
      syncEvent(
        UUID_1,
        [UUID_2],
        [
          { actorParticipantId: UUID_1, rollIndex: 0, dice: [1, 2, 4] },
          { actorParticipantId: UUID_1, rollIndex: 0, dice: [1, 2, 4] },
        ],
      ),
      syncEvent(
        UUID_1,
        [UUID_1, UUID_2],
        [{ actorParticipantId: UUID_1, rollIndex: 0, dice: [1, 2, 4] }],
      ),
      syncEvent(
        UUID_1,
        [UUID_2, UUID_2],
        [{ actorParticipantId: UUID_1, rollIndex: 0, dice: [1, 2, 4] }],
      ),
      syncEvent(UUID_1, [UUID_2], [{ actorParticipantId: UUID_3, rollIndex: 0, dice: [1, 2, 4] }]),
    ];
    for (const invalid of invalidCases) {
      expect(() => parseRoomEvent(invalid)).toThrow();
    }
  });
});
