import {
  supabase, isConfigured, loadProfile, loadWorkspace, loadInputLogs, loadWorkspaceUsers,
  setWorkspaceId, setWorkspaceUserRole, saveRow, deleteRow, upsertRows,
} from './db.js';
import { inspectWorkbook } from './importer.js';
import { downloadWorkbook } from './exporter.js';
import {
  CAUSES, CASH_CATEGORIES, CUSTOMER_VAT_RATE, customerOrderFinancials, downloadCsv, escapeHtml as esc, formatDate, formatNumberInput, icon, integer, isoToday, localISODate, normalizeCashflowCategory,
  monthName, orderProgress, rupiah, statusForInvoice, supplierOrderReceivedQuantity, toNumber,
} from './helpers.js';
import { calculatorValues, pageTabs, renderPage, renderSignIn } from './views.js';
import {
  CALCULATOR_BELANJA_DEFAULT_MAX_WIDTHS,
  createDefaultBelanjaCalculator,
  createDefaultJualCalculator,
  createInitialCalculatorState,
  parseCalculatorNumber,
  saveCustomMaxPaperWidths,
} from './calculator.js';
import { compareCustomerOrders, filterOrders, productionOrderFields, supplierOrderFields } from './order-filters.js';
import { downloadReportCsv, isDeprecatedReportCategory, reportCategoryOptions } from './reports.js';
import { priceSpecs, pricelist } from './pricelist-data.js';
import {
  BARCODE_PER_PAGE,
  SAMPLE_PACKING_LIST,
  SAMPLE_UNEVEN_LIST,
  computePackQuantities,
  createBarcodeItem,
  createInitialBarcodeState,
  downloadBarcodeExcel,
  downloadBarcodePdf,
  downloadBarcodeSerialExcel,
  expandBarcodeLabels,
  formatQtyToken,
  formatSeq3,
  itemStatus,
  normalizeDescriptionKey,
  parseBarcodePaste,
  parseBarcodeWorkbook,
  parseFlexibleNumber,
  parsePackPattern,
  qrMatrixToSvg,
  renderBarcodeLabelModalBody,
  renderBarcodePackModalBody,
  renderBarcodePreviewContent,
  renderBarcodeSerialPreview,
  renderBarcodeStandardsModalBody,
  renderBarcodeSummaryCards,
  sanitizeBarcodeDescription,
  saveBarcodeDraft,
  saveCustomStandards,
  sumPackQtys,
  summarizePackQtys,
} from './barcode.js';
import './style.css';

const emptyData = () => ({
  company_settings: [], cashflow_transactions: [], supplier_ledger_entries: [], supplier_debt_adjustments: [], sales_invoices: [],
  supplier_purchase_orders: [], customer_orders: [], production_events: [],
});
const tablesByTab = {
  dashboard: ['company_settings', 'cashflow_transactions', 'sales_invoices', 'customer_orders', 'production_events'],
  cashflow: ['company_settings', 'cashflow_transactions', 'supplier_ledger_entries', 'supplier_debt_adjustments'],
  piutang: ['supplier_ledger_entries', 'supplier_debt_adjustments'],
  tagihan: ['sales_invoices'],
  'po-customer': ['customer_orders'],
  laporan: ['cashflow_transactions', 'sales_invoices', 'supplier_ledger_entries', 'supplier_debt_adjustments', 'customer_orders'],
  produksi: ['customer_orders', 'production_events'],
  supplier: ['supplier_purchase_orders'],
  kalkulator: [],
  barcode: [],
  impor: [],
  'logs-input': [],
};
const tableByAction = {
  'save-cashflow': 'cashflow_transactions', 'save-opening': 'company_settings',
  'save-supplier-entry': 'supplier_ledger_entries', 'save-invoice': 'sales_invoices', 'mark-invoice-paid': 'sales_invoices',
  'save-customer-order': 'customer_orders', 'save-production-event': 'production_events',
  'save-po': 'supplier_purchase_orders', 'save-received': 'supplier_purchase_orders',
  'save-quantities': 'customer_orders',
};
const customerOrderTaxAmount = (amount) => Math.round(amount * CUSTOMER_VAT_RATE * 100) / 100;

const state = {
  session: null,
  profile: null,
  profileLoading: false,
  profileError: '',
  tab: 'dashboard',
  authMode: 'login',
  authMessage: '',
  authMessageType: 'info',
  loading: false,
  loadError: '',
  data: emptyData(),
  loadedTables: new Set(),
  tableLoadedAt: new Map(),
  inputLogs: [],
  inputLogsMonth: '',
  inputLogsLoadedAt: 0,
  profiles: [],
  profilesLoaded: false,
  month: localISODate(new Date()).slice(0, 7),
  reportMonth: localISODate(new Date()).slice(0, 7),
  reportCategories: null,
  reportCategoryKnownCategories: [],
  reportCategoryStorageKey: '',
  reportCategoryPreferenceError: false,
  reportFiltersOpen: false,
  reportIncomeWeek: null,
  reportIncomePlanPeriod: 'month',
  incomeWeek: null,
  incomePlanPeriod: 'week',
  category: '',
  invoiceStatus: '',
  invoiceMonth: '',
  customerOrderMonth: '',
  productionMonth: '',
  supplierOrderMonth: '',
  search: '',
  modal: null,
  pendingDelete: null,
  expandedSuppliers: new Set(),
  expandedSupplierCustomers: new Set(),
  importFile: null,
  importPreview: null,
  calculator: createInitialCalculatorState(),
  calculatorTarget: null,
  barcode: createInitialBarcodeState(),
  barcodePreviewTimer: null,
  poDraft: null,
  toastTimer: null,
  searchTimer: null,
  busy: false,
};

const app = document.querySelector('#app');
const CASH_CREDIT_CATEGORIES = new Set(['Uang Masuk', 'Pencairan lewat', 'Dana Talang']);
const inputLogsCacheTtlMs = 5 * 60 * 1000;
let authHydration = 0;
let activeDataLoads = 0;
let dataLoadGeneration = 0;

function persistReportCategoryPreferences() {
  if (!state.reportCategoryStorageKey || !state.reportCategories) return;
  try {
    localStorage.setItem(state.reportCategoryStorageKey, JSON.stringify({
      categories: state.reportCategoryKnownCategories,
      selected: state.reportCategories,
    }));
    state.reportCategoryPreferenceError = false;
  } catch {
    state.reportCategoryPreferenceError = true;
  }
}

function syncReportCategoryPreferences() {
  const userId = state.session?.user?.id;
  const workspaceId = state.profile?.workspace_id;
  if (!userId || !workspaceId) return;
  const key = `spm-report-categories:${userId}:${workspaceId}`;
  const options = reportCategoryOptions(state.data);
  if (state.reportCategoryStorageKey !== key) {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(key) || 'null');
    } catch {
      state.reportCategoryPreferenceError = true;
    }
    const known = Array.isArray(saved?.categories)
      ? [...new Set(saved.categories.map(normalizeCashflowCategory).filter((category) => !isDeprecatedReportCategory(category)))] : [];
    const selected = Array.isArray(saved?.selected)
      ? [...new Set(saved.selected.map(normalizeCashflowCategory).filter((category) => !isDeprecatedReportCategory(category)))] : null;
    state.reportCategoryStorageKey = key;
    state.reportCategoryKnownCategories = [...new Set([...known, ...(selected || []), ...options])];
    state.reportCategories = selected
      ? [...new Set([...selected, ...options.filter((category) => !known.includes(category))])]
      : [...options];
    persistReportCategoryPreferences();
    return;
  }
  const previousKnown = Array.isArray(state.reportCategoryKnownCategories) ? state.reportCategoryKnownCategories : [];
  const previousSelected = Array.isArray(state.reportCategories) ? state.reportCategories : [];
  const known = [...new Set(previousKnown.map(normalizeCashflowCategory).filter((category) => !isDeprecatedReportCategory(category)))];
  const selected = [...new Set(previousSelected.map(normalizeCashflowCategory).filter((category) => !isDeprecatedReportCategory(category)))];
  const newCategories = options.filter((category) => !known.includes(category));
  state.reportCategoryKnownCategories = [...known, ...newCategories];
  state.reportCategories = [...new Set([...selected, ...newCategories])];
  if (newCategories.length
    || JSON.stringify(known) !== JSON.stringify(previousKnown)
    || JSON.stringify(selected) !== JSON.stringify(previousSelected)) {
    persistReportCategoryPreferences();
  }
}

function toast(message, type = 'success') {
  clearTimeout(state.toastTimer);
  const host = document.querySelector('.toast-stack');
  if (!host) return;
  host.innerHTML = `<div class="toast toast-${type}" role="status">${icon(type === 'error' ? 'alert' : type === 'info' ? 'file' : 'check', 17)}<span>${esc(message)}</span><button type="button" aria-label="Tutup notifikasi" data-act="dismiss-toast">${icon('close', 15)}</button></div>`;
  state.toastTimer = setTimeout(() => { const current = document.querySelector('.toast-stack'); if (current) current.innerHTML = ''; }, 3200);
}

function friendlyError(error) {
  const message = String(error?.message || error || 'Terjadi kesalahan.');
  if (/relation .* does not exist|schema cache|could not find the table/i.test(message)) {
    return 'Tabel aplikasi belum dibuat. Jalankan supabase/schema.sql pada SQL Editor Supabase, lalu muat ulang halaman.';
  }
  if (/supplier_purchase_orders_owner_id_po_number_key|supplier_po_workspace_number_uidx/i.test(message)) {
    return 'Nomor PO supplier sudah digunakan. Buka PO yang sudah ada untuk mengubahnya, atau gunakan nomor PO lain.';
  }
  if (/invalid login credentials/i.test(message)) return 'Email atau kata sandi belum cocok.';
  if (/email not confirmed/i.test(message)) return 'Konfirmasi alamat email dari tautan yang dikirim Supabase, lalu masuk kembali.';
  return message;
}

function render() {
  document.body.dataset.tab = state.tab;
  if (!isConfigured) {
    app.innerHTML = `<main class="auth-screen"><section class="auth-card"><img src="/brand-logo.png" class="auth-logo" alt="Logo CV Surya Pratama Mandiri"><p class="eyebrow">PENYIAPAN APLIKASI</p><h1>Hubungkan ruang kerja</h1><p class="auth-copy">Isi NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY di .env.local, lalu jalankan ulang server.</p><div class="notice notice-info">${icon('alert', 17)}<span>Kunci service role tidak diperlukan pada aplikasi browser.</span></div></section></main>`;
    return;
  }
  if (!state.session) {
    app.innerHTML = `${renderSignIn(state.authMode, state.authMessage, state.authMessageType, state.busy)}<div class="toast-stack"></div>`;
    return;
  }
  if (state.profileLoading) {
    app.innerHTML = `<main class="auth-screen"><section class="auth-card"><img src="/brand-logo.png" class="auth-logo" alt="Logo CV Surya Pratama Mandiri"><p class="eyebrow">CV SURYA PRATAMA MANDIRI</p><h1>Memeriksa akses akun</h1><p class="auth-copy">Menghubungkan akun ke ruang kerja perusahaan.</p><div class="loading-grid"><div class="skeleton-card"></div></div></section></main>`;
    return;
  }
  if (state.profileError) {
    app.innerHTML = `<main class="auth-screen"><section class="auth-card"><img src="/brand-logo.png" class="auth-logo" alt="Logo CV Surya Pratama Mandiri"><p class="eyebrow">CV SURYA PRATAMA MANDIRI</p><h1>Akses akun belum siap</h1><div class="notice notice-warn">${icon('alert', 17)}<span>${esc(state.profileError)}</span></div><button type="button" class="button secondary button-wide" data-act="signout">Keluar</button></section></main>`;
    return;
  }
  if (!state.profile?.workspace_id) {
    app.innerHTML = `<main class="auth-screen"><section class="auth-card"><img src="/brand-logo.png" class="auth-logo" alt="Logo CV Surya Pratama Mandiri"><p class="eyebrow">CV SURYA PRATAMA MANDIRI</p><h1>Akun menunggu akses</h1><p class="auth-copy">Akun <strong>${esc(state.session.user?.email || '')}</strong> sudah masuk, tetapi belum ditautkan ke ruang kerja. Minta developer memberi akses melalui menu Log Input.</p><button type="button" class="button secondary button-wide" data-act="signout">Keluar</button></section></main>`;
    return;
  }
  const displayName = state.session.user?.email || 'Akun SPM';
  const visibleTabs = pageTabs.filter(([key]) => key !== 'logs-input' || state.profile.role === 'developer');
  if (!visibleTabs.some(([key]) => key === state.tab)) state.tab = state.profile.role === 'staff' ? 'produksi' : 'dashboard';
  if (state.tab === 'laporan') syncReportCategoryPreferences();
  const tabs = visibleTabs.map(([key, label, glyph]) => `<button class="nav-tab ${state.tab === key ? 'active' : ''}" type="button" data-act="navigate" data-tab="${key}">${icon(glyph, 17)}<span>${esc(label)}</span></button>`).join('');
  app.innerHTML = `<div class="app-shell">
    <header class="topbar"><a class="brand" href="#" data-act="navigate" data-tab="dashboard"><img src="/brand-logo.png" alt="Logo CV Surya Pratama Mandiri"/><span><strong>CV Surya Pratama Mandiri</strong><small>${state.profile.role === 'developer' ? 'Developer' : 'Staff'} · Ruang kerja operasional</small></span></a>
      <a class="copyright-link" href="https://github.com/alfajrin23" target="_blank" rel="noopener noreferrer">Copyright 2026 by Al Fajrin A Alamsyah</a>
      <nav class="main-nav" aria-label="Menu utama">${tabs}</nav>
      <div class="account-menu"><span class="account-dot"></span><span class="account-email">${esc(displayName)}</span><button type="button" class="icon-button" aria-label="Keluar" title="Keluar" data-act="signout">${icon('logout', 17)}</button></div>
    </header>
    <main class="workspace"><div class="workspace-tools"><div><span class="live-dot"></span><span>Data tersimpan di Supabase</span></div>${['tagihan', 'produksi', 'po-customer', 'supplier', 'laporan', 'barcode'].includes(state.tab) ? '' : `<label class="month-control"><span>Periode</span><input aria-label="Pilih periode" data-filter="month" type="month" value="${esc(state.month)}"></label>`}</div>
      ${state.loadError ? `<div class="notice notice-warn setup-notice">${icon('alert', 18)}<span>${esc(state.loadError)}</span></div>` : ''}
      ${state.loading ? `<div class="loading-grid">${Array.from({ length: 6 }, () => '<div class="skeleton-card"></div>').join('')}</div>` : renderPage(state.tab, state.data, state)}
      <footer class="app-footer"><span>CV Surya Pratama Mandiri</span><span>Keuangan · PO · Produksi</span></footer>
    </main>${renderModal()}<div class="toast-stack"></div>
  </div>`;
}

function renderModal() {
  if (!state.modal) return '';
  const { title, body, action = '', submit = 'Simpan', width = '' } = state.modal;
  const form = action
    ? `<form class="form-stack modal-form" data-form="modal" data-action="${esc(action)}" ${state.modal.attrs || ''}>${body}<div class="modal-actions"><button type="button" class="button secondary" data-act="close-modal">${icon('close', 16)}<span>Batal</span></button><button class="button primary" type="submit" ${state.busy ? 'disabled' : ''}>${icon('save', 16)}<span>${esc(submit)}</span></button></div></form>`
    : `${body}<div class="modal-actions"><button type="button" class="button secondary" data-act="close-modal">${icon('close', 16)}<span>Tutup</span></button></div>`;
  return `<div class="modal-backdrop" data-act="backdrop"><section class="modal-card ${width}" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-modal-card><header class="modal-heading"><div><p class="eyebrow">CV SURYA PRATAMA MANDIRI</p><h2 id="modal-title">${esc(title)}</h2></div><button type="button" class="icon-button" aria-label="Tutup" data-act="close-modal">${icon('close', 18)}</button></header>${form}</section></div>`;
}

function updateLocalRow(table, row) {
  if (!table || !row) return;
  if (table === 'company_settings') {
    state.data.company_settings = [row];
  } else {
    const rows = state.data[table] || [];
    const index = rows.findIndex((item) => item.id === row.id);
    state.data[table] = index < 0
      ? [row, ...rows]
      : rows.map((item, rowIndex) => rowIndex === index ? row : item);
  }
  state.loadedTables.add(table);
  state.tableLoadedAt.set(table, Date.now());
}

function removeLocalRow(table, id) {
  if (!table || !id || !state.data[table]) return;
  state.data[table] = state.data[table].filter((row) => row.id !== id);
  state.tableLoadedAt.set(table, Date.now());
}

async function refreshData({
  tables = tablesByTab[state.tab] || [], forceTables = false,
  includeAdmin = state.tab === 'logs-input',
  showLoading = true,
} = {}) {
  const tablesToLoad = [...new Set(tables)].filter((table) => forceTables
    || !state.loadedTables.has(table)
    || Date.now() - (state.tableLoadedAt.get(table) || 0) > 60_000);
  const isDeveloper = state.profile?.role === 'developer' && includeAdmin;
  const requestedLogMonth = state.month;
  const shouldLoadLogs = isDeveloper && (state.inputLogsMonth !== requestedLogMonth || Date.now() - state.inputLogsLoadedAt > inputLogsCacheTtlMs);
  const shouldLoadProfiles = isDeveloper && !state.profilesLoaded;
  if (!tablesToLoad.length && !shouldLoadLogs && !shouldLoadProfiles) {
    if (showLoading) render();
    return;
  }

  const userId = state.session?.user?.id;
  const generation = dataLoadGeneration;
  state.loadError = '';
  if (showLoading) {
    activeDataLoads += 1;
    state.loading = true;
    render();
  }
  try {
    const [workspace, logs, profiles] = await Promise.all([
      tablesToLoad.length ? loadWorkspace(tablesToLoad) : Promise.resolve(null),
      shouldLoadLogs ? loadInputLogs(requestedLogMonth) : Promise.resolve(null),
      shouldLoadProfiles ? loadWorkspaceUsers() : Promise.resolve(null),
    ]);
    if (state.session?.user?.id !== userId) return;
    if (workspace) {
      if (workspace.cashflow_transactions) {
        const transactions = workspace.cashflow_transactions;
        workspace.cashflow_transactions = transactions.map((row) => ({
          ...row,
          category: normalizeCashflowCategory(row.category),
        }));
      }
      state.data = { ...state.data, ...workspace };
      tablesToLoad.forEach((table) => {
        state.loadedTables.add(table);
        state.tableLoadedAt.set(table, Date.now());
      });
    }
    if (logs && state.month === requestedLogMonth) {
      state.inputLogs = logs;
      state.inputLogsMonth = requestedLogMonth;
      state.inputLogsLoadedAt = Date.now();
    }
    if (profiles) {
      state.profiles = profiles;
      state.profilesLoaded = true;
    }
  } catch (error) {
    if (state.session?.user?.id === userId) state.loadError = friendlyError(error);
  } finally {
    if (showLoading) {
      if (generation === dataLoadGeneration) activeDataLoads = Math.max(0, activeDataLoads - 1);
      state.loading = activeDataLoads > 0;
    }
    render();
  }
}

function inputField(label, name, value = '', type = 'text', options = {}) {
  const attrs = options.attrs || '';
  const placeholder = options.placeholder ? `placeholder="${esc(options.placeholder)}"` : '';
  const required = options.required ? 'required' : '';
  const min = options.min !== undefined ? `${options.money ? 'data-min' : 'min'}="${options.min}"` : '';
  const max = options.max !== undefined ? `data-max="${options.max}"` : '';
  const step = options.step ? `${options.money ? 'data-step' : 'step'}="${options.step}"` : '';
  const inputType = options.money ? 'text' : type;
  const inputMode = options.money ? 'inputmode="decimal" data-money-input autocomplete="off"' : '';
  const inputValue = options.money ? formatNumberInput(value) : value;
  const full = options.full ? 'field-wide' : '';
  const hint = options.hint ? `<small>${esc(options.hint)}</small>` : '';
  if (type === 'textarea') return `<label class="field ${full}"><span>${esc(label)}</span><textarea name="${esc(name)}" ${required} ${placeholder} ${attrs}>${esc(value)}</textarea>${hint}</label>`;
  return `<label class="field ${full}"><span>${esc(label)}</span><input name="${esc(name)}" type="${inputType}" value="${esc(inputValue)}" ${required} ${min} ${max} ${step} ${inputMode} ${placeholder} ${attrs}>${hint}</label>`;
}

function selectField(label, name, choices, selected, options = {}) {
  return `<label class="field ${options.full ? 'field-wide' : ''}"><span>${esc(label)}</span><select name="${esc(name)}" ${options.required ? 'required' : ''} ${options.attrs || ''}>${choices.map(([value, title]) => `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(title)}</option>`).join('')}</select>${options.hint ? `<small>${esc(options.hint)}</small>` : ''}</label>`;
}

function openModal(modal) {
  state.modal = modal;
  render();
  setTimeout(() => document.querySelector('.modal-card input:not([type="hidden"]), .modal-card select, .modal-card textarea')?.focus(), 40);
}

function cashflowModal(row = {}) {
  const category = normalizeCashflowCategory(row.category || CASH_CATEGORIES[0]);
  const kind = CASH_CREDIT_CATEGORIES.has(category) ? 'credit' : (row.kind || 'debit');
  const entries = state.data.supplier_ledger_entries || [];
  const currentPayment = entries.find((entry) => entry.cashflow_transaction_id === row.id && entry.entry_type === 'payment');
  const selectedBillId = row.supplier_bill_id || '';
  const supplierBills = entries.filter((entry) => entry.entry_type === 'bill')
    .map((bill) => {
      const supplierBalance = Math.max(supplierBalanceFor(entries, bill.supplier, currentPayment?.id || '', state.data.supplier_debt_adjustments), 0);
      const remaining = linkedBillBalanceFor(entries, bill.id, currentPayment?.id || '');
      return { ...bill, remaining: remaining || 0, paymentLimit: Math.min(supplierBalance, remaining || 0) };
    })
    .filter((bill) => bill.paymentLimit > 0 || bill.id === selectedBillId)
    .sort((a, b) => normalizeSupplierName(a.supplier).localeCompare(normalizeSupplierName(b.supplier), 'id-ID')
      || (a.entry_date || '').localeCompare(b.entry_date || '') || String(a.id).localeCompare(String(b.id)));
  const selectedBill = supplierBills.find((bill) => bill.id === selectedBillId);
  const billOptions = supplierBills.map((bill) => {
    const description = bill.description || 'Tanpa keterangan';
    const label = `${bill.supplier} · ${formatDate(bill.entry_date)} · ${description} · ${rupiah(bill.amount)} · sisa ${rupiah(bill.remaining)}`;
    return `<option value="${esc(bill.id)}" ${bill.id === selectedBillId ? 'selected' : ''} data-payment-limit="${bill.paymentLimit}" data-supplier="${esc(bill.supplier)}" data-bill-date="${esc(formatDate(bill.entry_date))}" data-bill-description="${esc(description)}" data-bill-amount="${esc(rupiah(bill.amount))}" data-bill-remaining="${esc(rupiah(bill.remaining))}">${esc(label)}</option>`;
  }).join('');
  const supplierBillField = `<div class="field-wide cashflow-supplier-link" data-cashflow-supplier-link ${category === 'Cicilan hutang' ? '' : 'hidden'}><label class="field"><span>Pembayaran ini untuk tagihan supplier?</span><select name="supplier_bill_id" data-cashflow-bill-select><option value="" ${selectedBillId ? '' : 'selected'}>Tidak terkait hutang supplier</option>${billOptions}</select><small>Pilih tagihan berdasarkan supplier, tanggal, keterangan, nominal, dan sisa. Jika pembayaran hutang ini tidak terkait tagihan supplier, biarkan pilihan kosong.</small></label><p class="supplier-payment-preview" data-cashflow-bill-preview>${selectedBill ? `Tagihan dipilih: ${selectedBill.supplier} · ${formatDate(selectedBill.entry_date)} · ${selectedBill.description || 'Tanpa keterangan'} · ${rupiah(selectedBill.amount)}. Sisa pembayaran: ${rupiah(selectedBill.remaining)}.` : 'Pembayaran hutang supplier ini belum ditautkan ke tagihan supplier.'}</p></div>`;
  openModal({
    title: row.id ? 'Edit transaksi kas' : 'Transaksi kas baru', action: 'save-cashflow', submit: row.id ? 'Simpan perubahan' : 'Simpan transaksi',
    attrs: row.id ? `data-id="${row.id}"` : '',
    body: `<div class="form-grid">${inputField('Tanggal transaksi', 'transaction_date', row.transaction_date || isoToday(), 'date', { required: true })}${selectField('Kategori', 'category', CASH_CATEGORIES.map((item) => [item, item]), category, { required: true, attrs: 'data-cashflow-category' })}${supplierBillField}${inputField('Nama pengajuan', 'requester', row.requester || selectedBill?.supplier || '', 'text', { placeholder: 'Nama pemohon', attrs: 'data-cashflow-requester' })}${inputField('Nominal', 'amount', row.amount ?? '', 'number', { required: true, min: 0, max: selectedBill?.paymentLimit, step: '0.01', money: true, attrs: 'data-cashflow-amount' })}${inputField('Keterangan', 'description', row.description || '', 'textarea', { full: true, placeholder: 'Tujuan pengeluaran atau sumber dana', attrs: 'data-cashflow-description' })}<input type="hidden" name="kind" value="${kind}"></div><p class="form-hint">Kategori Uang Masuk, Pencairan lewat, dan Dana Talang menambah saldo; kategori lain dicatat sebagai debit.</p>`,
  });
}

function updateCashflowSupplierSelection(select) {
  const form = select.closest('form');
  if (!form) return;
  const option = select.selectedOptions[0];
  const amount = form.querySelector('[data-cashflow-amount]');
  if (amount) {
    if (option?.value) amount.dataset.max = option.dataset.paymentLimit || '0';
    else delete amount.dataset.max;
  }
  const preview = form.querySelector('[data-cashflow-bill-preview]');
  if (preview) {
    preview.textContent = option?.value
      ? `Tagihan dipilih: ${option.dataset.supplier} · ${option.dataset.billDate} · ${option.dataset.billDescription} · ${option.dataset.billAmount}. Sisa pembayaran: ${option.dataset.billRemaining}.`
      : 'Pembayaran hutang supplier ini belum ditautkan ke tagihan supplier.';
  }
  if (option?.value) {
    const requester = form.querySelector('[data-cashflow-requester]');
    const description = form.querySelector('[data-cashflow-description]');
    if (requester && (!requester.value.trim() || requester.value === form.dataset.suggestedSupplier)) {
      requester.value = option.dataset.supplier || '';
      form.dataset.suggestedSupplier = requester.value;
    }
    const suggestedDescription = `Pembayaran ${option.dataset.billDescription || 'tagihan supplier'}`;
    if (description && (!description.value.trim() || description.value === form.dataset.suggestedDescription)) {
      description.value = suggestedDescription;
      form.dataset.suggestedDescription = suggestedDescription;
    }
  }
}

function updateCashflowCategorySelection(select) {
  const form = select.closest('form');
  const field = form?.querySelector('[data-cashflow-supplier-link]');
  if (!field) return;
  field.hidden = normalizeCashflowCategory(select.value) !== 'Cicilan hutang';
  if (normalizeCashflowCategory(select.value) !== 'Cicilan hutang') {
    const amount = form.querySelector('[data-cashflow-amount]');
    if (amount) delete amount.dataset.max;
  } else {
    updateCashflowSupplierSelection(form.querySelector('[data-cashflow-bill-select]'));
  }
}

function invoiceCustomerField(value = '') {
  const customerNames = state.data.sales_invoices.reduce((names, invoice) => {
    const name = String(invoice.customer || '').trim();
    if (name && !names.has(name.toLocaleLowerCase('id-ID'))) names.set(name.toLocaleLowerCase('id-ID'), name);
    return names;
  }, new Map());
  const customers = [...customerNames.values()].sort((a, b) => a.localeCompare(b, 'id-ID', { sensitivity: 'base' }));
  return `<label class="field"><span>Nama customer</span><input name="customer" type="text" value="${esc(value)}" list="invoice-customer-suggestions" autocomplete="off" required><datalist id="invoice-customer-suggestions">${customers.map((customer) => `<option value="${esc(customer)}"></option>`).join('')}</datalist><small>Pilih nama customer yang sudah tersimpan atau ketik nama baru.</small></label>`;
}

function invoiceModal(row = {}) {
  openModal({
    title: row.id ? 'Edit invoice customer' : 'Invoice baru', action: 'save-invoice', submit: row.id ? 'Simpan perubahan' : 'Simpan invoice',
    attrs: row.id ? `data-id="${row.id}"` : '',
    body: `<div class="form-grid">${inputField('Tanggal invoice', 'invoice_date', row.invoice_date || isoToday(), 'date', { required: true })}${inputField('Jatuh tempo', 'due_date', row.due_date || '', 'date')}${invoiceCustomerField(row.customer || '')}${inputField('Nomor invoice', 'invoice_number', row.invoice_number || '', 'text', { required: true })}${inputField('Nomor PO', 'po_number', row.po_number || '')}${inputField('Nilai invoice', 'amount', row.amount ?? '', 'number', { required: true, min: 0, step: '0.01', money: true })}${inputField('Sudah dibayar', 'paid_amount', row.paid_amount || 0, 'number', { min: 0, step: '0.01', money: true })}${inputField('Tanggal pembayaran terakhir', 'paid_date', row.paid_date || '', 'date')}</div><p class="form-hint">Status dihitung dari sisa tagihan dan tanggal jatuh tempo.</p>`,
  });
}

function invoicePaymentDateModal(invoice) {
  const balance = Number(invoice.outstanding_amount ?? Math.max(Number(invoice.amount) - Number(invoice.paid_amount || 0), 0));
  openModal({
    title: 'Catat pembayaran invoice', action: 'mark-invoice-paid', submit: 'Simpan pembayaran',
    attrs: `data-id="${esc(invoice.id)}"`,
    body: `<p class="confirm-copy">Catat pembayaran untuk invoice <strong>${esc(invoice.invoice_number || '')}</strong>. Sisa tercatat ${rupiah(balance)}.</p><div class="form-grid">${inputField('Jumlah pembayaran', 'payment_amount', balance, 'number', { required: true, min: 0.01, step: '0.01', money: true })}${inputField('Tanggal pembayaran', 'paid_date', isoToday(), 'date', { required: true })}</div><p class="form-hint">Pembayaran dapat dicatat sebagian. Sistem mencatatnya sebagai uang masuk kategori Uang Masuk di Cashflow.</p>`,
  });
}

function normalizeSupplierName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
}

function supplierBalanceFor(entries, supplier, excludeId = '', adjustments = []) {
  const key = normalizeSupplierName(supplier);
  const ledgerBalance = entries
    .filter((row) => row.id !== excludeId && normalizeSupplierName(row.supplier) === key)
    .reduce((balance, row) => balance + (row.entry_type === 'bill' ? 1 : -1) * Number(row.amount || 0), 0);
  const adjustmentBalance = adjustments
    .filter((row) => normalizeSupplierName(row.supplier) === key)
    .reduce((balance, row) => balance + Number(row.amount || 0), 0);
  return ledgerBalance + adjustmentBalance;
}

function supplierDebtTotalFor(entries, adjustments, supplier) {
  const key = normalizeSupplierName(supplier);
  const bills = entries
    .filter((row) => row.entry_type === 'bill' && normalizeSupplierName(row.supplier) === key)
    .reduce((total, row) => total + Number(row.amount || 0), 0);
  return bills + adjustments
    .filter((row) => normalizeSupplierName(row.supplier) === key)
    .reduce((total, row) => total + Number(row.amount || 0), 0);
}

function linkedBillBalanceFor(entries, billId, excludeId = '') {
  const bill = entries.find((row) => row.id === billId && row.entry_type === 'bill');
  if (!bill) return null;
  const linkedPaid = entries
    .filter((row) => row.id !== excludeId && row.entry_type === 'payment' && row.linked_bill_id === billId)
    .reduce((total, row) => total + Number(row.amount || 0), 0);
  return Math.max(Number(bill.amount || 0) - linkedPaid, 0);
}

function supplierEntryModal(type, supplier = '', row = {}) {
  const payment = type === 'payment';
  const entries = state.data.supplier_ledger_entries;
  const supplierBalance = payment ? supplierBalanceFor(entries, supplier, row.id || '', state.data.supplier_debt_adjustments) : 0;
  if (payment && supplierBalance <= 0) {
    toast('Supplier ini tidak memiliki sisa tagihan untuk dibayar.', 'info');
    return;
  }
  const selectedBillId = row.linked_bill_id || '';
  const supplierBills = payment
    ? entries.filter((entry) => entry.entry_type === 'bill' && normalizeSupplierName(entry.supplier) === normalizeSupplierName(supplier))
      .map((bill) => {
        const remaining = linkedBillBalanceFor(entries, bill.id, row.id || '');
        return { ...bill, remaining, paymentLimit: Math.min(Math.max(supplierBalance, 0), remaining || 0) };
      })
      .filter((bill) => bill.paymentLimit > 0 || bill.id === selectedBillId)
      .sort((a, b) => (b.entry_date || '').localeCompare(a.entry_date || '') || (b.created_at || '').localeCompare(a.created_at || ''))
    : [];
  if (payment && !supplierBills.length) {
    toast('Tidak ada tagihan supplier yang dapat dipilih untuk pembayaran ini.', 'info');
    return;
  }
  const selectedBill = supplierBills.find((bill) => bill.id === selectedBillId);
  const initialLimit = payment ? (selectedBill?.paymentLimit ?? Math.max(supplierBalance, 0)) : undefined;
  const unlinkedPaymentCount = payment
    ? entries.filter((entry) => entry.entry_type === 'payment' && !entry.linked_bill_id && normalizeSupplierName(entry.supplier) === normalizeSupplierName(supplier)).length
    : 0;
  const supplierNames = [...new Set(entries.map((entry) => String(entry.supplier || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'id'));
  const supplierField = payment
    ? `<label class="field field-wide"><span>Nama supplier</span><input value="${esc(supplier)}" disabled><input type="hidden" name="supplier" value="${esc(supplier)}"></label>`
    : `${inputField('Nama supplier', 'supplier', row.supplier || '', 'text', { required: true, placeholder: 'Nama supplier', attrs: 'list="supplier-ledger-vendors"' })}<datalist id="supplier-ledger-vendors">${supplierNames.map((name) => `<option value="${esc(name)}"></option>`).join('')}</datalist>`;
  const billField = payment
    ? `<label class="field field-wide"><span>Pilih tagihan yang dibayar</span><select name="linked_bill_id" data-supplier-bill-select ${!row.id || selectedBillId ? 'required' : ''}><option value="" ${selectedBillId ? '' : 'selected'}>Pilih tanggal, keterangan, dan nominal tagihan</option>${supplierBills.map((bill) => {
      const description = bill.description || 'Tanpa keterangan';
      return `<option value="${esc(bill.id)}" ${bill.id === selectedBillId ? 'selected' : ''} data-payment-limit="${bill.paymentLimit}" data-bill-date="${esc(formatDate(bill.entry_date))}" data-bill-description="${esc(description)}" data-bill-amount="${esc(rupiah(bill.amount))}" data-bill-remaining="${esc(rupiah(bill.remaining))}">${esc(formatDate(bill.entry_date))} · ${esc(description)} · ${esc(rupiah(bill.amount))} · sisa tertaut ${esc(rupiah(bill.remaining))}</option>`;
    }).join('')}</select></label>`
    : '';
  const paymentPreview = payment
    ? `<p class="supplier-payment-preview" data-supplier-bill-preview>${selectedBill ? `Tagihan dipilih: ${formatDate(selectedBill.entry_date)} · ${selectedBill.description || 'Tanpa keterangan'} · ${rupiah(selectedBill.amount)}. Sisa berdasarkan pembayaran tertaut: ${rupiah(selectedBill.remaining)}.` : 'Pilih tagihan berdasarkan tanggal, keterangan, dan nilai tagihan.'}</p>`
    : '';
  const legacyPaymentNotice = unlinkedPaymentCount
    ? `<p class="form-hint">Ada ${unlinkedPaymentCount} pembayaran supplier yang belum ditautkan ke tagihan tertentu. Pembayaran tersebut tidak dialokasikan otomatis.</p>`
    : '';
  const paymentLimitNote = payment
    ? `<p class="form-hint" data-supplier-payment-limit>Maksimum pembayaran saat ini ${rupiah(initialLimit)}; sisa seluruh tagihan supplier ${rupiah(Math.max(supplierBalance, 0))}.</p>${legacyPaymentNotice}`
    : '';
  const formAttrs = [row.id ? `data-id="${esc(row.id)}"` : '', payment ? `data-supplier-balance="${Math.max(supplierBalance, 0)}"` : ''].filter(Boolean).join(' ');
  const dateField = inputField(payment ? 'Tanggal pembayaran' : 'Tanggal', 'entry_date', row.entry_date || isoToday(), 'date', { required: true });
  const amountField = inputField(payment ? 'Nominal bayar' : 'Nominal hutang', 'amount', row.amount ?? '', 'number', { required: true, min: 0.01, max: payment ? initialLimit : undefined, step: '0.01', money: true });
  const paymentFields = payment ? `${amountField}${dateField}` : `${dateField}${amountField}`;
  openModal({
    title: row.id ? (payment ? 'Edit pembayaran supplier' : 'Edit tagihan supplier') : payment ? `Pembayaran supplier · ${supplier}` : 'Tagihan baru',
    action: 'save-supplier-entry', submit: row.id ? 'Simpan perubahan' : payment ? 'Simpan pembayaran' : 'Simpan tagihan',
    attrs: formAttrs,
    body: `<div class="form-grid">${supplierField}${billField}${paymentPreview}${paymentFields}${inputField(payment ? 'Keterangan pembayaran (opsional)' : 'Keterangan (opsional)', 'description', row.description || '', 'text', { placeholder: payment ? 'Misalnya pembayaran sebagian' : 'No. invoice atau jenis bahan' })}<input type="hidden" name="entry_type" value="${payment ? 'payment' : 'bill'}"></div>${paymentLimitNote}`,
  });
}

function supplierDebtTotalModal(supplier) {
  const entries = state.data.supplier_ledger_entries;
  const adjustments = state.data.supplier_debt_adjustments;
  const supplierKey = normalizeSupplierName(supplier);
  const paid = entries
    .filter((row) => row.entry_type === 'payment' && normalizeSupplierName(row.supplier) === supplierKey)
    .reduce((total, row) => total + Number(row.amount || 0), 0);
  const total = supplierDebtTotalFor(entries, adjustments, supplier);
  openModal({
    title: `Edit total hutang · ${supplier}`,
    action: 'save-supplier-debt-total',
    submit: 'Simpan total hutang',
    body: `<input type="hidden" name="supplier" value="${esc(supplier)}"><div class="form-grid">${inputField('Total hutang baru', 'total_amount', total, 'number', { required: true, min: paid, step: '0.01', money: true })}${inputField('Tanggal perubahan', 'entry_date', isoToday(), 'date', { required: true })}${inputField('Keterangan (opsional)', 'description', '', 'text', { placeholder: 'Misalnya koreksi total tagihan' })}</div><p class="form-hint">Total hutang tidak dapat lebih kecil dari pembayaran yang sudah tercatat. Riwayat tagihan dan pembayaran tetap tersimpan; selisih akan dicatat sebagai tagihan atau koreksi hutang.</p>`,
  });
}

function updateSupplierPaymentSelection(select) {
  const form = select.closest('form');
  if (!form) return;
  const option = select.selectedOptions[0];
  const limit = option?.value ? Number(option.dataset.paymentLimit) : Number(form.dataset.supplierBalance || 0);
  const amount = form.elements.namedItem('amount');
  if (amount) amount.dataset.max = String(Math.max(limit || 0, 0));
  const preview = form.querySelector('[data-supplier-bill-preview]');
  if (preview) {
    preview.textContent = option?.value
      ? `Tagihan dipilih: ${option.dataset.billDate} · ${option.dataset.billDescription} · ${option.dataset.billAmount}. Sisa berdasarkan pembayaran tertaut: ${option.dataset.billRemaining}.`
      : 'Pilih tagihan berdasarkan tanggal, keterangan, dan nilai tagihan.';
  }
  const note = form.querySelector('[data-supplier-payment-limit]');
  if (note) note.textContent = `Maksimum pembayaran saat ini ${rupiah(Math.max(limit || 0, 0))}; sisa seluruh tagihan supplier ${rupiah(Number(form.dataset.supplierBalance || 0))}.`;
}

function customerOrderModal(row = {}) {
  const amount = Number(row.qty_order || 0) * Number(row.unit_price || 0);
  const ppnPo = row.id ? customerOrderFinancials(row).tax : customerOrderTaxAmount(amount);
  openModal({
    title: row.id ? 'Edit PO customer' : 'PO customer baru', action: 'save-customer-order', submit: row.id ? 'Simpan perubahan' : 'Simpan PO', attrs: row.id ? `data-id="${row.id}"` : '',
    body: `<div class="form-grid">${inputField('Tanggal PO', 'order_date', row.order_date || isoToday(), 'date', { required: true })}${inputField('Tanggal janji kirim', 'due_date', row.due_date || '', 'date', { hint: 'Opsional; dipakai untuk menilai PO yang terlambat.' })}${inputField('No PO', 'po_number', row.po_number || '', 'text', { required: true })}${inputField('Customer', 'customer', row.customer || '', 'text', { required: true })}${inputField('SPM/SKG', 'spm_skg', row.spm_skg || 'SPM', 'text', { required: true, placeholder: 'SPM atau SKG' })}${inputField('QTY PO', 'qty_order', row.qty_order ?? '', 'number', { required: true, min: 0, step: '0.01', attrs: 'data-customer-order-calc' })}${inputField('PRICE', 'unit_price', row.unit_price ?? '', 'number', { required: true, min: 0, step: '0.01', money: true, attrs: 'data-customer-order-calc' })}${inputField('PPN PO (11%)', 'po_tax_amount', ppnPo, 'number', { min: 0, step: '0.01', money: true, hint: 'Otomatis dihitung: Total Harga × 11% (faktor total 1,11). Isi 0 untuk PO non-PPN.', attrs: 'data-customer-order-calc data-customer-order-tax-manual="false"' })}${inputField('SIZE', 'size', row.size || '')}${inputField('ITEM', 'item', row.item || '', 'text', { required: true })}</div><div class="order-total-preview"><div><span>Total Harga</span><strong data-customer-order-preview="amount">${rupiah(amount)}</strong><small>QTY PO × PRICE</small></div><div><span>PPN</span><strong data-customer-order-preview="tax">${rupiah(ppnPo)}</strong><small>Nominal PPN saja</small></div><div><span>Total Price</span><strong data-customer-order-preview="total">${rupiah(amount + ppnPo)}</strong><small>Total Harga + PPN</small></div></div><p class="form-hint">Delivery dan spesifikasi proses dicatat pada halaman Produksi. Kekurangan kirim serta nilai jual dihitung dari data PO dan realisasi.</p>`,
  });
}

function updateCustomerOrderPreview(target) {
  const form = target.closest('form');
  if (!form) return;
  const read = (name) => toNumber(form.elements.namedItem(name)?.value);
  const amount = read('qty_order') * read('unit_price');
  const taxInput = form.elements.namedItem('po_tax_amount');
  if (!taxInput) return;
  if (target.name === 'po_tax_amount') taxInput.dataset.customerOrderTaxManual = 'true';
  else if (taxInput.dataset.customerOrderTaxManual !== 'true') taxInput.value = formatNumberInput(customerOrderTaxAmount(amount));
  const ppnPo = read('po_tax_amount');
  const values = { amount, tax: ppnPo, total: amount + ppnPo };
  Object.entries(values).forEach(([key, value]) => {
    const output = form.querySelector(`[data-customer-order-preview="${key}"]`);
    if (output) output.textContent = rupiah(value);
  });
}

function productionEventModal(orderId = '', row = {}) {
  const orderChoices = state.data.customer_orders.map((item) => [item.id, `${item.po_number || 'Tanpa PO'} · ${item.customer} · ${item.item}`]);
  if (orderId && !orderChoices.some(([id]) => id === orderId)) orderChoices.unshift([orderId, 'PO terpilih']);
  openModal({
    title: row.id ? 'Edit catatan kendala' : 'Catat kendala produksi', action: 'save-production-event', submit: row.id ? 'Simpan perubahan' : 'Simpan kendala', attrs: row.id ? `data-id="${row.id}"` : '',
    body: `<div class="form-grid">${selectField('PO customer', 'customer_order_id', orderChoices, row.customer_order_id || orderId, { required: true, full: true })}${inputField('Tanggal kendala', 'event_date', row.event_date || isoToday(), 'date', { required: true })}${selectField('Kategori penyebab', 'cause_category', CAUSES, row.cause_category || 'administrasi', { required: true })}${inputField('Jumlah unit terdampak', 'affected_qty', row.affected_qty || 0, 'number', { min: 0, step: '0.01' })}${inputField('Catatan / bukti', 'cause_detail', row.cause_detail || '', 'textarea', { required: true, full: true, placeholder: 'Apa yang terjadi, kapan diketahui, dan dampaknya ke pesanan?' })}${selectField('Status kendala', 'status', [['open', 'Terbuka'], ['resolved', 'Selesai']], row.status || 'open')}</div>`,
  });
}

function supplierOrderModal(row = {}) {
  const draft = {
    id: row.id || '', po_number: row.po_number || '', supplier: row.supplier || '', customer: row.customer || '',
    order_date: row.order_date || isoToday(), items: row.items?.length ? row.items : [{ item: 'SHEET', qlty: 'BF', sizeSheet: '', qtyOrder: '', qtyDiterima: 0, harga: '' }],
  };
  state.poDraft = draft;
  openModal({ title: draft.id ? 'Edit PO supplier' : 'PO supplier baru', action: 'save-po', submit: draft.id ? 'Simpan perubahan' : 'Simpan PO', attrs: draft.id ? `data-id="${draft.id}"` : '', width: 'modal-wide', body: supplierPoForm(draft) });
}

function supplierPoForm(draft) {
  const itemRows = draft.items.map((item, index) => supplierPoItem(item, index)).join('');
  const suppliers = [...new Set(state.data.supplier_purchase_orders.map((row) => String(row.supplier || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id-ID'));
  const supplierField = `<label class="field"><span>Pemasok</span><input name="supplier" value="${esc(draft.supplier)}" list="supplier-po-suggestions" autocomplete="off" required><small>Pilih nama yang pernah dipakai atau ketik pemasok baru, termasuk nama perorangan, CV, atau PT.</small><datalist id="supplier-po-suggestions">${suppliers.map((supplier) => `<option value="${esc(supplier)}"></option>`).join('')}</datalist></label>`;
  return `<div class="form-grid">${inputField('Tanggal PO', 'order_date', draft.order_date, 'date', { required: true })}${inputField('Nomor PO', 'po_number', draft.po_number, 'text', { required: true })}${supplierField}${inputField('Customer', 'customer', draft.customer, 'text')}</div>
    <div class="po-item-heading"><div><p class="eyebrow">RINCIAN</p><h3>Item bahan</h3></div><button type="button" class="button secondary" data-act="add-po-item">${icon('plus', 16)}<span>Tambah item</span></button></div>
    <div class="po-item-list">${itemRows}</div>`;
}

function supplierPoItem(item, index) {
  const received = supplierOrderReceivedQuantity(item);
  const calc = {
    remaining: Math.max(Number(item.qtyOrder || 0) - received, 0),
    receivedValue: received * toNumber(item.harga),
  };
  return `<section class="po-item-row" data-po-item><div class="po-item-top"><strong>Item ${index + 1}</strong><button type="button" class="icon-button danger-icon" aria-label="Hapus item" title="Hapus item" data-act="remove-po-item">${icon('trash', 15)}</button></div>
    <div class="po-item-fields"><label class="field"><span>Nama item</span><input name="item-item" value="${esc(item.item || 'SHEET')}" required></label><label class="field"><span>QLTY</span><select name="item-qlty">${['BF', 'CF', 'AF', 'BC/F', 'BA/F', 'E/F'].map((value) => `<option ${value === item.qlty ? 'selected' : ''}>${value}</option>`).join('')}</select></label><label class="field"><span>SIZE SHEET</span><input name="item-size" value="${esc(item.sizeSheet || '')}" placeholder="104 X 116"></label><label class="field"><span>Qty order dari supplier</span><input name="item-ordered" data-po-calc type="number" min="0" step="0.01" value="${esc(item.qtyOrder)}" required></label><label class="field"><span>Qty telah diterima oleh kita</span><input name="item-received" data-po-calc type="number" min="0" step="0.01" value="${esc(received)}"></label><label class="field"><span>Harga / unit</span><div class="price-input-row"><input name="item-price" data-po-calc data-money-input data-min="0" data-step="0.01" inputmode="decimal" autocomplete="off" type="text" value="${esc(formatNumberInput(item.harga))}" required><button class="text-button" type="button" data-act="calculator-for" data-index="${index}">${icon('calculator', 14)} Hitung harga</button></div></label></div>
    <div class="po-item-calc"><span>Sisa belum diterima <b data-calc-short>${new Intl.NumberFormat('id-ID').format(calc.remaining)}</b></span><span>Nilai diterima <b data-calc-value>${rupiah(calc.receivedValue)}</b></span></div></section>`;
}

function confirmDelete(table, id) {
  const labels = {
    cashflow_transactions: 'transaksi kas', supplier_ledger_entries: 'catatan pemasok', sales_invoices: 'invoice',
    supplier_purchase_orders: 'PO supplier', customer_orders: 'PO customer', production_events: 'catatan kendala',
  };
  state.pendingDelete = { table, id };
  openModal({ title: `Hapus ${labels[table] || 'data'}?`, action: 'confirm-delete', submit: 'Hapus data', body: `<p class="confirm-copy">Data ini akan dihapus dari akun Anda. Tindakan ini tidak dapat dibatalkan.</p>`, attrs: `data-table="${esc(table)}" data-id="${esc(id)}"` });
}

function editByTable(table, id) {
  const row = state.data[table]?.find((item) => item.id === id);
  if (!row) return;
  if (table === 'cashflow_transactions') cashflowModal(row);
  if (table === 'supplier_ledger_entries') supplierEntryModal(row.entry_type, row.supplier, row);
  if (table === 'sales_invoices') invoiceModal(row);
  if (table === 'customer_orders') customerOrderModal(row);
  if (table === 'supplier_purchase_orders') supplierOrderModal(row);
  if (table === 'production_events') productionEventModal(row.customer_order_id, row);
}

const csvNumericCell = (value, minimumFractionDigits = 0, maximumFractionDigits = 2) => ({
  __csvNumeric: true,
  value: new Intl.NumberFormat('id-ID', { minimumFractionDigits, maximumFractionDigits }).format(Number(value) || 0),
  numericValue: Number(value) || 0,
  numberFormat: minimumFractionDigits > 0 ? '#,##0.00;[Red](#,##0.00);-' : '#,##0.##;[Red](#,##0.##);-',
});
const csvMoney = (value) => csvNumericCell(value, 2, 2);
const csvQuantity = (value) => csvNumericCell(value, 0, 2);
const csvDate = (value) => value ? { __csvDate: true, value: formatDate(value), iso: String(value).slice(0, 10) } : '—';
const reportPeriod = () => monthName(state.month);

async function downloadReport(filename, title, period, summary, headers, details, format = 'csv') {
  if (format === 'xlsx') {
    await downloadWorkbook({
      filename: filename.replace(/\.csv$/i, '.xlsx'), title, period, summary, headers, details,
    });
    return;
  }
  // Keep CSVs as flat tables so every row lines up with the first row of headers.
  downloadCsv(filename, [headers, ...details]);
}

async function exportData(kind, format = 'csv') {
  const period = reportPeriod();
  if (kind === 'cashflow') {
    const all = state.data.cashflow_transactions;
    const rows = all.filter((row) => row.transaction_date?.startsWith(state.month))
      .sort((a, b) => (a.transaction_date || '').localeCompare(b.transaction_date || '') || (a.created_at || '').localeCompare(b.created_at || ''));
    const debit = rows.filter((row) => row.kind === 'debit').reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const credit = rows.filter((row) => row.kind === 'credit').reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const settings = state.data.company_settings[0] || {};
    const balance = Number(settings.opening_balance || 0) + all.filter((row) => !settings.opening_balance_date || row.transaction_date >= settings.opening_balance_date)
      .reduce((sum, row) => sum + (row.kind === 'credit' ? 1 : -1) * Number(row.amount || 0), 0);
    const details = rows.map((row) => [
      csvDate(row.transaction_date), row.category, row.requester || '—', row.description || '—',
      row.kind === 'debit' ? csvMoney(row.amount) : '', row.kind === 'credit' ? csvMoney(row.amount) : '',
    ]);
    await downloadReport(`spm-cashflow-${state.month}.csv`, 'Cashflow dan transaksi kas', period, [
      ['Jumlah transaksi', csvQuantity(rows.length)], ['Total uang masuk (Rp)', csvMoney(credit)],
      ['Total uang keluar (Rp)', csvMoney(debit)], ['Arus kas bersih periode (Rp)', csvMoney(credit - debit)],
      ['Saldo berjalan saat ekspor (Rp)', csvMoney(balance)],
    ], ['Tanggal', 'Kategori', 'Pengaju', 'Keterangan', 'Debit (Rp)', 'Kredit (Rp)'], details, format);
  } else if (kind === 'invoices') {
    const rows = [...state.data.sales_invoices].sort((a, b) => (a.customer || '').localeCompare(b.customer || '', 'id-ID', { sensitivity: 'base' })
      || (a.invoice_date || '').localeCompare(b.invoice_date || '') || (a.invoice_number || '').localeCompare(b.invoice_number || '', 'id-ID'));
    const totalAmount = rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const totalPaid = rows.reduce((sum, row) => sum + Number(row.paid_amount || 0), 0);
    const totalOutstanding = rows.reduce((sum, row) => sum + Number(row.outstanding_amount ?? Math.max(Number(row.amount || 0) - Number(row.paid_amount || 0), 0)), 0);
    const statusCounts = rows.reduce((counts, row) => {
      const status = statusForInvoice(row)[1]; counts[status] = (counts[status] || 0) + 1; return counts;
    }, {});
    const details = rows.map((row) => [
      row.customer, csvDate(row.invoice_date), csvDate(row.due_date), csvDate(row.paid_date), row.invoice_number, row.po_number || '—',
      csvMoney(row.amount), csvMoney(row.paid_amount), csvMoney(row.outstanding_amount ?? Math.max(Number(row.amount || 0) - Number(row.paid_amount || 0), 0)), statusForInvoice(row)[1],
    ]);
    await downloadReport('spm-invoice-semua-periode.csv', 'Tagihan customer', 'Semua periode', [
      ['Jumlah invoice', csvQuantity(rows.length)], ['Jumlah customer', csvQuantity(new Set(rows.map((row) => row.customer).filter(Boolean)).size)],
      ['Nilai seluruh invoice (Rp)', csvMoney(totalAmount)], ['Total pembayaran tercatat (Rp)', csvMoney(totalPaid)],
      ['Total outstanding (Rp)', csvMoney(totalOutstanding)], ...Object.entries(statusCounts).map(([status, count]) => [`Invoice ${status.toLocaleLowerCase('id-ID')}`, csvQuantity(count)]),
    ], ['Customer', 'Tanggal invoice', 'Jatuh tempo', 'Tanggal pelunasan', 'No. invoice', 'No. PO', 'Nilai invoice (Rp)', 'Sudah dibayar (Rp)', 'Outstanding (Rp)', 'Status'], details, format);
  } else if (kind === 'production') {
    const rows = filterOrders(state.data.customer_orders, state.productionMonth, state.search, productionOrderFields)
      .sort((a, b) => (a.customer || '').localeCompare(b.customer || '', 'id-ID', { sensitivity: 'base' }) || (a.order_date || '').localeCompare(b.order_date || '') || (a.po_number || '').localeCompare(b.po_number || '', 'id-ID'));
    const totals = rows.reduce((sum, row) => {
      const values = customerOrderFinancials(row);
      sum.ordered += values.qtyOrder;
      sum.produced += Number(row.qty_produced || 0);
      sum.delivered += values.qtyDelivered;
      sum.qtyDelta += values.qtyDelta;
      sum.shortage += Math.max(-values.qtyDelta, 0);
      sum.amount += values.amount;
      sum.tax += values.tax;
      sum.totalPrice += values.totalPrice;
      sum.realizedAmount += values.realizedAmount;
      sum.realizedTax += values.realizedTax;
      sum.realizedTotal += values.realizedTotal;
      sum.salesShortfall += values.salesShortfall;
      return sum;
    }, { ordered: 0, produced: 0, delivered: 0, qtyDelta: 0, shortage: 0, amount: 0, tax: 0, totalPrice: 0, realizedAmount: 0, realizedTax: 0, realizedTotal: 0, salesShortfall: 0 });
    const details = rows.map((row) => {
      const values = customerOrderFinancials(row);
      return [
        csvDate(row.order_date), csvDate(row.due_date), row.po_number || '—', row.customer || '—', row.spm_skg || '—', row.item || '—', row.size || '—',
        csvQuantity(values.qtyOrder), csvQuantity(row.qty_produced), csvQuantity(values.qtyDelivered), csvQuantity(values.qtyDelta),
        csvMoney(values.unitPrice), csvMoney(values.amount), csvMoney(values.tax), csvMoney(values.totalPrice),
        csvMoney(values.realizedAmount), csvMoney(values.realizedTax), csvMoney(values.realizedTotal), csvMoney(values.salesShortfall),
        row.size_sheet || '—', row.floot || '—', row.score || '—', row.height || '—', row.score_secondary || '—', orderProgress(row)[1],
      ];
    });
    await downloadReport(`spm-produksi-${state.productionMonth || 'semua-periode'}.csv`, 'Performa produksi dan pesanan customer', monthName(state.productionMonth), [
      ['Jumlah baris pesanan', csvQuantity(rows.length)], ['Jumlah PO unik', csvQuantity(new Set(rows.map((row) => row.po_number).filter(Boolean)).size)],
      ['Total qty dipesan', csvQuantity(totals.ordered)], ['Total qty diproduksi', csvQuantity(totals.produced)],
      ['Total qty terkirim', csvQuantity(totals.delivered)], ['Total kekurangan kirim', csvQuantity(totals.shortage)],
      ['Total harga PO sebelum PPN (Rp)', csvMoney(totals.amount)], ['PPN PO (Rp)', csvMoney(totals.tax)], ['Total price PO (Rp)', csvMoney(totals.totalPrice)],
      ['Jumlah jual (Rp)', csvMoney(totals.realizedAmount)], ['PPN jual (Rp)', csvMoney(totals.realizedTax)],
      ['Jumlah jual termasuk PPN (Rp)', csvMoney(totals.realizedTotal)], ['Kurang jual (Rp)', csvMoney(totals.salesShortfall)],
      ['Pesanan lewat janji', csvQuantity(rows.filter((row) => orderProgress(row)[0] === 'late').length)],
    ], ['Tanggal PO', 'Janji kirim', 'No. PO', 'Customer', 'SPM/SKG', 'Item', 'Size', 'QTY PO', 'Qty diproduksi', 'Delivery', 'Close/Kurang kirim', 'Price (Rp)', 'Total harga (Rp)', 'PPN PO (Rp)', 'Total price PO (Rp)', 'Jumlah jual (Rp)', 'PPN jual (Rp)', 'Jumlah jual+PPN (Rp)', 'Kurang jual (Rp)', 'Size Sheet', 'Floot', 'Scoor', 'Tinggi', 'Scoor 2', 'Status pesanan'], details, format);
  } else if (kind === 'supplier-po') {
    const orders = filterOrders(state.data.supplier_purchase_orders, state.supplierOrderMonth, state.search, supplierOrderFields)
      .sort(compareCustomerOrders);
    const items = orders.flatMap((order) => (order.items || []).map((item) => {
      const ordered = Number(item.qtyOrder) || 0; const received = supplierOrderReceivedQuantity(item); const price = Number(item.harga) || 0;
      const remaining = Math.max(ordered - received, 0); const receivedValue = received * price;
      return { order, item, ordered, received, remaining, price, receivedValue, receivedTax: receivedValue * .11, receivedTotal: receivedValue * 1.11 };
    }));
    const totals = items.reduce((sum, row) => {
      for (const key of ['ordered', 'received', 'remaining', 'receivedValue', 'receivedTax', 'receivedTotal']) sum[key] += row[key];
      return sum;
    }, { ordered: 0, received: 0, remaining: 0, receivedValue: 0, receivedTax: 0, receivedTotal: 0 });
    const details = items.map(({ order, item, ordered, received, remaining, price, receivedValue, receivedTax, receivedTotal }) => [
      csvDate(order.order_date), order.po_number || '—', order.supplier || '—', order.customer || '—', item.item || 'SHEET',
      item.qlty || '—', item.sizeSheet || '—', csvQuantity(ordered), csvQuantity(received), csvQuantity(remaining), csvMoney(price),
      csvMoney(receivedValue), csvMoney(receivedTax), csvMoney(receivedTotal),
    ]);
    await downloadReport(`spm-po-supplier-${state.supplierOrderMonth || 'semua-periode'}.csv`, 'Rekap penerimaan bahan PO supplier', monthName(state.supplierOrderMonth), [
      ['Jumlah PO', csvQuantity(new Set(orders.map((order) => order.po_number).filter(Boolean)).size)],
      ['Jumlah supplier', csvQuantity(new Set(orders.map((order) => String(order.supplier || '').trim().toLocaleLowerCase('id-ID')).filter(Boolean)).size)],
      ['Jumlah baris item', csvQuantity(items.length)], ['Total qty order dari supplier', csvQuantity(totals.ordered)],
      ['Total qty diterima oleh kita', csvQuantity(totals.received)], ['Total qty belum diterima', csvQuantity(totals.remaining)],
      ['Nilai diterima sebelum PPN (Rp)', csvMoney(totals.receivedValue)], ['PPN penerimaan (Rp)', csvMoney(totals.receivedTax)],
      ['Total nilai diterima termasuk PPN (Rp)', csvMoney(totals.receivedTotal)],
    ], ['Tanggal PO', 'No. PO', 'Supplier', 'Customer', 'Item', 'QLTY', 'Ukuran sheet', 'Qty order dari supplier', 'Qty diterima oleh kita', 'Sisa belum diterima', 'Harga/unit (Rp)', 'Nilai diterima (Rp)', 'PPN diterima (Rp)', 'Total diterima + PPN (Rp)'], details, format);
  } else if (kind === 'supplier-ledger') {
    const all = [
      ...state.data.supplier_ledger_entries,
      ...state.data.supplier_debt_adjustments.map((row) => ({ ...row, entry_type: 'adjustment' })),
    ];
    const supplierKey = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
    const billsById = new Map(all.filter((row) => row.entry_type === 'bill').map((row) => [row.id, row]));
    const chronological = [...all].sort((a, b) => supplierKey(a.supplier).localeCompare(supplierKey(b.supplier), 'id-ID')
      || (a.entry_date || '').localeCompare(b.entry_date || '') || (a.created_at || '').localeCompare(b.created_at || '') || String(a.id || '').localeCompare(String(b.id || '')));
    const balances = new Map(); const balanceAfterEntry = new Map();
    chronological.forEach((row) => {
      const key = supplierKey(row.supplier);
      const entryDelta = row.entry_type === 'bill' || row.entry_type === 'adjustment' ? Number(row.amount || 0) : -Number(row.amount || 0);
      const next = (balances.get(key) || 0) + entryDelta;
      balances.set(key, next); balanceAfterEntry.set(row.id, next);
    });
    const rows = chronological.filter((row) => row.entry_date?.startsWith(state.month));
    const bills = rows.filter((row) => row.entry_type === 'bill').reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const adjustments = rows.filter((row) => row.entry_type === 'adjustment').reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const payments = rows.filter((row) => row.entry_type === 'payment').reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const currentBalances = [...balances.values()].map((value) => Math.max(value, 0));
    const currentOutstanding = currentBalances.reduce((sum, value) => sum + value, 0);
    const details = rows.map((row) => {
      const linkedBill = row.linked_bill_id ? billsById.get(row.linked_bill_id) : null;
      const linkedBillLabel = linkedBill
        ? `${formatDate(linkedBill.entry_date)} · ${linkedBill.description || 'Tanpa keterangan'} · ${rupiah(linkedBill.amount)}`
        : row.entry_type === 'payment' ? 'Belum ditautkan ke tagihan tertentu' : '';
      return [
        csvDate(row.entry_date), row.supplier, row.entry_type === 'bill' ? 'Tagihan' : row.entry_type === 'adjustment' ? 'Koreksi hutang' : 'Pembayaran',
        row.entry_type === 'bill' || row.entry_type === 'adjustment' ? csvMoney(row.amount) : '', row.entry_type === 'payment' ? csvMoney(row.amount) : '',
        csvMoney(Math.max(balanceAfterEntry.get(row.id) || 0, 0)), linkedBillLabel, row.description || '—',
      ];
    });
    await downloadReport(`spm-hutang-pemasok-${state.month}.csv`, 'Hutang dan pembayaran supplier', period, [
      ['Jumlah transaksi periode', csvQuantity(rows.length)], ['Total tagihan periode (Rp)', csvMoney(bills)],
      ['Koreksi hutang periode (Rp)', csvMoney(adjustments)], ['Total pembayaran periode (Rp)', csvMoney(payments)], ['Perubahan saldo periode (Rp)', csvMoney(bills + adjustments - payments)],
      ['Sisa hutang seluruh supplier saat ekspor (Rp)', csvMoney(currentOutstanding)],
      ['Supplier dengan hutang aktif saat ekspor', csvQuantity(currentBalances.filter((value) => value > 0).length)],
    ], ['Tanggal', 'Supplier', 'Jenis transaksi', 'Tagihan (Rp)', 'Pembayaran (Rp)', 'Sisa supplier setelah transaksi (Rp)', 'Tagihan yang dibayar', 'Keterangan'], details, format);
  } else if (kind === 'events') {
    const orderIds = new Set(filterOrders(state.data.customer_orders, state.productionMonth, state.search, productionOrderFields).map((row) => row.id));
    const rows = state.data.production_events.filter((row) => orderIds.has(row.customer_order_id))
      .sort((a, b) => (a.event_date || '').localeCompare(b.event_date || '') || String(a.id || '').localeCompare(String(b.id || '')));
    const causeLabel = (value) => CAUSES.find(([key]) => key === value)?.[1] || value || '—';
    const linked = rows.map((row) => ({ row, order: state.data.customer_orders.find((item) => item.id === row.customer_order_id) }));
    const affected = rows.reduce((sum, row) => sum + Number(row.affected_qty || 0), 0);
    const details = linked.map(({ row, order }) => [
      csvDate(row.event_date), order?.customer || 'PO dihapus/tidak ditemukan', order?.po_number || '—', order?.item || '—',
      causeLabel(row.cause_category), row.cause_detail || '—', csvQuantity(row.affected_qty), row.status === 'open' ? 'Terbuka' : 'Selesai',
    ]);
    await downloadReport(`spm-kendala-produksi-${state.productionMonth || 'semua-periode'}.csv`, 'Kendala dan penyebab produksi', monthName(state.productionMonth), [
      ['Jumlah catatan kendala', csvQuantity(rows.length)], ['Kendala masih terbuka', csvQuantity(rows.filter((row) => row.status === 'open').length)],
      ['Kendala selesai', csvQuantity(rows.filter((row) => row.status === 'resolved').length)], ['Total unit terdampak', csvQuantity(affected)],
    ], ['Tanggal', 'Customer', 'No. PO', 'Barang', 'Kategori penyebab', 'Catatan', 'Unit terdampak', 'Status'], details);
  } else if (kind === 'dashboard-invoices') {
    const rows = state.data.sales_invoices.filter((row) => Number(row.outstanding_amount ?? Math.max(Number(row.amount || 0) - Number(row.paid_amount || 0), 0)) > 0)
      .sort((a, b) => (a.customer || '').localeCompare(b.customer || '', 'id-ID', { sensitivity: 'base' }) || (a.due_date || '9999').localeCompare(b.due_date || '9999'));
    const outstanding = (row) => Number(row.outstanding_amount ?? Math.max(Number(row.amount || 0) - Number(row.paid_amount || 0), 0));
    const overdue = rows.filter((row) => statusForInvoice(row)[0] === 'late');
    const totalAmount = rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const totalPaid = rows.reduce((sum, row) => sum + Number(row.paid_amount || 0), 0);
    const totalOutstanding = rows.reduce((sum, row) => sum + outstanding(row), 0);
    const details = rows.map((row) => [
      row.customer || '—', row.invoice_number, row.po_number || '—', csvDate(row.invoice_date), csvDate(row.due_date),
      csvMoney(row.amount), csvMoney(row.paid_amount), csvMoney(outstanding(row)), statusForInvoice(row)[1],
    ]);
    await downloadReport('spm-outstanding-invoice-semua-periode.csv', 'Invoice customer yang belum lunas', 'Semua periode', [
      ['Jumlah invoice outstanding', csvQuantity(rows.length)], ['Jumlah customer', csvQuantity(new Set(rows.map((row) => row.customer).filter(Boolean)).size)],
      ['Nilai invoice (Rp)', csvMoney(totalAmount)], ['Pembayaran tercatat (Rp)', csvMoney(totalPaid)],
      ['Total outstanding (Rp)', csvMoney(totalOutstanding)], ['Invoice terlambat', csvQuantity(overdue.length)],
      ['Outstanding terlambat (Rp)', csvMoney(overdue.reduce((sum, row) => sum + outstanding(row), 0))],
    ], ['Customer', 'No. invoice', 'No. PO', 'Tanggal invoice', 'Jatuh tempo', 'Nilai invoice (Rp)', 'Sudah dibayar (Rp)', 'Outstanding (Rp)', 'Status'], details);
  } else if (kind === 'pricelist') {
    const prices = pricelist.flatMap((row) => row[2].map(Number));
    const minimum = Math.min(...prices); const maximum = Math.max(...prices);
    const average = prices.reduce((sum, value) => sum + value, 0) / (prices.length || 1);
    const details = pricelist.map((row) => [row[0], ...row[1], ...row[2].map((value) => csvNumericCell(value, 0, 0))]);
    await downloadReport('spm-pricelist-karton.csv', 'Daftar harga karton', 'Tidak berlaku', [
      ['Jumlah komposisi material', csvQuantity(pricelist.length)], ['Varian harga per komposisi', csvQuantity(priceSpecs.length)],
      ['Harga minimum (Rp)', csvNumericCell(minimum, 0, 0)], ['Harga maksimum (Rp)', csvNumericCell(maximum, 0, 0)],
      ['Rata-rata harga (Rp)', csvNumericCell(average, 0, 0)],
    ], ['No.', 'Fluting', 'Medium', 'Liner', ...priceSpecs.map((spec) => `${spec} (Rp)`)], details);
  }
}

async function saveModal(form) {
  const formData = new FormData(form);
  const values = Object.fromEntries(formData.entries());
  const id = form.dataset.id || '';
  const action = form.dataset.action;
  const num = (key) => toNumber(values[key]);
  if (action === 'save-cashflow') {
    const category = normalizeCashflowCategory(values.category);
    const supplierBillId = category === 'Cicilan hutang' ? (String(values.supplier_bill_id || '').trim() || null) : null;
    const previous = id ? state.data.cashflow_transactions.find((row) => row.id === id) : null;
    if (supplierBillId) {
      const bill = state.data.supplier_ledger_entries.find((row) => row.id === supplierBillId && row.entry_type === 'bill');
      if (!bill) throw new Error('Tagihan supplier yang dipilih tidak ditemukan. Muat ulang halaman lalu coba lagi.');
      const linkedPayment = state.data.supplier_ledger_entries.find((row) => row.cashflow_transaction_id === id && row.entry_type === 'payment');
      const supplierBalance = supplierBalanceFor(state.data.supplier_ledger_entries, bill.supplier, linkedPayment?.id || '', state.data.supplier_debt_adjustments);
      const billBalance = linkedBillBalanceFor(state.data.supplier_ledger_entries, supplierBillId, linkedPayment?.id || '');
      if (num('amount') > supplierBalance || num('amount') > Number(billBalance || 0)) {
        throw new Error(`Nominal melebihi sisa tagihan ${rupiah(Math.max(Math.min(supplierBalance, billBalance || 0), 0))}.`);
      }
    }
    const result = await saveRow('cashflow_transactions', {
      transaction_date: values.transaction_date, category, requester: values.requester.trim(), description: values.description.trim(),
      amount: num('amount'), kind: CASH_CREDIT_CATEGORIES.has(category) ? 'credit' : 'debit',
      supplier_bill_id: supplierBillId,
    }, id);
    if (supplierBillId || previous?.supplier_bill_id) {
      await refreshData({ tables: ['supplier_ledger_entries'], forceTables: true, showLoading: false });
    }
    return result;
  }
  if (action === 'save-opening') {
    const userId = state.session.user.id;
    const valuesToSave = {
      owner_id: userId, workspace_id: state.profile.workspace_id,
      opening_balance: num('opening_balance'), opening_balance_date: values.opening_balance_date,
    };
    const { error } = await supabase.from('company_settings').upsert({
      ...valuesToSave,
    }, { onConflict: 'workspace_id' });
    if (error) throw error;
    return valuesToSave;
  }
  if (action === 'save-supplier-debt-total') {
    const supplier = String(values.supplier || '').trim().replace(/\s+/g, ' ');
    const total = num('total_amount');
    const adjustmentDate = values.entry_date;
    const description = String(values.description || '').trim() || 'Penyesuaian total hutang';
    if (!supplier) throw new Error('Nama supplier wajib diisi.');
    if (!adjustmentDate) throw new Error('Tanggal perubahan wajib diisi.');
    if (!Number.isFinite(total) || total < 0) throw new Error('Total hutang harus nol atau lebih.');
    const supplierKey = normalizeSupplierName(supplier);
    const paid = state.data.supplier_ledger_entries
      .filter((row) => row.entry_type === 'payment' && normalizeSupplierName(row.supplier) === supplierKey)
      .reduce((sum, row) => sum + Number(row.amount || 0), 0);
    if (total < paid) throw new Error(`Total hutang tidak boleh lebih kecil dari pembayaran tercatat ${rupiah(paid)}.`);
    const difference = total - supplierDebtTotalFor(state.data.supplier_ledger_entries, state.data.supplier_debt_adjustments, supplier);
    if (Math.abs(difference) < 0.005) return { noChange: true };
    if (difference > 0) {
      const row = await saveRow('supplier_ledger_entries', {
        supplier, entry_date: adjustmentDate, entry_type: 'bill', amount: difference,
        description, linked_bill_id: null,
      });
      return { localTable: 'supplier_ledger_entries', row };
    }
    const row = await saveRow('supplier_debt_adjustments', {
      supplier, entry_date: adjustmentDate, amount: difference, description,
    });
    return { localTable: 'supplier_debt_adjustments', row };
  }
  if (action === 'save-supplier-entry') {
    const supplier = String(values.supplier || '').trim().replace(/\s+/g, ' ');
    const amount = num('amount');
    if (!supplier) throw new Error('Nama supplier wajib diisi.');
    if (!values.entry_date) throw new Error('Tanggal transaksi wajib diisi.');
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Nominal harus lebih besar dari Rp 0.');
    const linkedBillId = String(values.linked_bill_id || '').trim() || null;
    if (values.entry_type === 'payment') {
      if (!id && !linkedBillId) throw new Error('Pilih tagihan supplier yang akan dibayar.');
      const balance = supplierBalanceFor(state.data.supplier_ledger_entries, supplier, id, state.data.supplier_debt_adjustments);
      if (amount > balance) throw new Error(`Nominal bayar melebihi sisa seluruh tagihan supplier ${rupiah(Math.max(balance, 0))}.`);
      if (linkedBillId) {
        const linkedBill = state.data.supplier_ledger_entries.find((row) => row.id === linkedBillId && row.entry_type === 'bill');
        if (!linkedBill || normalizeSupplierName(linkedBill.supplier) !== normalizeSupplierName(supplier)) {
          throw new Error('Tagihan yang dipilih tidak cocok dengan supplier ini.');
        }
        const billBalance = linkedBillBalanceFor(state.data.supplier_ledger_entries, linkedBillId, id);
        if (billBalance === null || amount > billBalance) {
          throw new Error(`Nominal bayar melebihi sisa tagihan terpilih ${rupiah(Math.max(billBalance || 0, 0))}.`);
        }
      }
    }
    const normalizedSupplier = normalizeSupplierName(supplier);
    const existingSupplier = state.data.supplier_ledger_entries.find((row) => normalizeSupplierName(row.supplier) === normalizedSupplier)?.supplier;
    const saved = await saveRow('supplier_ledger_entries', {
      supplier, entry_date: values.entry_date, entry_type: values.entry_type,
      amount, description: values.description.trim(), linked_bill_id: values.entry_type === 'payment' ? linkedBillId : null,
    }, id);
    if (!id && values.entry_type === 'payment' && linkedBillId) {
      await refreshData({ tables: ['cashflow_transactions', 'supplier_ledger_entries'], forceTables: true, showLoading: false });
    }
    state.expandedSuppliers.add(String(existingSupplier || supplier).trim().replace(/\s+/g, ' '));
    state.expandedSuppliers.add(supplier);
    return state.data.supplier_ledger_entries.find((row) => row.id === saved.id) || saved;
  }
  if (action === 'save-invoice') {
    const amount = num('amount');
    const paidAmount = Math.min(num('paid_amount'), amount);
    const existingInvoice = id ? state.data.sales_invoices.find((row) => row.id === id) : null;
    if (paidAmount > Number(existingInvoice?.paid_amount || 0) && !values.paid_date) {
      throw new Error('Tanggal pembayaran wajib diisi saat menambah jumlah yang sudah dibayar.');
    }
    if (amount > 0 && paidAmount >= amount && !values.paid_date) {
      throw new Error('Tanggal pelunasan wajib diisi untuk invoice yang sudah lunas.');
    }
    return saveRow('sales_invoices', {
      invoice_date: values.invoice_date, due_date: values.due_date || null, paid_date: values.paid_date || null,
      customer: values.customer.trim(), invoice_number: values.invoice_number.trim(), po_number: values.po_number.trim(),
      amount, paid_amount: paidAmount, outstanding_amount: null,
    }, id);
  }
  if (action === 'mark-invoice-paid') {
    const invoice = state.data.sales_invoices.find((row) => row.id === id);
    if (!invoice) throw new Error('Invoice tidak ditemukan. Muat ulang halaman lalu coba lagi.');
    if (!values.paid_date) throw new Error('Tanggal pelunasan wajib diisi.');
    const paymentAmount = num('payment_amount');
    const outstanding = Number(invoice.outstanding_amount ?? Math.max(Number(invoice.amount) - Number(invoice.paid_amount || 0), 0));
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) throw new Error('Jumlah pembayaran harus lebih besar dari Rp 0.');
    if (paymentAmount > outstanding || Number(invoice.paid_amount || 0) + paymentAmount > Number(invoice.amount)) {
      throw new Error(`Pembayaran melebihi sisa invoice ${rupiah(Math.max(outstanding, 0))}.`);
    }
    const saved = await saveRow('sales_invoices', {
      paid_date: values.paid_date, paid_amount: Number(invoice.paid_amount || 0) + paymentAmount, outstanding_amount: null,
    }, id);
    await refreshData({ tables: ['cashflow_transactions'], forceTables: true, showLoading: false });
    return saved;
  }
  if (action === 'save-customer-order') {
    const qtyOrder = num('qty_order');
    const unitPrice = num('unit_price');
    const amount = qtyOrder * unitPrice;
    const ppnPo = num('po_tax_amount');
    const totalPrice = amount + ppnPo;
    if (qtyOrder <= 0) throw new Error('QTY PO harus lebih besar dari 0.');
    if (!values.order_date) throw new Error('Tanggal PO wajib diisi.');
    return saveRow('customer_orders', {
      order_date: values.order_date, due_date: values.due_date || null, po_number: values.po_number.trim(), customer: values.customer.trim(),
      spm_skg: values.spm_skg.trim().toUpperCase(), item: values.item.trim(), size: values.size.trim(), qty_order: qtyOrder,
      unit_price: unitPrice, amount, po_tax_amount: ppnPo, total_price: totalPrice,
    }, id);
  }
  if (action === 'save-production-event') {
    if (!values.customer_order_id) throw new Error('Pilih PO customer untuk mengaitkan kendala.');
    return saveRow('production_events', {
      customer_order_id: values.customer_order_id, event_date: values.event_date,
      cause_category: values.cause_category, cause_detail: values.cause_detail.trim(), affected_qty: num('affected_qty'), status: values.status,
    }, id);
  }
  if (action === 'save-po') {
    const poNumber = values.po_number.trim();
    const duplicate = state.data.supplier_purchase_orders.find((order) => order.id !== id && String(order.po_number || '').trim() === poNumber);
    if (duplicate) {
      throw new Error(`Nomor PO supplier "${poNumber}" sudah terdaftar${duplicate.supplier ? ` pada ${duplicate.supplier}` : ''}. Buka PO tersebut untuk mengubahnya, atau gunakan nomor PO lain.`);
    }
    const items = [...form.querySelectorAll('[data-po-item]')].map((section) => ({
      item: section.querySelector('[name="item-item"]').value.trim(),
      qlty: section.querySelector('[name="item-qlty"]').value,
      sizeSheet: section.querySelector('[name="item-size"]').value.trim(),
      qtyOrder: toNumber(section.querySelector('[name="item-ordered"]').value),
      qtyDiterima: toNumber(section.querySelector('[name="item-received"]').value),
      harga: toNumber(section.querySelector('[name="item-price"]').value),
    }));
    if (!items.length) throw new Error('Tambahkan setidaknya satu item pada PO.');
    return saveRow('supplier_purchase_orders', {
      order_date: values.order_date, po_number: poNumber, supplier: values.supplier.trim(), customer: values.customer.trim(), items,
    }, id);
  }
  if (action === 'save-received') {
    const order = state.data.supplier_purchase_orders.find((item) => item.id === values.po_id);
    if (!order) throw new Error('PO supplier tidak ditemukan.');
    const items = (order.items || []).map((item) => {
      const normalized = { ...item, qtyDiterima: supplierOrderReceivedQuantity(item) };
      delete normalized.qtyKirim;
      return normalized;
    });
    const item = items[Number(values.item_index)];
    if (!item) throw new Error('Item PO supplier tidak ditemukan.');
    item.qtyOrder = num('qtyOrder');
    item.qtyDiterima = num('qtyDiterima');
    return saveRow('supplier_purchase_orders', { items }, order.id);
  }
  if (action === 'save-quantities') {
    return saveRow('customer_orders', {
      qty_produced: num('qty_produced'), qty_delivered: num('qty_delivered'), size_sheet: values.size_sheet.trim(),
      floot: values.floot.trim(), score: values.score.trim(), height: values.height.trim(), score_secondary: values.score_secondary.trim(),
    }, values.order_id);
  }
  if (action === 'confirm-delete') {
    const pending = state.pendingDelete;
    if (!pending) throw new Error('Data yang akan dihapus tidak ditemukan.');
    const linkedCashflow = pending.table === 'cashflow_transactions'
      && state.data.cashflow_transactions.find((row) => row.id === pending.id)?.supplier_bill_id;
    await deleteRow(pending.table, pending.id);
    if (linkedCashflow) await refreshData({ tables: ['supplier_ledger_entries'], forceTables: true, showLoading: false });
    state.pendingDelete = null;
    return { deleted: true, table: pending.table, id: pending.id };
  }
  throw new Error('Form ini belum memiliki aksi penyimpanan.');
}

async function runImport() {
  const preview = state.importPreview;
  if (!preview?.records.length) throw new Error('Tidak ada baris yang dapat diimpor.');
  const tablesToRefresh = [preview.type];
  const conflict = preview.type === 'supplier_purchase_orders' ? 'workspace_id,po_number' : 'workspace_id,source_key';
  await upsertRows(preview.type, preview.records, conflict);
  if (preview.type === 'cashflow_transactions' && preview.openingBalance != null) {
    const { error } = await supabase.from('company_settings').upsert({
      owner_id: state.session.user.id, workspace_id: state.profile.workspace_id,
      opening_balance: preview.openingBalance,
      opening_balance_date: preview.openingBalanceDate || `${state.month}-01`,
    }, { onConflict: 'workspace_id' });
    if (error) throw error;
    tablesToRefresh.push('company_settings');
  }
  toast(`${preview.records.length} baris berhasil diimpor.`, 'success');
  state.importPreview = null;
  state.importFile = null;
  await refreshData({ tables: tablesToRefresh, forceTables: true, showLoading: false });
}

function updatePoPreview(target) {
  const item = target.closest('[data-po-item]');
  if (!item) return;
  const ordered = toNumber(item.querySelector('[name="item-ordered"]').value);
  const received = toNumber(item.querySelector('[name="item-received"]').value);
  const price = toNumber(item.querySelector('[name="item-price"]').value);
  const short = item.querySelector('[data-calc-short]');
  const actual = item.querySelector('[data-calc-value]');
  if (short) short.textContent = new Intl.NumberFormat('id-ID').format(Math.max(ordered - received, 0));
  if (actual) actual.textContent = rupiah(received * price);
}

function formatMoneyInput(target) {
  const previousValue = target.value;
  const previousCaret = target.selectionStart ?? previousValue.length;
  const sourceBeforeCaret = previousValue.slice(0, previousCaret);
  const raw = previousValue.replace(/[^\d,]/g, '');
  const decimalIndex = raw.indexOf(',');
  const integerPart = (decimalIndex < 0 ? raw : raw.slice(0, decimalIndex)).replace(/\D/g, '');
  const decimalPart = decimalIndex < 0 ? '' : raw.slice(decimalIndex + 1).replace(/\D/g, '');
  const groupedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const formatted = `${groupedInteger}${decimalIndex < 0 ? '' : `,${decimalPart}`}`;
  if (formatted !== previousValue) {
    const tokensBeforeCaret = (sourceBeforeCaret.match(/[\d,]/g) || []).length;
    let nextCaret = 0;
    let seenTokens = 0;
    while (nextCaret < formatted.length && seenTokens < tokensBeforeCaret) {
      if (/[\d,]/.test(formatted[nextCaret])) seenTokens += 1;
      nextCaret += 1;
    }
    target.value = formatted;
    target.setSelectionRange(nextCaret, nextCaret);
  }
}

function validateMoneyInputs(form) {
  for (const input of form.querySelectorAll('[data-money-input]')) {
    const value = input.value.trim();
    let message = '';
    if (input.required && !value) message = 'Nominal wajib diisi.';
    else if (value && !/\d/.test(value)) message = 'Masukkan nominal yang valid.';
    else if (value) {
      const amount = toNumber(value);
      const min = input.dataset.min === undefined ? null : Number(input.dataset.min);
      const max = input.dataset.max === undefined ? null : Number(input.dataset.max);
      const decimalCount = value.match(/,(\d*)$/)?.[1].length || 0;
      if (min !== null && amount < min) message = `Nominal minimal ${formatNumberInput(min)}.`;
      else if (max !== null && amount > max) message = `Nominal maksimal ${formatNumberInput(max)}.`;
      else if (input.dataset.step === '0.01' && decimalCount > 2) message = 'Maksimal dua angka di belakang koma.';
    }
    if (message) {
      input.setCustomValidity(message);
      input.reportValidity();
      input.setCustomValidity('');
      return false;
    }
  }
  return true;
}

function preservePoDraft() {
  const form = document.querySelector('.modal-form[data-action="save-po"]');
  if (!form) return;
  const data = new FormData(form);
  state.poDraft = {
    id: form.dataset.id || '', po_number: data.get('po_number'), supplier: data.get('supplier'), customer: data.get('customer'), order_date: data.get('order_date'),
    items: [...form.querySelectorAll('[data-po-item]')].map((section) => ({
      item: section.querySelector('[name="item-item"]').value, qlty: section.querySelector('[name="item-qlty"]').value,
      sizeSheet: section.querySelector('[name="item-size"]').value, qtyOrder: section.querySelector('[name="item-ordered"]').value,
      qtyDiterima: section.querySelector('[name="item-received"]').value, harga: section.querySelector('[name="item-price"]').value,
    })),
  };
}

function setSearch(target) {
  state.search = target.value;
  const filter = target.dataset.filter;
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(() => {
    render();
    const input = document.querySelector(`[data-filter="${filter}"]`);
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }, 160);
}

async function handleClick(event) {
  const button = event.target.closest('[data-act]');
  if (!button) return;
  const action = button.dataset.act;
  if (action === 'backdrop' && event.target === button) { state.modal = null; render(); return; }
  if (action === 'dismiss-toast') { document.querySelector('.toast-stack').innerHTML = ''; return; }
  if (action === 'close-modal') { state.modal = null; state.pendingDelete = null; render(); return; }
  if (action === 'auth-mode') { state.authMode = button.dataset.mode; state.authMessage = ''; state.authMessageType = 'info'; render(); return; }
  if (action === 'navigate') {
    if (button.dataset.tab === 'logs-input' && state.profile?.role !== 'developer') return;
    state.tab = button.dataset.tab; state.search = ''; state.modal = null;
    void refreshData();
    return;
  }
  if (action === 'toggle-report-filters') { state.reportFiltersOpen = !state.reportFiltersOpen; render(); return; }
  if (action === 'toggle-customer-stock') {
    const customer = button.dataset.customer || '';
    state.expandedSupplierCustomers.has(customer)
      ? state.expandedSupplierCustomers.delete(customer)
      : state.expandedSupplierCustomers.add(customer);
    render(); return;
  }
  if (action === 'fullscreen-report-chart') {
    const chart = document.querySelector('[data-report-chart]');
    try {
      if (document.fullscreenElement === chart) await document.exitFullscreen();
      else if (chart?.requestFullscreen) await chart.requestFullscreen();
      else throw new Error('Mode layar penuh tidak didukung browser ini.');
    } catch (error) { toast(friendlyError(error), 'error'); }
    return;
  }
  if (action === 'report-select-all') {
    syncReportCategoryPreferences();
    state.reportCategories = [...state.reportCategoryKnownCategories];
    persistReportCategoryPreferences();
    render(); return;
  }
  if (action === 'report-reset-categories') {
    syncReportCategoryPreferences();
    state.reportCategories = [];
    persistReportCategoryPreferences();
    render(); return;
  }
  if (action === 'print-report') { window.print(); return; }
  if (action === 'export-report') {
    try { downloadReportCsv(state.data, state); }
    catch (error) { toast(friendlyError(error), 'error'); }
    return;
  }
  if (action === 'select-month') { state.month = button.dataset.month; render(); return; }
  if (action === 'change-year') {
    const [year, month] = state.month.split('-').map(Number);
    state.month = `${year + Number(button.dataset.delta)}-${String(month).padStart(2, '0')}`;
    render(); return;
  }
  if (action === 'signout') { await supabase.auth.signOut(); state.data = emptyData(); return; }
  if (action === 'new-cashflow') { cashflowModal(); return; }
  if (action === 'new-invoice') { invoiceModal(); return; }
  if (action === 'new-customer-order') { customerOrderModal(); return; }
  if (action === 'new-supplier-bill') { supplierEntryModal('bill'); return; }
  if (action === 'new-supplier-payment') { supplierEntryModal('payment', button.dataset.supplier || ''); return; }
  if (action === 'edit-supplier-debt-total') { supplierDebtTotalModal(button.dataset.supplier || ''); return; }
  if (action === 'new-production') { customerOrderModal(); return; }
  if (action === 'new-event') { productionEventModal(button.dataset.order || ''); return; }
  if (action === 'new-po') { supplierOrderModal(); return; }
  if (action === 'edit-opening') {
    const row = state.data.company_settings[0] || {};
    openModal({ title: 'Atur saldo awal', action: 'save-opening', submit: 'Simpan saldo awal', body: `<div class="form-grid">${inputField('Nilai saldo awal', 'opening_balance', row.opening_balance || 0, 'number', { required: true, step: '0.01' })}${inputField('Saldo per tanggal', 'opening_balance_date', row.opening_balance_date || isoToday(), 'date', { required: true })}</div><p class="form-hint">Saldo berjalan dihitung dari transaksi pada dan setelah tanggal saldo awal.</p>` });
    return;
  }
  if (action === 'open-import') { state.tab = 'impor'; void refreshData(); return; }
  if (action === 'filter-category') { state.category = state.category === button.dataset.category ? '' : button.dataset.category; render(); return; }
  if (action === 'toggle-supplier') {
    const name = button.dataset.supplier;
    state.expandedSuppliers.has(name) ? state.expandedSuppliers.delete(name) : state.expandedSuppliers.add(name);
    render(); return;
  }
  if (action === 'edit') { editByTable(button.dataset.table, button.dataset.id); return; }
  if (action === 'delete') { confirmDelete(button.dataset.table, button.dataset.id); return; }
  if (action === 'toggle-invoice') {
    const invoice = state.data.sales_invoices.find((row) => row.id === button.dataset.id);
    if (!invoice) return;
    const isPaid = Number(invoice.outstanding_amount ?? Math.max(invoice.amount - (invoice.paid_amount || 0), 0)) <= 0;
    if (!isPaid) {
      invoicePaymentDateModal(invoice);
      return;
    }
    try {
      const updated = await saveRow('sales_invoices', {
        paid_date: null, paid_amount: 0, outstanding_amount: invoice.amount,
      }, invoice.id);
      updateLocalRow('sales_invoices', updated); render();
      toast('Invoice ditandai belum lunas.');
    } catch (error) { toast(friendlyError(error), 'error'); }
    return;
  }
  if (action === 'toggle-event') {
    const row = state.data.production_events.find((item) => item.id === button.dataset.id);
    if (!row) return;
    try {
      const updated = await saveRow('production_events', { status: row.status === 'open' ? 'resolved' : 'open' }, row.id);
      updateLocalRow('production_events', updated); render(); toast('Status kendala diperbarui.', 'info');
    }
    catch (error) { toast(friendlyError(error), 'error'); }
    return;
  }
  if (action === 'edit-quantities') {
    const row = state.data.customer_orders.find((item) => item.id === button.dataset.id);
    if (!row) return;
    openModal({ title: `Realisasi · ${row.po_number}`, action: 'save-quantities', submit: 'Simpan realisasi', body: `<input type="hidden" name="order_id" value="${row.id}"><div class="form-grid">${inputField('Jumlah diproduksi', 'qty_produced', row.qty_produced || 0, 'number', { min: 0, step: '0.01' })}${inputField('Delivery', 'qty_delivered', row.qty_delivered || 0, 'number', { min: 0, step: '0.01' })}${inputField('Size Sheet', 'size_sheet', row.size_sheet || '')}${inputField('Floot', 'floot', row.floot || '')}${inputField('Scoor', 'score', row.score || '')}${inputField('Tinggi', 'height', row.height || '')}${inputField('Scoor kedua', 'score_secondary', row.score_secondary || '')}</div><p class="form-hint">Nilai jual dihitung dari Delivery × PRICE. PPN realisasi mengikuti rumus workbook (11%); selisih kirim dan kurang jual dihitung otomatis.</p>` });
    return;
  }
  if (action === 'edit-received') {
    const order = state.data.supplier_purchase_orders.find((row) => row.id === button.dataset.id);
    const item = order?.items?.[Number(button.dataset.index)];
    if (!order || !item) return;
    openModal({ title: `Update qty diterima · ${order.po_number}`, action: 'save-received', submit: 'Simpan qty diterima', body: `<input type="hidden" name="po_id" value="${order.id}"><input type="hidden" name="item_index" value="${button.dataset.index}"><div class="form-grid">${inputField('Qty order dari supplier', 'qtyOrder', item.qtyOrder, 'number', { min: 0, step: '0.01' })}${inputField('Qty telah diterima oleh kita', 'qtyDiterima', supplierOrderReceivedQuantity(item), 'number', { min: 0, step: '0.01', required: true })}</div><p class="form-hint">Sisa belum diterima dihitung dari Qty order dikurangi Qty diterima.</p>` });
    return;
  }
  if (action === 'add-po-item') {
    const form = document.querySelector('.modal-form[data-action="save-po"]');
    const list = form?.querySelector('.po-item-list');
    if (list) list.insertAdjacentHTML('beforeend', supplierPoItem({ item: 'SHEET', qlty: 'BF', qtyOrder: '', qtyDiterima: 0, harga: '' }, list.children.length));
    return;
  }
  if (action === 'remove-po-item') {
    const list = button.closest('.po-item-list');
    if (list?.children.length > 1) button.closest('[data-po-item]').remove();
    else toast('PO harus memiliki setidaknya satu item.', 'info');
    [...(list?.querySelectorAll('[data-po-item]') || [])].forEach((row, index) => { const label = row.querySelector('.po-item-top strong'); if (label) label.textContent = `Item ${index + 1}`; });
    return;
  }
  if (action === 'calculator-for') {
    preservePoDraft();
    state.calculatorTarget = Number(button.dataset.index);
    state.calculator.mode = 'belanja';
    const targetItem = state.poDraft?.items?.[state.calculatorTarget];
    if (targetItem?.qlty && priceSpecs.includes(targetItem.qlty)) {
      state.calculator.belanja.spec = targetItem.qlty;
    }
    state.modal = null;
    state.tab = 'kalkulator';
    render();
    return;
  }
  if (action === 'calc-mode') {
    const nextMode = button.dataset.mode === 'belanja' ? 'belanja' : 'jual';
    if (state.calculator.mode !== nextMode) {
      state.calculator.mode = nextMode;
      render();
    }
    return;
  }
  if (action === 'calc-set-max-width') {
    const width = button.dataset.width;
    if (width) {
      state.calculator.belanja.maxPaperWidth = width;
      const input = document.querySelector('[data-calc="maxPaperWidth"]');
      if (input) input.value = width;
      updateCalculatorPreview();
    }
    return;
  }
  if (action === 'calc-add-max-width') {
    const parsed = parseCalculatorNumber(state.calculator.belanja.maxPaperWidth);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast('Masukkan nilai batas lebar kertas lebih dari 0 cm.', 'error');
      return;
    }
    const rounded = Math.round(parsed * 100) / 100;
    if (CALCULATOR_BELANJA_DEFAULT_MAX_WIDTHS.includes(rounded)) {
      toast(`Batas ${rounded} cm sudah tersedia sebagai pilihan standar.`, 'info');
      return;
    }
    if (state.calculator.customMaxWidths.some((value) => Math.abs(value - rounded) < 1e-6)) {
      toast(`Batas ${rounded} cm sudah ada di daftar pilihan.`, 'info');
      return;
    }
    state.calculator.customMaxWidths = saveCustomMaxPaperWidths([...state.calculator.customMaxWidths, rounded]);
    state.calculator.belanja.maxPaperWidth = String(rounded);
    render();
    toast(`Batas lebar kertas ${rounded} cm ditambahkan ke pilihan.`, 'success');
    return;
  }
  if (action === 'calc-remove-max-width') {
    const targetWidth = parseCalculatorNumber(button.dataset.width);
    state.calculator.customMaxWidths = saveCustomMaxPaperWidths(
      state.calculator.customMaxWidths.filter((value) => Math.abs(value - targetWidth) >= 1e-6),
    );
    render();
    toast(`Pilihan batas ${targetWidth} cm dihapus.`, 'info');
    return;
  }
  if (action === 'calculator-reset') {
    if (state.calculator.mode === 'belanja') {
      state.calculator.belanja = createDefaultBelanjaCalculator();
    } else {
      state.calculator.jual = createDefaultJualCalculator();
    }
    render();
    return;
  }
  if (action === 'toggle-pricelist') { state.calculator.showPricelist = !state.calculator.showPricelist; render(); return; }
  if (action === 'use-price') {
    const index = state.calculatorTarget;
    if (index === null || !state.poDraft) { toast('Harga hasil kalkulasi siap digunakan pada PO.', 'info'); return; }
    state.poDraft.items[index].harga = Number(button.dataset.price) || 0;
    state.calculatorTarget = null; state.tab = 'supplier'; supplierOrderModal(state.poDraft); return;
  }
  if (action === 'export') {
    try { await exportData(button.dataset.kind, button.dataset.format || 'csv'); }
    catch (error) { toast(friendlyError(error), 'error'); }
    return;
  }
  if (action === 'open-import') { state.tab = 'impor'; void refreshData(); return; }
  if (action === 'refresh-import') { if (state.importFile) await readImportFile(state.importFile, state.importPreview?.sheetName); return; }
  if (action === 'confirm-import') {
    button.disabled = true;
    try { await runImport(); } catch (error) { toast(friendlyError(error), 'error'); button.disabled = false; }
    return;
  }
  if (action === 'dismiss-toast') { document.querySelector('.toast-stack').innerHTML = ''; return; }
  if (action.startsWith('bc-')) { await handleBarcodeClick(action, button); return; }
}

async function readImportFile(file, sheetName) {
  if (!file) return;
  state.importFile = file;
  try {
    state.importPreview = await inspectWorkbook(file, sheetName);
    state.tab = 'impor';
    render();
  } catch (error) {
    state.importPreview = null;
    render();
    toast(friendlyError(error), 'error');
  }
}

function handleInput(event) {
  const target = event.target;
  if (target.matches('[data-filter="search"]')) { setSearch(target); return; }
  if (target.matches('[data-money-input]')) {
    formatMoneyInput(target);
    if (target.matches('[data-po-calc]')) updatePoPreview(target);
    if (target.matches('[data-customer-order-calc]')) updateCustomerOrderPreview(target);
    return;
  }
  if (target.matches('[data-calc]')) {
    const activeMode = state.calculator.mode === 'belanja' ? 'belanja' : 'jual';
    state.calculator[activeMode][target.dataset.calc] = target.value;
    updateCalculatorPreview();
    return;
  }
  if (target.matches('[data-bc-paste-input]')) { state.barcode.pasteText = target.value; return; }
  if (target.matches('[data-bc-default-do]')) {
    state.barcode.defaultDo = target.value.trim();
    saveBarcodeDraft(state.barcode);
    return;
  }
  if (target.matches('[data-bc-field]')) { handleBarcodeInlineInput(target); return; }
  if (target.matches('[data-bc-pack-input], [data-bc-modal-start-seq]')) { syncBarcodePackModalMeta(); return; }
  if (target.matches('[data-bc-single-field]')) { syncBarcodeSingleLabelPreview(); return; }
  if (target.matches('[data-po-calc]')) updatePoPreview(target);
  if (target.matches('[data-customer-order-calc]')) updateCustomerOrderPreview(target);
}

async function handleChange(event) {
  const target = event.target;
  if (target.matches('[data-supplier-bill-select]')) { updateSupplierPaymentSelection(target); return; }
  if (target.matches('[data-cashflow-bill-select]')) { updateCashflowSupplierSelection(target); return; }
  if (target.matches('[data-cashflow-category]')) { updateCashflowCategorySelection(target); return; }
  if (target.matches('[data-filter="reportMonth"]')) {
    state.reportMonth = /^\d{4}-\d{2}$/.test(target.value) ? target.value : localISODate(new Date()).slice(0, 7);
    state.reportIncomeWeek = null;
    state.reportIncomePlanPeriod = 'month';
    render(); return;
  }
  if (target.matches('[data-filter="reportIncomeWeek"]')) {
    if (target.value === 'month') state.reportIncomePlanPeriod = 'month';
    else {
      state.reportIncomePlanPeriod = 'week';
      state.reportIncomeWeek = Number(target.value);
    }
    render(); return;
  }
  if (target.matches('[data-report-category]')) {
    const selected = new Set(state.reportCategories || []);
    target.checked ? selected.add(target.value) : selected.delete(target.value);
    state.reportCategories = [...selected];
    persistReportCategoryPreferences();
    render(); return;
  }
  if (target.matches('[data-filter="month"]')) {
    state.month = target.value;
    if (state.tab === 'logs-input') {
      void refreshData({ tables: [], includeAdmin: true, showLoading: false });
    } else render();
    return;
  }
  if (target.matches('[data-filter="incomeWeek"]')) {
    if (target.value === 'month') state.incomePlanPeriod = 'month';
    else {
      state.incomePlanPeriod = 'week';
      state.incomeWeek = Number(target.value);
    }
    render();
    return;
  }
  if (target.matches('[data-filter="cashCategory"]')) { state.category = target.value; render(); return; }
  if (target.matches('[data-filter="invoiceStatus"]')) { state.invoiceStatus = target.value; render(); return; }
  if (['customerOrderMonth', 'productionMonth', 'supplierOrderMonth'].includes(target.dataset.filter)) { state[target.dataset.filter] = target.value; render(); return; }
  if (target.matches('[data-filter="invoiceMonth"]')) { state.invoiceMonth = target.value; render(); return; }
  if (target.matches('[data-import-file]')) { await readImportFile(target.files?.[0]); return; }
  if (target.matches('[data-import-sheet]')) { await readImportFile(state.importFile, target.value); return; }
  if (target.matches('[data-bc-paste-mode]')) { state.barcode.pasteMode = target.value === 'append' ? 'append' : 'replace'; return; }
  if (target.matches('[data-bc-file]')) { await handleBarcodeFileImport(target); return; }
  if (target.matches('[data-calc]')) {
    const activeMode = state.calculator.mode === 'belanja' ? 'belanja' : 'jual';
    state.calculator[activeMode][target.dataset.calc] = target.value;
    updateCalculatorPreview();
  }
}

function handleKeydown(event) {
  const tab = event.target.closest?.('[role="tab"][data-act="calc-mode"]');
  if (tab) {
    const modes = ['jual', 'belanja'];
    const currentIndex = modes.indexOf(tab.dataset.mode === 'belanja' ? 'belanja' : 'jual');
    let nextIndex = null;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % modes.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + modes.length) % modes.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = modes.length - 1;
    if (nextIndex !== null) {
      event.preventDefault();
      const nextMode = modes[nextIndex];
      if (state.calculator.mode !== nextMode) {
        state.calculator.mode = nextMode;
        render();
      }
      document.getElementById(`calc-tab-${nextMode}`)?.focus();
    }
  }
}

function updateCalculatorPreview() {
  const panel = document.querySelector('[data-calc-panel]');
  if (!panel) return;

  const values = calculatorValues(state.calculator);
  const isBelanja = values.mode === 'belanja';
  const fmt = (value) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(value);
  const rupiahWhole = (value) => new Intl.NumberFormat('id-ID', {
    style: 'currency', currency: 'IDR', minimumFractionDigits: 0, maximumFractionDigits: 0,
  }).format(Math.round(Number(value) || 0));
  const outputs = {
    'price-list': integer(values.unit || 0),
    pxl: `${fmt(values.pxl)} cm`,
    nl: isBelanja ? (values.validWidth ? `${fmt(values.nl)} cm` : '—') : `${fmt(values.nl)} cm`,
    susun: values.validWidth && values.susun ? `${values.susun}×` : '—',
    'paper-width': values.validWidth ? `${fmt(values.paperWidth)} cm` : 'Tidak tersedia',
    'paper-width-per-susun': values.validWidth ? `${fmt(values.paperWidthPerSusun)} cm` : '—',
    base: values.valid ? rupiah(values.base) : '—',
    adjusted: values.valid ? rupiah(values.discounted) : '—',
    'adjusted-note': values.valid
      ? `Sebelum pembulatan: ${rupiah(values.discountedRaw)} · ≤ 50 ke bawah, > 50 ke atas`
      : 'Pembulatan ratusan: ≤ 50 ke bawah, > 50 ke atas',
    'before-tax': values.valid ? (isBelanja ? rupiahWhole(values.beforeTax) : rupiah(values.beforeTax)) : '—',
    'before-tax-note': values.valid
      ? `Harga setelah penyesuaian ÷ 1,1 (${rupiah(values.beforeTaxRaw)} dibulatkan satuan).`
      : 'Harga setelah penyesuaian ÷ 1,1, dibulatkan satuan rupiah.',
    sale: values.valid ? rupiah(values.sale) : '—',
  };
  for (const [key, value] of Object.entries(outputs)) {
    const element = panel.querySelector(`[data-calc-output="${key}"]`);
    if (element) element.textContent = value;
  }

  const nlLabelEl = panel.querySelector('[data-calc-label="nl"]');
  if (nlLabelEl) nlLabelEl.textContent = values.nlLabel;

  const susunLimitEl = panel.querySelector('[data-calc-label="susun-limit"]');
  if (susunLimitEl) {
    susunLimitEl.textContent = values.maxPaperWidth > 0
      ? `${isBelanja ? 'Paling efisien' : 'Nilai terbesar'}, batas ${fmt(values.maxPaperWidth)} cm`
      : 'Isi batas lebar kertas';
  }

  if (isBelanja) {
    const activeMaxWidth = parseCalculatorNumber(state.calculator.belanja.maxPaperWidth);
    panel.querySelectorAll('[data-act="calc-set-max-width"]').forEach((chipButton) => {
      const chipWidth = parseCalculatorNumber(chipButton.dataset.width);
      const isActive = Number.isFinite(activeMaxWidth) && Math.abs(activeMaxWidth - chipWidth) < 1e-6;
      chipButton.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      const group = chipButton.closest('.calc-limit-chip-group');
      if (group) group.classList.toggle('active', isActive);
      else chipButton.classList.toggle('active', isActive);
    });
  }

  const warning = panel.querySelector('[data-calc-warning]');
  if (warning) {
    warning.hidden = !values.outsideStandardRange;
    const message = warning.querySelector('span');
    if (message) {
      message.textContent = values.maxPaperWidth < 100
        ? `Lebar kertas ${fmt(values.paperWidth)} cm melebihi batas maksimal ${fmt(values.maxPaperWidth)} cm. Harga tetap dihitung sebagai estimasi berdasarkan pricelist.`
        : `Lebar kertas ${fmt(values.paperWidth)} cm berada di luar rentang standar 100–${fmt(values.maxPaperWidth)} cm. Harga tetap dihitung sebagai estimasi berdasarkan pricelist.`;
    }
  }
  const usePriceButton = panel.querySelector('[data-act="use-price"]');
  if (usePriceButton) {
    const targetPrice = isBelanja ? values.beforeTax : values.sale;
    usePriceButton.dataset.price = values.valid ? String(Math.round(targetPrice)) : '0';
    usePriceButton.disabled = !values.valid;
  }
}

function buildBarcodePackBoxHtml(qty, idx, baseSeq, firstQty) {
  const seq = formatSeq3(baseSeq + idx);
  const isDiff = Number(qty) !== Number(firstQty);
  return `<div class="bc-pack-box ${isDiff ? 'is-diff' : ''}" data-bc-pack-box>
    <label for="bc-pq-${idx}">Ikat <span class="mono">${seq}</span></label>
    <div class="bc-pack-box-row">
      <input id="bc-pq-${idx}" type="text" inputmode="decimal" name="pack_qty" class="mono" value="${esc(formatQtyToken(qty))}" autocomplete="off" required data-bc-pack-input>
      <button type="button" class="icon-button danger-icon bc-pack-remove" data-act="bc-modal-remove-pack" aria-label="Hapus ikat ${seq}" title="Hapus ikat">${icon('close', 13)}</button>
    </div>
  </div>`;
}

function replaceBarcodeModalPackGrid(qtys) {
  const grid = document.querySelector('[data-bc-pack-grid]');
  if (!grid) return;
  const startInput = document.querySelector('[data-bc-modal-start-seq]');
  const baseSeq = Math.max(1, Math.floor(Number(startInput?.value) || 1));
  const firstQty = qtys.length > 1 ? Number(qtys[0]) || 0 : NaN;
  grid.innerHTML = qtys.map((qty, idx) => buildBarcodePackBoxHtml(qty, idx, baseSeq, firstQty)).join('');
  syncBarcodePackModalMeta({ syncPattern: true });
}

function readBarcodeModalPackQtys() {
  return [...document.querySelectorAll('[data-bc-pack-input]')].map((input) => {
    const parsed = parseFlexibleNumber(input.value);
    return parsed === null || parsed < 0 ? 0 : parsed;
  });
}

function syncBarcodePackModalMeta({ syncPattern = true } = {}) {
  const grid = document.querySelector('[data-bc-pack-grid]');
  if (!grid) return;
  const startInput = document.querySelector('[data-bc-modal-start-seq]');
  const baseSeq = Math.max(1, Math.floor(Number(startInput?.value) || 1));
  const boxes = [...grid.querySelectorAll('[data-bc-pack-box]')];
  const qtys = readBarcodeModalPackQtys();
  const firstQty = qtys.length > 1 ? qtys[0] : null;

  boxes.forEach((box, idx) => {
    const seq = formatSeq3(baseSeq + idx);
    const label = box.querySelector('label');
    const input = box.querySelector('input');
    const removeBtn = box.querySelector('[data-act="bc-modal-remove-pack"]');
    if (label) {
      label.setAttribute('for', `bc-pq-${idx}`);
      const span = label.querySelector('span');
      if (span) span.textContent = seq;
    }
    if (input) input.id = `bc-pq-${idx}`;
    if (removeBtn) removeBtn.setAttribute('aria-label', `Hapus ikat ${seq}`);
    box.classList.toggle('is-diff', firstQty !== null && qtys[idx] !== firstQty);
  });

  const countEl = document.querySelector('[data-bc-modal-count]');
  if (countEl) countEl.textContent = String(qtys.length);

  const form = grid.closest('form');
  const item = state.barcode.items.find((row) => row.id === form?.querySelector('[name="item_id"]')?.value);
  const target = Number(item?.orderDeliv) || 0;
  const total = sumPackQtys(qtys);
  const delta = Math.round((total - target) * 1000) / 1000;
  const sumEl = document.querySelector('[data-bc-modal-sum]');
  if (sumEl) {
    sumEl.classList.toggle('is-ok', delta === 0);
    sumEl.classList.toggle('is-warn', delta !== 0);
    sumEl.innerHTML = `Total ikat: <strong class="mono">${esc(formatQtyToken(total))}</strong> / <span class="mono">${esc(formatQtyToken(target))}</span> Pcs <span>${delta === 0 ? '(Cocok ✓)' : `(Selisih ${delta > 0 ? '+' : ''}${esc(formatQtyToken(delta))} Pcs)`}</span>`;
  }

  if (syncPattern) {
    const patternInput = document.querySelector('[data-bc-modal-pattern]');
    if (patternInput && document.activeElement !== patternInput) {
      patternInput.value = summarizePackQtys(qtys);
    }
  }
}

function syncBarcodeSingleLabelPreview() {
  const form = document.querySelector('.modal-form[data-action="bc-save-label"]');
  if (!form) return;
  const noDo = (form.querySelector('[name="no_do"]')?.value || '').trim();
  const description = sanitizeBarcodeDescription(form.querySelector('[name="description"]')?.value);
  const rawSeq = (form.querySelector('[name="seq"]')?.value || '').trim();
  const seq = /^\d+$/.test(rawSeq) && Number(rawSeq) > 0 ? formatSeq3(Number(rawSeq)) : rawSeq || '001';
  const rawQty = parseFlexibleNumber(form.querySelector('[name="qty"]')?.value);
  const qtyText = formatQtyToken(rawQty === null || rawQty < 0 ? 0 : rawQty);
  const code = `${noDo},${description},${seq},${qtyText}`;
  const textEl = form.querySelector('[data-bc-single-text]');
  const qrEl = form.querySelector('[data-bc-single-qr]');
  if (textEl) textEl.textContent = code;
  if (qrEl) qrEl.innerHTML = qrMatrixToSvg(code);
}

function scheduleBarcodePreviewRefresh() {
  clearTimeout(state.barcodePreviewTimer);
  state.barcodePreviewTimer = setTimeout(() => {
    const host = document.querySelector('[data-bc-preview]');
    if (host) host.innerHTML = renderBarcodePreviewContent(state.barcode);
    const serialHost = document.querySelector('[data-bc-serial-preview]');
    if (serialHost) serialHost.innerHTML = renderBarcodeSerialPreview(state.barcode.items);
  }, 85);
}

function handleBarcodeInlineInput(target) {
  const id = target.dataset.id;
  const field = target.dataset.bcField;
  const item = state.barcode.items.find((row) => row.id === id);
  if (!item) return;

  if (field === 'noDo') {
    item.noDo = target.value.trim();
    target.setAttribute('aria-invalid', item.noDo ? 'false' : 'true');
  } else if (field === 'description') {
    item.description = sanitizeBarcodeDescription(target.value);
    target.setAttribute('aria-invalid', item.description ? 'false' : 'true');
    if (item.mode === 'auto') {
      const calc = computePackQuantities(item.orderDeliv, item.pack, item.description, state.barcode.customStandards);
      item.packQtys = calc.packQtys;
      item.splitReason = calc.splitReason;
      item.stdQtyUsed = calc.stdQtyUsed;
    }
  } else if (field === 'orderDeliv') {
    const parsed = parseFlexibleNumber(target.value);
    item.orderDeliv = parsed !== null && parsed > 0 ? parsed : 0;
    target.setAttribute('aria-invalid', item.orderDeliv > 0 ? 'false' : 'true');
    const calc = computePackQuantities(item.orderDeliv, item.pack, item.description, state.barcode.customStandards);
    item.packQtys = calc.packQtys;
    item.mode = 'auto';
    item.splitReason = calc.splitReason;
    item.stdQtyUsed = calc.stdQtyUsed;
  } else if (field === 'pack') {
    const parsed = parseFlexibleNumber(target.value);
    let nextPack = parsed !== null && parsed > 0 ? Math.floor(parsed) : 0;
    if (nextPack > 500) {
      nextPack = 500;
      target.value = '500';
      toast('Maksimal 500 pack per baris item.', 'info');
    }
    item.pack = nextPack;
    target.setAttribute('aria-invalid', item.pack > 0 ? 'false' : 'true');
    const calc = computePackQuantities(item.orderDeliv, item.pack, item.description, state.barcode.customStandards);
    item.packQtys = calc.packQtys;
    item.mode = 'auto';
    item.splitReason = calc.splitReason;
    item.stdQtyUsed = calc.stdQtyUsed;
    if (item.labelOverrides) {
      for (const key of Object.keys(item.labelOverrides)) {
        if (Number(key) >= nextPack) delete item.labelOverrides[key];
      }
    }
  }

  saveBarcodeDraft(state.barcode);

  // Surgical DOM update of the edited row's derived cells + KPI strip (keeps input focus intact)
  const tr = target.closest('tr[data-bc-row]');
  if (tr) {
    const status = itemStatus(item);
    tr.className = ['uneven', 'warn', 'mismatch', 'error'].includes(status.kind) ? `bc-row-${status.kind}` : '';
    const pill = tr.querySelector('.bc-pack-pill');
    if (pill) {
      pill.classList.toggle('is-mismatch', status.kind === 'mismatch');
      pill.classList.toggle('is-uneven', status.kind === 'uneven');
      const strong = pill.querySelector('strong');
      if (strong) strong.textContent = summarizePackQtys(item.packQtys);
    }
    const meta = tr.querySelector('.bc-pack-meta');
    if (meta) {
      const start = formatSeq3(item.startSeq || 1);
      const end = formatSeq3((item.startSeq || 1) + Math.max(0, item.packQtys.length - 1));
      meta.textContent = `Urut ${item.pack > 0 ? `${start}–${end}` : '—'}`;
    }
    const statusCell = tr.querySelector('td[data-label="Status"]');
    if (statusCell) {
      const statusClass = status.kind === 'ok'
        ? 'status-done'
        : status.kind === 'custom'
          ? 'status-partial'
          : status.kind === 'uneven' || status.kind === 'warn'
            ? 'status-late'
            : 'status-open';
      statusCell.innerHTML = `<span class="status ${statusClass}">${esc(status.label)}</span>${status.kind === 'mismatch' ? `<button type="button" class="text-button bc-sync-btn" data-act="bc-sync-order" data-id="${esc(item.id)}">Ubah Deliv → ${esc(formatQtyToken(status.totalPackQty))}</button>` : ''}`;
    }
  }

  const summaryHost = document.querySelector('[data-bc-summary]');
  if (summaryHost) summaryHost.innerHTML = renderBarcodeSummaryCards(state.barcode.items);

  const hasLabels = expandBarcodeLabels(state.barcode.items).length > 0;
  document.querySelectorAll('[data-act="bc-export-pdf"], [data-act="bc-export-xlsx"], [data-act="bc-export-serial-xlsx"], [data-act="bc-print"]').forEach((btn) => {
    btn.disabled = !hasLabels || Boolean(state.barcode.exporting);
  });

  scheduleBarcodePreviewRefresh();
}

function applyParsedBarcodeResult(parsed, sourceLabel = 'paste') {
  const bc = state.barcode;
  if (!parsed.items.length) {
    bc.parseNotice = {
      type: 'warn',
      message: `Tidak ada baris valid yang terbaca dari ${sourceLabel}. Pastikan format kolom berisi No DO, Description, Order Deliv, dan Pack.`,
      warnings: parsed.warnings,
    };
    render();
    toast('Tidak ada baris data barcode yang terbaca.', 'error');
    return;
  }

  bc.items = bc.pasteMode === 'append' ? [...bc.items, ...parsed.items] : parsed.items;
  bc.previewPage = 'all';
  saveBarcodeDraft(bc);

  const addedLabels = parsed.items.reduce((sum, item) => sum + item.packQtys.length, 0);
  const totalLabels = expandBarcodeLabels(bc.items).length;
  const totalPages = Math.ceil(totalLabels / BARCODE_PER_PAGE);
  const unevenCount = parsed.items.filter((item) => itemStatus(item).kind === 'uneven').length;
  const skippedParts = [];
  if (parsed.skippedHeaders) skippedParts.push(`${parsed.skippedHeaders} header`);
  if (parsed.skippedTotals) skippedParts.push(`${parsed.skippedTotals} total`);
  if (parsed.warnings.length) skippedParts.push(`${parsed.warnings.length} baris tidak dikenali`);

  bc.parseNotice = {
    type: parsed.warnings.length || unevenCount ? 'warn' : 'success',
    message: `${integer(parsed.items.length)} baris (${integer(addedLabels)} label) berhasil diproses dari ${sourceLabel}. Total saat ini: ${integer(totalLabels)} label (${integer(totalPages)} halaman A4 3×9).${unevenCount ? ` ${integer(unevenCount)} baris memiliki sisa ikat — silakan periksa di tabel.` : ''}${skippedParts.length ? ` Dilewati: ${skippedParts.join(', ')}.` : ''}`,
    warnings: parsed.warnings,
  };
  render();
  toast(`${integer(addedLabels)} barcode QR berhasil dibuat (${integer(totalPages)} hal A4).`);
}

function handleBarcodePasteSubmit(form) {
  const textarea = form.querySelector('[data-bc-paste-input]');
  const text = textarea?.value || '';
  const defaultDo = (form.querySelector('[data-bc-default-do]')?.value || '').trim();
  state.barcode.pasteText = text;
  state.barcode.defaultDo = defaultDo;

  if (!text.trim()) {
    if (textarea) {
      textarea.setCustomValidity('Tempel data No DO, Description, Order Deliv, dan Pack terlebih dahulu.');
      textarea.reportValidity();
      textarea.setCustomValidity('');
      textarea.focus();
    }
    return;
  }

  const parsed = parseBarcodePaste(text, {
    defaultDo,
    customStandards: state.barcode.customStandards,
  });
  applyParsedBarcodeResult(parsed, 'teks paste');
}

async function handleBarcodeFileImport(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const parsed = await parseBarcodeWorkbook(file, {
      defaultDo: state.barcode.defaultDo,
      customStandards: state.barcode.customStandards,
    });
    applyParsedBarcodeResult(parsed, `file ${file.name}${parsed.sheetName ? ` (${parsed.sheetName})` : ''}`);
  } catch (error) {
    toast(friendlyError(error), 'error');
  }
}

function openBarcodePackModal(itemId) {
  const item = state.barcode.items.find((row) => row.id === itemId);
  if (!item) return;
  openModal({
    title: `Edit qty per ikat · DO ${item.noDo || '—'}`,
    action: 'bc-save-packs',
    submit: 'Simpan qty ikat',
    width: 'modal-wide',
    body: renderBarcodePackModalBody(item, state.barcode.customStandards),
  });
}

function handleBarcodeSavePacks(form) {
  const itemId = form.querySelector('[name="item_id"]')?.value;
  const item = state.barcode.items.find((row) => row.id === itemId);
  if (!item) return;

  const qtys = readBarcodeModalPackQtys();
  if (!qtys.length) {
    toast('Minimal harus ada 1 ikat.', 'error');
    return;
  }
  const startSeq = Math.max(1, Math.floor(Number(form.querySelector('[name="start_seq"]')?.value) || 1));
  const syncOrder = Boolean(form.querySelector('[name="sync_order_deliv"]')?.checked);
  const saveStd = Boolean(form.querySelector('[name="save_standard"]')?.checked);

  item.packQtys = qtys;
  item.pack = qtys.length;
  item.startSeq = startSeq;
  if (syncOrder) item.orderDeliv = sumPackQtys(qtys);
  item.mode = 'custom';
  item.splitReason = 'custom';
  item.stdQtyUsed = qtys[0] || item.stdQtyUsed;
  if (item.labelOverrides) {
    for (const key of Object.keys(item.labelOverrides)) {
      if (Number(key) >= qtys.length) delete item.labelOverrides[key];
    }
  }

  if (saveStd && item.description && qtys[0] > 0) {
    const norm = normalizeDescriptionKey(item.description);
    state.barcode.customStandards = {
      ...state.barcode.customStandards,
      [norm]: { label: item.description, qty: qtys[0] },
    };
    saveCustomStandards(state.barcode.customStandards);
  }

  saveBarcodeDraft(state.barcode);
  state.modal = null;
  render();
  toast(saveStd && qtys[0] > 0
    ? `Qty per ikat disimpan & standar ${formatQtyToken(qtys[0])} pcs/ikat diingat.`
    : 'Qty per ikat berhasil diperbarui.');
}

function handleBarcodeSaveLabel(form) {
  const itemId = form.querySelector('[name="item_id"]')?.value;
  const packIdx = Number(form.querySelector('[name="pack_idx"]')?.value);
  const item = state.barcode.items.find((row) => row.id === itemId);
  if (!item || !Number.isInteger(packIdx) || packIdx < 0 || packIdx >= item.packQtys.length) return;

  const noDo = (form.querySelector('[name="no_do"]')?.value || '').trim();
  const description = sanitizeBarcodeDescription(form.querySelector('[name="description"]')?.value);
  const rawSeq = (form.querySelector('[name="seq"]')?.value || '').trim();
  const parsedQty = parseFlexibleNumber(form.querySelector('[name="qty"]')?.value);
  if (!noDo || !description || parsedQty === null || parsedQty < 0) {
    toast('Lengkapi No DO, Description, dan Qty yang valid.', 'error');
    return;
  }

  const defaultSeq = formatSeq3((item.startSeq || 1) + packIdx);
  const nextSeq = /^\d+$/.test(rawSeq) && Number(rawSeq) > 0 ? formatSeq3(Number(rawSeq)) : rawSeq || defaultSeq;

  item.packQtys[packIdx] = parsedQty;
  item.mode = 'custom';
  item.splitReason = 'custom';
  item.labelOverrides = item.labelOverrides || {};
  const ov = {};
  if (noDo !== item.noDo) ov.noDo = noDo;
  if (description !== item.description) ov.description = description;
  if (nextSeq !== defaultSeq) ov.seq = nextSeq;
  if (Object.keys(ov).length) item.labelOverrides[packIdx] = ov;
  else delete item.labelOverrides[packIdx];

  saveBarcodeDraft(state.barcode);
  state.modal = null;
  render();
  toast(`Label ikat ${nextSeq} berhasil diperbarui.`);
}

function openBarcodeStandardsModal() {
  openModal({
    title: 'Standar isi per ikat (barang)',
    width: 'modal-wide',
    body: renderBarcodeStandardsModalBody(state.barcode.customStandards),
  });
}

async function handleBarcodeClick(action, button) {
  const bc = state.barcode;

  if (action === 'bc-load-sample') {
    const sample = button.dataset.sample === 'uneven' ? SAMPLE_UNEVEN_LIST : SAMPLE_PACKING_LIST;
    const tsv = [
      'No DO\tDescription\tOrder Deliv\tPack',
      ...sample.map((row) => `${row.noDo}\t${row.description}\t${row.orderDeliv}\t${row.pack}`),
    ].join('\n');
    bc.pasteText = tsv;
    bc.items = sample.map((row) => createBarcodeItem(row, bc.customStandards));
    bc.previewPage = 'all';
    const totalLabels = expandBarcodeLabels(bc.items).length;
    const totalPages = Math.ceil(totalLabels / BARCODE_PER_PAGE);
    bc.parseNotice = {
      type: button.dataset.sample === 'uneven' ? 'warn' : 'info',
      message: button.dataset.sample === 'uneven'
        ? `Contoh 3 item dengan sisa ikat dari Excel dimuat (${integer(totalLabels)} label · ${integer(totalPages)} halaman A4). Perhatikan pembagian 7×20 + 1×10, 2×50 + 1×30, dan 10×50 + 1×20.`
        : `Contoh Packing List DO 12593 dimuat: 16 item, 2.190 Pcs, ${integer(totalLabels)} label (${integer(totalPages)} halaman A4 3×9).`,
      warnings: [],
    };
    saveBarcodeDraft(bc);
    render();
    toast(`${integer(totalLabels)} label contoh siap dilihat.`);
    return;
  }

  if (action === 'bc-add-row') {
    const lastDo = bc.items[bc.items.length - 1]?.noDo || bc.defaultDo || '';
    const newItem = createBarcodeItem({ noDo: lastDo, description: '', orderDeliv: 0, pack: 1 }, bc.customStandards);
    bc.items = [...bc.items, newItem];
    saveBarcodeDraft(bc);
    render();
    setTimeout(() => {
      const targetField = lastDo ? 'description' : 'noDo';
      document.querySelector(`[data-bc-field="${targetField}"][data-id="${newItem.id}"]`)?.focus();
    }, 30);
    return;
  }

  if (action === 'bc-delete-row') {
    bc.items = bc.items.filter((row) => row.id !== button.dataset.id);
    saveBarcodeDraft(bc);
    render();
    toast('Baris barcode dihapus.', 'info');
    return;
  }

  if (action === 'bc-clear-all') {
    openModal({
      title: 'Kosongkan daftar barcode?',
      action: 'bc-confirm-clear',
      submit: 'Ya, kosongkan',
      body: `<p class="form-hint">Semua <strong>${integer(bc.items.length)} baris item</strong> pada daftar barcode saat ini akan dihapus. Standar isi per ikat yang tersimpan tidak ikut terhapus.</p>`,
    });
    return;
  }

  if (action === 'bc-recalc-all') {
    bc.items = bc.items.map((item) => createBarcodeItem({
      id: item.id,
      noDo: item.noDo,
      description: item.description,
      orderDeliv: item.orderDeliv,
      pack: item.pack,
      startSeq: item.startSeq,
    }, bc.customStandards));
    saveBarcodeDraft(bc);
    render();
    toast('Pembagian qty per ikat dihitung ulang otomatis.', 'info');
    return;
  }

  if (action === 'bc-sync-order') {
    const item = bc.items.find((row) => row.id === button.dataset.id);
    if (!item) return;
    item.orderDeliv = sumPackQtys(item.packQtys);
    saveBarcodeDraft(bc);
    render();
    toast(`Order Deliv disamakan menjadi ${formatQtyToken(item.orderDeliv)} Pcs.`);
    return;
  }

  if (action === 'bc-edit-packs') {
    openBarcodePackModal(button.dataset.id);
    return;
  }

  if (action === 'bc-edit-label') {
    const labels = expandBarcodeLabels(bc.items);
    const label = labels.find((entry) => entry.rowId === button.dataset.id && entry.packIdx === Number(button.dataset.packIdx));
    if (!label) return;
    openModal({
      title: `Edit label · ${label.seq}`,
      action: 'bc-save-label',
      submit: 'Simpan label',
      body: renderBarcodeLabelModalBody(label),
    });
    return;
  }

  if (action === 'bc-modal-apply-std') {
    const form = button.closest('form');
    const item = bc.items.find((row) => row.id === form?.querySelector('[name="item_id"]')?.value);
    const std = parseFlexibleNumber(form?.querySelector('[data-bc-modal-std]')?.value);
    if (!item || std === null || std <= 0) {
      toast('Masukkan angka standar qty/ikat lebih dari 0.', 'error');
      return;
    }
    const currentCount = Math.max(1, form.querySelectorAll('[data-bc-pack-input]').length);
    const calc = computePackQuantities(item.orderDeliv, currentCount, item.description, bc.customStandards, std);
    replaceBarcodeModalPackGrid(calc.packQtys);
    if (calc.splitReason === 'manual-std-overflow') {
      const suggested = Math.max(1, Math.ceil(item.orderDeliv / std));
      toast(`Dengan standar ${formatQtyToken(std)}, cukup ${suggested} pack. Hapus ikat bernilai 0 jika tidak diperlukan.`, 'info');
    }
    return;
  }

  if (action === 'bc-modal-apply-pattern') {
    const form = button.closest('form');
    const text = form?.querySelector('[data-bc-modal-pattern]')?.value || '';
    const parsed = parsePackPattern(text);
    if (!parsed || !parsed.length) {
      toast('Format pola tidak valid. Contoh: 7x20 + 1x10 atau 50, 50, 30.', 'error');
      return;
    }
    if (parsed.length > 500) {
      toast('Maksimal 500 ikat per baris item.', 'error');
      return;
    }
    replaceBarcodeModalPackGrid(parsed);
    return;
  }

  if (action === 'bc-modal-auto-split') {
    const form = button.closest('form');
    const item = bc.items.find((row) => row.id === form?.querySelector('[name="item_id"]')?.value);
    if (!item) return;
    const currentCount = Math.max(1, form.querySelectorAll('[data-bc-pack-input]').length);
    const calc = computePackQuantities(item.orderDeliv, currentCount, item.description, bc.customStandards);
    replaceBarcodeModalPackGrid(calc.packQtys);
    return;
  }

  if (action === 'bc-modal-add-pack') {
    const qtys = readBarcodeModalPackQtys();
    if (qtys.length >= 500) { toast('Maksimal 500 ikat per baris item.', 'info'); return; }
    const last = qtys[qtys.length - 1] ?? 0;
    replaceBarcodeModalPackGrid([...qtys, last]);
    return;
  }

  if (action === 'bc-modal-remove-pack') {
    const grid = button.closest('[data-bc-pack-grid]');
    if (!grid || grid.querySelectorAll('[data-bc-pack-box]').length <= 1) {
      toast('Minimal harus ada 1 ikat.', 'info');
      return;
    }
    button.closest('[data-bc-pack-box]')?.remove();
    syncBarcodePackModalMeta({ syncPattern: true });
    return;
  }

  if (action === 'bc-open-standards') {
    openBarcodeStandardsModal();
    return;
  }

  if (action === 'bc-save-standard') {
    const modal = button.closest('[data-modal-card]');
    const label = (modal?.querySelector('[data-bc-std-desc]')?.value || '').trim();
    const qty = parseFlexibleNumber(modal?.querySelector('[data-bc-std-qty]')?.value);
    const norm = normalizeDescriptionKey(label);
    if (!norm || qty === null || qty <= 0) {
      toast('Isi nama barang dan qty standar lebih dari 0.', 'error');
      return;
    }
    bc.customStandards = { ...bc.customStandards, [norm]: { label, qty } };
    saveCustomStandards(bc.customStandards);
    // Recalculate auto items that match this description
    bc.items = bc.items.map((item) => {
      if (item.mode === 'auto' && normalizeDescriptionKey(item.description) === norm) {
        return createBarcodeItem({ ...item, mode: 'auto' }, bc.customStandards);
      }
      return item;
    });
    saveBarcodeDraft(bc);
    openBarcodeStandardsModal();
    toast(`Standar ${label} (${formatQtyToken(qty)} pcs/ikat) disimpan.`);
    return;
  }

  if (action === 'bc-delete-standard') {
    const key = button.dataset.key;
    if (!key) return;
    const next = { ...bc.customStandards };
    delete next[key];
    bc.customStandards = next;
    saveCustomStandards(next);
    openBarcodeStandardsModal();
    toast('Standar kustom dihapus.', 'info');
    return;
  }

  if (action === 'bc-preview-page') {
    const raw = button.dataset.page;
    bc.previewPage = raw === 'all' ? 'all' : Number(raw) || 0;
    const host = document.querySelector('[data-bc-preview]');
    if (host) host.innerHTML = renderBarcodePreviewContent(bc);
    return;
  }

  if (action === 'bc-zoom') {
    bc.previewZoom = ['65', '85', '100'].includes(button.dataset.zoom) ? button.dataset.zoom : '85';
    document.querySelectorAll('[data-act="bc-zoom"]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.zoom === bc.previewZoom);
    });
    const stage = document.querySelector('.bc-pages-stage');
    if (stage) stage.className = `bc-pages-stage bc-zoom-${bc.previewZoom}`;
    return;
  }

  if (action === 'bc-print') {
    if (!expandBarcodeLabels(bc.items).length) return;
    window.print();
    return;
  }

  if (action === 'bc-export-pdf' || action === 'bc-export-xlsx' || action === 'bc-export-serial-xlsx') {
    if (bc.exporting) return;
    const mode = action === 'bc-export-pdf' ? 'pdf' : action === 'bc-export-serial-xlsx' ? 'serial-xlsx' : 'xlsx';
    bc.exporting = mode;
    render();
    try {
      if (mode === 'pdf') await downloadBarcodePdf(bc.items);
      else if (mode === 'serial-xlsx') await downloadBarcodeSerialExcel(bc.items);
      else await downloadBarcodeExcel(bc.items);
      const labelMsg = mode === 'pdf'
        ? 'File PDF template A4 3×9'
        : mode === 'serial-xlsx'
          ? 'File Excel List Seri Barcode (.xlsx)'
          : 'File Excel (.xlsx) template A4 3×9';
      toast(`${labelMsg} berhasil diunduh.`);
    } catch (error) {
      toast(friendlyError(error), 'error');
    } finally {
      bc.exporting = '';
      render();
    }
  }
}

async function handleSubmit(event) {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  if (form.dataset.form === 'auth') {
    const values = Object.fromEntries(new FormData(form).entries());
    state.authMessage = '';
    state.authMessageType = 'info';
    state.busy = true; render();
    try {
      const result = form.dataset.mode === 'signup'
        ? await supabase.auth.signUp({ email: values.email, password: values.password })
        : await supabase.auth.signInWithPassword({ email: values.email, password: values.password });
      if (result.error) throw result.error;
      if (form.dataset.mode === 'signup' && !result.data.session) {
        state.authMessage = 'Akun dibuat. Buka tautan konfirmasi dari email sebelum masuk.';
        state.authMessageType = 'info';
        toast('Periksa email Anda untuk konfirmasi akun.', 'info');
      } else { state.authMessage = ''; state.authMessageType = 'info'; }
    } catch (error) {
      state.authMessage = friendlyError(error);
      state.authMessageType = 'warn';
    }
    finally { state.busy = false; render(); }
    return;
  }
  if (form.dataset.form === 'workspace-role') {
    const values = Object.fromEntries(new FormData(form).entries());
    state.busy = true;
    render();
    try {
      await setWorkspaceUserRole(values.user_id, values.role);
      [state.profiles, state.inputLogs] = await Promise.all([loadWorkspaceUsers(), loadInputLogs(state.month)]);
      state.profilesLoaded = true;
      state.inputLogsMonth = state.month;
      state.inputLogsLoadedAt = Date.now();
      toast('Akses akun berhasil diperbarui.');
    } catch (error) {
      toast(friendlyError(error), 'error');
    } finally { state.busy = false; render(); }
    return;
  }
  if (form.dataset.form === 'bc-paste') { handleBarcodePasteSubmit(form); return; }
  if (form.dataset.form !== 'modal') return;
  if (form.dataset.action === 'bc-save-packs') { handleBarcodeSavePacks(form); return; }
  if (form.dataset.action === 'bc-save-label') { handleBarcodeSaveLabel(form); return; }
  if (form.dataset.action === 'bc-confirm-clear') {
    state.barcode.items = [];
    state.barcode.parseNotice = null;
    state.barcode.previewPage = 'all';
    saveBarcodeDraft(state.barcode);
    state.modal = null;
    render();
    toast('Daftar barcode dikosongkan.', 'info');
    return;
  }
  if (!validateMoneyInputs(form)) return;
  state.busy = true;
  const submit = form.querySelector('[type="submit"]'); if (submit) submit.disabled = true;
  try {
    const result = await saveModal(form);
    const action = form.dataset.action;
    if (result?.deleted) removeLocalRow(result.table, result.id);
    else if (result?.localTable && result.row) updateLocalRow(result.localTable, result.row);
    else if (tableByAction[action] && result) updateLocalRow(tableByAction[action], result);
    state.modal = null;
    state.pendingDelete = null;
    state.inputLogsMonth = '';
    state.busy = false;
    render();
    const successMessage = action === 'confirm-delete' ? 'Data berhasil dihapus.' : action === 'mark-invoice-paid' ? 'Tanggal pelunasan invoice berhasil dicatat.' : action === 'save-supplier-debt-total' ? result?.noChange ? 'Total hutang tidak berubah.' : 'Total hutang supplier berhasil diperbarui.' : form.dataset.id ? 'Data berhasil diperbarui.' : 'Data berhasil disimpan.';
    const successType = action === 'confirm-delete' || action === 'mark-invoice-paid' ? 'success' : form.dataset.id ? 'info' : 'success';
    toast(successMessage, successType);
  } catch (error) {
    state.busy = false;
    toast(friendlyError(error), 'error');
    if (submit) submit.disabled = false;
  } finally { state.busy = false; }
}

app.addEventListener('click', handleClick);
app.addEventListener('input', handleInput);
app.addEventListener('change', handleChange);
app.addEventListener('keydown', handleKeydown);
app.addEventListener('submit', handleSubmit);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.profile?.workspace_id) void refreshData({ showLoading: false });
});

async function activateSession(session) {
  const previousUserId = state.session?.user?.id;
  const nextUserId = session?.user?.id;
  if (previousUserId !== nextUserId) {
    dataLoadGeneration += 1;
    activeDataLoads = 0;
    state.loadedTables.clear();
    state.tableLoadedAt.clear();
    state.data = emptyData();
    state.inputLogs = [];
    state.inputLogsMonth = '';
    state.inputLogsLoadedAt = 0;
    state.profiles = [];
    state.profilesLoaded = false;
    state.reportCategoryStorageKey = '';
    state.reportCategories = null;
    state.reportCategoryKnownCategories = [];
  }
  const requestId = ++authHydration;
  state.session = session;
  state.modal = null;
  state.profileError = '';
  state.loading = false;
  state.loadError = '';
  if (!session) {
    state.profile = null;
    state.profileLoading = false;
    state.loading = false;
    state.loadError = '';
    state.data = emptyData();
    state.inputLogs = [];
    state.profiles = [];
    setWorkspaceId(null);
    render();
    return;
  }

  state.profile = null;
  state.profileLoading = true;
  setWorkspaceId(null);
  render();
  try {
    const profile = await loadProfile(session.user.id);
    if (requestId !== authHydration || state.session?.user?.id !== session.user.id) return;
    state.profile = profile;
    state.profileLoading = false;
    setWorkspaceId(profile.workspace_id);
    if (!profile.workspace_id) { render(); return; }
    if (profile.role === 'staff' && state.tab === 'logs-input') state.tab = 'produksi';
    await refreshData();
  } catch (error) {
    if (requestId !== authHydration || state.session?.user?.id !== session.user.id) return;
    state.profileLoading = false;
    state.loading = false;
    state.profileError = friendlyError(error);
    render();
  }
}

if (isConfigured) {
  let receivedAuthEvent = false;
  supabase.auth.onAuthStateChange((_event, session) => {
    receivedAuthEvent = true;
    if (session && state.session?.user?.id === session.user.id && (state.profileLoading || state.profile)) {
      state.session = session;
      return;
    }
    void activateSession(session);
  });
  supabase.auth.getSession().then(({ data, error }) => {
    if (receivedAuthEvent) return;
    if (error) {
      state.authMessage = friendlyError(error);
      state.authMessageType = 'warn';
      render();
      return;
    }
    void activateSession(data.session);
  }).catch((error) => {
    state.authMessage = friendlyError(error);
    state.authMessageType = 'warn';
    render();
  });
}

render();

