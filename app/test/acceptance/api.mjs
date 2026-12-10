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
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b), put: (p, b, raw) => call('PUT', p, b, raw), del: (p) => call('DELETE', p) };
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
r = await O.put('/api/settings', { shop_phone: '010 000 000', shop_address: 'Phnom Penh', cny_rate: 7.1, khr_rate: 4100, agent_fee_pct: 3, telegram_chat_id: '-100123' });
ok('settings saved', r.status === 200 && r.data.khr_rate == 4100, r);
r = await O.put('/api/settings', { shop_messenger: 'javascript:alert(1)' }); ok('unsafe link refused', r.status === 400, r);
r = await O.put('/api/settings', { cny_rate: 0 }); ok('zero rate refused', r.status === 400, r);

section = '3 Catalogue setup';
r = await O.post('/api/categories', { name: 'Bags', retail_margin_pct: 60 }); ok('category', r.status === 200, r);
r = await O.post('/api/suppliers', { name: 'Yiwu Bag Co', platform: '1688', url: 'https://1688.com/x' }); ok('supplier', r.status === 200, r);
r = await O.post('/api/products', { name_km: 'កាបូបស្ពាយ', name_en: 'Backpack', category_id: 1, supplier_id: 1, source_url: 'https://detail.1688.com/x',
  variants: [{ option: 'Black', weight_g: 250 }, { option: 'Pink', weight_g: 250 }] });
ok('product with 2 variants', r.data.id === 1, r);
r = await O.post('/api/products', { name_km: 'កាបូបស្ពាយ', variants: [{ sku: 'PY0001-1' }] }); ok('duplicate SKU refused', r.status === 409, r);
r = await O.put('/api/products/1/photo', undefined, PHOTO);
const photoKey = r.data.photo_key; ok('photo uploaded', /^p1-\d+\.jpg$/.test(photoKey || ''), r);

section = '4 Purchase pipeline';
r = await O.post('/api/purchases', { supplier_id: 1, cny_rate: 7.1, agent_fee_pct: 3, domestic_ship_cny: 30, freight_usd: 37.5, eta: ETA1,
  items: [{ variant_id: 1, qty: 60, unit_cny: 12, weight_g: 250 }, { variant_id: 2, qty: 40, unit_cny: 12, weight_g: 250 }] });
ok('purchase ordered', r.data.id === 1, r);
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
r = await O.patch('/api/products/1', { variants: [{ id: 1, retail_price: 5.5, wholesale_price: 3.5 }, { id: 2, retail_price: 5.5, wholesale_price: 3.5 }] });
ok('prices set', r.status === 200, r);
r = await O.post('/api/purchases', { cny_rate: 7.1, eta: ETA2, items: [{ variant_id: 1, qty: 100, unit_cny: 11.5, weight_g: 250 }] });
ok('repeat order of best seller logged as incoming', r.status === 200, r);
r = await O.get('/api/products/1'); ok('forecast = stock + incoming', r.data.variants[0].forecast === 160 && r.data.variants[0].next_eta === ETA2, r.data.variants[0]);

section = '5 Staff';
r = await O.post('/api/users', { name: 'Staff A', username: 'staffa', password: 'staffpass1', role: 'staff' }); ok('staff added', r.status === 200, r);
r = await S.post('/api/login', { username: 'staffa', password: 'staffpass1' }); ok('staff login', r.status === 200, r);
r = await S.get('/api/me'); ok('staff default permissions', JSON.stringify(r.data.user.perms) === '["order_price","order_cancel","preorder","customer_payment"]', r.data.user);
r = await S.get('/api/products'); const sv = r.data[0];
ok('staff sees no cost / supplier / link', !('cost' in sv.variants[0]) && !('last_cny' in sv.variants[0]) && !sv.source_url && !sv.supplier_id, sv);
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
r = await fetch(`${B}/pub/photo/${photoKey}`); ok('product photo public', r.status === 200, r.status);
r = await fetch(`${B}/pub/photo/${receiptKey}`); ok('receipt photo NOT public', r.status === 404, r.status);
r = await fetch(`${B}/photo/${photoKey}`); ok('private photo path needs login', r.status === 401, r.status);

section = '12 Telegram summary';
const tg1 = tgCount();
r = await fetch(`${B}/cdn-cgi/handler/scheduled`); await new Promise((res) => setTimeout(res, 1500));
ok('08:00 summary sent', tgCount() === tg1 + 1, [r.status, tgCount() - tg1]);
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
r = await X.get('/api/public/catalog'); ok('catalogue sends categories with parent and English name', r.data.categories.some((c) => c.id === phone && c.parent_id === elec && c.name_en === 'Phone accessories'), r.data.categories);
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

const failed = results.filter((x) => !x.pass);
let last = '';
for (const x of results) { if (x.s !== last) console.log('\n' + (last = x.s)); console.log(`  ${x.pass ? '✓' : '✗'} ${x.name}${x.pass ? '' : '  → ' + JSON.stringify(x.info).slice(0, 300)}`); }
console.log(`\n${results.length - failed.length}/${results.length} API checks passed`);
process.exit(failed.length ? 1 : 0);
