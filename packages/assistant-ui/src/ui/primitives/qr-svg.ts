/**
 * Deterministic, zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1-14).
 * Supports payloads up to 362 UTF-8 bytes and produces crisp merged SVG path data.
 */

interface QrVersionSpec {
  readonly version: number;
  readonly size: number;
  readonly totalDataCodewords: number;
  readonly ecCodewordsPerBlock: number;
  readonly blocks: readonly { readonly count: number; readonly dataCodewords: number }[];
  readonly alignmentCenters: readonly number[];
}

// ISO/IEC 18004 Table 9 (Error Correction Level M) and Annex E (Alignment patterns).
const QR_VERSIONS_M: readonly QrVersionSpec[] = [
  { version: 1, size: 21, totalDataCodewords: 16, ecCodewordsPerBlock: 10, blocks: [{ count: 1, dataCodewords: 16 }], alignmentCenters: [] },
  { version: 2, size: 25, totalDataCodewords: 28, ecCodewordsPerBlock: 16, blocks: [{ count: 1, dataCodewords: 28 }], alignmentCenters: [6, 18] },
  { version: 3, size: 29, totalDataCodewords: 44, ecCodewordsPerBlock: 26, blocks: [{ count: 1, dataCodewords: 44 }], alignmentCenters: [6, 22] },
  { version: 4, size: 33, totalDataCodewords: 64, ecCodewordsPerBlock: 18, blocks: [{ count: 2, dataCodewords: 32 }], alignmentCenters: [6, 26] },
  { version: 5, size: 37, totalDataCodewords: 86, ecCodewordsPerBlock: 24, blocks: [{ count: 2, dataCodewords: 43 }], alignmentCenters: [6, 30] },
  { version: 6, size: 41, totalDataCodewords: 108, ecCodewordsPerBlock: 16, blocks: [{ count: 4, dataCodewords: 27 }], alignmentCenters: [6, 34] },
  { version: 7, size: 45, totalDataCodewords: 124, ecCodewordsPerBlock: 18, blocks: [{ count: 4, dataCodewords: 31 }], alignmentCenters: [6, 22, 38] },
  { version: 8, size: 49, totalDataCodewords: 154, ecCodewordsPerBlock: 22, blocks: [{ count: 2, dataCodewords: 38 }, { count: 2, dataCodewords: 39 }], alignmentCenters: [6, 24, 42] },
  { version: 9, size: 53, totalDataCodewords: 182, ecCodewordsPerBlock: 22, blocks: [{ count: 3, dataCodewords: 36 }, { count: 2, dataCodewords: 37 }], alignmentCenters: [6, 26, 46] },
  { version: 10, size: 57, totalDataCodewords: 216, ecCodewordsPerBlock: 26, blocks: [{ count: 4, dataCodewords: 43 }, { count: 1, dataCodewords: 44 }], alignmentCenters: [6, 28, 50] },
  { version: 11, size: 61, totalDataCodewords: 254, ecCodewordsPerBlock: 30, blocks: [{ count: 1, dataCodewords: 50 }, { count: 4, dataCodewords: 51 }], alignmentCenters: [6, 30, 54] },
  { version: 12, size: 65, totalDataCodewords: 290, ecCodewordsPerBlock: 22, blocks: [{ count: 6, dataCodewords: 36 }, { count: 2, dataCodewords: 37 }], alignmentCenters: [6, 32, 58] },
  { version: 13, size: 69, totalDataCodewords: 334, ecCodewordsPerBlock: 22, blocks: [{ count: 8, dataCodewords: 37 }, { count: 1, dataCodewords: 38 }], alignmentCenters: [6, 34, 62] },
  { version: 14, size: 73, totalDataCodewords: 365, ecCodewordsPerBlock: 24, blocks: [{ count: 4, dataCodewords: 40 }, { count: 5, dataCodewords: 41 }], alignmentCenters: [6, 26, 46, 66] },
];

export interface QrMatrix {
  readonly version: number;
  readonly size: number;
  readonly modules: readonly Uint8Array[];
}

export interface QrSvgData {
  readonly version: number;
  readonly size: number;
  readonly viewBoxSize: number;
  readonly quietZone: number;
  readonly pathData: string;
}

export interface QrRoundedSvgData {
  readonly version: number;
  readonly size: number;
  readonly viewBoxSize: number;
  readonly quietZone: number;
  readonly finderOuterPath: string;
  readonly finderInnerPath: string;
  readonly dataPath: string;
}

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if ((x & 0x100) !== 0) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

export function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

export function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Uint8Array(gen.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < gen.length; j += 1) {
      next[j] = next[j]! ^ gen[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(gen[j]!, factor);
    }
    gen = next;
  }

  const remainder = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const lead = data[i]! ^ remainder[0]!;
    for (let j = 0; j < ecCount - 1; j += 1) {
      remainder[j] = remainder[j + 1]! ^ gfMul(gen[j + 1]!, lead);
    }
    remainder[ecCount - 1] = gfMul(gen[ecCount]!, lead);
  }
  return remainder;
}

export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const dataCodewords = buildDataCodewords(bytes, spec);
  const finalCodewords = interleaveBlocks(dataCodewords, spec);

  const { modules, isFunction } = createBaseMatrix(spec);
  placeCodewords(modules, isFunction, finalCodewords, spec.size);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = modules;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = cloneMatrix(modules);
    applyMask(candidate, isFunction, mask, spec.size);
    drawFormatBits(candidate, mask, spec.size);
    if (spec.version >= 7) drawVersionBits(candidate, spec.version, spec.size);
    const score = penaltyScore(candidate, spec.size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }
  void bestMask;
  return { version: spec.version, size: spec.size, modules: bestModules };
}

export function encodeQrSvg(text: string, quietZone = 4): QrSvgData {
  const matrix = encodeQrMatrix(text);
  const segments: string[] = [];
  for (let y = 0; y < matrix.size; y += 1) {
    const row = matrix.modules[y]!;
    let x = 0;
    while (x < matrix.size) {
      if (row[x] === 0) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < matrix.size && row[x] === 1) x += 1;
      const run = x - start;
      segments.push(`M${start + quietZone},${y + quietZone}h${run}v1h-${run}z`);
    }
  }
  return {
    version: matrix.version,
    size: matrix.size,
    quietZone,
    viewBoxSize: matrix.size + quietZone * 2,
    pathData: segments.join(""),
  };
}

/**
 * Produces a modern rounded-module & rounded-finder SVG representation
 * while preserving 100% ISO/IEC 18004 scanner reliability.
 */
export function encodeQrRoundedSvg(text: string, quietZone = 2): QrRoundedSvgData {
  const matrix = encodeQrMatrix(text);
  const { size, modules } = matrix;
  const qz = quietZone;

  const isFinderArea = (x: number, y: number): boolean =>
    (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);

  const finderCoords: readonly (readonly [number, number])[] = [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ];
  const finderOuter: string[] = [];
  const finderInner: string[] = [];
  for (const [fx, fy] of finderCoords) {
    const ox = fx + qz;
    const oy = fy + qz;
    finderOuter.push(roundedRectPath(ox, oy, 7, 7, 1.65));
    finderOuter.push(roundedRectPath(ox + 1, oy + 1, 5, 5, 1.0));
    finderInner.push(roundedRectPath(ox + 2, oy + 2, 3, 3, 0.72));
  }

  const dataSegments: string[] = [];
  for (let y = 0; y < size; y += 1) {
    const row = modules[y]!;
    let x = 0;
    while (x < size) {
      if (row[x] === 0 || isFinderArea(x, y)) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < size && row[x] === 1 && !isFinderArea(x, y)) x += 1;
      const run = x - start;
      const rx = start + qz + 0.06;
      const ry = y + qz + 0.06;
      const rw = run - 0.12;
      const rh = 0.88;
      dataSegments.push(roundedRectPath(rx, ry, rw, rh, 0.34));
    }
  }

  return {
    version: matrix.version,
    size,
    quietZone: qz,
    viewBoxSize: size + qz * 2,
    finderOuterPath: finderOuter.join(""),
    finderInnerPath: finderInner.join(""),
    dataPath: dataSegments.join(""),
  };
}

function roundedRectPath(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h / 2);
  const f = (n: number) => Number(n.toFixed(2));
  return `M${f(x + r)},${f(y)}h${f(w - r * 2)}a${f(r)},${f(r)} 0 0 1 ${f(r)},${f(r)}v${f(h - r * 2)}a${f(r)},${f(r)} 0 0 1 -${f(r)},${f(r)}h-${f(w - r * 2)}a${f(r)},${f(r)} 0 0 1 -${f(r)},-${f(r)}v-${f(h - r * 2)}a${f(r)},${f(r)} 0 0 1 ${f(r)},-${f(r)}z`;
}

function selectVersion(byteLength: number): QrVersionSpec {
  for (const spec of QR_VERSIONS_M) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const capacityBytes = Math.floor((spec.totalDataCodewords * 8 - 4 - countBits) / 8);
    if (byteLength <= capacityBytes) return spec;
  }
  throw new Error(`QR payload of ${byteLength} bytes exceeds Version 14-M capacity.`);
}

function buildDataCodewords(bytes: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) {
      bits.push((value >>> i) & 1);
    }
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const byte of bytes) pushBits(byte, 8);

  const totalBits = spec.totalDataCodewords * 8;
  const terminator = Math.min(4, totalBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(spec.totalDataCodewords);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k += 1) b = (b << 1) | bits[i + k]!;
    out[idx++] = b;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (idx < out.length) {
    out[idx++] = padBytes[padIdx % 2]!;
    padIdx += 1;
  }
  return out;
}

function interleaveBlocks(dataCodewords: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const group of spec.blocks) {
    for (let i = 0; i < group.count; i += 1) {
      const slice = dataCodewords.subarray(offset, offset + group.dataCodewords);
      offset += group.dataCodewords;
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, spec.ecCodewordsPerBlock));
    }
  }
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const totalLen =
    dataBlocks.reduce((acc, b) => acc + b.length, 0) +
    ecBlocks.reduce((acc, b) => acc + b.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) out[pos++] = block[i]!;
    }
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i += 1) {
    for (const block of ecBlocks) {
      out[pos++] = block[i]!;
    }
  }
  return out;
}

function createBaseMatrix(spec: QrVersionSpec): {
  readonly modules: Uint8Array[];
  readonly isFunction: Uint8Array[];
} {
  const size = spec.size;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

  const setFn = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y]![x] = dark ? 1 : 0;
    isFunction[y]![x] = 1;
  };

  const drawFinder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const dark = dist !== 2 && dist !== 4;
        setFn(cx + dx, cy + dy, dark);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  for (let i = 8; i < size - 8; i += 1) {
    setFn(i, 6, i % 2 === 0);
    setFn(6, i, i % 2 === 0);
  }

  const centers = spec.alignmentCenters;
  for (const cy of centers) {
    for (const cx of centers) {
      if (isFunction[cy]![cx] === 1) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFn(cx + dx, cy + dy, dist !== 1);
        }
      }
    }
  }

  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFn(8, i, false);
      setFn(i, 8, false);
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    setFn(8, i, false);
    setFn(i, 8, false);
  }
  setFn(8, size - 8, true);

  if (spec.version >= 7) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        setFn(size - 11 + j, i, false);
        setFn(i, size - 11 + j, false);
      }
    }
  }

  return { modules, isFunction };
}

function placeCodewords(
  modules: Uint8Array[],
  isFunction: Uint8Array[],
  codewords: Uint8Array,
  size: number,
): void {
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const y = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const x = right - dx;
        if (isFunction[y]![x] === 1) continue;
        let dark = 0;
        if (bitIndex < totalBits) {
          dark = (codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        modules[y]![x] = dark;
      }
    }
    upward = !upward;
  }
}

function applyMask(
  modules: Uint8Array[],
  isFunction: Uint8Array[],
  mask: number,
  size: number,
): void {
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (isFunction[y]![x] === 1) continue;
      let invert = false;
      switch (mask) {
        case 0: invert = (x + y) % 2 === 0; break;
        case 1: invert = y % 2 === 0; break;
        case 2: invert = x % 3 === 0; break;
        case 3: invert = (x + y) % 3 === 0; break;
        case 4: invert = (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0; break;
        case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
        case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
        case 7: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
      }
      if (invert) modules[y]![x] = modules[y]![x]! ^ 1;
    }
  }
}

function drawFormatBits(modules: Uint8Array[], mask: number, size: number): void {
  const data = (0b00 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i += 1) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  for (let i = 0; i <= 5; i += 1) modules[i]![8] = (bits >>> i) & 1;
  modules[7]![8] = (bits >>> 6) & 1;
  modules[8]![8] = (bits >>> 7) & 1;
  modules[8]![7] = (bits >>> 8) & 1;
  for (let i = 9; i < 15; i += 1) modules[8]![14 - i] = (bits >>> i) & 1;

  for (let i = 0; i < 8; i += 1) modules[8]![size - 1 - i] = (bits >>> i) & 1;
  for (let i = 8; i < 15; i += 1) modules[size - 15 + i]![8] = (bits >>> i) & 1;
  modules[size - 8]![8] = 1;
}

function drawVersionBits(modules: Uint8Array[], version: number, size: number): void {
  let rem = version;
  for (let i = 0; i < 12; i += 1) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  const bits = (version << 12) | rem;
  for (let i = 0; i < 18; i += 1) {
    const bit = (bits >>> i) & 1;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    modules[b]![a] = bit;
    modules[a]![b] = bit;
  }
}

function cloneMatrix(modules: Uint8Array[]): Uint8Array[] {
  return modules.map((row) => row.slice());
}

function penaltyScore(modules: Uint8Array[], size: number): number {
  let score = 0;
  for (let y = 0; y < size; y += 1) {
    let runColor = modules[y]![0]!;
    let runLen = 1;
    for (let x = 1; x < size; x += 1) {
      if (modules[y]![x] === runColor) {
        runLen += 1;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = modules[y]![x]!;
        runLen = 1;
      }
    }
  }
  for (let x = 0; x < size; x += 1) {
    let runColor = modules[0]![x]!;
    let runLen = 1;
    for (let y = 1; y < size; y += 1) {
      if (modules[y]![x] === runColor) {
        runLen += 1;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = modules[y]![x]!;
        runLen = 1;
      }
    }
  }
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = modules[y]![x]!;
      if (modules[y]![x + 1] === c && modules[y + 1]![x] === c && modules[y + 1]![x + 1] === c) {
        score += 3;
      }
    }
  }
  const matchFinder = (arr: Uint8Array, i: number) =>
    (arr[i] === 1 && arr[i + 1] === 0 && arr[i + 2] === 1 && arr[i + 3] === 1 && arr[i + 4] === 1 && arr[i + 5] === 0 && arr[i + 6] === 1 && arr[i + 7] === 0 && arr[i + 8] === 0 && arr[i + 9] === 0 && arr[i + 10] === 0) ||
    (arr[i] === 0 && arr[i + 1] === 0 && arr[i + 2] === 0 && arr[i + 3] === 0 && arr[i + 4] === 1 && arr[i + 5] === 0 && arr[i + 6] === 1 && arr[i + 7] === 1 && arr[i + 8] === 1 && arr[i + 9] === 0 && arr[i + 10] === 1);
  const colBuf = new Uint8Array(size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x <= size - 11; x += 1) {
      if (matchFinder(modules[y]!, x)) score += 40;
    }
  }
  for (let x = 0; x < size; x += 1) {
    for (let y = 0; y < size; y += 1) colBuf[y] = modules[y]![x]!;
    for (let y = 0; y <= size - 11; y += 1) {
      if (matchFinder(colBuf, y)) score += 40;
    }
  }
  let dark = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) dark += modules[y]![x]!;
  }
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  score += Math.max(0, k) * 10;
  return score;
}
