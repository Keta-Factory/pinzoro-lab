import { BANNER_STACK_DOUBLE_RATE } from "@/domain/games/chinchiro/cutinRoute.data";

export const PRESENTATION_FREQUENCY_VALUES = ["high", "normal", "none"] as const;

export type PresentationFrequency = (typeof PRESENTATION_FREQUENCY_VALUES)[number];

export const DEFAULT_PRESENTATION_FREQUENCY: PresentationFrequency = "normal";

export interface PresentationFrequencyOption {
  readonly id: PresentationFrequency;
  readonly label: string;
  readonly shortDescription: string;
}

export const PRESENTATION_FREQUENCY_OPTIONS: readonly PresentationFrequencyOption[] = [
  {
    id: "high",
    label: "出現大",
    shortDescription: "通常よりカットイン演出が出やすくなります（出目・勝敗確率は不変）",
  },
  {
    id: "normal",
    label: "通常",
    shortDescription: "これまで通りの頻度でカットイン・フリーズ演出が発生します",
  },
  {
    id: "none",
    label: "演出なし",
    shortDescription: "カットイン・フリーズ演出を省き、テンポよく結果を表示します",
  },
];

export const HIGH_FREQUENCY_NONE_RETENTION = 0.2;

export const BANNER_STACK_DOUBLE_RATE_BY_FREQUENCY: Readonly<
  Record<PresentationFrequency, number>
> = {
  high: 0.45,
  normal: BANNER_STACK_DOUBLE_RATE,
  none: 0,
};
