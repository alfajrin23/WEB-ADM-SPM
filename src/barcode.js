import { createExcelQrMatrix, qrMatrixToPngBase64 } from './qr-excel.js';
import { escapeHtml as esc, icon, integer } from './helpers.js';

export const BARCODE_COLS = 3;
export const BARCODE_ROWS = 9;
export const BARCODE_PER_PAGE = BARCODE_COLS * BARCODE_ROWS; // 27 labels per A4 sheet

const DRAFT_STORAGE_KEY = 'spm-barcode-draft:v1';
const STANDARDS_STORAGE_KEY = 'spm-barcode-standards:v1';

// Built-in standard qty/ikat catalog learned from BARCODE_DELIVERY.xlsb (35 unambiguous items).
// Keys are matched normalized (uppercase, punctuation/spacing stripped) so variations like
// "LAYER SEGI 3 TYPE C" vs "LAYER SEGI-3 TYPE C" or "PT. 37" vs "PT-37" match automatically.
export const BUILTIN_PACK_STANDARDS = [
  ['BOTTOM - HINO HJP', 5],
  ['BOTTOM A/F 68', 5],
  ['BOTTOM CARTON A/F PT-56', 5],
  ['BOTTOM CARTON S/F HIACE', 5],
  ['BOX A/F TYT HI ACE', 5],
  ['BOX AIR FREIGHT 13', 5],
  ['BOX TYPE C', 5],
  ['CORNER POST SEGI 3 A/F PT-56', 50],
  ['L. SEGI 3 AIR FREIGHT 13', 40],
  ['L. SEGI 8 A/F TYT HI ACE', 50],
  ['L.SEGI 3 A/F TYT HI ACE', 50],
  ['LAYER SEGI 3 A/F 68', 50],
  ['LAYER SEGI 4 S/F HIACE', 20],
  ['LAYER SEGI 8 A/F 68', 50],
  ['LAYER SEGI 8 A/F PRIUS PT-56', 50],
  ['LAYER SEGI 8 AIR FREIGHT 13', 20],
  ['LAYER SEGI-3 TYPE C', 60],
  ['LINNING - HINO HJP', 10],
  ['LINNING A/F TYT HI ACE', 10],
  ['LINNING AIR FREIGHT 13', 10],
  ['LINNING S/F HIACE', 10],
  ['SEGI 3 - HINO HJP', 30],
  ['SEGI 3 K250 (E) S/F HIACE', 40],
  ['SEGI 3 T150 (Z) S/F HIACE', 20],
  ['SEGI 3 T250 (A) S/F HIACE', 40],
  ['SEGI 3 T250 KHUSUS (D) HIACE', 40],
  ['SEGI 7 - HINO HJP', 20],
  ['TOP - HINO HJP', 5],
  ['TOP A/F TYT HI ACE', 10],
  ['TOP AIR FREIGHT 13', 5],
  ['TOP CARTON A/F PT-56', 10],
  ['TOP CARTON S/F HIACE', 5],
  ['TOP POLYTENER PT-37 NEW', 5],
  ['TOP POLYTENER PT-56 NEW', 10],
  ['TOP TYPE C', 10],
];

// Packing list sample matching DO 12593 (16 items, 2.190 Pcs, 97 Pack = 4 halaman A4 3x9)
export const SAMPLE_PACKING_LIST = [
  { noDo: '12593', description: 'BOTTOM - HINO HJP', orderDeliv: 20, pack: 4 },
  { noDo: '12593', description: 'BOTTOM CARTON S/F HIACE', orderDeliv: 40, pack: 8 },
  { noDo: '12593', description: 'LAYER SEGI 4 S/F HIACE', orderDeliv: 160, pack: 8 },
  { noDo: '12593', description: 'LAYER SEGI 3 TYPE C', orderDeliv: 420, pack: 7 },
  { noDo: '12593', description: 'LINNING - HINO HJP', orderDeliv: 40, pack: 4 },
  { noDo: '12593', description: 'LINNING S/F HIACE', orderDeliv: 80, pack: 8 },
  { noDo: '12593', description: 'SEGI 3 - HINO HJP', orderDeliv: 120, pack: 4 },
  { noDo: '12593', description: 'SEGI 3 K250 (E)  S/F HIACE', orderDeliv: 320, pack: 8 },
  { noDo: '12593', description: 'SEGI 3 T150 (Z)  S/F HIACE', orderDeliv: 160, pack: 8 },
  { noDo: '12593', description: 'SEGI 3 T250 (A) S/F HIACE', orderDeliv: 160, pack: 4 },
  { noDo: '12593', description: 'SEGI 3 T250 KHUSUS (D)  HIACE', orderDeliv: 480, pack: 12 },
  { noDo: '12593', description: 'SEGI 7 - HINO HJP', orderDeliv: 80, pack: 4 },
  { noDo: '12593', description: 'TOP - HINO HJP', orderDeliv: 20, pack: 4 },
  { noDo: '12593', description: 'TOP CARTON S/F HIACE', orderDeliv: 40, pack: 8 },
  { noDo: '12593', description: 'TOP POLYTENER PT. 37 NEW', orderDeliv: 10, pack: 2 },
  { noDo: '12593', description: 'TOP POLYTENER PT-56 NEW', orderDeliv: 40, pack: 4 },
];

// Sample demonstrating uneven pack remainders from BARCODE_DELIVERY.xlsb
export const SAMPLE_UNEVEN_LIST = [
  { noDo: '12430', description: 'LAYER SEGI 8 AIR FREIGHT 13', orderDeliv: 150, pack: 8 },
  { noDo: '12532', description: 'LAYER SEGI 8 A/F PRIUS PT-56', orderDeliv: 130, pack: 3 },
  { noDo: '12532', description: 'CORNER POST SEGI 3 A/F PT-56', orderDeliv: 520, pack: 11 },
];

let uidCounter = 1;
export function nextBarcodeRowId() {
  uidCounter += 1;
  return `bc_${Date.now().toString(36)}_${uidCounter.toString(36)}`;
}

export function sanitizeBarcodeDescription(value = '') {
  return String(value ?? '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

export function normalizeDescriptionKey(description = '') {
  return String(description || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const BUILTIN_STANDARDS_MAP = new Map(
  BUILTIN_PACK_STANDARDS.map(([label, qty]) => [normalizeDescriptionKey(label), { label, qty, builtin: true }]),
);

export function loadCustomStandards() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = JSON.parse(localStorage.getItem(STANDARDS_STORAGE_KEY) || '{}');
    if (!raw || typeof raw !== 'object') return {};
    const clean = {};
    for (const [key, entry] of Object.entries(raw)) {
      const qty = Number(entry?.qty ?? entry);
      const label = String(entry?.label || key).trim();
      const norm = normalizeDescriptionKey(label || key);
      if (norm && Number.isFinite(qty) && qty > 0) {
        clean[norm] = { label, qty: Math.round(qty * 100) / 100 };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveCustomStandards(customStandards) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STANDARDS_STORAGE_KEY, JSON.stringify(customStandards || {}));
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

export function listAllStandards(customStandards = {}) {
  const merged = new Map();
  for (const [key, entry] of BUILTIN_STANDARDS_MAP.entries()) {
    merged.set(key, { key, label: entry.label, qty: entry.qty, source: 'bawaan' });
  }
  for (const [key, entry] of Object.entries(customStandards || {})) {
    const norm = normalizeDescriptionKey(entry?.label || key);
    if (!norm) continue;
    merged.set(norm, {
      key: norm,
      label: String(entry?.label || key).trim(),
      qty: Number(entry?.qty) || 0,
      source: BUILTIN_STANDARDS_MAP.has(norm) ? 'diubah' : 'kustom',
    });
  }
  return [...merged.values()].sort((a, b) => a.label.localeCompare(b.label, 'id-ID'));
}

export function findStandardQty(description, customStandards = {}) {
  const norm = normalizeDescriptionKey(description);
  if (!norm) return null;
  if (customStandards && customStandards[norm]?.qty > 0) {
    return Number(customStandards[norm].qty);
  }
  const compact = norm.replace(/\s+/g, '');
  if (customStandards) {
    for (const [key, entry] of Object.entries(customStandards)) {
      if (key.replace(/\s+/g, '') === compact && entry?.qty > 0) return Number(entry.qty);
    }
  }
  const direct = BUILTIN_STANDARDS_MAP.get(norm);
  if (direct) return direct.qty;
  for (const [key, entry] of BUILTIN_STANDARDS_MAP.entries()) {
    if (key.replace(/\s+/g, '') === compact) return entry.qty;
  }
  return null;
}

function roundQty(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 1000) / 1000;
}

export function formatQtyToken(value) {
  const num = roundQty(value);
  if (Number.isInteger(num)) return String(num);
  return String(num);
}

/**
 * Compute per-pack quantities matching factory cardboard bundle packing rules:
 * 1. Exact division (Q % P === 0) -> P equal packs of Q / P.
 * 2. Uneven division (Q % P !== 0) -> prefer (P - 1) full standard packs + 1 smaller remainder pack:
 *    - explicit standard qty (if supplied)
 *    - known item standard qty (custom or Excel catalog) if feasible: S*(P-1) < Q < S*P
 *    - smallest nice factory multiple of 10 strictly in (Q/P, Q/(P-1))
 *    - smallest nice factory multiple of 5 strictly in (Q/P, Q/(P-1))
 *    - Math.ceil(Q / P) if feasible
 *    - otherwise balanced floor/ceil distribution
 */
export function computePackQuantities(orderDeliv, pack, description = '', customStandards = {}, explicitStdQty = null) {
  const total = roundQty(Number(orderDeliv) || 0);
  const count = Math.max(0, Math.floor(Number(pack) || 0));

  if (count <= 0) {
    return { packQtys: [], splitReason: 'invalid', stdQtyUsed: null, isUneven: false };
  }
  if (total <= 0) {
    return { packQtys: Array(count).fill(0), splitReason: 'invalid', stdQtyUsed: null, isUneven: false };
  }
  if (count === 1) {
    return { packQtys: [total], splitReason: 'even', stdQtyUsed: total, isUneven: false };
  }

  // If user explicitly provided a standard bundle size for this row
  const forcedStd = Number(explicitStdQty);
  if (Number.isFinite(forcedStd) && forcedStd > 0) {
    const std = roundQty(forcedStd);
    if (std * (count - 1) < total) {
      const rem = roundQty(total - std * (count - 1));
      const qtys = [...Array(count - 1).fill(std), rem];
      const uneven = qtys.some((q) => q !== qtys[0]);
      return { packQtys: qtys, splitReason: uneven ? 'manual-std' : 'even', stdQtyUsed: std, isUneven: uneven };
    }
    // User forced a stdQty where fewer than `count` packs already cover `total`
    const qtys = [];
    let left = total;
    for (let i = 0; i < count; i += 1) {
      if (left <= 0) qtys.push(0);
      else if (left >= std) { qtys.push(std); left = roundQty(left - std); }
      else { qtys.push(roundQty(left)); left = 0; }
    }
    return { packQtys: qtys, splitReason: 'manual-std-overflow', stdQtyUsed: std, isUneven: true };
  }

  // Exact integer division (common case: e.g. 420 / 7 = 60)
  if (Number.isInteger(total) && total % count === 0) {
    const each = total / count;
    return { packQtys: Array(count).fill(each), splitReason: 'even', stdQtyUsed: each, isUneven: false };
  }

  // Check if Q < P (impossible to give every pack >= 1 integer pcs)
  if (Number.isInteger(total) && total < count) {
    const qtys = Array.from({ length: count }, (_, idx) => (idx < total ? 1 : 0));
    return { packQtys: qtys, splitReason: 'qty-lt-pack', stdQtyUsed: 1, isUneven: true };
  }

  const isFeasibleStd = (std) => std > 0 && std * (count - 1) < total && total < std * count;

  // 1. Known item standard qty/ikat (user custom standards take priority over Excel catalog)
  const knownStd = findStandardQty(description, customStandards);
  if (knownStd && isFeasibleStd(knownStd)) {
    const rem = roundQty(total - knownStd * (count - 1));
    return {
      packQtys: [...Array(count - 1).fill(knownStd), rem],
      splitReason: 'standard',
      stdQtyUsed: knownStd,
      isUneven: true,
    };
  }

  // Strictly integer range for S: floor(Q/P) + 1 <= S <= ceil(Q/(P-1)) - 1
  if (Number.isInteger(total)) {
    const minS = Math.floor(total / count) + 1;
    const maxS = Math.ceil(total / (count - 1)) - 1;

    if (minS <= maxS) {
      // 2. Smallest multiple of 10 in [minS, maxS] (covers 10, 20, 30, 40, 50, 60, 100...)
      const firstMul10 = Math.ceil(minS / 10) * 10;
      if (firstMul10 <= maxS) {
        const rem = total - firstMul10 * (count - 1);
        return {
          packQtys: [...Array(count - 1).fill(firstMul10), rem],
          splitReason: 'multiple-10',
          stdQtyUsed: firstMul10,
          isUneven: true,
        };
      }

      // 3. Smallest multiple of 5 in [minS, maxS] (covers 5, 15, 25, 35...)
      const firstMul5 = Math.ceil(minS / 5) * 5;
      if (firstMul5 <= maxS) {
        const rem = total - firstMul5 * (count - 1);
        return {
          packQtys: [...Array(count - 1).fill(firstMul5), rem],
          splitReason: 'multiple-5',
          stdQtyUsed: firstMul5,
          isUneven: true,
        };
      }

      // 4. Default ceil(Q / P) giving (P - 1) full packs + 1 smaller remainder pack
      const rem = total - minS * (count - 1);
      return {
        packQtys: [...Array(count - 1).fill(minS), rem],
        splitReason: 'ceil',
        stdQtyUsed: minS,
        isUneven: true,
      };
    }

    // 5. Fallback when no single S gives strictly smaller last pack (e.g. Q=10, P=6)
    const base = Math.floor(total / count);
    const extra = total % count;
    const qtys = Array.from({ length: count }, (_, idx) => (idx < extra ? base + 1 : base));
    return {
      packQtys: qtys,
      splitReason: 'balanced',
      stdQtyUsed: base + (extra > 0 ? 1 : 0),
      isUneven: extra > 0,
    };
  }

  // Non-integer Order Deliv fallback
  const exactEach = roundQty(total / count);
  if (roundQty(exactEach * count) === total) {
    return { packQtys: Array(count).fill(exactEach), splitReason: 'even', stdQtyUsed: exactEach, isUneven: false };
  }
  const head = Array(count - 1).fill(exactEach);
  const rem = roundQty(total - exactEach * (count - 1));
  return { packQtys: [...head, rem], splitReason: 'ceil', stdQtyUsed: exactEach, isUneven: true };
}

export function createBarcodeItem(raw, customStandards = {}) {
  const noDo = String(raw?.noDo ?? '').trim();
  const description = sanitizeBarcodeDescription(raw?.description);
  const orderDeliv = Math.max(0, roundQty(Number(raw?.orderDeliv) || 0));
  const pack = Math.max(0, Math.floor(Number(raw?.pack) || 0));
  const startSeq = Math.max(1, Math.floor(Number(raw?.startSeq) || 1));

  if (Array.isArray(raw?.packQtys) && raw.packQtys.length > 0 && raw.mode === 'custom') {
    const cleanQtys = raw.packQtys.map((q) => Math.max(0, roundQty(Number(q) || 0)));
    return {
      id: raw.id || nextBarcodeRowId(),
      noDo,
      description,
      orderDeliv,
      pack: cleanQtys.length,
      startSeq,
      packQtys: cleanQtys,
      mode: 'custom',
      splitReason: 'custom',
      stdQtyUsed: cleanQtys[0] || null,
      labelOverrides: raw.labelOverrides && typeof raw.labelOverrides === 'object' ? { ...raw.labelOverrides } : {},
    };
  }

  const calc = computePackQuantities(orderDeliv, pack, description, customStandards, raw?.explicitStdQty ?? null);
  return {
    id: raw?.id || nextBarcodeRowId(),
    noDo,
    description,
    orderDeliv,
    pack,
    startSeq,
    packQtys: calc.packQtys,
    mode: raw?.explicitStdQty ? 'custom' : 'auto',
    splitReason: calc.splitReason,
    stdQtyUsed: calc.stdQtyUsed,
    labelOverrides: raw?.labelOverrides && typeof raw.labelOverrides === 'object' ? { ...raw.labelOverrides } : {},
  };
}

export function loadBarcodeDraft(customStandards = {}) {
  try {
    if (typeof localStorage === 'undefined') return null;
    const saved = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) || 'null');
    if (!saved || !Array.isArray(saved.items)) return null;
    return {
      defaultDo: String(saved.defaultDo || '').trim(),
      items: saved.items.map((item) => createBarcodeItem(item, customStandards)),
    };
  } catch {
    return null;
  }
}

export function saveBarcodeDraft(barcodeState) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({
      defaultDo: barcodeState.defaultDo || '',
      items: (barcodeState.items || []).map((item) => ({
        id: item.id,
        noDo: item.noDo,
        description: item.description,
        orderDeliv: item.orderDeliv,
        pack: item.pack,
        startSeq: item.startSeq,
        packQtys: item.packQtys,
        mode: item.mode,
        labelOverrides: item.labelOverrides || {},
      })),
    }));
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

export function summarizePackQtys(packQtys = []) {
  if (!packQtys.length) return '—';
  const runs = [];
  for (const raw of packQtys) {
    const qty = formatQtyToken(raw);
    const prev = runs[runs.length - 1];
    if (prev && prev.qty === qty) prev.count += 1;
    else runs.push({ qty, count: 1 });
  }
  return runs.map((run) => `${run.count}×${run.qty}`).join(' + ');
}

export function sumPackQtys(packQtys = []) {
  return roundQty(packQtys.reduce((acc, q) => acc + (Number(q) || 0), 0));
}

export function itemStatus(item) {
  const hasCore = Boolean(item.noDo && item.description && item.pack > 0 && item.orderDeliv > 0);
  if (!hasCore) return { kind: 'error', label: 'Belum lengkap', delta: 0, totalPackQty: sumPackQtys(item.packQtys) };
  const totalPackQty = sumPackQtys(item.packQtys);
  const delta = roundQty(totalPackQty - item.orderDeliv);
  const hasZero = item.packQtys.some((q) => (Number(q) || 0) <= 0);
  if (delta !== 0) {
    const sign = delta > 0 ? '+' : '';
    return { kind: 'mismatch', label: `Selisih ${sign}${formatQtyToken(delta)}`, delta, totalPackQty };
  }
  if (hasZero) return { kind: 'warn', label: 'Ada ikat 0', delta: 0, totalPackQty };
  const distinct = new Set(item.packQtys.map(formatQtyToken));
  if (distinct.size > 1) {
    return {
      kind: 'uneven',
      label: item.mode === 'custom' ? 'Diedit · sisa' : 'Ada sisa',
      delta: 0,
      totalPackQty,
    };
  }
  if (item.mode === 'custom') return { kind: 'custom', label: 'Diedit', delta: 0, totalPackQty };
  return { kind: 'ok', label: 'Rata', delta: 0, totalPackQty };
}

export function formatSeq3(number) {
  const n = Math.max(1, Math.floor(Number(number) || 1));
  return String(n).padStart(3, '0');
}

/**
 * Parse a quick shorthand qty pattern entered by user in the pack editor, e.g.:
 * - "50, 50, 30" -> [50, 50, 30]
 * - "7*20, 10" or "7x20 + 1x10" -> [20, 20, 20, 20, 20, 20, 20, 10]
 * - "20 20 20 10" -> [20, 20, 20, 10]
 */
export function parsePackPattern(text = '') {
  const cleaned = String(text || '').trim();
  if (!cleaned) return [];
  const tokens = cleaned.split(/[,;+\n]+/).map((t) => t.trim()).filter(Boolean);
  const result = [];
  for (const token of tokens) {
    const repeatMatch = token.match(/^(\d+)\s*[xX×*]\s*(\d+(?:[.,]\d+)?)$/);
    if (repeatMatch) {
      const times = Math.min(500, Math.max(0, Number(repeatMatch[1])));
      const qty = parseFlexibleNumber(repeatMatch[2]);
      if (times > 0 && qty !== null && qty >= 0) {
        for (let i = 0; i < times; i += 1) result.push(qty);
      } else {
        return null;
      }
    } else {
      const subTokens = token.split(/\s+/).filter(Boolean);
      for (const sub of subTokens) {
        const num = parseFlexibleNumber(sub);
        if (num === null || num < 0) return null;
        result.push(num);
      }
    }
  }
  return result.length ? result : null;
}

export function parseFlexibleNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? roundQty(raw) : null;
  // Strip checkmarks (✓, √, ✔, leading V/v before digits) and units like Pcs/Pack
  let str = String(raw ?? '')
    .trim()
    .replace(/^[✓✔√vV]+\s*(?=\d)/, '')
    .replace(/\s*(pcs|pc|pack|pck|ikat|ikt|box|set|koli|colly|unit|kg)\.?$/i, '')
    .trim();
  if (!str) return null;
  if (!/^-?[\d.,]+$/.test(str)) return null;
  const dot = str.lastIndexOf('.');
  const comma = str.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    str = dot > comma ? str.replace(/,/g, '') : str.replace(/\./g, '').replace(',', '.');
  } else if (comma >= 0) {
    const dec = str.length - comma - 1;
    // "1,200" (3 digits after comma) is thousands separator; "2,5" is decimal
    str = dec === 3 ? str.replace(/,/g, '') : str.replace(',', '.');
  } else if (dot >= 0) {
    const dec = str.length - dot - 1;
    // "2.190" or "1.000.000" is Indonesian thousands separator
    str = dec === 3 || (str.match(/\./g) || []).length > 1 ? str.replace(/\./g, '') : str;
  }
  const num = Number(str);
  return Number.isFinite(num) ? roundQty(num) : null;
}

function splitCsvLine(line, delimiter = ',') {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function splitRowLineWithMeta(line) {
  if (line.includes('\t')) {
    return {
      delimiter: 'tab',
      cells: line.split('\t').map((c) => c.replace(/^"(.*)"$/, '$1').replace(/""/g, '"').trim()),
    };
  }
  if (line.includes(';')) return { delimiter: 'semicolon', cells: splitCsvLine(line, ';') };
  if (line.includes('|')) {
    return {
      delimiter: 'pipe',
      cells: line.split('|').map((c) => c.trim()).filter((_, idx, arr) => {
        if ((idx === 0 || idx === arr.length - 1) && arr[idx] === '') return false;
        return true;
      }),
    };
  }
  if (line.includes(',')) return { delimiter: 'comma', cells: splitCsvLine(line, ',') };
  const trimmed = line.trim();
  if (/\s{3,}/.test(trimmed)) {
    const wideCells = trimmed.split(/\s{3,}/).map((c) => c.trim());
    if (wideCells.length >= 3) return { delimiter: 'space3', cells: wideCells };
  }
  return { delimiter: 'space2', cells: trimmed.split(/\s{2,}/).map((c) => c.trim()) };
}

function detectHeaderMap(cells) {
  const norm = cells.map((c) => String(c || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  const findCol = (patterns) => norm.findIndex((h) => patterns.some((re) => re.test(h)));
  const descIdx = findCol([/\bdescription\b/, /\bdeskripsi\b/, /\bdesc\b/, /\bnama barang\b/, /\bpart name\b/, /\bitem\b/, /\bbarang\b/]);
  const delivIdx = findCol([/\border deliv\b/, /\bqty deliv\b/, /\bdelivery\b/, /\bdeliv\b/, /\border qty\b/, /\bqty\b/, /\bjumlah\b/, /\border\b/]);
  const packIdx = findCol([/\bpack\b/, /\bikat\b/, /\bkoli\b/, /\bcolly\b/, /\bbundle\b/, /\bctn\b/, /\bpallet\b/]);
  const doIdx = findCol([/\bno do\b/, /\bnomor do\b/, /\bdo no\b/, /^do$/]);

  const matchedCount = [doIdx, descIdx, delivIdx, packIdx].filter((i) => i >= 0).length;
  if (matchedCount >= 2 && descIdx >= 0 && (delivIdx >= 0 || packIdx >= 0)) {
    return { doIdx, descIdx, delivIdx, packIdx };
  }
  // Check second-line split header like "Order" / "Deliv"
  if (norm.some((h) => /^no do$|^description$|^order deliv$|^pack$/.test(h))) {
    return { doIdx, descIdx, delivIdx, packIdx };
  }
  return null;
}

function isSummaryRow(cells) {
  const joined = cells.map((c) => String(c || '').trim()).filter(Boolean).join(' ').toUpperCase();
  return /^(GRAND\s+)?TOTAL\b|^SUB\s*TOTAL\b|^JUMLAH\b/.test(joined);
}

function isUnitToken(value) {
  return /^(pcs|pc|set|box|sheet|sht|unit|buah|bh|lembar|lbr|roll|kg|gr|pack|ikat)$/i.test(String(value || '').trim());
}

function isPureRowNumber(value) {
  return /^\d{1,4}\.?$/.test(String(value || '').trim());
}

function isLikelyDateToken(value) {
  const s = String(value || '').trim();
  return /^\d{1,2}[-/ ](?:jan|feb|mar|apr|may|mei|jun|jul|aug|agu|sep|oct|okt|nov|dec|des|\d{1,2})[-/ ]\d{2,4}$/i.test(s)
    || /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/**
 * Parse a 2D array of string/number cells (from clipboard paste OR Excel sheet)
 * into barcode items + parse summary.
 */
export function parseBarcodeRows(rawRows, { defaultDo = '', customStandards = {}, rowDelimiters = null } = {}) {
  const items = [];
  const warnings = [];
  let skippedHeaders = 0;
  let skippedTotals = 0;
  let headerMap = null;
  let headerColCount = 0;
  let lastDo = String(defaultDo || '').trim();

  // Handle Excel 2-row headers (e.g., "Order" in row 1, "Deliv" in row 2)
  const entries = [];
  for (let idx = 0; idx < rawRows.length; idx += 1) {
    const r = rawRows[idx];
    if (Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== '')) {
      entries.push({ row: r, delimiter: Array.isArray(rowDelimiters) ? rowDelimiters[idx] : null });
    }
  }

  for (let i = 0; i < entries.length; i += 1) {
    const rowDelimiter = entries[i].delimiter;
    const cells = entries[i].row.map((c) => String(c ?? '').trim());
    if (isSummaryRow(cells)) {
      skippedTotals += 1;
      continue;
    }

    if (!headerMap) {
      const detected = detectHeaderMap(cells);
      if (detected) {
        headerMap = detected;
        headerColCount = cells.length;
        skippedHeaders += 1;
        continue;
      }
      // Try combining row i and row i+1 if multi-line header ("Order" + "Deliv")
      if (i + 1 < entries.length && entries[i].row.length >= 4) {
        const nextRow = entries[i + 1].row;
        const combined = cells.map((c, col) => `${c} ${String(nextRow[col] ?? '').trim()}`.trim());
        const det2 = detectHeaderMap(combined);
        if (det2 && nextRow.every((c) => parseFlexibleNumber(c) === null || String(c).trim() === '')) {
          headerMap = det2;
          headerColCount = cells.length;
          skippedHeaders += 2;
          i += 1;
          continue;
        }
      }
    } else if (detectHeaderMap(cells)) {
      skippedHeaders += 1;
      continue;
    }

    let noDo = '';
    let description = '';
    let orderDeliv = null;
    let pack = null;

    if (headerMap && headerMap.descIdx >= 0 && headerMap.delivIdx >= 0 && headerMap.packIdx >= 0) {
      let mappedCells = cells;
      if (
        rowDelimiter === 'space2'
        && headerColCount > 0
        && cells.length > headerColCount
        && headerMap.descIdx < headerMap.delivIdx
        && parseFlexibleNumber(cells[headerMap.delivIdx]) === null
      ) {
        const extra = cells.length - headerColCount;
        mappedCells = [
          ...cells.slice(0, headerMap.descIdx),
          cells.slice(headerMap.descIdx, headerMap.descIdx + extra + 1).join('  '),
          ...cells.slice(headerMap.descIdx + extra + 1),
        ];
      }
      noDo = headerMap.doIdx >= 0 ? (mappedCells[headerMap.doIdx] || '') : '';
      description = mappedCells[headerMap.descIdx] || '';
      orderDeliv = parseFlexibleNumber(mappedCells[headerMap.delivIdx]);
      pack = parseFlexibleNumber(mappedCells[headerMap.packIdx]);
      // Handle stray checkmark cell shifting values right by 0 or included in same cell
      if (orderDeliv === null && /^[✓✔√vV]+$/.test(mappedCells[headerMap.delivIdx] || '') && headerMap.delivIdx + 1 < mappedCells.length) {
        orderDeliv = parseFlexibleNumber(mappedCells[headerMap.delivIdx + 1]);
      }
    } else {
      // Headerless smart extraction supporting:
      // - 3 cols: Description | Order Deliv | Pack (uses defaultDo / previous DO)
      // - 4 cols: No DO | Description | Order Deliv | Pack
      // - 5 cols with row no: NO | No DO | Description | Order Deliv | Pack
      // - 5 cols with Unit: No DO | Description | Order Deliv | Unit | Pack
      // - 11-12 cols full Packing List (like uploaded photo):
      //   [NO, No DO, No PO, Date, Description, Order Deliv, Unit, Price, Amount, Nett, Gross, Pack]
      // - Unquoted CSV with comma inside Description: No DO, DESC PART 1, DESC PART 2, Order Deliv, Pack
      const nonEmpty = cells.filter((c) => c !== '' && !/^[✓✔√]$/.test(c));
      if (nonEmpty.length < 3) {
        warnings.push(`Baris ${i + 1}: kolom kurang dari 3 ("${cells.join(' | ').slice(0, 60)}")`);
        continue;
      }

      if (nonEmpty.length >= 10) {
        // Full packing list detection (find Date column or Unit column)
        const datePos = nonEmpty.findIndex((c) => isLikelyDateToken(c));
        const unitPos = nonEmpty.findIndex((c, idx) => idx >= 3 && isUnitToken(c));
        if (datePos >= 1 && unitPos > datePos + 1) {
          noDo = isPureRowNumber(nonEmpty[0]) && datePos >= 3 ? nonEmpty[1] : nonEmpty[0];
          description = nonEmpty.slice(datePos + 1, unitPos - 1).join(rowDelimiter === 'space2' ? '  ' : ' ');
          orderDeliv = parseFlexibleNumber(nonEmpty[unitPos - 1]);
          pack = parseFlexibleNumber(nonEmpty[nonEmpty.length - 1]);
        } else if (unitPos >= 3) {
          noDo = isPureRowNumber(nonEmpty[0]) ? nonEmpty[1] : nonEmpty[0];
          description = nonEmpty[unitPos - 2];
          orderDeliv = parseFlexibleNumber(nonEmpty[unitPos - 1]);
          pack = parseFlexibleNumber(nonEmpty[nonEmpty.length - 1]);
        }
      }

      if (orderDeliv === null || pack === null || !description) {
        // Check 3 cols: [Description, Order Deliv, Pack]
        if (nonEmpty.length === 3) {
          const n1 = parseFlexibleNumber(nonEmpty[1]);
          const n2 = parseFlexibleNumber(nonEmpty[2]);
          if (n1 !== null && n2 !== null) {
            noDo = '';
            description = nonEmpty[0];
            orderDeliv = n1;
            pack = n2;
          }
        } else if (nonEmpty.length === 4) {
          if (
            rowDelimiter === 'space2'
            && /\s/.test(nonEmpty[0])
            && parseFlexibleNumber(nonEmpty[2]) !== null
            && parseFlexibleNumber(nonEmpty[3]) !== null
          ) {
            // 3-column space-delimited paste where Description contained an internal double space
            noDo = '';
            description = nonEmpty.slice(0, 2).join('  ');
            orderDeliv = parseFlexibleNumber(nonEmpty[2]);
            pack = parseFlexibleNumber(nonEmpty[3]);
          } else {
            noDo = nonEmpty[0];
            description = nonEmpty[1];
            orderDeliv = parseFlexibleNumber(nonEmpty[2]);
            pack = parseFlexibleNumber(nonEmpty[3]);
          }
        } else if (nonEmpty.length === 5) {
          if (isUnitToken(nonEmpty[3])) {
            // No DO | Description | Order Deliv | Unit | Pack
            noDo = nonEmpty[0];
            description = nonEmpty[1];
            orderDeliv = parseFlexibleNumber(nonEmpty[2]);
            pack = parseFlexibleNumber(nonEmpty[4]);
          } else if (isPureRowNumber(nonEmpty[0]) && parseFlexibleNumber(nonEmpty[2]) === null) {
            // NO | No DO | Description | Order Deliv | Pack
            noDo = nonEmpty[1];
            description = nonEmpty[2];
            orderDeliv = parseFlexibleNumber(nonEmpty[3]);
            pack = parseFlexibleNumber(nonEmpty[4]);
          } else {
            // Unquoted comma inside description, or double space inside space-delimited description
            noDo = nonEmpty[0];
            pack = parseFlexibleNumber(nonEmpty[nonEmpty.length - 1]);
            orderDeliv = parseFlexibleNumber(nonEmpty[nonEmpty.length - 2]);
            description = nonEmpty.slice(1, -2).join(rowDelimiter === 'space2' ? '  ' : ', ');
          }
        } else {
          // Strip trailing unit if present between Order Deliv and Pack
          const lastNum = parseFlexibleNumber(nonEmpty[nonEmpty.length - 1]);
          const prevToken = nonEmpty[nonEmpty.length - 2];
          const prevNum = isUnitToken(prevToken)
            ? parseFlexibleNumber(nonEmpty[nonEmpty.length - 3])
            : parseFlexibleNumber(prevToken);
          if (lastNum !== null && prevNum !== null) {
            const hasRowNo = isPureRowNumber(nonEmpty[0]) && nonEmpty.length >= 6 && /^\d{3,}$/.test(nonEmpty[1]);
            const startDesc = hasRowNo ? 2 : 1;
            const endDesc = isUnitToken(prevToken) ? nonEmpty.length - 3 : nonEmpty.length - 2;
            noDo = hasRowNo ? nonEmpty[1] : nonEmpty[0];
            description = nonEmpty.slice(startDesc, endDesc).join(rowDelimiter === 'space2' ? '  ' : ' ');
            orderDeliv = prevNum;
            pack = lastNum;
          }
        }
      }
    }

    noDo = String(noDo || '').trim();
    if (!noDo && lastDo) noDo = lastDo;
    if (noDo) lastDo = noDo;
    description = sanitizeBarcodeDescription(description);

    if (!description || orderDeliv === null || pack === null) {
      // Skip non-data footer/header lines like "CV. Surya Pratama Mandiri" silently only if looks like title
      if (/^(packing list|ship to|cv\.|pt\.|jl\.|bekasi|mansyur|means of|no packinglist)/i.test(cells.join(' '))) {
        skippedHeaders += 1;
      } else {
        warnings.push(`Baris ${i + 1}: gagal membaca angka Order Deliv / Pack ("${cells.filter(Boolean).join(' | ').slice(0, 65)}")`);
      }
      continue;
    }

    if (orderDeliv <= 0 || pack <= 0) {
      warnings.push(`Baris ${i + 1}: Order Deliv (${orderDeliv}) dan Pack (${pack}) harus lebih dari 0.`);
      continue;
    }

    items.push(createBarcodeItem({
      noDo,
      description,
      orderDeliv,
      pack: Math.round(pack),
      startSeq: 1,
    }, customStandards));
  }

  return { items, warnings, skippedHeaders, skippedTotals };
}

export function parseBarcodePaste(text, options = {}) {
  const rawLines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const parsedLines = rawLines
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '')
    .map((line) => splitRowLineWithMeta(line));
  return parseBarcodeRows(
    parsedLines.map((entry) => entry.cells),
    { ...options, rowDelimiters: parsedLines.map((entry) => entry.delimiter) },
  );
}

export async function parseBarcodeWorkbook(file, options = {}) {
  const imported = await import('xlsx');
  const XLSX = imported.default || imported;
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', raw: false });
  let best = { sheetName: workbook.SheetNames[0] || '', items: [], warnings: [], skippedHeaders: 0, skippedTotals: 0 };
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
    const parsed = parseBarcodeRows(rows, options);
    if (parsed.items.length > best.items.length) {
      best = { sheetName, ...parsed };
    }
  }
  return best;
}

/**
 * Expand item rows into flat printable QR barcode labels.
 * Each label text matches Excel template exactly: "{NO_DO},{DESCRIPTION},{SEQ_3},{QTY}"
 */
export function expandBarcodeLabels(items = []) {
  const labels = [];
  let globalIndex = 0;
  for (let rowIndex = 0; rowIndex < items.length; rowIndex += 1) {
    const item = items[rowIndex];
    const qtys = Array.isArray(item.packQtys) ? item.packQtys : [];
    const baseSeq = Math.max(1, Math.floor(Number(item.startSeq) || 1));
    const overrides = item.labelOverrides || {};
    for (let packIdx = 0; packIdx < qtys.length; packIdx += 1) {
      const ov = overrides[packIdx] || {};
      const noDo = String(ov.noDo ?? item.noDo ?? '').trim();
      const description = sanitizeBarcodeDescription(ov.description ?? item.description ?? '');
      const seqNum = ov.seq != null && ov.seq !== '' ? Number(ov.seq) : baseSeq + packIdx;
      const seq = Number.isFinite(seqNum) && seqNum > 0 ? formatSeq3(seqNum) : String(ov.seq || formatSeq3(baseSeq + packIdx));
      const qty = Math.max(0, roundQty(Number(qtys[packIdx]) || 0));
      const qtyText = formatQtyToken(qty);
      const code = `${noDo},${description},${seq},${qtyText}`;
      const isRemainder = qtys.length > 1 && qty !== roundQty(Number(qtys[0]) || 0);
      labels.push({
        globalIndex,
        rowId: item.id,
        rowIndex,
        packIdx,
        packTotal: qtys.length,
        noDo,
        description,
        seq,
        qty,
        qtyText,
        code,
        isRemainder,
        hasOverride: Boolean(ov.noDo != null || ov.description != null || ov.seq != null),
      });
      globalIndex += 1;
    }
  }
  return labels;
}

export function paginateLabels(labels = [], perPage = BARCODE_PER_PAGE) {
  if (!labels.length) return [];
  const pages = [];
  for (let i = 0; i < labels.length; i += perPage) {
    pages.push(labels.slice(i, i + perPage));
  }
  return pages;
}

// Match BARCODE_DELIVERY.xlsb's VBA =QRCode() (ModulQRcode / Alois Zingl V1.1) bit-for-bit:
// Single-mode encoding (numeric / alphanumeric / binary UTF-8, NO mixed-segment splitting),
// smallest standard QR version, automatic EC upgrade (L -> M -> Q -> H), and exact mask scoring.
const qrMatrixCache = new Map();
const qrSvgCache = new Map();

export function createOptimalQrMatrix(text) {
  const payload = String(text || ' ');
  const cached = qrMatrixCache.get(payload);
  if (cached) return cached;

  const entry = createExcelQrMatrix(payload);
  if (qrMatrixCache.size > 4000) qrMatrixCache.clear();
  qrMatrixCache.set(payload, entry);
  return entry;
}

export function qrMatrixToSvg(text) {
  const payload = String(text || ' ');
  const cached = qrSvgCache.get(payload);
  if (cached) return cached;

  const { size, data } = createOptimalQrMatrix(payload);
  const parts = [];
  for (let r = 0; r < size; r += 1) {
    const rowOff = r * size;
    let c = 0;
    while (c < size) {
      if (data[rowOff + c]) {
        const start = c;
        while (c < size && data[rowOff + c]) c += 1;
        parts.push(`M${start} ${r}h${c - start}v1h-${c - start}z`);
      } else {
        c += 1;
      }
    }
  }
  const svg = `<svg class="bc-qr-svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${esc(`QR ${payload}`)}"><rect width="${size}" height="${size}" fill="#fff"/><path d="${parts.join('')}" fill="#000"/></svg>`;
  if (qrSvgCache.size > 4000) qrSvgCache.clear();
  qrSvgCache.set(payload, svg);
  return svg;
}

function qrToPngBase64(text) {
  return qrMatrixToPngBase64(createOptimalQrMatrix(text), 10, 0);
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function buildBarcodeFilename(items = [], ext = 'pdf') {
  const dos = [...new Set(items.map((item) => String(item.noDo || '').trim()).filter(Boolean))];
  const doSlug = dos.length === 1
    ? `DO-${dos[0].replace(/[^A-Za-z0-9_-]+/g, '')}`
    : dos.length > 1
      ? `DO-${dos[0].replace(/[^A-Za-z0-9_-]+/g, '')}-dkk`
      : 'DELIVERY';
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  return `BARCODE_${doSlug}_${stamp}.${ext}`;
}

export function buildBarcodeSerialFilename(items = []) {
  const dos = [...new Set(items.map((item) => String(item.noDo || '').trim()).filter(Boolean))];
  const doSlug = dos.length === 1
    ? `DO-${dos[0].replace(/[^A-Za-z0-9_-]+/g, '')}`
    : dos.length > 1
      ? `DO-${dos[0].replace(/[^A-Za-z0-9_-]+/g, '')}-dkk`
      : 'DELIVERY';
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  return `LIST_SERI_BARCODE_${doSlug}_${stamp}.xlsx`;
}

/**
 * Build flat serial list rows directly referencing expanded barcode labels:
 * [DONUMBER, PARTNAME, PARTSERIAL, QTY]
 */
export function buildBarcodeSerialRows(items = []) {
  return expandBarcodeLabels(items).map((label) => ({
    doNumber: label.noDo,
    partName: label.description,
    partSerial: label.seq,
    qty: label.qty,
    qtyText: label.qtyText,
    isRemainder: label.isRemainder,
    hasOverride: label.hasOverride,
  }));
}

/**
 * Wrap label text cleanly inside `maxWidth` mm in jsPDF.
 * Shrinks font gradually (7.4pt -> 5.2pt) if a long token or >4 lines would overflow vertically.
 */
function fitPdfLabelText(doc, text, maxWidth, maxHeight) {
  for (let size = 7.4; size >= 5.2; size -= 0.35) {
    doc.setFontSize(size);
    const lineHeightMm = (size * 0.352778) * 1.28;
    const lines = doc.splitTextToSize(text, maxWidth);
    const widest = lines.reduce((m, line) => Math.max(m, doc.getTextWidth(line)), 0);
    if (lines.length * lineHeightMm <= maxHeight && widest <= maxWidth + 0.2) {
      return { size, lineHeightMm, lines };
    }
  }
  doc.setFontSize(5.0);
  const lineHeightMm = (5.0 * 0.352778) * 1.24;
  return { size: 5.0, lineHeightMm, lines: doc.splitTextToSize(text, maxWidth).slice(0, 6) };
}

/**
 * Build exact 3x9 A4 Portrait PDF ArrayBuffer matching BARCODE_DELIVERY.xlsb template.
 * Uses pure vector rectangles for QR codes (zero blur, tiny file size, instant generation).
 */
export async function buildBarcodePdfBuffer(items = []) {
  const labels = expandBarcodeLabels(items);
  if (!labels.length) throw new Error('Belum ada barcode untuk diekspor.');

  const imported = await import('jspdf');
  const jsPDF = imported.jsPDF || imported.default;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });

  // Exact proportions derived from BARCODE_DELIVERY.xlsb 'Sheet ' (210 x 297 mm A4):
  // Margins L/R = 18pt (6.35mm), T = 23.76pt (8.38mm), B = 26.64pt (9.40mm)
  // Text : QR width ratio = 144pt : 124.2pt (0.5369 : 0.4631)
  // 3 cols x 9 rows = 27 labels per A4 page
  const pageW = 210;
  const marginX = 6.35;
  const marginTop = 8.4;
  const colGap = 1.5;
  const rowGap = 1.45;
  const usableW = pageW - marginX * 2; // 197.3 mm
  const cardW = (usableW - colGap * (BARCODE_COLS - 1)) / BARCODE_COLS; // 64.767 mm
  const textW = cardW * (144 / (144 + 124.2)); // 34.774 mm
  const qrW = cardW - textW; // 29.993 mm
  const cardH = 26.6; // 9*26.6 + 8*1.45 = 251.0 mm (matches Excel Sheet 1 PDF height!)
  const qrSize = 23.6; // crisp square centered inside 29.99 x 26.6 mm box
  const textPadX = 2.0;
  const textPadY = 2.0;

  const pages = paginateLabels(labels, BARCODE_PER_PAGE);
  doc.setFont('helvetica', 'normal');

  pages.forEach((pageLabels, pageIdx) => {
    if (pageIdx > 0) doc.addPage('a4', 'portrait');

    doc.setDrawColor(0, 0, 0);
    doc.setTextColor(0, 0, 0);
    doc.setFillColor(0, 0, 0);
    doc.setLineWidth(0.22);

    pageLabels.forEach((label, slotIdx) => {
      const col = slotIdx % BARCODE_COLS;
      const row = Math.floor(slotIdx / BARCODE_COLS);
      const x = marginX + col * (cardW + colGap);
      const y = marginTop + row * (cardH + rowGap);

      // Outer card frame + inner vertical divider between text and QR box
      doc.rect(x, y, cardW, cardH, 'S');
      doc.line(x + textW, y, x + textW, y + cardH);

      // Centered wrapped label text in left box
      const { lineHeightMm, lines } = fitPdfLabelText(
        doc,
        label.code,
        textW - textPadX * 2,
        cardH - textPadY * 2,
      );
      const totalTextH = lines.length * lineHeightMm;
      const centerX = x + textW / 2;
      const firstLineY = y + (cardH - totalTextH) / 2 + lineHeightMm * 0.78;
      lines.forEach((line, lineIdx) => {
        doc.text(line, centerX, firstLineY + lineIdx * lineHeightMm, { align: 'center' });
      });

      // Centered vector QR code in right box (horizontal run-length merged)
      const { size, data } = createOptimalQrMatrix(label.code);
      const mod = qrSize / size;
      const qrX = x + textW + (qrW - qrSize) / 2;
      const qrY = y + (cardH - qrSize) / 2;
      const overlap = 0.012; // prevents viewer sub-pixel hairlines between adjacent dark modules
      for (let r = 0; r < size; r += 1) {
        const rowOff = r * size;
        let c = 0;
        while (c < size) {
          if (data[rowOff + c]) {
            const start = c;
            while (c < size && data[rowOff + c]) c += 1;
            const rw = (c - start) * mod;
            doc.rect(qrX + start * mod, qrY + r * mod, rw + overlap, mod + overlap, 'F');
          } else {
            c += 1;
          }
        }
      }
    });
  });

  return doc.output('arraybuffer');
}

export async function downloadBarcodePdf(items = []) {
  const buffer = await buildBarcodePdfBuffer(items);
  const blob = new Blob([buffer], { type: 'application/pdf' });
  triggerBlobDownload(blob, buildBarcodeFilename(items, 'pdf'));
}

/**
 * Build exact 3x9 A4 Portrait Excel workbook (.xlsx) matching BARCODE_DELIVERY.xlsb:
 * - 1 worksheet per A4 page ('Hal 1', 'Hal 2', ... up to 27 labels each)
 * - 20 columns A:T (merged A:C text, D:F QR, G gap, H:J text, K:M QR, N gap, O:Q text, R:T QR)
 * - 19 rows 1..19 (odd rows = 5.3pt gap, even rows 2..18 = 106.5pt label rows -> 9 rows total!)
 * - Embedded crisp PNG QR codes anchored square & centered (no VBA macro required!)
 */
export async function buildBarcodeExcelBuffer(items = []) {
  const labels = expandBarcodeLabels(items);
  if (!labels.length) throw new Error('Belum ada barcode untuk diekspor.');

  const imported = await import('exceljs');
  const ExcelJS = imported.default || imported;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CV Surya Pratama Mandiri';
  workbook.title = 'Barcode Delivery';
  workbook.created = new Date();
  workbook.modified = new Date();

  const thinBlack = { style: 'thin', color: { argb: 'FF000000' } };
  const boxBorder = { top: thinBlack, left: thinBlack, bottom: thinBlack, right: thinBlack };
  const textFont = { name: 'Calibri', size: 10.5, bold: false, color: { argb: 'FF000000' } };
  const textAlign = { horizontal: 'center', vertical: 'middle', wrapText: true };
  const whiteFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };

  // Deduplicate QR PNG image IDs if identical codes exist
  const imageIdByCode = new Map();
  for (const label of labels) {
    if (!imageIdByCode.has(label.code)) {
      const base64 = await qrToPngBase64(label.code);
      const imageId = workbook.addImage({ base64, extension: 'png' });
      imageIdByCode.set(label.code, imageId);
    }
  }

  // Exact column widths from BARCODE_DELIVERY.xlsb 'Sheet ' (A:T = 20 cols)
  const colDefs = [
    { width: 8.8 }, { width: 8.8 }, { width: 8.8 }, // A:C text 1
    { width: 7.6 }, { width: 7.6 }, { width: 7.6 }, // D:F QR 1
    { width: 1.0 },                                  // G spacer
    { width: 8.8 }, { width: 8.8 }, { width: 8.8 }, // H:J text 2
    { width: 7.6 }, { width: 7.6 }, { width: 7.6 }, // K:M QR 2
    { width: 1.0 },                                  // N spacer
    { width: 8.8 }, { width: 8.8 }, { width: 8.8 }, // O:Q text 3
    { width: 7.6 }, { width: 7.6 }, { width: 7.6 }, // R:T QR 3
  ];

  // Zero-based starting column index for each slot's text and QR box
  const slotCols = [
    { textStart: 1, textEnd: 3, qrStart: 4, qrEnd: 6 },     // A:C & D:F
    { textStart: 8, textEnd: 10, qrStart: 11, qrEnd: 13 },  // H:J & K:M
    { textStart: 15, textEnd: 17, qrStart: 18, qrEnd: 20 }, // O:Q & R:T
  ];

  const pages = paginateLabels(labels, BARCODE_PER_PAGE);
  const labelRowHeightPt = 106.5; // 142 px at 96 DPI
  const spacerRowHeightPt = 5.3;

  pages.forEach((pageLabels, pageIdx) => {
    const sheet = workbook.addWorksheet(`Sheet ${pageIdx + 1}`, {
      views: [{ showGridLines: false }],
      pageSetup: {
        paperSize: 9, // A4
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
        horizontalCentered: true,
        verticalCentered: false,
        printArea: 'A1:T19',
        margins: {
          left: 0.25,
          right: 0.25,
          top: 0.33,
          bottom: 0.37,
          header: 0.2,
          footer: 0.2,
        },
      },
    });

    sheet.columns = colDefs;

    // Always set all 19 rows (10 spacers + 9 label rows) so partial last pages keep exact same A4 scale!
    for (let r = 1; r <= BARCODE_ROWS * 2 + 1; r += 1) {
      sheet.getRow(r).height = r % 2 === 1 ? spacerRowHeightPt : labelRowHeightPt;
    }

    pageLabels.forEach((label, slotIdx) => {
      const colSlot = slotCols[slotIdx % BARCODE_COLS];
      const gridRow = Math.floor(slotIdx / BARCODE_COLS);
      const excelRow = gridRow * 2 + 2; // 2, 4, 6, 8, 10, 12, 14, 16, 18

      sheet.mergeCells(excelRow, colSlot.textStart, excelRow, colSlot.textEnd);
      sheet.mergeCells(excelRow, colSlot.qrStart, excelRow, colSlot.qrEnd);

      const textCell = sheet.getCell(excelRow, colSlot.textStart);
      textCell.value = label.code;
      textCell.font = textFont;
      textCell.alignment = textAlign;
      textCell.fill = whiteFill;
      textCell.border = { ...boxBorder };

      const qrCell = sheet.getCell(excelRow, colSlot.qrStart);
      qrCell.fill = whiteFill;
      qrCell.border = { ...boxBorder };

      // Anchor QR image dead-center and strictly square inside the 3-column merged QR box.
      // Matches BARCODE_DELIVERY.xlsb: D:F = 122.4pt wide x 106.2pt tall, QR = 97.5pt (130px at 96 DPI).
      // 1 pt = 12700 EMUs -> X pad = (122.4 - 97.5)/2 = 12.45pt (158115 EMU), Y pad = (106.2 - 97.5)/2 = 4.35pt (55245 EMU).
      const qrBoxPx = 130;
      const imageId = imageIdByCode.get(label.code);
      sheet.addImage(imageId, {
        tl: {
          nativeCol: colSlot.qrStart - 1,
          nativeColOff: 158115,
          nativeRow: excelRow - 1,
          nativeRowOff: 55245,
        },
        ext: { width: qrBoxPx, height: qrBoxPx },
        editAs: 'oneCell',
      });
    });
  });

  return workbook.xlsx.writeBuffer();
}

export async function downloadBarcodeExcel(items = []) {
  const buffer = await buildBarcodeExcelBuffer(items);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, buildBarcodeFilename(items, 'xlsx'));
}

/**
 * Build List Seri Barcode Excel workbook (.xlsx) matching exact customer upload template:
 * - Single worksheet named 'Sheet (2)'
 * - Exact 4 columns: DONUMBER | PARTNAME | PARTSERIAL | QTY
 * - Row 1 header fill #00B0F0, data rows fill #FFFFFF, thin black borders all around
 * - Row height 20.25pt, Calibri 11pt centered vertically & horizontally
 * - PARTSERIAL kept as 3-digit string ('001') with number format '000'
 * - Preserves consecutive spaces in PARTNAME verbatim
 */
export async function buildBarcodeSerialExcelBuffer(items = []) {
  const rows = buildBarcodeSerialRows(items);
  if (!rows.length) throw new Error('Belum ada data barcode untuk diekspor ke List Seri.');

  const imported = await import('exceljs');
  const ExcelJS = imported.default || imported;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CV Surya Pratama Mandiri';
  workbook.title = 'List Seri Barcode';
  workbook.created = new Date();
  workbook.modified = new Date();

  const maxPartLen = rows.reduce((max, row) => Math.max(max, String(row.partName || '').length), 0);
  const maxDoLen = rows.reduce((max, row) => Math.max(max, String(row.doNumber || '').length), 0);

  const sheet = workbook.addWorksheet('Sheet (2)', {
    views: [{ showGridLines: true }],
    properties: { defaultRowHeight: 15 },
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      printArea: `A1:D${rows.length + 1}`,
      margins: {
        left: 0.7,
        right: 0.7,
        top: 0.75,
        bottom: 0.75,
        header: 0.3,
        footer: 0.3,
      },
    },
  });

  sheet.columns = [
    { key: 'doNumber', width: Math.max(17.5703125, maxDoLen > 14 ? maxDoLen + 3 : 17.5703125) },
    { key: 'partName', width: Math.max(29.140625, maxPartLen > 30 ? maxPartLen + 3 : 29.140625) },
    { key: 'partSerial', width: 14.42578125 },
    { key: 'qty', width: 9.14 },
  ];

  const thinBlack = { style: 'thin', color: { argb: 'FF000000' } };
  const cellBorder = { top: thinBlack, left: thinBlack, bottom: thinBlack, right: thinBlack };
  const cellFont = { name: 'Calibri', size: 11, bold: false, color: { argb: 'FF000000' } };
  const cellAlign = { horizontal: 'center', vertical: 'middle' };
  const headerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00B0F0' } };
  const dataFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };

  const headers = ['DONUMBER', 'PARTNAME', 'PARTSERIAL', 'QTY'];
  const headerRow = sheet.getRow(1);
  headerRow.height = 20.25;
  headers.forEach((label, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = label;
    cell.font = cellFont;
    cell.fill = headerFill;
    cell.border = { ...cellBorder };
    cell.alignment = cellAlign;
  });

  rows.forEach((entry, idx) => {
    const excelRow = sheet.getRow(idx + 2);
    excelRow.height = 20.25;

    const doText = String(entry.doNumber || '').trim();
    const doVal = /^[1-9]\d{0,14}$/.test(doText) ? Number(doText) : doText;

    const cDo = excelRow.getCell(1);
    cDo.value = doVal;
    cDo.font = cellFont;
    cDo.fill = dataFill;
    cDo.border = { ...cellBorder };
    cDo.alignment = cellAlign;

    const cPart = excelRow.getCell(2);
    cPart.value = entry.partName;
    cPart.font = cellFont;
    cPart.fill = dataFill;
    cPart.border = { ...cellBorder };
    cPart.alignment = cellAlign;

    const cSerial = excelRow.getCell(3);
    cSerial.value = String(entry.partSerial || '');
    cSerial.numFmt = '000';
    cSerial.font = cellFont;
    cSerial.fill = dataFill;
    cSerial.border = { ...cellBorder };
    cSerial.alignment = cellAlign;

    const cQty = excelRow.getCell(4);
    cQty.value = Number(entry.qty) || 0;
    cQty.font = cellFont;
    cQty.fill = dataFill;
    cQty.border = { ...cellBorder };
    cQty.alignment = cellAlign;
  });

  return workbook.xlsx.writeBuffer();
}

export async function downloadBarcodeSerialExcel(items = []) {
  const buffer = await buildBarcodeSerialExcelBuffer(items);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, buildBarcodeSerialFilename(items));
}

export function createInitialBarcodeState() {
  const customStandards = loadCustomStandards();
  const draft = loadBarcodeDraft(customStandards);
  return {
    pasteText: '',
    pasteMode: 'replace', // 'replace' | 'append'
    defaultDo: draft?.defaultDo || '',
    items: draft?.items || [],
    customStandards,
    parseNotice: null, // { type, message, warnings }
    previewPage: 'all', // 'all' | number (0-based)
    previewZoom: '85', // '65' | '85' | '100'
    exporting: '', // '' | 'pdf' | 'xlsx'
  };
}

function splitReasonHint(item) {
  switch (item.splitReason) {
    case 'standard': return `Sesuai standar ${formatQtyToken(item.stdQtyUsed)} pcs/ikat`;
    case 'multiple-10': return `Otomatis kelipatan 10 (${formatQtyToken(item.stdQtyUsed)} pcs + sisa)`;
    case 'multiple-5': return `Otomatis kelipatan 5 (${formatQtyToken(item.stdQtyUsed)} pcs + sisa)`;
    case 'ceil': return `Otomatis ${formatQtyToken(item.stdQtyUsed)} pcs + sisa`;
    case 'balanced': return 'Dibagi seimbang';
    case 'manual-std': return `Standar manual ${formatQtyToken(item.stdQtyUsed)} pcs/ikat`;
    case 'manual-std-overflow': return `Standar ${formatQtyToken(item.stdQtyUsed)} melebihi total`;
    case 'qty-lt-pack': return 'Order Deliv lebih kecil dari Pack';
    case 'custom': return 'Qty per ikat diedit manual';
    default: return '';
  }
}

export function renderBarcodeSummaryCards(items = []) {
  const labels = expandBarcodeLabels(items);
  const pages = Math.ceil(labels.length / BARCODE_PER_PAGE);
  const totalOrder = roundQty(items.reduce((sum, item) => sum + (Number(item.orderDeliv) || 0), 0));
  const totalAssigned = roundQty(items.reduce((sum, item) => sum + sumPackQtys(item.packQtys), 0));
  const unevenCount = items.filter((item) => itemStatus(item).kind === 'uneven').length;
  const issueCount = items.filter((item) => ['mismatch', 'error', 'warn'].includes(itemStatus(item).kind)).length;

  return `
    <div class="stat-strip">
      <span>Baris item</span>
      <strong>${integer(items.length)}</strong>
      <small>${unevenCount ? `${integer(unevenCount)} baris punya sisa ikat` : 'Semua baris terbagi rata'}</small>
    </div>
    <div class="stat-strip">
      <span>Total Order Deliv</span>
      <strong>${integer(totalOrder)} <small class="bc-unit">Pcs</small></strong>
      <small>${totalAssigned === totalOrder ? 'Cocok dengan total isi ikat' : `Total ikat: ${integer(totalAssigned)} Pcs`}</small>
    </div>
    <div class="stat-strip">
      <span>Total Pack / Label</span>
      <strong>${integer(labels.length)}</strong>
      <small>${issueCount ? `${integer(issueCount)} baris perlu dicek` : 'Siap cetak & export'}</small>
    </div>
    <div class="stat-strip">
      <span>Halaman A4 (3×9)</span>
      <strong>${integer(pages)}</strong>
      <small>${BARCODE_PER_PAGE} label per lembar A4</small>
    </div>`;
}

export function renderBarcodeTableBody(items = []) {
  return items.map((item, idx) => {
    const status = itemStatus(item);
    const summary = summarizePackQtys(item.packQtys);
    const hint = splitReasonHint(item);
    const statusClass = status.kind === 'ok'
      ? 'status-done'
      : status.kind === 'custom'
        ? 'status-partial'
        : status.kind === 'uneven' || status.kind === 'warn'
          ? 'status-late'
          : 'status-open';
    const seqEnd = formatSeq3((item.startSeq || 1) + Math.max(0, (item.packQtys?.length || 1) - 1));
    const seqStart = formatSeq3(item.startSeq || 1);
    const seqLabel = item.pack > 0 ? `${seqStart}–${seqEnd}` : '—';
    const hasMismatch = status.kind === 'mismatch';
    const isRowWarn = status.kind === 'uneven' || status.kind === 'warn' || status.kind === 'mismatch' || status.kind === 'error';

    return `<tr data-bc-row="${esc(item.id)}" class="${isRowWarn ? `bc-row-${status.kind}` : ''}">
      <th scope="row" class="mono bc-col-no">${idx + 1}</th>
      <td data-label="No DO">
        <input
          class="bc-cell-input mono"
          type="text"
          value="${esc(item.noDo)}"
          placeholder="12593"
          aria-label="No DO baris ${idx + 1}"
          autocomplete="off"
          spellcheck="false"
          data-bc-field="noDo"
          data-id="${esc(item.id)}"
          ${!item.noDo ? 'aria-invalid="true"' : ''}
        >
      </td>
      <td data-label="Description">
        <input
          class="bc-cell-input bc-cell-desc"
          type="text"
          value="${esc(item.description)}"
          placeholder="Nama / deskripsi barang"
          aria-label="Description baris ${idx + 1}"
          autocomplete="off"
          spellcheck="false"
          data-bc-field="description"
          data-id="${esc(item.id)}"
          ${!item.description ? 'aria-invalid="true"' : ''}
        >
      </td>
      <td data-label="Order Deliv" class="numeric">
        <input
          class="bc-cell-input numeric"
          type="text"
          inputmode="decimal"
          value="${item.orderDeliv ? esc(formatQtyToken(item.orderDeliv)) : ''}"
          placeholder="0"
          aria-label="Order Deliv baris ${idx + 1}"
          autocomplete="off"
          data-bc-field="orderDeliv"
          data-id="${esc(item.id)}"
          ${item.orderDeliv <= 0 ? 'aria-invalid="true"' : ''}
        >
      </td>
      <td data-label="Pack" class="numeric">
        <input
          class="bc-cell-input numeric"
          type="text"
          inputmode="numeric"
          value="${item.pack ? esc(String(item.pack)) : ''}"
          placeholder="0"
          aria-label="Jumlah pack baris ${idx + 1}"
          autocomplete="off"
          data-bc-field="pack"
          data-id="${esc(item.id)}"
          ${item.pack <= 0 ? 'aria-invalid="true"' : ''}
        >
      </td>
      <td data-label="Isi / Ikat">
        <button
          type="button"
          class="bc-pack-pill ${status.kind === 'mismatch' ? 'is-mismatch' : status.kind === 'uneven' ? 'is-uneven' : ''}"
          data-act="bc-edit-packs"
          data-id="${esc(item.id)}"
          title="Klik untuk edit qty setiap ikat (${esc(seqLabel)})"
        >
          <strong class="mono">${esc(summary)}</strong>
          ${icon('edit', 13)}
        </button>
        <small class="bc-pack-meta">Urut ${esc(seqLabel)}${hint ? ` · ${esc(hint)}` : ''}</small>
      </td>
      <td data-label="Status">
        <span class="status ${statusClass}">${esc(status.label)}</span>
        ${hasMismatch ? `<button type="button" class="text-button bc-sync-btn" data-act="bc-sync-order" data-id="${esc(item.id)}">Ubah Deliv → ${esc(formatQtyToken(status.totalPackQty))}</button>` : ''}
      </td>
      <td data-label="Aksi" class="row-actions">
        <button class="icon-button" type="button" data-act="bc-edit-packs" data-id="${esc(item.id)}" aria-label="Edit qty per ikat baris ${idx + 1}" title="Edit qty per ikat">${icon('edit', 16)}</button>
        <button class="icon-button danger-icon" type="button" data-act="bc-delete-row" data-id="${esc(item.id)}" aria-label="Hapus baris ${idx + 1}" title="Hapus baris">${icon('trash', 16)}</button>
      </td>
    </tr>`;
  }).join('');
}

export function renderBarcodePreviewContent(bc) {
  const labels = expandBarcodeLabels(bc.items);
  const pages = paginateLabels(labels, BARCODE_PER_PAGE);

  if (!pages.length) {
    return `<div class="empty-state bc-empty-preview">
      <div class="empty-icon">${icon('qrcode', 28)}</div>
      <h3>Belum ada barcode dibuat</h3>
      <p>Paste daftar <strong>No DO, Description, Order Deliv, Pack</strong> dari Excel di atas, atau klik <em>Muat contoh DO 12593</em> untuk melihat hasil A4 3×9.</p>
    </div>`;
  }

  const activePage = bc.previewPage === 'all'
    ? 'all'
    : Math.min(pages.length - 1, Math.max(0, Number(bc.previewPage) || 0));

  const pageButtons = pages.length > 1
    ? `<div class="bc-page-tabs" role="group" aria-label="Filter tampilan halaman A4">
        <button type="button" class="month-pill ${activePage === 'all' ? 'active' : ''}" data-act="bc-preview-page" data-page="all">Semua (${pages.length})</button>
        ${pages.map((pg, idx) => `<button type="button" class="month-pill ${activePage === idx ? 'active' : ''}" data-act="bc-preview-page" data-page="${idx}">Hal ${idx + 1} · ${pg.length}</button>`).join('')}
      </div>`
    : '';

  const renderedPages = pages.map((pageLabels, pageIdx) => {
    const hiddenOnScreen = activePage !== 'all' && activePage !== pageIdx;
    const cardsHtml = pageLabels.map((label) => `
      <button
        type="button"
        class="bc-label-card ${label.isRemainder ? 'is-remainder' : ''} ${label.hasOverride ? 'is-override' : ''}"
        data-act="bc-edit-label"
        data-id="${esc(label.rowId)}"
        data-pack-idx="${label.packIdx}"
        title="Klik untuk edit label: ${esc(label.code)}"
      >
        <span class="bc-label-text">${esc(label.code)}</span>
        <span class="bc-label-qr">${qrMatrixToSvg(label.code)}</span>
      </button>`).join('');

    return `<section class="bc-sheet-wrap ${hiddenOnScreen ? 'bc-screen-hidden' : ''}" aria-label="Halaman A4 ${pageIdx + 1} dari ${pages.length}">
      <div class="bc-sheet-caption">
        <span><strong>Halaman ${pageIdx + 1}</strong> dari ${pages.length}</span>
        <span>${pageLabels.length} / ${BARCODE_PER_PAGE} slot · A4 Portrait (3×9) · Klik label mana saja untuk edit</span>
      </div>
      <div class="bc-a4-page">
        <div class="bc-a4-grid">${cardsHtml}</div>
      </div>
    </section>`;
  }).join('');

  return `${pageButtons}<div class="bc-pages-stage bc-zoom-${esc(bc.previewZoom || '85')}">${renderedPages}</div>`;
}

export function renderBarcodeSerialPreview(items = []) {
  const rows = buildBarcodeSerialRows(items);
  if (!rows.length) {
    return `<div class="preview-empty bc-table-empty">${icon('file', 22)}<span>Belum ada list seri barcode. Buat barcode di langkah 01 agar dokumen <strong>List Seri Barcode</strong> terisi otomatis.</span></div>`;
  }

  const totalQty = roundQty(rows.reduce((sum, r) => sum + (Number(r.qty) || 0), 0));
  const uniqueDos = [...new Set(rows.map((r) => r.doNumber).filter(Boolean))];

  return `
    <div class="bc-serial-meta">
      <span><strong>${integer(rows.length)}</strong> baris seri · Total <strong>${integer(totalQty)}</strong> Pcs${uniqueDos.length ? ` · DO ${esc(uniqueDos.join(', '))}` : ''}</span>
      <span>Template Excel: <code>Sheet (2)</code> · Kolom <code>DONUMBER</code>, <code>PARTNAME</code>, <code>PARTSERIAL</code>, <code>QTY</code></span>
    </div>
    <div class="table-wrap bc-serial-wrap" tabindex="0" role="region" aria-labelledby="bc-serial-title">
      <table class="bc-serial-table">
        <thead>
          <tr>
            <th scope="col">DONUMBER</th>
            <th scope="col">PARTNAME</th>
            <th scope="col">PARTSERIAL</th>
            <th scope="col">QTY</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((row) => `<tr class="${row.isRemainder ? 'bc-serial-remainder' : ''}">
            <th scope="row" class="mono">${esc(row.doNumber)}</th>
            <td data-label="PARTNAME" class="bc-serial-partname">${esc(row.partName)}</td>
            <td data-label="PARTSERIAL" class="mono">${esc(row.partSerial)}</td>
            <td data-label="QTY" class="mono">${esc(row.qtyText)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

export function renderBarcodePage(state) {
  const bc = state.barcode;
  const labels = expandBarcodeLabels(bc.items);
  const hasLabels = labels.length > 0;
  const hasIssues = bc.items.some((item) => ['mismatch', 'error'].includes(itemStatus(item).kind));
  const unevenItems = bc.items.filter((item) => itemStatus(item).kind === 'uneven');
  const standardsCount = listAllStandards(bc.customStandards).length;

  const headActions = `
    <button class="button secondary" type="button" data-act="bc-open-standards" title="Kelola standar qty per ikat">
      ${icon('package', 16)}<span>Standar ikat (${integer(standardsCount)})</span>
    </button>
    <button class="button secondary" type="button" data-act="bc-export-serial-xlsx" ${!hasLabels || bc.exporting ? 'disabled' : ''} title="Export dokumen List Seri Barcode (.xlsx)">
      ${icon('download', 16)}<span>${bc.exporting === 'serial-xlsx' ? 'Menyusun List Seri…' : 'List Seri (Excel)'}</span>
    </button>
    <button class="button secondary" type="button" data-act="bc-export-xlsx" ${!hasLabels || bc.exporting ? 'disabled' : ''} title="Export lembar QR Barcode 3×9 (.xlsx)">
      ${icon('download', 16)}<span>${bc.exporting === 'xlsx' ? 'Menyusun Excel…' : 'Barcode Excel'}</span>
    </button>
    <button class="button secondary" type="button" data-act="bc-print" ${!hasLabels ? 'disabled' : ''}>
      ${icon('printer', 16)}<span>Cetak A4</span>
    </button>
    <button class="button primary" type="button" data-act="bc-export-pdf" ${!hasLabels || bc.exporting ? 'disabled' : ''}>
      ${icon('file', 16)}<span>${bc.exporting === 'pdf' ? 'Menyusun PDF…' : 'Barcode PDF'}</span>
    </button>`;

  const noticeHtml = bc.parseNotice
    ? `<div class="notice notice-${bc.parseNotice.type === 'warn' ? 'warn' : bc.parseNotice.type === 'info' ? 'info' : 'success'} bc-parse-notice" role="status" aria-live="polite">
        ${icon(bc.parseNotice.type === 'warn' ? 'alert' : 'check', 17)}
        <div>
          <span>${esc(bc.parseNotice.message)}</span>
          ${bc.parseNotice.warnings?.length ? `<details class="bc-warn-details"><summary>Lihat ${bc.parseNotice.warnings.length} baris dilewati</summary><ul>${bc.parseNotice.warnings.slice(0, 15).map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
        </div>
      </div>`
    : '';

  return `
    <div class="bc-screen-chrome">
      <section class="page-heading">
        <div>
          <p class="eyebrow">ALAT PENGIRIMAN</p>
          <h1>Barcode Delivery</h1>
          <p>Input atau paste daftar <strong>No DO, Description, Order Deliv, dan Pack</strong> (termasuk copy langsung dari Packing List Excel). QR barcode otomatis dibagi per ikat dengan template <strong>A4 Portrait 3×9 (27 label/halaman)</strong>.</p>
        </div>
        <div class="heading-actions bc-head-actions">${headActions}</div>
      </section>

      <section class="panel bc-input-panel" aria-labelledby="bc-input-title">
        <div class="panel-heading">
          <div>
            <p class="eyebrow">01 · INPUT / PASTE DATA</p>
            <h2 id="bc-input-title">Tempel data dari Excel atau Packing List</h2>
            <p>Mendukung 4 kolom (<code>No DO</code> <code>Description</code> <code>Order Deliv</code> <code>Pack</code>), 3 kolom + No DO default, maupun seluruh 12 kolom Packing List (header &amp; baris TOTAL dilewati otomatis).</p>
          </div>
          <div class="bc-quick-samples">
            <button class="button secondary bc-btn-sm" type="button" data-act="bc-load-sample" data-sample="do12593">${icon('file', 15)}<span>Contoh DO 12593</span></button>
            <button class="button secondary bc-btn-sm" type="button" data-act="bc-load-sample" data-sample="uneven">${icon('alert', 15)}<span>Contoh ada sisa</span></button>
            <label class="button secondary bc-btn-sm bc-file-btn">
              ${icon('upload', 15)}<span>File Excel</span>
              <input type="file" accept=".xlsx,.xls,.xlsb,.csv" class="visually-hidden" data-bc-file>
            </label>
          </div>
        </div>

        <form class="form-stack bc-paste-form" data-form="bc-paste" aria-labelledby="bc-input-title">
          <div class="bc-paste-top">
            <div class="field">
              <label for="bc-default-do">No DO default <span class="bc-optional">(opsional)</span></label>
              <input
                id="bc-default-do"
                name="defaultDo"
                type="text"
                value="${esc(bc.defaultDo)}"
                placeholder="Mis. 12593 (jika kolom No DO kosong)"
                autocomplete="off"
                spellcheck="false"
                data-bc-default-do
              >
            </div>
            <fieldset class="bc-mode-group">
              <legend>Mode proses</legend>
              <div class="bc-radio-row">
                <label class="bc-radio-chip">
                  <input type="radio" name="pasteMode" value="replace" ${bc.pasteMode !== 'append' ? 'checked' : ''} data-bc-paste-mode>
                  <span>Ganti daftar</span>
                </label>
                <label class="bc-radio-chip">
                  <input type="radio" name="pasteMode" value="append" ${bc.pasteMode === 'append' ? 'checked' : ''} data-bc-paste-mode>
                  <span>Tambahkan ke daftar</span>
                </label>
              </div>
            </fieldset>
          </div>

          <div class="field">
            <label for="bc-paste-area">Paste list data (Tab / titik koma / koma / Packing List Excel)</label>
            <textarea
              id="bc-paste-area"
              name="pasteText"
              class="bc-paste-textarea mono"
              rows="5"
              spellcheck="false"
              aria-describedby="bc-paste-help"
              placeholder="12593&#9;BOTTOM - HINO HJP&#9;20&#9;4&#10;12593&#9;LAYER SEGI 3 TYPE C&#9;420&#9;7&#10;12430&#9;LAYER SEGI 8 AIR FREIGHT 13&#9;150&#9;8"
              data-bc-paste-input
            >${esc(bc.pasteText)}</textarea>
            <small id="bc-paste-help">Tips: blok langsung baris data di Excel lalu tekan <kbd>Ctrl+C</kbd> dan <kbd>Ctrl+V</kbd> di kotak ini, kemudian klik <strong>Buat barcode</strong>. Format hasil QR: <code>NoDO,Description,001,Qty</code>.</small>
          </div>

          <div class="bc-paste-actions">
            <button class="button secondary" type="button" data-act="bc-add-row">${icon('plus', 16)}<span>Tambah baris manual</span></button>
            ${bc.items.length ? `<button class="button secondary" type="button" data-act="bc-clear-all">${icon('trash', 16)}<span>Kosongkan daftar</span></button>` : ''}
            <button class="button primary" type="submit">${icon('qrcode', 16)}<span>Buat barcode</span></button>
          </div>
        </form>
        ${noticeHtml}
      </section>

      <section class="summary-grid bc-summary-grid" data-bc-summary aria-live="polite">
        ${renderBarcodeSummaryCards(bc.items)}
      </section>

      <section class="panel bc-table-panel" aria-labelledby="bc-table-title">
        <div class="panel-heading">
          <div>
            <p class="eyebrow">02 · PERIKSA &amp; EDIT QTY PER IKAT</p>
            <h2 id="bc-table-title">Daftar item &amp; pembagian pack</h2>
            <p>Ubah <strong>No DO</strong>, <strong>Description</strong>, <strong>Order Deliv</strong>, atau <strong>Pack</strong> langsung di tabel. Klik kolom <strong>Isi / Ikat</strong> bila ada sisa pack yang perlu disesuaikan.</p>
          </div>
          <div class="heading-actions">
            ${bc.items.length ? `<button class="button secondary bc-btn-sm" type="button" data-act="bc-recalc-all" title="Hitung ulang semua baris ke pembagian otomatis">${icon('refresh', 15)}<span>Hitung ulang otomatis</span></button>` : ''}
            <button class="button secondary bc-btn-sm" type="button" data-act="bc-add-row">${icon('plus', 15)}<span>Tambah baris</span></button>
          </div>
        </div>

        ${unevenItems.length ? `<div class="notice notice-warn bc-inline-alert" role="status">${icon('alert', 17)}<span>Ditemukan <strong>${integer(unevenItems.length)} baris dengan pembagian tidak rata (ada sisa ikat)</strong>. Sistem sudah mengelompokkan berdasarkan standar isi/ikat (mis. 7×20 + 1×10). Silakan klik pill <strong>Isi / Ikat</strong> pada baris berwarna kuning untuk memastikan atau mengubah qty tiap ikat.</span></div>` : ''}
        ${hasIssues ? `<div class="notice notice-warn bc-inline-alert" role="status">${icon('alert', 17)}<span>Ada baris yang total isi ikatnya belum sama dengan <strong>Order Deliv</strong> atau datanya belum lengkap. Anda tetap bisa mengeditnya sebelum export.</span></div>` : ''}

        ${bc.items.length
          ? `<div class="table-wrap bc-table-wrap" tabindex="0" role="region" aria-labelledby="bc-table-title">
              <table class="bc-items-table">
                <thead>
                  <tr>
                    <th scope="col" class="bc-col-no">No</th>
                    <th scope="col">No DO</th>
                    <th scope="col">Description</th>
                    <th scope="col" class="numeric">Order Deliv</th>
                    <th scope="col" class="numeric">Pack</th>
                    <th scope="col">Isi / Ikat</th>
                    <th scope="col">Status</th>
                    <th scope="col">Aksi</th>
                  </tr>
                </thead>
                <tbody data-bc-tbody>${renderBarcodeTableBody(bc.items)}</tbody>
              </table>
            </div>`
          : `<div class="preview-empty bc-table-empty">${icon('package', 22)}<span>Belum ada baris item. Paste data di langkah 01 atau klik <strong>Tambah baris</strong>.</span></div>`}
      </section>
    </div>

    <section class="panel bc-preview-panel" aria-labelledby="bc-preview-title">
      <div class="panel-heading bc-screen-chrome">
        <div>
          <p class="eyebrow">03 · PRATINJAU TEMPLATE A4 (3 × 9)</p>
          <h2 id="bc-preview-title">Lembar Barcode QR siap cetak</h2>
          <p>Proporsi mengikuti template Excel <code>BARCODE_DELIVERY.xlsb</code> (3 kolom × 9 baris = 27 label/halaman A4 Portrait). Klik label mana saja untuk mengedit langsung.</p>
        </div>
        <div class="bc-preview-controls">
          <div class="bc-zoom-group" role="group" aria-label="Zoom pratinjau A4">
            ${['65', '85', '100'].map((z) => `<button type="button" class="month-pill ${(bc.previewZoom || '85') === z ? 'active' : ''}" data-act="bc-zoom" data-zoom="${z}">${z}%</button>`).join('')}
          </div>
          <button class="button secondary bc-btn-sm" type="button" data-act="bc-export-xlsx" ${!hasLabels || bc.exporting ? 'disabled' : ''}>${icon('download', 15)}<span>Excel</span></button>
          <button class="button primary bc-btn-sm" type="button" data-act="bc-export-pdf" ${!hasLabels || bc.exporting ? 'disabled' : ''}>${icon('file', 15)}<span>PDF</span></button>
        </div>
      </div>
      <div class="bc-preview-host" data-bc-preview>${renderBarcodePreviewContent(bc)}</div>
    </section>

    <section class="panel bc-serial-panel bc-screen-chrome" aria-labelledby="bc-serial-title">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">04 · DOKUMEN LIST SERI BARCODE (OTOMATIS)</p>
          <h2 id="bc-serial-title">List Seri Barcode (Excel)</h2>
          <p>Dokumen kedua yang otomatis merefer dari seluruh label barcode di atas (format 4 kolom <code>DONUMBER</code>, <code>PARTNAME</code>, <code>PARTSERIAL</code>, <code>QTY</code>). Hanya diekspor ke <strong>Excel (.xlsx)</strong> sesuai template.</p>
        </div>
        <div class="heading-actions">
          <button class="button primary" type="button" data-act="bc-export-serial-xlsx" ${!hasLabels || bc.exporting ? 'disabled' : ''}>
            ${icon('download', 16)}<span>${bc.exporting === 'serial-xlsx' ? 'Menyusun List Seri…' : 'Export List Seri (.xlsx)'}</span>
          </button>
        </div>
      </div>
      <div class="bc-serial-host" data-bc-serial-preview>${renderBarcodeSerialPreview(bc.items)}</div>
    </section>`;
}

export function renderBarcodePackModalBody(item, customStandards = {}) {
  const knownStd = findStandardQty(item.description, customStandards);
  const totalPack = sumPackQtys(item.packQtys);
  const delta = roundQty(totalPack - item.orderDeliv);
  const baseSeq = Math.max(1, Math.floor(Number(item.startSeq) || 1));
  const patternVal = summarizePackQtys(item.packQtys);

  const inputsHtml = (item.packQtys || []).map((qty, idx) => {
    const seq = formatSeq3(baseSeq + idx);
    const isDiff = item.packQtys.length > 1 && roundQty(qty) !== roundQty(item.packQtys[0]);
    return `<div class="bc-pack-box ${isDiff ? 'is-diff' : ''}" data-bc-pack-box>
      <label for="bc-pq-${idx}">Ikat <span class="mono">${seq}</span></label>
      <div class="bc-pack-box-row">
        <input
          id="bc-pq-${idx}"
          type="text"
          inputmode="decimal"
          name="pack_qty"
          class="mono"
          value="${esc(formatQtyToken(qty))}"
          autocomplete="off"
          required
          data-bc-pack-input
        >
        <button type="button" class="icon-button danger-icon bc-pack-remove" data-act="bc-modal-remove-pack" aria-label="Hapus ikat ${seq}" title="Hapus ikat">${icon('close', 13)}</button>
      </div>
    </div>`;
  }).join('');

  return `
    <input type="hidden" name="item_id" value="${esc(item.id)}">
    <div class="bc-modal-item-meta">
      <div><strong>${esc(item.description || '(Tanpa deskripsi)')}</strong><small class="mono">DO ${esc(item.noDo || '—')} · Order Deliv: <b data-bc-modal-target>${esc(formatQtyToken(item.orderDeliv))}</b> Pcs</small></div>
      <div class="bc-modal-sum ${delta === 0 ? 'is-ok' : 'is-warn'}" data-bc-modal-sum role="status" aria-live="polite">
        Total ikat: <strong class="mono">${esc(formatQtyToken(totalPack))}</strong> / <span class="mono">${esc(formatQtyToken(item.orderDeliv))}</span> Pcs
        <span>${delta === 0 ? '(Cocok ✓)' : `(Selisih ${delta > 0 ? '+' : ''}${formatQtyToken(delta)} Pcs)`}</span>
      </div>
    </div>

    <div class="bc-modal-tools">
      <div class="field">
        <label for="bc-modal-std">Bagi cepat pakai standar / ikat</label>
        <div class="bc-inline-group">
          <input id="bc-modal-std" type="text" inputmode="decimal" value="${esc(item.stdQtyUsed || knownStd || '')}" placeholder="Mis. 20 atau 50" autocomplete="off" data-bc-modal-std>
          <button type="button" class="button secondary bc-btn-sm" data-act="bc-modal-apply-std">Terapkan</button>
        </div>
        <small>${knownStd ? `Standar tersimpan: ${formatQtyToken(knownStd)} pcs/ikat.` : 'Otomatis isi pack penuh + sisa di ikat terakhir.'}</small>
      </div>
      <div class="field">
        <label for="bc-modal-pattern">Atau ketik pola cepat</label>
        <div class="bc-inline-group">
          <input id="bc-modal-pattern" type="text" class="mono" value="${esc(patternVal)}" placeholder="7x20 + 1x10 atau 50,50,30" autocomplete="off" spellcheck="false" data-bc-modal-pattern>
          <button type="button" class="button secondary bc-btn-sm" data-act="bc-modal-apply-pattern">Isi</button>
        </div>
        <small>Contoh: <code>7x20 + 1x10</code> atau <code>50, 50, 30</code>.</small>
      </div>
      <div class="field bc-seq-field">
        <label for="bc-modal-start-seq">No. urut awal</label>
        <input id="bc-modal-start-seq" name="start_seq" type="number" min="1" step="1" class="mono" value="${baseSeq}" data-bc-modal-start-seq>
        <small>Default <code>1</code> (→ 001).</small>
      </div>
    </div>

    <div class="bc-pack-grid-head">
      <span>Qty per ikat (<strong data-bc-modal-count>${item.packQtys.length}</strong> label)</span>
      <div class="bc-pack-grid-actions">
        <button type="button" class="text-button" data-act="bc-modal-auto-split">${icon('refresh', 14)}<span>Reset otomatis</span></button>
        <button type="button" class="text-button" data-act="bc-modal-add-pack">${icon('plus', 14)}<span>Tambah 1 ikat</span></button>
      </div>
    </div>

    <div class="bc-pack-grid" data-bc-pack-grid>${inputsHtml}</div>

    <div class="bc-modal-checks">
      <label class="bc-checkbox-line">
        <input type="checkbox" name="sync_order_deliv" value="1">
        <span>Jika total ikat berbeda, otomatis perbarui <strong>Order Deliv</strong> mengikuti total ikat baru</span>
      </label>
      <label class="bc-checkbox-line">
        <input type="checkbox" name="save_standard" value="1">
        <span>Simpan qty ikat pertama sebagai standar permanen untuk <strong>${esc(item.description || 'barang ini')}</strong></span>
      </label>
    </div>`;
}

export function renderBarcodeLabelModalBody(label) {
  return `
    <input type="hidden" name="item_id" value="${esc(label.rowId)}">
    <input type="hidden" name="pack_idx" value="${label.packIdx}">
    <div class="bc-single-preview">
      <div class="bc-label-card bc-label-card-lg">
        <span class="bc-label-text" data-bc-single-text>${esc(label.code)}</span>
        <span class="bc-label-qr" data-bc-single-qr>${qrMatrixToSvg(label.code)}</span>
      </div>
    </div>
    <div class="form-grid">
      <div class="field">
        <label for="bc-lbl-do">No DO</label>
        <input id="bc-lbl-do" name="no_do" type="text" class="mono" value="${esc(label.noDo)}" required autocomplete="off" spellcheck="false" data-bc-single-field>
      </div>
      <div class="field">
        <label for="bc-lbl-seq">No. Urut (3 digit)</label>
        <input id="bc-lbl-seq" name="seq" type="text" inputmode="numeric" class="mono" value="${esc(label.seq)}" required autocomplete="off" data-bc-single-field>
      </div>
      <div class="field field-wide">
        <label for="bc-lbl-desc">Description</label>
        <input id="bc-lbl-desc" name="description" type="text" value="${esc(label.description)}" required autocomplete="off" spellcheck="false" data-bc-single-field>
      </div>
      <div class="field">
        <label for="bc-lbl-qty">Qty ikat ini (Pcs)</label>
        <input id="bc-lbl-qty" name="qty" type="text" inputmode="decimal" class="mono" value="${esc(label.qtyText)}" required autocomplete="off" data-bc-single-field>
      </div>
      <div class="field bc-single-link-wrap">
        <span>Edit satu baris?</span>
        <button type="button" class="button secondary" data-act="bc-edit-packs" data-id="${esc(label.rowId)}">${icon('edit', 15)}<span>Buka semua ikat (${label.packTotal})</span></button>
      </div>
    </div>
    <p class="form-hint">Perubahan di sini hanya berlaku untuk label ini (ikat ke-${label.packIdx + 1} dari ${label.packTotal}). QR code diperbarui otomatis.</p>`;
}

export function renderBarcodeStandardsModalBody(customStandards = {}) {
  const rows = listAllStandards(customStandards);
  return `
    <p class="form-hint">Standar ini dipakai otomatis saat <strong>Order Deliv ÷ Pack</strong> tidak habis dibagi (mis. <code>150 ÷ 8</code> dengan standar <code>20</code> → <code>7×20 + 1×10</code>). Tersimpan di browser Anda.</p>
    <div class="bc-std-add-row">
      <div class="field">
        <label for="bc-std-desc">Nama barang (Description)</label>
        <input id="bc-std-desc" type="text" placeholder="Mis. LAYER SEGI 8 AIR FREIGHT 13" autocomplete="off" spellcheck="false" data-bc-std-desc>
      </div>
      <div class="field bc-std-qty-field">
        <label for="bc-std-qty">Standar / ikat</label>
        <input id="bc-std-qty" type="text" inputmode="decimal" class="mono" placeholder="20" autocomplete="off" data-bc-std-qty>
      </div>
      <button type="button" class="button primary bc-std-save-btn" data-act="bc-save-standard">${icon('plus', 15)}<span>Simpan</span></button>
    </div>
    <div class="table-wrap bc-std-table-wrap" tabindex="0" role="region" aria-label="Daftar standar isi per ikat">
      <table class="bc-std-table">
        <thead>
          <tr>
            <th scope="col">Description</th>
            <th scope="col" class="numeric">Qty / Ikat</th>
            <th scope="col">Sumber</th>
            <th scope="col">Aksi</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((row) => `<tr>
            <td>${esc(row.label)}</td>
            <td class="numeric">${esc(formatQtyToken(row.qty))}</td>
            <td><span class="tag">${esc(row.source === 'bawaan' ? 'Excel' : row.source === 'diubah' ? 'Diubah' : 'Kustom')}</span></td>
            <td class="row-actions">
              ${row.source !== 'bawaan'
                ? `<button type="button" class="icon-button danger-icon" data-act="bc-delete-standard" data-key="${esc(row.key)}" aria-label="Hapus standar ${esc(row.label)}" title="${row.source === 'diubah' ? 'Kembalikan bawaan Excel' : 'Hapus standar'}">${icon('trash', 15)}</button>`
                : '<span class="subtle-note">—</span>'}
            </td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}
