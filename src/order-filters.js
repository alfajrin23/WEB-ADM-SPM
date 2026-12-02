import { inMonth } from './helpers.js';

export function filterOrders(orders, month, search, fields) {
  const query = String(search || '').toLocaleLowerCase('id-ID');
  return orders.filter((row) => inMonth(row.order_date, month)
    && (!query || fields.map((field) => row[field] || '').join(' ').toLocaleLowerCase('id-ID').includes(query)));
}

export const customerOrderFields = ['po_number', 'customer', 'spm_skg', 'item', 'size'];
export const productionOrderFields = ['po_number', 'customer', 'item'];
export const supplierOrderFields = ['po_number', 'supplier', 'customer'];
