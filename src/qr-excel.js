/**
 * Excel-identical QR Code generator matching BARCODE_DELIVERY.xlsb (ModulQRcode VBA,
 * Alois Zingl V1.1 ISO/IEC 18004:2006):
 * - Single-mode encoding (Numeric / Alphanumeric / Binary UTF-8; NO mixed-segment splitting)
 * - Identical version selection & automatic EC level upgrade (L -> M -> Q -> H)
 * - Identical mask penalty evaluation -> 100% bit-for-bit identical QR symbol to Excel
 */

const ALPHA_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

// Error-correction codewords per block for L, M, Q, H across versions M1..M4 (idx 0..3) & 1..40 (idx 4..43)
const ECW = [
  [2, 5, 6, 8, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [99, 6, 8, 10, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [99, 99, 99, 14, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [99, 99, 99, 99, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];

// Number of error-correction blocks for L, M, Q, H across versions M1..M4 & 1..40
const ECB = [
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [1, 1, 1, 1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [1, 1, 1, 1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [1, 1, 1, 1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

const COUNT_BITS = [
  [10, 12, 14], // numeric
  [9, 11, 13],  // alphanumeric
  [8, 16, 16],  // binary
];

const MODE_FACTORS = [10 / 3, 11 / 2, 8];
const MODE_NAMES = ['digit', 'alpha', 'binary'];
const LEVEL_NAMES = ['L', 'M', 'Q', 'H'];

// Precompute GF(256) exp/log tables (primitive polynomial 0x11d = 285)
const GF_EXP = new Uint8Array(256);
const GF_LOG = new Uint8Array(256);
{
  let val = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = val;
    GF_LOG[val] = i;
    val <<= 1;
    if (val > 255) val ^= 285;
  }
}

const utf8Encoder = new TextEncoder();

function getPattern(mat, s, x, y, mask) {
  let v = mat[x * s + y];
  if (v < 2) {
    let cond = 1;
    switch (mask) {
      case 0: cond = (x + y) & 1; break;
      case 1: cond = y & 1; break;
      case 2: cond = x % 3; break;
      case 3: cond = (x + y) % 3; break;
      case 4: cond = (Math.floor(x / 3) + Math.floor(y / 2)) & 1; break;
      case 5: cond = ((x * y) & 1) + ((x * y) % 3); break;
      case 6: cond = (x * y + ((x * y) % 3)) & 1; break;
      case 7: cond = (x + y + ((x * y) % 3)) & 1; break;
      default: break;
    }
    if (cond === 0) v ^= 1;
  }
  return v & 1;
}

/**
 * Generate QR matrix matching Excel's ModulQRcode.QRCode(text, level="", version=1).
 * Returns { size, data (row-major Uint8Array of 0/1), version, level, mode, mask }.
 */
export function createExcelQrMatrix(rawText, minLevel = '', minVersion = 1) {
  const text = String(rawText ?? '');
  let lev = 0;
  if (minLevel) {
    const idx = 'LMQHlmqh0123'.indexOf(String(minLevel)[0]);
    if (idx >= 0) lev = idx & 3;
  }

  // 1. Determine single encoding mode (0=digit, 1=alpha, 2=binary)
  let mode = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 48 || c > 57) {
      if (mode === 0) mode = 1;
      if (ALPHA_CHARS.indexOf(text[i]) === -1) {
        mode = 2;
        break;
      }
    }
  }

  const bytes = mode === 2 ? utf8Encoder.encode(text) : null;
  const len = mode === 2 ? bytes.length : text.length;
  const dataBitsEst = Math.floor(len * MODE_FACTORS[mode] + 0.5);
  const countBitsTable = COUNT_BITS[mode];

  // 2. Find smallest standard QR version (1..40) that fits at `lev`
  let version = Math.max(1, Math.floor(Number(minVersion) || 1)) - 1;
  let s = 0;
  let a = 0;
  let el = 0;
  let kBits = 0;
  const modeBits = 4;

  do {
    version += 1;
    if (version > 40) throw new Error('Data barcode terlalu panjang untuk QR Code.');
    s = version * 4 + 17;
    const ecBytes = ECB[lev][version + 3] * ECW[lev][version + 3];
    a = version < 2 ? 0 : Math.floor(version / 7) + 2;
    el = (s - 1) * (s - 1) - (5 * a - 1) * (5 * a - 1);
    el -= version < 2 ? 191 : (version < 7 ? 136 : 172);
    kBits = countBitsTable[Math.floor((version + 7) / 17)];
    if (((el & ~7) - 8 * ecBytes) >= dataBitsEst + modeBits + kBits) break;
  } while (true);

  // 3. Upgrade error-correction level (L -> M -> Q -> H) while still fitting in same version
  while (lev < 3) {
    const nextEcBytes = ECB[lev + 1][version + 3] * ECW[lev + 1][version + 3];
    if (((el & ~7) - 8 * nextEcBytes) < dataBitsEst + modeBits + kBits) break;
    lev += 1;
  }

  const blk = ECB[lev][version + 3];
  const ec = ECW[lev][version + 3];
  const dataCap = Math.floor(el / 8) - ec * blk;
  const wordsGroup1 = Math.floor(dataCap / blk);
  const blocksGroup1 = blk + wordsGroup1 * blk - dataCap;

  // 4. Encode header + payload + terminator + pad bytes (exact ModulQRcode logic)
  const enc = new Uint8Array(dataCap + ec * blk + 2);
  let cIdx = 0;
  let v = (1 << mode) * (2 ** kBits) + len;
  let eb = 4 + kBits;

  if (mode === 0) {
    for (let i = 0; i < len; i += 3) {
      const rem = len - i;
      const chunk = parseInt(text.slice(i, i + 3), 10);
      if (rem >= 3) { v = v * 1024 + chunk; eb += 10; }
      else if (rem === 2) { v = v * 128 + chunk; eb += 7; }
      else { v = v * 16 + chunk; eb += 4; }
      while (eb >= 8) {
        const div = 2 ** (eb - 8);
        const byteVal = Math.floor(v / div);
        enc[cIdx] = byteVal;
        v -= byteVal * div;
        cIdx += 1;
        eb -= 8;
      }
    }
  } else if (mode === 1) {
    for (let i = 0; i < len; i += 2) {
      let pair = ALPHA_CHARS.indexOf(text[i]);
      if (i + 1 < len) {
        pair = 45 * pair + ALPHA_CHARS.indexOf(text[i + 1]);
        v = v * 2048 + pair;
        eb += 11;
      } else {
        v = v * 64 + pair;
        eb += 6;
      }
      while (eb >= 8) {
        const div = 2 ** (eb - 8);
        const byteVal = Math.floor(v / div);
        enc[cIdx] = byteVal;
        v -= byteVal * div;
        cIdx += 1;
        eb -= 8;
      }
    }
  } else {
    for (let i = 0; i < len; i += 1) {
      v = v * 256 + bytes[i];
      eb += 8;
      while (eb >= 8) {
        const div = 2 ** (eb - 8);
        const byteVal = Math.floor(v / div);
        enc[cIdx] = byteVal;
        v -= byteVal * div;
        cIdx += 1;
        eb -= 8;
      }
    }
  }

  if (dataCap > cIdx) {
    v *= 16;
    eb += 4;
  }
  const powEb = 2 ** eb;
  enc[cIdx] = Math.floor((v * 256) / powEb) & 255;
  cIdx += 1;
  enc[cIdx] = Math.floor((v * 65536) / powEb) & 255;
  if (eb > 8 && dataCap >= cIdx) cIdx += 1;

  let pad = 236;
  for (let i = cIdx; i < dataCap; i += 1) {
    enc[i] = pad;
    pad ^= 236 ^ 17;
  }

  // 5. Reed-Solomon error-correction codewords
  const rs = new Uint8Array(ec + 2);
  rs[0] = 1;
  for (let i = 0; i < ec; i += 1) {
    rs[i + 1] = 0;
    for (let j = i + 1; j >= 1; j -= 1) {
      rs[j] ^= GF_EXP[(GF_LOG[rs[j - 1]] + i) % 255];
    }
  }

  let ecOut = dataCap;
  let dataPos = 0;
  for (let bIdx = 1; bIdx <= blk; bIdx += 1) {
    const startI = bIdx <= blocksGroup1 ? 1 : 0;
    for (let i = startI; i <= wordsGroup1; i += 1) {
      const factor = enc[ecOut] ^ enc[dataPos];
      for (let j = 1; j <= ec; j += 1) {
        enc[ecOut + j - 1] = enc[ecOut + j] ^ (factor ? GF_EXP[(GF_LOG[rs[j]] + GF_LOG[factor]) % 255] : 0);
      }
      dataPos += 1;
    }
    ecOut += ec;
  }

  // 6. Build QR matrix (mat[x * s + y], column-major matching VBA mat(x, y))
  const mat = new Uint8Array(s * s);

  // Timing patterns
  for (let i = 8; i < s; i += 1) {
    const bit = (i & 1) ^ 3;
    mat[i * s + 6] = bit;
    mat[6 * s + i] = bit;
  }

  // Reserve version info area for version > 6
  if (version > 6) {
    for (let i = 0; i < 18; i += 1) {
      const r3 = Math.floor(i / 3);
      const c3 = s - 11 + (i % 3);
      mat[r3 * s + c3] = 2;
      mat[c3 * s + r3] = 2;
    }
  }

  // Finder & alignment patterns
  const gridA = a < 2 ? 2 : a;
  for (let gx = 1; gx <= gridA; gx += 1) {
    for (let gy = 1; gy <= gridA; gy += 1) {
      let ox;
      let oy;
      let pat;
      if (gx === 1 && gy === 1) {
        ox = 0; oy = 0;
        pat = [383, 321, 349, 349, 349, 321, 383, 256, 511];
      } else if (gx === 1 && gy === gridA) {
        ox = 0; oy = s - 8;
        pat = [256, 383, 321, 349, 349, 349, 321, 383];
      } else if (gx === gridA && gy === 1) {
        ox = s - 8; oy = 0;
        pat = [254, 130, 186, 186, 186, 130, 254, 0, 255];
      } else {
        const step = 2 * Math.floor((2 * (version + 1)) / (1 - gridA));
        ox = gx === 1 ? 4 : s - 9 + step * (gridA - gx);
        oy = gy === 1 ? 4 : s - 9 + step * (gridA - gy);
        pat = [31, 17, 21, 17, 31];
      }

      if (version !== 1 || gx + gy < 4) {
        for (let row = 0; row < pat.length; row += 1) {
          let mBits = pat[row];
          let col = 0;
          do {
            mat[(ox + col) * s + (oy + row)] = (mBits & 1) | 2;
            mBits >>= 1;
            col += 1;
          } while ((1 << col) <= pat[0]);
        }
      }
    }
  }

  // Interleave & place data + EC codewords in zig-zag order
  let x = s;
  let y = s - 1;
  for (let i = 0; i < ecOut; i += 1) {
    let baseC = 0;
    let baseK = 0;
    let stride = wordsGroup1 + 1;
    if (i >= dataCap) {
      baseC = dataCap; baseK = dataCap; stride = ec;
    } else if (i + blk - blocksGroup1 >= dataCap) {
      baseC = -blocksGroup1; baseK = baseC;
    } else if ((i % blk) >= blocksGroup1) {
      baseC = -blocksGroup1;
    } else {
      stride -= 1;
    }
    const cw = enc[baseC + ((i - baseK) % blk) * stride + Math.floor((i - baseK) / blk)];
    for (let bit = 7; bit >= 0; bit -= 1) {
      const skip = x < 6 ? 1 : 0;
      do {
        x -= 1;
        if (((1 & (x + 1)) ^ skip) !== 0) {
          if (((s - x - skip) & 2) !== 0) {
            if (y > 0) { y -= 1; x += 2; }
          } else if (y < s - 1) {
            y += 1; x += 2;
          }
        }
      } while ((mat[x * s + y] & 2) !== 0);
      if ((cw & (1 << bit)) !== 0) mat[x * s + y] = 1;
    }
  }

  // 7. Select best mask (0..7) using exact ModulQRcode penalty rules
  let bestMask = 0;
  let bestPenalty = 1000000;
  for (let mask = 0; mask <= 7; mask += 1) {
    let darkCount = 0;
    let prevRowStr = '';
    let penalty = 0;

    // Horizontal scan (rules 1, 2, 3, and dark count for rule 4)
    for (let ry = 0; ry < s; ry += 1) {
      let curVal = 0;
      let runLen = 0;
      let rowStr = '0000';
      for (let rx = 0; rx < s; rx += 1) {
        const bit = getPattern(mat, s, rx, ry, mask);
        darkCount += bit;
        rowStr += bit;
        if (curVal === bit) {
          runLen += 1;
          if (rx > 0 && prevRowStr.slice(rx + 3, rx + 5) === `${curVal}${curVal}`) {
            penalty += 3;
          }
        } else {
          if (runLen > 5) penalty += runLen - 2;
          curVal = 1 - curVal;
          runLen = 1;
        }
      }
      if (runLen > 5) penalty += runLen - 2;
      let pos = 3;
      const padded = `${rowStr}0000`;
      while (true) {
        const found = rowStr.indexOf('1011101', pos);
        if (found < 0) break;
        if (rowStr.slice(found - 4, found) === '0000' || padded.slice(found + 7, found + 11) === '0000') {
          penalty += 40;
        }
        pos = found + 4;
      }
      prevRowStr = rowStr;
    }

    // Vertical scan (rules 1 & 3)
    for (let rx = 0; rx < s; rx += 1) {
      let curVal = 0;
      let runLen = 0;
      let colStr = '0000';
      for (let ry = 0; ry < s; ry += 1) {
        const bit = getPattern(mat, s, rx, ry, mask);
        colStr += bit;
        if (curVal === bit) {
          runLen += 1;
        } else {
          if (runLen > 5) penalty += runLen - 2;
          curVal = 1 - curVal;
          runLen = 1;
        }
      }
      if (runLen > 5) penalty += runLen - 2;
      let pos = 3;
      const padded = `${colStr}0000`;
      while (true) {
        const found = colStr.indexOf('1011101', pos);
        if (found < 0) break;
        if (colStr.slice(found - 4, found) === '0000' || padded.slice(found + 7, found + 11) === '0000') {
          penalty += 40;
        }
        pos = found + 4;
      }
    }

    // Rule 4: dark/light balance
    penalty += Math.floor(Math.abs(10 - (20 * darkCount) / (s * s))) * 10;

    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
    }
  }

  // 8. Write BCH format information (level + mask)
  let fmtData = (((5 - lev) & 3) * 8 + bestMask) << 10;
  let fmtRem = fmtData;
  for (let i = 4; i >= 0; i -= 1) {
    if (fmtRem >= (1024 << i)) fmtRem ^= 1335 << i;
  }
  let fmtBits = fmtData ^ fmtRem ^ 21522;
  for (let j = 0; j < 15; j += 1) {
    const val = (fmtBits & 1) ^ 2;
    const hx = j < 8 ? s - j - 1 : (j === 8 ? 7 : 14 - j);
    const vy = j < 6 ? j : (j < 8 ? j + 1 : s + j - 15);
    mat[hx * s + 8] = val;
    mat[8 * s + vy] = val;
    fmtBits >>= 1;
  }

  // 9. Write BCH version information (version > 6)
  if (version > 6) {
    let verRem = version << 12;
    for (let i = 5; i >= 0; i -= 1) {
      if (verRem >= (4096 << i)) verRem ^= 7973 << i;
    }
    let verBits = verRem ^ (version << 12);
    for (let j = 0; j < 18; j += 1) {
      const val = (verBits & 1) ^ 2;
      const r3 = Math.floor(j / 3);
      const c3 = s + (j % 3) - 11;
      mat[r3 * s + c3] = val;
      mat[c3 * s + r3] = val;
      verBits >>= 1;
    }
  }

  // 10. Materialize final masked row-major bit array (data[row * size + col])
  const data = new Uint8Array(s * s);
  for (let ry = 0; ry < s; ry += 1) {
    const rowOff = ry * s;
    for (let rx = 0; rx < s; rx += 1) {
      data[rowOff + rx] = getPattern(mat, s, rx, ry, bestMask);
    }
  }

  return {
    size: s,
    data,
    version,
    level: LEVEL_NAMES[lev],
    mode: MODE_NAMES[mode],
    mask: bestMask,
  };
}

// ==================== Pure-JS 1-bit PNG Encoder (browser & Node identical) ====================
// Renders exact integer-scaled black/white PNG directly from the Excel QR matrix
// so Excel exports (.xlsx) contain 100% the exact same QR bits with zero blur.

const CRC32_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  CRC32_TABLE[n] = c >>> 0;
}

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) c = CRC32_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function adler32(bytes) {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function writeU32BE(buf, offset, val) {
  buf[offset] = (val >>> 24) & 0xFF;
  buf[offset + 1] = (val >>> 16) & 0xFF;
  buf[offset + 2] = (val >>> 8) & 0xFF;
  buf[offset + 3] = val & 0xFF;
}

function pngChunk(type, payload) {
  const chunk = new Uint8Array(12 + payload.length);
  writeU32BE(chunk, 0, payload.length);
  for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(payload, 8);
  const crc = crc32(chunk.subarray(4, 8 + payload.length));
  writeU32BE(chunk, 8 + payload.length, crc);
  return chunk;
}

function zlibStore(raw) {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  out[0] = 0x78; // CMF: deflate, 32K window
  out[1] = 0x01; // FLG: no dict, check bits
  let inPos = 0;
  let outPos = 2;
  for (let b = 0; b < blockCount; b += 1) {
    const len = Math.min(maxBlock, raw.length - inPos);
    const isLast = b === blockCount - 1 ? 1 : 0;
    out[outPos] = isLast; // BFINAL | BTYPE=00 (stored)
    out[outPos + 1] = len & 0xFF;
    out[outPos + 2] = (len >>> 8) & 0xFF;
    const nlen = (~len) & 0xFFFF;
    out[outPos + 3] = nlen & 0xFF;
    out[outPos + 4] = (nlen >>> 8) & 0xFF;
    outPos += 5;
    out.set(raw.subarray(inPos, inPos + len), outPos);
    inPos += len;
    outPos += len;
  }
  writeU32BE(out, outPos, adler32(raw));
  return out;
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

/**
 * Render QR matrix to a crisp 1-bit monochrome PNG (base64, without data URL prefix).
 * Each module is rendered at exact integer `scale` pixels with zero anti-aliasing.
 */
export function qrMatrixToPngBase64(matrix, scale = 10, marginModules = 0) {
  const { size, data } = matrix;
  const totalMod = size + marginModules * 2;
  const px = totalMod * scale;
  const rowBytes = Math.ceil(px / 8);
  const stride = 1 + rowBytes; // 1 filter byte (0=None) + packed 1-bit pixels
  const raw = new Uint8Array(px * stride);
  // Fill pixel bytes with 0xFF (white=1 in 1-bit grayscale); filter bytes remain 0x00
  for (let y = 0; y < px; y += 1) {
    raw.fill(0xFF, y * stride + 1, (y + 1) * stride);
  }

  for (let r = 0; r < size; r += 1) {
    const rowOff = r * size;
    const yStart = (r + marginModules) * scale;
    // Build one pixel scanline for module row `r`, then copy `scale - 1` times
    const firstRowStart = yStart * stride + 1;
    for (let c = 0; c < size; c += 1) {
      if (!data[rowOff + c]) continue;
      const xStart = (c + marginModules) * scale;
      for (let dx = 0; dx < scale; dx += 1) {
        const x = xStart + dx;
        raw[firstRowStart + (x >>> 3)] &= ~(0x80 >>> (x & 7));
      }
    }
    const template = raw.subarray(firstRowStart, firstRowStart + rowBytes);
    for (let dy = 1; dy < scale; dy += 1) {
      raw.set(template, (yStart + dy) * stride + 1);
    }
  }

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, px);
  writeU32BE(ihdr, 4, px);
  ihdr[8] = 1; // bit depth: 1-bit
  ihdr[9] = 0; // color type: grayscale (0=black, 1=white)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIHDR = pngChunk('IHDR', ihdr);
  const cIDAT = pngChunk('IDAT', zlibStore(raw));
  const cIEND = pngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + cIHDR.length + cIDAT.length + cIEND.length);
  let pos = 0;
  for (const part of [sig, cIHDR, cIDAT, cIEND]) {
    png.set(part, pos);
    pos += part.length;
  }
  return bytesToBase64(png);
}
