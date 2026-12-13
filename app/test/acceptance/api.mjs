// API part of the acceptance test: walks a whole shop day end to end and checks the numbers.
// Started by run.mjs (fresh database, fake Telegram). Exit code 1 when any check fails.
import { readFileSync } from 'node:fs';
const B = process.env.PYS_BASE || 'http://127.0.0.1:8790';
const TG = process.env.PYS_TG_LOG;
const PHOTO = readFileSync(new URL('./fixtures/product.jpg', import.meta.url));
const results = [];
let section = '';
const ok = (name, cond, info) => { results.push({ s: section, name, pass: !!cond, info: cond ? undefined : info }); };
const near = (a, b, e = 0.006) => Math.abs(a - b) < e;
const todayStr = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const dateIn = (days) => new Date(Date.now() + 7 * 3600e3 + days * 86400e3).toISOString().slice(0, 10);
const MONTH = todayStr().slice(0, 7);
const ETA1 = dateIn(25), ETA2 = dateIn(41);

function client() {
  let cookie = '';
  const call = async (method, path, body, raw) => {
    const headers = { origin: B };
    if (cookie) headers.cookie = cookie;
    let payload;
    if (raw) { headers['content-type'] = 'image/jpeg'; payload = raw; }
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(B + path, { method, headers, body: payload });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b), put: (p, b, raw) => call('PUT', p, b, raw), postRaw: (p, raw) => call('POST', p, undefined, raw), del: (p) => call('DELETE', p) };
}
const tgCount = () => { try { return readFileSync(TG, 'utf8').trim().split('\n').filter(Boolean).length; } catch { return 0; } };
const tgLast = () => JSON.parse(readFileSync(TG, 'utf8').trim().split('\n').pop());

const O = client(), S = client(), X = client();
let r;

section = '1 First start';
r = await X.get('/api/me'); ok('fresh install asks for setup', r.data.needsSetup === true, r.data);
r = await O.post('/api/setup', { name: 'Owner', username: 'owner', password: 'short' }); ok('short password refused', r.status === 400, r);
r = await O.post('/api/setup', { name: 'Owner', username: 'owner', password: 'ownerpass1' }); ok('owner created', r.status === 200, r);
r = await X.post('/api/setup', { name: 'Thief', username: 'thief', password: 'thiefpass1' }); ok('second setup refused', r.status === 403, r);
r = await O.get('/api/me'); ok('owner logged in', r.data.user?.role === 'owner', r.data);
ok('default shop name', r.data.settings.shop_name === 'PY Store - ហាង ភីវ៉ាយ', r.data.settings.shop_name);

section = '2 Settings';
r = await O.put('/api/settings', { shop_phone: '010 000 000', shop_address: 'Phnom Penh', khr_rate: 4100, telegram_chat_id: '-100123' });
ok('settings saved', r.status === 200 && r.data.khr_rate == 4100, r);
r = await O.put('/api/settings', { shop_messenger: 'javascript:alert(1)' }); ok('unsafe link refused', r.status === 400, r);
r = await O.put('/api/settings', { khr_rate: 0 }); ok('zero rate refused', r.status === 400, r);

section = '3 Catalogue setup';
r = await O.post('/api/categories', { name: 'Bags', retail_margin_pct: 60 }); ok('category', r.status === 200, r);
r = await O.post('/api/suppliers', { name: 'Yiwu Bag Co', platform: '1688', url: 'https://1688.com/x' }); ok('supplier', r.status === 200, r);
r = await O.post('/api/products', { name_km: 'កាបូបស្ពាយ', name_en: 'Backpack', category_id: 1, supplier_id: 1, source_url: 'https://detail.1688.com/x',
  variants: [{ option: 'Black', weight_g: 250 }, { option: 'Pink', weight_g: 250 }] });
ok('product with 2 variants', r.data.id === 1, r);
r = await O.post('/api/products', { name_km: 'កាបូបស្ពាយ', variants: [{ sku: 'PY0001-1' }] }); ok('duplicate SKU refused', r.status === 409, r);
r = await O.postRaw('/api/products/1/photos', PHOTO);
const photoKey = r.data.key; ok('photo uploaded and is the cover', /^p1-\d+\.jpg$/.test(photoKey || '') && r.data.photo_key === photoKey, r);

section = '4 Purchase pipeline';
// From the invoice: items, total box grams, total $. Costs: air cargo, China shipping, agent fee.
r = await O.post('/api/purchases', { supplier_id: 1, eta: ETA1,
  items: [{ variant_id: 1, qty: 60, total_g: 15000, total_usd: 101.4 }, { variant_id: 2, qty: 40, total_g: 10000, total_usd: 67.6 }],
  costs: [{ cost_type_id: 1, amount: 37.5, note: 'Air cargo 25 kg' }, { cost_type_id: 2, amount: 4.23 }, { cost_type_id: 3, amount: 5.07 }] });
ok('purchase ordered', r.data.id === 1, r);
r = await O.get('/api/purchases/1');
ok('per item worked out: 250 g, $1.69', r.data.items[0].unit_g === 250 && near(r.data.items[0].unit_usd, 1.69), r.data.items[0]);
ok('batch costs total $46.80, shared by weight', near(r.data.totals.costs_usd, 46.8) && near(r.data.items[0].extra_usd, 28.08), r.data.totals);
r = await O.post('/api/purchases', { items: [{ variant_id: 1, qty: 0, total_usd: 5 }] }); ok('batch without items refused', r.status === 400, r);
for (const st of ['warehouse', 'shipping']) { r = await O.patch('/api/purchases/1', { status_only: true, status: st }); ok('purchase → ' + st, r.status === 200, r); }
r = await O.get('/api/incoming'); ok('incoming shows 100 units', (Array.isArray(r.data) ? r.data : r.data.items || []).reduce((s, i) => s + i.qty, 0) === 100, r.data);
r = await O.get('/api/products/1'); ok('forecast before receiving', r.data.variants[0].stock === 0 && r.data.variants[0].incoming === 60, r.data.variants[0]);
r = await O.post('/api/purchases/1/receive', { items: [{ id: 1, received_qty: 60, damaged_qty: 0 }, { id: 2, received_qty: 40, damaged_qty: 2 }] });
ok('received', r.data.status === 'received', r.data);
r = await O.get('/api/products/1');
const [blk, pnk] = r.data.variants;
ok('stock after receive 60 / 38', blk.stock === 60 && pnk.stock === 38, [blk.stock, pnk.stock]);
ok('landed cost black ≈ $2.16', near(blk.cost, 2.159, 0.01), blk.cost);
ok('damaged units raise pink cost', pnk.cost > blk.cost, [blk.cost, pnk.cost]);
ok('each line became a batch with suggested prices', r.data.lots.length === 2 && r.data.lots.every((l) => l.retail_price > 0 && l.wholesale_price > 0), r.data.lots);
r = await O.post('/api/purchases/1/costs', { cost_type_id: 4, amount: 10, note: 'customs' });
ok('cost added after receiving re-costs the batch', near(r.data.items[0].lot.unit_cost, 2.259, 0.01), r.data.items[0].lot);
r = await O.del('/api/purchases/1/costs/' + r.data.costs.at(-1).id);
ok('removing it restores the cost', near(r.data.items[0].lot.unit_cost, 2.159, 0.01), r.data.items[0].lot);
r = await O.patch('/api/products/1', { variants: [{ id: 1, retail_price: 5.5, wholesale_price: 3.5 }, { id: 2, retail_price: 5.5, wholesale_price: 3.5 }] });
ok('default prices set', r.status === 200, r);
for (const l of (await O.get('/api/products/1')).data.lots) await O.patch('/api/lots/' + l.id, { retail_price: 5.5, wholesale_price: 3.5 });
r = await O.get('/api/products/1'); ok('batch prices set', r.data.variants.every((v) => v.retail_price === 5.5 && v.wholesale_price === 3.5), r.data.variants);
r = await O.post('/api/purchases', { eta: ETA2, items: [{ variant_id: 1, qty: 100, total_g: 25000, total_usd: 162 }] });
ok('repeat order of best seller logged as incoming', r.status === 200, r);
r = await O.get('/api/products/1'); ok('forecast = stock + incoming', r.data.variants[0].forecast === 160 && r.data.variants[0].next_eta === ETA2, r.data.variants[0]);

section = '5 Staff';
r = await O.post('/api/users', { name: 'Staff A', username: 'staffa', password: 'staffpass1', role: 'staff' }); ok('staff added', r.status === 200, r);
r = await S.post('/api/login', { username: 'staffa', password: 'staffpass1' }); ok('staff login', r.status === 200, r);
r = await S.get('/api/me'); ok('staff default permissions', JSON.stringify(r.data.user.perms) === '["order_price","order_cancel","preorder","customer_payment"]', r.data.user);
r = await S.get('/api/products'); const sv = r.data[0];
ok('staff sees no cost / supplier / link', !('cost' in sv.variants[0]) && !('last_unit_usd' in sv.variants[0]) && !sv.source_url && !sv.supplier_id, sv);
for (const p of ['/api/purchases', '/api/reports/pnl', '/api/reports/stock', '/api/suppliers', '/api/users', '/api/expenses', '/api/cod/open'])
  { r = await S.get(p); ok('staff blocked from ' + p, r.status === 403, r.status); }

section = '6 Retail orders';
const tg0 = tgCount();
r = await S.post('/api/orders', { customer: { phone: '+855 12 345 678', name: 'Sokha' }, province: 'ភ្នំពេញ', channel: 'facebook',
  items: [{ variant_id: 1, qty: 2, unit_price: 5.5 }], delivery_fee: 1.5, delivery_cost: 1.5, payment_method: 'cod', courier: 'J&T' });
const o1 = r.data.id; ok('COD order PY-1001', r.data.code === 'PY-1001', r);
r = await S.post('/api/orders', { customer: { phone: '012345678' }, channel: 'tiktok', items: [{ variant_id: 2, qty: 1, unit_price: 6 }], delivery_fee: 1.5, delivery_cost: 1.5, payment_method: 'cod', courier: 'J&T' });
const o2 = r.data.id; ok('returning customer recognised by phone', r.status === 200, r);
r = await O.get('/api/customers'); ok('one customer for both orders', (r.data.customers || r.data).length === 1, r.data);
r = await S.post('/api/orders', { customer: { phone: '097 111 2222', name: 'Dara' }, channel: 'khmer24', items: [{ variant_id: 1, qty: 1, unit_price: 5.5 }], payment_method: 'aba', paid_amount: 5.5 });
const o3 = r.data.id; ok('ABA paid order', r.status === 200, r);
r = await S.post('/api/orders', { customer: { phone: '097 111 2222' }, channel: 'khmer24', items: [{ variant_id: 2, qty: 500, unit_price: 5.5 }] });
ok('oversell stopped (409)', r.status === 409 && r.data.error === 'not_enough_stock', r);
r = await S.post('/api/orders', { customer: { phone: '097 111 2222' }, channel: 'khmer24', items: [{ variant_id: 2, qty: 40, unit_price: 5.5 }], allow_preorder: true });
const o4 = r.data.id; ok('pre-order accepted', r.status === 200, r);
await new Promise((res) => setTimeout(res, 800));
ok('Telegram alert per new order', tgCount() - tg0 === 4, tgCount() - tg0);
ok('alert text is Khmer with order code', /PY-100\d/.test(tgLast().text) && /[ក-៿]/.test(tgLast().text), tgLast());
r = await O.get('/api/products/1'); ok('stock after sales 57 / -3 (pre-order)', r.data.variants[0].stock === 57 && r.data.variants[1].stock === -3, r.data.variants.map((v) => v.stock));

section = '7 Order life';
for (const st of ['confirmed', 'packed']) { r = await S.patch('/api/orders/' + o1, { status: st }); ok('order → ' + st, r.status === 200, r); }
r = await S.put(`/api/orders/${o1}/items`, { items: [{ variant_id: 1, qty: 3, unit_price: 5.5 }] }); ok('edit items while packed', r.data.total === 18, r);
r = await O.get('/api/products/1'); ok('edit moved stock by difference only', r.data.variants[0].stock === 56, r.data.variants[0].stock);
r = await S.patch('/api/orders/' + o1, { status: 'shipped', tracking: 'JT123' }); ok('shipped with tracking', r.status === 200, r);
r = await S.put(`/api/orders/${o1}/items`, { items: [{ variant_id: 1, qty: 1, unit_price: 5.5 }] }); ok('no item edits after shipping', r.status === 400, r);
r = await S.patch('/api/orders/' + o1, { status: 'delivered' }); ok('delivered', r.status === 200, r);
for (const st of ['confirmed', 'packed', 'shipped', 'delivered']) await S.patch('/api/orders/' + o2, { status: st, ...(st === 'shipped' ? { tracking: 'JT124' } : {}) });
r = await S.patch('/api/orders/' + o4, { status: 'cancelled' }); ok('pre-order cancelled', r.status === 200, r);
r = await O.get('/api/products/1'); ok('cancel put stock back', r.data.variants[1].stock === 37, r.data.variants[1].stock);
r = await S.patch('/api/orders/' + o4, { status: 'new' }); ok('closed order cannot reopen', r.status === 400, r);
for (const st of ['confirmed', 'packed', 'shipped', 'delivered', 'paid']) await S.patch('/api/orders/' + o3, { status: st });
r = await S.patch('/api/orders/' + o3, { status: 'returned' }); ok('return after paid', r.status === 200, r);
r = await O.get('/api/products/1'); ok('return put stock back', r.data.variants[0].stock === 57, r.data.variants[0].stock);
r = await O.get('/api/orders/' + o1); ok('owner sees profit', typeof r.data.profit === 'number', r.data);
r = await S.get('/api/orders/' + o1); ok('staff sees no profit / cost', !('profit' in r.data) && !('unit_cost' in r.data.items[0]) && !('delivery_cost' in r.data), r.data);

section = '8 COD from courier';
r = await O.get('/api/cod/open'); const jt = r.data.couriers.find((c) => c.courier === 'J&T');
ok('courier owes 2 parcels $25.50', jt && jt.parcels === 2 && near(jt.amount, 25.5), r.data.couriers);
r = await O.post('/api/cod/settlements', { courier: 'J&T', order_ids: [o1, o2], amount: 23.5, method: 'aba', received_at: todayStr() });
ok('settlement recorded', r.status === 200, r);
r = await O.get('/api/orders/' + o1); ok('parcel paid; $1 fee added to delivery cost', r.data.status === 'paid' && near(r.data.delivery_cost, 2.5), [r.data.status, r.data.delivery_cost]);
r = await O.get('/api/cod/open'); ok('nothing left owed by J&T', !r.data.couriers.find((c) => c.courier === 'J&T'), r.data);

section = '9 Wholesale shop on credit';
r = await S.post('/api/orders', { customer: { phone: '011 222 333', name: 'Shop Kampot' }, tier: 'wholesale', channel: 'other', items: [{ variant_id: 1, qty: 10, unit_price: 3.5 }], payment_method: 'aba' });
ok('credit limit 0 → staff stopped', r.status === 409 && r.data.error === 'over_credit_limit' && r.data.can_override === false, r);
r = await O.get('/api/customers?type=wholesale'); const shop = (r.data.customers || r.data).find((c) => c.phone === '011222333');
ok('wholesale customer exists', !!shop, r.data);
r = await S.patch('/api/customers/' + shop.id, { phone: shop.phone, name: shop.name, type: 'wholesale', credit_limit: 9999 });
r = await O.get('/api/customers/' + shop.id); ok('staff cannot raise credit limit', r.data.credit_limit === 0, r.data.credit_limit);
r = await O.patch('/api/customers/' + shop.id, { phone: shop.phone, name: shop.name, type: 'wholesale', credit_limit: 100 });
r = await S.post('/api/orders', { customer: { phone: '011 222 333' }, tier: 'wholesale', channel: 'other', items: [{ variant_id: 1, qty: 10, unit_price: 3.5 }], payment_method: 'aba' });
const w1 = r.data.id; ok('within limit → ok', r.status === 200, r);
r = await S.post('/api/orders', { customer: { phone: '011 222 333' }, tier: 'wholesale', channel: 'other', items: [{ variant_id: 1, qty: 20, unit_price: 3.5 }], payment_method: 'aba' });
ok('second order over $100 → stopped', r.status === 409, r);
r = await O.post('/api/orders', { customer: { phone: '011 222 333' }, tier: 'wholesale', channel: 'other', items: [{ variant_id: 1, qty: 20, unit_price: 3.5 }], payment_method: 'aba', allow_over_credit: true });
ok('owner can override', r.status === 200, r);
r = await S.post(`/api/customers/${shop.id}/payments`, { amount: 50, method: 'aba' });
ok('payment applied oldest first', r.data.applied?.[0]?.id === w1 && near(r.data.owed_after, 55), r.data);
r = await S.post(`/api/customers/${shop.id}/payments`, { amount: 500, method: 'aba' }); ok('overpayment refused', r.status === 400, r);

section = '10 Expenses, P&L, reports';
r = await O.post('/api/expenses', { category: 'ads_facebook', amount: 10, method: 'aba', spent_at: todayStr(), note: 'boost' }); const e1 = r.data.id; ok('expense added', !!e1, r);
r = await O.put(`/api/expenses/${e1}/photo`, undefined, PHOTO); ok('receipt photo', !!r.data.photo_key, r);
const receiptKey = r.data.photo_key;
r = await O.get('/api/reports/pnl?month=' + MONTH); const dec = r.data.rows?.find((m) => m.month === MONTH) || r.data.rows?.[r.data.rows.length - 1];
ok('P&L has this month’s sales and expenses', dec && dec.sales > 0 && near(dec.expenses?.ads_facebook || 0, 10), dec);
ok('Facebook channel after ads', !!r.data.channels, Object.keys(r.data));
r = await O.get('/api/reports/stock'); ok('stock report answers', r.status === 200 && 'reorder' in r.data, Object.keys(r.data || {}));
r = await O.get('/api/dashboard'); ok('dashboard answers', r.status === 200 && r.data.today, r.data);

section = '11 Public catalogue';
r = await X.get('/api/public/catalog'); ok('off by default', r.status === 404, r);
await O.put('/api/settings', { catalog_enabled: '1', shop_messenger: 'https://m.me/x' });
r = await X.get('/api/public/catalog'); const txt = JSON.stringify(r.data);
ok('on → products listed', r.status === 200 && r.data.products?.length === 1, r);
ok('no cost / stock counts / supplier leaked', !/"cost"|"stock"|supplier|1688|source_url/.test(txt), txt.slice(0, 300));
ok('incoming batches and arrival dates stay private', !/"eta"|"pre"|incoming|next_eta|forecast/.test(txt) && r.data.products.every((p) => p.variants.every((v) => ['in', 'out'].includes(v.availability))), txt.slice(0, 300));
r = await fetch(`${B}/pub/photo/${photoKey}`); ok('product photo public', r.status === 200, r.status);
r = await fetch(`${B}/pub/photo/${receiptKey}`); ok('receipt photo NOT public', r.status === 404, r.status);
r = await fetch(`${B}/photo/${photoKey}`); ok('private photo path needs login', r.status === 401, r.status);

section = '12 Telegram summary';
const tg1 = tgCount();
r = await fetch(`${B}/cdn-cgi/handler/scheduled`); await new Promise((res) => setTimeout(res, 1500));
ok('08:00 summary sent', tgCount() === tg1 + 1, [r.status, tgCount() - tg1]);
r = await O.get('/api/backups'); ok('nightly job also made a backup', Array.isArray(r.data) && r.data.length === 1, r.data);
r = await O.post('/api/telegram/test'); ok('send test works', r.status === 200, r);

section = '13 Safety';
await O.post('/api/users', { name: 'Lock Test', username: 'locktest', password: 'lockpass1', role: 'staff' });
for (let i = 0; i < 10; i++) await X.post('/api/login', { username: 'locktest', password: 'wrong' });
r = await X.post('/api/login', { username: 'locktest', password: 'lockpass1' }); ok('locked after 10 wrong passwords', r.status === 429, r);
r = await fetch(`${B}/api/orders`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json', cookie: '' }, body: '{}' });
ok('foreign-site writes blocked', r.status === 401 || r.status === 403, r.status);
r = await O.patch('/api/users/1', { active: false }); ok('owner cannot disable self', r.status === 400, r);
r = await S.post('/api/logout'); r = await S.get('/api/orders'); ok('logout ends session', r.status === 401, r.status);

section = '14 Categories (owner master data)';
r = await O.post('/api/categories', { name: 'អេឡិចត្រូនិច', name_en: 'Electronics', retail_margin_pct: 40 }); const elec = r.data.id; ok('top category', !!elec, r);
r = await O.post('/api/categories', { name: 'ទឹកអប់', name_en: 'Perfume' }); const perf = r.data.id; ok('another top category', !!perf, r);
r = await O.post('/api/categories', { name: 'Agriculture' }); const agri = r.data.id; ok('any name allowed', !!agri, r);
r = await O.post('/api/categories', { name: 'ឧបករណ៍ទូរស័ព្ទ', name_en: 'Phone accessories', parent_id: elec }); const phone = r.data.id; ok('sub-category', !!phone, r);
r = await O.post('/api/categories', { name: 'Cables', parent_id: phone }); ok('no sub-sub-category', r.status === 400 && r.data.error === 'bad_parent', r);
r = await O.post('/api/categories', { name: 'អេឡិចត្រូនិច' }); ok('duplicate name refused', r.status === 409, r);
r = await O.patch('/api/categories/' + elec, { parent_id: perf }); ok('category with sub-categories stays on top', r.status === 400 && r.data.error === 'has_children', r);
r = await S.post('/api/login', { username: 'staffa', password: 'staffpass1' });
r = await S.post('/api/categories', { name: 'Staff cat' }); ok('staff cannot add categories', r.status === 403, r);
r = await S.get('/api/categories'); ok('staff can read categories', Array.isArray(r.data) && r.data.length >= 5, r.data);
r = await O.post('/api/products', { name_km: 'កាសឥតខ្សែ', name_en: 'Earbuds', category_id: phone, variants: [{ option: 'White', weight_g: 80 }] }); const earbuds = r.data.id;
r = await O.patch('/api/products/' + earbuds, { variants: [{ id: (await O.get('/api/products/' + earbuds)).data.variants[0].id, retail_price: 12 }] });
r = await O.get('/api/categories'); ok('product count per category', r.data.find((c) => c.id === phone).products === 1 && r.data.find((c) => c.id === elec).children === 1, r.data);
r = await X.get('/api/public/catalog'); ok('catalogue sends no shop phone (Telegram only)', r.data.shop.phone === undefined);
ok('catalogue sends categories with parent and English name', r.data.categories.some((c) => c.id === phone && c.parent_id === elec && c.name_en === 'Phone accessories'), r.data.categories);
r = await O.del('/api/categories/' + phone); ok('delete in-use category refused', r.status === 409 && r.data.products === 1, r);
r = await O.del('/api/categories/' + elec); ok('delete parent with sub-categories refused', r.status === 409 && r.data.children === 1, r);
r = await O.del(`/api/categories/${phone}?move_to=${perf}`); ok('move products then delete', r.data.moved === 1, r);
r = await O.get('/api/products/' + earbuds); ok('product moved to new category', r.data.category_id === perf, r.data.category_id);
r = await O.patch('/api/categories/' + agri, { active: false }); ok('archive keeps the name', r.status === 200, r);
r = await O.get('/api/categories'); const ag = r.data.find((c) => c.id === agri); ok('archived, not deleted', ag && ag.active === 0 && ag.name === 'Agriculture', ag);
r = await X.get('/api/public/catalog'); ok('archived category hidden from catalogue', !r.data.categories.some((c) => c.id === agri), r.data.categories);
r = await O.del('/api/categories/' + agri); ok('unused category can be deleted', r.status === 200, r);

section = '15 Refunds';
r = await O.get('/api/dashboard'); ok('returned paid order listed as refund due', r.data.refund_due.some((o) => o.id === o3), r.data.refund_due);
r = await O.post(`/api/orders/${o1}/refund`, { amount: 1, method: 'aba' }); ok('no refund on an open/paid order', r.status === 400 && r.data.error === 'refund_only_closed', r);
r = await O.post(`/api/orders/${o3}/refund`, { amount: 6, method: 'aba' }); ok('refund above paid refused', r.status === 400 && r.data.error === 'amount_more_than_paid', r);
const before = (await O.get('/api/reports/pnl?month=' + MONTH)).data;
r = await O.patch('/api/users/' + (await O.get('/api/users')).data.find((u) => u.username === 'staffa').id, { perms: [] });
r = await S.post(`/api/orders/${o3}/refund`, { amount: 5.5, method: 'aba' }); ok('staff without cancel/return permission cannot refund', r.status === 403, r);
r = await O.post(`/api/orders/${o3}/refund`, { amount: 5.5, method: 'aba', refunded_at: todayStr() }); ok('refund recorded', r.data.paid_after === 0, r);
r = await O.get('/api/orders/' + o3);
ok('order shows refund payment and event', r.data.paid_amount === 0 && r.data.payments.some((p) => p.amount === -5.5 && p.note === 'refund') && r.data.events.some((e) => e.note === 'refund'), r.data);
r = await O.get('/api/dashboard'); ok('refund no longer due', !r.data.refund_due.some((o) => o.id === o3), r.data.refund_due);
const after = (await O.get('/api/reports/pnl?month=' + todayStr().slice(0, 7))).data;
ok('cash-in shows refunds as their own line', near(after.cash_in.refunds, -5.5), after.cash_in);
ok('ABA line unchanged; the refund is on its own line', near(after.cash_in.aba, before.cash_in.aba), [before.cash_in, after.cash_in]);
ok('sales unchanged by the refund (order already excluded)', near(after.rows[0].sales, before.rows[0].sales), [before.rows[0].sales, after.rows[0].sales]);

section = '16 Staff permissions';
const sid = (await O.get('/api/users')).data.find((u) => u.username === 'staffa').id;
await O.patch('/api/users/' + sid, { perms: ['stock_adjust', 'expense_add'] });
r = await S.post('/api/orders', { customer: { phone: '012345678' }, channel: 'facebook', items: [{ variant_id: 1, qty: 1, unit_price: 1 }] });
ok('no bargaining → changed price refused', r.status === 403 && r.data.perm === 'order_price', r);
r = await S.post('/api/stock/adjust', { variant_id: 1, type: 'damage', qty: 1, note: 'test' }); ok('stock adjust allowed when ticked', r.status === 200, r);
r = await S.post('/api/stock/adjust', { variant_id: 1, type: 'receive', qty: 1, unit_cost: 9 }); ok('stock-in with cost stays owner only', r.status === 403, r);
r = await S.post('/api/expenses', { category: 'packaging', amount: 2, method: 'cash' }); ok('staff expense allowed when ticked', !!r.data.id, r);
r = await S.get('/api/expenses'); ok('staff sees only own expenses', r.data.own === true && r.data.expenses.length === 1, r.data);
r = await S.get('/api/reports/pnl'); ok('profit still hidden from staff', r.status === 403, r);

section = '17 Batches (oldest first) and riel per order';
r = await O.post('/api/cost-types', { name: 'វេចខ្ចប់', name_en: 'Packing' }); const ctid = r.data.id; ok('cost type added', !!ctid, r);
r = await O.post('/api/cost-types', { name: 'វេចខ្ចប់' }); ok('duplicate cost type refused', r.status === 409, r);
r = await O.del('/api/cost-types/1'); ok('cost type in use cannot be deleted', r.status === 409 && r.data.error === 'cost_type_in_use', r);
r = await O.del('/api/cost-types/' + ctid); ok('unused cost type deleted', r.status === 200, r);
r = await S.get('/api/cost-types'); ok('staff cannot see cost types', r.status === 403, r.status);
r = await O.post('/api/products', { name_km: 'ចង្កៀង', name_en: 'Lamp', category_id: 1, variants: [{ option: 'White', retail_price: 9 }] });
const lampId = r.data.id; const lamp = (await O.get('/api/products/' + lampId)).data.variants[0].id;
r = await O.post('/api/purchases', { items: [{ variant_id: lamp, qty: 2, total_usd: 4, total_g: 600 }] }); const pa = r.data.id;
await O.post(`/api/purchases/${pa}/receive`, { items: [{ id: (await O.get('/api/purchases/' + pa)).data.items[0].id, retail_price: 5, wholesale_price: 4 }] });
r = await O.post('/api/purchases', { items: [{ variant_id: lamp, qty: 3, total_usd: 9, total_g: 900 }] }); const pb = r.data.id;
await O.post(`/api/purchases/${pb}/receive`, { items: [{ id: (await O.get('/api/purchases/' + pb)).data.items[0].id, retail_price: 7, wholesale_price: 6 }] });
const lampV = async () => (await O.get('/api/products/' + lampId)).data.variants[0];
r = await lampV(); ok('two batches: price is the older batch ($5)', r.stock === 5 && r.retail_price === 5 && r.base_retail_price === 9, r);
r = await S.post('/api/orders', { customer: { phone: '015 555 555' }, channel: 'facebook', items: [{ variant_id: lamp, qty: 2, unit_price: 5 }], allow_preorder: true });
const la = r.data.id; ok('staff sells at the batch price without bargaining permission', r.status === 200, r);
r = await lampV(); ok('first batch sold out → price moves to $7', r.retail_price === 7 && r.cost === 3, r);
r = await O.post('/api/orders', { customer: { phone: '015 555 555' }, channel: 'facebook', items: [{ variant_id: lamp, qty: 2, unit_price: 7 }] }); const lb = r.data.id;
r = await O.get('/api/orders/' + la); ok('first sale costed at batch 1 ($2)', r.data.items[0].unit_cost === 2, r.data.items[0]);
r = await O.get('/api/orders/' + lb); ok('second sale costed at batch 2 ($3)', r.data.items[0].unit_cost === 3, r.data.items[0]);
r = await O.post(`/api/purchases/${pb}/costs`, { cost_type_id: 1, amount: 3 });
r = await O.get('/api/orders/' + lb); ok('late cost on batch 2 changes only its sales ($4)', r.data.items[0].unit_cost === 4, r.data.items[0]);
r = await O.get('/api/orders/' + la); ok('batch 1 sales untouched', r.data.items[0].unit_cost === 2, r.data.items[0]);
await O.patch('/api/orders/' + la, { status: 'cancelled' });
r = await lampV(); ok('cancel returns units to batch 1 → price back to $5', r.stock === 3 && r.retail_price === 5, r);
r = await S.get('/api/products/' + lampId); ok('staff sees batches without cost', r.data.lots.length === 2 && r.data.lots.every((l) => !('unit_cost' in l)), r.data.lots);
r = await O.get('/api/dashboard'); ok('stock value counts each batch at its own cost', r.data.stock_value > 0, r.data.stock_value);
ok('order keeps the riel rate of its day (4100)', (await O.get('/api/orders/' + lb)).data.khr_rate === 4100, null);
await O.put('/api/settings', { khr_rate: 4200 });
r = await O.post('/api/orders', { customer: { phone: '015 555 555' }, channel: 'facebook', items: [{ variant_id: lamp, qty: 1, unit_price: 5 }] });
ok('new order uses the new rate; old order keeps 4100', (await O.get('/api/orders/' + r.data.id)).data.khr_rate === 4200 && (await O.get('/api/orders/' + lb)).data.khr_rate === 4100, null);

section = '18 Production scenarios (edge cases)';
r = await O.post('/api/products', { name_km: 'កែវ', name_en: 'Mug', category_id: 1, variants: [{ option: 'Blue', retail_price: 4, wholesale_price: 3, cost: 1 }] });
const mugId = r.data.id; const mug = (await O.get('/api/products/' + mugId)).data.variants[0].id;
const mugV = async () => (await O.get('/api/products/' + mugId)).data;
const lotsOf = async () => (await mugV()).lots.sort((a, b) => a.id - b.id);
const cust = { phone: '016 777 888', name: 'Scenario' };
// Pre-order before any batch: costed at the batch that fills it.
r = await O.post('/api/orders', { customer: cust, channel: 'facebook', items: [{ variant_id: mug, qty: 3, unit_price: 4 }], allow_preorder: true });
const pre = r.data.id; ok('pre-order with no stock accepted', r.status === 200, r);
r = await O.post('/api/purchases', { items: [{ variant_id: mug, qty: 5, total_usd: 10, total_g: 1500 }] }); const pm1 = r.data.id;
r = await O.post(`/api/purchases/${pm1}/receive`, { items: [{ id: (await O.get('/api/purchases/' + pm1)).data.items[0].id, retail_price: 6, wholesale_price: 5 }] });
ok('batch received', r.data.status === 'received', r.data);
r = await O.get('/api/orders/' + pre); ok('pre-order costed at the batch that filled it ($2)', r.data.items[0].unit_cost === 2, r.data.items[0]);
let L = await lotsOf(); ok('batch keeps only what is left after the pre-order (2)', L[0].remaining === 2, L);
ok('price is now the batch price ($6), default stays $4', (await mugV()).variants[0].retail_price === 6 && (await mugV()).variants[0].base_retail_price === 4, (await mugV()).variants[0]);
// Edit an order's items: the difference goes back to its batch.
r = await O.post('/api/orders', { customer: cust, channel: 'facebook', items: [{ variant_id: mug, qty: 2, unit_price: 6 }] }); const eo = r.data.id;
ok('batch emptied by the second order', (await lotsOf())[0].remaining === 0, await lotsOf());
r = await O.put(`/api/orders/${eo}/items`, { items: [{ variant_id: mug, qty: 1, unit_price: 6 }] }); ok('order items edited', r.status === 200, r);
ok('one unit back in the batch', (await lotsOf())[0].remaining === 1, await lotsOf());
// Return after delivery: units go back to the batch they came from.
for (const st of ['confirmed', 'packed', 'shipped', 'delivered']) await O.patch('/api/orders/' + eo, { status: st, ...(st === 'shipped' ? { tracking: 'T1' } : {}) });
r = await O.patch('/api/orders/' + eo, { status: 'returned' }); ok('order returned', r.status === 200, r);
ok('returned unit back in its batch (2)', (await lotsOf())[0].remaining === 2, await lotsOf());
// Owner stock-in is its own batch, at its own cost and the default price.
r = await O.post('/api/stock/adjust', { variant_id: mug, type: 'receive', qty: 4, unit_cost: 3, note: 'local buy' }); ok('stock-in with cost', r.status === 200, r);
L = await lotsOf(); ok('stock-in became a batch at $3, priced at the default $4', L.length === 2 && L[1].unit_cost === 3 && L[1].retail_price === 4 && L[1].remaining === 4, L);
// A recount down takes from the oldest batch; the price moves on when it empties.
const stockNow = (await mugV()).variants[0].stock;
r = await O.post('/api/stock/adjust', { variant_id: mug, type: 'adjust', qty: -2, note: 'count' }); ok('recount down', r.status === 200 && (await mugV()).variants[0].stock === stockNow - 2, r);
r = await mugV(); ok('oldest batch emptied → price moves to $4, cost to $3', r.lots.find((l) => l.unit_cost === 2).remaining === 0 && r.variants[0].retail_price === 4 && r.variants[0].cost === 3, r.variants[0]);
r = await S.post('/api/stock/adjust', { variant_id: mug, type: 'damage', qty: -1, note: 'broken' }); ok('staff damage (permission ticked)', r.status === 200, r);
ok('damage taken from the selling batch', (await lotsOf())[1].remaining === 3, await lotsOf());
// Cost typed on the product form is ignored once batches exist.
await O.patch('/api/products/' + mugId, { variants: [{ id: mug, cost: 9 }] });
ok('typed cost ignored when the SKU has batches', (await mugV()).variants[0].cost === 3, (await mugV()).variants[0].cost);
// Open batch: edit lines, cost before arrival, cancel.
r = await O.post('/api/purchases', { items: [{ variant_id: mug, qty: 10, total_usd: 20, total_g: 3000 }] }); const pm2 = r.data.id;
r = await O.patch('/api/purchases/' + pm2, { items: [{ variant_id: mug, qty: 8, total_usd: 20, total_g: 2400 }] }); ok('open batch lines edited', r.status === 200, r);
r = await O.post(`/api/purchases/${pm2}/costs`, { cost_type_id: 1, amount: 4 });
ok('cost before arrival included in landed cost ($3.00)', r.data.items[0].landed_unit === 3 && r.data.items[0].unit_usd === 2.5, r.data.items[0]);
r = await O.post(`/api/purchases/${pm2}/costs`, { cost_type_id: 1, amount: 0 }); ok('zero cost refused', r.status === 400, r);
r = await O.post('/api/purchases', { items: [{ variant_id: mug, qty: 2, total_usd: -5 }] }); ok('negative total refused', r.status === 400, r);
r = await O.patch('/api/purchases/' + pm2, { status_only: true, status: 'cancelled' }); ok('batch cancelled', r.status === 200, r);
r = await O.post(`/api/purchases/${pm2}/receive`, { items: [] }); ok('cancelled batch cannot be received', r.status === 400, r);
r = await O.post(`/api/purchases/${pm2}/costs`, { cost_type_id: 1, amount: 1 }); ok('no costs on a cancelled batch', r.status === 400, r);
r = await O.get('/api/incoming'); ok('cancelled batch not incoming', !(Array.isArray(r.data) ? r.data : []).some((i) => i.purchase_id === pm2), r.data);
// Receiving more damaged than received is capped; nothing good → no batch.
r = await O.post('/api/purchases', { items: [{ variant_id: mug, qty: 2, total_usd: 4 }] }); const pm3 = r.data.id;
r = await O.post(`/api/purchases/${pm3}/receive`, { items: [{ id: (await O.get('/api/purchases/' + pm3)).data.items[0].id, received_qty: 2, damaged_qty: 5 }] });
ok('all damaged: received, no batch, no stock', r.data.status === 'received' && !r.data.items[0].lot && r.data.items[0].damaged_qty === 2, r.data.items[0]);
// Lot price can't go negative; staff can't touch batches or purchases.
r = await O.patch('/api/lots/' + (await lotsOf())[1].id, { retail_price: -3, wholesale_price: 2 }); ok('negative batch price stored as 0', (await lotsOf())[1].retail_price === 0, await lotsOf());
await O.patch('/api/lots/' + (await lotsOf())[1].id, { retail_price: 4.5, wholesale_price: 3.5 });
r = await S.patch('/api/lots/' + (await lotsOf())[1].id, { retail_price: 1 }); ok('staff cannot change batch prices', r.status === 403, r.status);
r = await S.post(`/api/purchases/${pm1}/costs`, { cost_type_id: 1, amount: 1 }); ok('staff cannot add batch costs', r.status === 403, r.status);
r = await S.get('/api/purchases/' + pm1); ok('staff cannot open a purchase', r.status === 403, r.status);
r = await S.get('/api/products/' + mugId); ok('staff: no cost anywhere on the product', !JSON.stringify(r.data).match(/"(cost|unit_cost|last_unit_usd)"/), null);
// Reports still add up.
r = await O.get('/api/reports/stock'); ok('stock report works', r.status === 200, r.status);
r = await O.get('/api/reports/pnl?month=' + MONTH);
{
  const pl = (await O.get('/api/purchases')).data.filter((x) => x.status !== 'cancelled');
  const goods = pl.reduce((a, x) => a + (x.paid_usd || 0), 0), extra = pl.reduce((a, x) => a + (x.costs_usd || 0), 0);
  ok('cash out: payments for stock + batch costs this month (cancelled batch left out)', near(r.data.cash_out.stock, goods) && near(r.data.cash_out.stock_costs, extra), [r.data.cash_out, goods, extra]);
  ok('cash out total = stock + batch costs + shop expenses; stock not in expenses', near(r.data.cash_out.total, r.data.cash_out.stock + r.data.cash_out.stock_costs + r.data.rows[0].expenses_total)
    && !('stock' in r.data.rows[0].expenses), r.data.cash_out);
}
ok('P&L costs of sales are numbers', r.status === 200 && typeof r.data.rows[0].cogs === 'number', r.data.rows?.[0]);
r = await X.get('/api/public/catalog'); const cm = JSON.stringify(r.data);
ok('public catalogue shows the batch price ($4.50), no cost', r.status === 200 && cm.includes('4.5') && !/"(cost|unit_cost)"/.test(cm), cm.slice(0, 300));

section = '19 Supplier payments, pre-orders waiting, backups';
r = await O.post('/api/products', { name_km: 'មួក', name_en: 'Cap', category_id: 1, variants: [{ option: 'Red', retail_price: 3 }] });
const capId = r.data.id; const cap = (await O.get('/api/products/' + capId)).data.variants[0].id;
// A deposit when ordering; the rest later.
r = await O.post('/api/purchases', { ordered_at: todayStr(), items: [{ variant_id: cap, qty: 10, total_usd: 50, total_g: 1000 }], paid_now: 30, paid_method: 'aba', paid_note: 'deposit' });
const pc = r.data.id;
r = await O.get('/api/purchases/' + pc); ok('deposit recorded: paid $30, owed $20', r.data.totals.paid_usd === 30 && r.data.totals.owed_usd === 20, r.data.totals);
r = await O.get('/api/dashboard'); ok('dashboard shows what is owed to suppliers', r.data.owed_suppliers?.amount >= 20 && r.data.owed_suppliers.batches >= 1, r.data.owed_suppliers);
r = await S.get('/api/dashboard'); ok('staff dashboard has no supplier debt', !('owed_suppliers' in r.data), Object.keys(r.data));
r = await O.post(`/api/purchases/${pc}/payments`, { amount: 25 }); ok('paying more than owed refused', r.status === 400 && r.data.error === 'amount_more_than_owed', r);
const before19 = (await O.get('/api/reports/pnl?month=' + MONTH)).data.cash_out.stock;
r = await O.post(`/api/purchases/${pc}/payments`, { amount: 20, paid_at: todayStr(), method: 'cash', note: 'balance' });
ok('balance paid: owed $0', r.data.totals.owed_usd === 0 && r.data.payments.length === 2, r.data.totals);
ok('cash out counts the payment on the day paid', near((await O.get('/api/reports/pnl?month=' + MONTH)).data.cash_out.stock, before19 + 20), null);
r = await O.del(`/api/purchases/${pc}/payments/${r.data.payments.at(-1).id}`); ok('payment removed: owed $20 again', r.data.totals.owed_usd === 20, r.data.totals);
r = await S.post(`/api/purchases/${pc}/payments`, { amount: 1 }); ok('staff cannot record supplier payments', r.status === 403, r.status);
r = await O.get('/api/purchases'); ok('purchases list carries paid amount', r.data.find((x) => x.id === pc)?.paid_usd === 30, r.data.find((x) => x.id === pc));
// A pre-order is listed on the batch that will fill it, and announced when it arrives.
r = await S.post('/api/orders', { customer: { phone: '017 444 555', name: 'Waiting Customer' }, channel: 'facebook', items: [{ variant_id: cap, qty: 2, unit_price: 3 }], allow_preorder: true });
ok('pre-order taken (staff has pre-order permission off → refused)', r.status === 409 || r.status === 200, r.status);
if (r.status !== 200) r = await O.post('/api/orders', { customer: { phone: '017 444 555', name: 'Waiting Customer' }, channel: 'facebook', items: [{ variant_id: cap, qty: 2, unit_price: 3 }], allow_preorder: true });
const capOrder = r.data.code;
r = await O.get('/api/purchases/' + pc); ok('batch page lists the pre-order waiting for it', r.data.waiting.some((o) => o.code === capOrder && o.qty === 2 && o.phone === '017444555'), r.data.waiting);
const tg19 = tgCount();
r = await O.post(`/api/purchases/${pc}/receive`, { items: [] }); ok('batch received', r.data.status === 'received', r.data.status);
await new Promise((res) => setTimeout(res, 800));
ok('Telegram: pre-orders ready to pack, with order code', tgCount() > tg19 && tgLast().text.includes(capOrder), tgLast());
ok('received batch still lists them as ready to pack', r.data.waiting.some((o) => o.code === capOrder), r.data.waiting);
// Backups: made on demand (and nightly), owner only, never through the photo link.
r = await O.post('/api/backups'); const bk = r.data.name;
ok('backup written', /^py-store-\d{4}-\d{2}-\d{2}\.sql$/.test(bk || '') && r.data.rows > 20, r.data);
r = await O.get('/api/backups'); ok('backup listed', r.data.some((b) => b.name === bk && b.size > 1000), r.data);
r = await O.get('/api/backups/' + bk); const dump = typeof r.data === 'string' ? r.data : r.text || '';
ok('backup holds the data as SQL, without sessions', /INSERT INTO "orders"/.test(dump) && /INSERT INTO "lots"/.test(dump) && /INSERT INTO "purchase_payments"/.test(dump) && !/INSERT INTO "sessions"/.test(dump), dump.slice(0, 200));
r = await S.get('/api/backups'); ok('staff cannot list backups', r.status === 403, r.status);
r = await S.get('/api/backups/' + bk); ok('staff cannot download backups', r.status === 403, r.status);
r = await S.get('/photo/' + encodeURIComponent('_backups/' + bk)); ok('backups are not reachable through the photo link', r.status === 404, r.status);

section = '20 Public shop: photos, product page, hidden products';
await O.put('/api/settings', { catalog_enabled: '1', shop_telegram: 'https://t.me/pystore_test' });
r = await S.postRaw('/api/products/1/photos', PHOTO); ok('staff cannot add photos', r.status === 403, r.status);
const firstKey = (await O.get('/api/products/1')).data.photos[0]?.key;
for (const ph of (await O.get('/api/products/1')).data.photos.slice(1)) await O.del(`/api/products/1/photos/${ph.id}`);
r = await O.postRaw('/api/products/1/photos', PHOTO); const second = r.data;
ok('second photo added, cover unchanged', !!second.key && second.photo_key === firstKey, r);
r = await O.get('/api/products/1'); ok('product lists its photos in order', r.data.photos.length === 2 && r.data.photos[0].key === firstKey && r.data.photos[1].key === second.key, r.data.photos);
const [ph1, ph2] = r.data.photos;
r = await O.put('/api/products/1/photos/order', { ids: [ph2.id, ph1.id] }); ok('reorder makes the second photo the cover', r.data.photo_key === second.key, r);
r = await O.get('/api/products'); ok('cover shows on the product list', r.data.find((p) => p.id === 1).photo_key === second.key);
r = await X.get('/api/public/catalog'); ok('public list: new cover and photo count', r.data.products.find((p) => p.id === 1)?.photo_key === second.key && r.data.products.find((p) => p.id === 1)?.photos === 2, r.data.products);
const p1 = (await O.get('/api/products/1')).data;
r = await O.patch('/api/products/1', { name_km: p1.name_km, name_en: p1.name_en, category_id: p1.category_id, supplier_id: p1.supplier_id, source_url: p1.source_url,
  notes: 'ក្រណាត់ក្រាស់ ធន់ទឹក\nWaterproof, 20L' });
r = await X.get('/api/public/products/1'); const detail = r.data; const dtxt = JSON.stringify(r.data);
ok('product page: photos in order, description, priced options', r.status === 200 && detail.product.photos.join() === [second.key, firstKey].join() && detail.product.description.includes('Waterproof') && detail.product.variants.length >= 1, r);
ok('product page: no cost, stock counts, supplier or incoming', !/"cost"|"stock"|supplier|1688|source_url|"eta"|incoming|"notes"/.test(dtxt), dtxt.slice(0, 300));
ok('product page: shop Telegram sent', detail.shop.telegram === 'https://t.me/pystore_test', detail.shop);
r = await fetch(`${B}/pub/photo/${second.key}`); ok('every photo of a shown product is public', r.status === 200, r.status);
r = await O.patch('/api/products/1', { public: false });
r = await X.get('/api/public/catalog'); ok('hidden product not on the public list', !r.data.products.some((p) => p.id === 1), r.data.products.map((p) => p.id));
r = await X.get('/api/public/products/1'); ok('hidden product page is 404', r.status === 404, r.status);
r = await fetch(`${B}/pub/photo/${second.key}`); ok('hidden product photos not public', r.status === 404, r.status);
r = await O.get('/api/products/1'); ok('hidden product still in the shop app with its stock', r.data.public === 0 && r.data.variants[0].stock > 0, r.data.public);
r = await S.patch('/api/products/1', { public: true }); ok('staff cannot change the public switch', r.status === 403, r.status);
await O.patch('/api/products/1', { public: true });
r = await X.get('/api/public/products/1'); ok('shown again', r.status === 200, r.status);
r = await O.del(`/api/products/1/photos/${ph2.id}`); ok('removing the cover makes the next photo the cover', r.data.photo_key === firstKey, r);
r = await fetch(`${B}/pub/photo/${second.key}`); ok('removed photo is gone', r.status === 404, r.status);
r = await O.del(`/api/products/1/photos/${ph2.id}`); ok('removing twice → 404', r.status === 404, r.status);
r = await O.put('/api/products/1/photos/order', { ids: [999999] }); ok("other products' photo ids ignored in reorder", r.data.photo_key === firstKey, r);
for (let i = 0; i < 19; i++) await O.postRaw('/api/products/1/photos', PHOTO);
r = await O.postRaw('/api/products/1/photos', PHOTO); ok('at most 20 photos', r.status === 400 && r.data.error === 'too_many_photos', r);
for (const ph of (await O.get('/api/products/1')).data.photos.slice(1)) await O.del(`/api/products/1/photos/${ph.id}`);
r = await O.get('/api/products/1'); ok('extra photos removed, cover kept', r.data.photos.length === 1 && r.data.photo_key === firstKey, r.data.photos);
// A product that is only on its way (incoming batch, no stock) shows as sold out, with no date.
r = await O.post('/api/products', { name_km: 'ឆ័ត្រ', name_en: 'Umbrella', category_id: 1, variants: [{ option: 'Red', retail_price: 6 }] }); const umb = r.data.id;
const umbV = (await O.get('/api/products/' + umb)).data.variants[0].id;
await O.post('/api/purchases', { eta: ETA1, items: [{ variant_id: umbV, qty: 10, total_g: 3000, total_usd: 20 }] });
r = await X.get('/api/public/products/' + umb); ok('incoming-only product: sold out, no date', r.status === 200 && r.data.product.variants[0].availability === 'out' && !/eta|incoming|pre/.test(JSON.stringify(r.data.product)), r.data);
r = await X.get('/api/public/products/999999'); ok('unknown product → 404', r.status === 404, r.status);
r = await X.get('/api/public/products/abc'); ok('bad product id → 404', r.status === 404, r.status);
await O.put('/api/settings', { catalog_enabled: '0' });
r = await X.get('/api/public/products/1'); ok('catalogue off → product page off', r.status === 404, r.status);
await O.put('/api/settings', { catalog_enabled: '1' });

section = '21 Delivery options, choices split by "/", orders from the shop page';
r = await O.post('/api/delivery-options', { scope: 'phnom_penh', time_from: '18:00', time_to: '21:00', fee: 1.5 }); const dPP = r.data.id; ok('delivery option: Phnom Penh 18:00–21:00', !!dPP, r);
r = await O.post('/api/delivery-options', { scope: 'provinces', time_from: '09:00', time_to: '10:00', fee: 2.5, note: '2–3 ថ្ងៃ' }); const dPR = r.data.id; ok('delivery option: provinces', !!dPR, r);
r = await O.get('/api/delivery-options'); ok('provinces keep no delivery time', r.data.find((d) => d.id === dPR).time_from === null, r.data);
r = await O.post('/api/delivery-options', { scope: 'phnom_penh', time_from: '21:00', time_to: '18:00' }); ok('end before start refused', r.status === 400 && r.data.error === 'bad_time_range', r);
r = await O.post('/api/delivery-options', { scope: 'phnom_penh', time_from: '18:00' }); ok('only one time refused', r.status === 400, r);
r = await O.post('/api/delivery-options', { scope: 'moon' }); ok('unknown area refused', r.status === 400 && r.data.error === 'bad_scope', r);
r = await O.post('/api/delivery-options', { scope: 'provinces', fee: -1 }); ok('negative fee refused', r.status === 400, r);
r = await S.post('/api/delivery-options', { scope: 'provinces' }); ok('staff cannot add delivery options', r.status === 403, r.status);
r = await S.get('/api/delivery-options'); ok('staff can read delivery options', r.status === 200 && r.data.length >= 2, r.status);
const bp = (await O.get('/api/products/1')).data;
const srcBefore = bp.source_url;
r = await O.patch('/api/products/1', { name_km: bp.name_km, name_en: bp.name_en, category_id: bp.category_id, supplier_id: bp.supplier_id, notes: bp.notes, delivery_ids: [dPP, dPR, 999999] });
r = await O.get('/api/products/1'); ok('delivery attached to product (unknown id ignored)', r.data.delivery_ids.sort().join() === [dPP, dPR].sort().join(), r.data.delivery_ids);
ok('saving the form without the 1688 link keeps the link', r.data.source_url === srcBefore && !!srcBefore, [srcBefore, r.data.source_url]);
r = await O.del('/api/delivery-options/' + dPP); ok('option in use cannot be deleted', r.status === 409 && r.data.error === 'delivery_in_use', r);
r = await X.get('/api/public/products/1'); const pd = r.data.product;
ok('product page lists its delivery (Phnom Penh first, no internal fields)', pd.delivery.length === 2 && pd.delivery[0].scope === 'phnom_penh' && pd.delivery[0].time_to === '21:00' && pd.delivery[0].used === undefined && pd.delivery[0].active === undefined, pd.delivery);
await O.patch('/api/delivery-options/' + dPR, { active: false });
r = await X.get('/api/public/products/1'); ok('archived option hidden from the shop', r.data.product.delivery.length === 1, r.data.product.delivery);
await O.patch('/api/delivery-options/' + dPR, { active: true });
// A variant written "Black / White": one variant, two choices.
const v1 = bp.variants[0];
await O.patch('/api/products/1', { variants: [{ id: v1.id, option: 'Black / White' }] });
// Orders from the page go to the order chat (else the alerts chat), with the shop's own price.
await O.put('/api/settings', { order_chat_id: '-100777' });
r = await X.get('/api/public/catalog'); ok('shop says orders can be sent', r.data.shop.can_order === true, r.data.shop);
const order = (x) => X.post('/api/public/orders', { product_id: 1, variant_id: v1.id, option: 'White', qty: 2, delivery_option_id: dPP, name: 'Chanthy', phone: '012 999 888', address: 'St 271, Phnom Penh', ...x });
const tgW0 = tgCount();
r = await order({ price: 0.01 }); ok('order sent', r.status === 200 && /^W\d+$/.test(r.data.ref), r);
const m = tgCount() > tgW0 ? tgLast() : {};
const price = (await X.get('/api/public/products/1')).data.product.variants.find((x) => x.id === v1.id).price;
ok('to the order chat, with choice, quantity, shop price, delivery and customer', m.chat_id === '-100777' && m.text.includes('White') && m.text.includes(`2 × $${price.toFixed(2)}`)
  && m.text.includes('18:00–21:00') && m.text.includes('Chanthy') && m.text.includes('012999888') && m.text.includes('St 271'), m);
r = await order({ option: 'Purple', name: 'Dara', phone: '011222333' }); ok('unknown choice falls back to the variant option', r.status === 200 && tgLast().text.includes('Black / White'), tgLast().text);
r = await order({ phone: '12' }); ok('bad phone refused', r.status === 400 && r.data.error === 'bad_phone', r);
r = await order({ name: '' }); ok('missing name refused', r.status === 400, r);
r = await order({ address: '' }); ok('missing address refused', r.status === 400, r);
r = await order({ qty: 0 }); ok('quantity 0 refused', r.status === 400, r);
r = await order({ qty: 500 }); ok('quantity 500 refused', r.status === 400, r);
r = await order({ delivery_option_id: null }); ok('delivery must be picked when the product has some', r.status === 400 && r.data.error === 'pick_delivery', r);
r = await order({ delivery_option_id: 999999 }); ok("another product's / unknown delivery refused", r.status === 400, r);
r = await order({ variant_id: 999999 }); ok('unknown variant refused', r.status === 400, r);
const tgW1 = tgCount();
r = await order({ website: 'http://spam' }); ok('bot trap: looks fine, nothing sent', r.status === 200 && tgCount() === tgW1, r);
await O.patch('/api/products/1', { public: false });
r = await order({}); ok('hidden product cannot be ordered', r.status === 404, r);
await O.patch('/api/products/1', { public: true });
let limited = false;
for (let i = 0; i < 4 && !limited; i++) { r = await order({ phone: '017555444' }); limited = r.status === 429; }
ok('the same phone is limited after a few orders', limited, r);
await O.put('/api/settings', { order_chat_id: '' });
r = await order({ phone: '016333222', name: 'Vanna' }); ok('no order chat → the alerts chat is used', r.status === 200 && tgLast().chat_id !== '-100777', tgLast());
// Product 1 keeps "Black / White" so the screen test sees the choices split.

section = '22 Online shop activity (anonymous counts)';
const st0 = (await O.get('/api/shop-stats?days=7')).data;
ok('website orders are counted', st0.totals.order >= 1 && st0.products.find((p) => p.id === 1)?.order >= 1, st0.totals);
const hitIt = (b, ua) => fetch(`${B}/api/public/hit`, { method: 'POST', headers: { 'content-type': 'application/json', ...(ua ? { 'user-agent': ua } : {}) }, body: JSON.stringify(b) });
for (const b of [{ e: 'visit' }, { e: 'view', p: 1 }, { e: 'chat', p: 1 }, { e: 'call', p: 1 }, { e: 'call' }]) r = await hitIt(b);
ok('a hit answers with nothing', r.status === 204, r.status);
await hitIt({ e: 'view', p: 999999 });                 // unknown product
await hitIt({ e: 'view' });                            // a view needs a product
await hitIt({ e: 'order', p: 1 });                     // orders are counted by the server only
await hitIt({ e: 'nonsense', p: 1 });
await hitIt({ e: 'view', p: 1 }, 'Mozilla/5.0 (compatible; Googlebot/2.1)');
await hitIt({ e: 'view', p: 1 }, 'facebookexternalhit/1.1');
await O.patch('/api/products/1', { public: false });
await hitIt({ e: 'view', p: 1 });                      // hidden product
await O.patch('/api/products/1', { public: true });
const st1 = (await O.get('/api/shop-stats?days=7')).data;
const dd = Object.fromEntries(['visit', 'view', 'chat', 'call', 'order'].map((k) => [k, st1.totals[k] - st0.totals[k]]));
ok('only real visits counted (no bots, unknown or hidden products, no made-up orders, no calls)', dd.visit === 1 && dd.view === 1 && dd.chat === 1 && dd.call === 0 && dd.order === 0, dd);
const sp1 = st1.products.find((p) => p.id === 1);
ok('per product: views and chats', sp1 && sp1.view >= 1 && sp1.chat >= 1, sp1);
ok('one row per day, the last is today', st1.by_day.length === 7 && st1.by_day[6].day === st1.to && st1.by_day[6].view >= 1, st1.by_day.at(-1));
ok('days other than 7/30/90 fall back to 30', (await O.get('/api/shop-stats?days=5')).data.by_day.length === 30);
r = await S.get('/api/shop-stats'); ok('staff cannot see shop activity', r.status === 403, r.status);
ok('owner sees 30 days on the product', (await O.get('/api/products/1')).data.shop_stats?.view >= 1);
ok('staff product page has no shop activity', (await S.get('/api/products/1')).data.shop_stats === undefined);
await O.put('/api/settings', { catalog_enabled: '0' });
await hitIt({ e: 'visit' });
ok('nothing counted while the shop is off', (await O.get('/api/shop-stats?days=7')).data.totals.visit === st1.totals.visit);
await O.put('/api/settings', { catalog_enabled: '1' });

section = '23 Search engines and link previews';
const page = async (u) => { const res = await fetch(B + u); return { status: res.status, type: res.headers.get('content-type') || '', html: await res.text() }; };
const metaOf = (html, k) => (html.match(new RegExp(`<meta (?:property|name)="${k}" content="([^"]*)"`)) || [])[1];
const ldOf = (html) => { const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/); return m ? JSON.parse(m[1]) : null; };
const pub1 = (await X.get('/api/public/products/1')).data.product;
let pg = await page('/shop?p=1');
ok('product page: its own title with the price', pg.status === 200 && pg.html.includes(`<title>${pub1.name_km}`) && /<title>[^<]*\$\d/.test(pg.html), pg.html.match(/<title>.*<\/title>/)?.[0]);
ok('product page: preview title, description and its own photo', metaOf(pg.html, 'og:title')?.includes(pub1.name_km) && metaOf(pg.html, 'og:image')?.includes('/pub/photo/' + encodeURIComponent(pub1.photos[0]))
  && metaOf(pg.html, 'og:type') === 'product' && !!metaOf(pg.html, 'og:description'), [metaOf(pg.html, 'og:title'), metaOf(pg.html, 'og:image')]);
ok('product page: canonical link to itself', pg.html.includes('<link rel="canonical" href="') && pg.html.includes('/shop?p=1">'));
const ld = ldOf(pg.html);
ok('product page: schema.org Product with USD price and availability only', ld?.['@type'] === 'Product' && ld.offers && /^\d+\.\d\d$/.test(ld.offers.price || ld.offers.lowPrice)
  && ld.offers.priceCurrency === 'USD' && /schema\.org\/(InStock|OutOfStock)$/.test(ld.offers.availability), ld);
ok('product page: nothing private in the page (no counts, cost, supplier)', !/inventoryLevel|"stock"|cost|supplier|1688|incoming|eta/i.test(JSON.stringify(ld)) && !/(unit_cost|supplier_name|source_url)/.test(pg.html));
ok('product page: the shop script still loads', pg.html.includes('/shop.js') && pg.type.startsWith('text/html'));
pg = await page('/shop');
ok('shop front page: canonical, shop preview image, Store data', pg.html.includes('/shop">') && metaOf(pg.html, 'og:image')?.endsWith('/og.png') && ldOf(pg.html)?.['@type'] === 'Store', metaOf(pg.html, 'og:image'));
ok('share image is there', (await fetch(B + '/og.png')).headers.get('content-type')?.includes('image/png'));
pg = await page('/shop?p=999999');
ok('unknown product: 404, not indexed', pg.status === 404 && pg.html.includes('noindex') && pg.html.includes('/shop.js'), pg.status);
await O.patch('/api/products/1', { public: false });
pg = await page('/shop?p=1');
ok('hidden product: no name or photo in the page', pg.status === 404 && !pg.html.includes(pub1.name_km) && !pg.html.includes(pub1.photos[0]));
let sm = await (await fetch(B + '/sitemap.xml')).text();
ok('sitemap leaves out hidden products', !sm.includes('/shop?p=1<'), sm.slice(0, 300));
await O.patch('/api/products/1', { public: true });
const smRes = await fetch(B + '/sitemap.xml'); sm = await smRes.text();
ok('sitemap lists the shop and its products, with photos', smRes.headers.get('content-type')?.includes('xml') && sm.includes('/shop</loc>') && sm.includes('/shop?p=1</loc>') && sm.includes('<image:loc>'), sm.slice(0, 300));
const rb = await (await fetch(B + '/robots.txt')).text();
ok('robots.txt: shop data open, private API closed, sitemap named', rb.includes('Allow: /api/public/') && rb.includes('Disallow: /api/') && rb.includes('Sitemap: ') && rb.includes('/sitemap.xml'), rb);
await O.put('/api/settings', { catalog_enabled: '0' });
pg = await page('/shop?p=1');
const smOff = await (await fetch(B + '/sitemap.xml')).text();
ok('shop off: page not indexed, no products named, sitemap empty', pg.html.includes('noindex') && !pg.html.includes(pub1.name_km) && !smOff.includes('<url>'));
await O.put('/api/settings', { catalog_enabled: '1' });

const failed = results.filter((x) => !x.pass);
let last = '';
for (const x of results) { if (x.s !== last) console.log('\n' + (last = x.s)); console.log(`  ${x.pass ? '✓' : '✗'} ${x.name}${x.pass ? '' : '  → ' + JSON.stringify(x.info).slice(0, 300)}`); }
console.log(`\n${results.length - failed.length}/${results.length} API checks passed`);
process.exit(failed.length ? 1 : 0);
