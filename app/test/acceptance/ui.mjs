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
  if (await page.$('main.busy')) { await page.waitForTimeout(1500); if (await page.$('main.busy')) return 'page left blurred (busy)'; }
  return box ? await box.innerText() : null;
}

const OWNER = ['#/', '#/orders', '#/orders/new', '#/orders/1', '#/orders/1/items', '#/orders/1/invoice', '#/orders/1/invoice?lang=en',
  '#/products', '#/products/1', '#/products/new', '#/purchases', '#/purchases/new', '#/purchases/1', '#/purchases/2/edit',
  '#/customers', '#/customers/1', '#/money?tab=cod', '#/money?tab=expenses', '#/money?tab=pnl', '#/money?tab=stock',
  '#/settings', '#/categories', '#/categories?edit=new', '#/cost-types', '#/pricelist', '#/pricelist?tier=wholesale', '#/labels'];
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
await o.waitForTimeout(3200); // the app keeps GETs a few seconds; this change came from outside it
await visit(o, '#/orders');
await visit(o, '#/orders/' + oid);
await o.click('[data-st=cancelled]');
await o.waitForSelector('dialog[open] #rf', { timeout: 5000 }).catch(() => null);
ok('refund offered after cancelling a paid order', !!(await o.$('dialog[open] #rf')));
if (await o.$('dialog[open] #rf')) { await o.click('dialog[open] button[value=ok]'); await o.waitForTimeout(900); }
const after = await o.evaluate((id) => fetch('/api/orders/' + id).then((r) => r.json()), oid);
ok('refund recorded from the dialog', after.paid_amount === 0, after.paid_amount);
ok('forms: no page errors', !o.errors.length, o.errors);

// A new batch from the invoice totals: per-item grams and $ are worked out, costs added with a type.
await visit(o, '#/purchases/new');
await o.fill('#ps', 'PY0001');
await o.waitForTimeout(300);
await o.click('#pr button');
await o.fill('#l0qty', '10');
await o.fill('#l0total_g', '2500');
await o.fill('#l0total_usd', '17');
const calc0 = await o.innerText('#calc0');
ok('batch line: per item 250 g and $1.70', calc0.includes('250 g') && calc0.includes('$1.70'), calc0);
await o.click('#addcost');
await o.fill('#costs [data-k=amount]', '5');
ok('batch total includes the cost ($22.00)', (await o.innerText('#tot')).includes('$22.00'), await o.innerText('#tot'));
await o.click('#save');
await o.waitForTimeout(1200);
const poHash = await o.evaluate(() => location.hash);
ok('batch saved', /^#\/purchases\/\d+$/.test(poHash), poHash);
// Our own option picker: tap the cost type, choose one, then add the cost.
await o.click('label[for=ct]');
await o.waitForSelector('dialog.picker[open]', { timeout: 3000 }).catch(() => null);
ok('tapping a select opens our picker (not the browser list)', !!(await o.$('dialog.picker[open]')));
if (await o.$('dialog.picker[open]')) await o.click('dialog.picker button[data-i="3"]');
const pk = await o.evaluate(() => ({ idx: document.querySelector('#ct')?.selectedIndex, open: !!document.querySelector('dialog.picker'), hash: location.hash, n: document.querySelector('#ct')?.options.length }));
ok('picker sets the value', pk.idx === 3 && !pk.open, pk);
await o.fill('#cf [name=amount]', '2.5');
await o.click('#cf button.dark');
await o.waitForTimeout(1000);
ok('cost logged on the batch', (await o.innerText('main')).includes('$7.50'), null);
const pad = await o.$eval('#ct', (e) => parseFloat(getComputedStyle(e).paddingRight));
ok('select text clears the arrow', pad >= 30, pad);

// Filters change the list in place: the header stays, no full reload, and they apply without a Search button.
await visit(o, '#/products');
await o.evaluate(() => { document.querySelector('.top').dataset.keep = '1'; });
const catBox = await (await o.$('#qf select[name=cat]')).boundingBox();
await o.mouse.click(catBox.x + catBox.width / 2, catBox.y + catBox.height / 2);
await o.waitForSelector('dialog.picker[open]', { timeout: 3000 }).catch(() => null);
if (await o.$('dialog.picker[open]')) await o.click('dialog.picker button[data-i="1"]');
await o.waitForTimeout(800);
ok('category filter applies at once', /cat=\d+/.test(await o.evaluate(() => location.hash)), await o.evaluate(() => location.hash));
await o.click('.chips a:nth-child(2)');
await o.waitForTimeout(600);
ok('header kept while filtering (no full reload)', (await o.evaluate(() => document.querySelector('.top')?.dataset.keep)) === '1');
await o.fill('#qf [name=q]', 'zzz');
await o.waitForTimeout(900);
ok('search applies as you type and keeps the cursor', (await o.evaluate(() => location.hash)).includes('q=zzz') && (await o.evaluate(() => document.activeElement?.name)) === 'q', await o.evaluate(() => location.hash));
ok('batch / picker / filters: no page errors', !o.errors.length, o.errors);

// Editable rows: saving one row keeps what was typed in the others; "Save all" saves the rest.
await visit(o, '#/settings');
await o.fill('#supt tr[data-id="1"] [name=contact]', 'WeChat yiwu01');
await o.fill('#supt tr[data-id=""] [name=name]', 'Guangzhou Toys');
await o.click('#supt tr[data-id=""] [data-saverow]');
await o.waitForTimeout(900);
ok('new supplier saved in place, a fresh empty row added', (await o.$$('#supt tr[data-id]')).length === 3 && !!(await o.$('#supt tr[data-id=""]')));
ok('the other row kept its unsaved text', (await o.inputValue('#supt tr[data-id="1"] [name=contact]')) === 'WeChat yiwu01' && !!(await o.$('#supt tr.dirty')));
await o.click('[data-saveall=supt]');
await o.waitForTimeout(900);
const sups = await o.evaluate(() => fetch('/api/suppliers').then((r) => r.json()));
ok('save all saved the edited row', sups.find((x) => x.id === 1)?.contact === 'WeChat yiwu01' && sups.some((x) => x.name === 'Guangzhou Toys'), sups);
ok('table cells stay table cells (users, suppliers)', await o.evaluate(() => [...document.querySelectorAll('main table:not(.rows) td:not(.hide-sm)')].every((td) => getComputedStyle(td).display === 'table-cell')));
// Wide screen: the two password boxes share a row and must line up even though one label is longer.
await o.setViewportSize({ width: 1100, height: 900 });
await o.waitForTimeout(200);
const pw = await o.evaluate(() => [...document.querySelectorAll('#pwf input')].map((i) => Math.round(i.getBoundingClientRect().top)));
ok('boxes in one form row line up (password form)', pw.length === 2 && pw[0] === pw[1], pw);
await o.setViewportSize({ width: 390, height: 844 });
ok('loading bar present; no overscroll bounce', await o.evaluate(() => !!document.querySelector('#pbar') && getComputedStyle(document.documentElement).overscrollBehaviorY === 'none'));
ok('settings rows: no page errors', !o.errors.length, o.errors);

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
