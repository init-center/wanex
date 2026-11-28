export type Rgb = readonly [number, number, number];
export type TreeQrSeason = "spring" | "summer" | "autumn" | "winter";

export interface TreeQrPalette {
  readonly id: string;
  readonly season: TreeQrSeason;
  /** Numeric shader index: 0 = spring, 1 = summer, 2 = autumn, 3 = winter. */
  readonly seasonIndex: 0 | 1 | 2 | 3;
  /** Optional floral tint [r, g, b, strength]; strength = 0 keeps natural seasonal colors. */
  readonly customTint: readonly [number, number, number, number];
  /** 0 = clear sky, 1 = slanted rain streaks + wet ground ripples. */
  readonly rainMode: number;
  /** Calibrated high-contrast flat-2D QR dark colors (WCAG >= 4.5:1 against flatLightStone). */
  readonly flatDarkCanopy: Rgb;
  readonly flatDarkGrass: Rgb;
  readonly flatLightStone: Rgb;
}

const FLAT_STONE_WHITE: Rgb = [0.984, 0.980, 0.972];

/**
 * 10 curated seasonal ecological themes (7 spring floral hues + summer butterflies +
 * autumn rain maple + winter snow-capped pine). Every theme guarantees >= 4.5:1 flat-2D
 * QR scannable contrast while rendering vibrant, airy sRGB botanical 3D scenes.
 */
export const TREE_QR_PALETTES: readonly TreeQrPalette[] = [
  {
    id: "spring-sakura",
    season: "spring",
    seasonIndex: 0,
    customTint: [0, 0, 0, 0],
    rainMode: 0,
    flatDarkCanopy: [0.58, 0.14, 0.28],
    flatDarkGrass: [0.14, 0.42, 0.08],
    flatLightStone: FLAT_STONE_WHITE,
  },
  {
    id: "spring-cerulean",
    season: "spring",
    seasonIndex: 0,
    customTint: [0.24, 0.58, 0.96, 0.88],
    rainMode: 0,
    flatDarkCanopy: [0.08, 0.37, 0.68],
    flatDarkGrass: [0.14, 0.42, 0.08],
    flatLightStone: FLAT_STONE_WHITE,
  },
  {
    id: "spring-jade",
    season: "spring",
    seasonIndex: 0,
    customTint: [0.15, 0.80, 0.68, 0.90],
    rainMode: 0,
    flatDarkCanopy: [0.05, 0.42, 0.36],
    flatDarkGrass: [0.14, 0.42, 0.08],
    flatLightStone: FLAT_STONE_WHITE,
  },
  {
    id: "spring-wisteria",
    season: "spring",
    seasonIndex: 0,
    customTint: [0.60, 0.34, 0.88, 0.88],
    rainMode: 0,
    flatDarkCanopy: [0.33, 0.18, 0.62],
    flatDarkGrass: [0.14, 0.42, 0.08],
    flatLightStone: FLAT_STONE_WHITE,
  },
  {
    id: "spring-coral",
    season: "spring",
    seasonIndex: 0,
    customTint: [0.95, 0.26, 0.24, 0.86],
    rainMode: 0,
    flatDarkCanopy: [0.60, 0.14, 0.12],
    flatDarkGrass: [0.14, 0.42, 0.08],
    flatLightStone: FLAT_STONE_WHITE,
  },
  {
    id: "spring-gold",
    season: "spring",
    seasonIndex: 0,
    customTint: [0.96, 0.70, 0.08, 0.88],
    rainMode: 0,
    flatDarkCanopy: [0.54, 0.32, 0.02],
    flatDarkGrass: [0.14, 0.42, 0.08],
    flatLightStone: FLAT_STONE_WHITE,
  },
  {
    id: "spring-snow",
    season: "spring",
    seasonIndex: 0,
    customTint: [0.89, 0.92, 0.95, 0.85],
    rainMode: 0,
    flatDarkCanopy: [0.22, 0.32, 0.42],
    flatDarkGrass: [0.14, 0.42, 0.08],
    flatLightStone: FLAT_STONE_WHITE,
  },
  {
    id: "summer-emerald",
    season: "summer",
    seasonIndex: 1,
    customTint: [0, 0, 0, 0],
    rainMode: 0,
    flatDarkCanopy: [0.06, 0.38, 0.09],
    flatDarkGrass: [0.10, 0.38, 0.06],
    flatLightStone: FLAT_STONE_WHITE,
  },
  {
    id: "autumn-maple",
    season: "autumn",
    seasonIndex: 2,
    customTint: [0, 0, 0, 0],
    rainMode: 1,
    flatDarkCanopy: [0.56, 0.16, 0.05],
    flatDarkGrass: [0.42, 0.24, 0.06],
    flatLightStone: FLAT_STONE_WHITE,
  },
  {
    id: "winter-pine",
    season: "winter",
    seasonIndex: 3,
    customTint: [0, 0, 0, 0],
    rainMode: 0,
    flatDarkCanopy: [0.09, 0.31, 0.28],
    flatDarkGrass: [0.26, 0.30, 0.34],
    flatLightStone: FLAT_STONE_WHITE,
  },
];

const SEASON_WEIGHTS: readonly (readonly [TreeQrSeason, number])[] = [
  ["spring", 0.40],
  ["summer", 0.20],
  ["autumn", 0.20],
  ["winter", 0.20],
];

let lastPaletteId: string | undefined;

/**
 * Two-stage weighted random selector: picks a balanced season first (40% spring,
 * 20% summer, 20% autumn, 20% winter) so summer butterflies, autumn rain, and winter
 * snow appear frequently alongside all 7 spring floral hues — never repeating back-to-back.
 */
export function pickRandomTreePalette(random: () => number = Math.random): TreeQrPalette {
  const clampRand = () => Math.max(0, Math.min(0.999999, random()));
  const rSeason = clampRand();
  let acc = 0;
  let chosenSeason: TreeQrSeason = "spring";
  for (const [season, weight] of SEASON_WEIGHTS) {
    acc += weight;
    if (rSeason < acc) {
      chosenSeason = season;
      break;
    }
  }

  let pool = TREE_QR_PALETTES.filter(
    (item) => item.season === chosenSeason && item.id !== lastPaletteId,
  );
  if (pool.length === 0) {
    pool = TREE_QR_PALETTES.filter((item) => item.id !== lastPaletteId);
  }
  if (pool.length === 0) {
    pool = [...TREE_QR_PALETTES];
  }

  const idx = Math.floor(clampRand() * pool.length);
  const chosen = pool[idx] ?? TREE_QR_PALETTES[0]!;
  lastPaletteId = chosen.id;
  return chosen;
}

export function relativeLuminance([r, g, b]: Rgb): number {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}
