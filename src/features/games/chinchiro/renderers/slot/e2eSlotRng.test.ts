import { describe, expect, it } from "vitest";
import {
  createInitialSlotSpinState,
  type SlotSpinConfig,
  transitionSlotSpin,
} from "@/domain/games/chinchiro/slotSession";
import {
  createInitialLocalTableE2eRngClaimer,
  isPresentationFrequencyE2eFlow,
  PRESENTATION_FREQUENCY_E2E_FLOW,
} from "@/features/games/chinchiro/renderers/slot/e2eSlotRng";

function runSeededSpin(rng: (() => number) | undefined, presentationFrequency: "none" | "high") {
  const config: SlotSpinConfig = {
    allowVita: true,
    vitaTriggerRate: 0.2,
    presentationFrequency,
  };
  const start = transitionSlotSpin(
    createInitialSlotSpinState(),
    { type: "SPIN_START" },
    config,
    rng,
  );
  let state = start.state;
  const cues = [...start.emittedCues];
  for (const reelIndex of [0, 1, 2] as const) {
    const step = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex }, config);
    state = step.state;
    cues.push(...step.emittedCues);
  }
  return { state, cues };
}

describe("e2eSlotRng", () => {
  it("本番モード(isDev=false)では専用フロー識別子でも常に無効となる", () => {
    const claim = createInitialLocalTableE2eRngClaimer({
      getRawFlow: () => PRESENTATION_FREQUENCY_E2E_FLOW,
      getIsDev: () => false,
    });
    expect(isPresentationFrequencyE2eFlow(PRESENTATION_FREQUENCY_E2E_FLOW, false)).toBe(false);
    expect(claim("local-session-1")).toBeUndefined();
  });

  it("任意シード文字列や未指定・別フロー名を受理せず通常はundefinedを返す", () => {
    for (const invalid of [undefined, "", "99", "110", "0", "smoke", "presentation-frequency-2"]) {
      const claim = createInitialLocalTableE2eRngClaimer({
        getRawFlow: () => invalid,
        getIsDev: () => true,
      });
      expect(isPresentationFrequencyE2eFlow(invalid, true)).toBe(false);
      expect(claim("local-session-1")).toBeUndefined();
    }
  });

  it("初回ローカル卓1セッションのみ有効化し、2卓目以降や別セッションへ持ち越さない", () => {
    const claim = createInitialLocalTableE2eRngClaimer({
      getRawFlow: () => PRESENTATION_FREQUENCY_E2E_FLOW,
      getIsDev: () => true,
    });

    expect(claim(undefined)).toBeUndefined();
    expect(claim("")).toBeUndefined();

    const firstTableRng = claim("local-session-1");
    expect(firstTableRng).toBeDefined();
    expect(claim("local-session-1")).toBe(firstTableRng);

    expect(claim("local-session-2")).toBeUndefined();
    expect(claim("local-session-3")).toBeUndefined();
  });

  it("専用フローRNGで演出なし3スピン(演出0回)後に出現大2スピンでカットイン観測と完走を再現できる", () => {
    const claim = createInitialLocalTableE2eRngClaimer({
      getRawFlow: () => PRESENTATION_FREQUENCY_E2E_FLOW,
      getIsDev: () => true,
    });
    const rng = claim("local-session-1");
    expect(rng).toBeDefined();

    for (let spin = 0; spin < 3; spin += 1) {
      const { state, cues } = runSeededSpin(rng, "none");
      expect(state.phase).toBe("completed");
      expect(cues.some((cue) => cue.type === "CUT_IN" || cue.type === "FREEZE")).toBe(false);
    }

    let highSpins = 0;
    let highSawCutin = false;
    let highDone = false;
    for (let spin = 0; spin < 6 && !highDone; spin += 1) {
      const { state, cues } = runSeededSpin(rng, "high");
      expect(state.phase).toBe("completed");
      highSawCutin = highSawCutin || cues.some((cue) => cue.type === "CUT_IN");
      highSpins += 1;
      highDone = (highSawCutin && highSpins >= 2) || highSpins >= 6;
    }

    expect(highSpins).toBe(2);
    expect(highSawCutin).toBe(true);
    expect(highDone).toBe(true);
  });
});
