import { type AppEnv, type Ctx, type Handler, HttpError, markNow, need, newMark, ownerOnly, sha256 } from './lib';
import type { Perm } from '../shared/access';
import * as auth from './auth';
import * as cat from './catalog';
import * as ord from './orders';
import * as inv from './invoices';
import * as mon from './money';
import * as stk from './stock';
import * as pic from './pictures';
import * as profit from './profit';
import * as push from './push';
import * as bak from './backup';
import * as drv from './gdrive';
import * as asst from './assistant';
export { BackupJob } from './backup';
import * as camp from './campaigns';
import { tick } from './sending';
import * as own from './owners';
import { publicPage } from './page';
import { hook } from './whatsapp';
import { type WaBox, unlock } from './vault';
import * as del from './deliveries';
import * as lab from './labeling';
import * as prt from './printing';
export { PrintRelay } from './printing';
import { alertsFor, dashboard } from './dashboard';

const ID = '([A-Za-z0-9_-]{1,64})';
// Every address says who may use it: 'any' signed-in person, only the 'owner', or people with (one of) the permissions named.
// Handlers check further with need() and can() where it depends on what is being saved.
type Who = 'any' | 'owner' | Perm | Perm[];
const routes: [string, RegExp, Who, Handler][] = ([
  ['GET', 'bootstrap', 'any', cat.bootstrap],
  ['PUT', 'settings', 'settings.edit', cat.saveSettings],
  ['POST', 'password', 'any', auth.changePassword],
  ['GET', 'users', 'owner', auth.listUsers],
  ['PUT', `users/${ID}`, 'owner', auth.saveUser],
  ['PUT', `products/${ID}`, 'products.edit', cat.saveProduct],
  ['PUT', `products/${ID}/picture`, 'products.edit', pic.savePicture],
  ['POST', `products/${ID}/picture/remove`, 'products.edit', pic.removePicture],
  ['GET', `pictures/${ID}/(small|large)/${ID}`, pic.SEES_PRODUCTS, pic.getPicture],
  ['GET', 'customers/balances', 'customers.money', cat.customerBalances],
  ['GET', `customers/${ID}`, 'customers.view', cat.customerDetail],
  ['PUT', `customers/${ID}`, 'customers.edit', cat.saveCustomer],
  ['PUT', `customers/${ID}/discounts`, 'customers.money', cat.saveCustomerDiscounts],
  ['GET', `customers/${ID}/prices`, 'prices.view', cat.customerPrices],
  ['PUT', `customers/${ID}/prices`, 'prices.special', cat.saveCustomerPrices],
  ['GET', 'suppliers/balances', 'suppliers.money', cat.supplierBalances],
  ['GET', `suppliers/${ID}`, 'suppliers.view', cat.supplierDetail],
  ['PUT', `suppliers/${ID}`, 'suppliers.edit', cat.saveSupplier],
  ['GET', 'orders', ['orders.view', 'buying.view'], ord.listOrders],
  ['GET', 'orders/waiting', 'buying.edit', ord.waiting],
  ['GET', `orders/${ID}`, ['orders.view', 'buying.view'], ord.getOrder],
  ['PUT', `orders/${ID}`, ['orders.edit', 'orders.check', 'buying.edit'], ord.saveOrder],
  ['POST', `orders/${ID}/status`, ['orders.cancel', 'deliveries.assign', 'buying.edit'], ord.setOrderStatus],
  ['GET', 'stock', 'stock.view', stk.stock],
  ['GET', 'stock/open', 'stock.view', stk.openStock],
  ['GET', `stock/${ID}/history`, 'stock.view', stk.stockHistory],
  ['POST', `stock/${ID}/count`, 'stock.count', stk.countStock],
  ['GET', `orders/${ID}/deliveries`, ['orders.view', 'buying.view', 'deliveries.assign'], del.orderDeliveries],
  ['GET', 'deliveries', ['deliveries.do', 'deliveries.assign'], del.listDeliveries],
  ['GET', 'delivery-people', 'deliveries.assign', del.deliveryPeople],
  ['GET', `deliveries/${ID}`, ['deliveries.do', 'deliveries.assign'], del.getDelivery],
  ['PUT', `deliveries/${ID}`, 'deliveries.assign', del.saveDelivery],
  ['POST', `deliveries/${ID}/step`, ['deliveries.do', 'deliveries.assign'], del.stepDelivery],
  ['POST', `deliveries/${ID}/keep-spot`, 'deliveries.assign', del.keepSpot],
  ['POST', `deliveries/${ID}/items`, ['deliveries.do', 'deliveries.assign'], del.addItem],
  ['POST', `deliveries/${ID}/items/${ID}/remove`, ['deliveries.do', 'deliveries.assign'], del.removeItem],
  ['GET', 'delivery-items/waiting', 'payments.edit', del.waitingItems],
  ['POST', `delivery-items/${ID}/receive`, ['deliveries.assign', 'payments.edit'], del.receiveItem],
  ['GET', 'labeling', 'labeling.manage', lab.overview],
  ['GET', 'labeling/mine', 'labeling.do', lab.mine],
  ['GET', `labeling/workers/${ID}`, 'labeling.manage', lab.workerSheet],
  ['PUT', 'labeling/settings', 'labeling.pay', lab.saveSettings],
  ['PUT', `labeling/batches/${ID}`, 'labeling.manage', lab.saveBatch],
  ['POST', `labeling/batches/${ID}/cancel`, 'labeling.manage', lab.cancelBatch],
  ['PUT', `labeling/receipts/${ID}`, 'labeling.manage', lab.receive],
  ['POST', `labeling/receipts/${ID}/remove`, 'labeling.manage', lab.removeReceipt],
  ['PUT', `labeling/fares/${ID}`, 'labeling.manage', lab.saveFare],
  ['POST', `labeling/fares/${ID}/remove`, 'labeling.manage', lab.removeFare],
  ['POST', 'labeling/done', 'labeling.do', lab.markDone],
  ['PUT', `labeling/payments/${ID}`, 'labeling.pay', lab.pay],
  ['GET', `labeling/payments/${ID}`, ['labeling.do', 'labeling.pay'], lab.getPayment],
  ['POST', `labeling/payments/${ID}/sign`, ['labeling.do', 'labeling.pay'], lab.sign],
  ['POST', `labeling/payments/${ID}/remove`, 'payments.remove', lab.removePayment],
  ['POST', 'place', ['customers.edit', 'suppliers.edit', 'deliveries.assign'], del.resolvePlace],
  ['GET', 'invoices', 'bills.view', inv.listInvoices],
  ['GET', `invoices/${ID}`, 'bills.view', inv.getInvoice],
  ['PUT', `invoices/${ID}`, 'bills.edit', inv.saveInvoice],
  ['GET', `invoices/${ID}/versions`, 'bills.view', inv.invoiceVersions],
  ['POST', `invoices/${ID}/void`, 'bills.cancel', inv.voidInvoice],
  ['GET', 'payments', ['payments.view', 'suppliers.money'], mon.listPayments],
  ['PUT', `payments/${ID}`, ['payments.edit', 'suppliers.money'], mon.savePayment],
  ['GET', `payments/${ID}/goods`, ['payments.view', 'suppliers.money'], stk.getGoods],
  ['POST', `payments/${ID}/goods`, ['payments.edit', 'suppliers.money'], stk.saveGoods],
  ['POST', `payments/${ID}/void`, 'payments.remove', mon.voidPayment],
  ['POST', `payments/${ID}/cheque`, ['payments.edit', 'suppliers.money'], mon.chequeStatus],
  ['PUT', `supplier-bills/${ID}`, 'suppliers.money', mon.saveSupplierBill],
  ['POST', `supplier-bills/${ID}/void`, 'payments.remove', (c) => mon.voidRow(c, 'supplier_bills')],
  ['GET', 'expenses', 'expenses.edit', mon.listExpenses],
  ['PUT', `expenses/${ID}`, 'expenses.edit', mon.saveExpense],
  ['POST', `expenses/${ID}/void`, 'payments.remove', (c) => mon.voidRow(c, 'expenses')],
  ['GET', 'campaigns', 'campaigns.send', camp.overview],
  ['POST', 'campaigns/audience', 'campaigns.send', camp.who],
  ['GET', `campaigns/${ID}`, 'campaigns.send', camp.detail],
  ['PUT', `campaigns/${ID}`, 'campaigns.send', camp.saveCampaign],
  ['POST', `campaigns/${ID}/stop`, 'campaigns.send', camp.stopCampaign],
  ['POST', `campaigns/${ID}/hand`, 'campaigns.send', camp.byHand],
  ['POST', `campaigns/${ID}/test`, 'campaigns.send', camp.testMail],
  ['POST', `campaign-sends/${ID}`, 'campaigns.send', camp.handSent],
  ['POST', 'campaign-media', 'campaigns.send', camp.addMedia],
  ['GET', `contact-lists/${ID}`, 'campaigns.send', camp.getList],
  ['PUT', `contact-lists/${ID}`, 'campaigns.send', camp.saveList],
  ['POST', `contact-lists/${ID}/delete`, 'campaigns.send', camp.deleteList],
  ['POST', `contacts/${ID}/delete`, 'campaigns.send', camp.deleteContact],
  ['POST', 'opt-outs', 'campaigns.send', camp.optOut],
  ['PUT', 'connections/mail', 'owner', camp.connectMail],
  ['PUT', 'connections/whatsapp', 'owner', camp.connectWhatsapp],
  ['POST', 'connections/whatsapp/paid', 'owner', camp.allowPaid],
  ['POST', `connections/${ID}/off`, 'owner', camp.disconnect],
  ['GET', 'alerts', 'any', alertsFor],
  ['GET', 'owner-alerts', 'owner', own.show],
  ['PUT', 'owner-alerts', 'owner', own.saveOwners],
  ['POST', 'owner-alerts/test', 'owner', own.test],
  ['POST', 'owner-alerts/list', 'owner', own.listNow],
  ['POST', 'owner-alerts/wording', 'owner', own.askAgain],
  ['GET', 'dashboard', 'any', dashboard],
  ['GET', 'reports', 'reports.view', mon.report],
  ['GET', 'reports/profit', 'costs.view', profit.profitReport],
  ['POST', 'reports/costs', 'costs.view', profit.fillCosts],
  ['GET', `invoices/${ID}/costs`, 'costs.view', profit.invoiceCosts],
  ['POST', `invoices/${ID}/costs`, 'costs.view', profit.saveInvoiceCosts],
  ['GET', 'search', 'any', cat.search],
  ['GET', 'activity', ['activity.view', 'bills.view', 'payments.view', 'suppliers.money'], cat.activity],
  ['GET', 'backups', 'owner', bak.listBackups],
  ['POST', 'backups', 'owner', bak.makeBackup],
  ['GET', `backups/${ID}/file`, 'owner', bak.downloadBackup],
  ['GET', 'drive', 'owner', drv.driveSetup],
  ['PUT', 'drive', 'owner', drv.saveDriveClient],
  ['POST', 'drive/connect', 'owner', drv.connectDrive],
  ['GET', 'drive/callback', 'owner', drv.driveCallback],
  ['POST', `drive/${ID}/remove`, 'owner', drv.removeDrive],
  ['POST', 'assistant', 'any', asst.understand],
  ['POST', 'assistant/hear', 'any', asst.hear],
  ['GET', 'assistant/find', 'any', asst.find],
  ['GET', 'print/station', ['bills.view', 'orders.view'], prt.openStation],
  ['GET', 'print/stations', 'any', prt.stations],
  ['POST', 'print', 'any', prt.sendPrint],
  ['GET', 'push', 'any', push.pushKey],
  ['POST', 'push', 'any', push.subscribe],
] as [string, string, Who, Handler][]).map(([m, p, w, h]) => [m, new RegExp(`^/api/${p}$`), w, h]);

/**
 * Pages that refresh by themselves mostly ask for something that has not changed. Every save puts a new mark in the settings,
 * and the answer to these carries that mark, so asking again costs 3 rows instead of thousands (web/api.ts sends it back).
 * The mark is read before the data and changed after a save, so an old answer can never look new. What changes without
 * a save here (messages delivered, the clock) shows within ten minutes.
 */
const MARKED = /^\/api\/(bootstrap|dashboard|alerts|orders|invoices|payments|expenses|(customers|suppliers)\/balances|stock|stock\/open|deliveries|labeling|labeling\/mine|labeling\/workers\/[\w-]+|reports|reports\/profit)$/;
const tagFor = async (env: AppEnv, req: Request, url: URL) => (await sha256([await markNow(env), req.headers.get('cookie'), url.pathname, url.search].join('|'))).slice(0, 32);

async function api(req: Request, env: AppEnv, url: URL): Promise<Response> {
  const path = url.pathname;
  if (path === '/api/health') {
    await env.DB.prepare('SELECT 1').first();
    return Response.json({ status: 'ok', database: 'connected' });
  }
  let body: any = {};
  if (req.method !== 'GET') {
    // Only pages of this site may send changes.
    if (req.headers.get('origin') !== url.origin || !req.headers.get('content-type')?.startsWith('application/json')) throw new HttpError(403, 'Request refused');
    const text = await req.text();
    if (text.length > 2_000_000) throw new HttpError(413, 'That is too large to save');
    try { body = JSON.parse(text || '{}'); } catch { throw new HttpError(400, 'Request is not valid'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Request is not valid');
    if (req.method === 'POST' && path === '/api/setup') return auth.setup(env, req, body);
    if (req.method === 'POST' && path === '/api/login') return auth.login(env, req, body);
    if (req.method === 'POST' && path === '/api/logout') return auth.logout(env, req);
  }
  const [user, tag] = await Promise.all([auth.currentUser(env, req), req.method === 'GET' && MARKED.test(path) ? tagFor(env, req, url) : null]);
  if (path === '/api/me') return Response.json({ user, setup: user ? false : await auth.needsSetup(env) });
  if (!user) throw new HttpError(401, 'Please sign in');
  if (tag && req.headers.get('x-mark') === tag) return new Response(null, { status: 204, headers: { 'x-now': String(Date.now()) } });
  for (const [method, re, who, handler] of routes) {
    const m = method === req.method ? re.exec(path) : null;
    if (!m) continue;
    const c: Ctx = { env, req, url, params: m.slice(1), body, user };
    if (who === 'owner') ownerOnly(c); else if (who !== 'any') need(c, ...(Array.isArray(who) ? who : [who]));
    let out: unknown;
    // Also after a save that failed: part of it may have gone in.
    try { out = await handler(c); } finally { if (method !== 'GET' && !/^\/api\/(assistant|push|print|campaigns\/audience)/.test(path)) await newMark(env); }
    if (out instanceof Response && out.webSocket) return out;
    const res = out instanceof Response ? new Response(out.body, out) : Response.json(out);
    if (tag) res.headers.set('x-mark', tag);
    return res;
  }
  throw new HttpError(404, 'Not found');
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (/^\/[cm]\//.test(url.pathname)) return await publicPage(env, request, url);
      if (url.pathname === '/hook/whatsapp') return await hook(env, request, url, () => unlock<WaBox>(env, '_wa'));
    } catch (e) {
      console.error('Request failed', url.pathname.slice(0, 3), e);
      return new Response('Something went wrong. Please try again.', { status: 500 });
    }
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    let res: Response;
    try {
      res = await api(request, env, url);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error('Request failed', url.pathname, e);
      const known = e instanceof HttpError;
      res = Response.json({ error: known ? e.message : 'Something went wrong on the server. Nothing was changed. Please try again.' }, { status: known ? e.status : 500 });
    }
    if (res.webSocket) return res;
    res = new Response(res.body, res);
    // Only a product picture says for itself that the device may keep it.
    if (!res.ok || !res.headers.has('cache-control')) res.headers.set('cache-control', 'no-store');
    res.headers.set('x-content-type-options', 'nosniff');
    return res;
  },
  async scheduled(event, env, ctx) {
    // Each trigger in wrangler.jsonc does its own work only.
    if (event.cron === '30 20 * * SAT') ctx.waitUntil(bak.startBackup(env, 'Automatic'));
    // Every morning: if the weekly backup was missed or failed, it is made now.
    if (event.cron === '30 2 * * *') ctx.waitUntil(bak.catchUp(env));
    // 8:00 brings the day's work. 14:00 only reminds people whose urgent work is still waiting.
    if (event.cron === '30 2 * * *') ctx.waitUntil(push.remind(env, false));
    if (event.cron === '30 8 * * *') ctx.waitUntil(push.remind(env, true));
    if (event.cron === '* * * * *') { ctx.waitUntil(tick(env)); if (new Date(event.scheduledTime).getUTCMinutes() % 5 === 0) ctx.waitUntil(own.ownerTick(env, event.scheduledTime)); }
  },
} satisfies ExportedHandler<AppEnv>;
