import {
  CAUSES, CASH_CATEGORIES, customerOrderFinancials, downloadCsv, escapeHtml as esc, formatDate, icon, integer,
  inMonth, monthName, normalizeCashflowCategory, orderProgress, rupiah, statusForInvoice, supplierOrderReceivedQuantity,
} from './helpers.js';
import { priceSpecs, pricelist } from './pricelist-data.js';
import {
  CALCULATOR_PRE_TAX_DIVISOR,
  calculatorValues,
  getActiveCalculatorInput,
  getBelanjaMaxWidthPresets,
  parseCalculatorNumber,
} from './calculator.js';
import { renderReport } from './reports.js';
import { filterOrders, customerOrderFields, productionOrderFields, supplierOrderFields, groupOrdersByCustomer } from './order-filters.js';
import { renderBarcodePage } from './barcode.js';

export { calculatorValues };

const money = (value) => rupiah(value);
const moneyWhole = (value) => new Intl.NumberFormat('id-ID', {
  style: 'currency', currency: 'IDR', minimumFractionDigits: 0, maximumFractionDigits: 0,
}).format(Math.round(Number(value) || 0));
const smallButton = (label, action, attrs = '', glyph = 'edit', extra = '') =>
  `<button class="icon-button ${extra}" type="button" data-act="${action}" ${attrs} aria-label="${esc(label)}" title="${esc(label)}">${icon(glyph, 16)}</button>`;
const actionButton = (label, action, attrs = '', glyph = 'plus', style = 'primary') =>
  `<button class="button ${style}" type="button" data-act="${action}" ${attrs}>${icon(glyph, 17)}<span>${esc(label)}</span></button>`;
const emptyState = (title, text, action = '', label = '', glyph = 'package') => `
  <div class="empty-state"><div class="empty-icon">${icon(glyph, 26)}</div><h3>${esc(title)}</h3><p>${esc(text)}</p>
    ${action ? actionButton(label, action) : ''}</div>`;
const periodFilter = (month) => `<label class="month-control"><span>Periode</span><input aria-label="Pilih periode" data-filter="month" type="month" value="${esc(month)}"></label>`;
const orderMonthFilter = (orders, month, filter, label) => {
  const months = [...new Set(orders.map((row) => String(row.order_date || '').slice(0, 7)).filter((value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value)))].sort((a, b) => b.localeCompare(a));
  if (month && !months.includes(month)) months.push(month);
  return `<select class="select-compact" aria-label="${esc(label)}" data-filter="${filter}"><option value="">Semua bulan</option>${months.map((value) => `<option value="${esc(value)}" ${month === value ? 'selected' : ''}>${esc(monthName(value))}</option>`).join('')}</select>`;
};
const card = (label, value, glyph, tone, caption = '') => `
  <article class="metric-card tone-${tone}"><div class="metric-top"><span>${esc(label)}</span><span class="metric-icon">${icon(glyph, 18)}</span></div>
  <strong>${value}</strong>${caption ? `<small>${caption}</small>` : ''}</article>`;
const pageHead = (eyebrow, title, text, actions = '') => `
  <section class="page-heading"><div class="print-brand"><img src="/brand-logo.png" alt=""><span><strong>CV SURYA PRATAMA MANDIRI</strong><small>Laporan PO supplier</small></span></div><div><p class="eyebrow">${esc(eyebrow)}</p><h1>${esc(title)}</h1><p>${esc(text)}</p></div><div class="heading-actions">${actions}</div></section>`;
const tableWrap = (content) => `<div class="table-wrap">${content}</div>`;

export function renderSignIn(mode, message = '', messageType = 'info', busy = false) {
  const signup = mode === 'signup';
  return `<main class="auth-screen"><section class="auth-card">
    <img src="/brand-logo.png" alt="Logo CV Surya Pratama Mandiri" class="auth-logo"><p class="eyebrow">CV SURYA PRATAMA MANDIRI</p>
    <h1>${signup ? 'Mulai ruang kerja Anda' : 'Selamat datang kembali'}</h1>
    <p class="auth-copy">Catatan keuangan dan produksi tersimpan di akun Anda dan bisa dibuka dari perangkat lain.</p>
    ${message ? `<div class="notice notice-${messageType === 'warn' ? 'warn' : 'info'}" role="status">${icon('alert', 17)}<span>${esc(message)}</span></div>` : ''}
    <form data-form="auth" data-mode="${signup ? 'signup' : 'login'}" class="form-stack">
      <label class="field"><span>Email</span><input required autocomplete="email" type="email" name="email" placeholder="nama@perusahaan.com"></label>
      <label class="field"><span>Kata sandi</span><input required minlength="8" autocomplete="${signup ? 'new-password' : 'current-password'}" type="password" name="password" placeholder="Minimal 8 karakter"></label>
      <button class="button primary button-wide" type="submit" ${busy ? 'disabled' : ''}>${icon(signup ? 'plus' : 'check', 17)}<span>${busy ? 'Memproses…' : signup ? 'Buat akun' : 'Masuk'}</span></button>
    </form>
    <p class="auth-switch">${signup ? 'Sudah memiliki akun?' : 'Belum memiliki akun?'}
      <button type="button" data-act="auth-mode" data-mode="${signup ? 'login' : 'signup'}">${signup ? 'Masuk' : 'Daftar akun'}</button>
    </p>
    <div class="auth-foot">Akun perusahaan tersambung ke ruang kerja bersama di Supabase.</div>
  </section></main>`;
}

function statStrip(label, value, caption = '') {
  return `<div class="stat-strip"><span>${esc(label)}</span><strong>${value}</strong>${caption ? `<small>${caption}</small>` : ''}</div>`;
}

function metricCards(data, month) {
  const invoices = data.sales_invoices.filter((row) => inMonth(row.invoice_date, month));
  const sales = invoices.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const open = data.sales_invoices.reduce((sum, row) => sum + Number(row.outstanding_amount ?? Math.max(Number(row.amount) - Number(row.paid_amount || 0), 0)), 0);
  const customerOrders = data.customer_orders.filter((row) => inMonth(row.order_date, month));
  const customerPoTotal = customerOrders.reduce((sum, row) => sum + customerOrderFinancials(row).totalPrice, 0);
  const customerPoCount = new Set(customerOrders.map((row) => String(row.po_number || '').trim()).filter(Boolean)).size;
  return [
    card('Penjualan · invoice', money(sales), 'trend', 'green', `${invoices.length} invoice pada periode ini`),
    card('Outstanding invoice', money(open), 'file', 'red', `${data.sales_invoices.filter((row) => statusForInvoice(row)[0] !== 'paid').length} invoice belum lunas`),
    card('Total PO Customer', money(customerPoTotal), 'package', 'violet', `${integer(customerPoCount)} PO · ${integer(customerOrders.length)} baris item pada periode ini`),
  ].join('');
}

function calendarWeekRanges(month) {
  const [year, monthNumber] = String(month || '').split('-').map(Number);
  if (!year || monthNumber < 1 || monthNumber > 12) return [];

  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const firstDayOffset = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  const weeks = [];
  let startDay = 1;
  let endDay = 7 - firstDayOffset;
  while (startDay <= daysInMonth) {
    const lastDay = Math.min(endDay, daysInMonth);
    const number = weeks.length + 1;
    weeks.push({
      number,
      startDay,
      endDay: lastDay,
      startDate: `${month}-${String(startDay).padStart(2, '0')}`,
      endDate: `${month}-${String(lastDay).padStart(2, '0')}`,
    });
    startDay = lastDay + 1;
    endDay += 7;
  }
  return weeks;
}

function calendarWeekIndex(day, weeks) {
  return weeks.findIndex((week) => day >= week.startDay && day <= week.endDay);
}

function buildIncomePlan(data, month) {
  const calendarWeeks = calendarWeekRanges(month);
  const weekCount = calendarWeeks.length;
  const plan = {
    month, weekCount, total: 0, invoiceCount: 0,
    missingDue: { amount: 0, count: 0 }, weeks: [],
  };
  plan.weeks = calendarWeeks.map((week) => ({ ...week, amount: 0, rows: [] }));
  const addToWeek = (index, row) => {
    const week = plan.weeks[index];
    if (!week) return;
    week.rows.push(row);
    week.amount += row.amount;
  };
  const openInvoices = data.sales_invoices.filter((row) => Number(row.outstanding_amount ?? Math.max(Number(row.amount || 0) - Number(row.paid_amount || 0), 0)) > 0);
  const missingDue = openInvoices.filter((row) => !row.due_date);
  plan.missingDue = {
    amount: missingDue.reduce((sum, row) => sum + Number(row.outstanding_amount ?? Math.max(Number(row.amount || 0) - Number(row.paid_amount || 0), 0)), 0),
    count: missingDue.length,
  };

  const dueInvoices = openInvoices.filter((row) => String(row.due_date || '').slice(0, 7) === month);
  const balanceOf = (row) => Number(row.outstanding_amount ?? Math.max(Number(row.amount || 0) - Number(row.paid_amount || 0), 0));
  const addDueInvoicesToWeeks = (rows) => {
    const groups = new Map();
    rows.forEach((row) => {
      const date = String(row.due_date).slice(0, 10);
      const customer = String(row.customer || 'Customer belum dicatat').trim() || 'Customer belum dicatat';
      const key = `${date}::${customer.toLocaleLowerCase('id-ID')}`;
      const group = groups.get(key) || { date, customer, count: 0, amount: 0, invoiceNumbers: [] };
      group.count += 1;
      group.amount += balanceOf(row);
      const invoiceNumber = String(row.invoice_number || '').trim();
      if (invoiceNumber) group.invoiceNumbers.push(invoiceNumber);
      groups.set(key, group);
    });
    const dueRows = [...groups.values()].sort((a, b) => a.date.localeCompare(b.date) || a.customer.localeCompare(b.customer, 'id-ID'));
    dueRows.forEach((row) => {
      const weekIndex = calendarWeekIndex(Number(row.date.slice(8, 10)), plan.weeks);
      addToWeek(weekIndex, {
        date: row.date, dateLabel: formatDate(row.date), customer: row.customer,
        note: 'Sesuai tanggal jatuh tempo', count: row.count,
        invoiceNumbers: row.invoiceNumbers.sort((a, b) => a.localeCompare(b, 'id-ID')),
        amount: row.amount,
      });
    });
  };

  addDueInvoicesToWeeks(dueInvoices);
  plan.weeks.forEach((week) => week.rows.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.customer.localeCompare(b.customer, 'id-ID')));
  plan.invoiceCount = dueInvoices.length;
  plan.total = plan.weeks.reduce((sum, week) => sum + week.amount, 0);
  return plan;
}

function incomePlanCards(plan, weekIndex, period = 'week') {
  const isMonthly = period === 'month';
  const week = plan.weeks[weekIndex];
  if (!isMonthly && !week) return '';
  const rows = isMonthly ? plan.weeks.flatMap((item) => item.rows) : week.rows;
  const amount = isMonthly ? plan.total : week.amount;
  const cards = [card('Rencana uang masuk', money(amount), 'wallet', 'green', isMonthly ? `Seluruh bulan · ${monthName(plan.month)}` : `Pekan ${integer(week.number)} · ${formatDate(week.startDate, { day: 'numeric', month: 'short' })}–${formatDate(week.endDate)}`)];

  const customers = new Map();
  rows.forEach((row) => {
    const key = row.customer.toLocaleLowerCase('id-ID');
    const customer = customers.get(key) || { name: row.customer, amount: 0, count: 0 };
    customer.amount += row.amount;
    customer.count += row.count;
    customers.set(key, customer);
  });
  [...customers.values()].forEach((customer) => {
    cards.push(card(customer.name, money(customer.amount), 'file', 'gold', `${isMonthly ? '' : 'Sesuai tanggal jatuh tempo · '}${integer(customer.count)} invoice`));
  });

  return `<div class="metric-grid income-plan-cards">${cards.join('')}</div>`;
}

function incomePlanNotice(plan) {
  if (!plan.missingDue.count) return '';
  return `<div class="notice notice-info">${icon('alert', 17)}<span>${integer(plan.missingDue.count)} invoice outstanding senilai ${money(plan.missingDue.amount)} belum masuk rencana karena tanggal jatuh temponya belum diisi.</span></div>`;
}

function incomePlanWeeks(plan, weekIndex, period = 'week') {
  const isMonthly = period === 'month';
  const week = plan.weeks[weekIndex];
  if (!isMonthly && !week) return '';
  const weeks = isMonthly ? plan.weeks : [week];
  const detailRows = weeks.flatMap((item) => item.rows);
  const rows = detailRows.map((row) => {
    const invoiceNumbers = row.invoiceNumbers?.length ? ` · No. invoice ${row.invoiceNumbers.map((number) => esc(number)).join(', ')}` : '';
    return `<div class="income-week-row"><div><strong>${esc(row.customer)}</strong><small>${esc(row.dateLabel)} · ${esc(row.note)}${invoiceNumbers} · ${integer(row.count)} invoice</small></div><b>${money(row.amount)}</b></div>`;
  }).join('');
  const startDate = isMonthly ? plan.weeks[0]?.startDate : week.startDate;
  const endDate = isMonthly ? plan.weeks[plan.weeks.length - 1]?.endDate : week.endDate;
  const title = isMonthly ? `Rincian bulan ${monthName(plan.month)}` : `Rincian pekan ${integer(week.number)}`;
  const amount = isMonthly ? plan.total : week.amount;
  const emptyMessage = isMonthly ? `Belum ada rencana uang masuk pada ${monthName(plan.month)}.` : 'Belum ada rencana uang masuk pada pekan ini.';
  return `<section class="income-week-detail"><div class="income-week-detail-heading"><div><h3>${title}</h3><span>${formatDate(startDate, { day: 'numeric', month: 'short' })}–${formatDate(endDate)}</span></div><strong>${money(amount)}</strong></div>${rows ? `<div class="income-week-rows">${rows}</div>` : `<p class="income-week-empty">${emptyMessage}</p>`}</section>`;
}

function currentIncomeWeekIndex(plan, month) {
  const today = new Date();
  const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  if (month !== currentMonth) return 0;
  return calendarWeekIndex(today.getDate(), plan.weeks);
}

function selectedIncomeWeekIndex(plan, month, selectedWeek) {
  if (!plan.weeks.length) return 0;
  const requested = Number(selectedWeek);
  const fallback = currentIncomeWeekIndex(plan, month);
  const index = Number.isInteger(requested) && selectedWeek !== null && selectedWeek !== '' ? requested : fallback;
  return Math.max(0, Math.min(index, plan.weeks.length - 1));
}

function incomeWeekFilter(plan, selectedWeekIndex, period = 'week') {
  const options = plan.weeks.map((week, index) => {
    const range = `${formatDate(week.startDate, { day: 'numeric', month: 'short' })}–${formatDate(week.endDate)}`;
    return `<option value="${index}" ${period !== 'month' && index === selectedWeekIndex ? 'selected' : ''}>Pekan ${integer(week.number)} · ${range}</option>`;
  }).join('');
  return `<label class="income-week-control"><span>Tampilkan</span><select aria-label="Pilih periode rencana uang masuk" data-filter="incomeWeek"><option value="month" ${period === 'month' ? 'selected' : ''}>Seluruh bulan · ${esc(monthName(plan.month))}</option>${options}</select></label>`;
}

function dashboardIncomePlan(data, month, selectedWeek, period) {
  const plan = buildIncomePlan(data, month);
  const weekIndex = selectedIncomeWeekIndex(plan, month, selectedWeek);
  const description = period === 'month' ? 'Total rencana uang masuk dan rincian customer selama bulan terpilih.' : 'Estimasi pekan terpilih, dirinci berdasarkan customer dan tanggal rencana.';
  return `<section class="income-plan-overview"><div class="income-plan-heading"><div><p class="eyebrow">PERENCANAAN KAS · ${esc(monthName(month))}</p><h2>Rencana uang masuk</h2><p>${description}</p></div><div class="income-plan-actions">${incomeWeekFilter(plan, weekIndex, period)}<button type="button" class="text-button" data-act="navigate" data-tab="tagihan">Rincian tagihan ${icon('chevron', 15)}</button></div></div>${incomePlanCards(plan, weekIndex, period)}${incomePlanWeeks(plan, weekIndex, period)}${incomePlanNotice(plan)}</section>`;
}

function invoiceIncomePlan(data, month, selectedWeek, period) {
  const plan = buildIncomePlan(data, month);
  const weekIndex = selectedIncomeWeekIndex(plan, month, selectedWeek);
  const description = period === 'month' ? `Total rencana uang masuk dan rincian customer dari invoice outstanding selama ${monthName(month)}.` : 'Estimasi pekan terpilih dari seluruh invoice outstanding berdasarkan tanggal jatuh tempo.';
  return `<section class="panel income-plan-panel"><div class="panel-heading"><div><p class="eyebrow">PERENCANAAN KAS</p><h2>Rencana uang masuk · ${esc(monthName(month))}</h2><p>${description}</p></div><div class="income-plan-filters">${incomeWeekFilter(plan, weekIndex, period)}${periodFilter(month)}</div></div>
    ${incomePlanCards(plan, weekIndex, period)}
    ${incomePlanWeeks(plan, weekIndex, period)}
    ${incomePlanNotice(plan)}
  </section>`;
}

function cashCategoryCards(data, month) {
  const cash = data.cashflow_transactions.filter((row) => inMonth(row.transaction_date, month));
  const groups = new Map(CASH_CATEGORIES.map((category) => [category.toLocaleLowerCase('id-ID'), {
    category, incoming: 0, outgoing: 0, incomingCount: 0, outgoingCount: 0,
  }]));

  cash.forEach((row) => {
    const category = normalizeCashflowCategory(row.category) || 'Lainnya';
    const key = category.toLocaleLowerCase('id-ID');
    const group = groups.get(key) || { category, incoming: 0, outgoing: 0, incomingCount: 0, outgoingCount: 0 };
    if (row.kind === 'credit') {
      group.incoming += Number(row.amount || 0);
      group.incomingCount += 1;
    } else {
      group.outgoing += Number(row.amount || 0);
      group.outgoingCount += 1;
    }
    groups.set(key, group);
  });

  const rows = [...groups.values()].flatMap((group) => [
    group.incomingCount ? { category: group.category, kind: 'credit', amount: group.incoming, count: group.incomingCount } : null,
    group.outgoingCount ? { category: group.category, kind: 'debit', amount: group.outgoing, count: group.outgoingCount } : null,
  ].filter(Boolean));
  const icons = (category) => {
    const key = category.toLocaleLowerCase('id-ID');
    if (key.includes('gaji')) return 'users';
    if (key.includes('material') || key.includes('subcon')) return 'package';
    if (key.includes('uang masuk') || key.includes('dana talang')) return 'wallet';
    if (key.includes('listrik')) return 'factory';
    return 'file';
  };
  const tones = ['orange', 'blue', 'violet', 'gold', 'red'];
  const cards = rows.map((row, index) => card(
    row.category,
    money(row.amount),
    icons(row.category),
    row.kind === 'credit' ? 'green' : tones[index % tones.length],
    `${row.kind === 'credit' ? 'Uang masuk' : 'Pengeluaran'} · ${integer(row.count)} transaksi`,
  )).join('');

  return `<section class="cash-breakdown"><div class="cash-breakdown-heading"><p class="eyebrow">TRANSAKSI KAS · ${esc(monthName(month))}</p><h2>Rincian per kategori</h2><p>Setiap kartu menunjukkan kategori dan jenis arus kasnya. Penjualan invoice ditampilkan terpisah di ringkasan utama.</p></div>
    <div class="metric-grid cash-breakdown-grid">${cards || emptyState('Belum ada transaksi kas', `Belum ada transaksi kas pada ${monthName(month)}.`, '', '', 'trend')}</div>
  </section>`;
}

function productionSummary(data, month) {
  const orders = data.customer_orders.filter((row) => inMonth(row.order_date, month));
  const ordered = orders.reduce((sum, row) => sum + Number(row.qty_order || 0), 0);
  const produced = orders.reduce((sum, row) => sum + Number(row.qty_produced || 0), 0);
  const delivered = orders.reduce((sum, row) => sum + Number(row.qty_delivered || 0), 0);
  const percent = ordered ? Math.min(100, delivered / ordered * 100) : 0;
  const late = orders.filter((row) => orderProgress(row)[0] === 'late');
  const missingDue = orders.filter((row) => !row.due_date).length;
  const orderIds = new Set(late.map((row) => row.id));
  const assigned = new Set(data.production_events.filter((row) => orderIds.has(row.customer_order_id) && row.status === 'open').map((row) => row.customer_order_id));
  const unassigned = late.filter((row) => !assigned.has(row.id)).length;
  return { orders, ordered, produced, delivered, percent, late, missingDue, unassigned };
}

function monthlyChart(data, month) {
  if (!month) return emptyState('Pilih periode', 'Pilih satu bulan untuk melihat tren penjualan dan pengeluaran.');
  const [year, number] = month.split('-').map(Number);
  const periods = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(year, number - 6 + index, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  });
  const rows = periods.map((period) => {
    const sales = data.sales_invoices.filter((row) => inMonth(row.invoice_date, period)).reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const cost = data.cashflow_transactions.filter((row) => inMonth(row.transaction_date, period) && row.kind === 'debit').reduce((sum, row) => sum + Number(row.amount || 0), 0);
    return { period, sales, cost };
  });
  const maximum = Math.max(1, ...rows.flatMap((row) => [row.sales, row.cost]));
  if (!rows.some((row) => row.sales || row.cost)) return emptyState('Belum ada pergerakan kas', 'Impor invoice atau transaksi kas untuk mulai melihat pola bulanan.', 'open-import', 'Impor data', 'chart');
  return `<div class="trend-chart" role="img" aria-label="Tren nilai invoice dan debit kas selama enam bulan">
    ${rows.map((row) => `<div class="trend-column"><div class="trend-bars"><span class="trend-bar sales-bar" title="Invoice ${money(row.sales)}" style="height:${Math.max(row.sales ? 4 : 0, row.sales / maximum * 100)}%"></span><span class="trend-bar cost-bar" title="Debit ${money(row.cost)}" style="height:${Math.max(row.cost ? 4 : 0, row.cost / maximum * 100)}%"></span></div><small>${esc(new Intl.DateTimeFormat('id-ID', { month: 'short' }).format(new Date(`${row.period}-01T12:00:00`)))}</small></div>`).join('')}
  </div><div class="chart-legend"><span><i class="legend-dot sales-dot"></i>Invoice</span><span><i class="legend-dot cost-dot"></i>Debit kas</span></div>`;
}

function causeChart(data, month) {
  const events = data.production_events.filter((row) => row.status === 'open' && inMonth(row.event_date, month));
  const counts = CAUSES.map(([key, label]) => ({ key, label, count: events.filter((row) => row.cause_category === key).length }));
  const max = Math.max(1, ...counts.map((row) => row.count));
  if (!events.length) return emptyState('Belum ada kendala tercatat', 'Catat penyebab pada PO yang tertahan agar laporan dapat membedakan administrasi, material, dan produksi.', 'new-production', 'Catat PO customer', 'alert');
  return `<div class="cause-list">${counts.filter((row) => row.count).sort((a, b) => b.count - a.count).map((row) => `
    <div class="cause-row"><div><span>${esc(row.label)}</span><b>${row.count}</b></div><div class="cause-track"><i style="width:${row.count / max * 100}%"></i></div></div>`).join('')}</div>
    <p class="subtle-note">Kategori mengikuti kendala yang dicatat pengguna; jumlah selisih saja tidak digunakan untuk menebak penyebab.</p>`;
}

function dashboard(data, state) {
  const month = state.month;
  const [year, selectedMonth] = month.split('-').map(Number);
  const monthPills = `<div class="month-strip"><span class="month-year"><button type="button" aria-label="Tahun sebelumnya" data-act="change-year" data-delta="-1">${icon('chevron', 14)}</button><b>${year}</b><button type="button" aria-label="Tahun berikutnya" data-act="change-year" data-delta="1">${icon('chevron', 14)}</button></span><div class="month-pills">${['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'].map((label, index) => `<button type="button" class="month-pill ${index + 1 === selectedMonth ? 'active' : ''}" aria-pressed="${index + 1 === selectedMonth}" data-act="select-month" data-month="${year}-${String(index + 1).padStart(2, '0')}">${label}</button>`).join('')}</div></div>`;
  const perf = productionSummary(data, month);
  const invoices = data.sales_invoices.filter((row) => statusForInvoice(row)[0] !== 'paid').sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999')).slice(0, 5);
  const adminMissing = perf.orders.filter((row) => !row.customer || !row.po_number || !row.item || !row.due_date).length;
  const balance = Number(data.company_settings[0]?.opening_balance || 0) + data.cashflow_transactions.filter((row) => !data.company_settings[0]?.opening_balance_date || row.transaction_date >= data.company_settings[0].opening_balance_date).reduce((sum, row) => sum + (row.kind === 'credit' ? 1 : -1) * Number(row.amount || 0), 0);
  return `${pageHead('RINGKASAN · ' + monthName(month), 'Kinerja dalam satu pandangan', 'Lihat arus uang, posisi invoice, serta selisih pesanan dengan hasil kirim. Angka mengikuti data yang sudah dicatat.', actionButton('Impor data', 'open-import', '', 'upload', 'secondary'))}${monthPills}
    <div class="metric-grid">${metricCards(data, month)}</div>
    ${dashboardIncomePlan(data, month, state.incomeWeek, state.incomePlanPeriod)}
    ${cashCategoryCards(data, month)}
    <section class="focus-grid">
      <article class="panel production-focus"><div class="panel-heading"><div><p class="eyebrow">PESANAN CUSTOMER</p><h2>Realisasi kirim</h2><p>Jumlah barang yang dikirim dibanding jumlah yang dipesan.</p></div><span class="focus-icon">${icon('factory', 22)}</span></div>
        <div class="delivery-line"><strong>${integer(perf.delivered)}</strong><span>dari ${integer(perf.ordered)} unit</span></div>
        <div class="progress-track"><i style="width:${perf.percent}%"></i></div><div class="progress-meta"><span>${perf.percent.toFixed(1).replace('.', ',')}% terealisasi</span><span>${integer(Math.max(perf.ordered - perf.delivered, 0))} unit tersisa</span></div>
        <div class="mini-stats">${statStrip('Diproduksi', integer(perf.produced))}${statStrip('Lewat tanggal janji', integer(perf.late.length))}${statStrip('Tanggal janji kosong', integer(perf.missingDue))}</div>
        ${perf.unassigned ? `<div class="notice notice-warn">${icon('alert', 16)}<span>${perf.unassigned} PO lewat tanggal janji belum memiliki kendala tercatat.</span></div>` : ''}
      </article>
      <article class="panel trend-panel"><div class="panel-heading"><div><p class="eyebrow">ARUS BULANAN</p><h2>Invoice & pengeluaran</h2><p>Nilai invoice dan debit kas dalam enam bulan terakhir.</p></div>${icon('chart', 21)}</div>${monthlyChart(data, month)}</article>
    </section>
    <section class="detail-grid">
      <article class="panel"><div class="panel-heading"><div><p class="eyebrow">AKAR KENDALA</p><h2>Kendala yang tercatat</h2><p>Hitung kendala terbuka berdasarkan kategori.</p></div>${icon('alert', 20)}</div>${causeChart(data, month)}</article>
      <article class="panel"><div class="panel-heading"><div><p class="eyebrow">KELENGKAPAN DATA</p><h2>Administrasi PO</h2><p>Kolom yang perlu dilengkapi sebelum keterlambatan bisa dinilai.</p></div>${icon('file', 20)}</div>
        <div class="admin-score"><strong>${perf.orders.length ? Math.round((perf.orders.length - adminMissing) / perf.orders.length * 100) : 0}%</strong><span>PO lengkap untuk penilaian</span></div>
        <div class="admin-checks"><div><span>${icon('check', 15)} Nomor PO, customer & barang</span><b>${integer(perf.orders.filter((row) => row.po_number && row.customer && row.item).length)} / ${integer(perf.orders.length)}</b></div><div><span>${icon('clock', 15)} Tanggal janji kirim</span><b>${integer(perf.orders.filter((row) => row.due_date).length)} / ${integer(perf.orders.length)}</b></div></div>
        <p class="subtle-note">Data sumber tidak selalu memiliki tanggal janji. PO tanpa tanggal janji tidak ditandai terlambat.</p>
      </article>
    </section>
    <section class="panel"><div class="panel-heading"><div><p class="eyebrow">PIUTANG CUSTOMER</p><h2>Invoice yang masih terbuka</h2></div><div class="heading-actions"><button class="text-button" type="button" data-act="navigate" data-tab="tagihan">Lihat semua ${icon('chevron', 15)}</button><button class="button secondary" type="button" data-act="export" data-kind="dashboard-invoices">${icon('download', 16)}<span>Export CSV</span></button></div></div>
      ${invoices.length ? tableWrap(`<table><thead><tr><th>Customer</th><th>No. invoice</th><th>Jatuh tempo</th><th>Sisa</th><th>Status</th></tr></thead><tbody>${invoices.map((row) => { const [key, label] = statusForInvoice(row); return `<tr><td>${esc(row.customer)}</td><td class="mono">${esc(row.invoice_number)}</td><td>${formatDate(row.due_date)}</td><td class="numeric">${money(row.outstanding_amount ?? Math.max(row.amount - (row.paid_amount || 0), 0))}</td><td><span class="status status-${key}">${esc(label)}</span></td></tr>`; }).join('')}</tbody></table>`) : emptyState('Belum ada invoice', 'Catat invoice atau impor rekap outstanding agar daftar piutang muncul.', 'new-invoice', 'Tambah invoice', 'file')}
    </section><div class="balance-ribbon"><span>${icon('wallet', 18)} Saldo kas berjalan</span><strong>${money(balance)}</strong><small>Berdasarkan saldo awal dan transaksi setelah tanggal saldo awal.</small></div>`;
}

function cashflow(data, state) {
  const month = state.month;
  const all = [...data.cashflow_transactions].sort((a, b) => (a.transaction_date || '').localeCompare(b.transaction_date || ''));
  const settings = data.company_settings[0] || {};
  let running = Number(settings.opening_balance || 0);
  const balanceMap = new Map();
  for (const row of all) {
    if (!settings.opening_balance_date || row.transaction_date >= settings.opening_balance_date) running += (row.kind === 'credit' ? 1 : -1) * Number(row.amount || 0);
    balanceMap.set(row.id, running);
  }
  const selectedCategory = normalizeCashflowCategory(state.category);
  const filtered = all.filter((row) => inMonth(row.transaction_date, month) && (!selectedCategory || normalizeCashflowCategory(row.category) === selectedCategory) && (!state.search || `${normalizeCashflowCategory(row.category)} ${row.requester} ${row.description}`.toLowerCase().includes(state.search.toLowerCase())));
  const summaryTransactions = all.filter((row) => inMonth(row.transaction_date, month) && (!state.search || `${normalizeCashflowCategory(row.category)} ${row.requester} ${row.description}`.toLowerCase().includes(state.search.toLowerCase())));
  const credit = filtered.filter((row) => row.kind === 'credit').reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const debit = filtered.filter((row) => row.kind === 'debit').reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const categories = [...new Set([...CASH_CATEGORIES, ...data.cashflow_transactions.map((row) => normalizeCashflowCategory(row.category))])].filter(Boolean);
  const categoryTotals = new Map();
  for (const row of summaryTransactions) {
    const category = normalizeCashflowCategory(row.category) || 'Lainnya';
    const totals = categoryTotals.get(category) || { category, credit: 0, debit: 0 };
    totals[row.kind === 'credit' ? 'credit' : 'debit'] += Number(row.amount || 0);
    categoryTotals.set(category, totals);
  }
  const categorySummary = [...categoryTotals.values()].filter((row) => row.credit + row.debit > 0).sort((a, b) => (b.credit + b.debit) - (a.credit + a.debit));
  const summaryCredit = summaryTransactions.filter((row) => row.kind === 'credit').reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const summaryDebit = summaryTransactions.filter((row) => row.kind === 'debit').reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const categoryPills = `<article class="cash-category-card cash-category-total cash-category-expense"><span class="cash-category-label">TOTAL UANG KELUAR</span><strong>${money(summaryDebit)}</strong><small>${integer(summaryTransactions.filter((row) => row.kind === 'debit').length)} transaksi pada periode ini</small></article><article class="cash-category-card cash-category-total cash-category-income"><span class="cash-category-label">TOTAL UANG MASUK</span><strong>${money(summaryCredit)}</strong><small>${integer(summaryTransactions.filter((row) => row.kind === 'credit').length)} transaksi pada periode ini</small></article>${categorySummary.map(({ category, credit: incoming, debit: outgoing }, index) => `<button type="button" class="cash-category-card ${selectedCategory === category ? 'selected' : ''}" data-act="filter-category" data-category="${esc(category)}"><span class="cash-category-label cash-tone-${index % 8}">${esc(category)}</span><span class="cash-category-values">${incoming > 0 ? `<span><small>Uang masuk</small><strong>${money(incoming)}</strong></span>` : ''}${outgoing > 0 ? `<span><small>Uang keluar</small><strong>${money(outgoing)}</strong></span>` : ''}</span></button>`).join('')}`;
  const groups = new Map();
  filtered.forEach((row) => { const key = String(row.transaction_date || '').slice(0, 7) || 'tanpa tanggal'; groups.set(key, [...(groups.get(key) || []), row]); });
  const tableRows = [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([period, entries]) => {
    const periodDebit = entries.filter((row) => row.kind === 'debit').reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const rows = [...entries].sort((a, b) => (a.transaction_date || '').localeCompare(b.transaction_date || '')).map((row) => `<tr data-row-id="${row.id}"><td>${formatDate(row.transaction_date)}</td><td><span class="tag">${esc(normalizeCashflowCategory(row.category))}</span></td><td>${esc(row.requester || '—')}</td><td>${esc(row.description || '—')}</td><td class="numeric ${row.kind === 'debit' ? 'debit' : ''}">${row.kind === 'debit' ? money(row.amount) : '—'}</td><td class="numeric credit">${row.kind === 'credit' ? money(row.amount) : '—'}</td><td class="numeric">${money(balanceMap.get(row.id))}</td><td class="row-actions">${smallButton('Edit transaksi', 'edit', `data-table="cashflow_transactions" data-id="${row.id}"`)}${smallButton('Hapus transaksi', 'delete', `data-table="cashflow_transactions" data-id="${row.id}"`, 'trash', 'danger-icon')}</td></tr>`).join('');
    return `${rows}<tr class="total-row"><td colspan="4">Total pengeluaran ${esc(period === 'tanpa tanggal' ? '' : monthName(period))}</td><td class="numeric">${money(periodDebit)}</td><td colspan="3"></td></tr>`;
  }).join('');
  const endBalance = Number(settings.opening_balance || 0) + all.filter((row) => !settings.opening_balance_date || row.transaction_date >= settings.opening_balance_date).reduce((sum, row) => sum + (row.kind === 'credit' ? 1 : -1) * Number(row.amount || 0), 0);
  return `${pageHead('KEUANGAN', 'Cashflow', 'Lacak setiap rupiah masuk dan keluar, kategori biaya, serta saldo berjalan.', actionButton('Tambah transaksi', 'new-cashflow', '', 'plus'))}
    <section class="opening-card"><div><p class="eyebrow">SALDO AWAL</p><h2>${money(settings.opening_balance || 0)}</h2><p>Basis saldo dari ${formatDate(settings.opening_balance_date)}</p></div>${actionButton('Atur saldo awal', 'edit-opening', '', 'edit', 'secondary')}</section>
    <div class="toolbar cashflow-period">${periodFilter(month)}</div>
    <div class="summary-grid">${statStrip('Saldo berjalan', money(endBalance))}${statStrip('Uang masuk', money(credit))}${statStrip('Uang keluar', money(debit))}${statStrip('Transaksi periode ini', integer(filtered.length))}</div>
    <section class="panel"><div class="panel-heading"><div><p class="eyebrow">KATEGORI</p><h2>Ringkas berdasarkan kategori</h2><p>Uang masuk dan keluar per kategori · ${esc(monthName(month))}</p></div>${icon('filter', 20)}</div><div class="cash-category-grid">${categoryPills}</div></section>
    <section class="panel"><div class="panel-heading"><div><p class="eyebrow">BUKU KAS</p><h2>Rincian transaksi</h2></div><div class="heading-actions">${actionButton('Export Excel', 'export', 'data-kind="cashflow" data-format="xlsx"', 'download')}${actionButton('Export CSV', 'export', 'data-kind="cashflow" data-format="csv"', 'download', 'secondary')}</div></div>
      <div class="toolbar"><label class="search-field">${icon('search', 17)}<input aria-label="Cari transaksi" data-filter="search" value="${esc(state.search)}" placeholder="Cari pengajuan atau keterangan"></label><select class="select-compact" data-filter="cashCategory"><option value="">Semua kategori</option>${categories.map((category) => `<option value="${esc(category)}" ${category === state.category ? 'selected' : ''}>${esc(category)}</option>`).join('')}</select></div>
      ${filtered.length ? tableWrap(`<table><thead><tr><th>Tanggal</th><th>Kategori</th><th>Pengaju</th><th>Keterangan</th><th class="numeric">Debit</th><th class="numeric">Kredit</th><th class="numeric">Saldo</th><th class="actions-heading">Aksi</th></tr></thead><tbody>${tableRows}</tbody></table>`) : emptyState('Belum ada transaksi', 'Tambahkan transaksi pertama atau impor mutasi rekening BRI.', 'new-cashflow', 'Tambah transaksi', 'wallet')}
    </section>`;
}

function supplierReceivables(data) {
  const groups = new Map();
  const supplierKey = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
  (data.supplier_ledger_entries || []).forEach((row) => {
    const key = supplierKey(row.supplier);
    if (!key) return;
    const group = groups.get(key) || { name: String(row.supplier).trim().replace(/\s+/g, ' '), rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  });
  (data.supplier_debt_adjustments || []).forEach((row) => {
    const key = supplierKey(row.supplier);
    if (!key) return;
    const group = groups.get(key) || { name: String(row.supplier).trim().replace(/\s+/g, ' '), rows: [] };
    group.rows.push({ ...row, entry_type: 'adjustment' });
    groups.set(key, group);
  });
  return [...groups.values()].map((group) => {
    const rows = group.rows.sort((a, b) => (a.entry_date || '').localeCompare(b.entry_date || '')
      || (a.created_at || '').localeCompare(b.created_at || '')
      || String(a.id || '').localeCompare(String(b.id || '')));
    const billed = rows.filter((row) => row.entry_type === 'bill' || row.entry_type === 'adjustment').reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const paid = rows.filter((row) => row.entry_type === 'payment').reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const billsById = new Map(rows.filter((row) => row.entry_type === 'bill').map((row) => [row.id, row]));
    return { name: group.name, rows, billsById, billed, paid, balance: Math.max(billed - paid, 0) };
  });
}

function payables(data, state) {
  const groups = supplierReceivables(data);
  const open = groups.filter((row) => row.balance > 0);
  const openTotal = open.reduce((sum, row) => sum + row.balance, 0);
  const supplierCards = groups.sort((a, b) => a.name.localeCompare(b.name, 'id')).map((supplier) => {
    const expanded = state.expandedSuppliers.has(supplier.name);
    const invoiceCount = supplier.rows.filter((row) => row.entry_type === 'bill').length;
    const paidProgress = supplier.billed > 0 ? Math.min(Math.max((supplier.paid / supplier.billed) * 100, 0), 100) : 0;
    const paidPercent = Math.round(paidProgress);
    let balance = 0;
    const details = supplier.rows.map((row) => {
      balance += row.entry_type === 'bill' || row.entry_type === 'adjustment' ? Number(row.amount || 0) : -Number(row.amount || 0);
      const billAmount = row.entry_type === 'bill' || row.entry_type === 'adjustment' ? money(row.amount) : '—';
      const paymentAmount = row.entry_type === 'payment' ? money(row.amount) : '—';
      const description = row.description || (row.entry_type === 'bill' ? 'Tagihan baru' : row.entry_type === 'adjustment' ? 'Koreksi total hutang' : 'Pembayaran');
      const linkedBill = row.entry_type === 'payment' && row.linked_bill_id ? supplier.billsById.get(row.linked_bill_id) : null;
      const linkedLabel = linkedBill
        ? `<small class="supplier-payment-link">Untuk tagihan ${formatDate(linkedBill.entry_date, { day: '2-digit', month: '2-digit', year: 'numeric' })} · ${esc(linkedBill.description || 'Tanpa keterangan')} · ${money(linkedBill.amount)}</small>`
        : row.entry_type === 'payment' ? '<small class="supplier-payment-link supplier-payment-unlinked">Pembayaran belum ditautkan ke tagihan tertentu.</small>' : '';
      const sourceLabel = row.cashflow_transaction_id ? '<small class="supplier-payment-link">Sumber pembayaran: Cashflow</small>' : '';
      const actions = row.entry_type === 'adjustment'
        ? '<span class="supplier-payment-source">Koreksi total hutang</span>'
        : row.cashflow_transaction_id
        ? '<span class="supplier-payment-source">Kelola dari Cashflow</span>'
        : `${smallButton('Edit tagihan atau pembayaran', 'edit', `data-table="supplier_ledger_entries" data-id="${row.id}"`)}${smallButton('Hapus catatan', 'delete', `data-table="supplier_ledger_entries" data-id="${row.id}"`, 'trash', 'danger-icon')}`;
      return `<tr><td>${formatDate(row.entry_date, { day: '2-digit', month: '2-digit', year: 'numeric' })}</td><td><span>${esc(description)}</span>${linkedLabel}${sourceLabel}</td><td class="numeric">${billAmount}</td><td class="numeric">${paymentAmount}</td><td class="numeric">${money(Math.max(balance, 0))}</td><td class="row-actions">${actions}</td></tr>`;
    }).join('');
    const paymentAction = supplier.balance > 0
      ? actionButton('Bayar', 'new-supplier-payment', `data-supplier="${esc(supplier.name)}"`, 'wallet', 'secondary')
      : '<span class="supplier-paid-badge">Lunas</span>';
    return `<article class="supplier-card"><div class="supplier-card-head"><div><span class="eyebrow">SUPPLIER</span><h3>${esc(supplier.name)}</h3></div></div><div class="supplier-contract-values"><div class="supplier-contract-value"><small>Nilai hutang</small><strong>${money(supplier.billed)}</strong></div><div class="supplier-contract-value"><small>Sudah dibayar</small><strong>${money(supplier.paid)}</strong></div><div class="supplier-contract-value outstanding"><small>Sisa hutang</small><strong>${money(supplier.balance)}</strong></div></div><div class="supplier-contract-progress" role="img" aria-label="${paidPercent}% sudah dibayar dari nilai hutang"><i style="width:${paidProgress}%"></i></div><div class="supplier-card-meta"><span>${paidPercent}% dari nilai hutang</span><span>${integer(invoiceCount)} invoice ditampilkan</span></div><div class="supplier-card-actions">${paymentAction}${smallButton('Edit total hutang', 'edit-supplier-debt-total', `data-supplier="${esc(supplier.name)}"`)}<button type="button" class="text-button supplier-history-button" aria-expanded="${expanded}" data-act="toggle-supplier" data-supplier="${esc(supplier.name)}">${expanded ? 'Tutup riwayat' : 'Riwayat invoice'} <span class="supplier-history-arrow" aria-hidden="true">${expanded ? '↑' : '↘'}</span></button></div>${expanded ? tableWrap(`<table><thead><tr><th>Tanggal</th><th>Keterangan</th><th class="numeric">Tagihan / koreksi</th><th class="numeric">Bayar</th><th class="numeric">Sisa</th><th class="actions-heading">Aksi</th></tr></thead><tbody>${details}</tbody></table>`) : ''}</article>`;
  }).join('');
  return `${pageHead('KEUANGAN', 'Hutang supplier', 'Catat tagihan, pembayaran, dan koreksi total hutang supplier.', `${actionButton('Export Excel', 'export', 'data-kind="supplier-ledger" data-format="xlsx"', 'download')}${actionButton('Export CSV', 'export', 'data-kind="supplier-ledger" data-format="csv"', 'download', 'secondary')}${actionButton('Tagihan baru', 'new-supplier-bill', '', 'plus')}`)}
    <div class="summary-grid">${statStrip('Total hutang outstanding', money(openTotal))}${statStrip('Jumlah supplier aktif', integer(open.length))}${statStrip('Supplier sudah lunas', integer(groups.filter((row) => row.billed > 0 && row.balance === 0).length))}</div>
    <div class="supplier-list">${supplierCards || emptyState('Belum ada catatan supplier', 'Tambahkan tagihan pertama untuk mulai mencatat hutang dan pembayaran supplier.', 'new-supplier-bill', 'Tagihan baru', 'package')}</div>`;
}

function invoices(data, state) {
  const months = [...new Set(data.sales_invoices.map((row) => String(row.invoice_date || '').slice(0, 7)).filter((month) => /^\d{4}-\d{2}$/.test(month)))].sort((a, b) => b.localeCompare(a));
  const monthRows = data.sales_invoices.filter((row) => inMonth(row.invoice_date, state.invoiceMonth));
  const rows = monthRows.filter((row) => (!state.invoiceStatus || statusForInvoice(row)[0] === state.invoiceStatus) && (!state.search || `${row.customer} ${row.invoice_number} ${row.po_number}`.toLowerCase().includes(state.search.toLowerCase())))
    .sort((a, b) => (a.customer || '').localeCompare(b.customer || '', 'id-ID', { sensitivity: 'base' }) || (a.invoice_date || '').localeCompare(b.invoice_date || '') || (a.invoice_number || '').localeCompare(b.invoice_number || '', 'id-ID'));
  const balanceOf = (row) => Number(row.outstanding_amount ?? Math.max(Number(row.amount || 0) - Number(row.paid_amount || 0), 0));
  const balance = monthRows.reduce((sum, row) => sum + balanceOf(row), 0);
  const customerGroups = [];
  rows.forEach((row) => {
    const customer = String(row.customer || '').trim() || 'Customer belum dicatat';
    const key = customer.toLocaleLowerCase('id-ID');
    let group = customerGroups.at(-1);
    if (!group || group.key !== key) {
      group = { key, customer, rows: [] };
      customerGroups.push(group);
    }
    group.rows.push(row);
  });
  const table = customerGroups.map((group) => {
    const invoiceRows = group.rows.map((row) => {
      const [key, label] = statusForInvoice(row);
      const amount = balanceOf(row);
      return `<tr class="invoice-${key}" data-row-id="${row.id}"><td>${formatDate(row.invoice_date)}</td><td>${formatDate(row.due_date)}</td><td>${formatDate(row.paid_date)}</td><td class="mono">${esc(row.invoice_number)}</td><td class="mono">${esc(row.po_number || '—')}</td><td class="numeric">${money(row.amount)}</td><td class="numeric">${money(amount)}</td><td><button class="status status-${key} status-button" type="button" data-act="toggle-invoice" data-id="${row.id}" title="Klik untuk mengubah status">${key === 'paid' ? icon('check', 13) : key === 'late' ? icon('alert', 13) : icon('clock', 13)}${esc(label)}</button></td><td class="row-actions">${smallButton('Edit invoice', 'edit', `data-table="sales_invoices" data-id="${row.id}"`)}${smallButton('Hapus invoice', 'delete', `data-table="sales_invoices" data-id="${row.id}"`, 'trash', 'danger-icon')}</td></tr>`;
    }).join('');
    const paid = group.rows.reduce((sum, row) => sum + (statusForInvoice(row)[0] === 'paid' ? Number(row.amount || 0) : 0), 0);
    const outstanding = group.rows.reduce((sum, row) => sum + balanceOf(row), 0);
    const total = group.rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const totals = `<tr class="invoice-customer-total"><td colspan="5">Total tagihan lunas</td><td class="numeric">${money(paid)}</td><td colspan="3"></td></tr><tr class="invoice-customer-total"><td colspan="6">Total belum bayar / jatuh tempo</td><td class="numeric">${money(outstanding)}</td><td colspan="2"></td></tr><tr class="invoice-customer-total invoice-customer-grand-total"><td colspan="5">Total keseluruhan</td><td class="numeric">${money(total)}</td><td class="numeric">${money(outstanding)}</td><td colspan="2"></td></tr>`;
    return `<tr class="invoice-customer-heading"><td colspan="9">${esc(group.customer)}</td></tr>${invoiceRows}${totals}`;
  }).join('');
  return `${pageHead('KEUANGAN', 'Tagihan customer', 'Pantau tanggal jatuh tempo dan pembayaran invoice tanpa mencampur nilai tagihan dengan kas masuk.', actionButton('Invoice baru', 'new-invoice', '', 'plus'))}
    ${invoiceIncomePlan(data, state.month, state.incomeWeek, state.incomePlanPeriod)}
    <div class="summary-grid">${statStrip('Total penjualan', money(monthRows.reduce((sum, row) => sum + Number(row.amount || 0), 0)), monthName(state.invoiceMonth))}${statStrip('Total OS', money(balance), monthName(state.invoiceMonth))}${statStrip('Terlambat', integer(monthRows.filter((row) => statusForInvoice(row)[0] === 'late').length))}${statStrip('Invoice', integer(monthRows.length))}</div>
    <section class="panel"><div class="toolbar"><label class="search-field">${icon('search', 17)}<input aria-label="Cari invoice" data-filter="search" value="${esc(state.search)}" placeholder="Cari customer, PO, atau invoice"></label><select class="select-compact" aria-label="Filter bulan invoice" data-filter="invoiceMonth"><option value="">Semua bulan</option>${months.map((month) => `<option value="${esc(month)}" ${state.invoiceMonth === month ? 'selected' : ''}>${esc(monthName(month))}</option>`).join('')}</select><select class="select-compact" data-filter="invoiceStatus"><option value="">Semua status</option><option value="open" ${state.invoiceStatus === 'open' ? 'selected' : ''}>Belum dibayar</option><option value="late" ${state.invoiceStatus === 'late' ? 'selected' : ''}>Jatuh tempo</option><option value="partial" ${state.invoiceStatus === 'partial' ? 'selected' : ''}>Sebagian dibayar</option><option value="paid" ${state.invoiceStatus === 'paid' ? 'selected' : ''}>Lunas</option></select><div class="heading-actions">${actionButton('Export Excel', 'export', 'data-kind="invoices" data-format="xlsx"', 'download')}${actionButton('Export CSV', 'export', 'data-kind="invoices" data-format="csv"', 'download', 'secondary')}</div></div>
      ${rows.length ? tableWrap(`<table><thead><tr><th>Tanggal invoice</th><th>Jatuh tempo</th><th>Tanggal pelunasan</th><th>No. invoice</th><th>No. PO</th><th>Nilai</th><th>Sisa</th><th>Status</th><th class="actions-heading">Aksi</th></tr></thead><tbody>${table}</tbody></table>`) : emptyState('Belum ada invoice', 'Tambahkan tagihan customer atau impor workbook OS CARTON BOX.', 'new-invoice', 'Tambah invoice', 'file')}
    </section>`;
}

function customerOrders(data, state) {
  const orders = filterOrders(data.customer_orders, state.customerOrderMonth, state.search, customerOrderFields);
  const totalPrice = orders.reduce((sum, row) => sum + customerOrderFinancials(row).totalPrice, 0);
  const totalAmount = orders.reduce((sum, row) => sum + customerOrderFinancials(row).amount, 0);
  const poCount = new Set(orders.map((row) => String(row.po_number || '').trim()).filter(Boolean)).size;
  const customerGroups = groupOrdersByCustomer(orders);
  const customerCount = customerGroups.filter((group) => group.rows.some((row) => String(row.customer || '').trim())).length;
  const lines = customerGroups.map((group) => {
    const totals = group.rows.reduce((sum, row) => {
      const values = customerOrderFinancials(row);
      for (const key of ['qtyOrder', 'qtyDelta', 'amount', 'tax', 'totalPrice']) sum[key] += values[key];
      return sum;
    }, { qtyOrder: 0, qtyDelta: 0, amount: 0, tax: 0, totalPrice: 0 });
    const rows = group.rows.map((row) => {
      const values = customerOrderFinancials(row);
      const deltaLabel = values.qtyDelta === 0 ? 'Sesuai' : values.qtyDelta < 0 ? 'Kurang kirim' : 'Lebih kirim';
      const deltaTone = values.qtyDelta === 0 ? 'paid' : values.qtyDelta < 0 ? 'late' : 'partial';
      return `<tr data-row-id="${row.id}"><td>${formatDate(row.order_date)}</td><td class="mono">${esc(row.po_number || '—')}</td><td>${esc(row.customer || '—')}</td><td><span class="tag">${esc(row.spm_skg || '—')}</span></td><td class="numeric">${integer(values.qtyOrder)}</td><td class="numeric"><span class="status status-${deltaTone}">${integer(values.qtyDelta)}</span><small class="table-sub">${deltaLabel}</small></td><td class="numeric">${money(values.unitPrice)}</td><td class="numeric">${money(values.amount)}</td><td class="numeric">${money(values.tax)}</td><td class="numeric">${money(values.totalPrice)}</td><td>${esc(row.size || '—')}</td><td>${esc(row.item || '—')}</td><td class="row-actions">${smallButton('Edit PO customer', 'edit', `data-table="customer_orders" data-id="${row.id}"`)}${smallButton('Hapus PO customer', 'delete', `data-table="customer_orders" data-id="${row.id}"`, 'trash', 'danger-icon')}</td></tr>`;
    }).join('');
    return `<tr class="invoice-customer-heading"><td colspan="13">${esc(group.name)}</td></tr>${rows}<tr class="invoice-customer-total invoice-customer-grand-total"><td colspan="4">Total PO customer</td><td class="numeric">${integer(totals.qtyOrder)}</td><td class="numeric">${integer(totals.qtyDelta)}</td><td></td><td class="numeric">${money(totals.amount)}</td><td class="numeric">${money(totals.tax)}</td><td class="numeric">${money(totals.totalPrice)}</td><td colspan="3"></td></tr>`;
  }).join('');
  return `${pageHead('PESANAN CUSTOMER', 'PO Customer', 'Seluruh data PO customer. Total harga dan total price dihitung otomatis; realisasi kirim dan produksi dicatat terpisah.', `${actionButton('Performa produksi', 'navigate', 'data-tab="produksi"', 'factory', 'secondary')}${actionButton('Tambah PO', 'new-customer-order', '', 'plus')}`)}
    <div class="summary-grid">${statStrip('Nilai total PO', money(totalPrice), `${integer(poCount)} nomor PO`)}${statStrip('Total harga sebelum PPN', money(totalAmount))}${statStrip('Baris item PO', integer(orders.length))}${statStrip('Customer', integer(customerCount))}</div>
    <section class="panel"><div class="toolbar"><label class="search-field">${icon('search', 17)}<input aria-label="Cari PO customer" data-filter="search" value="${esc(state.search)}" placeholder="Cari nomor PO, customer, atau item"></label>${orderMonthFilter(data.customer_orders, state.customerOrderMonth, 'customerOrderMonth', 'Filter bulan PO customer')}</div>
      ${orders.length ? tableWrap(`<table class="customer-order-table"><thead><tr><th>TGL</th><th>NO PO</th><th>CUSTOMER</th><th>SPM/SKG</th><th class="numeric">QTY PO</th><th class="numeric">CLOSE/KURANG KIRIM</th><th class="numeric">PRICE</th><th class="numeric">TOTAL HARGA</th><th class="numeric">PPN</th><th class="numeric">TOTAL PRICE</th><th>SIZE</th><th>ITEM</th><th class="actions-heading">Aksi</th></tr></thead><tbody>${lines}</tbody></table>`) : emptyState('Belum ada PO customer', 'Tambahkan PO customer baru atau impor data PO customer.', 'new-customer-order', 'Tambah PO', 'package')}
    </section>`;
}

function production(data, state) {
  const orders = filterOrders(data.customer_orders, state.productionMonth, state.search, productionOrderFields).sort((a, b) => (b.order_date || '').localeCompare(a.order_date || ''));
  const currentIds = new Set(orders.map((row) => row.id));
  const events = data.production_events.filter((row) => currentIds.has(row.customer_order_id)).sort((a, b) => (b.event_date || '').localeCompare(a.event_date || ''));
  const ordered = orders.reduce((sum, row) => sum + Number(row.qty_order || 0), 0);
  const delivered = orders.reduce((sum, row) => sum + Number(row.qty_delivered || 0), 0);
  const overdue = orders.filter((row) => orderProgress(row)[0] === 'late').length;
  const lines = orders.map((row) => {
    const [key, label] = orderProgress(row);
    const progress = row.qty_order ? Math.min(100, Number(row.qty_delivered || 0) / Number(row.qty_order) * 100) : 0;
    const values = customerOrderFinancials(row);
    const reasons = data.production_events.filter((event) => event.customer_order_id === row.id && event.status === 'open');
    return `<tr class="production-${key}" data-row-id="${row.id}"><td>${formatDate(row.order_date)}</td><td>${formatDate(row.due_date)}</td><td class="mono">${esc(row.po_number || '—')}</td><td>${esc(row.customer || '—')}</td><td><span class="tag">${esc(row.spm_skg || '—')}</span></td><td>${esc(row.item || '—')}<small class="table-sub">${esc(row.size || '')}</small></td><td class="numeric">${integer(values.qtyOrder)}</td><td class="numeric">${integer(row.qty_produced)}</td><td class="numeric">${integer(values.qtyDelivered)}</td><td class="numeric"><span class="status status-${values.qtyDelta === 0 ? 'paid' : values.qtyDelta < 0 ? 'late' : 'partial'}">${integer(values.qtyDelta)}</span></td><td class="numeric">${money(values.realizedAmount)}</td><td class="numeric">${money(values.realizedTax)}</td><td class="numeric">${money(values.realizedTotal)}</td><td class="numeric">${money(values.salesShortfall)}</td><td>${esc(row.size_sheet || '—')}</td><td>${esc(row.floot || '—')}</td><td>${esc(row.score || '—')}</td><td>${esc(row.height || '—')}</td><td>${esc(row.score_secondary || '—')}</td><td><div class="table-progress"><i style="width:${progress}%"></i></div><small>${progress.toFixed(0)}%</small></td><td><span class="status status-${key}">${esc(label)}</span>${reasons.length ? `<small class="table-sub">${reasons.length} kendala aktif</small>` : ''}</td><td class="row-actions">${smallButton('Catat kendala', 'new-event', `data-order="${row.id}"`, 'alert')}${smallButton('Update realisasi', 'edit-quantities', `data-id="${row.id}"`)}${smallButton('Edit PO', 'edit', `data-table="customer_orders" data-id="${row.id}"`)}${smallButton('Hapus PO', 'delete', `data-table="customer_orders" data-id="${row.id}"`, 'trash', 'danger-icon')}</td></tr>`;
  }).join('');
  const eventRows = events.map((row) => {
    const order = data.customer_orders.find((item) => item.id === row.customer_order_id);
    const cause = CAUSES.find(([key]) => key === row.cause_category)?.[1] || row.cause_category;
    return `<tr><td>${formatDate(row.event_date)}</td><td>${esc(order?.po_number || '—')} · ${esc(order?.customer || 'PO dihapus')}</td><td><span class="tag">${esc(cause)}</span></td><td>${esc(row.cause_detail)}</td><td class="numeric">${integer(row.affected_qty)}</td><td><button class="status status-${row.status === 'open' ? 'late' : 'paid'} status-button" type="button" data-act="toggle-event" data-id="${row.id}">${row.status === 'open' ? 'Terbuka' : 'Selesai'}</button></td><td class="row-actions">${smallButton('Edit kendala', 'edit', `data-table="production_events" data-id="${row.id}"`)}${smallButton('Hapus kendala', 'delete', `data-table="production_events" data-id="${row.id}"`, 'trash', 'danger-icon')}</td></tr>`;
  }).join('');
  return `${pageHead('OPERASIONAL', 'Performa produksi', 'Bandingkan pesanan, jumlah diproduksi, dan jumlah terkirim. Catat penyebab dengan bukti pada PO yang tertahan.', actionButton('Catat PO customer', 'new-production', '', 'plus'))}
    <div class="summary-grid">${statStrip('Jumlah pesanan', integer(ordered), `${orders.length} baris PO`)}${statStrip('Sudah terkirim', integer(delivered), ordered ? `${(delivered / ordered * 100).toFixed(1).replace('.', ',')}% dari pesanan` : 'Belum ada jumlah pesanan')}${statStrip('Kesenjangan kirim', integer(Math.max(ordered - delivered, 0)))}${statStrip('Lewat tanggal janji', integer(overdue))}</div>
    <section class="panel"><div class="panel-heading"><div><p class="eyebrow">ALUR CUSTOMER</p><h2>Pesanan & realisasi</h2><p>Data berdasarkan tanggal PO dan filter yang dipilih. Selisih kirim = Delivery − QTY PO. Nilai jual = Delivery × PRICE; PPN realisasi mengikuti rumus 11% pada workbook.</p></div><div class="heading-actions">${actionButton('Export Excel', 'export', 'data-kind="production" data-format="xlsx"', 'download')}${actionButton('Export CSV', 'export', 'data-kind="production" data-format="csv"', 'download', 'secondary')}</div></div><div class="toolbar"><label class="search-field">${icon('search', 17)}<input aria-label="Cari PO customer" data-filter="search" value="${esc(state.search)}" placeholder="Cari PO, customer, atau barang"></label>${orderMonthFilter(data.customer_orders, state.productionMonth, 'productionMonth', 'Filter bulan produksi')}</div>
      ${orders.length ? tableWrap(`<table class="production-performance-table"><thead><tr><th>Tanggal PO</th><th>Janji kirim</th><th>No. PO</th><th>Customer</th><th>SPM/SKG</th><th>Item / Size</th><th>QTY PO</th><th>Diproduksi</th><th>Delivery</th><th>Close/Kurang kirim</th><th>Jumlah jual</th><th>PPN jual</th><th>Jumlah jual+PPN</th><th>Kurang jual</th><th>Size Sheet</th><th>Floot</th><th>Scoor</th><th>Tinggi</th><th>Scoor 2</th><th>Progres</th><th>Status / kendala</th><th class="actions-heading">Aksi</th></tr></thead><tbody>${lines}</tbody></table>`) : emptyState('Belum ada PO customer', 'Tambahkan PO customer terlebih dahulu.', 'new-customer-order', 'Tambah PO customer', 'factory')}
    </section>
    <section class="panel"><div class="panel-heading"><div><p class="eyebrow">CATATAN PENYEBAB</p><h2>Kendala terbuka</h2><p>Rekap ini menunjukkan sebab yang dicatat, bukan sebab yang disimpulkan dari selisih.</p></div><div class="heading-actions">${actionButton('Export CSV', 'export', 'data-kind="events"', 'download', 'secondary')}${actionButton('Catat kendala', 'new-event', '', 'plus', 'secondary')}</div></div>
      ${events.length ? tableWrap(`<table><thead><tr><th>Tanggal</th><th>PO customer</th><th>Kategori</th><th>Catatan</th><th>Unit terdampak</th><th>Status</th><th class="actions-heading">Aksi</th></tr></thead><tbody>${eventRows}</tbody></table>`) : emptyState('Belum ada kendala yang dicatat', 'Pilih sebuah PO lalu catat apakah hambatan berasal dari administrasi, bahan, proses produksi, kualitas, atau pengiriman.', orders.length ? 'new-event' : 'new-production', orders.length ? 'Catat kendala' : 'Tambah PO customer', 'alert')}
    </section>`;
}

function purchaseOrderValues(item) {
  const ordered = Number(item.qtyOrder) || 0;
  const received = supplierOrderReceivedQuantity(item);
  const price = Number(item.harga) || 0;
  const remaining = Math.max(ordered - received, 0);
  const receivedValue = received * price;
  const receivedTax = receivedValue * 0.11;
  return { ordered, received, remaining, price, receivedValue, receivedTax, receivedTotal: receivedValue + receivedTax };
}

function supplierReceivedGroups(items) {
  const customers = new Map();
  items.filter(({ values }) => values.received > 0).forEach(({ order, item, index, values }) => {
    const name = String(order.customer || '').trim() || 'Customer belum dicatat';
    const customerKey = name.toLocaleLowerCase('id-ID');
    const customer = customers.get(customerKey) || { name, entries: [], materials: new Map(), totalReceivedValue: 0 };
    const material = [item.item, item.qlty, item.sizeSheet].map((value) => String(value || '').trim().toLocaleLowerCase('id-ID')).join('::');
    const materialRow = customer.materials.get(material) || {
      item: String(item.item || 'SHEET').trim(), qlty: String(item.qlty || '').trim(),
      sizeSheet: String(item.sizeSheet || '').trim(), qty: 0, value: 0,
    };
    materialRow.qty += values.received;
    materialRow.value += values.receivedTotal;
    customer.materials.set(material, materialRow);
    customer.entries.push({ order, item, index, values });
    customer.totalReceivedValue += values.receivedTotal;
    customers.set(customerKey, customer);
  });
  return [...customers.values()]
    .map((customer) => ({ ...customer, materials: [...customer.materials.values()].sort((a, b) => a.item.localeCompare(b.item, 'id-ID')) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'id-ID'));
}

function supplierReceivedCard(group, state) {
  const expanded = state.expandedSupplierCustomers.has(group.name);
  const materialCards = group.materials.map((row) => `<article class="stock-material-card"><span>${esc(row.item)}${row.qlty || row.sizeSheet ? ` · ${esc([row.qlty, row.sizeSheet].filter(Boolean).join(' · '))}` : ''}</span><strong>Diterima ${integer(row.qty)}</strong><small>Nilai diterima + PPN · ${money(row.value)}</small></article>`).join('');
  const details = group.entries.map(({ order, item, index, values }) => `<tr><td>${esc(order.supplier)}</td><td>${esc(item.item || 'SHEET')}<small class="table-sub">${esc([item.qlty, item.sizeSheet].filter(Boolean).join(' · '))}</small></td><td>${formatDate(order.order_date)}<small class="table-sub">${esc(order.po_number)}</small></td><td class="numeric">${integer(values.ordered)}</td><td class="numeric">${integer(values.received)}</td><td class="numeric">${integer(values.remaining)}</td><td class="numeric">${money(values.receivedValue)}</td><td class="numeric">${money(values.receivedTax)}</td><td class="numeric">${money(values.receivedTotal)}</td><td class="row-actions">${smallButton('Ubah qty diterima', 'edit-received', `data-id="${order.id}" data-index="${index}"`, 'edit')}</td></tr>`).join('');
  return `<article class="stock-customer-card"><div class="stock-customer-head"><div><p class="eyebrow">BAHAN DITERIMA UNTUK</p><h3>${esc(group.name)}</h3><small>${integer(group.materials.length)} jenis bahan · ${integer(group.entries.length)} baris PO</small></div><div class="stock-received-total"><small>Total nilai diterima + PPN</small><strong>${money(group.totalReceivedValue)}</strong></div></div><div class="stock-material-grid">${materialCards}</div><p class="stock-received-note">Qty diterima adalah jumlah bahan yang sudah masuk dari pemasok. Sisa belum diterima = Qty order − Qty diterima.</p><button type="button" class="text-button stock-detail-toggle" aria-expanded="${expanded}" data-act="toggle-customer-stock" data-customer="${esc(group.name)}">${icon(expanded ? 'close' : 'file', 15)} ${expanded ? 'Tutup detail pemasok' : `Detail pemasok (${integer(group.entries.length)})`}</button>${expanded ? tableWrap(`<table><thead><tr><th>Pemasok</th><th>Bahan</th><th>Tanggal / PO</th><th class="numeric">Qty order</th><th class="numeric">Qty diterima oleh kita</th><th class="numeric">Sisa belum diterima</th><th class="numeric">Nilai diterima</th><th class="numeric">PPN</th><th class="numeric">Nilai + PPN</th><th>Aksi</th></tr></thead><tbody>${details}</tbody></table>`) : ''}</article>`;
}

function supplierOrders(data, state) {
  const orders = filterOrders(data.supplier_purchase_orders, state.supplierOrderMonth, state.search, supplierOrderFields);
  const items = orders.flatMap((order) => (order.items || []).map((item, index) => ({ order, item, index, values: purchaseOrderValues(item) })));
  const totals = items.reduce((sum, row) => {
    for (const key of ['ordered', 'received', 'remaining', 'receivedValue', 'receivedTax', 'receivedTotal']) sum[key] += row.values[key];
    return sum;
  }, { ordered: 0, received: 0, remaining: 0, receivedValue: 0, receivedTax: 0, receivedTotal: 0 });
  const lines = groupOrdersByCustomer(items, (row) => row.order).map((group) => {
    const groupTotals = group.rows.reduce((sum, row) => {
      for (const key of ['ordered', 'received', 'remaining', 'receivedValue', 'receivedTax', 'receivedTotal']) sum[key] += row.values[key];
      return sum;
    }, { ordered: 0, received: 0, remaining: 0, receivedValue: 0, receivedTax: 0, receivedTotal: 0 });
    const rows = group.rows.map(({ order, item, index, values }) => {
      const ratio = values.ordered ? Math.min(100, values.received / values.ordered * 100) : 0;
      const rowTone = values.received === 0 ? 'po-unstarted' : values.remaining > 0 ? 'po-partial' : 'po-complete';
      return `<tr class="${rowTone}" data-row-id="${order.id}"><td>${formatDate(order.order_date)}<small class="table-sub">${esc(order.po_number)}</small></td><td>${esc(order.supplier)}</td><td>${esc(order.customer || '—')}</td><td>${esc(item.item || 'SHEET')}<small class="table-sub">${esc(item.qlty || '')} · ${esc(item.sizeSheet || '')}</small></td><td class="numeric">${integer(values.ordered)}</td><td><button type="button" class="inline-number" data-act="edit-received" data-id="${order.id}" data-index="${index}">${integer(values.received)} ${icon('edit', 12)}</button><div class="table-progress"><i style="width:${ratio}%"></i></div><small>${ratio.toFixed(0)}% diterima</small></td><td class="numeric">${integer(values.remaining)}</td><td class="numeric">${money(values.price)}</td><td class="numeric">${money(values.receivedValue)}</td><td class="numeric">${money(values.receivedTax)}</td><td class="numeric">${money(values.receivedTotal)}</td><td class="row-actions">${smallButton('Edit PO supplier', 'edit', `data-table="supplier_purchase_orders" data-id="${order.id}"`)}${smallButton('Hapus PO supplier', 'delete', `data-table="supplier_purchase_orders" data-id="${order.id}"`, 'trash', 'danger-icon')}</td></tr>`;
    }).join('');
    return `<tr class="invoice-customer-heading"><td colspan="12">${esc(group.name)}</td></tr>${rows}<tr class="invoice-customer-total invoice-customer-grand-total"><td colspan="4">Total PO supplier</td><td class="numeric">${integer(groupTotals.ordered)}</td><td class="numeric">${integer(groupTotals.received)}</td><td class="numeric">${integer(groupTotals.remaining)}</td><td></td><td class="numeric">${money(groupTotals.receivedValue)}</td><td class="numeric">${money(groupTotals.receivedTax)}</td><td class="numeric">${money(groupTotals.receivedTotal)}</td><td></td></tr>`;
  }).join('');
  const receivedGroups = supplierReceivedGroups(items);
  return `${pageHead('OPERASIONAL', 'PO supplier', 'Pantau jumlah bahan yang sudah diterima dari pemasok dan sisa yang belum diterima.', actionButton('Buat PO supplier', 'new-po', '', 'plus'))}
    <div class="summary-grid">${statStrip('Item PO', integer(items.length))}${statStrip('Qty order dari supplier', integer(totals.ordered))}${statStrip('Qty diterima', integer(totals.received))}${statStrip('Sisa belum diterima', integer(totals.remaining))}${statStrip('Nilai diterima + PPN', money(totals.receivedTotal))}</div>
    <section class="panel stock-summary-section"><div class="panel-heading"><div><p class="eyebrow">REKAP PENERIMAAN</p><h2>Bahan diterima per customer</h2><p>Qty diterima adalah jumlah yang sudah masuk dari pemasok. Sisa belum diterima = Qty order dari supplier − Qty diterima.</p></div><div class="heading-actions">${actionButton('Export Excel', 'export', 'data-kind="supplier-po" data-format="xlsx"', 'download')}${actionButton('Export CSV', 'export', 'data-kind="supplier-po" data-format="csv"', 'download', 'secondary')}</div></div><div class="toolbar"><label class="search-field">${icon('search', 17)}<input aria-label="Cari PO supplier" data-filter="search" value="${esc(state.search)}" placeholder="Cari nomor PO, pemasok, atau customer"></label>${orderMonthFilter(data.supplier_purchase_orders, state.supplierOrderMonth, 'supplierOrderMonth', 'Filter bulan PO supplier')}</div>${receivedGroups.length ? `<div class="stock-customer-grid">${receivedGroups.map((group) => supplierReceivedCard(group, state)).join('')}</div>` : emptyState('Belum ada bahan diterima', items.length ? 'Belum ada jumlah penerimaan yang dicatat dari pemasok.' : 'Buat PO supplier untuk mulai mencatat pemasok, customer, dan jumlah bahan.', items.length ? '' : 'new-po', items.length ? '' : 'Buat PO supplier', 'package')}</section>
    <section class="panel supplier-po-detail-panel"><div class="panel-heading"><div><p class="eyebrow">PESANAN BAHAN</p><h2>Daftar PO supplier</h2><p>Rincian qty order, qty diterima, dan sisa penerimaan dari pemasok.</p></div></div>${items.length ? `<details class="supplier-po-details" open><summary>Lihat tabel seluruh item PO (${integer(items.length)})</summary>${tableWrap(`<table class="wide-table"><thead><tr><th>Tanggal / No. PO</th><th>Pemasok</th><th>Customer</th><th>Item</th><th>Qty order dari supplier</th><th>Qty diterima oleh kita</th><th>Sisa belum diterima</th><th>Harga/unit</th><th>Nilai diterima</th><th>PPN diterima</th><th>Total diterima + PPN</th><th>Aksi</th></tr></thead><tbody>${lines}<tr class="total-row"><td colspan="4">Total seluruh PO</td><td class="numeric">${integer(totals.ordered)}</td><td class="numeric">${integer(totals.received)}</td><td class="numeric">${integer(totals.remaining)}</td><td></td><td class="numeric">${money(totals.receivedValue)}</td><td class="numeric">${money(totals.receivedTax)}</td><td class="numeric">${money(totals.receivedTotal)}</td><td></td></tr></tbody></table>`)}</details>` : emptyState('Belum ada PO supplier', 'Buat PO bahan untuk mulai mencatat pemasok, customer, dan jumlah bahan.', 'new-po', 'Buat PO supplier', 'package')}</section>`;
}

function calculatorWarningText(values, fmt) {
  if (!values.outsideStandardRange) return '';
  if (values.maxPaperWidth < 100) {
    return `Lebar kertas ${fmt(values.paperWidth)} cm melebihi batas maksimal ${fmt(values.maxPaperWidth)} cm. Harga tetap dihitung sebagai estimasi berdasarkan pricelist.`;
  }
  return `Lebar kertas ${fmt(values.paperWidth)} cm berada di luar rentang standar 100–${fmt(values.maxPaperWidth)} cm. Harga tetap dihitung sebagai estimasi berdasarkan pricelist.`;
}

function calculator(state) {
  const calcState = state.calculator;
  const active = getActiveCalculatorInput(calcState);
  const mode = active.mode;
  const isBelanja = mode === 'belanja';
  const values = calculatorValues(calcState);
  const {
    unit, nlLabel, pxl, nl, susun, maxPaperWidth, paperWidth, paperWidthPerSusun,
    validWidth, valid, outsideStandardRange, base, discountedRaw, discounted, beforeTaxRaw, beforeTax, sale,
  } = values;
  const fmt = (value) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(value);
  const presets = getBelanjaMaxWidthPresets(calcState.customMaxWidths);
  const activeMaxWidth = parseCalculatorNumber(active.maxPaperWidth);
  const usePriceValue = valid ? Math.round(isBelanja ? beforeTax : sale) : 0;

  const modeTabs = `
    <div class="calc-mode-bar">
      <div class="calc-mode-tabs" role="tablist" focusgroup="tablist nomemory" aria-label="Pilih jenis kalkulator">
        <button type="button" role="tab" id="calc-tab-jual" class="calc-mode-tab" data-act="calc-mode" data-mode="jual" aria-selected="${!isBelanja ? 'true' : 'false'}" tabindex="${!isBelanja ? '0' : '-1'}" ${!isBelanja ? 'focusgroupstart' : ''}>
          <strong>Kalkulator Jual</strong>
          <small>P, L, T · Margin &amp; harga jual</small>
        </button>
        <button type="button" role="tab" id="calc-tab-belanja" class="calc-mode-tab" data-act="calc-mode" data-mode="belanja" aria-selected="${isBelanja ? 'true' : 'false'}" tabindex="${isBelanja ? '0' : '-1'}" ${isBelanja ? 'focusgroupstart' : ''}>
          <strong>Kalkulator Belanja</strong>
          <small>P &amp; L · Batas kertas fleksibel · Sampai sebelum PPN</small>
        </button>
      </div>
    </div>`;

  const sizeSection = isBelanja
    ? `<div class="panel-heading"><div><p class="eyebrow">02 · UKURAN</p><h2>Ukuran sheet &amp; batas susun</h2></div><span class="calc-step">cm</span></div>
      <div class="form-grid two-col">${[['panjang', 'Panjang'], ['lebar', 'Lebar']].map(([key, label]) => `<label class="field" for="calc-${key}"><span>${label}</span><div class="input-unit"><input id="calc-${key}" name="${key}" type="number" inputmode="decimal" min="0" step="0.1" data-calc="${key}" value="${esc(active[key])}"><b>cm</b></div></label>`).join('')}</div>
      <div class="calc-limit-box">
        <div class="calc-limit-head">
          <div>
            <strong>Batas maksimal lebar kertas (susun)</strong>
            <small>Pilih batas standar 180 / 220 cm, ketik nilai sendiri, atau simpan sebagai pilihan baru.</small>
          </div>
        </div>
        <div class="calc-limit-presets" role="group" aria-label="Pilihan batas lebar kertas">
          ${presets.map(({ value, isDefault }) => {
            const isActive = Number.isFinite(activeMaxWidth) && Math.abs(activeMaxWidth - value) < 1e-6;
            if (isDefault) {
              return `<button type="button" class="calc-limit-chip ${isActive ? 'active' : ''}" aria-pressed="${isActive ? 'true' : 'false'}" data-act="calc-set-max-width" data-width="${value}">${fmt(value)} cm</button>`;
            }
            return `<span class="calc-limit-chip-group ${isActive ? 'active' : ''}"><button type="button" class="calc-limit-chip-select" aria-pressed="${isActive ? 'true' : 'false'}" data-act="calc-set-max-width" data-width="${value}">${fmt(value)} cm</button><button type="button" class="calc-limit-chip-remove" data-act="calc-remove-max-width" data-width="${value}" aria-label="Hapus batas ${fmt(value)} cm" title="Hapus pilihan">${icon('close', 12)}</button></span>`;
          }).join('')}
        </div>
        <div class="calc-limit-custom">
          <label class="field calc-limit-input-field" for="calc-maxPaperWidth"><span>Nilai batas aktif / custom</span><div class="input-unit"><input id="calc-maxPaperWidth" name="maxPaperWidth" type="number" inputmode="decimal" min="1" step="5" data-calc="maxPaperWidth" value="${esc(active.maxPaperWidth)}" placeholder="Contoh: 220"><b>cm</b></div></label>
          <button type="button" class="button secondary calc-limit-save" data-act="calc-add-max-width">${icon('plus', 15)}<span>Simpan pilihan</span></button>
        </div>
      </div>
      <div class="calc-derived">
        <div><small data-calc-label="nl">${esc(nlLabel)}</small><strong data-calc-output="nl">${validWidth ? `${fmt(nl)} cm` : '—'}</strong></div>
        <div><small>Lebar kertas</small><strong data-calc-output="paper-width">${validWidth ? `${fmt(paperWidth)} cm` : 'Tidak tersedia'}</strong><small>Buangan 2 cm (L × susun + 2)</small></div>
        <div><small>Susun</small><strong data-calc-output="susun">${validWidth && susun ? `${susun}×` : '—'}</strong><small data-calc-label="susun-limit">${maxPaperWidth > 0 ? `Nilai terbesar, batas ${fmt(maxPaperWidth)} cm` : 'Isi batas lebar kertas'}</small></div>
        <div><small>Lebar kertas / susun</small><strong data-calc-output="paper-width-per-susun">${validWidth ? `${fmt(paperWidthPerSusun)} cm` : '—'}</strong><small>Lebar kertas dibagi susun</small></div>
      </div>`
    : `<div class="panel-heading"><div><p class="eyebrow">02 · UKURAN</p><h2>Ukuran karton</h2></div><span class="calc-step">cm</span></div>
      <div class="form-grid three-col">${[['panjang', 'Panjang'], ['lebar', 'Lebar'], ['tinggi', 'Tinggi']].map(([key, label]) => `<label class="field" for="calc-${key}"><span>${label}</span><div class="input-unit"><input id="calc-${key}" name="${key}" type="number" inputmode="decimal" min="0" step="0.1" data-calc="${key}" value="${esc(active[key])}"><b>cm</b></div></label>`).join('')}</div>
      <div class="calc-derived">
        <div><small>P × L</small><strong data-calc-output="pxl">${fmt(pxl)} cm</strong></div>
        <div><small data-calc-label="nl">${esc(nlLabel)}</small><strong data-calc-output="nl">${fmt(nl)} cm</strong></div>
        <div><small>Lebar kertas</small><strong data-calc-output="paper-width">${validWidth ? `${fmt(paperWidth)} cm` : 'Tidak tersedia'}</strong><small>Toleransi 1 cm tiap sisi</small></div>
        <div><small>Susun</small><strong data-calc-output="susun">${susun ? `${susun}×` : '—'}</strong><small data-calc-label="susun-limit">Nilai terbesar, batas ${fmt(maxPaperWidth)} cm</small></div>
      </div>`;

  const pricingSection = isBelanja
    ? `<div class="panel-heading"><div><p class="eyebrow">03 · HARGA BELANJA</p><h2>Perhitungan harga belanja</h2></div><span class="calc-step">otomatis</span></div>
      <div class="form-grid two-col calc-belanja-pricing">
        <div class="field output-field"><span>Harga dasar</span><strong data-calc-output="base">${valid ? money(base) : '—'}</strong><small>(Lebar kertas ÷ susun) × Panjang × pricelist ÷ 10.000</small></div>
        <label class="field" for="calc-diskon"><span>Diskon</span><div class="input-unit"><input id="calc-diskon" name="diskon" type="number" inputmode="decimal" step="0.1" data-calc="diskon" value="${esc(active.diskon)}"><b>%</b></div><small>Persentase dari harga nasional: 10% menaikkan, -10% menurunkan harga.</small></label>
        <div class="field output-field"><span>Harga setelah penyesuaian</span><strong data-calc-output="adjusted">${valid ? money(discounted) : '—'}</strong><small>Harga dasar + penyesuaian diskon (nilai asli).</small></div>
        <div class="field sale-price"><span>Harga sebelum PPN</span><strong data-calc-output="before-tax">${valid ? moneyWhole(beforeTax) : '—'}</strong><small data-calc-output="before-tax-note">${valid ? `Harga setelah penyesuaian ÷ ${CALCULATOR_PRE_TAX_DIVISOR.toLocaleString('id-ID')} (${money(beforeTaxRaw)} dibulatkan satuan).` : `Harga setelah penyesuaian ÷ ${CALCULATOR_PRE_TAX_DIVISOR.toLocaleString('id-ID')}, dibulatkan satuan rupiah.`}</small></div>
      </div>`
    : `<div class="panel-heading"><div><p class="eyebrow">03 · HARGA JUAL</p><h2>Perhitungan harga jual</h2></div><span class="calc-step">otomatis</span></div>
      <div class="form-grid three-col">
        <div class="field output-field"><span>Harga dasar</span><strong data-calc-output="base">${valid ? money(base) : '—'}</strong><small>(Lebar kertas × P×L × pricelist ÷ 10.000) ÷ susun</small></div>
        <label class="field" for="calc-diskon"><span>Diskon</span><div class="input-unit"><input id="calc-diskon" name="diskon" type="number" inputmode="decimal" step="0.1" data-calc="diskon" value="${esc(active.diskon)}"><b>%</b></div><small>Persentase dari harga nasional: 10% menaikkan, -10% menurunkan harga.</small></label>
        <div class="field output-field"><span>Harga setelah penyesuaian</span><strong data-calc-output="adjusted">${valid ? money(discounted) : '—'}</strong><small data-calc-output="adjusted-note">${valid ? `Sebelum pembulatan: ${money(discountedRaw)} · ≤ 50 ke bawah, > 50 ke atas` : 'Pembulatan ratusan: ≤ 50 ke bawah, > 50 ke atas'}</small></div>
        <div class="field output-field"><span>Harga sebelum PPN</span><strong data-calc-output="before-tax">${valid ? money(beforeTax) : '—'}</strong><small>Harga setelah penyesuaian ÷ ${CALCULATOR_PRE_TAX_DIVISOR.toLocaleString('id-ID')}.</small></div>
        <label class="field" for="calc-margin"><span>Margin</span><div class="input-unit"><input id="calc-margin" name="margin" type="number" inputmode="decimal" min="0" step="0.1" data-calc="margin" value="${esc(active.margin)}"><b>%</b></div></label>
        <div class="field sale-price"><span>Harga jual</span><strong data-calc-output="sale">${valid ? money(sale) : '—'}</strong><small>Harga sebelum PPN + margin</small></div>
      </div>`;

  const table = calcState.showPricelist ? `<section class="panel pricelist-panel"><div class="panel-heading"><div><p class="eyebrow">REFERENSI</p><h2>Pricelist material</h2></div><div class="heading-actions"><span class="tag">${pricelist.length} spec</span><button class="button secondary" type="button" data-act="export" data-kind="pricelist">${icon('download', 16)}<span>Export CSV</span></button></div></div>${tableWrap(`<table><thead><tr><th>No</th><th>Fluting</th><th>Medium</th><th>Liner</th>${priceSpecs.map((spec) => `<th>${esc(spec)}</th>`).join('')}</tr></thead><tbody>${pricelist.map((item) => `<tr><td>${item[0]}</td>${item[1].map((label) => `<td>${esc(label)}</td>`).join('')}${item[2].map((value) => `<td class="numeric">${integer(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`)}</section>` : '';

  return `${pageHead('ALAT KERJA', 'Kalkulator pricelist', 'Gunakan Kalkulator Jual untuk estimasi harga jual karton box atau Kalkulator Belanja untuk estimasi pembelian bahan sheet.')}
    <section class="calculator-layout">${modeTabs}<article class="panel calculator-panel" role="tabpanel" aria-labelledby="calc-tab-${mode}" data-calc-panel="${mode}"><div class="panel-heading"><div><p class="eyebrow">01 · BAHAN</p><h2>Spesifikasi material</h2></div><span class="calc-step">1 / 3</span></div>
      <div class="form-grid"><label class="field field-wide" for="calc-substance"><span>Substance</span><select id="calc-substance" name="substance" data-calc="substance">${pricelist.map((item) => `<option value="${item[0]}" ${String(item[0]) === String(active.substance) ? 'selected' : ''}>${esc(item[1].map((part) => part.replace(/\s+/g, '')).join(' / '))}</option>`).join('')}</select></label><label class="field" for="calc-spec"><span>Spec material</span><select id="calc-spec" name="spec" data-calc="spec">${priceSpecs.map((spec) => `<option ${spec === active.spec ? 'selected' : ''}>${esc(spec)}</option>`).join('')}</select>${isBelanja ? '<small>CF, BF, AF, E/F → +0,4 cm · BC/F, BA/F → +0,6 cm</small>' : ''}</label><div class="field output-field"><span>Harga pricelist</span><strong data-calc-output="price-list">${integer(unit || 0)}</strong><small>Per kombinasi substance &amp; spec</small></div></div>
      <div class="panel-divider"></div>${sizeSection}
      <div class="panel-divider"></div>${pricingSection}
      <div class="calculator-actions"><button class="button secondary" type="button" data-act="calculator-reset">${icon('refresh', 16)}<span>Reset contoh</span></button><button class="button secondary" type="button" data-act="toggle-pricelist">${icon('package', 16)}<span>${calcState.showPricelist ? 'Sembunyikan' : 'Lihat'} pricelist</span></button>${state.calculatorTarget !== null ? `<button class="button primary" type="button" data-act="use-price" data-price="${usePriceValue}" ${valid ? '' : 'disabled'}>${icon('check', 16)}<span>Gunakan harga ini</span></button>` : ''}</div>
      <div class="notice notice-warn" role="status" aria-live="polite" data-calc-warning ${outsideStandardRange ? '' : 'hidden'}>${icon('alert', 16)}<span>${esc(calculatorWarningText(values, fmt))}</span></div>
    </article></section>${table}`;
}

function imports(state) {
  const preview = state.importPreview;
  const typeLabels = {
    customer_orders: 'PO customer', supplier_purchase_orders: 'PO supplier',
    sales_invoices: 'Outstanding invoice', cashflow_transactions: 'Transaksi kas',
  };
  return `${pageHead('DATA', 'Impor dari workbook', 'Pilih lembar Excel sumber. Data mentah tetap di perangkat; hanya baris yang sudah dipetakan dikirim ke akun Supabase.')}
    <section class="import-grid"><article class="panel import-step"><span class="step-number">01</span><p class="eyebrow">PILIH SUMBER</p><h2>Buka file Excel</h2><p>Didukung: PO customer, PO supplier, outstanding invoice, dan mutasi rekening kas.</p><label class="file-drop">${icon('upload', 22)}<span>${state.importFile ? esc(state.importFile.name) : 'Pilih berkas .xlsx atau .xls'}</span><input type="file" accept=".xlsx,.xls" data-import-file></label>
      ${preview ? `<label class="field"><span>Lembar workbook</span><select data-import-sheet>${preview.sheets.map((sheet) => `<option value="${esc(sheet.name)}" ${sheet.name === preview.sheetName ? 'selected' : ''}>${esc(sheet.name)}${sheet.type ? ` · ${esc(typeLabels[sheet.type])}` : ''}</option>`).join('')}</select></label>` : ''}</article>
      <article class="panel import-step"><span class="step-number">02</span><p class="eyebrow">PRATINJAU</p><h2>${preview ? esc(typeLabels[preview.type]) : 'Periksa pemetaan'}</h2><p>${preview ? `${integer(preview.records.length)} baris siap dibaca dari lembar ${esc(preview.sheetName)}.` : 'Aplikasi mengenali header workbook lalu menampilkan contoh sebelum menyimpan.'}</p>
        ${preview?.sample.length ? tableWrap(`<table class="preview-table"><thead><tr>${Object.keys(preview.sample[0]).filter((key) => !['source_key', 'created_at'].includes(key)).slice(0, 6).map((key) => `<th>${esc(key.replace(/_/g, ' '))}</th>`).join('')}</tr></thead><tbody>${preview.sample.map((row) => `<tr>${Object.entries(row).filter(([key]) => !['source_key', 'created_at'].includes(key)).slice(0, 6).map(([, value]) => `<td>${esc(typeof value === 'object' ? JSON.stringify(value) : value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`) : `<div class="preview-empty">${icon('file', 22)}<span>${preview ? 'Tidak ada baris transaksi yang dikenali pada lembar ini.' : 'Pratinjau akan muncul di sini.'}</span></div>`}
        <div class="import-actions">${preview ? actionButton('Muat ulang lembar', 'refresh-import', '', 'refresh', 'secondary') : ''}${preview?.records.length ? actionButton(`Impor ${integer(preview.records.length)} baris`, 'confirm-import', '', 'upload') : ''}</div>
      </article></section>
    <div class="notice notice-info">${icon('alert', 17)}<span>Data yang belum memiliki tanggal janji atau catatan kendala tetap diimpor, tetapi tidak akan dilabeli terlambat atau diberi akar masalah otomatis.</span></div>`;
}

function inputLogs(state) {
  const month = state.month;
  const logs = state.inputLogs.filter((row) => String(row.created_at || '').slice(0, 7) === month);
  const labelForTable = {
    company_settings: 'Saldo awal', cashflow_transactions: 'Transaksi kas',
    supplier_ledger_entries: 'Buku pemasok', sales_invoices: 'Invoice',
    supplier_purchase_orders: 'PO supplier', customer_orders: 'PO customer',
    production_events: 'Kendala produksi',
  };
  const labelForAction = { insert: 'Tambah', update: 'Ubah', delete: 'Hapus' };
  const metrics = [
    ['Input bulan ini', integer(logs.length), 'file', 'blue'],
    ['Data ditambahkan', integer(logs.filter((row) => row.action === 'insert').length), 'plus', 'green'],
    ['Data diperbarui', integer(logs.filter((row) => row.action === 'update').length), 'refresh', 'orange'],
    ['Data dihapus', integer(logs.filter((row) => row.action === 'delete').length), 'trash', 'red'],
  ];
  const logRows = logs.map((row) => {
    const changes = Object.entries(row.changes || {}).map(([key, value]) => {
      const detail = typeof value === 'string' ? value : JSON.stringify(value);
      return `<span><b>${esc(key.replace(/_/g, ' '))}</b> ${esc(detail)}</span>`;
    }).join('');
    const date = row.created_at ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(row.created_at)) : '—';
    return `<tr><td class="mono">${esc(date)}</td><td>${esc(row.actor_email || 'Akun sistem')}</td><td><span class="status status-${row.action === 'delete' ? 'late' : row.action === 'insert' ? 'done' : 'partial'}">${esc(labelForAction[row.action] || row.action)}</span></td><td>${esc(labelForTable[row.table_name] || row.table_name)}</td><td>${row.record_id ? `<span class="mono">${esc(row.record_id.slice(0, 8))}</span>` : '—'}</td><td>${changes ? `<details class="log-changes"><summary>Lihat perubahan</summary><div>${changes}</div></details>` : '—'}</td></tr>`;
  }).join('');
  const users = state.profiles.map((profile) => {
    const isCurrentUser = profile.user_id === state.session?.user?.id;
    const assigned = Boolean(profile.workspace_id);
    return `<tr><td>${esc(profile.email || 'Email belum tersedia')}${isCurrentUser ? ' <span class="subtle-note">(akun Anda)</span>' : ''}</td><td><span class="role-pill role-${esc(profile.role)}">${profile.role === 'developer' ? 'Developer' : 'Staff'}</span></td><td><span class="status status-${assigned ? 'done' : 'pending'}">${assigned ? 'Aktif' : 'Menunggu akses'}</span></td><td>${isCurrentUser ? '—' : `<form class="role-form" data-form="workspace-role"><input type="hidden" name="user_id" value="${esc(profile.user_id)}"><select name="role" aria-label="Peran ${esc(profile.email)}"><option value="staff" ${profile.role === 'staff' ? 'selected' : ''}>Staff</option><option value="developer" ${profile.role === 'developer' ? 'selected' : ''}>Developer</option></select><button class="button secondary" type="submit" ${state.busy ? 'disabled' : ''}>Simpan</button></form>`}</td></tr>`;
  }).join('');
  return `${pageHead('AKSES DEVELOPER', 'Log Input', 'Telusuri siapa yang menambah, mengubah, atau menghapus data. Atur juga akses staff ke ruang kerja perusahaan.')}
    <section class="panel"><div class="panel-heading"><div><p class="eyebrow">AKUN RUANG KERJA</p><h2>Akses staff dan developer</h2><p>Akun baru harus ditautkan ke ruang kerja sebelum dapat membuka data perusahaan.</p></div></div>
      ${users.length ? tableWrap(`<table><thead><tr><th>Email</th><th>Peran</th><th>Status akses</th><th>Atur peran</th></tr></thead><tbody>${users}</tbody></table>`) : emptyState('Belum ada akun lain', 'Akun yang mendaftar akan tercantum di sini.', '', '', 'users')}
    </section>
    <div class="metric-grid log-metrics">${metrics.map(([label, value, glyph, tone]) => card(label, value, glyph, tone, `Periode ${esc(month)}`)).join('')}</div>
    <section class="panel"><div class="panel-heading"><div><p class="eyebrow">JEJAK PERUBAHAN</p><h2>Aktivitas data</h2><p>Log mengikuti periode pilihan. Maksimal 200 perubahan terbaru bulan ini dimuat.</p></div></div>
      ${logs.length ? tableWrap(`<table><thead><tr><th>Waktu</th><th>Akun</th><th>Aksi</th><th>Data</th><th>ID</th><th>Ringkasan perubahan</th></tr></thead><tbody>${logRows}</tbody></table>`) : emptyState('Belum ada input bulan ini', 'Perubahan data yang tersimpan akan muncul di sini.', '', '', 'file')}
    </section>`;
}

export function renderPage(tab, data, state) {
  const pages = {
    dashboard: () => dashboard(data, state),
    cashflow: () => cashflow(data, state),
    piutang: () => payables(data, state),
    tagihan: () => invoices(data, state),
    'po-customer': () => customerOrders(data, state),
    produksi: () => production(data, state),
    supplier: () => supplierOrders(data, state),
    laporan: () => renderReport(data, state),
    kalkulator: () => calculator(state),
    barcode: () => renderBarcodePage(state),
    impor: () => imports(state),
    'logs-input': () => inputLogs(state),
  };
  return (pages[tab] || pages.dashboard)();
}

export const pageTabs = [
  ['dashboard', 'Ringkasan', 'home'], ['cashflow', 'Cashflow', 'wallet'],
  ['piutang', 'Hutang', 'users'], ['tagihan', 'Tagihan', 'file'],
  ['produksi', 'Produksi', 'factory'], ['po-customer', 'PO Customer', 'package'],
  ['supplier', 'PO Supplier', 'package'],
  ['laporan', 'Laporan', 'file'],
  ['kalkulator', 'Kalkulator', 'calculator'], ['barcode', 'Barcode', 'qrcode'], ['impor', 'Impor data', 'upload'],
  ['logs-input', 'Log Input', 'file'],
];

