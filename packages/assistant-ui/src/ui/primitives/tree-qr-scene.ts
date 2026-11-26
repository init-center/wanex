import type { QrMatrix } from "./qr-svg.js";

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

/**
 * Shared instanced scene buffers consumed identically by both WebGPU and WebGL2 renderers.
 * Coordinate space: QR courtyard spans X ∈ [-0.5, 0.5], Z ∈ [-0.5, 0.5], courtyard top at Y = 0.
 */
export interface TreeQrScene {
  readonly gridSize: number;
  readonly seed: number;
  /** Normalized bark variation seed in [0, 1]. */
  readonly trunkSeed: number;
  /** 4 floats per ground/QR tile: [col, row, kind (0=light, 1=canopyDark, 2=grassDark), shadeSeed] */
  readonly blocks: Float32Array;
  readonly blockCount: number;
  /** 12 floats per tapered 8-sided branch segment: [x0, y0, z0, r0, x1, y1, z1, r1, depth, seed, 0, 0] */
  readonly branches: Float32Array;
  readonly branchCount: number;
  /** 4 floats per 3D curved blossom/leaf/ground-petal: [x, y, z, packedSeed (0..1 = flower, 1..2 = leaf)] */
  readonly flowers: Float32Array;
  readonly flowerCount: number;
  /** 4 floats per drifting aerial petal/leaf/snowflake: [x, y, z, seed] */
  readonly fallingPetals: Float32Array;
  readonly fallingPetalCount: number;
  /** 4 floats per grass/wildflower blade: [x, z, seed, height] */
  readonly grass: Float32Array;
  readonly grassCount: number;
  /** 4 floats per rain streak: [x, z, phase, seed] */
  readonly rain: Float32Array;
  readonly rainCount: number;
  /** 4 floats per fluttering summer butterfly: [orbitRadius, orbitSpeed, heightY, seed] */
  readonly butterflies: Float32Array;
  readonly butterflyCount: number;
}

interface BranchTip {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
}

function hash01(a: number, b: number, c: number, seed: number): number {
  const raw = Math.sin(a * 127.1 + b * 311.7 + c * 74.7 + seed * 19.19) * 43758.5453;
  return raw - Math.floor(raw);
}

export function buildTreeQrScene(matrix: QrMatrix, seed = 1): TreeQrScene {
  const gridSize = matrix.size;
  const half = gridSize * 0.5;
  const canopyRadiusCells = gridSize * 0.455;
  const canopyRadiusCellsSq = canopyRadiusCells * canopyRadiusCells;
  const cellSize = 1 / gridSize;
  const canopyRadius = 0.455;

  // 1. Courtyard & QR tiles (exact 1:1 parity with every module of `matrix`)
  const blockCount = gridSize * gridSize;
  const blocks = new Float32Array(blockCount * 4);
  let darkCount = 0;
  let edgeCount = 0;
  let bi = 0;
  for (let row = 0; row < gridSize; row += 1) {
    const line = matrix.modules[row]!;
    for (let col = 0; col < gridSize; col += 1) {
      const dark = line[col] === 1;
      if (dark) darkCount += 1;
      if (col > 0 && (line[col - 1] === 1) !== dark) edgeCount += 1;
      if (row > 0 && (matrix.modules[row - 1]![col] === 1) !== dark) edgeCount += 1;

      const dx = col + 0.5 - half;
      const dz = row + 0.5 - half;
      const distSq = dx * dx + dz * dz;
      const kind = !dark ? 0 : distSq < canopyRadiusCellsSq ? 1 : 2;
      blocks[bi++] = col;
      blocks[bi++] = row;
      blocks[bi++] = kind;
      blocks[bi++] = hash01(col, row, 1, seed);
    }
  }

  const density = darkCount / Math.max(1, blockCount);
  const edgeRatio = edgeCount / Math.max(1, gridSize * 2 * (gridSize - 1));
  const trunkSeed = hash01(seed, 17, 31, seed);

  // 2. Curved trunk + 4–5 level organic radiating branches (with graceful exposed lateral limbs)
  const branchFloats: number[] = [];
  const tips: BranchTip[] = [];
  const MAX_BRANCHES = 440;
  let branchCount = 0;

  const pushBranch = (
    x0: number,
    y0: number,
    z0: number,
    r0: number,
    x1: number,
    y1: number,
    z1: number,
    r1: number,
    depth: number,
    bSeed: number,
  ) => {
    if (branchCount >= MAX_BRANCHES) return;
    branchFloats.push(x0, y0, z0, r0, x1, y1, z1, r1, depth, bSeed, 0, 0);
    branchCount += 1;
  };

  const trunkHeight = 0.34 + density * 0.06;
  const trunkBaseR = 0.032 + density * 0.008;
  const leanX = (hash01(1, 2, 3, seed) - 0.5) * 0.055;
  const leanZ = (hash01(4, 5, 6, seed) - 0.5) * 0.055;

  const trunkAt = (t: number) => ({
    x: leanX * t * t + leanX * 0.32 * Math.sin(t * Math.PI * 1.5),
    y: t * trunkHeight,
    z: leanZ * t * t + leanZ * 0.45 * Math.sin(t * Math.PI * 0.85),
  });

  const trunkSteps = 10;
  for (let i = 0; i < trunkSteps; i += 1) {
    const t0 = i / trunkSteps;
    const t1 = (i + 1) / trunkSteps;
    const p0 = trunkAt(t0);
    const p1 = trunkAt(t1);
    const r0 = trunkBaseR * (1 - t0 * 0.52) * (1 + Math.sin(t0 * Math.PI * 0.8) * 0.08);
    const r1 = trunkBaseR * (1 - t1 * 0.52) * (1 + Math.sin(t1 * Math.PI * 0.8) * 0.08);
    pushBranch(p0.x, p0.y, p0.z, r0, p1.x, p1.y, p1.z, r1, 0, t0 * 0.5);
  }

  const maxY = trunkHeight + canopyRadius * 1.24;
  const minY = trunkHeight * 0.64;
  const maxDepth = edgeRatio > 0.28 ? 5 : 4;
  const branchLengthScale = 0.58 + density * 0.24;

  const clampBranchEnd = (x: number, y: number, z: number) => {
    const cy = Math.max(minY, Math.min(maxY, y));
    const hT = Math.max(0, (cy - trunkHeight) / Math.max(0.1, maxY - trunkHeight));
    const spreadCap = canopyRadius * 0.96 * (1 - hT * hT * 0.42);
    const r = Math.hypot(x, z);
    const s = r > spreadCap ? spreadCap / r : 1;
    return { x: x * s, y: cy, z: z * s };
  };

  const growSubBranches = (
    sx: number,
    sy: number,
    sz: number,
    sr: number,
    ex: number,
    ey: number,
    ez: number,
    er: number,
    dirAngle: number,
    depth: number,
  ) => {
    if (branchCount >= MAX_BRANCHES - 10) return;
    pushBranch(sx, sy, sz, sr, ex, ey, ez, er, depth, hash01(branchCount, depth, 400, seed));
    const forks = 1 + Math.floor(hash01(branchCount, depth, 500, seed) * 2.2);
    for (let f = 0; f < forks && branchCount < MAX_BRANCHES - 5; f += 1) {
      const ang = dirAngle + (hash01(branchCount, f, 600, seed) - 0.5) * 2.1;
      const len = canopyRadius * (0.16 + hash01(branchCount, f, 700, seed) * 0.19) * branchLengthScale;
      const pitch = 0.12 + hash01(branchCount, f, 750, seed) * 0.44;
      const r0 = er * (0.55 + hash01(branchCount, f, 800, seed) * 0.2);
      const r1 = Math.max(0.0025, r0 * 0.42);
      const end1 = clampBranchEnd(
        ex + Math.cos(ang) * Math.cos(pitch) * len,
        ey + Math.sin(pitch) * len,
        ez + Math.sin(ang) * Math.cos(pitch) * len,
      );
      pushBranch(ex, ey, ez, r0, end1.x, end1.y, end1.z, r1, depth + 1, hash01(branchCount, f, 850, seed));
      tips.push({
        x: end1.x,
        y: end1.y,
        z: end1.z,
        radius: Math.max(0.045, Math.min(0.115, r1 * 18)),
      });

      if (maxDepth >= 4 && branchCount < MAX_BRANCHES - 2) {
        const ang2 = ang + (hash01(branchCount, f, 860, seed) - 0.5) * 2.0;
        const len2 = len * 0.5;
        const pitch2 = 0.08 + hash01(branchCount, f, 870, seed) * 0.36;
        const r2 = Math.max(0.0018, r1 * 0.45);
        const end2 = clampBranchEnd(
          end1.x + Math.cos(ang2) * Math.cos(pitch2) * len2,
          end1.y + Math.sin(pitch2) * len2,
          end1.z + Math.sin(ang2) * Math.cos(pitch2) * len2,
        );
        pushBranch(end1.x, end1.y, end1.z, r1, end2.x, end2.y, end2.z, r2, depth + 2, hash01(branchCount, f, 880, seed));
        tips.push({
          x: end2.x,
          y: end2.y,
          z: end2.z,
          radius: Math.max(0.036, Math.min(0.095, r2 * 15)),
        });
      }
    }
  };

  // Crown leaders rising from trunk apex for a natural peaked pagoda/cherry silhouette
  const crownBase = trunkAt(0.95);
  const leaders = 4;
  for (let i = 0; i < leaders && branchCount < MAX_BRANCHES - 20; i += 1) {
    const ang = (i / leaders) * Math.PI * 2 + hash01(i, 0, 2100, seed) * 0.6;
    const spread = canopyRadius * (0.12 + hash01(i, 0, 2200, seed) * 0.24);
    const steps = 2 + Math.floor(hash01(i, 0, 2400, seed) * 1.4);
    let cx = crownBase.x;
    let cy = crownBase.y;
    let cz = crownBase.z;
    let cr = trunkBaseR * (0.34 + hash01(i, 0, 2300, seed) * 0.12);
    for (let s = 0; s < steps && branchCount < MAX_BRANCHES - 15; s += 1) {
      const f = (s + 1) / steps;
      const nx = crownBase.x + Math.cos(ang) * spread * f + (hash01(i, s, 2500, seed) - 0.5) * 0.02;
      const ny = crownBase.y + (maxY - crownBase.y) * f * (0.72 + hash01(i, s, 2700, seed) * 0.26);
      const nz = crownBase.z + Math.sin(ang) * spread * f + (hash01(i, s, 2600, seed) - 0.5) * 0.02;
      const nr = cr * (0.54 + hash01(i, s, 2800, seed) * 0.1);
      pushBranch(cx, cy, cz, cr, nx, ny, nz, nr, 1, hash01(i, s, 2900, seed));
      cx = nx;
      cy = ny;
      cz = nz;
      cr = nr;
    }
    tips.push({ x: cx, y: cy, z: cz, radius: 0.115 });
    const twigEnd = clampBranchEnd(
      cx + (hash01(i, 0, 3000, seed) - 0.5) * canopyRadius * 0.34,
      cy + canopyRadius * 0.08,
      cz + (hash01(i, 0, 3100, seed) - 0.5) * canopyRadius * 0.34,
    );
    growSubBranches(cx, cy, cz, cr * 0.72, twigEnd.x, twigEnd.y, twigEnd.z, cr * 0.32, ang, 2);
  }

  // Primary lateral limbs (arching gracefully outward; some lower limbs visibly extend through the canopy!)
  const mainBranches = 5 + Math.floor(density * 3);
  for (let i = 0; i < mainBranches && branchCount < MAX_BRANCHES - 15; i += 1) {
    const attachT = 0.68 + hash01(i, 0, 1200, seed) * 0.27;
    const base = trunkAt(attachT);
    const ang = (i / mainBranches) * Math.PI * 2 + (hash01(i, 0, 900, seed) - 0.5) * 0.42;
    const reach = canopyRadius * (0.64 + hash01(i, 0, 1000, seed) * 0.34);
    const endYTarget = trunkHeight * (0.85 + hash01(i, 0, 1050, seed) * 0.30);
    const tx = Math.cos(ang) * reach;
    const tz = Math.sin(ang) * reach;
    let cx = base.x;
    let cy = base.y;
    let cz = base.z;
    let cr = trunkBaseR * (0.42 + hash01(i, 0, 1100, seed) * 0.14);

    for (let s = 0; s < 3 && branchCount < MAX_BRANCHES - 10; s += 1) {
      const f = (s + 1) / 3;
      const arch = Math.sin(f * Math.PI) * canopyRadius * 0.28;
      const nx = base.x + (tx - base.x) * f + (hash01(i, s, 150, seed) - 0.5) * 0.025;
      const ny = base.y + (endYTarget - base.y) * f + arch * (1 - f * 0.65);
      const nz = base.z + (tz - base.z) * f + (hash01(i, s, 250, seed) - 0.5) * 0.025;
      const nr = cr * (0.58 + hash01(i, s, 350, seed) * 0.1);
      pushBranch(cx, cy, cz, cr, nx, ny, nz, nr, 1, hash01(i, s, 400, seed));
      if (s >= 1 && branchCount < MAX_BRANCHES - 10) {
        const subEnd = clampBranchEnd(
          nx + (hash01(i, s, 610, seed) - 0.5) * canopyRadius * 0.42,
          ny + canopyRadius * (0.06 + hash01(i, s, 620, seed) * 0.12),
          nz + (hash01(i, s, 630, seed) - 0.5) * canopyRadius * 0.42,
        );
        growSubBranches(nx, ny, nz, nr * 0.62, subEnd.x, subEnd.y, subEnd.z, nr * 0.26, ang, 2);
      }
      cx = nx;
      cy = ny;
      cz = nz;
      cr = nr;
    }
    tips.push({ x: cx, y: cy, z: cz, radius: 0.095 });
  }

  // 3. 3D Curved Blossoms, Foliage Leaves & Courtyard Fallen Blossoms
  const flowerFloats: number[] = [];
  const MAX_FLOWERS = 5200;
  let flowerCount = 0;
  const pushFlower = (x: number, y: number, z: number, packedSeed: number) => {
    if (flowerCount >= MAX_FLOWERS) return;
    flowerFloats.push(x, y, z, packedSeed);
    flowerCount += 1;
  };

  // Crown apex peak fill for iconic graceful silhouette
  let highestTipY = trunkHeight + 0.25;
  for (const tip of tips) {
    if (tip.y > highestTipY) highestTipY = tip.y;
  }
  const apexFillCount = 160;
  for (let i = 0; i < apexFillCount; i += 1) {
    const a = hash01(i, 0, 5100, seed) * Math.PI * 2;
    const r = canopyRadius * 0.24 * Math.sqrt(hash01(i, 0, 5200, seed));
    const fy = highestTipY - 0.03 + (hash01(i, 0, 5300, seed) - 0.35) * 0.11;
    const isLeaf = hash01(i, 1, 5400, seed) < 0.12 ? 1 : 0;
    pushFlower(
      crownBase.x + Math.cos(a) * r,
      fy,
      crownBase.z + Math.sin(a) * r,
      hash01(i, 0, 5400, seed) * 0.999 + isLeaf,
    );
  }

  // Normalized proportional flower allocation across EVERY branch tip (zero bare sides!)
  const GROUND_PETAL_RESERVE = 104;
  const budgetForTips = Math.max(0, MAX_FLOWERS - flowerCount - GROUND_PETAL_RESERVE);
  const tipWeights = tips.map((tip, ti) => {
    const distCenter = Math.hypot(tip.x, tip.z);
    const centerBoost = 1 + (1 - Math.min(1, distCenter / canopyRadius)) * 0.32;
    return (0.65 + tip.radius * 6.5) * centerBoost * (0.82 + hash01(ti, 3, 790, seed) * 0.36);
  });
  const totalWeight = tipWeights.reduce((acc, w) => acc + w, 0) || 1;

  for (let ti = 0; ti < tips.length && flowerCount < MAX_FLOWERS - GROUND_PETAL_RESERVE; ti += 1) {
    const tip = tips[ti]!;
    const share = Math.max(14, Math.floor((budgetForTips * tipWeights[ti]!) / totalWeight));
    const fringe = Math.min(5, Math.max(2, Math.floor(share * 0.12)));
    const cloudCount = Math.max(10, share - fringe);
    const cloudR = tip.radius * (1.34 + hash01(ti, 4, 795, seed) * 0.40);

    for (let fi = 0; fi < cloudCount && flowerCount < MAX_FLOWERS - GROUND_PETAL_RESERVE; fi += 1) {
      const fSeed = hash01(ti, fi, 800, seed) * 0.999;
      const theta = hash01(ti, fi, 810, seed) * Math.PI * 2;
      const cosPhi = hash01(ti, fi, 820, seed) * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      const rad = cloudR * Math.cbrt(hash01(ti, fi, 830, seed));
      const fx = tip.x + rad * sinPhi * Math.cos(theta) * 1.46;
      const fy = Math.max(minY * 0.85, tip.y + rad * cosPhi * 0.95 + cloudR * 0.06);
      const fz = tip.z + rad * sinPhi * Math.sin(theta) * 1.46;
      const leafFlag = hash01(ti, fi, 840, seed) < 0.14 ? 1 : 0;
      pushFlower(fx, fy, fz, fSeed + leafFlag);
    }

    for (let di = 0; di < fringe && flowerCount < MAX_FLOWERS - GROUND_PETAL_RESERVE; di += 1) {
      const a = hash01(ti, di, 1700, seed) * Math.PI * 2;
      const r = cloudR * 0.54;
      const fx = tip.x + Math.cos(a) * r;
      const fz = tip.z + Math.sin(a) * r;
      const fy = Math.max(minY * 0.70, tip.y - 0.015 - hash01(ti, di, 1900, seed) * 0.065);
      pushFlower(fx, fy, fz, hash01(ti, di, 1600, seed) * 0.999);
    }
  }

  // Delicate 3D fallen blossoms/leaves resting naturally on the stone courtyard beneath the tree
  for (let gi = 0; gi < GROUND_PETAL_RESERVE && flowerCount < MAX_FLOWERS; gi += 1) {
    const a = hash01(gi, 0, 4000, seed) * Math.PI * 2;
    const t = hash01(gi, 0, 4100, seed);
    const r = canopyRadius * (0.08 + t * t * 0.80);
    pushFlower(
      Math.cos(a) * r,
      0.006,
      Math.sin(a) * r,
      hash01(gi, 0, 4200, seed) * 0.999,
    );
  }

  // 4. Drifting aerial falling petals / autumn leaves / winter snowflakes (24 curved 3D meshes)
  const FALLING_COUNT = 24;
  const fallingFloats = new Float32Array(FALLING_COUNT * 4);
  const fallbackTip: BranchTip = { x: 0, y: trunkHeight + 0.24, z: 0, radius: 0.14 };
  for (let i = 0; i < FALLING_COUNT; i += 1) {
    const tip =
      tips.length > 0
        ? tips[Math.floor(hash01(i, 0, 5000, seed) * tips.length) % tips.length]!
        : fallbackTip;
    const ang = hash01(i, 0, 5200, seed) * Math.PI * 2;
    const rad = tip.radius * 1.4 * hash01(i, 0, 5300, seed);
    fallingFloats[i * 4] = tip.x + Math.cos(ang) * rad;
    fallingFloats[i * 4 + 1] = tip.y + 0.02 + hash01(i, 0, 5400, seed) * 0.06;
    fallingFloats[i * 4 + 2] = tip.z + Math.sin(ang) * rad;
    fallingFloats[i * 4 + 3] = hash01(i, 0, 5100, seed);
  }

  // 5. Dense multi-tone wildflower & grass meadow on outer dark QR modules (16–22 blades/cell)
  const grassFloats: number[] = [];
  const MAX_GRASS = 5600;
  let grassCount = 0;
  for (let row = 0; row < gridSize && grassCount < MAX_GRASS; row += 1) {
    const line = matrix.modules[row]!;
    for (let col = 0; col < gridSize && grassCount < MAX_GRASS; col += 1) {
      if (line[col] !== 1) continue;
      const dx = col + 0.5 - half;
      const dz = row + 0.5 - half;
      if (dx * dx + dz * dz < canopyRadiusCellsSq) continue;

      const cx = (col + 0.5) * cellSize - 0.5;
      const cz = (row + 0.5) * cellSize - 0.5;
      const blades = 16 + Math.floor(hash01(col, row, 5100, seed) * 7);
      for (let b = 0; b < blades && grassCount < MAX_GRASS; b += 1) {
        const gSeed = hash01(col, row, 5200 + b, seed);
        const ox = (hash01(col, row, 5300 + b, seed) - 0.5) * cellSize * 0.90;
        const oz = (hash01(col, row, 5400 + b, seed) - 0.5) * cellSize * 0.90;
        const height = cellSize * (0.65 + hash01(col, row, 5500 + b, seed) * 1.45);
        grassFloats.push(cx + ox, cz + oz, gSeed, height);
        grassCount += 1;
      }
    }
  }

  // 6. Autumn slanted rain streaks (420 drops spanning the courtyard volume)
  const RAIN_COUNT = 420;
  const rain = new Float32Array(RAIN_COUNT * 4);
  for (let i = 0; i < RAIN_COUNT; i += 1) {
    rain[i * 4] = (hash01(i, 0, 8000, seed) - 0.5) * 1.25;
    rain[i * 4 + 1] = (hash01(i, 0, 8100, seed) - 0.5) * 1.25;
    rain[i * 4 + 2] = hash01(i, 0, 8200, seed);
    rain[i * 4 + 3] = hash01(i, 0, 8300, seed);
  }

  // 7. Summer orbiting 4-color fluttering butterflies (14 butterflies clearly orbiting courtyard & grass)
  const BUTTERFLY_COUNT = 14;
  const butterflies = new Float32Array(BUTTERFLY_COUNT * 4);
  for (let i = 0; i < BUTTERFLY_COUNT; i += 1) {
    const ringT = (i + 0.35 + hash01(i, 0, 9000, seed) * 0.45) / BUTTERFLY_COUNT;
    butterflies[i * 4] = canopyRadius * (0.42 + hash01(i, 1, 9000, seed) * 0.68);
    butterflies[i * 4 + 1] = 0.26 + hash01(i, 0, 9100, seed) * 0.32;
    butterflies[i * 4 + 2] = 0.065 + hash01(i, 0, 9200, seed) * 0.24;
    butterflies[i * 4 + 3] = (ringT + hash01(i, 0, 9300, seed) * 0.08) % 1;
  }

  return {
    gridSize,
    seed,
    trunkSeed,
    blocks,
    blockCount,
    branches: new Float32Array(branchFloats),
    branchCount,
    flowers: new Float32Array(flowerFloats),
    flowerCount,
    fallingPetals: fallingFloats,
    fallingPetalCount: FALLING_COUNT,
    grass: new Float32Array(grassFloats),
    grassCount,
    rain,
    rainCount: RAIN_COUNT,
    butterflies,
    butterflyCount: BUTTERFLY_COUNT,
  };
}
