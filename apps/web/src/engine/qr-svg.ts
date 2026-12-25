/**
 * Zero-dependency ISO/IEC 18004 QR Code SVG encoder (Byte mode, Error Correction Level M, Versions 1-15).
 * Produces crisp single-path SVG graphics with quiet zone and accessibility metadata suitable
 * for mobile companion scanning (/?deck=<id>) and printable exhibit placards.
 */

export interface QrSvgOptions {
  readonly fg?: string;
  readonly bg?: string;
  readonly quietZone?: number;
  readonly label?: string;
}

export interface QrSvgResult {
  readonly svg: string;
  readonly size: number;
  readonly version: number;
  readonly modules: boolean[][];
}

interface VersionSpecM {
  readonly version: number;
  readonly ecCodewordsPerBlock: number;
  readonly g1Blocks: number;
  readonly g1DataCodewords: number;
  readonly g2Blocks: number;
  readonly g2DataCodewords: number;
  readonly remainderBits: number;
  readonly alignmentCenters: readonly number[];
}

// ISO/IEC 18004 Table 9 (Error Correction Level M) + Annex E (Alignment Patterns), Versions 1-15.
// Capacity reaches up to 412 UTF-8 bytes at ECC-M (~15% damage recovery).
const VERSION_SPECS_M: readonly VersionSpecM[] = [
  { version: 1, ecCodewordsPerBlock: 10, g1Blocks: 1, g1DataCodewords: 16, g2Blocks: 0, g2DataCodewords: 0, remainderBits: 0, alignmentCenters: [] },
  { version: 2, ecCodewordsPerBlock: 16, g1Blocks: 1, g1DataCodewords: 28, g2Blocks: 0, g2DataCodewords: 0, remainderBits: 7, alignmentCenters: [6, 18] },
  { version: 3, ecCodewordsPerBlock: 26, g1Blocks: 1, g1DataCodewords: 44, g2Blocks: 0, g2DataCodewords: 0, remainderBits: 7, alignmentCenters: [6, 22] },
  { version: 4, ecCodewordsPerBlock: 18, g1Blocks: 2, g1DataCodewords: 32, g2Blocks: 0, g2DataCodewords: 0, remainderBits: 7, alignmentCenters: [6, 26] },
  { version: 5, ecCodewordsPerBlock: 24, g1Blocks: 2, g1DataCodewords: 43, g2Blocks: 0, g2DataCodewords: 0, remainderBits: 7, alignmentCenters: [6, 30] },
  { version: 6, ecCodewordsPerBlock: 16, g1Blocks: 4, g1DataCodewords: 27, g2Blocks: 0, g2DataCodewords: 0, remainderBits: 7, alignmentCenters: [6, 34] },
  { version: 7, ecCodewordsPerBlock: 18, g1Blocks: 4, g1DataCodewords: 31, g2Blocks: 0, g2DataCodewords: 0, remainderBits: 0, alignmentCenters: [6, 22, 38] },
  { version: 8, ecCodewordsPerBlock: 22, g1Blocks: 2, g1DataCodewords: 38, g2Blocks: 2, g2DataCodewords: 39, remainderBits: 0, alignmentCenters: [6, 24, 42] },
  { version: 9, ecCodewordsPerBlock: 22, g1Blocks: 3, g1DataCodewords: 36, g2Blocks: 2, g2DataCodewords: 37, remainderBits: 0, alignmentCenters: [6, 26, 46] },
  { version: 10, ecCodewordsPerBlock: 26, g1Blocks: 4, g1DataCodewords: 43, g2Blocks: 1, g2DataCodewords: 44, remainderBits: 0, alignmentCenters: [6, 28, 50] },
  { version: 11, ecCodewordsPerBlock: 30, g1Blocks: 1, g1DataCodewords: 50, g2Blocks: 4, g2DataCodewords: 51, remainderBits: 0, alignmentCenters: [6, 30, 54] },
  { version: 12, ecCodewordsPerBlock: 22, g1Blocks: 6, g1DataCodewords: 36, g2Blocks: 2, g2DataCodewords: 37, remainderBits: 0, alignmentCenters: [6, 32, 58] },
  { version: 13, ecCodewordsPerBlock: 22, g1Blocks: 8, g1DataCodewords: 37, g2Blocks: 1, g2DataCodewords: 38, remainderBits: 0, alignmentCenters: [6, 34, 62] },
  { version: 14, ecCodewordsPerBlock: 24, g1Blocks: 4, g1DataCodewords: 40, g2Blocks: 5, g2DataCodewords: 41, remainderBits: 3, alignmentCenters: [6, 26, 46, 66] },
  { version: 15, ecCodewordsPerBlock: 24, g1Blocks: 5, g1DataCodewords: 41, g2Blocks: 5, g2DataCodewords: 42, remainderBits: 3, alignmentCenters: [6, 26, 48, 70] },
];

// GF(256) lookup tables modulo primitive polynomial 0x11D (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

/**
 * Returns monic Reed-Solomon generator polynomial coefficients [g_1, g_2, ..., g_ecLen]
 * for prod_{i=0}^{ecLen-1} (x - alpha^i), omitting the implicit leading 1.
 */
function rsGeneratorPoly(ecLen: number): Uint8Array {
  const poly = new Uint8Array(ecLen + 1);
  poly[0] = 1;
  for (let i = 0; i < ecLen; i += 1) {
    const root = GF_EXP[i]!;
    for (let j = i + 1; j >= 1; j -= 1) {
      poly[j] = poly[j]! ^ gfMul(poly[j - 1]!, root);
    }
  }
  return poly.subarray(1);
}

function rsComputeRemainder(data: Uint8Array, ecLen: number, gen: Uint8Array): Uint8Array {
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i]! ^ rem[0]!;
    for (let j = 0; j < ecLen - 1; j += 1) {
      rem[j] = rem[j + 1]! ^ gfMul(gen[j]!, factor);
    }
    rem[ecLen - 1] = gfMul(gen[ecLen - 1]!, factor);
  }
  return rem;
}

function selectVersionM(byteLength: number): VersionSpecM {
  for (const spec of VERSION_SPECS_M) {
    const totalDataCodewords =
      spec.g1Blocks * spec.g1DataCodewords + spec.g2Blocks * spec.g2DataCodewords;
    const ccBits = spec.version <= 9 ? 8 : 16;
    const requiredBits = 4 + ccBits + byteLength * 8;
    if (requiredBits <= totalDataCodewords * 8) {
      return spec;
    }
  }
  throw new RangeError(
    `QR payload of ${byteLength} UTF-8 bytes exceeds maximum ECC-M capacity (412 bytes, Version 15).`,
  );
}

function encodeDataCodewords(payload: Uint8Array, spec: VersionSpecM): Uint8Array {
  const totalDataCodewords =
    spec.g1Blocks * spec.g1DataCodewords + spec.g2Blocks * spec.g2DataCodewords;
  const maxBits = totalDataCodewords * 8;
  const bits: number[] = [];

  const pushBits = (val: number, count: number): void => {
    for (let i = count - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator: 0100
  pushBits(0b0100, 4);
  // Character count indicator: 8 bits (v1-v9) or 16 bits (v10-v15)
  pushBits(payload.length, spec.version <= 9 ? 8 : 16);
  // Payload bytes
  for (let i = 0; i < payload.length; i += 1) {
    pushBits(payload[i]!, 8);
  }
  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, maxBits - bits.length);
  pushBits(0, terminatorLen);
  // Pad to 8-bit boundary
  const padToByte = (8 - (bits.length % 8)) % 8;
  pushBits(0, padToByte);

  const codewords = new Uint8Array(totalDataCodewords);
  const usedBytes = bits.length / 8;
  for (let i = 0; i < usedBytes; i += 1) {
    let byteVal = 0;
    for (let b = 0; b < 8; b += 1) {
      byteVal = (byteVal << 1) | bits[i * 8 + b]!;
    }
    codewords[i] = byteVal;
  }

  // Alternating ISO/IEC 18004 pad codewords: 0xEC, 0x11
  for (let i = usedBytes, toggle = 0; i < totalDataCodewords; i += 1, toggle ^= 1) {
    codewords[i] = toggle === 0 ? 0xec : 0x11;
  }

  return codewords;
}

function interleaveCodewordsWithEcc(dataCodewords: Uint8Array, spec: VersionSpecM): number[] {
  const gen = rsGeneratorPoly(spec.ecCodewordsPerBlock);
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i += 1) {
    const block = dataCodewords.subarray(offset, offset + spec.g1DataCodewords);
    offset += spec.g1DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecCodewordsPerBlock, gen));
  }
  for (let i = 0; i < spec.g2Blocks; i += 1) {
    const block = dataCodewords.subarray(offset, offset + spec.g2DataCodewords);
    offset += spec.g2DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecCodewordsPerBlock, gen));
  }

  const maxDataLen = Math.max(spec.g1DataCodewords, spec.g2DataCodewords);
  const outBits: number[] = [];

  const appendByteBits = (byteVal: number): void => {
    for (let bit = 7; bit >= 0; bit -= 1) {
      outBits.push((byteVal >>> bit) & 1);
    }
  };

  for (let col = 0; col < maxDataLen; col += 1) {
    for (let blk = 0; blk < dataBlocks.length; blk += 1) {
      const block = dataBlocks[blk]!;
      if (col < block.length) {
        appendByteBits(block[col]!);
      }
    }
  }

  for (let col = 0; col < spec.ecCodewordsPerBlock; col += 1) {
    for (let blk = 0; blk < ecBlocks.length; blk += 1) {
      appendByteBits(ecBlocks[blk]![col]!);
    }
  }

  for (let r = 0; r < spec.remainderBits; r += 1) {
    outBits.push(0);
  }

  return outBits;
}

function computeFormatBitsM(maskPattern: number): number {
  // Error Correction Level M indicator = 00 (0)
  const data = (0b00 << 3) | (maskPattern & 0b111);
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >>> bit) & 1) {
      rem ^= 0x537 << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let bit = 17; bit >= 12; bit -= 1) {
    if ((rem >>> bit) & 1) {
      rem ^= 0x1f25 << (bit - 12);
    }
  }
  return (version << 12) | rem;
}

function createMatrix(size: number): boolean[][] {
  return Array.from({ length: size }, () => Array<boolean>(size).fill(false));
}

function buildBaseMatrix(spec: VersionSpecM): {
  readonly modules: boolean[][];
  readonly isFunction: boolean[][];
} {
  const size = 17 + 4 * spec.version;
  const modules = createMatrix(size);
  const isFunction = createMatrix(size);

  const setFn = (row: number, col: number, dark: boolean): void => {
    if (row < 0 || row >= size || col < 0 || col >= size) return;
    modules[row]![col] = dark;
    isFunction[row]![col] = true;
  };

  const drawFinder = (topRow: number, leftCol: number): void => {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const r = topRow + dy;
        const c = leftCol + dx;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
        const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        const dark = inOuter && dist !== 2;
        setFn(r, c, dark);
      }
    }
  };

  // Three 7x7 finder patterns + 1-module white separators
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns (row 6 and col 6)
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    setFn(6, i, dark);
    setFn(i, 6, dark);
  }

  // Alignment patterns (5x5)
  const centers = spec.alignmentCenters;
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const cy = centers[i]!;
      const cx = centers[j]!;
      const overlapsTopLeft = i === 0 && j === 0;
      const overlapsTopRight = i === 0 && j === centers.length - 1;
      const overlapsBottomLeft = i === centers.length - 1 && j === 0;
      if (overlapsTopLeft || overlapsTopRight || overlapsBottomLeft) continue;

      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFn(cy + dy, cx + dx, dist !== 1);
        }
      }
    }
  }

  // Reserve format information slots + fixed dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFn(8, i, false);
      setFn(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFn(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i += 1) {
    setFn(size - 1 - i, 8, false);
  }
  // Fixed dark module at (4*version + 9, 8)
  setFn(4 * spec.version + 9, 8, true);

  // Version information (Versions 7-15)
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, dark);
      setFn(b, a, dark);
    }
  }

  return { modules, isFunction };
}

function writeFormatBits(modules: boolean[][], formatBits: number): void {
  const size = modules.length;
  // Copy 1: top-left (bit 0 at (0,8) .. bit 14 at (8,0))
  for (let i = 0; i <= 5; i += 1) {
    modules[i]![8] = ((formatBits >>> i) & 1) === 1;
  }
  modules[7]![8] = ((formatBits >>> 6) & 1) === 1;
  modules[8]![8] = ((formatBits >>> 7) & 1) === 1;
  modules[8]![7] = ((formatBits >>> 8) & 1) === 1;
  for (let i = 9; i < 15; i += 1) {
    modules[8]![14 - i] = ((formatBits >>> i) & 1) === 1;
  }

  // Copy 2: top-right (bits 0..7) & bottom-left (bits 8..14)
  for (let i = 0; i < 8; i += 1) {
    modules[8]![size - 1 - i] = ((formatBits >>> i) & 1) === 1;
  }
  for (let i = 8; i < 15; i += 1) {
    modules[size - 15 + i]![8] = ((formatBits >>> i) & 1) === 1;
  }
  modules[size - 8]![8] = true;
}

function placeDataBits(
  modules: boolean[][],
  isFunction: boolean[][],
  bitStream: readonly number[],
): void {
  const size = modules.length;
  let bitIdx = 0;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) {
      rightCol = 5;
    }
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const col = rightCol - dx;
        if (isFunction[row]![col]) continue;
        modules[row]![col] = bitIdx < bitStream.length ? bitStream[bitIdx]! === 1 : false;
        bitIdx += 1;
      }
    }
    upward = !upward;
  }
}

function shouldFlipMask(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMaskClone(
  baseModules: boolean[][],
  isFunction: boolean[][],
  mask: number,
): boolean[][] {
  const size = baseModules.length;
  const masked = createMatrix(size);
  for (let r = 0; r < size; r += 1) {
    const srcRow = baseModules[r]!;
    const fnRow = isFunction[r]!;
    const dstRow = masked[r]!;
    for (let c = 0; c < size; c += 1) {
      const val = srcRow[c]!;
      dstRow[c] = !fnRow[c] && shouldFlipMask(mask, r, c) ? !val : val;
    }
  }
  writeFormatBits(masked, computeFormatBitsM(mask));
  return masked;
}

function evaluatePenaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule N1: 5+ consecutive same-color modules in rows and columns
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r]![0]!;
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      const cur = modules[r]![c]!;
      if (cur === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = cur;
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = modules[0]![c]!;
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      const cur = modules[r]![c]!;
      if (cur === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = cur;
        runLen = 1;
      }
    }
  }

  // Rule N2: 2x2 solid blocks of same color (+3 each)
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const color = modules[r]![c]!;
      if (
        modules[r]![c + 1] === color &&
        modules[r + 1]![c] === color &&
        modules[r + 1]![c + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  // Rule N3: finder-like 1:1:3:1:1 patterns flanked by 4 light modules (+40 each)
  const matchesFinderLike = (seq: readonly boolean[], start: number): boolean => {
    const a =
      seq[start]! &&
      !seq[start + 1]! &&
      seq[start + 2]! &&
      seq[start + 3]! &&
      seq[start + 4]! &&
      !seq[start + 5]! &&
      seq[start + 6]! &&
      !seq[start + 7]! &&
      !seq[start + 8]! &&
      !seq[start + 9]! &&
      !seq[start + 10]!;
    if (a) return true;
    return (
      !seq[start]! &&
      !seq[start + 1]! &&
      !seq[start + 2]! &&
      !seq[start + 3]! &&
      seq[start + 4]! &&
      !seq[start + 5]! &&
      seq[start + 6]! &&
      seq[start + 7]! &&
      seq[start + 8]! &&
      !seq[start + 9]! &&
      seq[start + 10]!
    );
  };

  for (let r = 0; r < size; r += 1) {
    const row = modules[r]!;
    for (let c = 0; c <= size - 11; c += 1) {
      if (matchesFinderLike(row, c)) penalty += 40;
    }
  }
  const colBuf = new Array<boolean>(size);
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r < size; r += 1) {
      colBuf[r] = modules[r]![c]!;
    }
    for (let r = 0; r <= size - 11; r += 1) {
      if (matchesFinderLike(colBuf, r)) penalty += 40;
    }
  }

  // Rule N4: balance of dark modules vs 50% (+10 per 5% deviation)
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    const row = modules[r]!;
    for (let c = 0; c < size; c += 1) {
      if (row[c]) darkCount += 1;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizeColor(color: string | undefined, fallback: string): string {
  if (!color) return fallback;
  const trimmed = color.trim();
  if (/^#[0-9a-f]{3,8}$/i.test(trimmed) || /^(?:rgb|hsl)a?\([0-9.,%\s/+-]+\)$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-z]{3,20}$/i.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

function buildCompactSvg(
  modules: boolean[][],
  options: QrSvgOptions,
): string {
  const size = modules.length;
  const rawQuiet = options.quietZone;
  const quietZone =
    typeof rawQuiet === "number" && Number.isFinite(rawQuiet)
      ? Math.max(0, Math.min(16, Math.round(rawQuiet)))
      : 4;
  const fg = sanitizeColor(options.fg, "#0c1018");
  const bg = sanitizeColor(options.bg, "#ffffff");
  const label = escapeXmlAttr((options.label ?? "QR code").trim() || "QR code");
  const total = size + quietZone * 2;

  // Merge contiguous horizontal dark runs into one compact crispEdges <path>
  const pathParts: string[] = [];
  for (let r = 0; r < size; r += 1) {
    const row = modules[r]!;
    let c = 0;
    while (c < size) {
      if (!row[c]) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < size && row[c]) {
        c += 1;
      }
      const runWidth = c - start;
      pathParts.push(`M${start + quietZone} ${r + quietZone}h${runWidth}v1h-${runWidth}z`);
    }
  }

  const d = pathParts.join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="${label}" shape-rendering="crispEdges"><title>${label}</title><rect width="${total}" height="${total}" fill="${bg}"/><path fill="${fg}" d="${d}"/></svg>`;
}

/**
 * Generates an ISO/IEC 18004 Byte-mode ECC-M QR code matrix and standalone SVG string.
 */
export function generateQrSvg(text: string, options: QrSvgOptions = {}): QrSvgResult {
  const payload = new TextEncoder().encode(text);
  const spec = selectVersionM(payload.length);
  const dataCodewords = encodeDataCodewords(payload, spec);
  const fullBitStream = interleaveCodewordsWithEcc(dataCodewords, spec);

  const { modules: baseModules, isFunction } = buildBaseMatrix(spec);
  placeDataBits(baseModules, isFunction, fullBitStream);

  let bestModules: boolean[][] | null = null;
  let bestPenalty = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMaskClone(baseModules, isFunction, mask);
    const penalty = evaluatePenaltyScore(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestModules = candidate;
    }
  }

  const finalModules = bestModules!;
  const svg = buildCompactSvg(finalModules, options);
  return {
    svg,
    size: finalModules.length,
    version: spec.version,
    modules: finalModules,
  };
}
