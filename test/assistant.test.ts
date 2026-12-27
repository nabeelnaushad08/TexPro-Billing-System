import { expect, test } from 'vitest';
import { afterWake, cleanAction, match, quickParse } from '../shared/assistant';
const now = '2026-12-27';
test.each([
  ['open bills', { action: 'open_page', page: 'bills' }], ['Please go to the customers page.', { action: 'open_page', page: 'customers' }], ['open checks', { action: 'open_page', page: 'cheques' }], ['show me the price list', { action: 'open_page', page: 'products' }],
  ['check order 12', { action: 'check', kind: 'order', ref: '12' }], ['Can you check this order?', { action: 'check', kind: 'order', ref: 'this' }], ['open the last bill', { action: 'check', kind: 'bill', ref: 'latest' }], ['open invoice number 1 2 0', { action: 'check', kind: 'bill', ref: '120' }],
  ['open the last order of Sample Shop', { action: 'check', kind: 'order', ref: 'latest', name: 'sample shop' }], ['check this notification', { action: 'reminders' }], ['Check notifications', { action: 'reminders' }], ['any reminders', { action: 'reminders' }],
  ['how is today', { action: 'today' }], ["what are today's sales", { action: 'today' }], ['sales this month', { action: 'sales', from: '2026-12-01', to: '2026-12-27' }], ['how much did we sell last month', { action: 'sales', from: '2026-11-01', to: '2026-11-30' }], ['sales this week', { action: 'sales', from: '2026-12-21', to: '2026-12-27' }],
  ['who owes me the most money', { action: 'who_owes' }], ['how much does Sample Shop owe me', { action: 'check', kind: 'customer', name: 'sample shop' }], ['stock of senorita', { action: 'check', kind: 'product', name: 'senorita' }],
  ['orders to deliver', { action: 'list_orders', status: 'billed' }], ['show the orders to check', { action: 'list_orders', status: 'open' }], ['new order for Sample Shop', { action: 'new_order', name: 'sample shop' }], ['make a new bill', { action: 'new_bill' }],
  ['mark order 12 as delivered', { action: 'order_status', ref: '12', status: 'delivered' }], ['cancel this order', { action: 'order_status', ref: 'this', status: 'cancelled' }], ['cheque 123456 has bounced', { action: 'cheque_status', ref: '123456', status: 'bounced' }], ['mark cheque 456 as banked', { action: 'cheque_status', ref: '456', status: 'deposited' }],
  ['received 5,000 rupees cash from Sample Shop', { action: 'receive_payment', amount: 5000, method: 'cash', name: 'sample shop' }], ['add expense 2500 for petrol', { action: 'add_expense', amount: 2500, text: 'petrol' }], ['search for City Fashion', { action: 'search', text: 'city fashion' }],
  ['yes', { action: 'yes' }], ['No, cancel', { action: 'no' }], ['go back', { action: 'back' }],
])('%s', (said, want) => expect(quickParse(said, now)).toEqual(want));
test.each(['the shop near the temple paid something', 'delete all customers', 'mark bill 12 as delivered', 'received money from kamal', 'cancel bill 4', 'mark order as delivered'])('not sure, so left to the AI: %s', (x) => expect(quickParse(x, now)).toBeNull());
test('hands-free answers only to its name', () => {
  expect(afterWake('Hey TexPro, open bills')).toBe('open bills'); expect(afterWake('text pro check order 12')).toBe('check order 12'); expect(afterWake('open bills')).toBeNull(); expect(afterWake('the professor is here')).toBeNull();
});
test('AI answers are cleaned', () => {
  expect(cleanAction({ action: 'drop_tables' })).toEqual({ action: 'unknown' }); expect(cleanAction({ action: 'order_status', ref: 'ORD-0012', status: 'received' })).toEqual({ action: 'unknown' });
  expect(cleanAction({ action: 'order_status', ref: 'ORD-0012', status: 'delivered' })).toEqual({ action: 'order_status', ref: '0012', status: 'delivered' }); expect(cleanAction({ action: 'receive_payment', amount: -5, name: 'x' })).toEqual({ action: 'receive_payment', name: 'x' });
});
test('names are matched even when misheard, and doubt is kept', () => {
  const l = ['Sample Textiles', 'City Fashion', 'Nimal Stores', 'Nimali Stores', 'Lakmal Traders'].map((name) => ({ name }));
  expect(match('simple textiles', l).one?.name).toBe('Sample Textiles'); expect(match('nimal stores', l).one?.name).toBe('Nimal Stores'); expect(match('sitty fashion', l).one?.name).toBe('City Fashion');
  expect(match('nimal', l).some.length).toBeGreaterThan(1); expect(match('nimal', l).one).toBeUndefined(); expect(match('zebra', l).some).toEqual([]);
});
