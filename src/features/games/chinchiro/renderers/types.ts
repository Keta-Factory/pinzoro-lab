import type { ChinchiroHandRateSetting } from "@/domain/games/chinchiro/gameSettings";
import type { VitaFrequencyPreset } from "@/domain/games/chinchiro/gameSettings.data";
import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { Rng } from "@/domain/games/chinchiro/probability";
import type { ChinchiroHand, DiceRoll } from "@/domain/games/chinchiro/rules";
import type { TurnBannerDescriptor } from "@/domain/games/chinchiro/turnBanner";

export type ChinchiroRollCompleteHandler =
  | ((dice: DiceRoll, attemptKey?: string) => boolean)
  | ((dice: DiceRoll, attemptKey?: string) => void);

export interface AuthoritativeChinchiroRoll {
  readonly rollId: string;
  readonly attemptKey: string;
  readonly dice: DiceRoll;
  readonly hand: ChinchiroHand;
}

export type AuthoritativeRollRequestHandler = (
  attemptKey: string,
) => Promise<AuthoritativeChinchiroRoll | null>;

export type AuthoritativeRollCommitHandler = (
  attemptKey: string,
  rollId: string,
) => Promise<boolean> | boolean;

interface ChinchiroRendererBaseProps {
  readonly disabled: boolean;
  readonly presentationFrequency?: PresentationFrequency;
  readonly rollAttemptKey?: string;
  readonly playerName?: string;
  readonly remainingRolls?: number;
  readonly tableLabel?: string;
  readonly turnBanner?: TurnBannerDescriptor | null;
  readonly turnBannerGuideText?: string;
  readonly turnBannerWaitingForOthers?: boolean;
  readonly turnBannerWaitingGuideText?: string;
  readonly hideMultipliers?: boolean;
  readonly onTurnBannerDismiss?: (turnKey: string) => void;
}

interface LocalChinchiroRendererProps extends ChinchiroRendererBaseProps {
  readonly rollMode?: "local";
  readonly allowVita: boolean;
  readonly vitaTriggerRate: number;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
  readonly vitaFrequency?: VitaFrequencyPreset;
  readonly e2eSpinRng?: Rng;
  readonly onRollComplete: ChinchiroRollCompleteHandler;
}

interface AuthoritativeChinchiroRendererProps extends ChinchiroRendererBaseProps {
  readonly rollMode: "authoritative";
  readonly allowVita: false;
  readonly vitaTriggerRate: 0;
  readonly onRequestRoll: AuthoritativeRollRequestHandler;
  readonly onCommitRoll: AuthoritativeRollCommitHandler;
}

export type ChinchiroRendererProps =
  | LocalChinchiroRendererProps
  | AuthoritativeChinchiroRendererProps;
