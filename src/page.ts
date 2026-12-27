// What a person sees: the email, and the private page behind the link in every message, with its Stop button.
import { type AppEnv, all, one, stmt } from './lib';
import { cleanEmail, cleanPhone } from '../shared/campaign';
import type { Content } from './sending';
import { bytesOf } from './whatsapp';
import { personal, type PriceTable } from '../shared/campaign';
import { formatMoney, niceDate } from '../shared/calc';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const para = (s: string) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#12346b">${u}</a>`).replace(/\n/g, '<br>');
function tables(t: PriceTable[]) {
  const td = 'padding:7px 10px;border:1px solid #c9ced6;';
  return t.map((p) => `<h3 style="margin:22px 0 6px;font-size:17px">${esc(p.name)}</h3><table style="border-collapse:collapse;width:100%;font-size:15px"><tr><th style="${td}background:#061e45"></th>${p.cols.map((c) => `<th style="${td}background:#061e45;color:#fff;text-align:right">${esc(c)}</th>`).join('')}</tr>${p.rows.map((r) => `<tr><td style="${td}font-weight:600">${esc(r.label)}</td>${r.cents.map((c) => `<td style="${td}text-align:right">${c === null ? '-' : formatMoney(c)}</td>`).join('')}</tr>`).join('')}</table>`).join('');
}
const priceHead = (c: Content) => `<h2 style="margin:26px 0 0;font-size:20px">Price list</h2><p style="margin:4px 0 0;color:#5d636e;font-size:14px">Rs. for one piece. Prices on ${niceDate(c.date)}.</p>`;
const address = (c: Content) => [c.company.name, c.company.address.replace(/\n/g, ', '), ...c.company.phones.map((p) => (p.name ? `${p.name}: ${p.number}` : p.number)), c.company.email].filter(Boolean).join(' | ');

export function mailBody(c: Content, name: string, link: string) {
  // Cost prices are never written into an email. They stay on the private page, which closes after 14 days.
  const inside = c.prices === 'selling', text = personal(c.message, name);
  const plain = [text, c.tables.length ? `${inside ? 'Price list' : 'See the prices'}: ${link}` : c.media_id ? `See more: ${link}` : '', '--', address(c), `To stop these messages: ${link}`].filter(Boolean).join('\n\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f5f6f8"><div style="max-width:640px;margin:0 auto;background:#fff;padding:24px;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1b1d22"><img src="${c.origin}/logo.png" alt="${esc(c.company.name)}" width="150" style="display:block;margin-bottom:18px">${c.media_id ? `<img src="${c.origin}/m/${c.media_id}" alt="" style="display:block;width:100%;height:auto;margin-bottom:18px">` : ''}<p style="margin:0">${para(text)}</p>${inside ? priceHead(c) + tables(c.tables) : ''}${c.tables.length ? `<p style="margin:24px 0"><a href="${link}" style="background:#061e45;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">${inside ? 'Open the price list' : 'See the prices'}</a></p>` : ''}<p style="margin:30px 0 0;padding-top:14px;border-top:1px solid #d5d8de;color:#5d636e;font-size:13px">${esc(address(c))}<br><a href="${link}#stop" style="color:#5d636e">Stop these messages</a></p></div></body></html>`;
  return { text: plain, html };
}

const wrap = (title: string, head: string, body: string, status = 200) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>${head}<style>body{margin:0;background:#f5f6f8;color:#1b1d22;font:16px/1.5 system-ui,'Segoe UI',sans-serif;font-variant-numeric:tabular-nums}main{max-width:680px;margin:0 auto;background:#fff;padding:22px;min-height:100vh;box-sizing:border-box}.scroll{overflow-x:auto}button{font:inherit;font-weight:600;background:#fff;border:1px solid #b9bfc9;border-radius:6px;padding:10px 16px;min-height:44px;cursor:pointer}img.pic{display:block;width:100%;height:auto;margin:16px 0;border-radius:6px}footer{margin-top:34px;padding-top:16px;border-top:1px solid #d5d8de;color:#5d636e;font-size:14px}@media print{button,form{display:none}main{max-width:none;padding:0}}</style></head><body><main>${body}</main></body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex', 'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" } });

export async function publicPage(env: AppEnv, req: Request, url: URL): Promise<Response> {
  const pic = /^\/m\/([A-Za-z0-9-]{36})$/.exec(url.pathname);
  if (pic && req.method === 'GET') {
    const m = await one(env, 'SELECT mime, data FROM media WHERE id = ?', pic[1]);
    return m ? new Response(bytesOf(m.data) as any, { headers: { 'content-type': m.mime, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" } }) : new Response('Not found', { status: 404 });
  }
  const at = /^\/c\/([0-9a-f]{32})(?:\/(stop|start))?$/.exec(url.pathname);
  const s = at && (await one(env, 'SELECT s.*, r.content FROM campaign_sends s JOIN campaign_runs r ON r.id = s.run_id WHERE s.id = ?', at[1]));
  if (!s) return wrap('Not found', '', '<h1>This page does not exist</h1>', 404);
  const c: Content = JSON.parse(s.content), logo = `<img src="/logo.png" alt="${esc(c.company.name)}" width="160">`;
  // Mail services press Stop by posting to this address, so opening the link by itself never stops anything.
  if (at![2] && req.method === 'POST') {
    // Stop covers the person, not only the address this message went to: stopping by email also stops WhatsApp.
    const [kind, who] = [s.person.slice(0, 2), s.person.slice(2)], known = kind === 'c:' ? await one(env, `SELECT phone, whatsapp, email, (SELECT value FROM settings WHERE key = 'prefs') prefs FROM customers WHERE id = ?`, who) : await one(env, 'SELECT phone, email FROM contacts WHERE id = ?', who);
    const cc = JSON.parse(known?.prefs ?? '{}').countryCode || '94', mine = JSON.stringify([s.address, known && cleanPhone(known.whatsapp || known.phone, cc), known && cleanEmail(known.email)].filter(Boolean));
    if (at![2] === 'stop') await stmt(env, `INSERT INTO opt_outs (address, how) SELECT DISTINCT value, 'person' FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`, mine).run();
    else await stmt(env, `DELETE FROM opt_outs WHERE how = 'person' AND address IN (SELECT value FROM json_each(?))`, mine).run();
    return at![2] === 'stop' ? wrap('Stopped', '', `${logo}<h1>You will not get these messages again</h1><p>${esc(c.company.name)} will not send you offers or price lists any more.</p><form method="post" action="/c/${s.id}/start"><button>That was a mistake, keep sending them</button></form>`)
      : wrap('Thank you', '', `${logo}<h1>Thank you</h1><p>You will keep getting messages from ${esc(c.company.name)}.</p>`);
  }
  if (at![2]) return Response.redirect(`${url.origin}/c/${s.id}#stop`, 302);
  const out = (await all(env, 'SELECT 1 FROM opt_outs WHERE address = ?', s.address)).length > 0, old = Date.now() > c.expires, text = personal(c.message, s.name);
  const og = old ? '' : `<meta property="og:title" content="${esc(c.company.name)}"><meta property="og:description" content="${esc(c.tables.length ? 'Price list' : text.slice(0, 140))}">${c.media_id ? `<meta property="og:image" content="${c.origin}/m/${c.media_id}">` : `<meta property="og:image" content="${c.origin}/logo.png">`}`;
  const main = old ? '<h1>This message is no longer available</h1><p>Please contact us for the latest offers and prices.</p>'
    : `${c.media_id ? `<img class="pic" src="/m/${c.media_id}" alt="">` : ''}<p>${para(text)}</p>${c.tables.length ? priceHead(c) + `<div class="scroll">${tables(c.tables)}</div>` : ''}`;
  return wrap(c.company.name, og, `${logo}${main}<footer id="stop">${esc(address(c))}<form method="post" action="/c/${s.id}/${out ? 'start' : 'stop'}" style="margin-top:14px"><button>${out ? 'Start getting these messages again' : 'Stop these messages'}</button></form></footer>`);
}
