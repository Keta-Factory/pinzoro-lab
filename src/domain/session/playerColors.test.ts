import { describe, expect, it } from "vitest";
import {
  resolveParticipantColor,
  resolveParticipantColorById,
  resolvePlayerColorBySeatIndex,
  resolveRosterCardColors,
} from "@/domain/session/playerColors";
import { PARENT_GOLD_DECORATION, PLAYER_COLOR_PALETTE } from "@/domain/session/playerColors.data";

function parseHex(hex: string): readonly [number, number, number] {
  const normalized = hex.replace("#", "");
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function parseColorOn(
  color: string,
  backdrop: readonly [number, number, number],
): readonly [number, number, number] {
  if (color.startsWith("#")) return parseHex(color);
  const match = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(color);
  if (!match) throw new Error(`Unsupported color: ${color}`);
  const alpha = Number(match[4]);
  return [
    Math.round(Number(match[1]) * alpha + backdrop[0] * (1 - alpha)),
    Math.round(Number(match[2]) * alpha + backdrop[1] * (1 - alpha)),
    Math.round(Number(match[3]) * alpha + backdrop[2] * (1 - alpha)),
  ];
}

function compositeWithOpacity(
  fg: readonly [number, number, number],
  bg: readonly [number, number, number],
  opacity: number,
): readonly [number, number, number] {
  return [
    Math.round(fg[0] * opacity + bg[0] * (1 - opacity)),
    Math.round(fg[1] * opacity + bg[1] * (1 - opacity)),
    Math.round(fg[2] * opacity + bg[2] * (1 - opacity)),
  ];
}

function rgbToLuminance(rgb: readonly [number, number, number]): number {
  const channels = rgb.map((value) => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function contrast(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const l1 = rgbToLuminance(a);
  const l2 = rgbToLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("playerColors", () => {
  it("先頭5色を赤・青・黄・紫・緑の順で定義し、6〜8色目も重複しない", () => {
    expect(PLAYER_COLOR_PALETTE).toHaveLength(8);
    expect(PLAYER_COLOR_PALETTE.slice(0, 5).map((token) => token.id)).toEqual([
      "red",
      "blue",
      "yellow",
      "purple",
      "green",
    ]);
    expect(PLAYER_COLOR_PALETTE.slice(5).map((token) => token.id)).toEqual([
      "cyan",
      "orange",
      "pink",
    ]);
    expect(new Set(PLAYER_COLOR_PALETTE.map((token) => token.id)).size).toBe(8);
    expect(new Set(PLAYER_COLOR_PALETTE.map((token) => token.solid)).size).toBe(8);
    expect(PARENT_GOLD_DECORATION.roleLabel).toBe("親");
    expect(PARENT_GOLD_DECORATION.roleLabel).not.toMatch(/[♛●]/);
  });

  it("全8色の solid・gem 各層・onSolidMuted・子バッジと親バッジが WCAG AA (4.5:1) 以上のコントラストを満たす", () => {
    for (const token of PLAYER_COLOR_PALETTE) {
      const solidRgb = parseHex(token.solid);
      const gemHighlightRgb = parseHex(token.gem.highlight);
      const gemMainRgb = parseHex(token.gem.main);
      const gemDeepRgb = parseHex(token.gem.deep);
      const onSolidRgb = parseHex(token.onSolid);
      const mutedOnSolidRgb = parseColorOn(token.onSolidMuted, solidRgb);
      const mutedOnHighlightRgb = parseColorOn(token.onSolidMuted, gemHighlightRgb);
      const mutedOnDeepRgb = parseColorOn(token.onSolidMuted, gemDeepRgb);
      const badgeBgRgb = parseColorOn(token.badgeBg, solidRgb);

      expect(contrast(onSolidRgb, solidRgb), `${token.id} solid`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(onSolidRgb, gemHighlightRgb), `${token.id} highlight`).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrast(onSolidRgb, gemMainRgb), `${token.id} main`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(onSolidRgb, gemDeepRgb), `${token.id} deep`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(mutedOnSolidRgb, solidRgb), `${token.id} muted/solid`).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(
        contrast(mutedOnHighlightRgb, gemHighlightRgb),
        `${token.id} muted/highlight`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(mutedOnDeepRgb, gemDeepRgb), `${token.id} muted/deep`).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrast(onSolidRgb, badgeBgRgb), `${token.id} badgeBg`).toBeGreaterThanOrEqual(4.5);
    }

    const parentBadgeTextRgb = parseHex(PARENT_GOLD_DECORATION.badgeText);
    expect(
      contrast(parentBadgeTextRgb, parseHex(PARENT_GOLD_DECORATION.badgeBg)),
    ).toBeGreaterThanOrEqual(4.5);
    for (const stop of PARENT_GOLD_DECORATION.badgeGradientStops) {
      expect(contrast(parentBadgeTextRgb, parseHex(stop))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("全8色の通常・観戦ロスターカードが cardOpacity 合成後も WCAG AA (4.5:1) 以上を満たす", () => {
    const screenBackdrops = [
      { name: "online", rgb: parseHex("#111827") },
      { name: "local", rgb: parseHex("#160A10") },
    ] as const;

    for (const token of PLAYER_COLOR_PALETTE) {
      for (const isSpectating of [false, true] as const) {
        const card = resolveRosterCardColors(token, {
          isSpectating,
          isParent: !isSpectating && token.id === "red",
        });
        expect(card.cardOpacity).toBe(1);
        expect(card.borderStyle).toBe(isSpectating ? "dashed" : "solid");
        const rawBg = parseHex(card.backgroundColor);
        const rawName = parseHex(card.nameColor);
        for (const backdrop of screenBackdrops) {
          const effectiveBg = compositeWithOpacity(rawBg, backdrop.rgb, card.cardOpacity);
          const effectiveName = compositeWithOpacity(rawName, backdrop.rgb, card.cardOpacity);
          expect(
            contrast(effectiveName, effectiveBg),
            `${token.id} spectating=${String(isSpectating)} backdrop=${backdrop.name}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("resolvePlayerColorBySeatIndex は9人目以降の折り返し・負数・小数・非有限値を安全に解決する", () => {
    expect(resolvePlayerColorBySeatIndex(0).id).toBe("red");
    expect(resolvePlayerColorBySeatIndex(4).id).toBe("green");
    expect(resolvePlayerColorBySeatIndex(7).id).toBe("pink");
    expect(resolvePlayerColorBySeatIndex(8).id).toBe("red");
    expect(resolvePlayerColorBySeatIndex(9).id).toBe("blue");
    expect(resolvePlayerColorBySeatIndex(16).id).toBe("red");
    expect(resolvePlayerColorBySeatIndex(1.9).id).toBe("blue");
    expect(resolvePlayerColorBySeatIndex(-0.5).id).toBe("red");
    expect(resolvePlayerColorBySeatIndex(-1.9).id).toBe("pink");
    expect(resolvePlayerColorBySeatIndex(-1).id).toBe("pink");
    expect(resolvePlayerColorBySeatIndex(-8).id).toBe("red");
    expect(resolvePlayerColorBySeatIndex(-9).id).toBe("pink");
    expect(resolvePlayerColorBySeatIndex(Number.NaN).id).toBe("red");
    expect(resolvePlayerColorBySeatIndex(Number.POSITIVE_INFINITY).id).toBe("red");
    expect(resolvePlayerColorBySeatIndex(Number.NEGATIVE_INFINITY).id).toBe("red");
  });

  it("resolveParticipantColor は有効な seatOrder を優先し、欠損・負数・非整数では fallbackIndex を使う", () => {
    expect(resolveParticipantColor({ seatOrder: 2 }, 0).id).toBe("yellow");
    expect(resolveParticipantColor({ seatOrder: 0 }, 3).id).toBe("red");
    expect(resolveParticipantColor({ seatOrder: 10 }, 1).id).toBe("yellow");
    expect(resolveParticipantColor({}, 3).id).toBe("purple");
    expect(resolveParticipantColor({}, undefined).id).toBe("red");
    expect(resolveParticipantColor({ seatOrder: -1 }, 4).id).toBe("green");
    expect(resolveParticipantColor({ seatOrder: 1.5 }, 5).id).toBe("cyan");
    expect(resolveParticipantColor({ seatOrder: Number.NaN }, 6).id).toBe("orange");
    expect(resolveParticipantColor({ seatOrder: Number.POSITIVE_INFINITY }, 7).id).toBe("pink");
    expect(resolveParticipantColor({ seatOrder: -1 }, -1).id).toBe("pink");
    expect(resolveParticipantColor({ seatOrder: -1 }, Number.NaN).id).toBe("red");
    expect(resolveParticipantColor({ seatOrder: -1 }, Number.POSITIVE_INFINITY).id).toBe("red");
    expect(resolveParticipantColor({ seatOrder: -1 }, 8).id).toBe("red");
    expect(resolveParticipantColor({ seatOrder: -1 }, 9).id).toBe("blue");
  });

  it("resolveParticipantColorById は配列順が変わっても seatOrder ベースで同じ色を返し、未一致・nullish・空配列には null を返す", () => {
    const initialOrder = [
      { id: "p-a", seatOrder: 0 },
      { id: "p-b", seatOrder: 1 },
      { id: "p-c", seatOrder: 2 },
    ];
    const reordered = [
      { id: "p-c", seatOrder: 2 },
      { id: "p-a", seatOrder: 0 },
      { id: "p-b", seatOrder: 1 },
    ];

    expect(resolveParticipantColorById(initialOrder, "p-a")?.id).toBe("red");
    expect(resolveParticipantColorById(reordered, "p-a")?.id).toBe("red");
    expect(resolveParticipantColorById(initialOrder, "p-b")?.id).toBe("blue");
    expect(resolveParticipantColorById(reordered, "p-b")?.id).toBe("blue");
    expect(resolveParticipantColorById(initialOrder, "p-c")?.id).toBe("yellow");
    expect(resolveParticipantColorById(reordered, "p-c")?.id).toBe("yellow");

    const withoutSeatOrder = [{ id: "p-1" }, { id: "p-2" }, { id: "p-3" }];
    expect(resolveParticipantColorById(withoutSeatOrder, "p-2")?.id).toBe("blue");
    expect(resolveParticipantColorById(withoutSeatOrder, "p-3")?.id).toBe("yellow");

    expect(resolveParticipantColorById([], "p1")).toBeNull();
    expect(resolveParticipantColorById(initialOrder, "missing")).toBeNull();
    expect(resolveParticipantColorById(initialOrder, null)).toBeNull();
    expect(resolveParticipantColorById(initialOrder, undefined)).toBeNull();
  });
});
