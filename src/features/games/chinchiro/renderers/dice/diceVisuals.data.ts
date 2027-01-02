import type { DicePose, SpillDirection } from "@/domain/games/chinchiro/diceMotion";

export interface DiceStagePalette {
  readonly backdropStops: readonly [string, string, string];
  readonly tableStops: readonly [string, string, string];
  readonly tableInnerBorder: string;
  readonly bowlRimOuterStops: readonly [string, string, string, string];
  readonly bowlInnerStops: readonly [string, string, string, string];
  readonly bowlFloorRing: string;
  readonly bowlBandVermilion: string;
  readonly bowlBandIndigo: string;
  readonly bowlRimGold: string;
  readonly bowlRimHighlight: string;
  readonly shonbenAccent: string;
  readonly shonbenGlow: string;
  readonly goldAccent: string;
}

export const DICE_STAGE_PALETTE: DiceStagePalette = {
  backdropStops: ["#310815", "#18040b", "#090205"],
  tableStops: ["#431924", "#280d15", "#13050a"],
  tableInnerBorder: "#6a3340",
  bowlRimOuterStops: ["#fffef9", "#f2e7d3", "#d8c5a7", "#b59f7e"],
  bowlInnerStops: ["#fffdf6", "#f4ebda", "#dfd0b6", "#b69f7f"],
  bowlFloorRing: "#203a5e",
  bowlBandVermilion: "#c4243b",
  bowlBandIndigo: "#203a5e",
  bowlRimGold: "#e7ba66",
  bowlRimHighlight: "#fff4cc",
  shonbenAccent: "#ff4d6d",
  shonbenGlow: "#ff2a55",
  goldAccent: "#f6d395",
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
