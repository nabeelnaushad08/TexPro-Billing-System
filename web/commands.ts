// Carries out what the assistant understood. Everything goes through the same addresses as the screens, so the server
// allows exactly what this person's own sign-in allows. Anything that changes a record comes back as a question first.
import { formatMoney, formatQty, niceDate, today } from '../shared/calc';
import { type Action, type Page, match } from '../shared/assistant';
import type { Perm } from '../shared/access';
import type { Alert } from '../shared/types';
import { get, newId, post, put } from './api';
import { type Boot, nav, unsaved } from './store';
import { every } from './pages/Stock';
import { ORDER_STATUS, billState } from './ui';

export interface Reply {
  say: string;
  /** Lines to press. */
  links?: { label: string; to: string }[];
  /** Something to choose between; saying its name or "first" picks it. */
  pick?: { label: string; run: () => Promise<Reply> }[];
  /** A change that waits for a clear yes. */
  ask?: { yes: string; run: () => Promise<Reply> };
}
interface World { boot: Boot; can: (...p: Perm[]) => boolean; refresh: () => void }
const PATH: Record<Page, [string, Perm[]]> = {
  home: ['/', []], orders: ['/orders', ['orders.view']], bills: ['/bills', ['bills.view']], customers: ['/customers', ['customers.view']], cheques: ['/cheques', ['payments.view', 'suppliers.money']], payments: ['/payments', ['payments.view', 'suppliers.money']],
  stock: ['/stock', ['stock.view']], buying: ['/buying', ['buying.view']], suppliers: ['/suppliers', ['suppliers.view']], products: ['/products', ['prices.view']], expenses: ['/expenses', ['expenses.edit']], reports: ['/reports', ['reports.view']], settings: ['/settings', []],
};
const CHEQUE: Record<string, string> = { in_hand: 'in hand', deposited: 'banked', cleared: 'passed', bounced: 'returned' };
const NOT_YOU = { say: 'Your sign-in does not allow that. Ask the owner if you need it.' };
const rs = (cents: number) => `${formatMoney(cents).replace(/\.00$/, '')} rupees`;
const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`;
export const HELP = 'You can say: open bills. Check order 12. Check my reminders. How much does a shop owe. Stock of a product. New order for a shop. Received 5000 cash from a shop. Mark cheque 456 as banked. Who owes the most. Sales this month.';
/** Leaves the page only when nothing on it would be lost. */
const go = (to: string): boolean => { if (unsaved.on) return false; if (location.pathname + location.search !== to) nav(to); return true; };
const KEEP: Reply = { say: 'This page has changes that are not saved. Save them first, then ask me again.' };
const at = (to: string, say: string, more: Partial<Reply> = {}): Reply => (go(to) ? { say, ...more } : KEEP);

export async function carryOut(a: Action, w: World): Promise<Reply> {
  const { boot, can } = w;
  const party = async (kind: 'customer' | 'supplier', name: string | undefined, then: (p: { id: string; name: string }) => Promise<Reply> | Reply): Promise<Reply> => {
    if (!name) return { say: `Which ${kind}? Say it again with the name.` };
    if (!can(kind === 'customer' ? 'customers.view' : 'suppliers.view')) return NOT_YOU;
    const { one, some } = match(name, (kind === 'customer' ? boot.customers : boot.suppliers).filter((x) => x.active));
    if (one) return then(one);
    if (!some.length) return { say: `I cannot find a ${kind} called ${name}.`, links: [{ label: kind === 'customer' ? 'All customers' : 'All suppliers', to: `/${kind}s` }] };
    return { say: `Which one: ${some.map((x) => x.name).join(', or ')}?`, pick: some.map((x) => ({ label: x.name, run: async () => then(x) })) };
  };
  /** Finds an order, bill or cheque by its spoken number, "latest", or the one on the screen. */
  const record = async (kind: 'order' | 'bill' | 'cheque', then: (r: any) => Promise<Reply> | Reply): Promise<Reply> => {
    if (!can(...(({ order: ['orders.view', 'buying.view'], bill: ['bills.view'], cheque: ['payments.view', 'suppliers.money'] }) as Record<string, Perm[]>)[kind])) return NOT_YOU;
    if (a.ref === 'this') {
      const m = /^\/(orders|buying|bills)\/([\w-]+)$/.exec(location.pathname);
      if (!m || m[2] === 'new' || (kind === 'bill') !== (m[1] === 'bills') || kind === 'cheque') return { say: `Open the ${kind} first, or say its number.` };
      const x = await get((kind === 'bill' ? 'invoices/' : 'orders/') + m[2]); return then({ ...x, name: x.party_name ?? x.customer_name ?? boot.customers.find((c) => c.id === x.customer_id)?.name });
    }
    if (!a.ref) return { say: `Which ${kind}? Say its number.` };
    const look = async (pid?: string): Promise<Reply> => {
      const list = await get<any[]>(`assistant/find?${new URLSearchParams({ kind, ref: a.ref!, ...(pid ? { party: pid } : {}) })}`);
      if (!list.length) return { say: a.ref === 'latest' ? `There is no ${kind} yet.` : `I cannot find ${kind} ${a.ref}.` };
      if (list.length === 1) return then(list[0]);
      return { say: `There are ${list.length}. Which one: ${list.map((x) => `${x.number}, ${x.name}`).join('; or ')}?`, pick: list.map((x) => ({ label: `${x.number}, ${x.name}`, run: async () => then(x) })) };
    };
    return a.name ? party('customer', a.name, (p) => look(p.id)) : look();
  };
  const change = (question: string, yes: string, run: () => Promise<string>, to?: string): Reply => (unsaved.on ? KEEP : { say: question, ask: { yes, run: async () => { const say = await run(); if (to) go(to); w.refresh(); return { say }; } } });

  switch (a.action) {
    case 'help': return { say: HELP };
    case 'yes': case 'no': return { say: a.action === 'no' ? 'All right.' : 'There is nothing to confirm.' };
    case 'back': if (unsaved.on) return KEEP; history.back(); return { say: 'Going back.' };
    case 'open_page': { const [to, need] = PATH[a.page!]; return need.length && !can(...need) ? NOT_YOU : at(to, `Opening ${a.page === 'buying' ? 'buying orders' : a.page}.`); }
    case 'reminders': {
      const l = await get<Alert[]>('alerts'), now = l.filter((x) => x.level === 'now').length;
      if (!l.length) return { say: 'There are no reminders now.' };
      return { say: `${many(l.length, 'reminder')}${now ? `, ${now} urgent` : ''}. ${l.slice(0, 3).map((x) => x.text).join('. ')}.${l.length > 3 ? ` And ${l.length - 3} more.` : ''}`, links: l.slice(0, 12).map((x) => ({ label: `${x.text}. ${x.detail}`, to: x.link })) };
    }
    case 'today': {
      const d = await get('dashboard'), s: string[] = [];
      if (d.sales) s.push(`${many(d.sales.n, 'bill')} today for ${rs(d.sales.today)}`);
      if (d.got) s.push(`${rs(d.got.today)} received`);
      if (d.orders) s.push(`${many((d.orders.open ?? 0) + (d.orders.checked ?? 0) + (d.orders.billed ?? 0), 'order')} not finished`);
      s.push(many(d.alerts.length, 'reminder')); return { say: s.join('. ') + '.' };
    }
    case 'sales': {
      if (!can('reports.view')) return NOT_YOU;
      const to = a.to ?? today(), from = a.from && a.from <= to ? a.from : to.slice(0, 8) + '01', r = await get(`reports?from=${from}&to=${to}`);
      return { say: `From ${niceDate(from)} to ${niceDate(to)}: ${many(r.totals.n, 'bill')} for ${rs(r.totals.total)}.`, links: [{ label: 'Open reports', to: '/reports' }] };
    }
    case 'who_owes': {
      if (!can('customers.money')) return NOT_YOU;
      const l = (await get<any[]>('customers/balances')).filter((x) => x.balance > 0).sort((x, y) => y.balance - x.balance), name = (id: string) => boot.customers.find((c) => c.id === id)?.name ?? '';
      if (!l.length) return { say: 'Nobody owes you anything now.' };
      return { say: `${many(l.length, 'shop owes', 'shops owe')} ${rs(l.reduce((s, x) => s + x.balance, 0))} in all. The most: ${l.slice(0, 3).map((x) => `${name(x.id)}, ${rs(x.balance)}`).join('. ')}.`, links: l.slice(0, 8).map((x) => ({ label: `${name(x.id)}: Rs ${formatMoney(x.balance)}`, to: '/customers/' + x.id })) };
    }
    case 'list_orders': {
      if (!can('orders.view')) return NOT_YOU;
      const st = a.status ?? 'active', l = (await get<any[]>('orders?kind=customer' + (['active', 'open', 'checked', 'billed'].includes(st) ? '' : '&all=1'))).filter((o) => (st === 'active' ? ['open', 'checked', 'billed'].includes(o.status) : o.status === st));
      return at('/orders?show=' + st, `${many(l.length, 'order')} ${st === 'active' ? 'not finished' : ORDER_STATUS[st][0].toLowerCase()}.${l.length ? ` ${l.slice(0, 3).map((o) => `${o.number}, ${o.party_name}`).join('. ')}.` : ''}`);
    }
    case 'search': {
      const l = await get<any[]>('search?q=' + encodeURIComponent(a.text!)), to = (x: any) => (x.kind.startsWith('cheque') ? '/cheques' : x.kind === 'buying' ? `/buying/${x.id}` : `/${x.kind}s/${x.id}`);
      if (l.length === 1) return at(to(l[0]), `I found ${l[0].title}.`);
      if (l.length) return { say: `I found ${l.length} for ${a.text}.`, links: l.map((x) => ({ label: `${x.title}  ${x.detail}`, to: to(x) })) };
      const near = match(a.text!, boot.customers).some; return near.length ? { say: `Nothing is called exactly ${a.text}. Did you mean ${near.map((x) => x.name).join(', or ')}?`, links: near.map((x) => ({ label: x.name, to: '/customers/' + x.id })) } : { say: `I found nothing for ${a.text}.` };
    }
    case 'new_order': return !can('orders.edit') ? NOT_YOU : a.name ? party('customer', a.name, (p) => at('/orders/new?customer=' + p.id, `A new order for ${p.name}. Fill in the sheet and save it.`)) : at('/orders/new', 'A new order. Choose the shop.');
    case 'new_bill': return !can('bills.edit') ? NOT_YOU : a.name ? party('customer', a.name, (p) => at('/bills/new?customer=' + p.id, `A new bill for ${p.name}. Fill it in and save it.`)) : at('/bills/new', 'A new bill. Choose the shop.');
    case 'check':
      if (a.kind === 'customer') return party('customer', a.name, async (p) => {
        if (unsaved.on) return KEEP;
        const d = await get('customers/' + p.id), open = d.orders?.filter((o: any) => ['open', 'checked', 'billed'].includes(o.status)).length;
        return at('/customers/' + p.id, `${p.name}${d.balance === null ? '' : d.balance > 0 ? ` owes ${rs(d.balance)}` : d.balance < 0 ? ` has paid ${rs(-d.balance)} too much` : ' owes nothing'}.${d.pending ? ` ${rs(d.pending)} of cheques have not passed yet.` : ''}${open ? ` ${many(open, 'order')} not finished.` : ''}`);
      });
      if (a.kind === 'supplier') return party('supplier', a.name, async (p) => { const d = await get('suppliers/' + p.id); return at('/suppliers/' + p.id, `${p.name}.${d.balance === null ? '' : d.balance > 0 ? ` You owe them ${rs(d.balance)}.` : ' You owe them nothing.'}`); });
      if (a.kind === 'product') {
        if (!can('stock.view')) return NOT_YOU;
        const { one, some } = match(a.name ?? '', boot.products.filter((p) => p.active));
        const tell = async (p: Boot['products'][number]) => {
          if (!p.track_stock) return at('/stock?p=' + p.id, `Stock is not counted for ${p.name} yet. Count what is in the store once, on this page.`);
          const l = every(p, await get('stock')), n = l.reduce((s, x) => s + x.pcs, 0), u = boot.units.find((x) => x.key === p.unit_key) ?? boot.units[0], k = (s: string) => l.filter((x) => x.state === s).length;
          const notes = [k('low') && `${many(k('low'), 'size')} running low`, k('none') && `${many(k('none'), 'size')} finished`, k('wrong') && `${many(k('wrong'), 'size')} to count again`, k('new') && `${many(k('new'), 'size')} not counted yet`].filter(Boolean);
          return at('/stock?p=' + p.id, `${p.name}: ${n < 0 ? 'minus ' : ''}${formatQty(Math.abs(n), u.pcs)} ${u.label.toLowerCase()} in stock.${notes.length ? ` ${notes.join(', ')}.` : ''}`);
        };
        return one ? tell(one) : some.length ? { say: `Which one: ${some.map((x) => x.name).join(', or ')}?`, pick: some.map((x) => ({ label: x.name, run: () => tell(x) })) } : { say: `I cannot find a product called ${a.name}.` };
      }
      if (a.kind === 'order' && a.ref === 'this' && location.pathname.startsWith('/bills/')) a.kind = 'bill';
      if (a.kind === 'cheque') return record('cheque', (q) => at('/cheques', `Cheque ${q.number} ${q.direction === 'in' ? 'from' : 'to'} ${q.name}, ${rs(q.amount_cents)}, dated ${niceDate(q.date)}. It is ${CHEQUE[q.status]}.`));
      if (a.kind === 'bill') return record('bill', async (b) => {
        if (unsaved.on && a.ref !== 'this') return KEEP;
        const i = await get('invoices/' + b.id), left = i.total_cents - (i.paid_cents ?? 0), [state] = billState(i, today()), say = `Bill ${i.number} for ${b.name}, ${niceDate(i.date)}, ${rs(i.total_cents)}. ${state}.${!i.void && left > 0 && left < i.total_cents ? ` ${rs(left)} still to pay.` : ''}`;
        return a.ref === 'this' ? { say } : at('/bills/' + b.id, say);
      });
      return record('order', async (r) => {
        const o = await get('orders/' + r.id), buy = o.kind === 'supplier', pcs = o.sheets.reduce((s: number, x: any) => s + x.cells.reduce((t: number, y: any) => t + (y.s ?? y.o), 0), 0);
        const say = `${buy ? 'Buying order' : 'Order'} ${o.number}, ${o.party_name}, ${niceDate(o.date)}. ${many(o.sheets.length, 'sheet')}, ${formatQty(pcs, 12)} dozen. ${buy && o.status === 'open' ? 'Not sent' : ORDER_STATUS[o.status][0]}.${o.due_date && !['delivered', 'cancelled', 'received'].includes(o.status) ? ` Needed by ${niceDate(o.due_date)}.` : ''}`;
        return a.ref === 'this' ? { say } : at(`/${buy ? 'buying' : 'orders'}/${o.id}`, say);
      });
    case 'order_status': return record('order', (o) => {
      const word = a.status === 'open' ? 'Reopen' : a.status === 'cancelled' ? 'Cancel' : 'Mark as delivered';
      return change(`${word} order ${o.number} for ${o.name}?`, word, async () => { await post(`orders/${o.id}/status`, { status: a.status }); return `Order ${o.number} is ${a.status === 'open' ? 'open again' : a.status}.`; }, `/${o.kind === 'supplier' ? 'buying' : 'orders'}/${o.id}`);
    });
    case 'cheque_status': return record('cheque', (q) => change(`Mark cheque ${q.number} ${q.direction === 'in' ? 'from' : 'to'} ${q.name}, ${rs(q.amount_cents)}, as ${CHEQUE[a.status!]}?`, `Mark as ${CHEQUE[a.status!]}`,
      async () => { await post(`payments/${q.id}/cheque`, { status: a.status }); return `Cheque ${q.number} is marked as ${CHEQUE[a.status!]}.`; }, '/cheques'));
    case 'receive_payment':
      if (!can('payments.edit')) return NOT_YOU;
      return party('customer', a.name, (p) => {
        if (a.method === 'cheque') return at('/customers/' + p.id, `A cheque needs its number and date. Press Receive payment on this page for ${p.name}.`);
        if (!a.amount) return { say: `How much did ${p.name} pay? Say it all again, like: received 5000 cash from ${p.name}.` };
        const cents = Math.round(a.amount * 100), pid = newId(), how = a.method === 'bank' ? 'by bank transfer' : 'in cash';
        return change(`Save ${rs(cents)} ${how} received from ${p.name}, dated today?`, 'Save the payment', async () => {
          const r = await put('payments/' + pid, { direction: 'in', customer_id: p.id, invoice_id: null, amount_cents: cents, method: a.method === 'bank' ? 'bank' : 'cash', date: today(), bank: '', notes: '' });
          return `Saved. Receipt ${r.number}, ${rs(cents)} from ${p.name}.`;
        }, '/customers/' + p.id);
      });
    case 'add_expense': {
      if (!can('expenses.edit')) return NOT_YOU;
      if (!a.amount || !(a.text ?? a.name)) return { say: 'Say the amount and what it was for, like: add expense 2000 for petrol.' };
      const cents = Math.round(a.amount * 100), t = (a.text ?? a.name)!.slice(0, 60), what = t[0].toUpperCase() + t.slice(1), eid = newId();
      return change(`Save an expense of ${rs(cents)} for ${what}, dated today?`, 'Save the expense', async () => { await put('expenses/' + eid, { date: today(), category: what, amount_cents: cents, notes: '' }); return `Saved. ${rs(cents)} for ${what}.`; }, '/expenses');
    }
  }
  return { say: 'I did not understand that. Say help to hear what I can do.' };
}
