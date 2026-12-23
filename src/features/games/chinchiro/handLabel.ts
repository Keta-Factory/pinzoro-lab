import type { ChinchiroHand } from "@/domain/games/chinchiro/rules";

export function formatHandLabel(hand: ChinchiroHand): string {
  switch (hand.kind) {
    case "PINZORO":
      return "ピンゾロ（5倍）";
    case "ARASHI":
      return `${hand.value}のアラシ（3倍）`;
    case "SHIGORO":
      return "シゴロ（2倍）";
    case "POINT":
      return `${hand.value}の目`;
    case "MENASHI":
      return "目なし";
    case "HIFUMI":
      return "ヒフミ（2倍払い）";
  }
}

export function formatCasualHandLabel(hand: ChinchiroHand): string {
  switch (hand.kind) {
    case "PINZORO":
      return "ピンゾロ";
    case "ARASHI":
      return `${hand.value}のアラシ`;
    case "SHIGORO":
      return "シゴロ";
    case "POINT":
      return `${hand.value}の目`;
    case "MENASHI":
      return "目なし";
    case "HIFUMI":
      return "ヒフミ";
  }
}

export function getHandAccentColor(hand: ChinchiroHand): string {
  switch (hand.kind) {
    case "PINZORO":
      return "#FACC15";
    case "ARASHI":
      return "#F59E0B";
    case "SHIGORO":
      return "#38BDF8";
    case "POINT":
      return "#34D399";
    case "MENASHI":
      return "#9CA3AF";
    case "HIFUMI":
      return "#F87171";
  }
}
