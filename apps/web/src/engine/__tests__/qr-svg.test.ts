import { describe, expect, it } from "vitest";
import { generateQrSvg } from "../qr-svg";

// Independent ISO/IEC 18004 ECC-M specification verifier (unmasks, verifies format/version BCH,
// verifies Reed-Solomon syndromes === 0 over GF(256) poly 0x11D, and decodes Byte-mode UTF-8 payload).
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

const BLOCK_TABLE_M: Record<
  number,
  { ec: number; g1: number; d1: number; g2: number; d2: number; align: number[] }
> = {
  1: { ec: 10, g1: 1, d1: 16, g2: 0, d2: 0, align: [] },
  2: { ec: 16, g1: 1, d1: 28, g2: 0, d2: 0, align: [6, 18] },
  3: { ec: 26, g1: 1, d1: 44, g2: 0, d2: 0, align: [6, 22] },
  4: { ec: 18, g1: 2, d1: 32, g2: 0, d2: 0, align: [6, 26] },
  5: { ec: 24, g1: 2, d1: 43, g2: 0, d2: 0, align: [6, 30] },
  6: { ec: 16, g1: 4, d1: 27, g2: 0, d2: 0, align: [6, 34] },
  7: { ec: 18, g1: 4, d1: 31, g2: 0, d2: 0, align: [6, 22, 38] },
  8: { ec: 22, g1: 2, d1: 38, g2: 2, d2: 39, align: [6, 24, 42] },
  9: { ec: 22, g1: 3, d1: 36, g2: 2, d2: 37, align: [6, 26, 46] },
  10: { ec: 26, g1: 4, d1: 43, g2: 1, d2: 44, align: [6, 28, 50] },
  11: { ec: 30, g1: 1, d1: 50, g2: 4, d2: 51, align: [6, 30, 54] },
  12: { ec: 22, g1: 6, d1: 36, g2: 2, d2: 37, align: [6, 32, 58] },
  13: { ec: 22, g1: 8, d1: 37, g2: 1, d2: 38, align: [6, 34, 62] },
  14: { ec: 24, g1: 4, d1: 40, g2: 5, d2: 41, align: [6, 26, 46, 66] },
  15: { ec: 24, g1: 5, d1: 41, g2: 5, d2: 42, align: [6, 26, 48, 70] },
};

function bchRemainder(val: number, poly: number, polyDeg: number): number {
  let rem = val;
  for (let bit = 30; bit >= polyDeg; bit -= 1) {
    if ((rem >>> bit) & 1) {
      rem ^= poly << (bit - polyDeg);
    }
  }
  return rem;
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: throw new Error(`Invalid mask ${mask}`);
  }
}

function decodeAndVerifyQrMatrix(modules: boolean[][]): {
  version: number;
  mask: number;
  ecLevelBits: number;
  decodedText: string;
} {
  const size = modules.length;
  const version = (size - 17) / 4;
  expect(Number.isInteger(version)).toBe(true);
  const spec = BLOCK_TABLE_M[version];
  expect(spec).toBeDefined();

  // 1. Verify fixed dark module
  expect(modules[4 * version + 9]![8]).toBe(true);

  // 2. Read & verify both copies of 15-bit Format Information
  let copy1 = 0;
  for (let i = 0; i <= 5; i += 1) copy1 |= (modules[i]![8] ? 1 : 0) << i;
  copy1 |= (modules[7]![8] ? 1 : 0) << 6;
  copy1 |= (modules[8]![8] ? 1 : 0) << 7;
  copy1 |= (modules[8]![7] ? 1 : 0) << 8;
  for (let i = 9; i < 15; i += 1) copy1 |= (modules[8]![14 - i] ? 1 : 0) << i;

  let copy2 = 0;
  for (let i = 0; i < 8; i += 1) copy2 |= (modules[8]![size - 1 - i] ? 1 : 0) << i;
  for (let i = 8; i < 15; i += 1) copy2 |= (modules[size - 15 + i]![8] ? 1 : 0) << i;

  expect(copy1).toBe(copy2);
  const unmaskedFmt = copy1 ^ 0x5412;
  expect(bchRemainder(unmaskedFmt, 0x537, 10)).toBe(0);
  const ecLevelBits = (unmaskedFmt >>> 13) & 0b11;
  const mask = (unmaskedFmt >>> 10) & 0b111;
  expect(ecLevelBits).toBe(0b00); // Level M

  // 3. Verify Version Information (v >= 7)
  if (version >= 7) {
    let trBits = 0;
    let blBits = 0;
    for (let i = 0; i < 18; i += 1) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      if (modules[a]![b]) trBits |= 1 << i;
      if (modules[b]![a]) blBits |= 1 << i;
    }
    expect(trBits).toBe(blBits);
    expect(bchRemainder(trBits, 0x1f25, 12)).toBe(0);
    expect(trBits >>> 12).toBe(version);
  }

  // 4. Mark function modules to read exact data/EC zig-zag stream
  const isFn = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const markRect = (r0: number, c0: number, r1: number, c1: number) => {
    for (let r = Math.max(0, r0); r <= Math.min(size - 1, r1); r += 1) {
      for (let c = Math.max(0, c0); c <= Math.min(size - 1, c1); c += 1) {
        isFn[r]![c] = true;
      }
    }
  };
  markRect(0, 0, 8, 8);
  markRect(0, size - 8, 8, size - 1);
  markRect(size - 8, 0, size - 1, 8);
  for (let i = 0; i < size; i += 1) {
    isFn[6]![i] = true;
    isFn[i]![6] = true;
  }
  const centers = spec!.align;
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      if ((i === 0 && j === 0) || (i === 0 && j === centers.length - 1) || (i === centers.length - 1 && j === 0)) {
        continue;
      }
      markRect(centers[i]! - 2, centers[j]! - 2, centers[i]! + 2, centers[j]! + 2);
    }
  }
  if (version >= 7) {
    markRect(0, size - 11, 5, size - 9);
    markRect(size - 11, 0, size - 9, 5);
  }

  // Extract unmasked codeword bytes
  const rawBits: number[] = [];
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = rightCol - dx;
        if (isFn[r]![c]) continue;
        const raw = modules[r]![c]!;
        const unmasked = maskCondition(mask, r, c) ? !raw : raw;
        rawBits.push(unmasked ? 1 : 0);
      }
    }
    upward = !upward;
  }

  const totalCodewords =
    spec!.g1 * (spec!.d1 + spec!.ec) + spec!.g2 * (spec!.d2 + spec!.ec);
  const codewords = new Uint8Array(totalCodewords);
  for (let i = 0; i < totalCodewords; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) val = (val << 1) | rawBits[i * 8 + b]!;
    codewords[i] = val;
  }

  // 5. De-interleave blocks and verify Reed-Solomon syndromes === 0 for every block
  const numBlocks = spec!.g1 + spec!.g2;
  const dataBlocks: number[][] = Array.from({ length: numBlocks }, () => []);
  const ecBlocks: number[][] = Array.from({ length: numBlocks }, () => []);
  const maxD = Math.max(spec!.d1, spec!.d2);

  let pos = 0;
  for (let col = 0; col < maxD; col += 1) {
    for (let b = 0; b < numBlocks; b += 1) {
      const blockLen = b < spec!.g1 ? spec!.d1 : spec!.d2;
      if (col < blockLen) {
        dataBlocks[b]!.push(codewords[pos++]!);
      }
    }
  }
  for (let col = 0; col < spec!.ec; col += 1) {
    for (let b = 0; b < numBlocks; b += 1) {
      ecBlocks[b]!.push(codewords[pos++]!);
    }
  }

  for (let b = 0; b < numBlocks; b += 1) {
    const fullBlock = [...dataBlocks[b]!, ...ecBlocks[b]!];
    for (let rootIdx = 0; rootIdx < spec!.ec; rootIdx += 1) {
      const x = GF_EXP[rootIdx]!;
      let evalVal = 0;
      for (const coeff of fullBlock) {
        evalVal = gfMul(evalVal, x) ^ coeff;
      }
      expect(evalVal).toBe(0);
    }
  }

  // 6. Decode Byte-mode bit stream back to UTF-8 string
  const dataBytes = dataBlocks.flat();
  const dataBits: number[] = [];
  for (const byteVal of dataBytes) {
    for (let bit = 7; bit >= 0; bit -= 1) dataBits.push((byteVal >>> bit) & 1);
  }
  let cursor = 0;
  const readBits = (n: number): number => {
    let v = 0;
    for (let i = 0; i < n; i += 1) v = (v << 1) | dataBits[cursor++]!;
    return v;
  };
  const mode = readBits(4);
  expect(mode).toBe(0b0100);
  const lenBits = version <= 9 ? 8 : 16;
  const byteLen = readBits(lenBits);
  const outBytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i += 1) outBytes[i] = readBits(8);

  return {
    version,
    mask,
    ecLevelBits,
    decodedText: new TextDecoder().decode(outBytes),
  };
}

describe("qr-svg: zero-dependency ISO/IEC 18004 Byte-mode ECC-M QR SVG generator", () => {
  it("encodes valid Version 1, 2, 4, 5, 7, 8, 10, and 14 ECC-M symbols with 0 RS syndrome and exact UTF-8 round-trip", () => {
    const cases: Array<{ text: string; expectedVersion: number }> = [
      { text: "HELLO WORLD", expectedVersion: 1 },
      { text: "https://sightline.dev", expectedVersion: 2 },
      {
        text: "https://sightline.quiet-ledger-27a12e8884b5.workers.dev/?deck=deck_abc1234567",
        expectedVersion: 5,
      },
      {
        text: "https://sightline.quiet-ledger-27a12e8884b5.workers.dev/?deck=deck_abc1234567890&mode=kiosk&pin=2&lang=en",
        expectedVersion: 6,
      },
      { text: "A".repeat(120), expectedVersion: 7 }, // 7: first version with 18-bit version info
      { text: "B".repeat(150), expectedVersion: 8 }, // 8: asymmetric Group 1 + Group 2 RS blocks
      { text: "C".repeat(205), expectedVersion: 10 }, // 10: 16-bit byte count indicator
      { text: "D".repeat(350), expectedVersion: 14 }, // 14: 4 alignment rows + 3 remainder bits
      { text: "Sightline ASL · 한국어 · Español", expectedVersion: 3 }, // Multi-byte UTF-8
    ];

    for (const { text, expectedVersion } of cases) {
      const res = generateQrSvg(text);
      expect(res.version).toBe(expectedVersion);
      expect(res.size).toBe(17 + 4 * expectedVersion);
      expect(res.modules).toHaveLength(res.size);
      expect(res.modules.every((row) => row.length === res.size)).toBe(true);

      const decoded = decodeAndVerifyQrMatrix(res.modules);
      expect(decoded.version).toBe(expectedVersion);
      expect(decoded.ecLevelBits).toBe(0b00);
      expect(decoded.decodedText).toBe(text);
    }
  });

  it("renders valid finder patterns, timing strips, and crisp single-path SVG with quiet zone and XML escaping", () => {
    const url = "https://sightline.quiet-ledger-27a12e8884b5.workers.dev/?deck=deck_noaa202601";
    const res = generateQrSvg(url, {
      fg: "#11151e",
      bg: "#f8fafc",
      quietZone: 4,
      label: 'Join "NOAA" <Exhibit> & Q&A',
    });

    // Verify top-left 7x7 finder pattern border & center 3x3 dark block
    for (let i = 0; i < 7; i += 1) {
      expect(res.modules[0]![i]).toBe(true);
      expect(res.modules[6]![i]).toBe(true);
      expect(res.modules[i]![0]).toBe(true);
      expect(res.modules[i]![6]).toBe(true);
    }
    expect(res.modules[1]![1]).toBe(false);
    expect(res.modules[3]![3]).toBe(true);
    // White separator around top-left finder
    for (let i = 0; i < 8; i += 1) {
      expect(res.modules[7]![i]).toBe(false);
      expect(res.modules[i]![7]).toBe(false);
    }

    const total = res.size + 8;
    expect(res.svg).toContain(`viewBox="0 0 ${total} ${total}"`);
    expect(res.svg).toContain('fill="#f8fafc"');
    expect(res.svg).toContain('fill="#11151e"');
    expect(res.svg).toContain('shape-rendering="crispEdges"');
    expect(res.svg).toContain('aria-label="Join &quot;NOAA&quot; &lt;Exhibit&gt; &amp; Q&amp;A"');
    expect(res.svg).not.toContain("<script");
  });

  it("sanitizes unsafe color inputs and rejects payloads exceeding Version 15 ECC-M capacity", () => {
    const safe = generateQrSvg("ok", {
      fg: 'red" onload="alert(1)',
      bg: "javascript:alert(2)",
      quietZone: 2,
    });
    expect(safe.svg).toContain('fill="#0c1018"');
    expect(safe.svg).toContain('fill="#ffffff"');
    expect(safe.svg).not.toContain("onload");
    expect(safe.svg).not.toContain("javascript:");

    expect(() => generateQrSvg("X".repeat(500))).toThrow(RangeError);
  });
});
