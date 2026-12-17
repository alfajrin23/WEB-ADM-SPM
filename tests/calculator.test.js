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

test('Kalkulator Jual uses L + 0.6 + T for BC/F & BA/F and L + 0.4 + T for CF/BF/AF/E/F', () => {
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

  for (const spec of ['CF', 'BF', 'AF', 'E/F']) {
    const singleWall = calculatorValues({
      mode: 'jual',
      substance: '3',
      spec,
      panjang: '18',
      lebar: '18',
      tinggi: '28.5',
      diskon: '3',
      margin: '40',
    });
    assert.equal(singleWall.nlLabel, 'L + 0,4 + T');
    assert.ok(Math.abs(singleWall.nl - 46.9) < 1e-9);
  }

  const baFlute = calculatorValues({
    mode: 'jual',
    substance: '3',
    spec: 'BA/F',
    panjang: '18',
    lebar: '18',
    tinggi: '28.5',
    diskon: '3',
    margin: '40',
  });
  assert.equal(baFlute.nlLabel, 'L + 0,6 + T');
  assert.ok(Math.abs(baFlute.nl - 47.1) < 1e-9);
});

test('Kalkulator Jual boundary: 0.4 vs 0.6 allowance accurately affects susun at 180 cm limit', () => {
  // L=40, T=18.8: BF => nl=59.2 (x3=177.6, +2=179.6 => 180cm, susun=3)
  // BC/F => nl=59.4 (x3=178.2, +2=180.2 => 185cm > 180, susun=2)
  const bf = calculatorValues({
    mode: 'jual',
    substance: '3',
    spec: 'BF',
    panjang: '30',
    lebar: '40',
    tinggi: '18.8',
    diskon: '0',
    margin: '20',
  });
  const bcf = calculatorValues({
    mode: 'jual',
    substance: '3',
    spec: 'BC/F',
    panjang: '30',
    lebar: '40',
    tinggi: '18.8',
    diskon: '0',
    margin: '20',
  });
  assert.equal(bf.susun, 3);
  assert.equal(bf.paperWidth, 180);
  assert.equal(bcf.susun, 2);
  assert.equal(bcf.paperWidth, 125);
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

test('Kalkulator Belanja uses only Panjang & Lebar, direct Panjang formula, and Lebar kertas / susun', () => {
  const res180 = calculatorValues({
    mode: 'belanja',
    substance: '3',
    spec: 'BC/F',
    panjang: '116',
    lebar: '52',
    tinggi: '999', // must be ignored in belanja mode
    maxPaperWidth: '180',
    diskon: '0',
    margin: '50', // must be ignored in belanja mode
  });

  assert.equal(res180.mode, 'belanja');
  assert.equal(res180.nlLabel, 'L + 0,6');
  assert.ok(Math.abs(res180.nl - 52.6) < 1e-9);
  assert.equal(res180.susun, 3);
  assert.equal(res180.paperWidth, 160);
  assert.ok(Math.abs(res180.paperWidthPerSusun - 160 / 3) < 1e-9);

  // Base = (Lebar kertas / susun) * Panjang * pricelist / 10000
  const expectedBase = (160 / 3) * 116 * 7507 / 10000;
  assert.ok(Math.abs(res180.base - expectedBase) < 1e-9);
  // 4644.33... => <= 50 => rounded down to 4600
  assert.equal(res180.discounted, 4600);
  // Harga sebelum PPN computed from rounded adjusted price / 1.1
  assert.ok(Math.abs(res180.beforeTax - 4600 / 1.1) < 1e-9);
  assert.equal(res180.outsideStandardRange, false);
});

test('Kalkulator Belanja supports 180, 220, and arbitrary custom maxPaperWidth with unlimited susun', () => {
  // L=52, BC/F => nl=52.6
  const at180 = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '116', lebar: '52', maxPaperWidth: '180', diskon: '0' });
  const at220 = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '116', lebar: '52', maxPaperWidth: '220', diskon: '0' });
  const at270 = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '116', lebar: '52', maxPaperWidth: '270', diskon: '0' });

  assert.equal(at180.susun, 3);
  assert.equal(at180.paperWidth, 160);

  assert.equal(at220.susun, 4);
  assert.equal(at220.paperWidth, 215);
  assert.ok(Math.abs(at220.paperWidthPerSusun - 53.75) < 1e-9);
  // base = 53.75 * 116 * 7507 / 10000 = 4680.6145 => > 50 => 4700
  assert.equal(at220.discounted, 4700);
  assert.ok(Math.abs(at220.beforeTax - 4700 / 1.1) < 1e-9);

  // Custom 270 cm allows 5 susun (52.6 * 5 = 263 => paperWidth 265 <= 270)
  assert.equal(at270.susun, 5);
  assert.equal(at270.paperWidth, 265);
  assert.equal(at270.paperWidthPerSusun, 53);

  // Small width with 220 cm allows > 4 susun (L=30, BF => nl=30.4 => 7 susun => paperWidth 215 <= 220)
  const manySusun = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BF', panjang: '100', lebar: '30', maxPaperWidth: '220', diskon: '0' });
  assert.equal(manySusun.nlLabel, 'L + 0,4');
  assert.ok(Math.abs(manySusun.nl - 30.4) < 1e-9);
  assert.equal(manySusun.susun, 7);
  assert.equal(manySusun.paperWidth, 215);
  assert.ok(Math.abs(manySusun.paperWidthPerSusun - 215 / 7) < 1e-9);

  // Exact boundary: nl=54.5 at 220 => 54.5*4=218, +2=220 => paperWidth 220, susun=4
  assert.equal(maxSusunForBelanja(54.5, 220), 4);
  assert.equal(paperWidthFor(54.5 * 4), 220);

  // Non-multiple-of-5 custom max width (e.g. 183 => effective max 180)
  assert.equal(maxSusunForBelanja(20, 183), 8);
  assert.equal(paperWidthFor(20 * 8), 165);
  assert.ok(paperWidthFor(20 * 9) > 183);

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

test('Kalkulator Belanja rounding examples (2.840 -> 2.800, 2.850 -> 2.800, 2.851 -> 2.900) end-to-end', () => {
  // Using substance 1, spec BF (unit = 4283), L = 49.6 (nl = 50, susun = 3 at 180 => paperWidth = 155, paperWidthPerSusun = 155/3)
  // Pick panjang such that base is exact target value!
  const unit = 4283;
  const pFor = (target) => (target * 10000) / ((155 / 3) * unit);

  const r2840 = calculatorValues({ mode: 'belanja', substance: '1', spec: 'BF', panjang: String(pFor(2840)), lebar: '49.6', maxPaperWidth: '180', diskon: '0' });
  assert.ok(Math.abs(r2840.discountedRaw - 2840) < 1e-6);
  assert.equal(r2840.discounted, 2800);
  assert.ok(Math.abs(r2840.beforeTax - 2800 / 1.1) < 1e-9);

  const r2850 = calculatorValues({ mode: 'belanja', substance: '1', spec: 'BF', panjang: String(pFor(2850)), lebar: '49.6', maxPaperWidth: '180', diskon: '0' });
  assert.ok(Math.abs(r2850.discountedRaw - 2850) < 1e-6);
  assert.equal(r2850.discounted, 2800);
  assert.ok(Math.abs(r2850.beforeTax - 2800 / 1.1) < 1e-9);

  const r2851 = calculatorValues({ mode: 'belanja', substance: '1', spec: 'BF', panjang: String(pFor(2851)), lebar: '49.6', maxPaperWidth: '180', diskon: '0' });
  assert.ok(Math.abs(r2851.discountedRaw - 2851) < 1e-6);
  assert.equal(r2851.discounted, 2900);
  assert.ok(Math.abs(r2851.beforeTax - 2900 / 1.1) < 1e-9);

  // Verify negative and positive diskon percentages flow into the hundred-rounding rule
  const negDisc = calculatorValues({ mode: 'belanja', substance: '1', spec: 'BF', panjang: String(pFor(3155.555556)), lebar: '49.6', maxPaperWidth: '180', diskon: '-10' });
  assert.ok(Math.abs(negDisc.discountedRaw - 2840) < 1e-3);
  assert.equal(negDisc.discounted, 2800);
  assert.ok(Math.abs(negDisc.beforeTax - 2800 / 1.1) < 1e-9);

  const posDisc = calculatorValues({ mode: 'belanja', substance: '1', spec: 'BF', panjang: String(pFor(2600)), lebar: '49.6', maxPaperWidth: '180', diskon: '10' });
  assert.ok(Math.abs(posDisc.discountedRaw - 2860) < 1e-6);
  assert.equal(posDisc.discounted, 2900);
  assert.ok(Math.abs(posDisc.beforeTax - 2900 / 1.1) < 1e-9);
});

test('Kalkulator Belanja handles empty/zero inputs gracefully without bogus susun', () => {
  const emptyLebar = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '100', lebar: '', maxPaperWidth: '220', diskon: '0' });
  assert.equal(emptyLebar.nl, 0);
  assert.equal(emptyLebar.susun, 0);
  assert.equal(emptyLebar.validWidth, false);
  assert.equal(emptyLebar.valid, false);

  const emptyPanjang = calculatorValues({ mode: 'belanja', substance: '3', spec: 'BC/F', panjang: '', lebar: '52', maxPaperWidth: '220', diskon: '0' });
  assert.equal(emptyPanjang.validWidth, true);
  assert.equal(emptyPanjang.susun, 4);
  assert.equal(emptyPanjang.paperWidth, 215);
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

  calcState.mode = 'jual';
  calcState.jual.spec = 'E/F';
  const jualHtml = renderPage('kalkulator', {}, { calculator: calcState, calculatorTarget: null });
  assert.match(jualHtml, /id="calc-tab-jual"[^>]*aria-selected="true"/);
  assert.match(jualHtml, /data-calc="tinggi"/);
  assert.match(jualHtml, /data-calc="margin"/);
  assert.match(jualHtml, /data-calc-output="sale"/);
  assert.match(jualHtml, /data-calc-output="adjusted-note"/);
  assert.match(jualHtml, /data-calc-label="nl">L \+ 0,4 \+ T</);

  // Verify every spec renders the exact expected formula label in both modes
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
    assert.match(htmlJual, new RegExp(`data-calc-label="nl">L \\+ ${expectedAllowance} \\+ T<`));
    const jualVals = calculatorValues(calcState);
    assert.match(htmlJual, new RegExp(`data-act="use-price" data-price="${Math.round(jualVals.sale)}"`));
  }
});
