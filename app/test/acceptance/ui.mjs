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
  '#/settings', '#/categories', '#/categories?edit=new', '#/cost-types', '#/delivery', '#/money?tab=shop', '#/pricelist', '#/pricelist?tier=wholesale', '#/labels'];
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

// Product screen (owner): photo manager, description, public switch.
await o.setViewportSize({ width: 1100, height: 900 });
await visit(o, '#/products/1');
ok('product: photo manager with the cover', (await o.$$('#photos figure')).length >= 1 && !!(await o.$('#photos .cover')));
ok('product: description is a text area with the note', (await o.$eval('textarea[name=notes]', (e) => e.value)).includes('Waterproof'));
ok('product: show-on-shop switch ticked', await o.$eval('input[name=public]', (e) => e.checked));
ok('product: delivery tick boxes, no 1688 link box', (await o.$$('input[name=delivery_id]')).length >= 2 && !(await o.$('input[name=source_url]')));
// Post text: Telegram link only, never the shop phone (the setting may be written "@name").
await o.evaluate(() => fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shop_phone: '097 000 0001', shop_telegram: '@pystore_test' }) }));
await o.reload(); await o.waitForSelector('#post');
await o.evaluate(() => { window.__post = ''; navigator.clipboard.writeText = async (x) => { window.__post = x; }; });
await o.click('#post');
const post = await o.evaluate(() => window.__post);
ok('post text: Telegram link, no phone number', post.includes('💬 Telegram: https://t.me/pystore_test') && !post.includes('097 000 0001') && !post.includes('📞'), post);
await o.evaluate(() => fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shop_telegram: 'https://t.me/pystore_test' }) }));
await visit(o, '#/delivery');
ok('delivery options screen: rows with area, time, fee', (await o.$$('#dlt tr[data-id]')).length >= 3 && !!(await o.$('#dlt input[type=time]')));
// Added on the screen itself (a delivery option has no name field).
const dlBefore = (await o.$$('#dlt tr[data-id]:not([data-id=""])')).length;
await o.fill('#dlt tr[data-id=""] [name=time_from]', '18:00');
await o.fill('#dlt tr[data-id=""] [name=time_to]', '21:00');
await o.fill('#dlt tr[data-id=""] [name=fee]', '2');
await o.fill('#dlt tr[data-id=""] [name=note]', 'Order by day');
await o.click('#dlt tr[data-id=""] [data-saverow]');
await o.waitForTimeout(500);
ok('delivery options screen: a new Phnom Penh option saves', (await o.$$('#dlt tr[data-id]:not([data-id=""])')).length === dlBefore + 1, await o.textContent('#toast'));
await o.selectOption('#dlt tr[data-id=""] [name=scope]', 'provinces');
ok('delivery options screen: the fresh row also turns its times off for provinces', await o.$eval('#dlt tr[data-id=""] [name=time_from]', (x) => x.disabled));
await o.click('#dlt tr[data-id=""] [data-saverow]');
await o.waitForTimeout(500);
ok('delivery options screen: a new provinces option saves', (await o.$$('#dlt tr[data-id]:not([data-id=""])')).length === dlBefore + 2, await o.textContent('#toast'));

// Shop numbers are set, but the public shop shows no phone or call button (Telegram only).
await o.evaluate(() => fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shop_phone: '097 000 0001 / 012 000 002' }) }));

// Public shop page: wide screen, then phone.
const shopCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const p = await shopCtx.newPage();
const perr = [];
p.on('pageerror', (e) => perr.push(e.message));
await p.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; });
await p.goto(B + '/shop');
await p.waitForSelector('.card');
const noOverflow = () => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
ok('shop: products shown as cards', (await p.$$('.card')).length >= 3, (await p.$$('.card')).length);
ok('shop (1280px): at least 4 cards per row', await p.$eval('#grid', (g) => getComputedStyle(g).gridTemplateColumns.split(' ').length >= 4), await p.$eval('#grid', (g) => getComputedStyle(g).gridTemplateColumns));
ok('shop (1280px): nothing wider than the screen', await noOverflow());
ok('shop: a tall photo still fills a square, cards line up', await p.evaluate(async () => {
  const img = document.querySelector('.card .img img');
  img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="300"><rect width="100" height="300" fill="red"/></svg>');
  await new Promise((r) => setTimeout(r, 200));
  return [...document.querySelectorAll('.card .img')].every((f) => Math.abs(f.offsetWidth - f.offsetHeight) <= 1);
}));
ok('shop: logo and Telegram in the header', !!(await p.$('.logo svg')) && !!(await p.$('#contact a[href^="https://t.me/pystore_test"]')));
ok('shop: incoming product shows sold out, no date', await p.evaluate(() => { const c = [...document.querySelectorAll('.card')].find((x) => x.textContent.includes('ឆ័ត្រ')); return !!c && c.classList.contains('sold') && !/\d{4}-\d{2}-\d{2}/.test(c.textContent); }));
await p.fill('#q', 'ឆ័ត្រ');
ok('shop: search filters in place and keeps the box', (await p.$$('.card')).length === 1 && await p.evaluate(() => document.activeElement?.id === 'q'));
ok('shop: footer stays at the bottom with few products', await p.evaluate(() => Math.abs(document.querySelector('.foot').getBoundingClientRect().bottom - window.innerHeight) <= 2));
await p.fill('#q', '');
await p.click('.card[data-p="1"]');
await p.waitForSelector('.info h1');
ok('shop: product page has its own link', new URL(p.url()).searchParams.get('p') === '1', p.url());
ok('shop: product page shows description and price', (await p.textContent('.desc')).includes('Waterproof') && /\$\d/.test(await p.textContent('.info .price')));
ok('shop: "Black / White" shows as two choices', await p.evaluate(() => { const b = [...document.querySelectorAll('.choices button')].map((x) => x.textContent.trim()); return b.includes('Black') && b.includes('White'); }));
await p.click('.choices button:has-text("White")');
ok('shop: picking a choice marks it', (await p.textContent('.choices button.on')).trim() === 'White');
ok('shop: delivery choices shown', (await p.$$('.dl')).length === 2 && (await p.textContent('.dlist')).includes('18:00–21:00'));
await p.click('[data-q="1"]');
ok('shop: quantity goes up', (await p.textContent('.qty output')).trim() === '2');
await p.click('#order');
const opened = await p.evaluate(() => window.__opened);
const msg = opened[0] ? new URL(opened[0]).searchParams.get('text') || '' : '';
ok('shop: order opens the shop Telegram with the order written', opened[0]?.startsWith('https://t.me/pystore_test') && msg.includes('កាបូបស្ពាយ') && msg.includes('White') && msg.includes('× 2') && msg.includes('/shop?p=1'), [opened, msg]);
await p.fill('#oform [name=name]', 'Sreyneang');
await p.fill('#oform [name=phone]', '015 444 333');
await p.fill('#oform [name=address]', 'Toul Kork, Phnom Penh');
await p.click('#send');
await p.waitForTimeout(600);
ok('shop: send order asks for a delivery first', !(await p.$('#done')));
await p.click('.dl >> nth=0');
ok('shop: typed details kept after picking delivery', (await p.inputValue('#oform [name=name]')) === 'Sreyneang');
const replies = [];
p.on('response', async (res) => { if (res.url().includes('/api/public/orders')) replies.push(`${res.status()} ${await res.text().catch(() => '')}`); });
await p.click('#send');
await p.waitForSelector('#done', { timeout: 5000 }).catch(() => {});
const doneText = (await p.textContent('#done').catch(() => '')) || '';
ok('shop: order sent, thank-you with reference', /W\d+/.test(doneText), [replies, await p.textContent('#toast')]);
ok('shop: "order again" button after sending', !!(await p.$('#again')));
if (await p.$('#again')) await p.click('#again');
ok('shop: next order remembers name and phone', !!(await p.$('#oform')) && (await p.inputValue('#oform [name=name]')) === 'Sreyneang' && (await p.inputValue('#oform [name=phone]')) === '015 444 333');
await p.click('#lang');
ok('shop: English button text', (await p.textContent('#order')).includes('Order on Telegram'));
await p.click('#back');
await p.waitForSelector('.card');
ok('shop: back to all products', (await p.$$('.card')).length >= 3 && !new URL(p.url()).searchParams.get('p'));
await p.goBack(); await p.waitForSelector('.info h1');
ok('shop: browser back/forward works', new URL(p.url()).searchParams.get('p') === '1');
const stuck = async () => p.evaluate(async () => {
  window.scrollTo(0, 600); await new Promise((r) => setTimeout(r, 150));
  const h = document.querySelector('.head').getBoundingClientRect();
  return window.scrollY > 0 && h.top === 0 && getComputedStyle(document.documentElement).overscrollBehaviorY === 'none';
});
ok('shop: header stays at the top while scrolling, no overscroll gap', await stuck());
await p.setViewportSize({ width: 390, height: 844 });
await p.goto(B + '/shop');
await p.waitForSelector('.card');
ok('shop (phone): two cards per row, nothing wider than the screen', await p.$eval('#grid', (g) => getComputedStyle(g).gridTemplateColumns.split(' ').length === 2) && await noOverflow());
await p.goto(B + '/shop?p=1');
await p.waitForSelector('.info h1');
ok('shop (phone): product page fits the screen', await noOverflow());
ok('shop (phone): slim sticky header in one row', await stuck() && await p.$eval('.head', (h) => h.offsetHeight <= 72));
await p.goto(B + '/shop'); await p.waitForSelector('.card');
ok('shop (phone): search bar sticks just under the header', await p.evaluate(async () => {
  document.querySelector('.foot').style.marginTop = '2000px'; window.scrollTo(0, 900); await new Promise((r) => setTimeout(r, 150));
  return Math.abs(document.querySelector('#bar').getBoundingClientRect().top - document.querySelector('.head').getBoundingClientRect().bottom) <= 1;
}));
await p.goto(B + '/shop?p=1'); await p.waitForSelector('.info h1');
ok('shop: no call buttons or phone numbers anywhere', (await p.$$('a[href^="tel:"]')).length === 0 && !(await p.textContent('body')).includes('097 000 0001'));
await p.goto(B + '/shop?p=999999');
// The owner's report shows what the shop pages above counted (each kind once per visit).
await visit(o, '#/money?tab=shop&days=7');
ok('shop activity: tiles, bars and the product table', await o.$$eval('#shopstats .stat', (x) => x.length) === 4
  && await o.$$eval('.sbars .sb', (x) => x.length) === 7 && !!(await o.$('#shopprod tr[data-p="1"]')));
ok('shop activity: product views counted from the shop pages', +(await o.textContent('#shopstats [data-ev=view] .value')) >= 1
  && +(await o.textContent('#shopstats [data-ev=chat] .value')) >= 1);
await visit(o, '#/products/1');
ok('product page: owner sees 30 days on the shop', /\d/.test((await o.textContent('#pshop').catch(() => '')) || ''));

await p.waitForTimeout(800);
ok('shop: unknown product says it is gone', !!(await p.$('.empty')) && !!(await p.$('#back')));
ok('shop page: no errors', !perr.length, perr);
await browser.close();

const failed = results.filter((r) => !r.pass);
for (const r of failed) console.log(`  ✗ ${r.name} → ${String(JSON.stringify(r.info) ?? "").slice(0, 300)}`);
console.log(`${results.length - failed.length}/${results.length} screen checks passed`);
process.exit(failed.length ? 1 : 0);
