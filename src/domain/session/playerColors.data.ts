export type ParticipantRole = "parent" | "child";

type PlayerColorId = "red" | "blue" | "yellow" | "purple" | "green" | "cyan" | "orange" | "pink";

export interface PlayerGemPalette {
  readonly highlight: string;
  readonly main: string;
  readonly deep: string;
  readonly edge: string;
  readonly glow: string;
  readonly isLightSurface: boolean;
}

export interface PlayerColorToken {
  readonly id: PlayerColorId;
  readonly solid: string;
  readonly gem: PlayerGemPalette;
  readonly border: string;
  readonly onSolid: string;
  readonly onSolidMuted: string;
  readonly onSolidDim: string;
  readonly badgeBg: string;
  readonly badgeBorder: string;
}

export const PLAYER_COLOR_PALETTE: readonly [PlayerColorToken, ...PlayerColorToken[]] = [
  {
    id: "red",
    solid: "#C81E2B",
    gem: {
      highlight: "#D11D32",
      main: "#AE1225",
      deep: "#580614",
      edge: "#FF859D",
      glow: "#FF2E56",
      isLightSurface: false,
    },
    border: "rgba(255, 214, 218, 0.72)",
    onSolid: "#FFFFFF",
    onSolidMuted: "rgba(255, 255, 255, 0.94)",
    onSolidDim: "rgba(255, 255, 255, 0.52)",
    badgeBg: "rgba(24, 3, 10, 0.36)",
    badgeBorder: "rgba(255, 255, 255, 0.56)",
  },
  {
    id: "blue",
    solid: "#1D4ED8",
    gem: {
      highlight: "#2563EB",
      main: "#1943B8",
      deep: "#091B57",
      edge: "#8CC4FF",
      glow: "#3B82F6",
      isLightSurface: false,
    },
    border: "rgba(210, 228, 255, 0.72)",
    onSolid: "#FFFFFF",
    onSolidMuted: "rgba(255, 255, 255, 0.94)",
    onSolidDim: "rgba(255, 255, 255, 0.52)",
    badgeBg: "rgba(6, 12, 36, 0.36)",
    badgeBorder: "rgba(255, 255, 255, 0.56)",
  },
  {
    id: "yellow",
    solid: "#F5C518",
    gem: {
      highlight: "#FFE46B",
      main: "#F2BC1B",
      deep: "#C2870A",
      edge: "#FFF2B2",
      glow: "#FACC15",
      isLightSurface: true,
    },
    border: "rgba(29, 18, 6, 0.42)",
    onSolid: "#1D1206",
    onSolidMuted: "rgba(29, 18, 6, 0.88)",
    onSolidDim: "rgba(29, 18, 6, 0.48)",
    badgeBg: "rgba(255, 255, 255, 0.42)",
    badgeBorder: "rgba(29, 18, 6, 0.42)",
  },
  {
    id: "purple",
    solid: "#7E22CE",
    gem: {
      highlight: "#9333EA",
      main: "#721BBE",
      deep: "#34085E",
      edge: "#DFB5FF",
      glow: "#A855F7",
      isLightSurface: false,
    },
    border: "rgba(235, 214, 255, 0.72)",
    onSolid: "#FFFFFF",
    onSolidMuted: "rgba(255, 255, 255, 0.94)",
    onSolidDim: "rgba(255, 255, 255, 0.52)",
    badgeBg: "rgba(18, 4, 34, 0.36)",
    badgeBorder: "rgba(255, 255, 255, 0.56)",
  },
  {
    id: "green",
    solid: "#0A7C4A",
    gem: {
      highlight: "#0A824D",
      main: "#07633B",
      deep: "#022F1C",
      edge: "#7BF0B8",
      glow: "#10B981",
      isLightSurface: false,
    },
    border: "rgba(196, 255, 226, 0.72)",
    onSolid: "#FFFFFF",
    onSolidMuted: "rgba(255, 255, 255, 0.94)",
    onSolidDim: "rgba(255, 255, 255, 0.52)",
    badgeBg: "rgba(2, 22, 14, 0.36)",
    badgeBorder: "rgba(255, 255, 255, 0.56)",
  },
  {
    id: "cyan",
    solid: "#22D3EE",
    gem: {
      highlight: "#6CEBFA",
      main: "#1BC5E0",
      deep: "#15A2BC",
      edge: "#C4FAFF",
      glow: "#22D3EE",
      isLightSurface: true,
    },
    border: "rgba(4, 28, 36, 0.42)",
    onSolid: "#041C24",
    onSolidMuted: "rgba(4, 28, 36, 0.90)",
    onSolidDim: "rgba(4, 28, 36, 0.48)",
    badgeBg: "rgba(255, 255, 255, 0.40)",
    badgeBorder: "rgba(4, 28, 36, 0.40)",
  },
  {
    id: "orange",
    solid: "#FB923C",
    gem: {
      highlight: "#FDB572",
      main: "#F2832C",
      deep: "#DA701D",
      edge: "#FFD9B3",
      glow: "#FB923C",
      isLightSurface: true,
    },
    border: "rgba(31, 14, 3, 0.42)",
    onSolid: "#1F0E03",
    onSolidMuted: "rgba(31, 14, 3, 0.90)",
    onSolidDim: "rgba(31, 14, 3, 0.48)",
    badgeBg: "rgba(255, 255, 255, 0.40)",
    badgeBorder: "rgba(31, 14, 3, 0.40)",
  },
  {
    id: "pink",
    solid: "#BE185D",
    gem: {
      highlight: "#CC1C66",
      main: "#A61250",
      deep: "#520527",
      edge: "#FFA8CE",
      glow: "#EC4899",
      isLightSurface: false,
    },
    border: "rgba(255, 212, 232, 0.72)",
    onSolid: "#FFFFFF",
    onSolidMuted: "rgba(255, 255, 255, 0.94)",
    onSolidDim: "rgba(255, 255, 255, 0.52)",
    badgeBg: "rgba(26, 4, 14, 0.36)",
    badgeBorder: "rgba(255, 255, 255, 0.56)",
  },
];

export const PARENT_GOLD_DECORATION = {
  roleLabel: "親",
  outerBorder: "#F6D395",
  hairlineColor: "rgba(255, 240, 188, 0.88)",
  grooveBg: "#261405",
  glowColor: "#F6D395",
  barGradientStops: ["#8A5A10", "#FFF6CE", "#F3C865", "#C2841C", "#FFE99E", "#F3C865", "#8A5A10"],
  badgeGradientStops: ["#FFF6D1", "#F5CB67", "#C88B22", "#FFE9A3"],
  badgeBg: "#F3C865",
  badgeText: "#1D1206",
} as const;

export const SPECTATING_ROSTER_CARD = {
  backgroundColor: "#1D1A24",
  nameColor: "#F3F4F6",
  borderStyle: "dashed",
  opacity: 1,
} as const;
