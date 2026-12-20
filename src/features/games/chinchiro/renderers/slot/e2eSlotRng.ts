import type { Rng } from "@/domain/games/chinchiro/probability";

export const PRESENTATION_FREQUENCY_E2E_FLOW = "presentation-frequency";

const PRESENTATION_FREQUENCY_E2E_SEED = 99;

function createSeededSlotRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function isPresentationFrequencyE2eFlow(
  raw: string | undefined,
  isDev: boolean = typeof __DEV__ !== "undefined" && __DEV__,
): boolean {
  if (!isDev) return false;
  return raw === PRESENTATION_FREQUENCY_E2E_FLOW;
}

export function createInitialLocalTableE2eRngClaimer(options?: {
  readonly getRawFlow?: () => string | undefined;
  readonly getIsDev?: () => boolean;
}) {
  let claimed: { readonly sessionId: string; readonly rng: Rng } | null = null;
  const getRawFlow = options?.getRawFlow ?? (() => process.env.EXPO_PUBLIC_E2E_FLOW);
  const getIsDev = options?.getIsDev ?? (() => typeof __DEV__ !== "undefined" && __DEV__);

  return (sessionId: string | undefined): Rng | undefined => {
    if (!sessionId || !isPresentationFrequencyE2eFlow(getRawFlow(), getIsDev())) {
      return undefined;
    }
    if (claimed === null) {
      claimed = {
        sessionId,
        rng: createSeededSlotRng(PRESENTATION_FREQUENCY_E2E_SEED),
      };
      return claimed.rng;
    }
    return claimed.sessionId === sessionId ? claimed.rng : undefined;
  };
}

export const claimInitialLocalTableE2eRng = createInitialLocalTableE2eRngClaimer();
