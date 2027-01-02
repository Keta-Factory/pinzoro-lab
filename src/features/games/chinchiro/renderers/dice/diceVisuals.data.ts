import type { DicePose, SpillDirection } from "@/domain/games/chinchiro/diceMotion";

export interface DiceStagePalette {
  readonly backdropStops: readonly [string, string, string];
  readonly arenaStops: readonly [string, string, string];
  readonly tableTopStops: readonly [string, string];
  readonly tableEdgeColor: string;
  readonly bowlOuterStops: readonly [string, string, string, string];
  readonly bowlInnerStops: readonly [string, string, string];
  readonly bowlBandVermilion: string;
  readonly bowlBandIndigo: string;
  readonly bowlRimGold: string;
  readonly bowlRimHighlight: string;
  readonly shonbenAccent: string;
  readonly shonbenGlow: string;
  readonly goldAccent: string;
  readonly goldLight: string;
}

export const DICE_STAGE_PALETTE: DiceStagePalette = {
  backdropStops: ["#310815", "#18040b", "#090205"],
  arenaStops: ["#210a12", "#14060b", "#0b0306"],
  tableTopStops: ["#3b1721", "#1d0a10"],
  tableEdgeColor: "#5c2b36",
  bowlOuterStops: ["#fffcf5", "#efe4cf", "#d6c3a5", "#a99374"],
  bowlInnerStops: ["#c9b99f", "#ebe0cc", "#fffbf2"],
  bowlBandVermilion: "#c4243b",
  bowlBandIndigo: "#203a5e",
  bowlRimGold: "#e7ba66",
  bowlRimHighlight: "#fff4cc",
  shonbenAccent: "#ff4d6d",
  shonbenGlow: "#ff2a55",
  goldAccent: "#f6d395",
  goldLight: "#fff3cc",
};

export interface DiceStageDynamicDrawState {
  readonly dice: readonly [DicePose, DicePose, DicePose];
  readonly bowlShakeX: number;
  readonly rimImpactProgress: number;
  readonly spillArcVisible: boolean;
  readonly spillDirection: SpillDirection;
  readonly isShonbenResult: boolean;
  readonly isPinzoroResult: boolean;
  readonly isRolling: boolean;
}
