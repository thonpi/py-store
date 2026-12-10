#!/usr/bin/env node
// Export the whole D1 database to backups/py-store-YYYY-MM-DD.sql (schema + data).
//   npm run backup            the live (remote) database: needs `npx wrangler login`
//   npm run backup -- --local the local development database
// D1 also keeps 30 days of point-in-time history (Time Travel); this file is the copy you keep yourself.
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';

const where = process.argv.includes('--local') ? '--local' : '--remote';
const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
mkdirSync('backups', { recursive: true });
const out = `backups/py-store-${day}${where === '--local' ? '-local' : ''}.sql`;
execFileSync('npx', ['wrangler', 'd1', 'export', 'py-store', where, '--output', out], { stdio: 'inherit' });
console.log(`Saved ${out} (${Math.round(statSync(out).size / 1024)} KB)`);
