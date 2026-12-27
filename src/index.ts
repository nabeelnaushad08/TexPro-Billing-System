import { type AppEnv, type Ctx, type Handler, HttpError } from './lib';
import * as auth from './auth';
import * as cat from './catalog';
import * as ord from './orders';
import * as inv from './invoices';
import * as mon from './money';
import * as profit from './profit';
import * as push from './push';
import * as camp from './campaigns';
import { tick } from './sending';
import { publicPage } from './page';
import { hook } from './whatsapp';
import { type WaBox, unlock } from './vault';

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
  ['GET', 'campaigns', camp.overview],
  ['POST', 'campaigns/audience', camp.who],
  ['GET', `campaigns/${ID}`, camp.detail],
  ['PUT', `campaigns/${ID}`, camp.saveCampaign],
  ['POST', `campaigns/${ID}/stop`, camp.stopCampaign],
  ['POST', `campaigns/${ID}/hand`, camp.byHand],
  ['POST', `campaigns/${ID}/test`, camp.testMail],
  ['POST', `campaign-sends/${ID}`, camp.handSent],
  ['POST', 'campaign-media', camp.addMedia],
  ['GET', `contact-lists/${ID}`, camp.getList],
  ['PUT', `contact-lists/${ID}`, camp.saveList],
  ['POST', `contact-lists/${ID}/delete`, camp.deleteList],
  ['POST', `contacts/${ID}/delete`, camp.deleteContact],
  ['POST', 'opt-outs', camp.optOut],
  ['PUT', 'connections/mail', camp.connectMail],
  ['PUT', 'connections/whatsapp', camp.connectWhatsapp],
  ['POST', `connections/${ID}/off`, camp.disconnect],
  // Campaigns are for the owner only, so staff are not reminded about them.
  ['GET', 'alerts', async (c) => (await mon.alerts(c.env)).filter((a) => a.kind !== 'campaign' || c.user.role === 'owner')],
  ['GET', 'dashboard', mon.dashboard],
  ['GET', 'reports', mon.report],
  ['GET', 'reports/profit', profit.profitReport],
  ['POST', 'reports/costs', profit.fillCosts],
  ['GET', `invoices/${ID}/costs`, profit.invoiceCosts],
  ['POST', `invoices/${ID}/costs`, profit.saveInvoiceCosts],
  ['GET', 'search', cat.search],
  ['GET', 'activity', cat.activity],
  ['GET', 'backup', cat.backup],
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
    res = new Response(res.body, res);
    res.headers.set('cache-control', 'no-store');
    res.headers.set('x-content-type-options', 'nosniff');
    return res;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(event.cron === '* * * * *' ? tick(env) : push.morning(env));
  },
} satisfies ExportedHandler<AppEnv>;
