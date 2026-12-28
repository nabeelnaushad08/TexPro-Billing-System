// A browser that was given the wrong file during an update gets well by itself: node test/run.mjs heal
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright-core';
const base = process.argv[2]; let wrong = 0, asked = [];
const s = http.createServer(async (q, r) => {
  const js = /^\/assets\/index-.*\.js$/.test(q.url); if (js) asked.push(q.url);
  const a = await fetch(base + (js && wrong-- > 0 ? '/' : q.url)); const type = a.headers.get('content-type') ?? '';
  r.writeHead(a.status, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': q.url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' }); r.end(Buffer.from(await a.arrayBuffer()));
}).listen(0); await new Promise((ok) => s.once('listening', ok));
const b = await chromium.launch({ channel: 'chrome' }), url = `http://localhost:${s.address().port}/`;
try {
  for (const n of [1, 2]) { wrong = n; const p = await (await b.newContext()).newPage(); await p.goto(url); await p.getByLabel('Username').waitFor({ timeout: 15000 }); console.log(`ok a page given the wrong file ${n} time(s) opens by itself`); }
  asked = []; wrong = 0; const p = await (await b.newContext()).newPage(); let loads = 0; p.on('load', () => loads++); await p.goto(url); await p.getByLabel('Username').waitFor(); await p.waitForTimeout(1500); assert.equal(loads, 1); assert.equal(asked.length, 1); console.log('ok a healthy page is asked for once and never opened twice\nHEAL PASSED');
} catch (e) { console.log(String(e.stack).slice(0, 900), asked); process.exitCode = 1; }
await b.close(); s.closeAllConnections(); s.close();
