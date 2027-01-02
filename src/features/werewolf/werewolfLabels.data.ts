import type { WerewolfRole } from "@/domain/games/werewolf/setup";
import type { WerewolfWinner } from "@/domain/games/werewolf/types";

export interface WerewolfRoleMeta {
  readonly label: string;
  readonly teamLabel: string;
  readonly summary: string;
}

export const WEREWOLF_ROLE_META: Readonly<Record<WerewolfRole, WerewolfRoleMeta>> = {
  werewolf: {
    label: "人狼",
    teamLabel: "人狼陣営",
    summary:
      "2日目の夜から人狼以外の生存者を1人襲撃します。人狼の数が残りの人数以上になれば勝利です。",
  },
  seer: {
    label: "占い師",
    teamLabel: "村人陣営",
    summary: "毎晩1人を占い、その相手が人狼かどうかをその場で確認できます。初日の夜から占えます。",
  },
  villager: {
    label: "村人",
    teamLabel: "村人陣営",
    summary: "特別な能力はありません。議論と投票で人狼を見つけ出し、全員追放すれば勝利です。",
  },
};

export const WEREWOLF_WINNER_META: Readonly<
  Record<WerewolfWinner, { readonly title: string; readonly subtitle: string }>
> = {
  villager: {
    title: "村人陣営の勝利",
    subtitle: "すべての人狼を追放しました。",
  },
  werewolf: {
    title: "人狼陣営の勝利",
    subtitle: "人狼の数が残りの人数以上になりました。",
  },
};
