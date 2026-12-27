// A pretend mail server and a pretend WhatsApp, so no test can ever reach a real person.
import http from 'node:http';
import net from 'node:net';
export async function pretend(base) {
  const port = Number(new URL(base).port), mails = [], sent = [], templates = new Map(), rule = { approve: true, mail: null, wa: null, dropAfterData: false, logins: 0 };
  const smtp = net.createServer((s) => {
    s.setEncoding('utf8'); s.on('error', () => {}); s.write('220 pretend\r\n'); let buf = '', data = false, to = '';
    s.on('data', (d) => {
      buf += d;
      for (;;) {
        const end = data ? '\r\n.\r\n' : '\r\n', i = buf.indexOf(end); if (i < 0) return;
        const line = buf.slice(0, i); buf = buf.slice(i + end.length);
        if (data) { data = false; mails.push({ to, raw: line }); if (rule.dropAfterData) { rule.dropAfterData = false; s.destroy(); return; } s.write('250 ok\r\n'); continue; }
        if (/^EHLO/.test(line)) s.write('250-pretend\r\n250-SIZE 1000\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/.test(line)) { rule.logins++; s.write(Buffer.from(line.split(' ')[2], 'base64').toString().endsWith('\0goodpassword') ? '235 ok\r\n' : '535 5.7.8 bad password\r\n'); }
        else if (/^RCPT/.test(line)) { to = line.match(/<(.*)>/)[1]; const no = rule.mail?.(to); s.write((no ?? '250 ok') + '\r\n'); }
        else if (/^DATA/.test(line)) { data = true; s.write('354 go\r\n'); } else if (/^QUIT/.test(line)) { s.end('221 bye\r\n'); } else s.write('250 ok\r\n');
      }
    });
  });
  const graph = http.createServer(async (q, r) => {
    let b = Buffer.alloc(0); for await (const c of q) b = Buffer.concat([b, c]);
    const u = new URL(q.url, 'http://x'), path = u.pathname.replace(/^\/v[\d.]+\//, ''), out = (o, code = 200) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (path === 'debug_token') return out(/ 1000003\|appsecret$/.test(q.headers.authorization ?? '') ? { data: { is_valid: true, expires_at: rule.ends ?? 0 } } : { error: { code: 190, message: 'Bad app' } });
    if (!/ goodtoken$/.test(q.headers.authorization ?? '')) return out({ error: { code: 190, message: 'Bad token' } }, 401);
    if (path === '1000001') return out({ display_phone_number: '+94 11 000 0000', verified_name: 'Pretend Shop', account_mode: rule.mode ?? 'LIVE' });
    if (path === '1000003/uploads') return out({ id: 'upload:abc' });
    if (path === 'upload:abc') return out(b[0] === 0xff && b[1] === 0xd8 ? { h: 'handle1' } : { error: { code: 100, message: 'not a jpeg' } }, b[0] === 0xff ? 200 : 400);
    if (path === '1000002/message_templates' && q.method === 'GET') return out({ data: [...templates.values()].filter((t) => t.name === u.searchParams.get('name')).map((t) => ({ name: t.name, status: t.status, category: rule.category ?? String(t.category).toUpperCase(), rejected_reason: t.reason ?? 'NONE' })) });
    if (path === '1000002/message_templates') { const t = JSON.parse(b); templates.set(t.name, { ...t, status: rule.approve ? 'APPROVED' : 'PENDING' }); return out({ id: '1', status: templates.get(t.name).status, category: String(t.category).toUpperCase() }); }
    if (path === '1000001/messages') { const m = JSON.parse(b), no = rule.wa?.(m.to); if (no) return out({ error: { code: no, message: `pretend error ${no}` } }, 400); sent.push(m); return out({ messages: [{ id: 'wamid.' + sent.length }] }); }
    out({ error: { code: 100, message: 'unknown ' + path } }, 400);
  });
  await Promise.all([new Promise((ok) => smtp.listen(port + 2000, '127.0.0.1', ok)), new Promise((ok) => graph.listen(port + 3000, '127.0.0.1', ok))]);
  const tick = async (time) => { const r = await fetch(`${base}/cdn-cgi/handler/scheduled?cron=*+*+*+*+*${time ? `&time=${time}` : ''}`); if (!r.ok) throw new Error('tick ' + r.status + ' ' + (await r.text()).slice(0, 200)); };
  return { mails, sent, templates, rule, tick, close: () => { smtp.close(); graph.close(); } };
}
/** The readable text and page inside a pretend email. */
export function openMail(m) {
  const [head, ...parts] = m.raw.split(/--b[0-9a-f]{32}(?:--)?\r\n/), dec = (p) => Buffer.from(p.split('\r\n\r\n').slice(1).join('').replace(/\s/g, ''), 'base64').toString();
  const h = head.replace(/\r\n /g, ' ').replace(/=\?UTF-8\?B\?([^?]*)\?=(\s(?==\?))?/g, (_, x) => Buffer.from(x, 'base64').toString());
  return { head: h, text: dec(parts[0]), html: dec(parts[1]) };
}
/** The smallest real picture: a one-dot JPEG. */
export const JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
