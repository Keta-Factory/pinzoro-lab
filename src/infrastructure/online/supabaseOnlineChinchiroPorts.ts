import type {
  OnlineChinchiroBroadcastPort,
  OnlineChinchiroSettlementPort,
  OnlineChinchiroSettlementRecord,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

export interface ChinchiroSettlementRepositoryPort {
  recordOnlineRound(input: OnlineChinchiroSettlementRecord): Promise<void>;
}

export function createRoomChannelChinchiroBroadcastPort(
  getChannel: () => RoomChannel | null,
): OnlineChinchiroBroadcastPort {
  return {
    async publishRollCompleted(message) {
      await getChannel()?.broadcast({
        type: "ROLL_COMPLETED",
        actorParticipantId: message.actorParticipantId,
        roundNo: message.roundNo,
        rollIndex: message.rollIndex,
        dice: [message.dice[0], message.dice[1], message.dice[2]],
      });
    },
    async publishRoundSettled(message) {
      await getChannel()?.broadcast({
        type: "ROUND_SETTLED",
        roundNo: message.roundNo,
        cycleNo: message.cycleNo,
        chipDeltas: message.chipDeltas,
      });
    },
  };
}

export function createSupabaseChinchiroSettlementPort(deps: {
  readonly repository: ChinchiroSettlementRepositoryPort;
  readonly refreshAfterSettlement: (targetRoundNo: number) => Promise<void>;
  readonly runSerializedSettlement?: (roundNo: number, task: () => Promise<void>) => Promise<void>;
}): OnlineChinchiroSettlementPort {
  return {
    ...(deps.runSerializedSettlement
      ? { runSerializedSettlement: deps.runSerializedSettlement }
      : {}),
    persistSettlement(record) {
      return deps.repository.recordOnlineRound(record);
    },
    refreshAfterSettlement(targetRoundNo) {
      return deps.refreshAfterSettlement(targetRoundNo);
    },
  };
}
