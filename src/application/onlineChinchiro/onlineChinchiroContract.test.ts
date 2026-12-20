import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type {
  ApplyIncomingOnlineChinchiroRollResult,
  ExecuteOnlineChinchiroRollResult,
  IncomingOnlineChinchiroRollEvent,
  OnlineChinchiroRollRequest,
  OnlineChinchiroRoomContext,
  OnlineChinchiroSettlementRecord,
  TrackedChinchiroRound,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import { createOnlineChinchiroService } from "@/application/onlineChinchiro/onlineChinchiroService";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";

interface FixtureRollCase {
  readonly name: string;
  readonly context: OnlineChinchiroRoomContext;
  readonly request: OnlineChinchiroRollRequest;
  readonly drawnDice: DiceRoll;
  readonly expected: ExecuteOnlineChinchiroRollResult;
}

interface FixtureRemoteCase {
  readonly name: string;
  readonly context: OnlineChinchiroRoomContext;
  readonly event: IncomingOnlineChinchiroRollEvent;
  readonly expected: ApplyIncomingOnlineChinchiroRollResult;
}

interface FixtureCommitCase {
  readonly name: string;
  readonly context: OnlineChinchiroRoomContext;
  readonly request: OnlineChinchiroRollRequest;
  readonly drawnDice: DiceRoll;
  readonly expectedSettlementTriggered: boolean;
  readonly expectedSettlementRecord: OnlineChinchiroSettlementRecord | null;
}

interface ContractFixtures {
  readonly rollCases: readonly FixtureRollCase[];
  readonly remoteEventCases: readonly FixtureRemoteCase[];
  readonly commitCases: readonly FixtureCommitCase[];
}

function loadContractFixtures(): ContractFixtures {
  const filePath = path.resolve(import.meta.dirname, "onlineChinchiroContract.fixtures.json");
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as ContractFixtures;
}

function createFixtureRunner(initialContext: OnlineChinchiroRoomContext, drawnDice?: DiceRoll) {
  let context = initialContext;
  const persisted: OnlineChinchiroSettlementRecord[] = [];
  const tasks: Promise<void>[] = [];
  const service = createOnlineChinchiroService({
    statePort: {
      readState: () => context,
      applyRoundState(nextRound: TrackedChinchiroRound) {
        context = { ...context, activeRound: nextRound };
      },
    },
    broadcastPort: {
      publishRollCompleted: vi.fn(async () => undefined),
      publishRoundSettled: vi.fn(async () => undefined),
    },
    settlementPort: {
      runSerializedSettlement: async (_roundNo, task) => {
        const run = task();
        tasks.push(run);
        await run;
      },
      persistSettlement: vi.fn(async (record) => {
        persisted.push(record);
      }),
      refreshAfterSettlement: vi.fn(async () => undefined),
    },
    rollDice: drawnDice ? () => drawnDice : undefined,
  });
  return {
    service,
    persisted,
    flush: async () => {
      await Promise.all(tasks);
    },
  };
}

describe("onlineChinchiroContract JSON fixtures", () => {
  const fixtures = loadContractFixtures();

  it("全rollCasesの期待結果とJSONシリアライズ往復が一致する", async () => {
    for (const item of fixtures.rollCases) {
      const clonedContext = JSON.parse(JSON.stringify(item.context)) as OnlineChinchiroRoomContext;
      const clonedRequest = JSON.parse(JSON.stringify(item.request)) as OnlineChinchiroRollRequest;
      const { service } = createFixtureRunner(clonedContext, item.drawnDice);

      const result = await service.requestRoll(clonedRequest);
      expect(result, item.name).toEqual(item.expected);
      expect(JSON.parse(JSON.stringify(result)), `${item.name} JSON`).toEqual(item.expected);
    }
  });

  it("全remoteEventCasesの期待結果とJSONシリアライズ往復が一致する", async () => {
    for (const item of fixtures.remoteEventCases) {
      const clonedContext = JSON.parse(JSON.stringify(item.context)) as OnlineChinchiroRoomContext;
      const clonedEvent = JSON.parse(
        JSON.stringify(item.event),
      ) as IncomingOnlineChinchiroRollEvent;
      const { service, flush } = createFixtureRunner(clonedContext);

      const result = await service.applyRemoteRoll(clonedEvent);
      await flush();
      expect(result, item.name).toEqual(item.expected);
      expect(JSON.parse(JSON.stringify(result)), `${item.name} JSON`).toEqual(item.expected);
    }
  });

  it("全commitCasesで精算トリガー有無と精算レコード契約が一致する", async () => {
    for (const item of fixtures.commitCases) {
      const clonedContext = JSON.parse(JSON.stringify(item.context)) as OnlineChinchiroRoomContext;
      const clonedRequest = JSON.parse(JSON.stringify(item.request)) as OnlineChinchiroRollRequest;
      const { service, persisted, flush } = createFixtureRunner(clonedContext, item.drawnDice);

      const requested = await service.requestRoll(clonedRequest);
      expect(requested.accepted, item.name).toBe(true);
      if (!requested.accepted) continue;
      const committed = await service.commitRoll({
        sessionId: clonedRequest.sessionId,
        actorParticipantId: clonedRequest.actorParticipantId,
        attemptKey: clonedRequest.attemptKey,
        rollId: requested.resolution.rollId,
      });
      await flush();

      expect(committed.accepted, item.name).toBe(true);
      if (!committed.accepted) continue;
      expect(committed.settlementTriggered, item.name).toBe(item.expectedSettlementTriggered);
      expect(JSON.parse(JSON.stringify(committed)), `${item.name} JSON`).toEqual(committed);
      if (item.expectedSettlementRecord === null) {
        expect(persisted, item.name).toEqual([]);
      } else {
        expect(persisted, item.name).toEqual([item.expectedSettlementRecord]);
      }
    }
  });
});
