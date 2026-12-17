import { priceSpecs, pricelist } from './pricelist-data.js';

export const CALCULATOR_PRE_TAX_DIVISOR = 1.1;
export const CALCULATOR_MIN_PAPER_WIDTH = 100;
export const CALCULATOR_JUAL_MAX_PAPER_WIDTH = 180;
export const CALCULATOR_JUAL_MAX_SUSUN = 4;
export const CALCULATOR_BELANJA_DEFAULT_MAX_WIDTHS = [180, 220];
export const CALCULATOR_MAX_WIDTHS_STORAGE_KEY = 'spm-calculator-belanja-max-widths';

const DOUBLE_WALL_SPECS = new Set(['BC/F', 'BA/F']);

export function createDefaultJualCalculator() {
  return {
    substance: '3',
    spec: 'BC/F',
    panjang: '18',
    lebar: '18',
    tinggi: '28.5',
    diskon: '3',
    margin: '40',
  };
}

export function createDefaultBelanjaCalculator() {
  return {
    substance: '3',
    spec: 'BC/F',
    panjang: '142.5',
    lebar: '51',
    maxPaperWidth: '220',
    diskon: '14',
  };
}

export function parseCalculatorNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const text = String(value ?? '').trim();
  if (!text) return NaN;
  const parsed = Number(text.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : NaN;
}

export function sanitizeCustomMaxWidths(values) {
  if (!Array.isArray(values)) return [];
  const defaults = new Set(CALCULATOR_BELANJA_DEFAULT_MAX_WIDTHS);
  const unique = new Set();
  for (const item of values) {
    const parsed = parseCalculatorNumber(item);
    if (!Number.isFinite(parsed) || parsed <= 0) continue;
    const rounded = Math.round(parsed * 100) / 100;
    if (!defaults.has(rounded)) unique.add(rounded);
  }
  return [...unique].sort((a, b) => a - b);
}

export function getBelanjaMaxWidthPresets(customMaxWidths = []) {
  const custom = sanitizeCustomMaxWidths(customMaxWidths);
  const all = [
    ...CALCULATOR_BELANJA_DEFAULT_MAX_WIDTHS.map((value) => ({ value, isDefault: true })),
    ...custom.map((value) => ({ value, isDefault: false })),
  ];
  return all.sort((a, b) => a.value - b.value);
}

export function loadCustomMaxPaperWidths(storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(CALCULATOR_MAX_WIDTHS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeCustomMaxWidths(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveCustomMaxPaperWidths(values, storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null) {
  const clean = sanitizeCustomMaxWidths(values);
  if (!storage) return clean;
  try {
    storage.setItem(CALCULATOR_MAX_WIDTHS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
  return clean;
}

export function createInitialCalculatorState(customMaxWidths = loadCustomMaxPaperWidths()) {
  return {
    mode: 'jual',
    showPricelist: false,
    jual: createDefaultJualCalculator(),
    belanja: createDefaultBelanjaCalculator(),
    customMaxWidths: sanitizeCustomMaxWidths(customMaxWidths),
  };
}

export function getActiveCalculatorInput(calcState) {
  if (!calcState) return { mode: 'jual', ...createDefaultJualCalculator() };
  const mode = calcState.mode === 'belanja' ? 'belanja' : 'jual';
  if (calcState[mode] && typeof calcState[mode] === 'object') {
    return { mode, ...calcState[mode] };
  }
  return { mode, ...calcState };
}

export function specWidthAllowance(spec) {
  return DOUBLE_WALL_SPECS.has(String(spec || '').trim().toUpperCase()) ? 0.6 : 0.4;
}

export function paperWidthFor(width) {
  const widthWithEdgeAllowance = width + 2;
  return Math.max(CALCULATOR_MIN_PAPER_WIDTH, Math.ceil((widthWithEdgeAllowance - 1e-9) / 5) * 5);
}

export function paperWidthForBelanja(width) {
  const widthWithEdgeAllowance = width + 1;
  if (widthWithEdgeAllowance <= CALCULATOR_MIN_PAPER_WIDTH) return CALCULATOR_MIN_PAPER_WIDTH;
  if (widthWithEdgeAllowance <= 200) {
    return Math.ceil((widthWithEdgeAllowance - 1e-9) / 5) * 5;
  }
  return Math.ceil((widthWithEdgeAllowance - 1e-9) / 10) * 10;
}

export function roundToHundredAboveFifty(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  // Normalize tiny binary floating-point drift (e.g. 2850.0000000000005 -> 2850).
  const normalized = Math.round(value * 1e6) / 1e6;
  const hundreds = Math.floor(normalized / 100) * 100;
  const remainder = normalized - hundreds;
  return remainder > 50 ? hundreds + 100 : hundreds;
}

export function maxSusunForJual(nl, maxPaperWidth = CALCULATOR_JUAL_MAX_PAPER_WIDTH) {
  if (!Number.isFinite(nl) || nl <= 0 || !Number.isFinite(maxPaperWidth) || maxPaperWidth <= 0) {
    return 0;
  }
  let susun = 0;
  for (let candidate = CALCULATOR_JUAL_MAX_SUSUN; candidate >= 1; candidate -= 1) {
    if (paperWidthFor(nl * candidate) <= maxPaperWidth) {
      susun = candidate;
      break;
    }
  }
  // Keep the estimate available when even one susun exceeds the standard roll width.
  return susun > 0 ? susun : 1;
}

export function maxSusunForBelanja(nl, maxPaperWidth) {
  if (!Number.isFinite(nl) || nl <= 0 || !Number.isFinite(maxPaperWidth) || maxPaperWidth <= 0) {
    return 0;
  }
  const effectiveMax = maxPaperWidth <= 200
    ? Math.floor((maxPaperWidth + 1e-9) / 5) * 5
    : Math.floor((maxPaperWidth + 1e-9) / 10) * 10;
  let maxCandidate = 0;
  if (effectiveMax >= CALCULATOR_MIN_PAPER_WIDTH && effectiveMax > 1) {
    let candidate = Math.floor((effectiveMax - 1 + 1e-9) / nl);
    while (candidate > 0 && paperWidthForBelanja(nl * candidate) > maxPaperWidth) {
      candidate -= 1;
    }
    while (paperWidthForBelanja(nl * (candidate + 1)) <= maxPaperWidth) {
      candidate += 1;
    }
    maxCandidate = candidate;
  }
  // Keep the estimate available when even one susun exceeds the configured roll width.
  if (maxCandidate <= 1) return 1;
  if (maxCandidate > 500) return maxCandidate;

  // Pick the most material-efficient susun (smallest Lebar kertas / susun) within maxPaperWidth.
  // On equal efficiency, prefer the higher susun.
  let bestSusun = 1;
  let bestWidthPerSusun = paperWidthForBelanja(nl) / 1;
  for (let candidate = 2; candidate <= maxCandidate; candidate += 1) {
    const pw = paperWidthForBelanja(nl * candidate);
    if (pw > maxPaperWidth) continue;
    const widthPerSusun = pw / candidate;
    if (widthPerSusun < bestWidthPerSusun - 1e-9
      || (Math.abs(widthPerSusun - bestWidthPerSusun) <= 1e-9 && candidate > bestSusun)) {
      bestSusun = candidate;
      bestWidthPerSusun = widthPerSusun;
    }
  }
  return bestSusun;
}

export function calculatorValues(calcInput) {
  const calc = getActiveCalculatorInput(calcInput);
  const mode = calc.mode === 'belanja' ? 'belanja' : 'jual';
  const row = pricelist.find((item) => String(item[0]) === String(calc.substance)) || pricelist[0];
  const priceIndex = priceSpecs.indexOf(calc.spec);
  const unit = row?.[2]?.[priceIndex];
  const allowance = specWidthAllowance(calc.spec);
  const allowanceLabel = allowance === 0.6 ? '0,6' : '0,4';
  const parsedP = parseCalculatorNumber(calc.panjang);
  const parsedL = parseCalculatorNumber(calc.lebar);
  const parsedT = parseCalculatorNumber(calc.tinggi);
  const p = Number.isFinite(parsedP) && parsedP > 0 ? parsedP : 0;
  const l = Number.isFinite(parsedL) && parsedL > 0 ? parsedL : 0;
  const t = Number.isFinite(parsedT) && parsedT > 0 ? parsedT : 0;
  const diskon = parseCalculatorNumber(calc.diskon);
  const diskonRate = Number.isFinite(diskon) ? diskon : 0;

  if (mode === 'belanja') {
    const parsedMaxWidth = parseCalculatorNumber(calc.maxPaperWidth);
    const maxPaperWidth = Number.isFinite(parsedMaxWidth) && parsedMaxWidth > 0 ? parsedMaxWidth : 0;
    const nl = l > 0 ? l + allowance : 0;
    const susun = maxSusunForBelanja(nl, maxPaperWidth);
    const paperWidth = susun > 0 ? paperWidthForBelanja(nl * susun) : 0;
    const paperWidthPerSusun = susun > 0 ? paperWidth / susun : 0;
    const validWidth = susun > 0 && Number.isFinite(nl) && nl > 0
      && Number.isFinite(paperWidth) && paperWidth > 0 && maxPaperWidth > 0;
    const valid = validWidth && Number.isFinite(unit) && unit > 0 && p > 0;
    const outsideStandardRange = validWidth && paperWidth > maxPaperWidth;
    const base = valid ? (paperWidthPerSusun * p * unit) / 10000 : 0;
    const discountedRaw = valid ? base + (base * diskonRate) / 100 : 0;
    const discounted = discountedRaw;
    const beforeTaxRaw = valid ? discounted / CALCULATOR_PRE_TAX_DIVISOR : 0;
    const beforeTax = valid ? Math.round(beforeTaxRaw) : 0;

    return {
      mode,
      unit,
      allowance,
      allowanceLabel,
      nlLabel: `L + ${allowanceLabel}`,
      panjang: p,
      lebar: l,
      tinggi: 0,
      pxl: p,
      nl,
      susun,
      maxPaperWidth,
      paperWidth,
      paperWidthPerSusun,
      validWidth,
      valid,
      outsideStandardRange,
      base,
      discountedRaw,
      discounted,
      beforeTaxRaw,
      beforeTax,
      sale: beforeTax,
    };
  }

  const pxl = (p + l) * 2 + 4;
  const nl = l + allowance + t;
  const maxPaperWidth = CALCULATOR_JUAL_MAX_PAPER_WIDTH;
  const susun = maxSusunForJual(nl, maxPaperWidth);
  const paperWidth = susun > 0 ? paperWidthFor(nl * susun) : 0;
  const paperWidthPerSusun = susun > 0 ? paperWidth / susun : 0;
  const validWidth = susun > 0 && Number.isFinite(nl) && nl > 0 && Number.isFinite(paperWidth);
  const valid = validWidth && Number.isFinite(unit) && unit > 0 && Number.isFinite(pxl);
  const outsideStandardRange = valid && paperWidth > maxPaperWidth;
  const base = valid ? (paperWidth * pxl * unit / 10000) / susun : 0;
  const discountedRaw = valid ? base + (base * diskonRate) / 100 : 0;
  const discounted = valid ? roundToHundredAboveFifty(discountedRaw) : 0;
  const beforeTax = valid ? discounted / CALCULATOR_PRE_TAX_DIVISOR : 0;
  const parsedMargin = parseCalculatorNumber(calc.margin);
  const marginRate = Number.isFinite(parsedMargin) ? Math.max(0, parsedMargin) : 0;
  const sale = valid ? beforeTax * (1 + marginRate / 100) : 0;

  return {
    mode,
    unit,
    allowance,
    allowanceLabel,
    nlLabel: `L + ${allowanceLabel} + T`,
    panjang: p,
    lebar: l,
    tinggi: t,
    pxl,
    nl,
    susun,
    maxPaperWidth,
    paperWidth,
    paperWidthPerSusun,
    validWidth,
    valid,
    outsideStandardRange,
    base,
    discountedRaw,
    discounted,
    beforeTaxRaw: beforeTax,
    beforeTax,
    sale,
  };
}
