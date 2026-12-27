import { calcInvoice, formatMoney, formatPercent, formatQty, found, niceDate, printedCompany, summarise } from '../shared/calc';
import type { Company, Customer, Invoice, Order, Party, Payment, Product, Sheet } from '../shared/types';
import { type LabelSheet, doz, monthName } from '../shared/labeling';
import type { Block, Doc } from './print';

const partyLines = (p: Party | Customer) => [p.name, ...p.address.split('\n'), 'town' in p && !p.address.includes(p.town) ? p.town : '', p.phone].filter(Boolean);

/** 13 dozen and 5 loose pieces: "13 Doz, 5 Nos". Different units are never added together. */
export function unitTotals(lines: { unit_label: string; unit_pcs: number; pcs: number }[]): string {
  const m = new Map<string, { l: string; u: number; n: number }>();
  for (const x of lines) { const k = x.unit_label + x.unit_pcs, e = m.get(k) ?? { l: x.unit_label, u: x.unit_pcs, n: 0 }; e.n += x.pcs; m.set(k, e); }
  return [...m.values()].map((e) => `${formatQty(e.n, e.u)} ${e.l}`).join(', ');
}

export function billDoc(i: Invoice, details: Company, customer: Customer): Doc {
  const company = printedCompany(details);
  const sum = calcInvoice(i.lines, { mode: i.discount_mode, value: i.discount_value, show: i.discount_show });
  const shown = i.discount_show !== 'hidden' && sum.discount > 0;
  const rows = i.lines.map((l, k) => {
    const x = sum.lines[k], rate = i.discount_show === 'hidden' ? x.netRate : l.rate_cents, amount = i.discount_show === 'hidden' ? x.net : x.amount;
    return { qty: `${formatQty(l.pcs, l.unit_pcs)} ${l.unit_label}`, text: l.description, rate: formatMoney(rate), amount: formatMoney(amount) };
  });
  const totals: Extract<Block, { t: 'totals' }>['rows'] = [];
  if (shown) {
    totals.push({ label: 'Total', value: formatMoney(sum.gross) }, ...(i.discount_show === 'full' && sum.parts.length ? sum.parts.map((p) => ({ label: `Discount ${formatPercent(p.bp)}%${p.base !== sum.gross ? ` on ${formatMoney(p.base)}` : ''}`, value: '- ' + formatMoney(p.discount) })) : [{ label: 'Discount', value: '- ' + formatMoney(sum.discount) }]));
  }
  totals.push({ label: shown ? 'Amount to pay' : 'Total', value: 'Rs ' + formatMoney(sum.total), strong: true });
  const blocks: Block[] = [
    { t: 'table', cols: [{ label: 'Qty', w: 15 }, { label: 'Description', w: 49 }, { label: 'Rate', w: 15, right: true }, { label: 'Rs.', w: 21, right: true }], rows: rows.map((r) => [r.qty, r.text, r.rate, r.amount]), slim: rows.map((r) => ({ main: r.text, sub: `${r.qty} @ ${r.rate}`, right: r.amount })) },
    { t: 'totals', rows: totals }, { t: 'text', text: 'Total quantity: ' + unitTotals(i.lines) },
  ];
  if (i.notes) blocks.push({ t: 'text', text: i.notes });
  const own = !!i.show_company;
  if (own && company.bank) blocks.push({ t: 'text', text: company.bank });
  return {
    file: `${i.number} ${customer.name}`, heading: (i.void ? 'CANCELLED ' : '') + i.title, company: own ? company : null, blocks,
    meta: [['No', i.number], ['Date', niceDate(i.date)], ...(i.due_date ? ([['Pay before', niceDate(i.due_date)]] as [string, string][]) : [])],
    to: { label: 'M/s', lines: partyLines(customer) }, signs: ['Received by', own ? `For ${company.name}` : 'Issued by'], footer: own ? company.footer : '',
  };
}

function sheetBlock(s: Sheet, qty: (c: Sheet['cells'][number]) => number): Block {
  const m = new Map(s.cells.map((c) => [`${c.r}|${c.c}`, qty(c)])), sum = summarise(s.layout, s.cells, qty), f = (n?: number) => (n ? formatQty(n, s.unit_pcs) : '');
  return { t: 'grid', title: s.title, layout: s.layout, value: (r, c) => f(m.get(`${r}|${c}`)), sum: (a, b) => f(sum.get(a, b)), total: f(sum.total) || '0', unitLabel: s.unit_label };
}
export function orderDoc(o: Order, details: Company, party: Party | Customer): Doc {
  const company = printedCompany(details), buy = o.kind === 'supplier';
  return {
    file: `${o.number} ${buy ? company.name : party.name}`, heading: 'ORDER', company, to: { label: buy ? 'To' : 'Dealer', lines: partyLines(party) },
    meta: [['No', o.number], ['Date', niceDate(o.date)], ...(o.due_date ? ([['Needed by', niceDate(o.due_date)]] as [string, string][]) : [])],
    // A supplier must see what was asked for; a customer's sheet shows what they are getting.
    blocks: [...o.sheets.filter((s) => s.cells.length).map((s) => sheetBlock(s, buy ? (c) => c.o : found)), ...(o.notes ? [{ t: 'text', text: o.notes } as Block] : [])],
  };
}
export const blankSheetDoc = (p: Product, unitLabel: string): Doc => ({
  file: `${p.name} order sheet`, heading: `${p.name.toUpperCase()} ORDERS`, company: null, meta: [['Date', '________________']], to: { label: 'Dealer name', lines: ['______________________________'] },
  blocks: [{ t: 'grid', title: p.name, layout: p.layout, value: () => '', sum: () => '', total: '', unitLabel }],
});
const METHOD = { cash: 'Cash', cheque: 'Cheque', bank: 'Bank transfer', return: 'Goods returned' };
export const methodName = (m: Payment['method']) => METHOD[m];
export function receiptDoc(p: Payment, details: Company, party: Party | Customer, balance: number | null): Doc {
  const company = printedCompany(details);
  const rows = [{ label: 'Paid by', value: METHOD[p.method] }];
  if (p.cheque_no) rows.push({ label: 'Cheque no', value: p.cheque_no }, { label: 'Cheque date', value: niceDate(p.cheque_date) });
  if (p.bank) rows.push({ label: 'Bank', value: p.bank });
  return {
    file: `${p.number} ${party.name}`, heading: p.direction === 'in' ? 'RECEIPT' : 'PAYMENT VOUCHER', company, meta: [['No', p.number], ['Date', niceDate(p.date)]], to: { label: p.direction === 'in' ? 'Received from' : 'Paid to', lines: partyLines(party) },
    blocks: [{ t: 'totals', rows: [...rows, { label: 'Amount', value: 'Rs ' + formatMoney(p.amount_cents), strong: true }, ...(balance === null ? [] : [{ label: 'Balance now', value: 'Rs ' + formatMoney(balance) }])] }, ...(p.notes ? [{ t: 'text', text: p.notes } as Block] : [])],
    signs: ['Received by'],
  };
}
export interface StatementRow { date: string; text: string; debit: number; credit: number }
export function statementRows(opening: number, invoices: any[], payments: Payment[], from: string) {
  const all: StatementRow[] = [
    ...invoices.filter((i) => !i.void).map((i) => ({ date: i.date, text: `Bill ${i.number}`, debit: i.total_cents, credit: 0 })),
    ...payments.filter((p) => !p.void && p.cheque_status !== 'bounced').map((p) => ({ date: p.date, text: `${METHOD[p.method]} ${p.number}${p.cheque_no ? `, cheque ${p.cheque_no} dated ${niceDate(p.cheque_date)}` : ''}`, debit: 0, credit: p.amount_cents })),
  ].sort((a, b) => a.date.localeCompare(b.date) || b.debit - a.debit);
  const before = all.filter((r) => from && r.date < from);
  return { start: before.reduce((a, r) => a + r.debit - r.credit, opening), rows: all.filter((r) => !from || r.date >= from) };
}
export function statementDoc(c: Customer, details: Company, start: number, rows: StatementRow[], today: string): Doc {
  const company = printedCompany(details);
  let bal = start;
  const body = rows.map((r) => ({ ...r, bal: (bal += r.debit - r.credit) })), m = (n: number) => (n ? formatMoney(n) : '');
  return {
    file: `Statement ${c.name}`, heading: 'STATEMENT', company, meta: [['Date', niceDate(today)]], to: { label: 'M/s', lines: partyLines(c) },
    blocks: [
      { t: 'table', cols: [{ label: 'Date', w: 14 }, { label: 'Details', w: 41 }, { label: 'Billed', w: 15, right: true }, { label: 'Paid', w: 15, right: true }, { label: 'Balance', w: 15, right: true }], rows: [['', 'Balance brought forward', '', '', formatMoney(start)], ...body.map((r) => [niceDate(r.date), r.text, m(r.debit), m(r.credit), formatMoney(r.bal)])],
        slim: [{ main: 'Balance brought forward', right: formatMoney(start) }, ...body.map((r) => ({ main: `${niceDate(r.date)} ${r.text}`, sub: r.debit ? 'Billed ' + m(r.debit) : 'Paid ' + m(r.credit), right: formatMoney(r.bal) }))] },
      { t: 'totals', rows: [{ label: 'Balance to pay', value: 'Rs ' + formatMoney(bal), strong: true }] }, ...(company.bank ? [{ t: 'text', text: company.bank } as Block] : []),
    ],
  };
}

/** One person's month: what was given, what came back, transport and pay, with the signature when there is one. */
export function labelDoc(s: LabelSheet, details: Company, signature: string | null): Doc {
  const company = printedCompany(details), inMonth = (x: { date: string }) => x.date.slice(0, 7) === s.month, back = s.receipts.filter(inMonth), fares = s.fares.filter(inMonth), pays = s.payments.filter((p) => p.month === s.month);
  const given = s.batches.flatMap((b) => b.lines.map((l) => ({ date: b.date, no: b.number, text: l.description, pcs: l.pcs, back: l.back_pcs, left: l.pcs - l.back_pcs - l.lost_pcs, lost: l.lost_pcs })));
  const got = back.flatMap((r) => r.lines.map((l) => ({ date: r.date, no: l.number, text: l.description, pcs: l.pcs, lost: l.lost_pcs }))), blocks: Block[] = [];
  if (given.length) blocks.push({ t: 'text', text: 'Given for labeling' }, { t: 'table', cols: [{ label: 'Date', w: 14 }, { label: 'No', w: 14 }, { label: 'Item', w: 39 }, { label: 'Dozens', w: 11, right: true }, { label: 'Back', w: 11, right: true }, { label: 'Still out', w: 11, right: true }],
    rows: given.map((g) => [niceDate(g.date), g.no, g.text + (g.lost ? ` (${doz(g.lost)} lost)` : ''), formatQty(g.pcs, 12), formatQty(g.back, 12), g.left ? formatQty(g.left, 12) : '']), slim: given.map((g) => ({ main: `${niceDate(g.date)} ${g.text}`, sub: `Back ${doz(g.back)}`, right: doz(g.pcs) })) });
  const mats = s.batches.filter((b) => b.materials.length).map((b) => `${niceDate(b.date)} ${b.number}: ${b.materials.map((m) => `${m.name} ${m.qty}`).join(', ')}`);
  if (mats.length) blocks.push({ t: 'text', text: 'Materials given\n' + mats.join('\n') });
  if (got.length) blocks.push({ t: 'text', text: 'Received and checked' }, { t: 'table', cols: [{ label: 'Date', w: 16 }, { label: 'No', w: 16 }, { label: 'Item', w: 52 }, { label: 'Dozens', w: 16, right: true }],
    rows: got.map((g) => [niceDate(g.date), g.no, g.text + (g.lost ? ` (${doz(g.lost)} lost)` : ''), formatQty(g.pcs, 12)]), foot: ['', '', 'Total this month', formatQty(back.reduce((a, r) => a + r.pcs, 0), 12)], slim: got.map((g) => ({ main: `${niceDate(g.date)} ${g.text}`, right: doz(g.pcs) })) });
  if (fares.length) blocks.push({ t: 'text', text: 'Transport' }, { t: 'table', cols: [{ label: 'Date', w: 16 }, { label: 'Paid by', w: 58 }, { label: 'Rs.', w: 26, right: true }], rows: fares.map((f) => [niceDate(f.date), (f.paid_by === 'company' ? 'Company' : s.worker.name) + (f.notes ? `, ${f.notes}` : ''), formatMoney(f.amount_cents)]), slim: fares.map((f) => ({ main: `${niceDate(f.date)} ${f.paid_by === 'company' ? 'Company' : s.worker.name}`, right: formatMoney(f.amount_cents) })) });
  for (const p of pays) blocks.push({ t: 'totals', rows: [{ label: `${doz(p.pcs)} at ${formatMoney(p.rate_cents)}`, value: formatMoney(p.work_cents) }, ...(p.fares_cents ? [{ label: 'Transport given back', value: formatMoney(p.fares_cents) }] : []), { label: `Paid ${niceDate(p.date)}`, value: 'Rs ' + formatMoney(p.amount_cents), strong: true }] });
  if (!pays.length && s.due?.total_cents) blocks.push({ t: 'totals', rows: [{ label: `${doz(s.due.pcs)} at ${formatMoney(s.rate_cents!)}`, value: formatMoney(s.due.work_cents) }, ...(s.due.fares_cents ? [{ label: 'Transport to give back', value: formatMoney(s.due.fares_cents) }] : []), { label: 'Not paid yet', value: 'Rs ' + formatMoney(s.due.total_cents), strong: true }] });
  return { file: `Labeling ${s.worker.name} ${s.month}`, heading: 'LABELING SHEET', company, meta: [['Month', monthName(s.month)]], to: { label: 'Name', lines: [s.worker.name, s.worker.phone].filter(Boolean) }, blocks, signs: ['Checked by', 'Received by'], signed: signature };
}
