// Full acceptance test: a whole shop day against a FRESH local database, with a fake Telegram.
//   npm run test:acceptance            API checks + every screen (owner and staff, Khmer and English)
//   npm run test:acceptance -- --api   API checks only
// Never touches the live site or your local dev data (.wrangler/): it uses its own temporary folder and port 8790.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, appendFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = 8790, TG_PORT = 9999;
const work = mkdtempSync(join(tmpdir(), 'pys-acceptance-'));
const tgLog = join(work, 'telegram.jsonl');
writeFileSync(tgLog, '');
const apiOnly = process.argv.includes('--api');

// Fake Telegram Bot API: records every message.
const tg = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('/getUpdates'))
      return res.end(JSON.stringify({ ok: true, result: [{ update_id: 1, message: { chat: { id: -100123, title: 'Shop staff', type: 'group' } } }] }));
    if (req.url.endsWith('/sendMessage')) { appendFileSync(tgLog, JSON.stringify(JSON.parse(body || '{}')) + '\n'); return res.end('{"ok":true,"result":{}}'); }
    res.statusCode = 404; res.end('{}');
  });
}).listen(TG_PORT, '127.0.0.1');

const wrangler = join(APP, 'node_modules', '.bin', 'wrangler');
execFileSync(wrangler, ['d1', 'migrations', 'apply', 'py-store', '--local', '--persist-to', work], { cwd: APP, stdio: 'ignore', env: { ...process.env, CI: '1' } });
const dev = spawn(wrangler, ['dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', work, '--test-scheduled',
  '--var', 'TELEGRAM_BOT_TOKEN:test', '--var', `TELEGRAM_API:http://127.0.0.1:${TG_PORT}`], { cwd: APP, stdio: 'ignore', detached: true });

let code = 1;
try {
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(base + '/api/me')).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const env = { ...process.env, PYS_BASE: base, PYS_TG_LOG: tgLog };
  const run = (file) => new Promise((res) => spawn(process.execPath, [join(APP, 'test', 'acceptance', file)], { env, stdio: 'inherit' }).on('exit', res));
  code = await run('api.mjs');
  if (!apiOnly) code = (await run('ui.mjs')) || code;
} finally {
  try { process.kill(-dev.pid); } catch { /* already gone */ }
  tg.close();
  rmSync(work, { recursive: true, force: true });
}
console.log(code ? '\nACCEPTANCE FAILED' : '\nACCEPTANCE PASSED');
process.exit(code);
