import { describe, expect, it } from "vitest";
import {
  createInitialOnlineTurnBannerGateState,
  formatOnlineTurnBannerWaitingText,
  hasRecordedOnlineTurnBannerAck,
  recordOnlineTurnBannerAck,
  resolveOnlineTurnBannerGateStatus,
  shouldReplyToOnlineTurnBannerAck,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";

const TURN_1 = "1:PARENT_TURN:p1";
const TURN_2 = "1:CHILD_TURNS:p2";
const THREE_PLAYERS = ["p1", "p2", "p3"] as const;

describe("onlineTurnBannerGate", () => {
  it("3人オンライン対戦では0/3・1/3・2/3で未完了のままになり、全員3/3タップでのみ進行可能になる", () => {
    let state = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), TURN_1);

    expect(
      resolveOnlineTurnBannerGateStatus(state, {
        turnKey: TURN_1,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p1",
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 3,
      acknowledgedCount: 0,
      selfAcknowledged: false,
      isReady: false,
    });

    state = recordOnlineTurnBannerAck(state, {
      turnKey: TURN_1,
      participantId: "p1",
      requiredParticipantIds: THREE_PLAYERS,
    });
    expect(
      resolveOnlineTurnBannerGateStatus(state, {
        turnKey: TURN_1,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p1",
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 3,
      acknowledgedCount: 1,
      selfAcknowledged: true,
      isReady: false,
    });
    expect(
      resolveOnlineTurnBannerGateStatus(state, {
        turnKey: TURN_1,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p2",
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 3,
      acknowledgedCount: 1,
      selfAcknowledged: false,
      isReady: false,
    });

    state = recordOnlineTurnBannerAck(state, {
      turnKey: TURN_1,
      participantId: "p2",
      requiredParticipantIds: THREE_PLAYERS,
    });
    expect(
      resolveOnlineTurnBannerGateStatus(state, {
        turnKey: TURN_1,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p3",
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 3,
      acknowledgedCount: 2,
      selfAcknowledged: false,
      isReady: false,
    });

    state = recordOnlineTurnBannerAck(state, {
      turnKey: TURN_1,
      participantId: "p3",
      requiredParticipantIds: THREE_PLAYERS,
    });
    expect(
      resolveOnlineTurnBannerGateStatus(state, {
        turnKey: TURN_1,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p1",
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 3,
      acknowledgedCount: 3,
      selfAcknowledged: true,
      isReady: true,
    });
  });

  it("同一参加者の重複タップは冪等に無視され二重カウントされない", () => {
    const synced = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), TURN_1);
    const acked = recordOnlineTurnBannerAck(synced, {
      turnKey: TURN_1,
      participantId: "p1",
      requiredParticipantIds: THREE_PLAYERS,
    });
    const duplicated = recordOnlineTurnBannerAck(acked, {
      turnKey: TURN_1,
      participantId: "p1",
      requiredParticipantIds: THREE_PLAYERS,
    });

    expect(duplicated).toBe(acked);
    expect(
      resolveOnlineTurnBannerGateStatus(duplicated, {
        turnKey: TURN_1,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p1",
      }).acknowledgedCount,
    ).toBe(1);
  });

  it("現在ターンの未参加IDは無視され、次ターン先行到着ACKは保持してsync時に合流する", () => {
    const synced = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), TURN_1);

    const unknownParticipant = recordOnlineTurnBannerAck(synced, {
      turnKey: TURN_1,
      participantId: "spectator-99",
      requiredParticipantIds: THREE_PLAYERS,
    });
    expect(unknownParticipant).toBe(synced);

    const earlyNextTurnAck = recordOnlineTurnBannerAck(synced, {
      turnKey: TURN_2,
      participantId: "p1",
      requiredParticipantIds: THREE_PLAYERS,
    });
    expect(earlyNextTurnAck.acknowledgedParticipantIds).toEqual([]);
    expect(earlyNextTurnAck.pendingAcksByTurnKey[TURN_2]).toEqual(["p1"]);

    const earlySpectatorAck = recordOnlineTurnBannerAck(earlyNextTurnAck, {
      turnKey: TURN_2,
      participantId: "spectator-99",
      requiredParticipantIds: THREE_PLAYERS,
    });
    const mergedOnTurn2 = syncOnlineTurnBannerGate(earlySpectatorAck, TURN_2, THREE_PLAYERS);
    expect(mergedOnTurn2.turnKey).toBe(TURN_2);
    expect(mergedOnTurn2.acknowledgedParticipantIds).toEqual(["p1"]);
    expect(mergedOnTurn2.pendingAcksByTurnKey[TURN_2]).toBeUndefined();

    const afterP2Tap = recordOnlineTurnBannerAck(mergedOnTurn2, {
      turnKey: TURN_2,
      participantId: "p2",
      requiredParticipantIds: ["p1", "p2"],
    });
    expect(
      resolveOnlineTurnBannerGateStatus(afterP2Tap, {
        turnKey: TURN_2,
        requiredParticipantIds: ["p1", "p2"],
        selfParticipantId: "p2",
      }).isReady,
    ).toBe(true);
  });

  it("turnKeyが変わると全ACKがリセットされ、同一turnKeyでは参照が保たれる", () => {
    const initial = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), TURN_1);
    const acked = recordOnlineTurnBannerAck(initial, {
      turnKey: TURN_1,
      participantId: "p1",
      requiredParticipantIds: THREE_PLAYERS,
    });

    expect(syncOnlineTurnBannerGate(acked, TURN_1)).toBe(acked);

    expect(
      resolveOnlineTurnBannerGateStatus(acked, {
        turnKey: TURN_2,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p1",
      }),
    ).toEqual({
      turnKey: TURN_2,
      requiredCount: 3,
      acknowledgedCount: 0,
      selfAcknowledged: false,
      isReady: false,
    });

    const nextTurn = syncOnlineTurnBannerGate(acked, TURN_2);
    expect(nextTurn).toEqual({
      turnKey: TURN_2,
      acknowledgedParticipantIds: [],
      pendingAcksByTurnKey: {},
    });
  });

  it("全員確認済みの同一ターン継続やturnKeyなし・対象0名ではロックされず、未確認状態は解除されない", () => {
    const unacked = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), TURN_1);
    let allAcked = unacked;
    for (const participantId of THREE_PLAYERS) {
      allAcked = recordOnlineTurnBannerAck(allAcked, {
        turnKey: TURN_1,
        participantId,
        requiredParticipantIds: THREE_PLAYERS,
      });
    }

    expect(
      resolveOnlineTurnBannerGateStatus(allAcked, {
        turnKey: TURN_1,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p1",
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 3,
      acknowledgedCount: 3,
      selfAcknowledged: true,
      isReady: true,
    });

    expect(
      resolveOnlineTurnBannerGateStatus(unacked, {
        turnKey: TURN_1,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p1",
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 3,
      acknowledgedCount: 0,
      selfAcknowledged: false,
      isReady: false,
    });

    expect(
      resolveOnlineTurnBannerGateStatus(unacked, {
        turnKey: null,
        requiredParticipantIds: THREE_PLAYERS,
        selfParticipantId: "p1",
      }),
    ).toEqual({
      turnKey: null,
      requiredCount: 3,
      acknowledgedCount: 3,
      selfAcknowledged: true,
      isReady: true,
    });

    expect(
      resolveOnlineTurnBannerGateStatus(unacked, {
        turnKey: TURN_1,
        requiredParticipantIds: [],
        selfParticipantId: null,
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 0,
      acknowledgedCount: 0,
      selfAcknowledged: true,
      isReady: true,
    });
  });

  it("途中退出で対象参加者が減っても分母分子が再計算されてデッドロックしない", () => {
    let state = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), TURN_1);
    state = recordOnlineTurnBannerAck(state, {
      turnKey: TURN_1,
      participantId: "p1",
      requiredParticipantIds: THREE_PLAYERS,
    });
    state = recordOnlineTurnBannerAck(state, {
      turnKey: TURN_1,
      participantId: "p2",
      requiredParticipantIds: THREE_PLAYERS,
    });

    expect(
      resolveOnlineTurnBannerGateStatus(state, {
        turnKey: TURN_1,
        requiredParticipantIds: ["p1", "p2"],
        selfParticipantId: "p1",
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 2,
      acknowledgedCount: 2,
      selfAcknowledged: true,
      isReady: true,
    });

    expect(
      resolveOnlineTurnBannerGateStatus(state, {
        turnKey: TURN_1,
        requiredParticipantIds: ["p1", "p3", "p1"],
        selfParticipantId: "p2",
      }),
    ).toEqual({
      turnKey: TURN_1,
      requiredCount: 2,
      acknowledgedCount: 1,
      selfAcknowledged: false,
      isReady: false,
    });
  });

  it("formatOnlineTurnBannerWaitingText は確認済み人数と必要人数を整形する", () => {
    expect(formatOnlineTurnBannerWaitingText({ acknowledgedCount: 1, requiredCount: 3 })).toBe(
      "他のメンバーの確認待ち（1/3）",
    );
    expect(formatOnlineTurnBannerWaitingText({ acknowledgedCount: 2, requiredCount: 3 })).toBe(
      "他のメンバーの確認待ち（2/3）",
    );
  });

  it("shouldReplyToOnlineTurnBannerAck は初投後を含め実記録済みACKを保持する同一ターンで他者の非応答ACKにのみ応答しループしない", () => {
    const initial = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), TURN_1);
    const withP1Ack = recordOnlineTurnBannerAck(initial, {
      turnKey: TURN_1,
      participantId: "p1",
      requiredParticipantIds: THREE_PLAYERS,
    });

    expect(
      hasRecordedOnlineTurnBannerAck(withP1Ack, {
        turnKey: TURN_1,
        participantId: "p1",
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(true);
    expect(
      hasRecordedOnlineTurnBannerAck(withP1Ack, {
        turnKey: TURN_1,
        participantId: "p2",
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);
    expect(
      hasRecordedOnlineTurnBannerAck(withP1Ack, {
        turnKey: TURN_1,
        participantId: "spectator-99",
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);
    expect(
      hasRecordedOnlineTurnBannerAck(withP1Ack, {
        turnKey: TURN_2,
        participantId: "p1",
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);

    expect(
      shouldReplyToOnlineTurnBannerAck({
        activeTurnKey: TURN_1,
        eventTurnKey: TURN_1,
        eventParticipantId: "p2",
        eventIsReply: false,
        selfParticipantId: "p1",
        hasRecordedSelfAck: hasRecordedOnlineTurnBannerAck(withP1Ack, {
          turnKey: TURN_1,
          participantId: "p1",
          requiredParticipantIds: THREE_PLAYERS,
        }),
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(true);

    expect(
      shouldReplyToOnlineTurnBannerAck({
        activeTurnKey: TURN_1,
        eventTurnKey: TURN_1,
        eventParticipantId: "p2",
        eventIsReply: true,
        selfParticipantId: "p1",
        hasRecordedSelfAck: true,
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);

    expect(
      shouldReplyToOnlineTurnBannerAck({
        activeTurnKey: TURN_1,
        eventTurnKey: TURN_1,
        eventParticipantId: "p1",
        selfParticipantId: "p1",
        hasRecordedSelfAck: true,
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);

    expect(
      shouldReplyToOnlineTurnBannerAck({
        activeTurnKey: TURN_1,
        eventTurnKey: TURN_1,
        eventParticipantId: "p2",
        selfParticipantId: "p1",
        hasRecordedSelfAck: false,
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);

    expect(
      shouldReplyToOnlineTurnBannerAck({
        activeTurnKey: TURN_1,
        eventTurnKey: TURN_2,
        eventParticipantId: "p2",
        selfParticipantId: "p1",
        hasRecordedSelfAck: true,
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);

    expect(
      shouldReplyToOnlineTurnBannerAck({
        activeTurnKey: TURN_1,
        eventTurnKey: TURN_1,
        eventParticipantId: "spectator-99",
        selfParticipantId: "p1",
        hasRecordedSelfAck: true,
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);
  });

  it("防御境界: 未記録端末は確認解除されず実記録ACKなしで応答せず、pendingバッファは上限で切り詰められる", () => {
    const unacked = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), TURN_1);
    const statusWithoutAcks = resolveOnlineTurnBannerGateStatus(unacked, {
      turnKey: TURN_1,
      requiredParticipantIds: THREE_PLAYERS,
      selfParticipantId: "p2",
    });
    expect(statusWithoutAcks.isReady).toBe(false);
    expect(
      hasRecordedOnlineTurnBannerAck(unacked, {
        turnKey: TURN_1,
        participantId: "p2",
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);
    expect(
      shouldReplyToOnlineTurnBannerAck({
        activeTurnKey: TURN_1,
        eventTurnKey: TURN_1,
        eventParticipantId: "p1",
        selfParticipantId: "p2",
        hasRecordedSelfAck: hasRecordedOnlineTurnBannerAck(unacked, {
          turnKey: TURN_1,
          participantId: "p2",
          requiredParticipantIds: THREE_PLAYERS,
        }),
        requiredParticipantIds: THREE_PLAYERS,
      }),
    ).toBe(false);

    let buffered = unacked;
    for (let i = 1; i <= 6; i += 1) {
      buffered = recordOnlineTurnBannerAck(buffered, {
        turnKey: `${i}:CHILD_TURNS:p2`,
        participantId: "p1",
        requiredParticipantIds: THREE_PLAYERS,
      });
    }
    expect(Object.keys(buffered.pendingAcksByTurnKey)).toHaveLength(4);
    expect(buffered.pendingAcksByTurnKey["1:CHILD_TURNS:p2"]).toBeUndefined();
    expect(buffered.pendingAcksByTurnKey["6:CHILD_TURNS:p2"]).toEqual(["p1"]);
  });

  it("18人(親1・子17)や局間・人数増加時の次ターン先行到着ACKが切り捨てられずsync時に全員合流する", () => {
    const eighteenPlayers = Array.from({ length: 18 }, (_, i) => `p${i + 1}`);
    let betweenRounds = createInitialOnlineTurnBannerGateState();
    for (const participantId of eighteenPlayers) {
      betweenRounds = recordOnlineTurnBannerAck(betweenRounds, {
        turnKey: TURN_2,
        participantId,
        requiredParticipantIds: [],
      });
    }
    const mergedBetween = syncOnlineTurnBannerGate(betweenRounds, TURN_2, eighteenPlayers);
    expect(mergedBetween.acknowledgedParticipantIds).toHaveLength(18);

    const thirtySixPlayers = Array.from({ length: 36 }, (_, i) => `p${i + 1}`);
    let expanding = syncOnlineTurnBannerGate(
      createInitialOnlineTurnBannerGateState(),
      TURN_1,
      thirtySixPlayers.slice(0, 16),
    );
    for (const participantId of thirtySixPlayers) {
      expanding = recordOnlineTurnBannerAck(expanding, {
        turnKey: TURN_2,
        participantId,
        requiredParticipantIds: thirtySixPlayers.slice(0, 16),
        pendingParticipantLimit: thirtySixPlayers.length,
      });
    }
    const mergedExpanded = syncOnlineTurnBannerGate(expanding, TURN_2, thirtySixPlayers);
    expect(mergedExpanded.acknowledgedParticipantIds).toHaveLength(36);
  });
});
