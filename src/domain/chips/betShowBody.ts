import type { ChipColorIndex } from "./betMotion.data";

interface ChipFaceSeed {
  readonly angle: number;
  readonly light: number;
}

export interface RimRollSpec {
  readonly yaw: number;
  readonly side: -1 | 1;
  readonly time: number;
  readonly fall: number;
  readonly travel: number;
  readonly lean: number;
}

export interface ChipBodySpec {
  readonly ids: readonly ChipColorIndex[];
  readonly x: number;
  readonly y: number;
  readonly startX: number;
  readonly startY: number;
  readonly startSec: number;
  readonly durationSec: number;
  readonly rigid: boolean;
  readonly special: "" | "roll" | "spin";
  readonly radius: number;
  readonly order: number;
  readonly hitSec: number;
  readonly height: number;
  readonly stackStep: number;
  readonly speed: number;
  readonly turn: -1 | 1;
  readonly phase: number;
  readonly lean: number;
  readonly hop: number;
  readonly kick: number;
  readonly faces: readonly ChipFaceSeed[];
  readonly rim: RimRollSpec | null;
  readonly spinSpanSec: number;
}

export interface TablePoint {
  readonly x: number;
  readonly y: number;
}

export interface BuildUnitInput {
  readonly chipIds: readonly ChipColorIndex[];
  readonly x: number;
  readonly y: number;
  readonly startX: number;
  readonly startY: number;
  readonly startSec: number;
  readonly durationSec: number;
  readonly rigid: boolean;
  readonly special: "" | "roll" | "spin";
  readonly radius: number;
  readonly stackStep: number;
  readonly order: number;
  readonly side: -1 | 1;
  readonly rng: () => number;
}

export const TAU = Math.PI * 2;
export const TABLE_LIMIT_Y = 104;

export function randomBetween(minValue: number, maxValue: number, rng: () => number): number {
  return minValue + (maxValue - minValue) * rng();
}

export function pickRandom<T>(items: readonly T[], rng: () => number): T {
  const index = Math.min(items.length - 1, Math.floor(rng() * items.length));
  const selected = items[index];
  if (selected === undefined) {
    throw new Error("選択肢が空です");
  }
  return selected;
}

export function shuffleInPlace<T>(items: T[], rng: () => number): T[] {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(randomBetween(0, index + 1, rng));
    const currentItem = items[index];
    const swapItem = items[swapIndex];
    if (currentItem !== undefined && swapItem !== undefined) {
      items[index] = swapItem;
      items[swapIndex] = currentItem;
    }
  }
  return items;
}

export function generateTableSites(
  count: number,
  minX: number,
  maxX: number,
  limitY: number,
  chipRadius: number,
  rng: () => number,
): TablePoint[] {
  for (let pass = 0; pass < 25; pass += 1) {
    const placed: TablePoint[] = [];
    for (let attempt = 0; attempt < 110 && placed.length < count; attempt += 1) {
      const candidateX = randomBetween(minX, maxX, rng);
      const candidateY = randomBetween(-limitY, limitY, rng);
      const isSpaced = placed.every(
        (point) => Math.hypot(point.x - candidateX, point.y - candidateY) >= 2.03 * chipRadius,
      );
      if (isSpaced) {
        placed.push({ x: candidateX, y: candidateY });
      }
    }
    if (placed.length === count) {
      return placed;
    }
  }

  const columns = Math.ceil(count / 2);
  return Array.from({ length: count }, (_, index) => ({
    x: (minX + maxX) * 0.5 + (Math.floor(index / 2) - (columns - 1) / 2) * 2.06 * chipRadius,
    y: (index % 2 === 1 ? 1 : -1) * chipRadius * 1.07,
  }));
}

export function buildChipBody(input: BuildUnitInput): ChipBodySpec {
  const { rng, rigid, special, radius, x, y, startSec, durationSec, side } = input;
  const height = randomBetween(31, 64, rng);
  const speed = randomBetween(0.82, 1.14, rng);
  const faces: ChipFaceSeed[] = input.chipIds.map(() => ({
    angle: randomBetween(-0.49, 0.49, rng),
    light: randomBetween(-0.78, 0.78, rng),
  }));

  let hitSec = startSec + durationSec;
  let rim: RimRollSpec | null = null;
  let spinSpanSec = 0;

  if (special === "roll") {
    const yaw = -side * randomBetween(0.91, 1.06, rng);
    const time = randomBetween(0.37, 0.53, rng);
    const fall = randomBetween(0.16, 0.215, rng);
    const travel = Math.min(
      3.35 * radius,
      (107 - y - radius * Math.cos(yaw)) / Math.abs(Math.sin(yaw)),
    );
    rim = { yaw, side, time, fall, travel, lean: randomBetween(0, TAU, rng) };
    hitSec += time + fall;
  } else if (special === "spin") {
    spinSpanSec = randomBetween(0.51, 0.74, rng);
    hitSec += spinSpanSec;
  }

  return {
    ids: [...input.chipIds],
    x,
    y,
    startX: input.startX,
    startY: input.startY,
    startSec,
    durationSec,
    rigid,
    special,
    radius,
    order: input.order,
    hitSec,
    height,
    stackStep: input.stackStep,
    speed,
    turn: pickRandom([-1, 1] as const, rng),
    phase: randomBetween(0, TAU, rng),
    lean: rigid ? 0 : randomBetween(0.075, 0.27, rng),
    hop: rigid ? randomBetween(0.5, 1.35, rng) : radius * randomBetween(0.035, 0.075, rng),
    kick: rigid ? 0 : randomBetween(0.2, 1.42, rng),
    faces,
    rim,
    spinSpanSec,
  };
}
