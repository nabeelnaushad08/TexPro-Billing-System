// Times the server with several years of invented work in it: node test/run.mjs speed
const base = process.argv[2], K = 'a'.repeat(64);
let cookie = '';
const go = async (method, path, body) => {
  const t = performance.now(), r = await fetch(base + '/api/' + path, { method, headers: { cookie, ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body) });
  const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
  const text = await r.text(); return { status: r.status, ms: performance.now() - t, size: text.length, text };
};
await go('POST', 'setup', { code: 'test-code', username: 'boss', name: 'Boss', key: K });
const slow = [];
for (const p of ['me', 'bootstrap', 'dashboard', 'alerts', 'orders?kind=customer', 'orders/so7000', 'orders/waiting', 'invoices', 'invoices/si7000', 'payments', 'customers/balances', 'customers/sc5', 'stock', 'search?q=S-70', 'reports?from=2020-01-01&to=2030-01-01']) {
  const runs = []; for (let i = 0; i < 4; i++) runs.push(await go('GET', p));
  const ms = Math.min(...runs.slice(1).map((r) => r.ms)); if (runs[0].status !== 200) { console.log(p, runs[0].status, runs[0].text.slice(0, 200)); process.exitCode = 1; }
  console.log(`${p.padEnd(42)} ${ms.toFixed(0).padStart(6)} ms ${(runs[0].size / 1024).toFixed(0).padStart(7)} KB`); if (ms > 400) slow.push(p);
}
console.log(slow.length ? 'SLOW: ' + slow.join(', ') : 'ALL QUICK');
