import { inMonth } from './helpers.js';

export function filterOrders(orders, month, search, fields) {
  const query = String(search || '').toLocaleLowerCase('id-ID');
  return orders.filter((row) => inMonth(row.order_date, month)
    && (!query || fields.map((field) => row[field] || '').join(' ').toLocaleLowerCase('id-ID').includes(query)));
}

export const customerOrderFields = ['po_number', 'customer', 'spm_skg', 'item', 'size'];
export const productionOrderFields = ['po_number', 'customer', 'item'];
export const supplierOrderFields = ['po_number', 'supplier', 'customer'];

export const orderCustomerName = (order) => String(order.customer || '').trim() || 'Customer belum dicatat';

export function compareCustomerOrders(a, b) {
  return orderCustomerName(a).localeCompare(orderCustomerName(b), 'id-ID', { sensitivity: 'base' })
    || (a.order_date || '').localeCompare(b.order_date || '')
    || String(a.po_number || '').localeCompare(String(b.po_number || ''), 'id-ID');
}

export function groupOrdersByCustomer(rows, getOrder = (row) => row) {
  const groups = new Map();
  [...rows].sort((a, b) => compareCustomerOrders(getOrder(a), getOrder(b))).forEach((row) => {
    const name = orderCustomerName(getOrder(row));
    const key = name.toLocaleLowerCase('id-ID');
    if (!groups.has(key)) groups.set(key, { name, rows: [] });
    groups.get(key).rows.push(row);
  });
  return [...groups.values()];
}
