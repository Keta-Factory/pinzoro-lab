import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { PlayerRoleBadge } from "@/components/PlayerColorBadge";
import type { ActiveRound } from "@/domain/games/activeRound";
import type { BlackjackAction } from "@/domain/games/blackjack/roundState";
import {
  formatOnlineTurnBannerWaitingText,
  type OnlineTurnBannerGateStatus,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import {
  createChinchiroTurnBannerDescriptor,
  type TurnBannerConfirmedHand,
} from "@/domain/games/chinchiro/turnBanner";
import {
  resolveParticipantColorById,
  resolvePlayerColorBySeatIndex,
} from "@/domain/session/playerColors";
import { PARENT_GOLD_DECORATION, type PlayerColorToken } from "@/domain/session/playerColors.data";
import { BlackjackTableView } from "@/features/games/blackjack/BlackjackTableView";
import { ChinchiroConfirmedHandsStrip } from "@/features/games/chinchiro/ChinchiroConfirmedHandsStrip";
import { buildChinchiroConfirmedChildHands } from "@/features/games/chinchiro/confirmedHands";
import { SlotMachineRenderer } from "@/features/games/chinchiro/renderers/slot/SlotMachineRenderer";
import type {
  AuthoritativeRollCommitHandler,
  AuthoritativeRollRequestHandler,
} from "@/features/games/chinchiro/renderers/types";
import type { ParticipantRecord } from "@/infrastructure/db/mappers";

interface OnlineActiveRoundSectionProps {
  readonly activeRound: ActiveRound;
  readonly activeRoundNo: number | undefined;
  readonly participants: readonly ParticipantRecord[];
  readonly activePlayer: ParticipantRecord | undefined;
  readonly rollAttemptKey: string | undefined;
  readonly presentationFrequency: PresentationFrequency;
  readonly isHost: boolean;
  readonly isSettled: boolean;
  readonly isSettling: boolean;
  readonly isMutating: boolean;
  readonly isMyTurn: boolean;
  readonly turnBannerGateStatus: OnlineTurnBannerGateStatus;
  readonly onAcknowledgeTurnBanner: (turnKey: string) => void;
  readonly onNextRound: () => void;
  readonly onRequestRoll: AuthoritativeRollRequestHandler;
  readonly onCommitRoll: AuthoritativeRollCommitHandler;
  readonly onBlackjackAction: (action: BlackjackAction) => void;
  readonly onFinishGame: () => void;
}

function formatChipDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `${delta}`;
  return "±0";
}

function SettlementSummaryList({
  activeRound,
  participants,
}: {
  readonly activeRound: ActiveRound;
  readonly participants: readonly ParticipantRecord[];
}) {
  const activeParticipantIds = new Set<string>([
    activeRound.state.parentId,
    ...activeRound.state.childIds,
  ]);
  const deltas = activeRound.state.chipDeltas;

  return (
    <View style={styles.settlementList}>
      {participants.map((participant) => {
        const participated = activeParticipantIds.has(participant.id);
        const delta = deltas[participant.id] ?? 0;
        return (
          <View key={participant.id} style={styles.settlementRow}>
            <Text style={styles.settlementName}>{participant.displayName}</Text>
            {participated ? (
              <Text
                style={[
                  styles.settlementDelta,
                  delta > 0 && styles.deltaPositive,
                  delta < 0 && styles.deltaNegative,
                ]}
              >
                {formatChipDelta(delta)}
              </Text>
            ) : (
              <Text style={styles.settlementSpectator}>観戦（対象外）</Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

function ChinchiroCompactTurnBar({
  activeRound,
  activePlayer,
  activePlayerColor,
  isMyTurn,
}: {
  readonly activeRound: Extract<ActiveRound, { readonly gameType: "chinchiro" }>;
  readonly activePlayer: ParticipantRecord | undefined;
  readonly activePlayerColor: PlayerColorToken;
  readonly isMyTurn: boolean;
}) {
  const isParent = activeRound.state.phase === "PARENT_TURN";
  const remainingRolls = activeRound.state.maxRolls - activeRound.state.rollsUsed;
  const compactOwnerText = `${activePlayer?.displayName ?? "-"}${isMyTurn ? "（あなた！）" : ""}`;
  return (
    <View style={styles.compactRow}>
      <View style={styles.compactMain}>
        <PlayerRoleBadge color={activePlayerColor} playerRole={isParent ? "parent" : "child"} />
        <Text numberOfLines={1} style={[styles.compactOwner, { color: activePlayerColor.onSolid }]}>
          {compactOwnerText}
        </Text>
        <Text
          numberOfLines={1}
          style={[styles.compactRemain, { color: activePlayerColor.onSolidMuted }]}
        >
          残り{remainingRolls}回
        </Text>
      </View>
    </View>
  );
}

function TurnCardContent({
  activeRound,
  participants,
  activePlayer,
  activePlayerColor,
  isHost,
  isSettled,
  isSettling,
  isMutating,
  isMyTurn,
  onNextRound,
}: Pick<
  OnlineActiveRoundSectionProps,
  | "activeRound"
  | "participants"
  | "activePlayer"
  | "isHost"
  | "isSettled"
  | "isSettling"
  | "isMutating"
  | "isMyTurn"
  | "onNextRound"
> & {
  readonly activePlayerColor: PlayerColorToken;
}) {
  if (isSettled) {
    const nextDisabled = isSettling || isMutating;
    return (
      <>
        <Text style={styles.turnHeading}>精算完了！</Text>
        <SettlementSummaryList activeRound={activeRound} participants={participants} />
        {isHost ? (
          <Pressable
            disabled={nextDisabled}
            style={[styles.primaryButton, nextDisabled && styles.disabledButton]}
            onPress={onNextRound}
          >
            <Text style={styles.primaryText}>
              {isSettling ? "精算を保存中..." : "次の局へ（親交代）"}
            </Text>
          </Pressable>
        ) : (
          <Text style={styles.waitingText}>ホストが次の局を開始するのを待機中...</Text>
        )}
      </>
    );
  }

  if (activeRound.gameType === "chinchiro") {
    return (
      <ChinchiroCompactTurnBar
        activePlayer={activePlayer}
        activePlayerColor={activePlayerColor}
        activeRound={activeRound}
        isMyTurn={isMyTurn}
      />
    );
  }

  const turnOwnerText = `${activePlayer?.displayName ?? "-"} の番${isMyTurn ? "（あなた！）" : ""}`;
  return (
    <>
      <Text style={styles.badge}>ブラックジャック ・ 子のターン</Text>
      <Text style={styles.turnHeading}>{turnOwnerText}</Text>
    </>
  );
}

function resolveOnlineChinchiroMeta(
  activeRound: ActiveRound,
  activeRoundNo: number | undefined,
  participants: readonly ParticipantRecord[],
  isSettled: boolean,
  activePlayer: ParticipantRecord | undefined,
) {
  if (activeRound.gameType !== "chinchiro") {
    return {
      isActiveChinchiro: false,
      isParentTurn: false,
      remainingRolls: undefined,
      tableLabel: undefined,
      confirmedChildHands: [],
      turnBanner: null,
    };
  }
  const { phase, activeChildIndex, childIds, childHands, maxRolls, rollsUsed } = activeRound.state;
  const isActiveChinchiro = !isSettled && phase !== "SETTLED";
  const isParentTurn = isActiveChinchiro && phase === "PARENT_TURN";
  let tableLabel: string | undefined;
  if (isActiveChinchiro) {
    tableLabel = isParentTurn ? PARENT_GOLD_DECORATION.roleLabel : "子";
  }
  const confirmedChildHands = buildChinchiroConfirmedChildHands({
    childIds,
    childHands,
    participants,
  });
  return {
    isActiveChinchiro,
    isParentTurn,
    remainingRolls: isActiveChinchiro ? maxRolls - rollsUsed : undefined,
    tableLabel,
    confirmedChildHands,
    turnBanner: isActiveChinchiro
      ? createChinchiroTurnBannerDescriptor({
          roundNo: activeRoundNo ?? 1,
          phase,
          activePlayer,
          activeChildIndex,
          confirmedHands: confirmedChildHands,
        })
      : null,
  };
}

function resolveOnlineTurnBannerWaiting(
  hasTurnBanner: boolean,
  gateStatus: OnlineTurnBannerGateStatus,
): { readonly waitingForOthers: boolean; readonly waitingGuideText: string | undefined } {
  const waitingForOthers = hasTurnBanner && !gateStatus.isReady;
  return {
    waitingForOthers,
    waitingGuideText: waitingForOthers ? formatOnlineTurnBannerWaitingText(gateStatus) : undefined,
  };
}

function wrapOnlineTurnCard(input: {
  readonly turnCardView: ReactNode;
  readonly isActiveChinchiro: boolean;
  readonly isParentTurn: boolean;
  readonly confirmedChildHands: readonly TurnBannerConfirmedHand[];
}) {
  const { turnCardView, isActiveChinchiro, isParentTurn, confirmedChildHands } = input;
  const wrappedTurnCard =
    isActiveChinchiro && isParentTurn ? (
      <View style={[styles.parentGoldOuterBar, styles.parentGoldGlow]}>{turnCardView}</View>
    ) : (
      turnCardView
    );
  if (!isActiveChinchiro || confirmedChildHands.length === 0) {
    return wrappedTurnCard;
  }
  return (
    <View style={styles.turnBarStack}>
      {wrappedTurnCard}
      <ChinchiroConfirmedHandsStrip confirmedHands={confirmedChildHands} />
    </View>
  );
}

export function OnlineActiveRoundSection({
  activeRound,
  activeRoundNo,
  participants,
  activePlayer,
  rollAttemptKey,
  presentationFrequency,
  isHost,
  isSettled,
  isSettling,
  isMutating,
  isMyTurn,
  turnBannerGateStatus,
  onAcknowledgeTurnBanner,
  onNextRound,
  onRequestRoll,
  onCommitRoll,
  onBlackjackAction,
  onFinishGame,
}: OnlineActiveRoundSectionProps) {
  const {
    isActiveChinchiro,
    isParentTurn,
    remainingRolls,
    tableLabel,
    confirmedChildHands,
    turnBanner,
  } = resolveOnlineChinchiroMeta(activeRound, activeRoundNo, participants, isSettled, activePlayer);
  const activePlayerColor =
    resolveParticipantColorById(participants, activePlayer?.id) ??
    resolvePlayerColorBySeatIndex(activePlayer?.seatOrder ?? 0);
  const {
    waitingForOthers: turnBannerWaitingForOthers,
    waitingGuideText: turnBannerWaitingGuideText,
  } = resolveOnlineTurnBannerWaiting(turnBanner !== null, turnBannerGateStatus);

  const turnCardView = (
    <View
      style={[
        styles.turnCard,
        isActiveChinchiro && [
          styles.compactTurnCard,
          {
            backgroundColor: activePlayerColor.solid,
            borderWidth: 1.5,
            borderColor: isParentTurn ? PARENT_GOLD_DECORATION.grooveBg : activePlayerColor.border,
          },
          isParentTurn && styles.compactTurnCardParentInner,
        ],
      ]}
    >
      <TurnCardContent
        activeRound={activeRound}
        participants={participants}
        activePlayer={activePlayer}
        activePlayerColor={activePlayerColor}
        isHost={isHost}
        isSettled={isSettled}
        isSettling={isSettling}
        isMutating={isMutating}
        isMyTurn={isMyTurn}
        onNextRound={onNextRound}
      />
    </View>
  );

  return (
    <>
      {wrapOnlineTurnCard({
        turnCardView,
        isActiveChinchiro,
        isParentTurn,
        confirmedChildHands,
      })}

      {activeRound.gameType === "chinchiro" ? (
        <View style={styles.slotStageExpand}>
          <SlotMachineRenderer
            rollMode="authoritative"
            disabled={!isMyTurn || isMutating || turnBannerWaitingForOthers}
            allowVita={false}
            vitaTriggerRate={0}
            presentationFrequency={presentationFrequency}
            rollAttemptKey={rollAttemptKey}
            playerName={activePlayer?.displayName}
            remainingRolls={remainingRolls}
            tableLabel={tableLabel}
            turnBanner={turnBanner}
            turnBannerGuideText={isMyTurn ? "TAP TO START" : "TAP TO CONFIRM"}
            turnBannerWaitingForOthers={turnBannerWaitingForOthers}
            turnBannerWaitingGuideText={turnBannerWaitingGuideText}
            onTurnBannerDismiss={onAcknowledgeTurnBanner}
            onRequestRoll={onRequestRoll}
            onCommitRoll={onCommitRoll}
          />
        </View>
      ) : (
        <BlackjackTableView
          round={activeRound.state}
          participants={participants}
          disabled={!isMyTurn || isMutating}
          onAction={onBlackjackAction}
        />
      )}

      {isHost && (
        <Pressable
          disabled={isMutating}
          style={[styles.finishButton, isMutating && styles.disabledButton]}
          onPress={onFinishGame}
        >
          <Text style={styles.finishText}>終了</Text>
        </Pressable>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  turnBarStack: {
    gap: 6,
  },
  badge: {
    color: "#D4AF37",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1,
  },
  turnCard: {
    backgroundColor: "#1E1E2E",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#2E2E42",
    padding: 14,
    gap: 8,
  },
  compactTurnCard: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  compactTurnCardParentInner: {
    borderRadius: 10,
  },
  parentGoldOuterBar: {
    backgroundColor: PARENT_GOLD_DECORATION.outerBorder,
    borderRadius: 13,
    padding: 2.5,
  },
  parentGoldGlow: {
    shadowColor: PARENT_GOLD_DECORATION.glowColor,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.48,
    shadowRadius: 8,
    elevation: 4,
  },
  compactRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  compactMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  compactOwner: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "800",
  },
  compactRemain: {
    flexShrink: 0,
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  slotStageExpand: {
    marginHorizontal: -8,
  },
  turnHeading: {
    color: "#F9FAFB",
    fontSize: 19,
    fontWeight: "900",
  },
  settlementList: {
    gap: 4,
    paddingVertical: 4,
  },
  settlementRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  settlementName: {
    color: "#E5E7EB",
    fontSize: 13,
    fontWeight: "700",
  },
  settlementDelta: {
    color: "#D1D5DB",
    fontSize: 13,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  deltaPositive: {
    color: "#34D399",
  },
  deltaNegative: {
    color: "#F87171",
  },
  settlementSpectator: {
    color: "#9CA3AF",
    fontSize: 12,
    fontWeight: "700",
  },
  waitingText: {
    color: "#9CA3AF",
    fontSize: 13,
  },
  primaryButton: {
    backgroundColor: "#D4AF37",
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
  },
  disabledButton: {
    opacity: 0.5,
  },
  primaryText: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "800",
  },
  finishButton: {
    backgroundColor: "#2E2E42",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  finishText: {
    color: "#F87171",
    fontSize: 14,
    fontWeight: "700",
  },
});
