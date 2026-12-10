// Screen part of the acceptance test (needs the data api.mjs created). Phone-sized browser.
// Visits every screen as owner and staff in Khmer and English, and drives the key forms:
// taking an order, adding a category, recording a refund. Fails on any page error or error box.
import { chromium } from 'playwright';

const B = process.env.PYS_BASE || 'http://127.0.0.1:8790';
const results = [];
const ok = (name, cond, info) => results.push({ name, pass: !!cond, info });
const browser = await chromium.launch();

async function login(user, pass, lang) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(`${page.url()}: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  await page.goto(B + '/');
  await page.evaluate((l) => localStorage.setItem('pys_lang', l), lang);
  await page.goto(B + '/');
  await page.fill('input[name=username]', user);
  await page.fill('input[name=password]', pass);
  await page.click('button.primary');
  await page.waitForSelector('.top');
  return page;
}
async function visit(page, hash) {
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(500);
  const box = await page.$('main .alert.bad');
  return box ? await box.innerText() : null;
}

const OWNER = ['#/', '#/orders', '#/orders/new', '#/orders/1', '#/orders/1/items', '#/orders/1/invoice', '#/orders/1/invoice?lang=en',
  '#/products', '#/products/1', '#/products/new', '#/purchases', '#/purchases/new', '#/purchases/1', '#/purchases/2/edit',
  '#/customers', '#/customers/1', '#/money?tab=cod', '#/money?tab=expenses', '#/money?tab=pnl', '#/money?tab=stock',
  '#/settings', '#/categories', '#/categories?edit=new', '#/pricelist', '#/pricelist?tier=wholesale', '#/labels'];
const STAFF = ['#/', '#/orders', '#/orders/new', '#/orders/2', '#/products', '#/products/1', '#/customers', '#/customers/1',
  '#/settings', '#/pricelist', '#/labels', '#/money'];

for (const lang of ['km', 'en']) {
  const o = await login('owner', 'ownerpass1', lang);
  for (const h of OWNER) { const err = await visit(o, h); ok(`owner ${lang} ${h}`, !err, err); }
  ok(`owner ${lang}: no page errors`, !o.errors.length, o.errors);
  ok(`owner ${lang}: brand from shop name`, (await o.$eval('.brand', (e) => e.textContent)).includes('PY Store'), await o.$eval('.brand', (e) => e.textContent));
  const s = await login('staffa', 'staffpass1', lang);
  for (const h of STAFF) { const err = await visit(s, h); ok(`staff ${lang} ${h}`, !err, err); }
  const nav = await s.$$eval('nav.side a', (as) => as.map((a) => a.getAttribute('href')));
  ok(`staff ${lang}: no purchases in menu`, !nav.includes('#/purchases'), nav);
  ok(`staff ${lang}: no page errors`, !s.errors.length, s.errors);
  await s.context().close();
  await o.context().close();
}

// Forms, as the owner in Khmer.
const o = await login('owner', 'ownerpass1', 'km');
await visit(o, '#/categories?edit=new');
await o.fill('#cf [name=name]', 'សម្លៀកបំពាក់');
await o.fill('#cf [name=name_en]', 'Clothes');
await o.click('#cf button.primary');
await o.waitForTimeout(800);
ok('category added through the form', (await o.content()).includes('សម្លៀកបំពាក់'));
await visit(o, '#/products/1');
ok('product form offers the new category', (await o.$$eval('select[name=category_id] option', (os) => os.map((x) => x.textContent))).some((x) => x.includes('សម្លៀកបំពាក់')));

await visit(o, '#/orders/new');
await o.fill('input[name=phone]', '012 888 999');
await o.fill('#ps', 'PY0001');
await o.waitForTimeout(300);
await o.click('#pr button');
await o.click('#save');
await o.waitForTimeout(1200);
const orderHash = await o.evaluate(() => location.hash);
ok('order taken through the screens', /^#\/orders\/\d+$/.test(orderHash), orderHash);

// Pay it by ABA, cancel it, and record the refund the app offers.
const oid = orderHash.split('/').pop();
await o.evaluate(async (id) => fetch('/api/orders/' + id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payment_method: 'aba', paid_amount: 5.5 }) }), oid);
await visit(o, '#/orders'); // leave and come back so the page reloads the paid order
await visit(o, '#/orders/' + oid);
await o.click('[data-st=cancelled]');
await o.waitForSelector('dialog[open] #rf', { timeout: 5000 }).catch(() => null);
ok('refund offered after cancelling a paid order', !!(await o.$('dialog[open] #rf')));
if (await o.$('dialog[open] #rf')) { await o.click('dialog[open] button[value=ok]'); await o.waitForTimeout(900); }
const after = await o.evaluate((id) => fetch('/api/orders/' + id).then((r) => r.json()), oid);
ok('refund recorded from the dialog', after.paid_amount === 0, after.paid_amount);
ok('forms: no page errors', !o.errors.length, o.errors);

// Public shop page.
const p = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
const perr = [];
p.on('pageerror', (e) => perr.push(e.message));
await p.goto(B + '/shop');
await p.waitForTimeout(1000);
ok('shop page shows products', (await p.$$('.pcard')).length > 0);
ok('shop page: no errors', !perr.length, perr);
await browser.close();

const failed = results.filter((r) => !r.pass);
for (const r of failed) console.log(`  ✗ ${r.name} → ${String(JSON.stringify(r.info) ?? "").slice(0, 300)}`);
console.log(`${results.length - failed.length}/${results.length} screen checks passed`);
process.exit(failed.length ? 1 : 0);
