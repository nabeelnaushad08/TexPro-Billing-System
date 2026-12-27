// A small mail client: one secure connection, many messages. Works with Gmail and any other service that offers SMTP on port 465.
import { connect } from 'cloudflare:sockets';
import type { AppEnv } from './lib';
import type { MailBox } from './vault';

export class MailError extends Error { constructor(public code: number, message: string, public unsure = false) { super(message); } }
export interface Mail { to: string; toName: string; subject: string; text: string; html: string; stop?: string }

const utf = (s: string) => { const b = new TextEncoder().encode(s); let o = ''; for (let i = 0; i < b.length; i += 8192) o += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(o); };
const lines = (s: string) => utf(s).replace(/.{76}/g, '$&\r\n');
/** Names and subjects go in as encoded words, which also makes it impossible to slip in an extra header. */
const word = (s: string) => {
  const out: string[] = []; let cur = '';
  for (const ch of s.replace(/[\r\n]+/g, ' ')) { if (new TextEncoder().encode(cur + ch).length > 42) { out.push(cur); cur = ''; } cur += ch; }
  return [...out, cur].map((x) => `=?UTF-8?B?${utf(x)}?=`).join('\r\n ');
};

export function compose(m: Mail, from: MailBox): string {
  const b = 'b' + crypto.randomUUID().replace(/-/g, '');
  return [
    `From: ${word(from.name)} <${from.user}>`, `To: ${m.toName ? word(m.toName) + ' ' : ''}<${m.to}>`, `Subject: ${word(m.subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${crypto.randomUUID()}@${from.user.split('@')[1]}>`, 'MIME-Version: 1.0',
    ...(m.stop ? [`List-Unsubscribe: <${m.stop}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'] : []),
    `Content-Type: multipart/alternative; boundary="${b}"`, '',
    `--${b}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', lines(m.text),
    `--${b}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', lines(m.html), `--${b}--`, '',
  ].join('\r\n');
}

export class Smtp {
  private buf = ''; private dec = new TextDecoder(); private enc = new TextEncoder();
  private constructor(private sock: Socket, private r: ReadableStreamDefaultReader<Uint8Array>, private w: WritableStreamDefaultWriter<Uint8Array>) {}
  static async open(env: AppEnv, box: MailBox): Promise<Smtp> {
    // TEST_SMTP exists only on test servers, where every message goes to a pretend mail server.
    const test = env.TEST_SMTP, sock = connect(test ?? { hostname: box.host, port: box.port }, { secureTransport: test ? 'off' : 'on', allowHalfOpen: false });
    const s = new Smtp(sock, sock.readable.getReader() as any, sock.writable.getWriter());
    try {
      await s.reply(220);
      await s.say('EHLO texpro.local', 250);
      await s.say(`AUTH PLAIN ${utf(`\0${box.user}\0${box.pass}`)}`, 235);
      return s;
    } catch (e) { await s.close(); throw e; }
  }
  private async reply(want: number): Promise<string> {
    let timer: any;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new MailError(0, 'The mail service did not answer')), 20000); });
    try {
      for (;;) {
        const m = /^(?:\d{3}-.*\r?\n)*(\d{3})(?: .*)?\r?\n/.exec(this.buf);
        if (m) {
          this.buf = this.buf.slice(m[0].length);
          if (Number(m[1]) !== want) throw new MailError(Number(m[1]), m[0].trim().slice(0, 300));
          return m[0];
        }
        const x = await Promise.race([this.r.read(), late]).catch((e) => { throw e instanceof MailError ? e : new MailError(0, 'The mail service could not be reached'); });
        if (x.done) throw new MailError(0, 'The mail service closed the connection');
        this.buf += this.dec.decode(x.value, { stream: true });
      }
    } finally { clearTimeout(timer); }
  }
  private async say(line: string, want: number) {
    try { await this.w.write(this.enc.encode(line + '\r\n')); } catch { throw new MailError(0, 'The mail service could not be reached'); }
    return this.reply(want);
  }
  async send(from: string, to: string, data: string) {
    await this.say(`MAIL FROM:<${from}>`, 250);
    await this.say(`RCPT TO:<${to}>`, 250);
    await this.say('DATA', 354);
    // Once the message itself has gone out, a lost connection leaves no way to know if it arrived.
    try { await this.say(data.replace(/^\./gm, '..') + '\r\n.', 250); } catch (e) { if (e instanceof MailError && e.code === 0) e.unsure = true; throw e; }
  }
  async reset() { await this.say('RSET', 250); }
  async close() { try { await this.w.write(this.enc.encode('QUIT\r\n')); } catch { /* already closed */ } try { await this.sock.close(); } catch { /* already closed */ } }
}
