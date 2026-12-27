// Starts a throwaway server with an empty database, runs one test file against it, then stops it.
// The port is random so several people (or copies of the code) can test at once. TEST_PORT picks one.
// Email and WhatsApp always go to pretend services on this computer (test/pretend.mjs), never to a real one.
// node test/run.mjs api        node test/run.mjs ui <folder for pictures>
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
const [name, ...rest] = process.argv.slice(2), port = Number(process.env.TEST_PORT) || 20000 + Math.floor(Math.random() * 20000), dir = `.wrangler/test-${name}`, wr = 'node_modules/wrangler/bin/wrangler.js';
fs.rmSync(dir, { recursive: true, force: true });
execFileSync(process.execPath, [wr, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', dir], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
if (['speed', 'backup', 'usage'].includes(name)) console.log(execFileSync(process.execPath, ['--no-warnings', 'test/seed.mjs', dir, ...(name === 'backup' ? ['300', 'extra'] : [])]).toString().trim());
const s = spawn(process.execPath, [wr, 'dev', ...(['usage'].includes(name) ? ['test/metered.ts'] : []), '--port', port, '--inspector-port', port + 1000, '--persist-to', dir, '--var', 'SETUP_CODE:TEST-CODE', '--var', 'CAMPAIGN_KEY:test-key', '--var', `TEST_SMTP:127.0.0.1:${port + 2000}`, '--var', `TEST_GRAPH:http://127.0.0.1:${port + 3000}`, '--var', `GOOGLE_TEST:http://localhost:${port + 4000}`, '--show-interactive-dev-session=false'], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; for (const o of [s.stdout, s.stderr]) o.on('data', (d) => (log += d));
const url = `http://localhost:${port}`;
for (let i = 0; i < 150; i++) { try { if ((await fetch(url + '/api/health', { signal: AbortSignal.timeout(3000) })).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 200)); }
const t = spawn(process.execPath, ['--no-warnings', `test/${name}.mjs`, url, ...rest], { stdio: 'inherit' });
const code = await new Promise((r) => t.on('exit', r));
const bad = log.split('\n').filter((l) => /Request failed|Reminder failed|Campaign step failed|Owner reminder step failed|Uncaught/.test(l) && !/Google Drive refused/.test(l)); if (bad.length) console.log(bad.join('\n'));
if (process.platform === 'win32') { try { execFileSync('taskkill', ['/T', '/F', '/PID', String(s.pid)], { stdio: 'ignore' }); } catch { s.kill(); /* part of it had already stopped */ } } else s.kill();
process.exit(code || (bad.length ? 1 : 0));
