import { type AppEnv, type Ctx, type Handler, HttpError } from './lib';
import * as auth from './auth';
import * as cat from './catalog';
import * as ord from './orders';
import * as inv from './invoices';
import * as mon from './money';
import * as push from './push';
import * as bak from './backup';
import * as drv from './gdrive';
import * as asst from './assistant';
export { BackupJob } from './backup';

const ID = '([A-Za-z0-9_-]{1,64})';
const routes: [string, RegExp, Handler][] = ([
  ['GET', 'bootstrap', cat.bootstrap],
  ['PUT', 'settings', cat.saveSettings],
  ['POST', 'password', auth.changePassword],
  ['GET', 'users', auth.listUsers],
  ['PUT', `users/${ID}`, auth.saveUser],
  ['PUT', `products/${ID}`, cat.saveProduct],
  ['GET', 'customers/balances', cat.customerBalances],
  ['GET', `customers/${ID}`, cat.customerDetail],
  ['PUT', `customers/${ID}`, cat.saveCustomer],
  ['GET', `customers/${ID}/prices`, cat.customerPrices],
  ['PUT', `customers/${ID}/prices`, cat.saveCustomerPrices],
  ['GET', 'suppliers/balances', cat.supplierBalances],
  ['GET', `suppliers/${ID}`, cat.supplierDetail],
  ['PUT', `suppliers/${ID}`, cat.saveSupplier],
  ['GET', 'orders', ord.listOrders],
  ['GET', 'orders/waiting', ord.waiting],
  ['GET', `orders/${ID}`, ord.getOrder],
  ['PUT', `orders/${ID}`, ord.saveOrder],
  ['POST', `orders/${ID}/status`, ord.setOrderStatus],
  ['GET', 'stock', ord.stock],
  ['POST', `stock/${ID}/count`, ord.countStock],
  ['GET', 'invoices', inv.listInvoices],
  ['GET', `invoices/${ID}`, inv.getInvoice],
  ['PUT', `invoices/${ID}`, inv.saveInvoice],
  ['POST', `invoices/${ID}/void`, inv.voidInvoice],
  ['GET', 'payments', mon.listPayments],
  ['PUT', `payments/${ID}`, mon.savePayment],
  ['POST', `payments/${ID}/void`, mon.voidPayment],
  ['POST', `payments/${ID}/cheque`, mon.chequeStatus],
  ['PUT', `supplier-bills/${ID}`, mon.saveSupplierBill],
  ['POST', `supplier-bills/${ID}/void`, (c) => mon.voidRow(c, 'supplier_bills')],
  ['GET', 'expenses', mon.listExpenses],
  ['PUT', `expenses/${ID}`, mon.saveExpense],
  ['POST', `expenses/${ID}/void`, (c) => mon.voidRow(c, 'expenses')],
  ['GET', 'alerts', (c) => mon.alerts(c.env)],
  ['GET', 'dashboard', mon.dashboard],
  ['GET', 'reports', mon.report],
  ['GET', 'search', cat.search],
  ['GET', 'activity', cat.activity],
  ['GET', 'backups', bak.listBackups],
  ['POST', 'backups', bak.makeBackup],
  ['GET', `backups/${ID}/file`, bak.downloadBackup],
  ['GET', 'drive', drv.driveSetup],
  ['PUT', 'drive', drv.saveDriveClient],
  ['POST', 'drive/connect', drv.connectDrive],
  ['GET', 'drive/callback', drv.driveCallback],
  ['POST', `drive/${ID}/remove`, drv.removeDrive],
  ['POST', 'assistant', asst.understand],
  ['POST', 'assistant/hear', asst.hear],
  ['GET', 'assistant/find', asst.find],
  ['GET', 'assistant/setup', asst.setupInfo],
  ['PUT', 'assistant/setup', asst.saveSetup],
  ['GET', 'push', push.pushKey],
  ['POST', 'push', push.subscribe],
] as [string, string, Handler][]).map(([m, p, h]) => [m, new RegExp(`^/api/${p}$`), h]);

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
  const user = await auth.currentUser(env, req);
  if (path === '/api/me') return Response.json({ user, setup: user ? false : await auth.needsSetup(env) });
  if (!user) throw new HttpError(401, 'Please sign in');
  for (const [method, re, handler] of routes) {
    const m = method === req.method ? re.exec(path) : null;
    if (!m) continue;
    const c: Ctx = { env, req, url, params: m.slice(1), body, user };
    const out = await handler(c);
    return out instanceof Response ? out : Response.json(out);
  }
  throw new HttpError(404, 'Not found');
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    let res: Response;
    try {
      res = await api(request, env, url);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error('Request failed', url.pathname, e);
      const known = e instanceof HttpError;
      res = Response.json({ error: known ? e.message : 'Something went wrong on the server. Nothing was changed. Please try again.' }, { status: known ? e.status : 500 });
    }
    res = new Response(res.body, res);
    res.headers.set('cache-control', 'no-store');
    res.headers.set('x-content-type-options', 'nosniff');
    return res;
  },
  async scheduled(event, env, ctx) {
    if (event.cron === '30 20 * * SAT') return void ctx.waitUntil(bak.startBackup(env, 'Automatic'));
    ctx.waitUntil(Promise.all([push.morning(env), bak.catchUp(env)]));
  },
} satisfies ExportedHandler<AppEnv>;
