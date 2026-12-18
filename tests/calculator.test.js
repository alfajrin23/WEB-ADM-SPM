import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CALCULATOR_PRE_TAX_DIVISOR,
  calculatorValues,
  createInitialCalculatorState,
  getBelanjaMaxWidthPresets,
  loadCustomMaxPaperWidths,
  maxSusunForBelanja,
  paperWidthFor,
  paperWidthForBelanja,
  roundToHundredAboveFifty,
  saveCustomMaxPaperWidths,
  specWidthAllowance,
} from '../src/calculator.js';
import { renderPage } from '../src/views.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

test('specWidthAllowance returns 0.4 for CF/BF/AF/E/F and 0.6 for BC/F and BA/F', () => {
  for (const spec of ['CF', 'BF', 'AF', 'E/F', ' cf ', 'e/f']) {
    assert.equal(specWidthAllowance(spec), 0.4, `expected 0.4 for ${spec}`);
  }
  for (const spec of ['BC/F', 'BA/F', ' bc/f ', 'ba/f']) {
    assert.equal(specWidthAllowance(spec), 0.6, `expected 0.6 for ${spec}`);
  }
});

test('roundToHundredAboveFifty rounds <= 50 down and > 50 up to nearest 100', () => {
  assert.equal(roundToHundredAboveFifty(2840), 2800);
  assert.equal(roundToHundredAboveFifty(2849.99), 2800);
  assert.equal(roundToHundredAboveFifty(2850), 2800);
  assert.equal(roundToHundredAboveFifty(2850.0000000000005), 2800);
  assert.equal(roundToHundredAboveFifty(2850.01), 2900);
  assert.equal(roundToHundredAboveFifty(2851), 2900);
  assert.equal(roundToHundredAboveFifty(2899.95), 2900);
  assert.equal(roundToHundredAboveFifty(2900), 2900);
  assert.equal(roundToHundredAboveFifty(50), 0);
  assert.equal(roundToHundredAboveFifty(50.5), 100);
  assert.equal(roundToHundredAboveFifty(51), 100);
  assert.equal(roundToHundredAboveFifty(0), 0);
  assert.equal(roundToHundredAboveFifty(-120), 0);
});

test('Kalkulator Jual always uses L + 0.6 + T across all 6 specs (no 0.4/0.6 spec split)', () => {
  const doubleWall = calculatorValues({
    mode: 'jual',
    substance: '3',
    spec: 'BC/F',
    panjang: '18',
    lebar: '18',
    tinggi: '28.5',
    diskon: '3',
    margin: '40',
  });
  assert.equal(doubleWall.nlLabel, 'L + 0,6 + T');
  assert.equal(doubleWall.allowance, 0.6);
  assert.ok(Math.abs(doubleWall.nl - 47.1) < 1e-9);
  assert.equal(doubleWall.pxl, 76);
  assert.equal(doubleWall.susun, 3);
  assert.equal(doubleWall.paperWidth, 145);
  // Jual also rounds adjusted price to nearest 100 (<= 50 down, > 50 up)
  const expectedBase = (145 * 76 * 7507 / 10000) / 3;
  const expectedAdjustedRaw = expectedBase * 1.03; // ~2840.298 => rounds down to 2800
  assert.ok(Math.abs(doubleWall.base - expectedBase) < 1e-9);
  assert.ok(Math.abs(doubleWall.discountedRaw - expectedAdjustedRaw) < 1e-9);
  assert.equal(doubleWall.discounted, 2800);
  assert.ok(Math.abs(doubleWall.beforeTax - 2800 / CALCULATOR_PRE_TAX_DIVISOR) < 1e-9);
  assert.ok(Math.abs(doubleWall.sale - (2800 / CALCULATOR_PRE_TAX_DIVISOR) * 1.4) < 1e-9);

  // Jual rounding up (> 50): diskon 3.5% on ~2757.57 => ~2854.09 => rounds up to 2900
  const jualRoundUp = calculatorValues({
    mode: 'jual',
    substance: '3',
    spec: 'BC/F',
    panjang: '18',
    lebar: '18',
    tinggi: '28.5',
    diskon: '3.5',
    margin: '40',
  });
  assert.ok(jualRoundUp.discountedRaw > 2850 && jualRoundUp.discountedRaw < 2900);
  assert.equal(jualRoundUp.discounted, 2900);
  assert.ok(Math.abs(jualRoundUp.beforeTax - 2900 / CALCULATOR_PRE_TAX_DIVISOR) < 1e-9);
  assert.ok(Math.abs(jualRoundUp.sale - (2900 / CALCULATOR_PRE_TAX_DIVISOR) * 1.4) < 1e-9);

  // Every spec (BF, CF, AF, E/F, BC/F, BA/F) keeps L + 0,6 + T = 47.1 in Kalkulator Jual
  for (const spec of ['CF', 'BF', 'AF', 'E/F', 'BC/F', 'BA/F']) {
    const res = calculatorValues({
      mode: 'jual',
      substance: '3',
      spec,
      panjang: '18',
      lebar: '18',
      tinggi: '28.5',
      diskon: '3',
      margin: '40',
    });
    assert.equal(res.nlLabel, 'L + 0,6 + T', `Jual ${spec} nlLabel`);
    assert.equal(res.allowance, 0.6, `Jual ${spec} allowance`);
    assert.ok(Math.abs(res.nl - 47.1) < 1e-9, `Jual ${spec} nl`);
    assert.equal(res.susun, 3, `Jual ${spec} susun`);
    assert.equal(res.paperWidth, 145, `Jual ${spec} paperWidth`);
  }
});

test('Kalkulator Jual paper width & susun boundaries (nl * susun + 2, step 5 cm, min 100, max 180, max 4x)', () => {
  // Exact 180 cm fit: L=20, T=38.7333 => nl=59.3333 => 59.3333*3 = 178.0, +2 = 180.0 => susun=3, pw=180
  const fit180 = calculatorValues({
    mode: 'jual',
    substance: '3',
    spec: 'BF',
    panjang: '30',
    lebar: '20',
    tinggi: String(178 / 3 - 20.6),
    diskon: '0',
    margin: '20',
  });
  assert.equal(fit180.susun, 3);
  assert.equal(fit180.paperWidth, 180);
  assert.equal(fit180.outsideStandardRange, false);

  // Just over 180 cm for 3x: L=40, T=18.8 => nl=59.4 for BOTH BF & BC/F => 59.4*3+2=180.2>180 => susun=2, pw=125
  for (const spec of ['BF', 'BC/F']) {
    const res = calculatorValues({
      mode: 'jual',
      substance: '3',
      spec,
      panjang: '30',
      lebar: '40',
      tinggi: '18.8',
      diskon: '0',
      margin: '20',
    });
    assert.ok(Math.abs(res.nl - 59.4) < 1e-9);
    assert.equal(res.susun, 2);
    assert.equal(res.paperWidth, 125);
    assert.equal(res.outsideStandardRange, false);
  }

  // Exact 5 cm boundary at 145 vs 150:
  // nl = 47.6667 => 47.6667*3 = 143.0, +2 = 145.0 => pw=145
  const b145 = calculatorValues({ mode: 'jual', substance: '3', spec: 'BF', panjang: '20', lebar: '20', tinggi: String(143 / 3 - 20.6), diskon: '0', margin: '0' });
  assert.equal(b145.susun, 3);
  assert.equal(b145.paperWidth, 145);

  // nl = 47.7 => 47.7*3 = 143.1, +2 = 145.1 => pw=150
  const b150 = calculatorValues({ mode: 'jual', substance: '3', spec: 'BF', panjang: '20', lebar: '20', tinggi: '27.1', diskon: '0', margin: '0' });
  assert.equal(b150.susun, 3);
  assert.equal(b150.paperWidth, 150);

  // Small box hits min 100 cm and max 4x susun cap: L=10, T=10 => nl=20.6 => 4x => 82.4+2=84.4 => min 100 cm
  const smallBox = calculatorValues({ mode: 'jual', substance: '3', spec: 'BF', panjang: '15', lebar: '10', tinggi: '10', diskon: '0', margin: '0' });
  assert.equal(smallBox.susun, 4);
  assert.equal(smallBox.paperWidth, 100);

  // Oversized single susun (> 180 cm): L=100, T=80 => nl=180.6 => 1x => 182.6 => 185 cm, outsideStandardRange=true
  const oversized = calculatorValues({ mode: 'jual', substance: '3', spec: 'BC/F', panjang: '100', lebar: '100', tinggi: '80', diskon: '0', margin: '0' });
  assert.equal(oversized.susun, 1);
  assert.equal(oversized.paperWidth, 185);
  assert.equal(oversized.outsideStandardRange, true);
});

test('Kalkulator Jual maintains backward compatibility with legacy flat object', () => {
  const legacy = calculatorValues({
    substance: '3',
    spec: 'BC/F',
    panjang: '18',
    lebar: '18',
    tinggi: '28.5',
    diskon: '3',
    margin: '40',
  });
  assert.equal(legacy.mode, 'jual');
  assert.equal(legacy.susun, 3);
  assert.equal(legacy.paperWidth, 145);
});

test('Kalkulator Belanja uses only Panjang & Lebar, direct Panjang formula, exact adjusted price, and integer beforeTax', () => {
  // Real PO item #1: 218 x 89.6 BC/F, K125/M125/K125 (substance 3), diskon 14%, maxW 220 => PO = 15.688
  const po1 = calculatorValues({
    mode: 'belanja',
    substance: '3',
    spec: 'BC/F',
    panjang: '218',
    lebar: '89.6',
    tinggi: '999', // must be ignored in belanja mode
    maxPaperWidth: '220',
    diskon: '14',
    margin: '50', // must be ignored in belanja mode
  });

  assert.equal(po1.mode, 'belanja');
  assert.equal(po1.nlLabel, 'L + 0,6');
  assert.ok(Math.abs(po1.nl - 90.2) < 1e-9);
  assert.equal(po1.susun, 2);
  assert.equal(po1.paperWidth, 185);
  assert.ok(Math.abs(po1.paperWidthPerSusun - 92.5) < 1e-9);

  // Base = (Lebar kertas / susun) * Panjang * pricelist / 10000
  const expectedBase = 92.5 * 218 * 7507 / 10000;
  const expectedAdjusted = expectedBase * 1.14;
  assert.ok(Math.abs(po1.base - expectedBase) < 1e-9);
  // Belanja keeps exact adjusted price (no 100-rounding)
  assert.ok(Math.abs(po1.discounted - expectedAdjusted) < 1e-9);
  assert.ok(Math.abs(po1.beforeTaxRaw - expectedAdjusted / 1.1) < 1e-9);
  // Harga sebelum PPN rounded to nearest rupiah matches PO exactly: 15.688
  assert.equal(po1.beforeTax, 15688);
  assert.equal(po1.outsideStandardRange, false);
});

test('Kalkulator Belanja matches ALL 7 PO items (#1..#7) and PO subtotal (111.224.600) with zero rupiah diff', () => {
  const poCases = [
    { no: 1, p: '218',   l: '89.6',  spec: 'BC/F', qty: 1200, expectedSusun: 2, expectedPw: 185, expectedPo: 15688 },
    { no: 2, p: '198.5', l: '96.3',  spec: 'BC/F', qty: 2000, expectedSusun: 2, expectedPw: 195, expectedPo: 15057 },
    { no: 3, p: '102',   l: '116',   spec: 'BF',   qty: 1500, expectedSusun: 1, expectedPw: 120, expectedPo: 5755  },
    { no: 4, p: '102',   l: '83',    spec: 'BF',   qty: 2000, expectedSusun: 2, expectedPw: 170, expectedPo: 4077  },
    { no: 5, p: '161',   l: '35',    spec: 'BC/F', qty: 2500, expectedSusun: 5, expectedPw: 180, expectedPo: 4509  },
    { no: 6, p: '127.9', l: '107.9', spec: 'BC/F', qty: 1000, expectedSusun: 2, expectedPw: 220, expectedPo: 10946 },
    { no: 7, p: '142.5', l: '51',    spec: 'BC/F', qty: 4000, expectedSusun: 4, expectedPw: 210, expectedPo: 5820  },
  ];

  let subtotal = 0;
  for (const c of poCases) {
    const res = calculatorValues({
      mode: 'belanja',
      substance: '3',
      spec: c.spec,
      panjang: c.p,
      lebar: c.l,
      maxPaperWidth: '220',
      diskon: '14',
    });
    assert.equal(res.susun, c.expectedSusun, `PO #${c.no} susun`);
    assert.equal(res.paperWidth, c.expectedPw, `PO #${c.no} paperWidth`);
    assert.equal(res.beforeTax, c.expectedPo, `PO #${c.no} beforeTax`);
    subtotal += res.beforeTax * c.qty;
  }
  assert.equal(subtotal, 111224600);
});

test('Kalkulator Belanja computes paperWidth as ceil5(L * susun + 2) across 205/210/215/220 boundaries', () => {
  // User case 1: P=178, L=67.4, susun=3 => 67.4*3 = 202.2, +2 = 204.2 => 205 cm (NOT 210!)
  const case205Bcf = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '178', lebar: '67.4', maxPaperWidth: '220', diskon: '14' });
  assert.equal(case205Bcf.susun, 3);
  assert.equal(case205Bcf.paperWidth, 205);
  assert.ok(Math.abs(case205Bcf.paperWidthPerSusun - 205 / 3) < 1e-9);
  assert.equal(case205Bcf.beforeTax, Math.round((((205 / 3) * 178 * 7507) / 10000) * 1.14 / 1.1));

  const case205Bf = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BF', panjang: '178', lebar: '67.4', maxPaperWidth: '220', diskon: '14' });
  assert.equal(case205Bf.susun, 3);
  assert.equal(case205Bf.paperWidth, 205);
  assert.equal(case205Bf.nlLabel, 'L + 0,4');

  // User case 2: L*susun = 203.1 (L=67.7, susun=3) => 203.1 + 2 = 205.1 => 210 cm
  const case210 = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '178', lebar: '67.7', maxPaperWidth: '220', diskon: '14' });
  assert.equal(case210.susun, 3);
  assert.equal(case210.paperWidth, 210);
  assert.equal(case210.paperWidthPerSusun, 70);

  // Exact 5 cm step boundaries with +2 cm edge trim
  assert.equal(paperWidthForBelanja(202.2), 205); // 204.2 -> 205
  assert.equal(paperWidthForBelanja(203.0), 205); // 205.0 -> 205
  assert.equal(paperWidthForBelanja(203.1), 210); // 205.1 -> 210
  assert.equal(paperWidthForBelanja(208.0), 210); // 210.0 -> 210
  assert.equal(paperWidthForBelanja(208.1), 215); // 210.1 -> 215
  assert.equal(paperWidthForBelanja(213.0), 215); // 215.0 -> 215
  assert.equal(paperWidthForBelanja(213.1), 220); // 215.1 -> 220
  assert.equal(paperWidthForBelanja(218.0), 220); // 220.0 -> 220
});

test('Kalkulator Belanja supports 180, 220, and arbitrary custom maxPaperWidth', () => {
  // L=51:
  // 180 cm: 3x => 51*3+2 = 155 cm
  // 220 cm: 4x => 51*4+2 = 206 => 210 cm (PO #7 = 5.820)
  // 270 cm: 5x => 51*5+2 = 257 => 260 cm
  const at180 = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '142.5', lebar: '51', maxPaperWidth: '180', diskon: '14' });
  const at220 = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '142.5', lebar: '51', maxPaperWidth: '220', diskon: '14' });
  const at270 = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '142.5', lebar: '51', maxPaperWidth: '270', diskon: '14' });

  assert.equal(at180.susun, 3);
  assert.equal(at180.paperWidth, 155);
  assert.ok(Math.abs(at180.paperWidthPerSusun - 155 / 3) < 1e-9);

  assert.equal(at220.susun, 4);
  assert.equal(at220.paperWidth, 210);
  assert.equal(at220.paperWidthPerSusun, 52.5);
  assert.equal(at220.beforeTax, 5820);

  assert.equal(at270.susun, 5);
  assert.equal(at270.paperWidth, 260);
  assert.equal(at270.paperWidthPerSusun, 52);

  // PO #1 (L=89.6, BC/F) clearly differs between 180 cm (1x @ 100) and 220 cm (2x @ 185)
  const po1At180 = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '218', lebar: '89.6', maxPaperWidth: '180', diskon: '14' });
  const po1At220 = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '218', lebar: '89.6', maxPaperWidth: '220', diskon: '14' });
  assert.equal(po1At180.susun, 1);
  assert.equal(po1At180.paperWidth, 100);
  assert.equal(po1At220.susun, 2);
  assert.equal(po1At220.paperWidth, 185);
  assert.equal(po1At220.beforeTax, 15688);

  // Exact boundary: L=54.5 at 220 => 4x gives 54.5*4+2 = 220 => 220 cm
  assert.equal(maxSusunForBelanja(54.5, 220), 4);
  assert.equal(paperWidthForBelanja(54.5 * 4), 220);

  // Non-multiple-of-5 custom max width (e.g. 183 => max roll <= 183 is 180)
  // L=35.6: 5x => 35.6*5+2 = 180 <= 183
  assert.equal(maxSusunForBelanja(35.6, 183), 5);
  assert.equal(paperWidthForBelanja(35.6 * 5), 180);

  // Exceeding configured max width falls back to susun=1 with warning flag
  const overflow = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '100', lebar: '230', maxPaperWidth: '220', diskon: '0' });
  assert.equal(overflow.susun, 1);
  assert.equal(overflow.paperWidth, 235);
  assert.equal(overflow.outsideStandardRange, true);
});

test('Kalkulator Belanja applies 0.4 vs 0.6 across all 6 specs', () => {
  for (const spec of ['CF', 'BF', 'AF', 'E/F']) {
    const res = calculatorValues({ mode: 'belanja', substance: '3', spec, panjang: '100', lebar: '50', maxPaperWidth: '180', diskon: '0' });
    assert.equal(res.nlLabel, 'L + 0,4');
    assert.ok(Math.abs(res.nl - 50.4) < 1e-9);
  }
  for (const spec of ['BC/F', 'BA/F']) {
    const res = calculatorValues({ mode: 'belanja', substance: '3', spec, panjang: '100', lebar: '50', maxPaperWidth: '180', diskon: '0' });
    assert.equal(res.nlLabel, 'L + 0,6');
    assert.ok(Math.abs(res.nl - 50.6) < 1e-9);
  }
});

test('Kalkulator Belanja computes positive & negative diskon without 100-rounding and rounds beforeTax to whole rupiah', () => {
  // Using substance 1, spec BF (unit = 4283), L = 50 (50*3+2 = 152 => paperWidth = 155, paperWidthPerSusun = 155/3)
  const unit = 4283;
  const pFor = (target) => (target * 10000) / ((155 / 3) * unit);

  const negDisc = calculatorValues({ mode: 'belanja', substance: '1', spec: 'BF', panjang: String(pFor(3155.555556)), lebar: '50', maxPaperWidth: '180', diskon: '-10' });
  assert.ok(Math.abs(negDisc.discounted - 2840) < 1e-3);
  assert.equal(negDisc.beforeTax, Math.round(2840 / 1.1)); // 2582

  const posDisc = calculatorValues({ mode: 'belanja', substance: '1', spec: 'BF', panjang: String(pFor(2600)), lebar: '50', maxPaperWidth: '180', diskon: '10' });
  assert.ok(Math.abs(posDisc.discounted - 2860) < 1e-6);
  assert.equal(posDisc.beforeTax, Math.round(2860 / 1.1)); // 2600
});

test('Kalkulator Belanja handles empty/zero inputs gracefully without bogus susun', () => {
  const emptyLebar = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '100', lebar: '', maxPaperWidth: '220', diskon: '0' });
  assert.equal(emptyLebar.nl, 0);
  assert.equal(emptyLebar.susun, 0);
  assert.equal(emptyLebar.validWidth, false);
  assert.equal(emptyLebar.valid, false);

  const emptyPanjang = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '', lebar: '51', maxPaperWidth: '220', diskon: '0' });
  assert.equal(emptyPanjang.validWidth, true);
  assert.equal(emptyPanjang.susun, 4);
  assert.equal(emptyPanjang.paperWidth, 210);
  assert.equal(emptyPanjang.valid, false);
  assert.equal(emptyPanjang.base, 0);

  const emptyMaxWidth = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '100', lebar: '52', maxPaperWidth: '', diskon: '0' });
  assert.equal(emptyMaxWidth.validWidth, false);
  assert.equal(emptyMaxWidth.valid, false);
});

test('Custom maxPaperWidth presets persist, sort, deduplicate, and preserve built-in 180/220', () => {
  const storage = createMemoryStorage();
  const saved = saveCustomMaxPaperWidths([250, 180, 200, 250, -10, 'abc', 220, 160], storage);
  assert.deepEqual(saved, [160, 200, 250]);

  const reloaded = loadCustomMaxPaperWidths(storage);
  assert.deepEqual(reloaded, [160, 200, 250]);

  const presets = getBelanjaMaxWidthPresets(reloaded);
  assert.deepEqual(presets, [
    { value: 160, isDefault: false },
    { value: 180, isDefault: true },
    { value: 200, isDefault: false },
    { value: 220, isDefault: true },
    { value: 250, isDefault: false },
  ]);
});

test('Rendered Kalkulator page shows correct fields and labels for both Jual and Belanja modes', () => {
  const calcState = createInitialCalculatorState([250]);
  calcState.mode = 'belanja';
  calcState.belanja.spec = 'CF';
  const belanjaHtml = renderPage('kalkulator', {}, { calculator: calcState, calculatorTarget: null });

  assert.match(belanjaHtml, /role="tablist"/);
  assert.match(belanjaHtml, /id="calc-tab-jual"[^>]*aria-selected="false"/);
  assert.match(belanjaHtml, /id="calc-tab-belanja"[^>]*aria-selected="true"/);
  assert.match(belanjaHtml, /data-calc="panjang"/);
  assert.match(belanjaHtml, /data-calc="lebar"/);
  assert.doesNotMatch(belanjaHtml, /data-calc="tinggi"/);
  assert.match(belanjaHtml, /data-calc="maxPaperWidth"/);
  assert.match(belanjaHtml, /data-width="180"/);
  assert.match(belanjaHtml, /data-width="220"/);
  assert.match(belanjaHtml, /data-width="250"/);
  assert.match(belanjaHtml, /data-calc-output="paper-width-per-susun"/);
  assert.match(belanjaHtml, /data-calc-label="nl">L \+ 0,4</);
  assert.doesNotMatch(belanjaHtml, /data-calc="margin"/);
  assert.doesNotMatch(belanjaHtml, /data-calc-output="sale"/);
  assert.match(belanjaHtml, /data-calc-output="before-tax"/);
  assert.match(belanjaHtml, /data-calc-output="before-tax-note"/);
  assert.match(belanjaHtml, /Buangan 2 cm \(L × susun \+ 2\)/);
  assert.match(belanjaHtml, /Nilai terbesar, batas 220 cm/);

  assert.match(belanjaHtml, /CF, BF, AF, E\/F → \+0,4 cm · BC\/F, BA\/F → \+0,6 cm/);

  calcState.mode = 'jual';
  calcState.jual.spec = 'E/F';
  const jualHtml = renderPage('kalkulator', {}, { calculator: calcState, calculatorTarget: null });
  assert.match(jualHtml, /id="calc-tab-jual"[^>]*aria-selected="true"/);
  assert.match(jualHtml, /data-calc="tinggi"/);
  assert.match(jualHtml, /data-calc="margin"/);
  assert.match(jualHtml, /data-calc-output="sale"/);
  assert.match(jualHtml, /data-calc-output="adjusted-note"/);
  assert.match(jualHtml, /data-calc-label="nl">L \+ 0,6 \+ T</);
  assert.doesNotMatch(jualHtml, /CF, BF, AF, E\/F → \+0,4 cm/);

  // Verify every spec renders 0,4/0,6 in Belanja and ALWAYS 0,6 in Jual
  for (const [spec, expectedAllowance] of [['CF', '0,4'], ['BF', '0,4'], ['AF', '0,4'], ['E/F', '0,4'], ['BC/F', '0,6'], ['BA/F', '0,6']]) {
    calcState.mode = 'belanja';
    calcState.belanja.spec = spec;
    const htmlBelanja = renderPage('kalkulator', {}, { calculator: calcState, calculatorTarget: 0 });
    assert.match(htmlBelanja, new RegExp(`data-calc-label="nl">L \\+ ${expectedAllowance}<`));
    const belanjaVals = calculatorValues(calcState);
    assert.match(htmlBelanja, new RegExp(`data-act="use-price" data-price="${Math.round(belanjaVals.beforeTax)}"`));

    calcState.mode = 'jual';
    calcState.jual.spec = spec;
    const htmlJual = renderPage('kalkulator', {}, { calculator: calcState, calculatorTarget: 0 });
    assert.match(htmlJual, /data-calc-label="nl">L \+ 0,6 \+ T</);
    const jualVals = calculatorValues(calcState);
    assert.match(htmlJual, new RegExp(`data-act="use-price" data-price="${Math.round(jualVals.sale)}"`));
  }
});
