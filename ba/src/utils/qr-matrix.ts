/**
 * Zero-dependency ISO/IEC 18004 QR Code matrix generator (Version 5, Error Correction L).
 *
 * Capacity: up to 106 UTF-8/ASCII bytes (37x37 modules, single Reed-Solomon block).
 * Used for scannable verification QR codes on Employee ID Cards (SVG + CR80 PDF).
 */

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
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(ecCount: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j]! ^ poly[j]!) & 0xff;
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, factor)) & 0xff;
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const msg = new Uint8Array(data.length + ecCount);
  msg.set(data, 0);
  for (let i = 0; i < data.length; i += 1) {
    const coef = msg[i]!;
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        msg[i + j] = (msg[i + j]! ^ gfMul(gen[j]!, coef)) & 0xff;
      }
    }
  }
  return msg.slice(data.length);
}

function computeFormatBits(ecLevelBits: number, maskId: number): number {
  const data = ((ecLevelBits & 0x3) << 3) | (maskId & 0x7);
  let rem = data << 10;
  const gen = 0b10100110111;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >> bit) & 1) rem ^= gen << (bit - 10);
  }
  return (((data << 10) | rem) ^ 0b101010000010010) & 0x7fff;
}

function pushBits(bits: number[], val: number, len: number) {
  for (let i = len - 1; i >= 0; i -= 1) {
    bits.push((val >> i) & 1);
  }
}

export function generateQrMatrix(payload: string): boolean[][] {
  const size = 37; // Version 5: 21 + 4*(5-1)
  const dataCapacityBytes = 108;
  const ecBytesCount = 26;

  const bytes = Buffer.from(payload, "utf8").subarray(0, dataCapacityBytes - 2);
  const bits: number[] = [];
  pushBits(bits, 0b0100, 4); // Byte mode
  pushBits(bits, bytes.length, 8);
  for (const b of bytes) pushBits(bits, b, 8);

  const totalDataBits = dataCapacityBytes * 8;
  const terminator = Math.min(4, totalDataBits - bits.length);
  pushBits(bits, 0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(dataCapacityBytes);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let val = 0;
    for (let j = 0; j < 8; j += 1) val = (val << 1) | (bits[i * 8 + j] ?? 0);
    codewords[i] = val;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < dataCapacityBytes; i += 1, p = (p + 1) % 2) {
    codewords[i] = padBytes[p]!;
  }

  const ec = rsEncode(codewords, ecBytesCount);
  const fullBits: number[] = [];
  for (const b of codewords) pushBits(fullBits, b, 8);
  for (const b of ec) pushBits(fullBits, b, 8);
  pushBits(fullBits, 0, 7); // Remainder bits for Version 5

  const modules: Array<Array<boolean | null>> = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFixed = (r: number, c: number, val: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r]![c] = val;
      reserved[r]![c] = true;
    }
  };

  const placeFinder = (top: number, left: number) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const isBorderOrWhite = r === -1 || r === 7 || c === -1 || c === 7;
        const isBlack =
          !isBorderOrWhite &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setFixed(top + r, left + c, isBlack);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment pattern for Version 5 at center (30, 30)
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const black = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
      setFixed(30 + dr, 30 + dc, black);
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }

  // Dark module
  setFixed(4 * 5 + 9, 8, true);

  // Reserve format info cells
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      reserved[8]![i] = true;
      reserved[i]![8] = true;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8]![size - 1 - i] = true;
    reserved[size - 1 - i]![8] = true;
  }

  // Place data bits in upward/downward zigzag with Mask 0: (r + c) % 2 === 0
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right -= 1;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (!reserved[r]![c]) {
          const raw = bitIdx < fullBits.length ? fullBits[bitIdx++]! : 0;
          const masked = ((r + c) % 2 === 0) ? raw ^ 1 : raw;
          modules[r]![c] = masked === 1;
        }
      }
    }
    upward = !upward;
  }

  // Write Format Information (EC Level L = 0b01, Mask = 0)
  const formatBits = computeFormatBits(0b01, 0);
  for (let i = 0; i < 15; i += 1) {
    const bit = ((formatBits >> i) & 1) === 1;
    // Around top-left finder
    if (i < 6) modules[8]![i] = bit;
    else if (i < 8) modules[8]![i + 1] = bit;
    else modules[8 - (i - 7)]![8] = bit;
    // Split across top-right and bottom-left
    if (i < 8) modules[size - 1 - i]![8] = bit;
    else modules[8]![size - 15 + i] = bit;
  }

  return modules.map((row) => row.map((cell) => Boolean(cell)));
}

export function qrMatrixToSvgPaths(matrix: boolean[][], x: number, y: number, sizePx: number): string {
  const n = matrix.length;
  const cell = sizePx / n;
  const w = Number((cell + 0.04).toFixed(2));
  const cmds: string[] = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (matrix[r]![c]) {
        const px = (x + c * cell).toFixed(2);
        const py = (y + r * cell).toFixed(2);
        cmds.push(`M${px} ${py}h${w}v${w}h-${w}z`);
      }
    }
  }
  return cmds.length ? `<path d="${cmds.join("")}" fill="#11130E"/>` : "";
}
