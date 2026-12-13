// PY Store: API Worker. Static files in ../public are served by the assets binding;
// only /api/* and /photo/* reach this script (see wrangler.jsonc run_worker_first).

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const r4 = (x) => Math.round((Number(x) || 0) * 10000) / 10000;
const num = (x, d = 0) => (x === '' || x === null || x === undefined || isNaN(Number(x)) ? d : Number(x));
const int = (x, d = 0) => Math.trunc(num(x, d));
const str = (x) => (x === undefined || x === null ? null : String(x).trim() || null);
const sum = (a) => a.reduce((s, x) => s + x, 0);

const LOGIN_MAX_FAILS = 10;
const OPEN_PURCHASE = ['ordered', 'warehouse', 'shipping'];
const ORDER_STATUSES = ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'paid', 'returned', 'cancelled'];
const CLOSED_ORDER = ['returned', 'cancelled'];
const NUMERIC_SETTINGS = ['cny_rate', 'khr_rate', 'agent_fee_pct', 'retail_margin_pct', 'wholesale_markup',
  'wholesale_min_qty', 'min_margin_pct', 'low_stock', 'lead_time_days'];

// Cambodian phone numbers: keep digits, turn +855 / 855 into a leading 0.
export function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('855')) d = '0' + d.slice(3);
  if (d && !d.startsWith('0')) d = '0' + d;
  return d;
}

// ---------- auth ----------
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));

async function hashPassword(password, saltHex) {
  const salt = saltHex ? unhex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}

function sameString(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

function getCookie(req, name) {
  const c = req.headers.get('cookie') || '';
  const m = c.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}

function sessionCookie(req, token, maxAge) {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `pys=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

// What staff may do, and whether each is on for a new staff account (1) or off (0).
// The owner can do everything. No permission ever shows staff cost, supplier, purchases or profit.
export const PERMS = { order_price: 1, order_cancel: 1, preorder: 1, customer_payment: 1, stock_adjust: 0, expense_add: 0, cod_settle: 0 };

export function permsOf(u) {
  if (u.role === 'owner') return Object.keys(PERMS);
  let set = null;
  try { set = JSON.parse(u.perms); } catch { /* not set yet */ }
  if (!Array.isArray(set)) set = Object.keys(PERMS).filter((k) => PERMS[k]);
  return Object.keys(PERMS).filter((k) => set.includes(k));
}

const can = (user, perm) => user.role === 'owner' || user.perms.includes(perm);
const needPerm = (user, perm) => { if (!can(user, perm)) throw new HttpError(403, 'no_permission', { perm }); };

async function currentUser(req, env) {
  const token = getCookie(req, 'pys');
  if (!token) return null;
  const u = await env.DB.prepare(
    `SELECT u.id, u.name, u.username, u.role, u.perms FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > datetime('now') AND u.active = 1`
  ).bind(token).first();
  return u && { ...u, perms: permsOf(u) };
}

async function startSession(req, env, userId) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM sessions WHERE expires_at <= datetime('now')`),
    env.DB.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+30 days'))`).bind(token, userId),
  ]);
  return sessionCookie(req, token, 60 * 60 * 24 * 30);
}

// ---------- shared queries ----------
async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = {};
  for (const r of results) s[r.key] = NUMERIC_SETTINGS.includes(r.key) ? Number(r.value) : r.value;
  return s;
}

// Every active variant with stock, incoming (open purchases), next ETA and units sold in the last 30 days.
const VARIANT_STATS_SQL = `
  SELECT v.*, p.name_km, p.name_en, p.photo_key, p.category_id, p.active AS product_active,
    COALESCE(s.stock, 0) AS stock, COALESCE(i.incoming, 0) AS incoming, i.next_eta,
    COALESCE(d.sold_30, 0) AS sold_30,
    (SELECT ROUND(COALESCE(total_usd, 0) / qty, 4) FROM purchase_items WHERE variant_id = v.id AND qty > 0 ORDER BY id DESC LIMIT 1) AS last_unit_usd,
    (SELECT l.retail_price FROM lots l WHERE l.variant_id = v.id AND l.remaining > 0 ORDER BY l.id LIMIT 1) AS lot_retail,
    (SELECT l.wholesale_price FROM lots l WHERE l.variant_id = v.id AND l.remaining > 0 ORDER BY l.id LIMIT 1) AS lot_wholesale
  FROM variants v JOIN products p ON p.id = v.product_id
  LEFT JOIN (SELECT variant_id, SUM(qty) AS stock FROM stock_movements GROUP BY variant_id) s ON s.variant_id = v.id
  LEFT JOIN (SELECT pi.variant_id, SUM(pi.qty) AS incoming, MIN(pu.eta) AS next_eta
             FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id
             WHERE pu.status IN ('ordered', 'warehouse', 'shipping') GROUP BY pi.variant_id) i ON i.variant_id = v.id
  LEFT JOIN (SELECT oi.variant_id, SUM(oi.qty) AS sold_30 FROM order_items oi JOIN orders o ON o.id = oi.order_id
             WHERE o.status NOT IN ('cancelled', 'returned') AND o.created_at >= datetime('now', '-30 days')
             GROUP BY oi.variant_id) d ON d.variant_id = v.id`;

const todayPP = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); // Phnom Penh date
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

// Adds forecast fields: forecast = stock + incoming; days_left at the last-30-day sales speed;
// runs_out_before_eta when stock is expected to hit zero before the next shipment lands.
function withForecast(v, settings) {
  // The price on sale is the oldest batch still in stock (its own price), else the product's default price.
  if ('lot_retail' in v) {
    v = { ...v, base_retail_price: v.retail_price, base_wholesale_price: v.wholesale_price,
      retail_price: v.lot_retail > 0 ? v.lot_retail : v.retail_price, wholesale_price: v.lot_wholesale > 0 ? v.lot_wholesale : v.wholesale_price };
    delete v.lot_retail, delete v.lot_wholesale;
  }
  const daily = v.sold_30 / 30;
  const low = v.low_stock ?? settings.low_stock;
  const out = { ...v, forecast: v.stock + v.incoming, daily: r2(daily), low_level: low, is_low: v.stock <= low };
  if (daily > 0) {
    out.days_left = Math.max(0, Math.floor(v.stock / daily));
    out.runout_date = addDays(todayPP(), out.days_left);
    out.runs_out_before_eta = v.incoming > 0 && v.next_eta ? out.runout_date < v.next_eta : false;
  } else {
    out.days_left = null;
  }
  return out;
}

function hideCost(v) {
  const { cost, last_unit_usd, ...rest } = v;
  return rest;
}

// ---------- batches (lots): oldest batch sells first ----------
// Rebuilds, for these SKUs, how much is left in each batch and what every sale really cost, by replaying the
// stock ledger oldest first. Sales take from the oldest batch with stock; a sale with no stock waits (pre-order)
// and is filled by the next batch that arrives; cancels and returns go back to the batches the order took from.
// lots.remaining and order_items.unit_cost are caches of this replay, never edited by hand.
export function replay(moves, lots, fallbackCost = 0) {
  const lotById = Object.fromEntries(lots.map((l) => [l.id, { ...l, bal: 0 }]));
  const seq = [];                 // batches in arrival order
  const backlog = [];             // units sold before any batch had them: { key, qty }
  const used = {};                // order key -> [{ lot, qty, bl }]
  const loose = { id: null, unit_cost: fallbackCost, bal: 0 }; // stock with no batch (e.g. a recount up before any batch)
  const push = (key, e) => { if (key) (used[key] ||= []).push(e); };
  const take = (qty, key) => {
    let left = qty;
    for (const l of [loose, ...seq]) {
      if (left <= 0) break;
      if (l.bal <= 0) continue;
      const k = Math.min(l.bal, left);
      l.bal -= k; left -= k;
      push(key, { lot: l, qty: k });
    }
    if (left > 0) { const b = { key, qty: left }; backlog.push(b); push(key, { lot: null, qty: left, bl: b }); }
  };
  const fill = (l) => {
    for (const b of backlog) {
      if (l.bal <= 0) break;
      if (b.qty <= 0) continue;
      const k = Math.min(b.qty, l.bal);
      b.qty -= k; l.bal -= k;
      if (b.key) { const e = used[b.key].find((x) => x.bl === b); if (e) e.qty -= k; used[b.key].push({ lot: l, qty: k }); }
    }
  };
  const giveBack = (qty, key) => {
    let left = qty;
    const u = key && used[key];
    if (u) for (let i = u.length - 1; i >= 0 && left > 0; i--) {
      const e = u[i];
      if (e.qty <= 0) continue;
      const k = Math.min(e.qty, left);
      e.qty -= k; left -= k;
      if (e.lot) e.lot.bal += k; else e.bl.qty -= k;
    }
    if (left <= 0) return;
    for (const b of backlog) { if (left <= 0) break; const k = Math.min(b.qty, left); b.qty -= k; left -= k; }
    if (left > 0) (seq.find((l) => l.bal > 0) || seq[seq.length - 1] || loose).bal += left;
  };
  for (const m of moves) {
    const key = m.ref_type === 'order' ? 'o' + m.ref_id : null;
    if (m.qty > 0 && m.lot_id && lotById[m.lot_id]) {
      const l = lotById[m.lot_id];
      if (!seq.includes(l)) seq.push(l);
      l.bal += m.qty;
      fill(l);
    } else if (m.qty > 0) giveBack(m.qty, key);
    else if (m.qty < 0) take(-m.qty, key);
  }
  const estimate = (seq.find((l) => l.bal > 0) || seq[seq.length - 1] || loose).unit_cost;
  const orderCost = {};
  for (const [key, es] of Object.entries(used)) {
    const q = sum(es.map((e) => Math.max(0, e.qty)));
    if (q > 0) orderCost[key.slice(1)] = r4(sum(es.map((e) => Math.max(0, e.qty) * (e.lot ? e.lot.unit_cost : estimate))) / q);
  }
  return { remaining: Object.fromEntries(Object.values(lotById).map((l) => [l.id, l.bal])), orderCost, current_cost: estimate };
}

async function replayLots(env, variantIds) {
  const ids = [...new Set(variantIds.map(Number))].filter(Boolean);
  if (!ids.length) return;
  const ph = ids.map(() => '?').join(',');
  const [{ results: moves }, { results: lots }, { results: vars }] = await Promise.all([
    env.DB.prepare(`SELECT id, variant_id, qty, ref_type, ref_id, lot_id FROM stock_movements WHERE variant_id IN (${ph}) ORDER BY id`).bind(...ids).all(),
    env.DB.prepare(`SELECT id, variant_id, unit_cost, remaining FROM lots WHERE variant_id IN (${ph}) ORDER BY id`).bind(...ids).all(),
    env.DB.prepare(`SELECT id, cost FROM variants WHERE id IN (${ph})`).bind(...ids).all(),
  ]);
  const stmts = [];
  for (const v of vars) {
    const vl = lots.filter((l) => l.variant_id === v.id);
    const r = replay(moves.filter((m) => m.variant_id === v.id), vl, v.cost || 0);
    for (const l of vl) if (r.remaining[l.id] !== l.remaining) stmts.push(env.DB.prepare('UPDATE lots SET remaining = ? WHERE id = ?').bind(r.remaining[l.id], l.id));
    for (const [oid, cost] of Object.entries(r.orderCost))
      stmts.push(env.DB.prepare('UPDATE order_items SET unit_cost = ? WHERE order_id = ? AND variant_id = ? AND ABS(COALESCE(unit_cost, -1) - ?) > 0.00005')
        .bind(cost, int(oid), v.id, cost));
    if (vl.length && Math.abs((v.cost || 0) - r.current_cost) > 0.00005) stmts.push(env.DB.prepare('UPDATE variants SET cost = ? WHERE id = ?').bind(r.current_cost, v.id));
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
}

// Once after migration 0007: build batch balances and sale costs for every SKU.
let lotsReady = false;
async function ensureLots(env) {
  if (lotsReady) return;
  const f = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'lots_built'`).first();
  if (f && f.value !== '1') {
    const { results } = await env.DB.prepare('SELECT id FROM variants').all();
    await replayLots(env, results.map((r) => r.id));
    await env.DB.prepare(`UPDATE settings SET value = '1' WHERE key = 'lots_built'`).run();
  }
  lotsReady = true;
}

// Suggested selling prices from a unit cost: margin and wholesale markup of the category (or its parent, or the shop).
async function suggestPrices(env, cost, categoryId, settings) {
  let c = categoryId ? await env.DB.prepare('SELECT retail_margin_pct, wholesale_markup, parent_id FROM categories WHERE id = ?').bind(categoryId).first() : null;
  const pc = c?.parent_id ? await env.DB.prepare('SELECT retail_margin_pct, wholesale_markup FROM categories WHERE id = ?').bind(c.parent_id).first() : null;
  c = c || {};
  const m = Math.min(95, c.retail_margin_pct ?? pc?.retail_margin_pct ?? settings.retail_margin_pct);
  const mk = c.wholesale_markup ?? pc?.wholesale_markup ?? settings.wholesale_markup;
  return {
    retail: cost > 0 ? Math.max(0.5, Math.round((cost / (1 - m / 100)) * 2) / 2) : 0,
    wholesale: cost > 0 ? Math.round(cost * mk * 10) / 10 : 0,
  };
}

async function stockOf(env, variantIds) {
  if (!variantIds.length) return {};
  const q = `SELECT v.id, v.cost, COALESCE((SELECT SUM(qty) FROM stock_movements m WHERE m.variant_id = v.id), 0) AS stock
             FROM variants v WHERE v.id IN (${variantIds.map(() => '?').join(',')})`;
  const { results } = await env.DB.prepare(q).bind(...variantIds).all();
  return Object.fromEntries(results.map((r) => [r.id, r]));
}

// Landed cost of each batch line, in USD. A line is entered as totals: items, total grams, total USD.
// The batch's extra costs (shipping, customs, ...) are shared between its lines by weight
// (by price when no weights, by item count when neither). Per item = line total / good items.
export function computeLanded(items, costsTotal = 0) {
  const w = items.map((i) => Number(i.total_g) || 0), wT = sum(w);
  const v = items.map((i) => Number(i.total_usd) || 0), vT = sum(v);
  const q = items.map((i) => Number(i.qty) || 0), qT = sum(q);
  return items.map((it, k) => {
    const share = wT > 0 ? w[k] / wT : vT > 0 ? v[k] / vT : qT > 0 ? q[k] / qT : 0;
    const extra = costsTotal * share;
    const total = v[k] + extra;
    const good = it.received_qty != null ? it.received_qty - (it.damaged_qty || 0) : q[k];
    return { ...it, unit_usd: q[k] > 0 ? r4(v[k] / q[k]) : null, unit_g: q[k] > 0 ? r2(w[k] / q[k]) : null,
      extra_usd: r2(extra), line_usd: r2(total), good_qty: good, landed_unit: good > 0 ? r4(total / good) : null };
  });
}

// ---------- router ----------
const routes = [];
function route(method, pattern, handler, access = 'user') {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  routes.push({ method, re, keys, handler, access });
}

async function body(req) {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}

// ----- auth routes -----
route('GET', '/api/me', async ({ env, user }) => {
  const settings = await getSettings(env);
  if (!user) {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    return json({ user: null, needsSetup: n.n === 0, settings: { shop_name: settings.shop_name } });
  }
  return json({ user, settings });
}, 'public');

route('POST', '/api/setup', async ({ req, env }) => {
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
  if (n.n > 0) throw new HttpError(403, 'already_set_up');
  const b = await body(req);
  if (!str(b.name) || !str(b.username) || String(b.password || '').length < 8) throw new HttpError(400, 'password_short');
  const { hash, salt } = await hashPassword(b.password);
  const u = await env.DB.prepare(`INSERT INTO users (name, username, pass_hash, salt, role) VALUES (?, ?, ?, ?, 'owner') RETURNING id`)
    .bind(str(b.name), str(b.username), hash, salt).first();
  return json({ ok: true }, 200, { 'set-cookie': await startSession(req, env, u.id) });
}, 'public');

route('POST', '/api/login', async ({ req, env }) => {
  const b = await body(req);
  const username = String(b.username || '').trim();
  // 10 wrong passwords for a username in 15 minutes locks it until the oldest of them is 15 minutes old.
  const fails = await env.DB.prepare(`SELECT COUNT(*) AS n FROM login_failures WHERE username = ? AND created_at > datetime('now', '-15 minutes')`)
    .bind(username).first();
  if (fails.n >= LOGIN_MAX_FAILS) throw new HttpError(429, 'too_many_attempts');
  const u = await env.DB.prepare('SELECT * FROM users WHERE username = ? AND active = 1').bind(username).first();
  const check = await hashPassword(String(b.password || ''), u ? u.salt : '00'.repeat(16));
  if (!u || !sameString(check.hash, u.pass_hash)) {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM login_failures WHERE created_at < datetime('now', '-1 day')`),
      env.DB.prepare('INSERT INTO login_failures (username, ip) VALUES (?, ?)').bind(username, req.headers.get('cf-connecting-ip')),
    ]);
    throw new HttpError(401, 'bad_login');
  }
  await env.DB.prepare('DELETE FROM login_failures WHERE username = ?').bind(username).run();
  return json({ ok: true }, 200, { 'set-cookie': await startSession(req, env, u.id) });
}, 'public');

route('POST', '/api/logout', async ({ req, env }) => {
  const token = getCookie(req, 'pys');
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(req, '', 0) });
}, 'public');

route('POST', '/api/me/password', async ({ req, env, user }) => {
  const b = await body(req);
  const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  const check = await hashPassword(String(b.current || ''), u.salt);
  if (!sameString(check.hash, u.pass_hash)) throw new HttpError(400, 'bad_password');
  if (String(b.password || '').length < 8) throw new HttpError(400, 'password_short');
  const { hash, salt } = await hashPassword(b.password);
  await env.DB.prepare('UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?').bind(hash, salt, user.id).run();
  return json({ ok: true });
});

// ----- users (owner) -----
route('GET', '/api/users', async ({ env }) => {
  const { results } = await env.DB.prepare('SELECT id, name, username, role, active, perms, created_at FROM users ORDER BY id').all();
  return json(results.map((u) => ({ ...u, perms: permsOf(u) })));
}, 'owner');

route('POST', '/api/users', async ({ req, env }) => {
  const b = await body(req);
  if (!str(b.name) || !str(b.username)) throw new HttpError(400, 'missing_fields');
  if (String(b.password || '').length < 8) throw new HttpError(400, 'password_short');
  const { hash, salt } = await hashPassword(b.password);
  try {
    await env.DB.prepare('INSERT INTO users (name, username, pass_hash, salt, role) VALUES (?, ?, ?, ?, ?)')
      .bind(str(b.name), str(b.username), hash, salt, b.role === 'owner' ? 'owner' : 'staff').run();
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw new HttpError(409, 'username_taken');
    throw e;
  }
  return json({ ok: true });
}, 'owner');

route('PATCH', '/api/users/:id', async ({ req, env, user, params }) => {
  const b = await body(req);
  const id = int(params.id);
  if (id === user.id && (b.active === false || b.active === 0 || b.role === 'staff')) throw new HttpError(400, 'cannot_demote_self');
  const sets = [], vals = [];
  if (b.name !== undefined) sets.push('name = ?'), vals.push(str(b.name));
  if (b.role !== undefined) sets.push('role = ?'), vals.push(b.role === 'owner' ? 'owner' : 'staff');
  if (b.active !== undefined) sets.push('active = ?'), vals.push(b.active ? 1 : 0);
  if (b.perms !== undefined) {
    if (!Array.isArray(b.perms)) throw new HttpError(400, 'bad_perms');
    sets.push('perms = ?'), vals.push(JSON.stringify(Object.keys(PERMS).filter((k) => b.perms.includes(k))));
  }
  if (b.password) {
    if (String(b.password).length < 8) throw new HttpError(400, 'password_short');
    const { hash, salt } = await hashPassword(b.password);
    sets.push('pass_hash = ?', 'salt = ?'), vals.push(hash, salt);
  }
  if (!sets.length) return json({ ok: true });
  const stmts = [env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id)];
  if (b.active === false || b.active === 0 || b.password) stmts.push(env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id));
  await env.DB.batch(stmts);
  return json({ ok: true });
}, 'owner');

// ----- settings, categories, suppliers -----
route('PUT', '/api/settings', async ({ req, env }) => {
  const b = await body(req);
  const allowed = ['shop_name', 'shop_phone', 'shop_address', 'shop_messenger', 'shop_telegram', 'catalog_enabled', 'telegram_chat_id', 'order_chat_id', ...NUMERIC_SETTINGS];
  const stmts = [];
  for (const k of allowed) {
    if (b[k] === undefined) continue;
    const v = NUMERIC_SETTINGS.includes(k) ? String(num(b[k])) : String(b[k] ?? '');
    if (k === 'cny_rate' || k === 'khr_rate') if (num(b[k]) <= 0) throw new HttpError(400, 'bad_rate');
    // Links shown to the public must be web links.
    if ((k === 'shop_messenger' || k === 'shop_telegram') && v && !/^https:\/\/[^\s<>"']+$/i.test(v)) throw new HttpError(400, 'bad_link');
    stmts.push(env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return json(await getSettings(env));
}, 'owner');

// Categories are the owner's own master data: any names, one level of sub-categories, archive instead of delete.
const optNum = (x) => (x === '' || x == null ? null : num(x));
const CATEGORY_LIST_SQL = `SELECT c.*,
    (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.active = 1) AS products,
    (SELECT COUNT(*) FROM categories k WHERE k.parent_id = c.id) AS children
  FROM categories c ORDER BY c.sort, c.name`;

route('GET', '/api/categories', async ({ env }) => json((await env.DB.prepare(CATEGORY_LIST_SQL).all()).results));

async function categoryValues(env, b, id = null) {
  const name = str(b.name);
  if (!name) throw new HttpError(400, 'missing_fields');
  const parent = int(b.parent_id) || null;
  if (parent) {
    if (parent === id) throw new HttpError(400, 'bad_parent');
    const pc = await env.DB.prepare('SELECT parent_id FROM categories WHERE id = ?').bind(parent).first();
    // Only one level: the parent must itself be a top category, and a category with sub-categories stays on top.
    if (!pc || pc.parent_id) throw new HttpError(400, 'bad_parent');
    if (id && (await env.DB.prepare('SELECT 1 FROM categories WHERE parent_id = ?').bind(id).first())) throw new HttpError(400, 'has_children');
  }
  const dup = await env.DB.prepare(`SELECT id FROM categories WHERE lower(name) = lower(?) AND COALESCE(parent_id, 0) = ? AND id != ?`)
    .bind(name, parent || 0, id || 0).first();
  if (dup) throw new HttpError(409, 'category_taken');
  return [name, str(b.name_en), parent, optNum(b.retail_margin_pct), optNum(b.wholesale_markup), int(b.sort) || 0, b.active === false || b.active === 0 ? 0 : 1];
}

route('POST', '/api/categories', async ({ req, env }) => {
  const r = await env.DB.prepare(`INSERT INTO categories (name, name_en, parent_id, retail_margin_pct, wholesale_markup, sort, active)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(...(await categoryValues(env, await body(req)))).first();
  return json({ id: r.id });
}, 'owner');

route('PATCH', '/api/categories/:id', async ({ req, env, params }) => {
  const id = int(params.id);
  const b = await body(req);
  const cur = await env.DB.prepare('SELECT * FROM categories WHERE id = ?').bind(id).first();
  if (!cur) throw new HttpError(404, 'not_found');
  // Fields left out keep their value, so "archive" can send only { active: false }.
  const merged = { ...cur, ...b };
  await env.DB.prepare(`UPDATE categories SET name = ?, name_en = ?, parent_id = ?, retail_margin_pct = ?, wholesale_markup = ?, sort = ?, active = ? WHERE id = ?`)
    .bind(...(await categoryValues(env, merged, id)), id).run();
  return json({ ok: true });
}, 'owner');

// Delete only an unused category; with ?move_to=<id> its products move there first.
route('DELETE', '/api/categories/:id', async ({ env, params, url }) => {
  const id = int(params.id);
  const moveTo = int(url.searchParams.get('move_to')) || null;
  const use = await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM products WHERE category_id = ?) AS products,
    (SELECT COUNT(*) FROM categories WHERE parent_id = ?) AS children`).bind(id, id).first();
  if (use.children) throw new HttpError(409, 'category_in_use', use);
  if (use.products && !moveTo) throw new HttpError(409, 'category_in_use', use);
  if (moveTo && (moveTo === id || !(await env.DB.prepare('SELECT 1 FROM categories WHERE id = ?').bind(moveTo).first()))) throw new HttpError(400, 'bad_parent');
  await env.DB.batch([
    ...(moveTo ? [env.DB.prepare('UPDATE products SET category_id = ? WHERE category_id = ?').bind(moveTo, id)] : []),
    env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(id),
  ]);
  return json({ ok: true, moved: moveTo ? use.products : 0 });
}, 'owner');

route('GET', '/api/suppliers', async ({ env }) => {
  const { results } = await env.DB.prepare('SELECT * FROM suppliers ORDER BY name').all();
  return json(results);
}, 'owner');
route('POST', '/api/suppliers', async ({ req, env }) => {
  const b = await body(req);
  if (!str(b.name)) throw new HttpError(400, 'missing_fields');
  const r = await env.DB.prepare('INSERT INTO suppliers (name, platform, url, contact, notes) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(str(b.name), str(b.platform), str(b.url), str(b.contact), str(b.notes)).first();
  return json(r);
}, 'owner');
route('PATCH', '/api/suppliers/:id', async ({ req, env, params }) => {
  const b = await body(req);
  await env.DB.prepare('UPDATE suppliers SET name = ?, platform = ?, url = ?, contact = ?, notes = ? WHERE id = ?')
    .bind(str(b.name), str(b.platform), str(b.url), str(b.contact), str(b.notes), int(params.id)).run();
  return json({ ok: true });
}, 'owner');

// ----- products & stock -----
route('GET', '/api/products', async ({ env, user }) => {
  const settings = await getSettings(env);
  const [{ results: products }, { results: variants }] = await Promise.all([
    env.DB.prepare(`SELECT p.*, c.name AS category_name, s.name AS supplier_name FROM products p
      LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.active = 1 ORDER BY p.id DESC`).all(),
    env.DB.prepare(VARIANT_STATS_SQL + ' WHERE v.active = 1 AND p.active = 1 ORDER BY v.id').all(),
  ]);
  const owner = user.role === 'owner';
  const byProduct = {};
  for (const v of variants) (byProduct[v.product_id] ||= []).push(owner ? withForecast(v, settings) : hideCost(withForecast(v, settings)));
  return json(products.map((p) => {
    const out = { ...p, variants: byProduct[p.id] || [] };
    if (!owner) delete out.source_url, delete out.supplier_id, delete out.supplier_name;
    return out;
  }));
});

route('GET', '/api/products/:id', async ({ env, user, params }) => {
  const id = int(params.id);
  const settings = await getSettings(env);
  const p = await env.DB.prepare(`SELECT p.*, c.name AS category_name, s.name AS supplier_name FROM products p
    LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?`).bind(id).first();
  if (!p) throw new HttpError(404, 'not_found');
  const owner = user.role === 'owner';
  const { results: variants } = await env.DB.prepare(VARIANT_STATS_SQL + ' WHERE v.product_id = ? ORDER BY v.id').bind(id).all();
  const { results: incoming } = await env.DB.prepare(`SELECT pu.id AS purchase_id, pu.code, pu.status, pu.eta, pi.variant_id, pi.qty
    FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id
    WHERE pu.status IN ('ordered', 'warehouse', 'shipping') AND pi.variant_id IN (SELECT id FROM variants WHERE product_id = ?)
    ORDER BY pu.eta IS NULL, pu.eta`).bind(id).all();
  const { results: moves } = await env.DB.prepare(`SELECT m.*, u.name AS user_name, v.sku FROM stock_movements m
    JOIN variants v ON v.id = m.variant_id LEFT JOIN users u ON u.id = m.user_id
    WHERE v.product_id = ? ORDER BY m.id DESC LIMIT 100`).bind(id).all();
  const { results: lots } = await env.DB.prepare(`SELECT l.*, pu.code AS purchase_code FROM lots l LEFT JOIN purchases pu ON pu.id = l.purchase_id
    WHERE l.variant_id IN (SELECT id FROM variants WHERE product_id = ?) ORDER BY l.remaining = 0, l.id DESC LIMIT 60`).bind(id).all();
  const { results: photos } = await env.DB.prepare('SELECT id, key FROM product_photos WHERE product_id = ? ORDER BY sort, id').bind(id).all();
  const { results: dl } = await env.DB.prepare('SELECT delivery_option_id AS id FROM product_delivery WHERE product_id = ?').bind(id).all();
  const out = { ...p, variants: variants.map((v) => withForecast(v, settings)), incoming, moves, lots, photos, delivery_ids: dl.map((x) => x.id) };
  if (!owner) {
    out.variants = out.variants.map(hideCost);
    out.lots = lots.map(({ unit_cost, ...l }) => l);
    out.moves = moves.map(({ unit_cost, ...m }) => m);
    delete out.source_url, delete out.supplier_id, delete out.supplier_name;
  } else {
    out.shop_stats = await productShopStats(env, id, 30);
  }
  return json(out);
});

// Insert new variants; update only the fields sent for existing ones.
async function saveVariants(env, productId, variants) {
  const stmts = [];
  let n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM variants WHERE product_id = ?').bind(productId).first()).n;
  const lowVal = (x) => (x === '' || x == null ? null : int(x));
  for (const v of variants || []) {
    if (v.id) {
      const sets = [], vals = [];
      const f = (col, val) => (sets.push(`${col} = ?`), vals.push(val));
      if (v.sku !== undefined && str(v.sku)) f('sku', str(v.sku));
      if (v.option !== undefined) f('option', str(v.option));
      if (v.weight_g !== undefined) f('weight_g', num(v.weight_g));
      if (v.retail_price !== undefined) f('retail_price', r2(v.retail_price));
      if (v.wholesale_price !== undefined) f('wholesale_price', r2(v.wholesale_price));
      if (v.low_stock !== undefined) f('low_stock', lowVal(v.low_stock));
      if (v.active !== undefined) f('active', v.active === false || v.active === 0 ? 0 : 1);
      if (v.cost !== undefined && v.cost !== '' && !(await env.DB.prepare('SELECT 1 FROM lots WHERE variant_id = ? LIMIT 1').bind(int(v.id)).first())) f('cost', r4(v.cost));
      if (sets.length) stmts.push(env.DB.prepare(`UPDATE variants SET ${sets.join(', ')} WHERE id = ? AND product_id = ?`).bind(...vals, int(v.id), productId));
    } else {
      n += 1;
      const sku = str(v.sku) || `PY${String(productId).padStart(4, '0')}-${n}`;
      stmts.push(env.DB.prepare(`INSERT INTO variants (product_id, sku, option, weight_g, retail_price, wholesale_price, low_stock, active, cost)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(productId, sku, str(v.option), num(v.weight_g), r2(v.retail_price), r2(v.wholesale_price),
        lowVal(v.low_stock), v.active === false || v.active === 0 ? 0 : 1, r4(v.cost)));
    }
  }
  if (!stmts.length) return;
  try {
    await env.DB.batch(stmts);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw new HttpError(409, 'sku_taken');
    throw e;
  }
}

route('POST', '/api/products', async ({ req, env }) => {
  const b = await body(req);
  if (!str(b.name_km)) throw new HttpError(400, 'missing_fields');
  if (!b.variants || !b.variants.length) b.variants = [{}];
  const p = await env.DB.prepare(`INSERT INTO products (name_km, name_en, category_id, supplier_id, source_url, notes, public)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(str(b.name_km), str(b.name_en), int(b.category_id) || null, int(b.supplier_id) || null, str(b.source_url), str(b.notes),
      b.public === false || b.public === 0 ? 0 : 1).first();
  try {
    await saveVariants(env, p.id, b.variants);
    if (b.delivery_ids) await saveProductDelivery(env, p.id, b.delivery_ids);
  } catch (e) {
    await env.DB.prepare('DELETE FROM products WHERE id = ?').bind(p.id).run();
    throw e;
  }
  return json({ id: p.id });
}, 'owner');

route('PATCH', '/api/products/:id', async ({ req, env, params }) => {
  const b = await body(req);
  const id = int(params.id);
  if (b.name_km !== undefined) {
    if (!str(b.name_km)) throw new HttpError(400, 'missing_fields');
    await env.DB.prepare(`UPDATE products SET name_km = ?, name_en = ?, category_id = ?, supplier_id = ?, notes = ? WHERE id = ?`)
      .bind(str(b.name_km), str(b.name_en), int(b.category_id) || null, int(b.supplier_id) || null, str(b.notes), id).run();
  }
  // The supplier link is no longer on the form: it changes only when it is sent.
  if (b.source_url !== undefined) await env.DB.prepare('UPDATE products SET source_url = ? WHERE id = ?').bind(str(b.source_url), id).run();
  if (b.delivery_ids) await saveProductDelivery(env, id, b.delivery_ids);
  if (b.active !== undefined) await env.DB.prepare('UPDATE products SET active = ? WHERE id = ?').bind(b.active ? 1 : 0, id).run();
  if (b.public !== undefined) await env.DB.prepare('UPDATE products SET public = ? WHERE id = ?').bind(b.public === false || b.public === 0 ? 0 : 1, id).run();
  if (b.variants) await saveVariants(env, id, b.variants);
  return json({ ok: true });
}, 'owner');

// Product photos: several per product, in order; the first is the cover (products.photo_key).
const MAX_PHOTOS = 10;
async function syncCover(env, productId) {
  await env.DB.prepare('UPDATE products SET photo_key = (SELECT key FROM product_photos WHERE product_id = ? ORDER BY sort, id LIMIT 1) WHERE id = ?')
    .bind(productId, productId).run();
  return (await env.DB.prepare('SELECT photo_key FROM products WHERE id = ?').bind(productId).first())?.photo_key || null;
}

route('POST', '/api/products/:id/photos', async ({ req, env, params }) => {
  const id = int(params.id);
  if (!(await env.DB.prepare('SELECT 1 FROM products WHERE id = ?').bind(id).first())) throw new HttpError(404, 'not_found');
  const type = req.headers.get('content-type') || '';
  if (!type.startsWith('image/')) throw new HttpError(400, 'not_image');
  const data = await req.arrayBuffer();
  if (data.byteLength > 3 * 1024 * 1024) throw new HttpError(413, 'too_big');
  const count = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(sort), -1) AS last FROM product_photos WHERE product_id = ?').bind(id).first();
  if (count.n >= MAX_PHOTOS) throw new HttpError(400, 'too_many_photos');
  const key = `p${id}-${Date.now()}${Math.floor(Math.random() * 1000)}.jpg`;
  await env.PHOTOS.put(key, data, { httpMetadata: { contentType: type } });
  const row = await env.DB.prepare('INSERT INTO product_photos (product_id, key, sort) VALUES (?, ?, ?) RETURNING id')
    .bind(id, key, count.last + 1).first();
  return json({ id: row.id, key, photo_key: await syncCover(env, id) });
}, 'owner');

route('DELETE', '/api/products/:id/photos/:pid', async ({ env, params }) => {
  const id = int(params.id);
  const ph = await env.DB.prepare('SELECT key FROM product_photos WHERE id = ? AND product_id = ?').bind(int(params.pid), id).first();
  if (!ph) throw new HttpError(404, 'not_found');
  await env.DB.prepare('DELETE FROM product_photos WHERE id = ?').bind(int(params.pid)).run();
  await env.PHOTOS.delete(ph.key);
  return json({ photo_key: await syncCover(env, id) });
}, 'owner');

// New order of the product's photos: ids, first = cover. Ids of other products are ignored.
route('PUT', '/api/products/:id/photos/order', async ({ req, env, params }) => {
  const id = int(params.id);
  const ids = ((await body(req)).ids || []).map(int).filter(Boolean);
  if (ids.length) await env.DB.batch(ids.map((pid, i) => env.DB.prepare('UPDATE product_photos SET sort = ? WHERE id = ? AND product_id = ?').bind(i, pid, id)));
  return json({ photo_key: await syncCover(env, id) });
}, 'owner');

route('PATCH', '/api/lots/:id', async ({ req, env, params }) => {
  const b = await body(req);
  await env.DB.prepare('UPDATE lots SET retail_price = ?, wholesale_price = ? WHERE id = ?')
    .bind(Math.max(0, r2(b.retail_price)), Math.max(0, r2(b.wholesale_price)), int(params.id)).run();
  return json({ ok: true });
}, 'owner');

route('GET', '/photo/:key', async ({ env, params }) => {
  if (decodeURIComponent(params.key).startsWith(BACKUP_PREFIX)) return new Response('Not found', { status: 404 }); // backups: owner route only
  const obj = await env.PHOTOS.get(decodeURIComponent(params.key));
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, {
    headers: { 'content-type': obj.httpMetadata?.contentType || 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' },
  });
});

// Manual stock changes: stock-in (opening stock / local buy, with cost), damage, sample, count correction, return.
route('POST', '/api/stock/adjust', async ({ req, env, user }) => {
  const b = await body(req);
  const vid = int(b.variant_id);
  const type = b.type;
  if (!['receive', 'damage', 'sample', 'adjust', 'return'].includes(type)) throw new HttpError(400, 'bad_type');
  // Stock-in sets the cost, so only the owner records it.
  if (type === 'receive' && user.role !== 'owner') throw new HttpError(403, 'owner_only');
  let qty = int(b.qty);
  if (!qty) throw new HttpError(400, 'bad_qty');
  if (type === 'damage' || type === 'sample') qty = -Math.abs(qty);
  if (type === 'receive' || type === 'return') qty = Math.abs(qty);
  const v = await env.DB.prepare('SELECT * FROM variants WHERE id = ?').bind(vid).first();
  if (!v) throw new HttpError(404, 'not_found');
  if (type === 'receive') {
    // A stock-in (opening stock, local buy) is its own batch at its own cost and today's prices.
    const cost = num(b.unit_cost) > 0 ? r4(num(b.unit_cost)) : v.cost || 0;
    const lot = await env.DB.prepare(`INSERT INTO lots (variant_id, source, unit_cost, retail_price, wholesale_price) VALUES (?, 'manual', ?, ?, ?) RETURNING id`)
      .bind(vid, cost, v.retail_price, v.wholesale_price).first();
    const mv = await env.DB.prepare(`INSERT INTO stock_movements (variant_id, qty, type, unit_cost, note, user_id, lot_id) VALUES (?, ?, 'receive', ?, ?, ?, ?) RETURNING id`)
      .bind(vid, qty, cost, str(b.note), user.id, lot.id).first();
    await env.DB.prepare('UPDATE lots SET movement_id = ? WHERE id = ?').bind(mv.id, lot.id).run();
  } else {
    await env.DB.prepare('INSERT INTO stock_movements (variant_id, qty, type, note, user_id) VALUES (?, ?, ?, ?, ?)').bind(vid, qty, type, str(b.note), user.id).run();
  }
  await replayLots(env, [vid]);
  return json({ ok: true });
}, 'perm:stock_adjust');

// Incoming pipeline across all open purchases, soonest ETA first.
route('GET', '/api/incoming', async ({ env }) => {
  const { results } = await env.DB.prepare(`SELECT pu.id AS purchase_id, pu.code, pu.status, pu.eta, pu.forwarder,
      pi.qty, v.id AS variant_id, v.sku, v.option, p.id AS product_id, p.name_km, p.name_en, p.photo_key
    FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id
    JOIN variants v ON v.id = pi.variant_id JOIN products p ON p.id = v.product_id
    WHERE pu.status IN ('ordered', 'warehouse', 'shipping') ORDER BY pu.eta IS NULL, pu.eta, pu.id`).all();
  return json(results);
});

// ----- purchases (owner): one product per batch, one line per variant, all in USD -----
// Older purchases (before 0007) had yuan prices; their totals were converted by the migration.
const lineTotals = (it, p) => ({ ...it,
  total_usd: it.total_usd ?? r2(it.qty * it.unit_cny / (p.cny_rate || 1)), total_g: it.total_g ?? it.qty * (it.weight_g || 0) });

async function loadPurchase(env, id) {
  const p = await env.DB.prepare(`SELECT pu.*, s.name AS supplier_name, u.name AS created_by_name FROM purchases pu
    LEFT JOIN suppliers s ON s.id = pu.supplier_id LEFT JOIN users u ON u.id = pu.created_by WHERE pu.id = ?`).bind(id).first();
  if (!p) throw new HttpError(404, 'not_found');
  const [{ results }, { results: costs }, { results: lots }, { results: payments }] = await Promise.all([
    env.DB.prepare(`SELECT pi.*, v.sku, v.option, v.retail_price, v.wholesale_price,
        p.id AS product_id, p.name_km, p.name_en, p.photo_key, p.category_id
      FROM purchase_items pi JOIN variants v ON v.id = pi.variant_id JOIN products p ON p.id = v.product_id
      WHERE pi.purchase_id = ? ORDER BY pi.id`).bind(id).all(),
    env.DB.prepare(`SELECT pc.*, ct.name AS type_name, ct.name_en AS type_name_en, u.name AS user_name FROM purchase_costs pc
      LEFT JOIN cost_types ct ON ct.id = pc.cost_type_id LEFT JOIN users u ON u.id = pc.user_id
      WHERE pc.purchase_id = ? ORDER BY pc.id`).bind(id).all(),
    env.DB.prepare('SELECT * FROM lots WHERE purchase_id = ? ORDER BY id').bind(id).all(),
    env.DB.prepare(`SELECT pp.*, u.name AS user_name FROM purchase_payments pp LEFT JOIN users u ON u.id = pp.user_id
      WHERE pp.purchase_id = ? ORDER BY pp.paid_at, pp.id`).bind(id).all(),
  ]);
  const costsTotal = r2(sum(costs.map((c) => c.amount)));
  const items = computeLanded(results.map((it) => lineTotals(it, p)), costsTotal)
    .map((it) => ({ ...it, lot: lots.find((l) => l.purchase_item_id === it.id) || null }));
  const totals = {
    units: sum(items.map((i) => i.qty)),
    weight_kg: r2(sum(items.map((i) => i.total_g || 0)) / 1000),
    goods_usd: r2(sum(items.map((i) => i.total_usd || 0))),
    costs_usd: costsTotal,
    total_usd: r2(sum(items.map((i) => i.line_usd))),
  };
  totals.paid_usd = r2(sum(payments.map((x) => x.amount)));
  totals.owed_usd = p.status === 'cancelled' ? 0 : r2(Math.max(0, totals.goods_usd - totals.paid_usd));
  return { ...p, items, costs, payments, totals, waiting: await waitingPreorders(env, items.map((i) => i.variant_id)) };
}

// Open orders taken as pre-orders that include these SKUs: who to call / pack when the batch arrives.
async function waitingPreorders(env, variantIds) {
  if (!variantIds.length) return [];
  const { results } = await env.DB.prepare(`SELECT o.id, o.code, o.status, c.name AS customer_name, c.phone, SUM(oi.qty) AS qty,
      GROUP_CONCAT(DISTINCT v.option) AS options
    FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN variants v ON v.id = oi.variant_id LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.status IN ('new', 'confirmed', 'packed') AND oi.variant_id IN (${variantIds.map(() => '?').join(',')})
      AND EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.note = 'preorder')
    GROUP BY o.id ORDER BY o.id`).bind(...variantIds).all();
  return results;
}

route('GET', '/api/purchases', async ({ env }) => {
  const { results } = await env.DB.prepare(`SELECT pu.*, s.name AS supplier_name,
      (SELECT SUM(qty) FROM purchase_items WHERE purchase_id = pu.id) AS units,
      (SELECT COUNT(*) FROM purchase_items WHERE purchase_id = pu.id) AS lines,
      (SELECT ROUND(SUM(COALESCE(total_usd, qty * unit_cny / pu.cny_rate)), 2) FROM purchase_items WHERE purchase_id = pu.id) AS goods_usd,
      (SELECT ROUND(COALESCE(SUM(amount), 0), 2) FROM purchase_costs WHERE purchase_id = pu.id) AS costs_usd,
      (SELECT ROUND(COALESCE(SUM(amount), 0), 2) FROM purchase_payments WHERE purchase_id = pu.id) AS paid_usd,
      (SELECT p.name_km FROM purchase_items pi JOIN variants v ON v.id = pi.variant_id JOIN products p ON p.id = v.product_id WHERE pi.purchase_id = pu.id LIMIT 1) AS product_name_km,
      (SELECT p.name_en FROM purchase_items pi JOIN variants v ON v.id = pi.variant_id JOIN products p ON p.id = v.product_id WHERE pi.purchase_id = pu.id LIMIT 1) AS product_name_en
    FROM purchases pu LEFT JOIN suppliers s ON s.id = pu.supplier_id
    ORDER BY CASE WHEN pu.status IN ('ordered', 'warehouse', 'shipping') THEN 0 ELSE 1 END, pu.eta IS NULL, pu.eta, pu.id DESC LIMIT 300`).all();
  return json(results);
}, 'owner');

route('GET', '/api/purchases/:id', async ({ env, params }) => json(await loadPurchase(env, int(params.id))), 'owner');

// Columns kept from the yuan era are filled with neutral values (rate 1, no fees).
const purchaseHeader = (b) => [int(b.supplier_id) || null, str(b.forwarder), str(b.tracking), 1, 0, 0, 0, 0, 'weight', str(b.ordered_at), str(b.eta), str(b.notes)];

function purchaseLines(items) {
  const clean = (items || []).filter((i) => int(i.variant_id) && int(i.qty) > 0);
  if (!clean.length) throw new HttpError(400, 'no_items');
  for (const i of clean) if (num(i.total_usd) < 0 || num(i.total_g) < 0) throw new HttpError(400, 'bad_amount');
  return clean;
}
const purchaseItemStmts = (env, purchaseId, items) => purchaseLines(items).map((i) => env.DB.prepare(
  'INSERT INTO purchase_items (purchase_id, variant_id, qty, unit_cny, weight_g, total_usd, total_g) VALUES (?, ?, ?, ?, ?, ?, ?)')
  .bind(purchaseId, int(i.variant_id), int(i.qty), r4(num(i.total_usd) / int(i.qty)), r2(num(i.total_g) / int(i.qty)), r2(num(i.total_usd)), r2(num(i.total_g))));
function costStmt(env, purchaseId, c, userId) {
  const amount = r2(c.amount);
  if (amount <= 0) throw new HttpError(400, 'bad_amount');
  return env.DB.prepare('INSERT INTO purchase_costs (purchase_id, cost_type_id, amount, note, user_id) VALUES (?, ?, ?, ?, ?)')
    .bind(purchaseId, int(c.cost_type_id) || null, amount, str(c.note), userId);
}

route('POST', '/api/purchases', async ({ req, env, user }) => {
  const b = await body(req);
  const status = OPEN_PURCHASE.includes(b.status) ? b.status : 'ordered';
  purchaseLines(b.items);
  const costs = (b.costs || []).filter((c) => num(c.amount) > 0);
  const p = await env.DB.prepare(`INSERT INTO purchases (supplier_id, forwarder, tracking, cny_rate, agent_fee_pct, domestic_ship_cny,
      freight_usd, other_fees_usd, alloc, ordered_at, eta, notes, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(...purchaseHeader(b), status, user.id).first();
  try {
    await env.DB.batch([
      env.DB.prepare('UPDATE purchases SET code = ? WHERE id = ?').bind('PO-' + (100 + p.id), p.id),
      ...purchaseItemStmts(env, p.id, b.items),
      ...costs.map((c) => costStmt(env, p.id, c, user.id)),
      ...(num(b.paid_now) > 0 ? [env.DB.prepare('INSERT INTO purchase_payments (purchase_id, amount, paid_at, method, note, user_id) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(p.id, r2(b.paid_now), ymd(b.ordered_at) || todayPP(), PAY_METHODS.includes(b.paid_method) ? b.paid_method : 'aba', str(b.paid_note), user.id)] : []),
    ]);
  } catch (e) {
    await env.DB.prepare('DELETE FROM purchases WHERE id = ?').bind(p.id).run();
    throw e;
  }
  return json({ id: p.id });
}, 'owner');

route('PATCH', '/api/purchases/:id', async ({ req, env, params }) => {
  const id = int(params.id);
  const b = await body(req);
  const cur = await env.DB.prepare('SELECT * FROM purchases WHERE id = ?').bind(id).first();
  if (!cur) throw new HttpError(404, 'not_found');
  if (cur.status === 'received' || cur.status === 'cancelled') {
    // Closed purchases: only notes and tracking can change (costs have their own endpoint).
    await env.DB.prepare('UPDATE purchases SET notes = ?, tracking = ? WHERE id = ?').bind(str(b.notes), str(b.tracking), id).run();
    return json({ ok: true });
  }
  if (b.status_only) {
    if (![...OPEN_PURCHASE, 'cancelled'].includes(b.status)) throw new HttpError(400, 'bad_status');
    await env.DB.prepare('UPDATE purchases SET status = ?, eta = COALESCE(?, eta) WHERE id = ?').bind(b.status, str(b.eta), id).run();
    return json({ ok: true });
  }
  const status = OPEN_PURCHASE.includes(b.status) ? b.status : cur.status;
  const stmts = [env.DB.prepare(`UPDATE purchases SET supplier_id = ?, forwarder = ?, tracking = ?, cny_rate = ?, agent_fee_pct = ?,
      domestic_ship_cny = ?, freight_usd = ?, other_fees_usd = ?, alloc = ?, ordered_at = ?, eta = ?, notes = ?, status = ? WHERE id = ?`)
    .bind(...purchaseHeader(b), status, id)];
  if (b.items) stmts.push(env.DB.prepare('DELETE FROM purchase_items WHERE purchase_id = ?').bind(id), ...purchaseItemStmts(env, id, b.items));
  await env.DB.batch(stmts);
  return json({ ok: true });
}, 'owner');

// A cost added or removed after the batch arrived re-costs that batch only, and the sales taken from it.
async function recostPurchase(env, id) {
  const p = await loadPurchase(env, id);
  if (p.status !== 'received') return p;
  const stmts = [];
  for (const it of p.items) {
    if (!it.lot || it.landed_unit == null) continue;
    stmts.push(env.DB.prepare('UPDATE purchase_items SET landed_unit = ? WHERE id = ?').bind(it.landed_unit, it.id),
      env.DB.prepare('UPDATE lots SET unit_cost = ? WHERE id = ?').bind(it.landed_unit, it.lot.id));
  }
  if (stmts.length) await env.DB.batch(stmts);
  await replayLots(env, p.items.map((i) => i.variant_id));
  return loadPurchase(env, id);
}

route('POST', '/api/purchases/:id/costs', async ({ req, env, params, user }) => {
  const id = int(params.id);
  const cur = await env.DB.prepare('SELECT status FROM purchases WHERE id = ?').bind(id).first();
  if (!cur) throw new HttpError(404, 'not_found');
  if (cur.status === 'cancelled') throw new HttpError(400, 'already_closed');
  await costStmt(env, id, await body(req), user.id).run();
  return json(await recostPurchase(env, id));
}, 'owner');

route('DELETE', '/api/purchases/:id/costs/:cid', async ({ env, params }) => {
  const id = int(params.id);
  await env.DB.prepare('DELETE FROM purchase_costs WHERE id = ? AND purchase_id = ?').bind(int(params.cid), id).run();
  return json(await recostPurchase(env, id));
}, 'owner');

// Payments to the store / agent for the goods: deposit, balance… Not more than what is still owed.
const PAY_METHODS = ['aba', 'cash'];
const ymd = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? x : null);
route('POST', '/api/purchases/:id/payments', async ({ req, env, params, user }) => {
  const id = int(params.id);
  const b = await body(req);
  const p = await loadPurchase(env, id);
  if (p.status === 'cancelled') throw new HttpError(400, 'already_closed');
  const amount = r2(b.amount);
  if (!(amount > 0)) throw new HttpError(400, 'bad_amount');
  if (amount > p.totals.owed_usd + 0.005) throw new HttpError(400, 'amount_more_than_owed', { owed: p.totals.owed_usd });
  await env.DB.prepare('INSERT INTO purchase_payments (purchase_id, amount, paid_at, method, note, user_id) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, amount, ymd(b.paid_at) || todayPP(), PAY_METHODS.includes(b.method) ? b.method : 'aba', str(b.note), user.id).run();
  return json(await loadPurchase(env, id));
}, 'owner');
route('DELETE', '/api/purchases/:id/payments/:pid', async ({ env, params }) => {
  const id = int(params.id);
  await env.DB.prepare('DELETE FROM purchase_payments WHERE id = ? AND purchase_id = ?').bind(int(params.pid), id).run();
  return json(await loadPurchase(env, id));
}, 'owner');

// Receive a batch: counted and damaged units; good units go into stock as a new batch at their landed cost,
// with selling prices suggested from that cost (or the prices sent). Costs can still be added afterwards.
route('POST', '/api/purchases/:id/receive', async ({ req, env, params, user, ctx }) => {
  const id = int(params.id);
  const b = await body(req);
  const p = await loadPurchase(env, id);
  if (!OPEN_PURCHASE.includes(p.status)) throw new HttpError(400, 'already_closed');
  const settings = await getSettings(env);
  const counts = Object.fromEntries((b.items || []).map((i) => [int(i.id), i]));
  const items = p.items.map((it) => {
    const c = counts[it.id] || {};
    const received = Math.max(0, int(c.received_qty, it.qty));
    const damaged = Math.min(received, Math.max(0, int(c.damaged_qty, 0)));
    return { ...it, received_qty: received, damaged_qty: damaged, price_in: c };
  });
  const landed = computeLanded(items, p.totals.costs_usd);
  for (const it of landed) {
    await env.DB.prepare('UPDATE purchase_items SET received_qty = ?, damaged_qty = ?, landed_unit = ? WHERE id = ?')
      .bind(it.received_qty, it.damaged_qty, it.landed_unit, it.id).run();
    if (!(it.good_qty > 0)) continue;
    const sug = await suggestPrices(env, it.landed_unit, it.category_id, settings);
    const retail = num(it.price_in.retail_price) > 0 ? r2(it.price_in.retail_price) : sug.retail;
    const wholesale = num(it.price_in.wholesale_price) > 0 ? r2(it.price_in.wholesale_price) : sug.wholesale;
    const lot = await env.DB.prepare(`INSERT INTO lots (variant_id, purchase_id, purchase_item_id, source, unit_cost, retail_price, wholesale_price)
      VALUES (?, ?, ?, 'purchase', ?, ?, ?) RETURNING id`).bind(it.variant_id, id, it.id, it.landed_unit, retail, wholesale).first();
    const mv = await env.DB.prepare(`INSERT INTO stock_movements (variant_id, qty, type, ref_type, ref_id, unit_cost, note, user_id, lot_id)
      VALUES (?, ?, 'receive', 'purchase', ?, ?, ?, ?, ?) RETURNING id`).bind(it.variant_id, it.good_qty, id, it.landed_unit, p.code, user.id, lot.id).first();
    await env.DB.batch([
      env.DB.prepare('UPDATE lots SET movement_id = ? WHERE id = ?').bind(mv.id, lot.id),
      // First batch of a new product: its prices become the product's default prices too.
      env.DB.prepare('UPDATE variants SET retail_price = CASE WHEN retail_price > 0 THEN retail_price ELSE ? END, wholesale_price = CASE WHEN wholesale_price > 0 THEN wholesale_price ELSE ? END WHERE id = ?')
        .bind(retail, wholesale, it.variant_id),
    ]);
  }
  await env.DB.prepare(`UPDATE purchases SET status = 'received', received_at = datetime('now') WHERE id = ?`).bind(id).run();
  await replayLots(env, landed.map((i) => i.variant_id));
  const done = await loadPurchase(env, id);
  if (done.waiting.length && env.TELEGRAM_BOT_TOKEN && ctx)
    ctx.waitUntil(tgSend(env, [`📦 ${done.code} មកដល់ហើយ · ការកម្ម៉ង់ទុកមុន ${done.waiting.length} អាចវេចខ្ចប់បាន:`,
      ...done.waiting.map((o) => `• ${o.code} · ${o.customer_name || ''} ${o.phone || ''} · ${o.qty} ដុំ`)].join('\n')).catch(() => {}));
  return json(done);
}, 'owner');

// ----- delivery options (owner): In Phnom Penh (with a delivery time window) or To provinces; attached to products -----
const DELIVERY_SCOPES = ['phnom_penh', 'provinces'];
const hhmm = (x) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x || '').trim()) ? String(x).trim() : null);
function deliveryValues(b) {
  if (!DELIVERY_SCOPES.includes(b.scope)) throw new HttpError(400, 'bad_scope');
  let from = null, to = null;
  if (b.scope === 'phnom_penh' && (str(b.time_from) || str(b.time_to))) {
    from = hhmm(b.time_from); to = hhmm(b.time_to);
    if (!from || !to || from >= to) throw new HttpError(400, 'bad_time_range');
  }
  const fee = b.fee === '' || b.fee === null || b.fee === undefined ? null : r2(b.fee);
  if (fee !== null && fee < 0) throw new HttpError(400, 'bad_amount');
  return [b.scope, from, to, fee, str(b.note), int(b.sort) || 0, b.active === false || b.active === 0 ? 0 : 1];
}
async function saveProductDelivery(env, productId, ids) {
  const want = [...new Set((ids || []).map(int).filter(Boolean))];
  const stmts = [env.DB.prepare('DELETE FROM product_delivery WHERE product_id = ?').bind(productId)];
  for (const d of want) stmts.push(env.DB.prepare('INSERT INTO product_delivery (product_id, delivery_option_id) SELECT ?, id FROM delivery_options WHERE id = ?').bind(productId, d));
  await env.DB.batch(stmts);
}
route('GET', '/api/delivery-options', async ({ env }) => json((await env.DB.prepare(`SELECT d.*, (SELECT COUNT(*) FROM product_delivery WHERE delivery_option_id = d.id) AS used
  FROM delivery_options d ORDER BY d.scope = 'provinces', d.sort, d.time_from, d.id`).all()).results));
route('POST', '/api/delivery-options', async ({ req, env }) => {
  const r = await env.DB.prepare('INSERT INTO delivery_options (scope, time_from, time_to, fee, note, sort, active) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(...deliveryValues(await body(req))).first();
  return json({ id: r.id });
}, 'owner');
route('PATCH', '/api/delivery-options/:id', async ({ req, env, params }) => {
  const id = int(params.id);
  const cur = await env.DB.prepare('SELECT * FROM delivery_options WHERE id = ?').bind(id).first();
  if (!cur) throw new HttpError(404, 'not_found');
  await env.DB.prepare('UPDATE delivery_options SET scope = ?, time_from = ?, time_to = ?, fee = ?, note = ?, sort = ?, active = ? WHERE id = ?')
    .bind(...deliveryValues({ ...cur, ...(await body(req)) }), id).run();
  return json({ ok: true });
}, 'owner');
route('DELETE', '/api/delivery-options/:id', async ({ env, params }) => {
  const id = int(params.id);
  const u = await env.DB.prepare('SELECT COUNT(*) AS n FROM product_delivery WHERE delivery_option_id = ?').bind(id).first();
  if (u.n) throw new HttpError(409, 'delivery_in_use', { used: u.n });
  await env.DB.prepare('DELETE FROM delivery_options WHERE id = ?').bind(id).run();
  return json({ ok: true });
}, 'owner');

// ----- cost types (owner): the list used on batch costs -----
route('GET', '/api/cost-types', async ({ env }) => json((await env.DB.prepare(`SELECT ct.*, (SELECT COUNT(*) FROM purchase_costs WHERE cost_type_id = ct.id) AS used
  FROM cost_types ct ORDER BY ct.sort, ct.name`).all()).results), 'owner');
async function costTypeValues(env, b, id = 0) {
  const name = str(b.name);
  if (!name) throw new HttpError(400, 'missing_fields');
  if (await env.DB.prepare('SELECT id FROM cost_types WHERE lower(name) = lower(?) AND id != ?').bind(name, id).first()) throw new HttpError(409, 'name_taken');
  return [name, str(b.name_en), int(b.sort) || 0, b.active === false || b.active === 0 ? 0 : 1];
}
route('POST', '/api/cost-types', async ({ req, env }) => {
  const r = await env.DB.prepare('INSERT INTO cost_types (name, name_en, sort, active) VALUES (?, ?, ?, ?) RETURNING id').bind(...(await costTypeValues(env, await body(req)))).first();
  return json({ id: r.id });
}, 'owner');
route('PATCH', '/api/cost-types/:id', async ({ req, env, params }) => {
  const id = int(params.id);
  const cur = await env.DB.prepare('SELECT * FROM cost_types WHERE id = ?').bind(id).first();
  if (!cur) throw new HttpError(404, 'not_found');
  await env.DB.prepare('UPDATE cost_types SET name = ?, name_en = ?, sort = ?, active = ? WHERE id = ?').bind(...(await costTypeValues(env, { ...cur, ...(await body(req)) }, id)), id).run();
  return json({ ok: true });
}, 'owner');
route('DELETE', '/api/cost-types/:id', async ({ env, params }) => {
  const id = int(params.id);
  const u = await env.DB.prepare('SELECT COUNT(*) AS n FROM purchase_costs WHERE cost_type_id = ?').bind(id).first();
  if (u.n) throw new HttpError(409, 'cost_type_in_use', { used: u.n });
  await env.DB.prepare('DELETE FROM cost_types WHERE id = ?').bind(id).run();
  return json({ ok: true });
}, 'owner');

// ----- customers -----
route('GET', '/api/customers', async ({ env, url }) => {
  const q = (url.searchParams.get('q') || '').trim();
  const type = ['retail', 'wholesale'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : '';
  const like = '%' + q + '%';
  const { results } = await env.DB.prepare(`SELECT c.*, COUNT(o.id) AS orders,
      COALESCE(SUM(CASE WHEN o.status NOT IN ('cancelled', 'returned') THEN o.total END), 0) AS spent, MAX(o.created_at) AS last_order,
      ROUND(COALESCE(SUM(CASE WHEN o.status NOT IN ('cancelled', 'returned') THEN o.total - o.paid_amount END), 0), 2) AS owed
    FROM customers c LEFT JOIN orders o ON o.customer_id = c.id
    WHERE (? = '' OR c.phone LIKE ? OR c.name LIKE ?) AND (? = '' OR c.type = ?)
    GROUP BY c.id ORDER BY COALESCE(MAX(o.created_at), c.created_at) DESC LIMIT 300`)
    .bind(q, '%' + normPhone(q).replace(/^0/, '') + '%', like, type, type).all();
  return json(results);
});

route('GET', '/api/customers/lookup', async ({ env, url }) => {
  const phone = normPhone(url.searchParams.get('phone'));
  if (phone.length < 8) return json(null);
  return json(await env.DB.prepare('SELECT * FROM customers WHERE phone = ?').bind(phone).first());
});

route('GET', '/api/customers/:id', async ({ env, params }) => {
  const c = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(int(params.id)).first();
  if (!c) throw new HttpError(404, 'not_found');
  const { results } = await env.DB.prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY id DESC').bind(c.id).all();
  const owed = r2(sum(results.filter((o) => !CLOSED_ORDER.includes(o.status)).map((o) => o.total - o.paid_amount)));
  return json({ ...c, orders: results, owed });
});

route('PATCH', '/api/customers/:id', async ({ req, env, params, user }) => {
  const b = await body(req);
  const phone = normPhone(b.phone);
  if (phone.length < 8) throw new HttpError(400, 'bad_phone');
  try {
    await env.DB.prepare('UPDATE customers SET phone = ?, name = ?, type = ?, province = ?, address = ?, source = ?, notes = ? WHERE id = ?')
      .bind(phone, str(b.name), b.type === 'wholesale' ? 'wholesale' : 'retail', str(b.province), str(b.address), str(b.source), str(b.notes), int(params.id)).run();
    // Only the owner decides how much credit a shop gets.
    if (b.credit_limit !== undefined && user.role === 'owner')
      await env.DB.prepare('UPDATE customers SET credit_limit = ? WHERE id = ?').bind(Math.max(0, r2(b.credit_limit)), int(params.id)).run();
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw new HttpError(409, 'phone_taken');
    throw e;
  }
  return json({ ok: true });
});

// A payment from a customer (usually a wholesale shop) is applied to their oldest unpaid orders first.
route('POST', '/api/customers/:id/payments', async ({ req, env, params, user }) => {
  const id = int(params.id);
  const b = await body(req);
  let left = r2(b.amount);
  if (left <= 0) throw new HttpError(400, 'bad_amount');
  const method = b.method === 'cash' ? 'cash' : 'aba';
  const day = str(b.received_at) || todayPP();
  const { results } = await env.DB.prepare(`SELECT * FROM orders WHERE customer_id = ? AND status NOT IN ('cancelled', 'returned')
    AND total - paid_amount > 0.005 ORDER BY id`).bind(id).all();
  const owed = r2(sum(results.map((o) => o.total - o.paid_amount)));
  if (left > owed + 0.005) throw new HttpError(400, 'amount_more_than_owed', { owed });
  const stmts = [], applied = [];
  for (const o of results) {
    if (left <= 0) break;
    const part = r2(Math.min(left, o.total - o.paid_amount));
    left = r2(left - part);
    const full = r2(o.paid_amount + part) >= o.total;
    stmts.push(
      env.DB.prepare(`INSERT INTO payments (order_id, amount, method, received_at, note, user_id) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(o.id, part, method, day, str(b.note) || 'customer_payment', user.id),
      env.DB.prepare(`UPDATE orders SET paid_amount = ROUND(paid_amount + ?, 2), status = CASE WHEN ? AND status = 'delivered' THEN 'paid' ELSE status END,
        updated_at = datetime('now') WHERE id = ?`).bind(part, full ? 1 : 0, o.id),
    );
    if (full && o.status === 'delivered') stmts.push(env.DB.prepare(`INSERT INTO order_events (order_id, status, note, user_id) VALUES (?, 'paid', 'customer_payment', ?)`).bind(o.id, user.id));
    applied.push({ id: o.id, code: o.code, amount: part });
  }
  await env.DB.batch(stmts);
  return json({ applied, owed_after: r2(owed - r2(b.amount)) });
}, 'perm:customer_payment');

// ----- orders -----
// Staff without order_price must sell at the list price for the tier (or the price already on the order).
async function checkPrices(env, user, lines, tier, keep = {}) {
  if (can(user, 'order_price')) return;
  const ids = [...new Set(lines.map((l) => l.variant_id))];
  const { results } = await env.DB.prepare(VARIANT_STATS_SQL + ` WHERE v.id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  const list = Object.fromEntries(results.map((x) => withForecast(x, {})).map((v) => [v.id, tier === 'wholesale' && v.wholesale_price > 0 ? v.wholesale_price : v.retail_price]));
  for (const l of lines) {
    const ok = [list[l.variant_id], keep[l.variant_id]].some((p) => p != null && Math.abs(r2(p) - l.unit_price) < 0.005);
    if (!ok) throw new HttpError(403, 'no_permission', { perm: 'order_price' });
  }
}

const ITEM_PROFIT = '(SELECT COALESCE(SUM((unit_price - unit_cost) * qty), 0) FROM order_items WHERE order_id = o.id)';
const PROFIT_SQL = `ROUND(${ITEM_PROFIT} - o.discount + o.delivery_fee - o.delivery_cost, 2)`;

route('GET', '/api/orders', async ({ env, url, user }) => {
  const status = url.searchParams.get('status') || '';
  const q = (url.searchParams.get('q') || '').trim();
  const where = [], vals = [];
  if (status === 'open') where.push(`o.status IN ('new', 'confirmed', 'packed', 'shipped', 'delivered')`);
  else if (ORDER_STATUSES.includes(status)) where.push('o.status = ?'), vals.push(status);
  if (q) {
    where.push('(o.code LIKE ? OR c.phone LIKE ? OR c.name LIKE ? OR o.tracking LIKE ?)');
    vals.push('%' + q + '%', '%' + normPhone(q).replace(/^0/, '') + '%', '%' + q + '%', '%' + q + '%');
  }
  const profit = user.role === 'owner' ? `, ${PROFIT_SQL} AS profit` : '';
  const { results } = await env.DB.prepare(`SELECT o.*, c.name AS customer_name, c.phone, u.name AS created_by_name,
      (SELECT SUM(qty) FROM order_items WHERE order_id = o.id) AS units ${profit}
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN users u ON u.id = o.created_by
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY o.id DESC LIMIT 300`).bind(...vals).all();
  return json(results);
});

route('GET', '/api/orders/:id', async ({ env, params, user }) => {
  const id = int(params.id);
  const profit = user.role === 'owner' ? `, ${PROFIT_SQL} AS profit` : '';
  const o = await env.DB.prepare(`SELECT o.*, u.name AS created_by_name ${profit} FROM orders o
    LEFT JOIN users u ON u.id = o.created_by WHERE o.id = ?`).bind(id).first();
  if (!o) throw new HttpError(404, 'not_found');
  const [customer, items, events, payments] = await Promise.all([
    env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(o.customer_id).first(),
    env.DB.prepare(`SELECT oi.*, v.sku, v.option, p.id AS product_id, p.name_km, p.name_en, p.photo_key FROM order_items oi
      JOIN variants v ON v.id = oi.variant_id JOIN products p ON p.id = v.product_id WHERE oi.order_id = ? ORDER BY oi.id`).bind(id).all(),
    env.DB.prepare(`SELECT e.*, u.name AS user_name FROM order_events e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.order_id = ? ORDER BY e.id`).bind(id).all(),
    env.DB.prepare(`SELECT p.*, u.name AS user_name FROM payments p LEFT JOIN users u ON u.id = p.user_id
      WHERE p.order_id = ? ORDER BY p.id`).bind(id).all(),
  ]);
  const out = { ...o, customer, items: items.results, events: events.results, payments: payments.results };
  if (user.role !== 'owner') out.items = out.items.map(({ unit_cost, ...i }) => i), delete out.delivery_cost;
  return json(out);
});

route('POST', '/api/orders', async ({ req, env, user, ctx }) => {
  const b = await body(req);
  const phone = normPhone(b.customer?.phone);
  if (phone.length < 8) throw new HttpError(400, 'bad_phone');
  const lines = (b.items || []).filter((i) => int(i.variant_id) && int(i.qty) > 0)
    .map((i) => ({ variant_id: int(i.variant_id), qty: int(i.qty), unit_price: r2(i.unit_price) }));
  if (!lines.length) throw new HttpError(400, 'no_items');

  const ids = [...new Set(lines.map((l) => l.variant_id))];
  const stock = await stockOf(env, ids);
  const need = {};
  for (const l of lines) {
    if (!stock[l.variant_id]) throw new HttpError(400, 'not_found');
    need[l.variant_id] = (need[l.variant_id] || 0) + l.qty;
  }
  const short = ids.filter((id) => stock[id].stock < need[id]).map((id) => ({ variant_id: id, stock: stock[id].stock, need: need[id] }));
  if (short.length && !(b.allow_preorder && can(user, 'preorder'))) throw new HttpError(409, 'not_enough_stock', { short, can_override: can(user, 'preorder') });
  await checkPrices(env, user, lines, b.tier === 'wholesale' ? 'wholesale' : 'retail');
  if (r2(b.discount) !== 0) needPerm(user, 'order_price');

  const c = b.customer || {};
  let customer = await env.DB.prepare('SELECT * FROM customers WHERE phone = ?').bind(phone).first();
  if (!customer) {
    customer = await env.DB.prepare(`INSERT INTO customers (phone, name, type, province, address, source) VALUES (?, ?, ?, ?, ?, ?) RETURNING *`)
      .bind(phone, str(c.name), b.tier === 'wholesale' ? 'wholesale' : 'retail', str(b.province), str(b.address), str(b.channel)).first();
  } else {
    await env.DB.prepare(`UPDATE customers SET name = COALESCE(?, name), province = COALESCE(?, province), address = COALESCE(?, address) WHERE id = ?`)
      .bind(str(c.name), str(b.province), str(b.address), customer.id).run();
  }

  const subtotal = r2(sum(lines.map((l) => l.qty * l.unit_price)));
  const discount = r2(b.discount), fee = r2(b.delivery_fee);
  const total = r2(subtotal - discount + fee);
  const method = ['cod', 'aba', 'cash'].includes(b.payment_method) ? b.payment_method : 'cod';
  const paid = r2(b.paid_amount);
  // Shops buying on credit: what they already owe plus this order's unpaid part must fit their credit limit.
  // Only the owner can go over it.
  if (customer.type === 'wholesale' && method !== 'cod' && total - paid > 0.005) {
    const o = await env.DB.prepare(`SELECT COALESCE(SUM(total - paid_amount), 0) AS owed FROM orders
      WHERE customer_id = ? AND status NOT IN ('cancelled', 'returned')`).bind(customer.id).first();
    const after = r2(o.owed + total - paid);
    if (after > (customer.credit_limit || 0) + 0.005 && !(b.allow_over_credit && user.role === 'owner'))
      throw new HttpError(409, 'over_credit_limit', { owed: r2(o.owed), limit: customer.credit_limit || 0, after, can_override: user.role === 'owner' });
  }
  const khrRate = (await getSettings(env)).khr_rate || 4000;
  const o = await env.DB.prepare(`INSERT INTO orders (customer_id, channel, tier, subtotal, discount, delivery_fee, delivery_cost, total,
      payment_method, paid_amount, courier, tracking, province, address, note, created_by, khr_rate)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(customer.id, str(b.channel) || 'other', b.tier === 'wholesale' ? 'wholesale' : 'retail', subtotal, discount, fee, r2(b.delivery_cost),
      total, method, paid, str(b.courier), str(b.tracking), str(b.province), str(b.address), str(b.note), user.id, khrRate).first();
  const code = 'PY-' + (1000 + o.id);
  try {
    await env.DB.batch([
      env.DB.prepare('UPDATE orders SET code = ? WHERE id = ?').bind(code, o.id),
      ...lines.map((l) => env.DB.prepare('INSERT INTO order_items (order_id, variant_id, qty, unit_price, unit_cost) VALUES (?, ?, ?, ?, ?)')
        .bind(o.id, l.variant_id, l.qty, l.unit_price, stock[l.variant_id].cost)),
      ...lines.map((l) => env.DB.prepare(`INSERT INTO stock_movements (variant_id, qty, type, ref_type, ref_id, note, user_id)
        VALUES (?, ?, 'sale', 'order', ?, ?, ?)`).bind(l.variant_id, -l.qty, o.id, code, user.id)),
      env.DB.prepare(`INSERT INTO order_events (order_id, status, note, user_id) VALUES (?, 'new', ?, ?)`)
        .bind(o.id, short.length ? 'preorder' : null, user.id),
      ...(paid !== 0 ? [env.DB.prepare(`INSERT INTO payments (order_id, amount, method, received_at, user_id) VALUES (?, ?, ?, ?, ?)`)
        .bind(o.id, paid, method, todayPP(), user.id)] : []),
    ]);
  } catch (e) {
    await env.DB.prepare('DELETE FROM orders WHERE id = ?').bind(o.id).run();
    throw e;
  }
  await replayLots(env, ids);
  if (env.TELEGRAM_BOT_TOKEN && ctx) {
    const { results: names } = await env.DB.prepare(`SELECT v.id, p.name_km || COALESCE(' ' || v.option, '') AS name FROM variants v
      JOIN products p ON p.id = v.product_id WHERE v.id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
    const nameOf = Object.fromEntries(names.map((x) => [x.id, x.name]));
    ctx.waitUntil(tgSend(env, newOrderMessage({ code, channel: str(b.channel) || 'other', province: str(b.province), total, payment_method: method, preorder: short.length > 0 },
      lines.map((l) => ({ ...l, name: nameOf[l.variant_id] })), customer, user)).catch((e) => console.error('telegram', e)));
  }
  return json({ id: o.id, code });
});

route('PATCH', '/api/orders/:id', async ({ req, env, params, user }) => {
  const id = int(params.id);
  const b = await body(req);
  const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
  if (!o) throw new HttpError(404, 'not_found');
  const stmts = [];
  const sets = [], vals = [];
  const field = (k, v) => (sets.push(`${k} = ?`), vals.push(v));
  for (const k of ['courier', 'tracking', 'province', 'address', 'note']) if (b[k] !== undefined) field(k, str(b[k]));
  if (b.payment_method !== undefined && ['cod', 'aba', 'cash'].includes(b.payment_method)) field('payment_method', b.payment_method);
  if (b.delivery_cost !== undefined && user.role === 'owner') field('delivery_cost', r2(b.delivery_cost));
  let total = o.total;
  if (b.discount !== undefined && r2(b.discount) !== o.discount) needPerm(user, 'order_price');
  if (CLOSED_ORDER.includes(b.status) && b.status !== o.status) needPerm(user, 'order_cancel');
  if (b.discount !== undefined || b.delivery_fee !== undefined) {
    const discount = b.discount !== undefined ? r2(b.discount) : o.discount;
    const fee = b.delivery_fee !== undefined ? r2(b.delivery_fee) : o.delivery_fee;
    total = r2(o.subtotal - discount + fee);
    field('discount', discount), field('delivery_fee', fee), field('total', total);
  }
  let paid = b.paid_amount !== undefined ? r2(b.paid_amount) : undefined;

  if (b.status && b.status !== o.status) {
    if (!ORDER_STATUSES.includes(b.status)) throw new HttpError(400, 'bad_status');
    if (CLOSED_ORDER.includes(o.status)) throw new HttpError(400, 'order_closed');
    field('status', b.status);
    if (b.status === 'paid' && (paid ?? o.paid_amount) < total) paid = total;
    stmts.push(env.DB.prepare('INSERT INTO order_events (order_id, status, note, user_id) VALUES (?, ?, ?, ?)').bind(id, b.status, str(b.event_note), user.id));
    if (CLOSED_ORDER.includes(b.status)) {
      // Put the items back into stock.
      const { results } = await env.DB.prepare('SELECT variant_id, qty FROM order_items WHERE order_id = ?').bind(id).all();
      const type = b.status === 'returned' ? 'return' : 'cancel';
      for (const it of results)
        stmts.push(env.DB.prepare(`INSERT INTO stock_movements (variant_id, qty, type, ref_type, ref_id, note, user_id) VALUES (?, ?, ?, 'order', ?, ?, ?)`)
          .bind(it.variant_id, it.qty, type, id, o.code, user.id));
    }
  }
  if (paid !== undefined && r2(paid - o.paid_amount) !== 0) {
    field('paid_amount', paid);
    const method = ['cod', 'aba', 'cash'].includes(b.payment_method) ? b.payment_method : o.payment_method;
    stmts.push(env.DB.prepare(`INSERT INTO payments (order_id, amount, method, received_at, note, user_id) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(id, r2(paid - o.paid_amount), method, todayPP(), paid < o.paid_amount ? 'correction' : null, user.id));
  }
  if (sets.length) stmts.unshift(env.DB.prepare(`UPDATE orders SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`).bind(...vals, id));
  if (stmts.length) await env.DB.batch(stmts);
  if (CLOSED_ORDER.includes(b.status) && b.status !== o.status) {
    const { results } = await env.DB.prepare('SELECT DISTINCT variant_id FROM order_items WHERE order_id = ?').bind(id).all();
    await replayLots(env, results.map((r) => r.variant_id));
  }
  return json({ ok: true });
});

// Replace an order's items before it is shipped. Stock moves only by the difference per SKU,
// so the ledger shows exactly what changed. Lines already on the order keep their original cost.
const EDITABLE_ORDER = ['new', 'confirmed', 'packed'];
route('PUT', '/api/orders/:id/items', async ({ req, env, params, user }) => {
  const id = int(params.id);
  const b = await body(req);
  const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
  if (!o) throw new HttpError(404, 'not_found');
  if (!EDITABLE_ORDER.includes(o.status)) throw new HttpError(400, 'order_not_editable');
  const lines = (b.items || []).filter((i) => int(i.variant_id) && int(i.qty) > 0)
    .map((i) => ({ variant_id: int(i.variant_id), qty: int(i.qty), unit_price: r2(i.unit_price) }));
  if (!lines.length) throw new HttpError(400, 'no_items');

  const { results: old } = await env.DB.prepare('SELECT variant_id, qty, unit_price, unit_cost FROM order_items WHERE order_id = ?').bind(id).all();
  const oldQty = {}, oldCost = {}, oldPrice = {};
  for (const it of old) oldQty[it.variant_id] = (oldQty[it.variant_id] || 0) + it.qty, oldCost[it.variant_id] = it.unit_cost, oldPrice[it.variant_id] = it.unit_price;
  await checkPrices(env, user, lines, o.tier, oldPrice);
  const newQty = {};
  for (const l of lines) newQty[l.variant_id] = (newQty[l.variant_id] || 0) + l.qty;
  const ids = [...new Set([...Object.keys(oldQty), ...Object.keys(newQty)].map(Number))];
  const stock = await stockOf(env, ids);
  for (const vid of Object.keys(newQty)) if (!stock[vid]) throw new HttpError(400, 'not_found');

  const delta = Object.fromEntries(ids.map((vid) => [vid, (newQty[vid] || 0) - (oldQty[vid] || 0)]));
  const short = ids.filter((vid) => delta[vid] > 0 && stock[vid].stock < delta[vid])
    .map((vid) => ({ variant_id: vid, stock: stock[vid].stock, need: delta[vid] }));
  if (short.length && !(b.allow_preorder && can(user, 'preorder'))) throw new HttpError(409, 'not_enough_stock', { short, can_override: can(user, 'preorder') });

  const subtotal = r2(sum(lines.map((l) => l.qty * l.unit_price)));
  const total = r2(subtotal - o.discount + o.delivery_fee);
  const stmts = [
    env.DB.prepare('DELETE FROM order_items WHERE order_id = ?').bind(id),
    ...lines.map((l) => env.DB.prepare('INSERT INTO order_items (order_id, variant_id, qty, unit_price, unit_cost) VALUES (?, ?, ?, ?, ?)')
      .bind(id, l.variant_id, l.qty, l.unit_price, oldCost[l.variant_id] ?? stock[l.variant_id].cost)),
    env.DB.prepare(`UPDATE orders SET subtotal = ?, total = ?, updated_at = datetime('now') WHERE id = ?`).bind(subtotal, total, id),
    env.DB.prepare(`INSERT INTO order_events (order_id, status, note, user_id) VALUES (?, ?, 'items_edited', ?)`).bind(id, o.status, user.id),
  ];
  for (const vid of ids) {
    if (!delta[vid]) continue;
    stmts.push(env.DB.prepare(`INSERT INTO stock_movements (variant_id, qty, type, ref_type, ref_id, note, user_id) VALUES (?, ?, ?, 'order', ?, ?, ?)`)
      .bind(vid, -delta[vid], delta[vid] > 0 ? 'sale' : 'cancel', id, o.code, user.id));
  }
  await env.DB.batch(stmts);
  await replayLots(env, ids);
  return json({ ok: true, total });
});

// A paid order that was cancelled or returned: record the money given back, so cash-in and the order balance are right.
route('POST', '/api/orders/:id/refund', async ({ req, env, params, user }) => {
  const id = int(params.id);
  const b = await body(req);
  const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
  if (!o) throw new HttpError(404, 'not_found');
  if (!CLOSED_ORDER.includes(o.status)) throw new HttpError(400, 'refund_only_closed');
  const amount = r2(b.amount);
  if (amount <= 0) throw new HttpError(400, 'bad_amount');
  if (amount > o.paid_amount + 0.005) throw new HttpError(400, 'amount_more_than_paid', { paid: o.paid_amount });
  const method = b.method === 'cash' ? 'cash' : 'aba';
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO payments (order_id, amount, method, received_at, note, user_id) VALUES (?, ?, ?, ?, 'refund', ?)`)
      .bind(id, -amount, method, str(b.refunded_at) || todayPP(), user.id),
    env.DB.prepare(`UPDATE orders SET paid_amount = ROUND(paid_amount - ?, 2), updated_at = datetime('now') WHERE id = ?`).bind(amount, id),
    env.DB.prepare(`INSERT INTO order_events (order_id, status, note, user_id) VALUES (?, ?, 'refund', ?)`).bind(id, o.status, user.id),
  ]);
  return json({ ok: true, paid_after: r2(o.paid_amount - amount) });
}, 'perm:order_cancel');

// ----- money: payments, COD settlements, expenses (Phase 2) -----
const EXPENSE_CATEGORIES = ['ads_facebook', 'ads_tiktok', 'ads_khmer24', 'packaging', 'delivery', 'rent', 'salary', 'utilities', 'platform_fees', 'other'];
const AD_CHANNEL = { ads_facebook: 'facebook', ads_tiktok: 'tiktok', ads_khmer24: 'khmer24' };
const BALANCE_OPEN = 0.005; // anything owed above half a cent counts as unpaid

// COD parcels the couriers still owe us: shipped or delivered, cash on delivery, not fully paid.
route('GET', '/api/cod/open', async ({ env }) => {
  const { results } = await env.DB.prepare(`SELECT o.id, o.code, o.status, o.courier, o.tracking, o.total, o.paid_amount,
      ROUND(o.total - o.paid_amount, 2) AS balance, o.province, o.created_at, c.name AS customer_name, c.phone
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.status IN ('shipped', 'delivered') AND o.payment_method = 'cod' AND o.total - o.paid_amount > ${BALANCE_OPEN}
    ORDER BY o.courier, o.id`).all();
  const byCourier = {};
  for (const o of results) {
    const k = o.courier || '';
    byCourier[k] ||= { courier: k, parcels: 0, amount: 0, oldest: o.created_at };
    byCourier[k].parcels += 1;
    byCourier[k].amount = r2(byCourier[k].amount + o.balance);
    if (o.created_at < byCourier[k].oldest) byCourier[k].oldest = o.created_at;
  }
  return json({ orders: results, couriers: Object.values(byCourier) });
}, 'perm:cod_settle');

route('POST', '/api/cod/settlements', async ({ req, env, user }) => {
  const b = await body(req);
  const ids = [...new Set((b.order_ids || []).map(int).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'no_items');
  const { results: orders } = await env.DB.prepare(`SELECT * FROM orders WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  if (orders.length !== ids.length) throw new HttpError(400, 'not_found');
  for (const o of orders)
    if (!['shipped', 'delivered'].includes(o.status) || o.total - o.paid_amount <= BALANCE_OPEN) throw new HttpError(400, 'order_already_paid');
  const expected = r2(sum(orders.map((o) => o.total - o.paid_amount)));
  const amount = r2(b.amount);
  if (amount < 0) throw new HttpError(400, 'bad_amount');
  if (amount > expected + BALANCE_OPEN) throw new HttpError(400, 'amount_more_than_expected', { expected });
  const fees = r2(expected - amount);
  const day = str(b.received_at) || todayPP();
  const method = b.method === 'cash' ? 'cash' : 'aba';
  const st = await env.DB.prepare(`INSERT INTO cod_settlements (courier, amount, fees, method, received_at, note, user_id) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(str(b.courier), amount, fees, method, day, str(b.note), user.id).first();
  // Fees are split evenly per parcel (couriers charge per parcel); the last parcel takes the rounding.
  const each = r2(fees / orders.length);
  const stmts = [];
  orders.forEach((o, i) => {
    const share = i === orders.length - 1 ? r2(fees - each * (orders.length - 1)) : each;
    const balance = r2(o.total - o.paid_amount);
    stmts.push(
      env.DB.prepare(`INSERT INTO payments (order_id, amount, method, settlement_id, received_at, note, user_id) VALUES (?, ?, 'cod', ?, ?, ?, ?)`)
        .bind(o.id, balance, st.id, day, 'COD-' + st.id, user.id),
      env.DB.prepare(`UPDATE orders SET paid_amount = total, status = 'paid', delivery_cost = ROUND(delivery_cost + ?, 2), updated_at = datetime('now') WHERE id = ?`)
        .bind(share, o.id),
      env.DB.prepare(`INSERT INTO order_events (order_id, status, note, user_id) VALUES (?, 'paid', ?, ?)`).bind(o.id, 'cod_settlement', user.id),
    );
  });
  try {
    await env.DB.batch(stmts);
  } catch (e) {
    await env.DB.prepare('DELETE FROM cod_settlements WHERE id = ?').bind(st.id).run();
    throw e;
  }
  return json({ id: st.id, expected, amount, fees });
}, 'perm:cod_settle');

route('GET', '/api/cod/settlements', async ({ env }) => {
  const { results } = await env.DB.prepare(`SELECT s.*, u.name AS user_name, COUNT(p.id) AS parcels, ROUND(SUM(p.amount), 2) AS collected
    FROM cod_settlements s LEFT JOIN payments p ON p.settlement_id = s.id LEFT JOIN users u ON u.id = s.user_id
    GROUP BY s.id ORDER BY s.id DESC LIMIT 200`).all();
  return json(results);
}, 'perm:cod_settle');

route('GET', '/api/cod/settlements/:id', async ({ env, params }) => {
  const s = await env.DB.prepare('SELECT s.*, u.name AS user_name FROM cod_settlements s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?').bind(int(params.id)).first();
  if (!s) throw new HttpError(404, 'not_found');
  const { results } = await env.DB.prepare(`SELECT p.amount, o.id, o.code, o.tracking, c.name AS customer_name, c.phone FROM payments p
    JOIN orders o ON o.id = p.order_id LEFT JOIN customers c ON c.id = o.customer_id WHERE p.settlement_id = ? ORDER BY o.id`).bind(s.id).all();
  return json({ ...s, orders: results });
}, 'perm:cod_settle');

function expenseValues(b) {
  if (!EXPENSE_CATEGORIES.includes(b.category)) throw new HttpError(400, 'bad_category');
  const amount = r2(b.amount);
  if (amount <= 0) throw new HttpError(400, 'bad_amount');
  return [str(b.spent_at) || todayPP(), b.category, amount, b.method === 'cash' ? 'cash' : 'aba', str(b.note)];
}

route('GET', '/api/expenses', async ({ env, url, user }) => {
  const month = /^\d{4}-\d{2}$/.test(url.searchParams.get('month') || '') ? url.searchParams.get('month') : todayPP().slice(0, 7);
  // Staff allowed to add expenses see only the ones they added.
  const own = user.role !== 'owner';
  const { results } = await env.DB.prepare(`SELECT e.*, u.name AS user_name FROM expenses e LEFT JOIN users u ON u.id = e.user_id
    WHERE substr(e.spent_at, 1, 7) = ?${own ? ' AND e.user_id = ?' : ''} ORDER BY e.spent_at DESC, e.id DESC`).bind(month, ...(own ? [user.id] : [])).all();
  return json({ month, own, expenses: results, total: r2(sum(results.map((e) => e.amount))) });
}, 'perm:expense_add');

route('POST', '/api/expenses', async ({ req, env, user }) => {
  const r = await env.DB.prepare('INSERT INTO expenses (spent_at, category, amount, method, note, user_id) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(...expenseValues(await body(req)), user.id).first();
  return json(r);
}, 'perm:expense_add');

route('PATCH', '/api/expenses/:id', async ({ req, env, params }) => {
  await env.DB.prepare('UPDATE expenses SET spent_at = ?, category = ?, amount = ?, method = ?, note = ? WHERE id = ?')
    .bind(...expenseValues(await body(req)), int(params.id)).run();
  return json({ ok: true });
}, 'owner');

route('DELETE', '/api/expenses/:id', async ({ env, params }) => {
  const e = await env.DB.prepare('SELECT photo_key FROM expenses WHERE id = ?').bind(int(params.id)).first();
  if (!e) throw new HttpError(404, 'not_found');
  await env.DB.prepare('DELETE FROM expenses WHERE id = ?').bind(int(params.id)).run();
  if (e.photo_key) await env.PHOTOS.delete(e.photo_key);
  return json({ ok: true });
}, 'owner');

route('PUT', '/api/expenses/:id/photo', async ({ req, env, params, user }) => {
  const id = int(params.id);
  if (user.role !== 'owner') {
    const e = await env.DB.prepare('SELECT user_id FROM expenses WHERE id = ?').bind(id).first();
    if (!e || e.user_id !== user.id) throw new HttpError(403, 'owner_only');
  }
  if (!(req.headers.get('content-type') || '').startsWith('image/')) throw new HttpError(400, 'not_image');
  const data = await req.arrayBuffer();
  if (data.byteLength > 3 * 1024 * 1024) throw new HttpError(413, 'too_big');
  const old = await env.DB.prepare('SELECT photo_key FROM expenses WHERE id = ?').bind(id).first();
  if (!old) throw new HttpError(404, 'not_found');
  const key = `e${id}-${Date.now()}.jpg`;
  await env.PHOTOS.put(key, data, { httpMetadata: { contentType: 'image/jpeg' } });
  await env.DB.prepare('UPDATE expenses SET photo_key = ? WHERE id = ?').bind(key, id).run();
  if (old.photo_key) await env.PHOTOS.delete(old.photo_key);
  return json({ photo_key: key });
}, 'perm:expense_add');

// ----- reports (owner) -----
const monthsBack = (month, n) => {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });
};

// Profit & loss on an accrual basis: an order counts in the month it was created (Phnom Penh time),
// unless cancelled or returned. Expenses count in the month they were spent.
route('GET', '/api/reports/pnl', async ({ env, url }) => {
  const month = /^\d{4}-\d{2}$/.test(url.searchParams.get('month') || '') ? url.searchParams.get('month') : todayPP().slice(0, 7);
  const months = monthsBack(month, 6);
  const since = months[months.length - 1];
  const pm = `substr(date(o.created_at, '+7 hours'), 1, 7)`;
  const live = `o.status NOT IN ('cancelled', 'returned')`;
  // Cash paid for stock (cash-flow view, not an expense): payments for goods on the day paid, batch costs on the day
  // they were logged; cancelled batches are left out (money assumed returned). Profit counts stock only when sold (COGS).
  const [sales, cogs, exp, cash, chSales, chCogs, stockOut, costsOut] = await Promise.all([
    env.DB.prepare(`SELECT ${pm} AS m, COUNT(*) AS orders, SUM(o.subtotal - o.discount) AS sales, SUM(o.delivery_fee) AS delivery_fees,
        SUM(o.delivery_cost) AS delivery_cost FROM orders o WHERE ${live} AND ${pm} >= ? GROUP BY m`).bind(since).all(),
    env.DB.prepare(`SELECT ${pm} AS m, SUM(oi.qty * oi.unit_cost) AS cogs FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE ${live} AND ${pm} >= ? GROUP BY m`).bind(since).all(),
    env.DB.prepare(`SELECT substr(spent_at, 1, 7) AS m, category, SUM(amount) AS amount FROM expenses
        WHERE substr(spent_at, 1, 7) >= ? GROUP BY m, category`).bind(since).all(),
    env.DB.prepare(`SELECT CASE WHEN p.note = 'refund' THEN 'refunds' ELSE p.method END AS method, SUM(p.amount) AS amount
      FROM payments p WHERE substr(p.received_at, 1, 7) = ? GROUP BY 1
      UNION ALL SELECT 'cod_fees', -SUM(fees) FROM cod_settlements WHERE substr(received_at, 1, 7) = ?`).bind(month, month).all(),
    env.DB.prepare(`SELECT o.channel, COUNT(*) AS orders, SUM(o.subtotal - o.discount + o.delivery_fee - o.delivery_cost) AS net_sales
        FROM orders o WHERE ${live} AND ${pm} = ? GROUP BY o.channel`).bind(month).all(),
    env.DB.prepare(`SELECT o.channel, SUM(oi.qty * oi.unit_cost) AS cogs FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE ${live} AND ${pm} = ? GROUP BY o.channel`).bind(month).all(),
    env.DB.prepare(`SELECT COALESCE(SUM(pp.amount), 0) AS v FROM purchase_payments pp JOIN purchases pu ON pu.id = pp.purchase_id
        WHERE pu.status != 'cancelled' AND substr(pp.paid_at, 1, 7) = ?`).bind(month).first(),
    env.DB.prepare(`SELECT COALESCE(SUM(pc.amount), 0) AS v FROM purchase_costs pc JOIN purchases pu ON pu.id = pc.purchase_id
        WHERE pu.status != 'cancelled' AND substr(date(pc.created_at, '+7 hours'), 1, 7) = ?`).bind(month).first(),
  ]);
  const at = (rows, m) => rows.results.find((r) => r.m === m) || {};
  const rows = months.map((m) => {
    const s = at(sales, m), c = at(cogs, m);
    const expenses = Object.fromEntries(exp.results.filter((e) => e.m === m).map((e) => [e.category, r2(e.amount)]));
    const expTotal = r2(sum(Object.values(expenses)));
    const gross = r2((s.sales || 0) + (s.delivery_fees || 0) - (c.cogs || 0) - (s.delivery_cost || 0));
    return { month: m, orders: s.orders || 0, sales: r2(s.sales), delivery_fees: r2(s.delivery_fees), cogs: r2(c.cogs),
      delivery_cost: r2(s.delivery_cost), gross_profit: gross, expenses, expenses_total: expTotal, net_profit: r2(gross - expTotal) };
  });
  const cur = rows[0];
  const channels = chSales.results.map((ch) => {
    const cg = chCogs.results.find((x) => x.channel === ch.channel)?.cogs || 0;
    const ads = r2(sum(Object.entries(cur.expenses).filter(([k]) => AD_CHANNEL[k] === ch.channel).map(([, v]) => v)));
    const gross = r2(ch.net_sales - cg);
    return { channel: ch.channel, orders: ch.orders, gross_profit: gross, ads, after_ads: r2(gross - ads) };
  }).sort((a, b) => b.after_ads - a.after_ads);
  // Ad spend on a channel with no sales this month still shows up as a loss.
  for (const [k, ch] of Object.entries(AD_CHANNEL))
    if (cur.expenses[k] && !channels.some((c) => c.channel === ch)) channels.push({ channel: ch, orders: 0, gross_profit: 0, ads: cur.expenses[k], after_ads: -cur.expenses[k] });
  const cash_in = Object.fromEntries(cash.results.filter((r) => r.amount).map((r) => [r.method, r2(r.amount)]));
  const cash_out = { stock: r2(stockOut.v), stock_costs: r2(costsOut.v), expenses: cur.expenses_total };
  cash_out.total = r2(cash_out.stock + cash_out.stock_costs + cash_out.expenses);
  return json({ month, rows, channels, cash_in, cash_out, cash_net: r2(sum(Object.values(cash_in)) - cash_out.total) });
}, 'owner');

// Dead stock and reorder suggestions per SKU.
route('GET', '/api/reports/stock', async ({ env }) => {
  const settings = await getSettings(env);
  const lead = settings.lead_time_days || 20;
  const [{ results: variants }, { results: lastSale }, { results: firstIn }, { results: lotVal }] = await Promise.all([
    env.DB.prepare(VARIANT_STATS_SQL + ' WHERE v.active = 1 AND p.active = 1').all(),
    env.DB.prepare(`SELECT oi.variant_id, MAX(o.created_at) AS at FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.status NOT IN ('cancelled', 'returned') GROUP BY oi.variant_id`).all(),
    env.DB.prepare(`SELECT variant_id, MIN(created_at) AS at FROM stock_movements WHERE type = 'receive' GROUP BY variant_id`).all(),
    env.DB.prepare('SELECT variant_id, SUM(remaining * unit_cost) AS v FROM lots WHERE remaining > 0 GROUP BY variant_id').all(),
  ]);
  const lv = Object.fromEntries(lotVal.map((r) => [r.variant_id, r.v]));
  const ls = Object.fromEntries(lastSale.map((r) => [r.variant_id, r.at]));
  const fi = Object.fromEntries(firstIn.map((r) => [r.variant_id, r.at]));
  const daysSince = (sqlDate) => (sqlDate ? Math.floor((Date.now() - Date.parse(sqlDate.replace(' ', 'T') + 'Z')) / 86400e3) : null);
  const all = variants.map((v) => withForecast(v, settings));
  const dead = all.filter((v) => v.stock > 0).map((v) => {
    const idle = daysSince(ls[v.id] || fi[v.id]);
    return { ...v, last_sale: ls[v.id] || null, idle_days: idle, value: r2(lv[v.id] ?? v.stock * v.cost),
      bucket: idle === null ? null : idle >= 90 ? 90 : idle >= 60 ? 60 : idle >= 30 ? 30 : 0 };
  }).filter((v) => v.bucket).sort((a, b) => b.value - a.value);
  // Reorder when the stock left won't last past the lead time; suggest enough for the lead time + 30 days of sales.
  const reorder = all.filter((v) => v.daily > 0 && v.days_left !== null && v.days_left <= lead).map((v) => ({
    ...v, lead_time: lead, suggest_qty: Math.max(0, Math.ceil(v.daily * (lead + 30)) - v.forecast),
  })).filter((v) => v.suggest_qty > 0).sort((a, b) => a.days_left - b.days_left);
  const buckets = [30, 60, 90].map((d) => ({ days: d, skus: dead.filter((v) => v.bucket === d).length, value: r2(sum(dead.filter((v) => v.bucket === d).map((v) => v.value))) }));
  return json({ lead_time: lead, dead, buckets, reorder });
}, 'owner');

// ----- nightly backups (PYS-38) -----
// Every night (with the 08:00 summary) the whole database is written as SQL to the photo bucket under _backups/,
// keeping the last 30. Restore: download from Settings, then `npx wrangler d1 execute py-store --remote --file <file>`
// (same migrations as the live database). Sessions and login attempts are left out.
const BACKUP_PREFIX = '_backups/';
const BACKUP_KEEP = 30;
const BACKUP_SKIP = ['sessions', 'login_failures', 'd1_migrations'];
export function sqlValue(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
}
async function backupToR2(env) {
  const { results: tables } = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
    AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name`).all();
  const parts = [`-- PY Store backup ${new Date().toISOString()}`, 'PRAGMA defer_foreign_keys = ON;'];
  let rows = 0;
  for (const { name } of tables.filter((x) => !BACKUP_SKIP.includes(x.name))) {
    const { results } = await env.DB.prepare(`SELECT * FROM "${name}"`).all();
    parts.push(`DELETE FROM "${name}";`);
    for (const r of results) {
      const cols = Object.keys(r);
      parts.push(`INSERT INTO "${name}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map((c) => sqlValue(r[c])).join(', ')});`);
      rows++;
    }
  }
  const key = `${BACKUP_PREFIX}py-store-${todayPP()}.sql`;
  const body = parts.join('\n') + '\n';
  await env.PHOTOS.put(key, body, { httpMetadata: { contentType: 'application/sql' } });
  const { objects } = await env.PHOTOS.list({ prefix: BACKUP_PREFIX });
  for (const k of objects.map((o) => o.key).sort().slice(0, -BACKUP_KEEP)) await env.PHOTOS.delete(k);
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('last_backup_at', datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run();
  return { name: key.slice(BACKUP_PREFIX.length), bytes: body.length, rows };
}
route('GET', '/api/backups', async ({ env }) => {
  const { objects } = await env.PHOTOS.list({ prefix: BACKUP_PREFIX });
  return json(objects.map((o) => ({ name: o.key.slice(BACKUP_PREFIX.length), size: o.size, uploaded: o.uploaded })).sort((a, b) => (a.name < b.name ? 1 : -1)));
}, 'owner');
route('POST', '/api/backups', async ({ env }) => json(await backupToR2(env)), 'owner');
route('GET', '/api/backups/:name', async ({ env, params }) => {
  if (!/^py-store-\d{4}-\d{2}-\d{2}\.sql$/.test(params.name)) throw new HttpError(404, 'not_found');
  const obj = await env.PHOTOS.get(BACKUP_PREFIX + params.name);
  if (!obj) throw new HttpError(404, 'not_found');
  return new Response(obj.body, { headers: { 'content-type': 'application/sql; charset=utf-8', 'content-disposition': `attachment; filename="${params.name}"`, 'cache-control': 'no-store' } });
}, 'owner');

// ----- Telegram alerts (PYS-24) -----
// Token: `npx wrangler secret put TELEGRAM_BOT_TOKEN` (never stored in the database).
// Chat: picked in Settings from the chats that have messaged the bot; stored as setting telegram_chat_id.
// TELEGRAM_API can point at a test server; it defaults to Telegram's.
const tgApi = (env, method) => `${env.TELEGRAM_API || 'https://api.telegram.org'}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`;

async function tgSend(env, text, chatId) {
  if (!env.TELEGRAM_BOT_TOKEN) return { sent: false, reason: 'no_token' };
  const chat = chatId || (await env.DB.prepare(`SELECT value FROM settings WHERE key = 'telegram_chat_id'`).first())?.value;
  if (!chat) return { sent: false, reason: 'no_chat' };
  const r = await fetch(tgApi(env, 'sendMessage'), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
  });
  if (!r.ok) console.error('telegram', r.status, await r.text());
  return { sent: r.ok, status: r.status };
}

export function newOrderMessage(o, lines, customer, user) {
  return [
    `🛒 កម្ម៉ង់ថ្មី ${o.code} · ${o.channel}`,
    `${customer.name || ''} ${customer.phone}${o.province ? ' · ' + o.province : ''}`,
    ...lines.map((l) => `• ${l.name} ×${l.qty} = $${(l.qty * l.unit_price).toFixed(2)}`),
    `សរុប $${o.total.toFixed(2)} · ${o.payment_method.toUpperCase()}${o.preorder ? ' · ⚠️ កម្ម៉ង់ទុកមុន' : ''}`,
    `ដោយ ${user.name}`,
  ].join('\n');
}

// Morning summary: yesterday's sales, open orders, stock at risk, shipments due, COD owed for a week or more.
export async function dailyDigest(env) {
  const settings = await getSettings(env);
  const today = todayPP();
  const yesterday = addDays(today, -1);
  const pp = `date(o.created_at, '+7 hours')`;
  const [y, open, eta, cod, variants] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(o.total), 0) AS sales FROM orders o
      WHERE o.status NOT IN ('cancelled', 'returned') AND ${pp} = ?`).bind(yesterday).first(),
    env.DB.prepare(`SELECT status, COUNT(*) AS n FROM orders WHERE status IN ('new', 'confirmed', 'packed') GROUP BY status`).all(),
    env.DB.prepare(`SELECT code, status, eta FROM purchases WHERE status IN ('ordered', 'warehouse', 'shipping') AND eta IS NOT NULL AND eta <= ? ORDER BY eta`).bind(today).all(),
    env.DB.prepare(`SELECT COALESCE(courier, '?') AS courier, COUNT(*) AS n, SUM(total - paid_amount) AS amount FROM orders
      WHERE status IN ('shipped', 'delivered') AND payment_method = 'cod' AND total - paid_amount > 0.005
      AND created_at <= datetime('now', '-7 days') GROUP BY courier`).all(),
    env.DB.prepare(VARIANT_STATS_SQL + ' WHERE v.active = 1 AND p.active = 1').all(),
  ]);
  const risk = variants.results.map((v) => withForecast(v, settings)).filter((v) => v.runs_out_before_eta || (v.is_low && v.sold_30 > 0))
    .sort((a, b) => a.stock - b.stock).slice(0, 8);
  const st = { new: 'ថ្មី', confirmed: 'បានបញ្ជាក់', packed: 'បានវេចខ្ចប់' };
  const lines = [
    `☀️ ${settings.shop_name || 'PY Store'} · ${today}`,
    `ម្សិលមិញ: ${y.n} កម្ម៉ង់ · $${Number(y.sales).toFixed(2)}`,
  ];
  const web = Object.fromEntries((await env.DB.prepare('SELECT event, SUM(n) AS n FROM shop_stats WHERE day = ? GROUP BY event').bind(yesterday).all())
    .results.map((r) => [r.event, r.n]));
  if (Object.keys(web).length) lines.push(`🌐 ហាងអនឡាញ: ${web.visit || 0} ចូលហាង · ${web.view || 0} មើលទំនិញ · ${web.chat || 0} ចុចឆាត · ${web.call || 0} ចុចហៅ · ${web.order || 0} កម្ម៉ង់`);
  if (open.results.length) lines.push(`ត្រូវធ្វើ: ${open.results.map((r) => `${st[r.status]} ${r.n}`).join(' · ')}`);
  if (risk.length) lines.push('', '📦 ស្តុកត្រូវតាមដាន:', ...risk.map((v) => `• ${v.name_km} ${v.option || ''}: នៅសល់ ${v.stock}${v.runs_out_before_eta ? ` · អស់មុនទំនិញមកដល់ (${v.next_eta})` : ''}`));
  if (eta.results.length) lines.push('', '🚚 ទំនិញត្រូវមកដល់:', ...eta.results.map((p) => `• ${p.code} · ${p.eta}${p.eta < today ? ' (យឺត)' : ''}`));
  if (cod.results.length) lines.push('', '💵 COD មិនទាន់ទទួល លើស ៧ ថ្ងៃ:', ...cod.results.map((c) => `• ${c.courier}: ${c.n} កញ្ចប់ · $${Number(c.amount).toFixed(2)}`));
  return lines.join('\n');
}

route('GET', '/api/telegram/status', async ({ env }) => {
  const s = await getSettings(env);
  return json({ token: !!env.TELEGRAM_BOT_TOKEN, chat_id: s.telegram_chat_id || '', order_chat_id: s.order_chat_id || '' });
}, 'owner');

// Chats that have recently messaged the bot, so the owner can pick one without hunting for an id.
route('GET', '/api/telegram/chats', async ({ env }) => {
  if (!env.TELEGRAM_BOT_TOKEN) throw new HttpError(400, 'telegram_no_token');
  const r = await fetch(tgApi(env, 'getUpdates'));
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.ok) throw new HttpError(502, 'telegram_error');
  const chats = {};
  for (const u of data.result || []) {
    const c = (u.message || u.channel_post || u.my_chat_member || {}).chat;
    if (c) chats[c.id] = { id: String(c.id), title: c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id), type: c.type };
  }
  return json(Object.values(chats));
}, 'owner');

route('POST', '/api/telegram/test', async ({ env }) => {
  const r = await tgSend(env, await dailyDigest(env));
  if (!r.sent) throw new HttpError(400, 'telegram_' + (r.reason || 'error'));
  return json(r);
}, 'owner');

// ----- public catalogue (PYS-25): no login; only names, photos, retail prices and availability -----
async function catalogOn(env) {
  const r = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'catalog_enabled'`).first();
  return r?.value === '1';
}

// What the public may know about a variant: its option, price and whether it is in stock. Never counts,
// costs or incoming batches (those are the shop's own business).
const publicVariant = (v) => ({ id: v.id, option: v.option, price: v.retail_price, availability: v.stock > 0 ? 'in' : 'out' });
// Website orders go to the order chat, else the alerts chat; the form shows only when one of them can receive.
const orderChat = (s) => s.order_chat_id || s.telegram_chat_id || '';
const publicShop = (s, env) => ({ name: s.shop_name, phone: s.shop_phone, messenger: s.shop_messenger, telegram: s.shop_telegram, khr_rate: s.khr_rate,
  can_order: !!(env.TELEGRAM_BOT_TOKEN && orderChat(s)) });

route('GET', '/api/public/catalog', async ({ env }) => {
  if (!(await catalogOn(env))) throw new HttpError(404, 'catalog_off');
  const s = await getSettings(env);
  const [{ results: products }, { results: variants }, { results: cats }, { results: counts }] = await Promise.all([
    env.DB.prepare(`SELECT id, name_km, name_en, category_id, photo_key FROM products WHERE active = 1 AND public = 1 ORDER BY id DESC`).all(),
    env.DB.prepare(VARIANT_STATS_SQL + ' WHERE v.active = 1 AND p.active = 1 AND p.public = 1 ORDER BY v.id').all(),
    env.DB.prepare('SELECT id, name, name_en, parent_id FROM categories WHERE active = 1 ORDER BY sort, name').all(),
    env.DB.prepare('SELECT product_id, COUNT(*) AS n FROM product_photos GROUP BY product_id').all(),
  ]);
  const byProduct = {};
  for (const v of variants.map((x) => withForecast(x, s)).filter((x) => x.retail_price > 0)) (byProduct[v.product_id] ||= []).push(publicVariant(v));
  const photos = Object.fromEntries(counts.map((c) => [c.product_id, c.n]));
  return json({
    shop: publicShop(s, env),
    categories: cats,
    products: products.filter((p) => byProduct[p.id]).map((p) => ({ ...p, photos: photos[p.id] || 0, variants: byProduct[p.id] })),
  }, 200, { 'cache-control': 'public, max-age=60' });
}, 'public');

// One public product: all photos, the description (product note), every priced option, its delivery options.
// null when it is hidden, archived or has no priced option. Used by the product API and the server-filled shop page.
async function publicProduct(env, id, s) {
  const p = await env.DB.prepare('SELECT id, name_km, name_en, category_id, photo_key, notes FROM products WHERE id = ? AND active = 1 AND public = 1').bind(id).first();
  if (!p) return null;
  const [{ results: variants }, { results: photos }, { results: delivery }] = await Promise.all([
    env.DB.prepare(VARIANT_STATS_SQL + ' WHERE v.active = 1 AND v.product_id = ? ORDER BY v.id').bind(id).all(),
    env.DB.prepare('SELECT key FROM product_photos WHERE product_id = ? ORDER BY sort, id').bind(id).all(),
    env.DB.prepare(`SELECT d.id, d.scope, d.time_from, d.time_to, d.fee, d.note FROM product_delivery pd JOIN delivery_options d ON d.id = pd.delivery_option_id
      WHERE pd.product_id = ? AND d.active = 1 ORDER BY d.scope = 'provinces', d.sort, d.time_from, d.id`).bind(id).all(),
  ]);
  const live = variants.map((x) => withForecast(x, s)).filter((x) => x.retail_price > 0).map(publicVariant);
  if (!live.length) return null;
  return { ...p, description: p.notes || '', notes: undefined, photos: photos.map((x) => x.key), variants: live, delivery };
}

route('GET', '/api/public/products/:id', async ({ env, params }) => {
  if (!(await catalogOn(env))) throw new HttpError(404, 'catalog_off');
  const s = await getSettings(env);
  const product = await publicProduct(env, int(params.id), s);
  if (!product) throw new HttpError(404, 'not_found');
  return json({ shop: publicShop(s, env), product }, 200, { 'cache-control': 'public, max-age=60' });
}, 'public');

// ----- search engines and link previews (PYS-42) -----
// The shop page is filled in by its script, which Telegram, Facebook and TikTok previews never run. So the Worker
// writes each page's title, description, photo and price into the HTML itself (Open Graph + schema.org Product),
// with the same limits as the shop: public products, retail prices, in stock / sold out only.
const escAttr = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (x, n) => { const t = String(x || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const usd = (x) => '$' + Number(x).toFixed(2);
const SHOP_DESC_KM = 'ទំនិញល្អ តម្លៃសមរម្យ · ដឹកជញ្ជូនក្នុងភ្នំពេញ និងទូទាំងប្រទេស · ទូទាត់ពេលទទួលទំនិញ (COD) ឬ ABA';

async function shopPage(req, env, url) {
  const asset = await env.ASSETS.fetch(new Request(new URL('/shop', url)));
  if (!asset.ok) return asset;
  let html = await asset.text();
  let meta;
  try { meta = await shopMeta(env, url); } catch (e) { console.error('shop meta', e); meta = null; }
  if (meta) {
    html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escAttr(meta.title)}</title>`)
      .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${escAttr(meta.description)}">`)
      .replace('</head>', meta.head + '\n</head>');
  }
  return new Response(html, { status: meta?.status || 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' } });
}

async function shopMeta(env, url) {
  const origin = url.origin;
  if (!(await catalogOn(env))) return { title: 'PY Store', description: '', head: '<meta name="robots" content="noindex">' };
  const s = await getSettings(env);
  const shopName = s.shop_name || 'PY Store';
  const tags = (m) => Object.entries(m).filter(([, v]) => v).map(([k, v]) => `<meta ${/^(og|product):/.test(k) ? 'property' : 'name'}="${k}" content="${escAttr(v)}">`).join('\n');
  const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
  const id = int(url.searchParams.get('p'));
  const p = id ? await publicProduct(env, id, s) : null;
  if (p) {
    const link = `${origin}/shop?p=${p.id}`;
    const prices = p.variants.map((v) => v.price);
    const lo = Math.min(...prices), hi = Math.max(...prices);
    const priceText = lo === hi ? usd(lo) : `${usd(lo)}–${usd(hi)}`;
    const inStock = p.variants.some((v) => v.availability === 'in');
    const name = p.name_km; // Khmer first; the English name goes in the data for Google (alternateName)
    const title = `${name} · ${priceText} | ${shopName}`;
    const description = clip([priceText, inStock ? 'មានស្តុក' : 'អស់ស្តុក', p.description || SHOP_DESC_KM].join(' · '), 200);
    const images = p.photos.map((k) => `${origin}/pub/photo/${encodeURIComponent(k)}`);
    const offer = (price, avail) => ({ price: price.toFixed(2), priceCurrency: 'USD', availability: `https://schema.org/${avail === 'in' ? 'InStock' : 'OutOfStock'}`, url: link });
    const product = {
      '@context': 'https://schema.org', '@type': 'Product', name, alternateName: p.name_en || undefined, url: link, description: clip(p.description, 1000) || undefined,
      image: images.length ? images : undefined, brand: { '@type': 'Brand', name: shopName },
      offers: lo === hi ? offer(lo, inStock ? 'in' : 'out')
        : { '@type': 'AggregateOffer', lowPrice: lo.toFixed(2), highPrice: hi.toFixed(2), priceCurrency: 'USD', offerCount: p.variants.length,
          availability: `https://schema.org/${inStock ? 'InStock' : 'OutOfStock'}`, url: link },
    };
    if (product.offers.price) product.offers['@type'] = 'Offer';
    return {
      title, description,
      head: [`<link rel="canonical" href="${escAttr(link)}">`, tags({
        'og:type': 'product', 'og:site_name': shopName, 'og:title': `${name} · ${priceText}`, 'og:description': description, 'og:url': link,
        'og:image': images[0] || `${origin}/og.png`, 'og:image:alt': name, 'og:locale': 'km_KH',
        'product:price:amount': lo.toFixed(2), 'product:price:currency': 'USD', 'product:availability': inStock ? 'in stock' : 'out of stock',
        'twitter:card': images[0] ? 'summary_large_image' : 'summary', 'twitter:title': `${name} · ${priceText}`, 'twitter:description': description, 'twitter:image': images[0] || `${origin}/og.png`,
      }), ld(product)].join('\n'),
    };
  }
  // The shop's front page (or a product that is gone: not indexed, previews show the shop).
  const description = SHOP_DESC_KM;
  const head = [id ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${origin}/shop">`, tags({
    'og:type': 'website', 'og:site_name': shopName, 'og:title': shopName, 'og:description': description, 'og:url': `${origin}/shop`,
    'og:image': `${origin}/og.png`, 'og:image:width': '1200', 'og:image:height': '630', 'og:locale': 'km_KH',
    'twitter:card': 'summary_large_image', 'twitter:title': shopName, 'twitter:description': description, 'twitter:image': `${origin}/og.png`,
  }), ld({ '@context': 'https://schema.org', '@type': 'Store', name: shopName, url: `${origin}/shop`, image: `${origin}/og.png`, logo: `${origin}/og.png`,
    telephone: (String(s.shop_phone || '').split(/[\/,;]/)[0] || '').trim() || undefined, priceRange: '$',
    address: { '@type': 'PostalAddress', addressLocality: 'Phnom Penh', addressCountry: 'KH' } })].join('\n');
  return { title: `${shopName} · ទំនិញល្អ តម្លៃសមរម្យ`, description, head, status: id ? 404 : 200 };
}

function robotsTxt(url) {
  return new Response(['User-agent: *', 'Allow: /api/public/', 'Disallow: /api/', 'Disallow: /photo/', '', `Sitemap: ${url.origin}/sitemap.xml`, ''].join('\n'),
    { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}

// Every product the shop lists (public, with a priced option), with its cover photo.
async function sitemapXml(env, url) {
  const o = url.origin;
  let rows = null;
  if (await catalogOn(env)) {
    const s = await getSettings(env);
    const [{ results: products }, { results: variants }] = await Promise.all([
      env.DB.prepare('SELECT id, photo_key FROM products WHERE active = 1 AND public = 1 ORDER BY id DESC').all(),
      env.DB.prepare(VARIANT_STATS_SQL + ' WHERE v.active = 1 AND p.active = 1 AND p.public = 1').all(),
    ]);
    const priced = new Set(variants.map((x) => withForecast(x, s)).filter((x) => x.retail_price > 0).map((x) => x.product_id));
    rows = products.filter((p) => priced.has(p.id));
  }
  const x = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const urls = rows ? [`<url><loc>${o}/shop</loc></url>`, ...rows.map((r) => `<url><loc>${x(`${o}/shop?p=${r.id}`)}</loc>${r.photo_key
    ? `<image:image><image:loc>${x(`${o}/pub/photo/${encodeURIComponent(r.photo_key)}`)}</image:loc></image:image>` : ''}</url>`)] : [];
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join('\n')}\n</urlset>\n`,
    { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}

// ----- shop activity (PYS-41): anonymous daily counts; nothing personal is stored -----
const SHOP_EVENTS = ['visit', 'view', 'chat', 'call', 'order'];
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|curl|wget|python|httpclient|go-http/i;
const blankStats = () => Object.fromEntries(SHOP_EVENTS.map((k) => [k, 0]));
async function countShop(env, event, productId = 0) {
  await env.DB.prepare(`INSERT INTO shop_stats (day, product_id, event, n) VALUES (?, ?, ?, 1)
    ON CONFLICT (day, product_id, event) DO UPDATE SET n = n + 1`).bind(todayPP(), productId, event).run();
}
async function productShopStats(env, productId, days) {
  const { results } = await env.DB.prepare('SELECT event, SUM(n) AS n FROM shop_stats WHERE product_id = ? AND day >= ? GROUP BY event')
    .bind(productId, addDays(todayPP(), -(days - 1))).all();
  return { days, ...blankStats(), ...Object.fromEntries(results.map((r) => [r.event, r.n])) };
}

// The shop page reports what a visitor did; the browser sends each kind once per visit. Orders are counted by the server.
route('POST', '/api/public/hit', async ({ req, env }) => {
  const none = new Response(null, { status: 204 });
  const b = await body(req).catch(() => ({}));
  const e = str(b.e), pid = int(b.p) || 0;
  if (!SHOP_EVENTS.includes(e) || e === 'order' || BOT_UA.test(req.headers.get('user-agent') || '')) return none;
  if (!(await catalogOn(env))) return none;
  if (pid) {
    if (!(await env.DB.prepare('SELECT 1 FROM products WHERE id = ? AND active = 1 AND public = 1').bind(pid).first())) return none;
  } else if (e === 'view') return none;
  await countShop(env, e, pid);
  return none;
}, 'public');

// Owner report: totals, every day of the period, and each product.
route('GET', '/api/shop-stats', async ({ env, url }) => {
  const days = [7, 30, 90].includes(int(url.searchParams.get('days'))) ? int(url.searchParams.get('days')) : 30;
  const to = todayPP(), from = addDays(to, -(days - 1));
  const [{ results: byDay }, { results: byProduct }] = await Promise.all([
    env.DB.prepare('SELECT day, event, SUM(n) AS n FROM shop_stats WHERE day >= ? GROUP BY day, event').bind(from).all(),
    env.DB.prepare(`SELECT s.product_id AS id, p.name_km, p.name_en, p.photo_key, p.public, p.active, s.event, SUM(s.n) AS n
      FROM shop_stats s JOIN products p ON p.id = s.product_id WHERE s.day >= ? AND s.product_id > 0 GROUP BY s.product_id, s.event`).bind(from).all(),
  ]);
  const totals = blankStats();
  const daysOut = Array.from({ length: days }, (_, i) => ({ day: addDays(from, i), ...blankStats() }));
  const at = Object.fromEntries(daysOut.map((d, i) => [d.day, i]));
  for (const r of byDay) { totals[r.event] += r.n; if (at[r.day] != null) daysOut[at[r.day]][r.event] += r.n; }
  const prods = {};
  for (const r of byProduct) {
    (prods[r.id] ||= { id: r.id, name_km: r.name_km, name_en: r.name_en, photo_key: r.photo_key, public: r.public, active: r.active, ...blankStats() })[r.event] += r.n;
  }
  const products = Object.values(prods).sort((a, b) => b.view - a.view || b.order - a.order || a.id - b.id);
  return json({ days, from, to, totals, by_day: daysOut, products });
}, 'owner');

// An order sent from a product page: checked against the shop's own prices and delivery options, kept in web_orders,
// and sent to the shop's Telegram chat for staff to call the customer back. Limited per connection and per phone.
const DELIVERY_KM = { phnom_penh: 'ក្នុងភ្នំពេញ', provinces: 'ទៅខេត្ត' };
const deliveryText = (d) => [DELIVERY_KM[d.scope], d.time_from && d.time_to ? `${d.time_from}–${d.time_to}` : '', d.note || '',
  d.fee != null ? `$${Number(d.fee).toFixed(2)}` : ''].filter(Boolean).join(' · ');
const optionParts = (o) => String(o || '').split('/').map((x) => x.trim()).filter(Boolean);

route('POST', '/api/public/orders', async ({ req, env }) => {
  if (!(await catalogOn(env))) throw new HttpError(404, 'catalog_off');
  const b = await body(req);
  if (str(b.website)) return json({ ok: true }); // filled by bots only
  const s = await getSettings(env);
  if (!env.TELEGRAM_BOT_TOKEN || !orderChat(s)) throw new HttpError(503, 'orders_off');
  const name = str(b.name), address = str(b.address), note = str(b.note), phone = normPhone(b.phone);
  if (!name || name.length > 80 || !address || address.length > 300 || (note && note.length > 300)) throw new HttpError(400, 'missing_fields');
  if (!/^0\d{8,9}$/.test(phone)) throw new HttpError(400, 'bad_phone');
  const qty = int(b.qty);
  if (!(qty >= 1 && qty <= 99)) throw new HttpError(400, 'bad_qty');
  const ip = req.headers.get('cf-connecting-ip') || '';
  const recent = await env.DB.prepare(`SELECT SUM(ip = ? AND created_at > datetime('now', '-1 hour')) AS by_ip,
    SUM(phone = ? AND created_at > datetime('now', '-10 minutes')) AS by_phone FROM web_orders WHERE created_at > datetime('now', '-1 hour')`).bind(ip, phone).first();
  // Per connection loosely (mobile networks share addresses), per phone tightly.
  if ((recent.by_ip || 0) >= 20 || (recent.by_phone || 0) >= 3) throw new HttpError(429, 'too_many_orders');

  const p = await env.DB.prepare('SELECT id, name_km, name_en FROM products WHERE id = ? AND active = 1 AND public = 1').bind(int(b.product_id)).first();
  if (!p) throw new HttpError(404, 'not_found');
  const row = await env.DB.prepare(VARIANT_STATS_SQL + ' WHERE v.id = ? AND v.product_id = ? AND v.active = 1').bind(int(b.variant_id), p.id).first();
  const v = row && withForecast(row, s);
  if (!v || !(v.retail_price > 0)) throw new HttpError(400, 'bad_variant');
  const parts = optionParts(v.option);
  const option = parts.includes(str(b.option)) ? str(b.option) : v.option || null;
  const { results: dl } = await env.DB.prepare(`SELECT d.* FROM product_delivery pd JOIN delivery_options d ON d.id = pd.delivery_option_id
    WHERE pd.product_id = ? AND d.active = 1`).bind(p.id).all();
  const d = dl.find((x) => x.id === int(b.delivery_option_id)) || null;
  if (dl.length && !d) throw new HttpError(400, 'pick_delivery');

  const wo = await env.DB.prepare(`INSERT INTO web_orders (product_id, variant_id, option, qty, unit_price, delivery_option_id, name, phone, address, note, ip)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(p.id, v.id, option, qty, v.retail_price, d ? d.id : null, name, phone, address, note, ip).first();
  await env.DB.prepare(`DELETE FROM web_orders WHERE created_at < datetime('now', '-180 days')`).run();
  await countShop(env, 'order', p.id);
  const total = r2(v.retail_price * qty);
  const rate = num(s.khr_rate) || 4000;
  const text = [
    `🛒 ការកម្ម៉ង់ពីហាងអនឡាញ W${wo.id}`,
    `🛍️ ${p.name_km}${option ? ' — ' + option : ''}`,
    `    ${qty} × $${v.retail_price.toFixed(2)} = $${total.toFixed(2)} (${(Math.round((total * rate) / 100) * 100).toLocaleString('en-US')}៛)`,
    d ? `🚚 ${deliveryText(d)}` : null,
    `👤 ${name}`,
    `📞 ${phone}`,
    `📍 ${address}`,
    note ? `📝 ${note}` : null,
    `🔗 ${new URL(req.url).origin}/shop?p=${p.id}`,
  ].filter(Boolean).join('\n');
  const r = await tgSend(env, text, orderChat(s));
  if (!r.sent) throw new HttpError(502, 'order_not_sent');
  await env.DB.prepare('UPDATE web_orders SET sent = 1 WHERE id = ?').bind(wo.id).run();
  return json({ ok: true, ref: 'W' + wo.id });
}, 'public');

// Product photos only (keys "p<id>-…" of an active product shown on the shop), and only while the catalogue is on.
route('GET', '/pub/photo/:key', async ({ env, params }) => {
  const key = params.key;
  if (!/^p\d+-\d+\.jpg$/.test(key) || !(await catalogOn(env))) return new Response('Not found', { status: 404 });
  const owner = await env.DB.prepare(`SELECT p.id FROM product_photos ph JOIN products p ON p.id = ph.product_id
    WHERE ph.key = ? AND p.active = 1 AND p.public = 1`).bind(key).first();
  if (!owner) return new Response('Not found', { status: 404 });
  const obj = await env.PHOTOS.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' } });
}, 'public');

// ----- dashboard -----
route('GET', '/api/dashboard', async ({ env, user }) => {
  const owner = user.role === 'owner';
  const settings = await getSettings(env);
  const pp = `date(o.created_at, '+7 hours')`;
  const today = todayPP();
  const month = today.slice(0, 7);
  const live = `o.status NOT IN ('cancelled', 'returned')`;
  const profit = owner ? `, ROUND(COALESCE(SUM(${PROFIT_SQL}), 0), 2) AS profit` : '';
  const period = (cond) => env.DB.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(o.total), 0) AS sales ${profit}
    FROM orders o WHERE ${live} AND ${cond}`);
  const [t, m, byStatus, byChannel, unpaid, top, variants] = await Promise.all([
    period(`${pp} = ?`).bind(today).first(),
    period(`substr(${pp}, 1, 7) = ?`).bind(month).first(),
    env.DB.prepare(`SELECT status, COUNT(*) AS n FROM orders WHERE status IN ('new', 'confirmed', 'packed', 'shipped', 'delivered') GROUP BY status`).all(),
    env.DB.prepare(`SELECT o.channel, COUNT(*) AS orders, SUM(o.total) AS sales FROM orders o WHERE ${live} AND substr(${pp}, 1, 7) = ? GROUP BY o.channel ORDER BY sales DESC`).bind(month).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total - paid_amount), 0) AS amount FROM orders WHERE status IN ('shipped', 'delivered') AND paid_amount < total`).first(),
    env.DB.prepare(`SELECT v.id AS variant_id, v.sku, v.option, p.id AS product_id, p.name_km, p.name_en, SUM(oi.qty) AS qty, SUM(oi.qty * oi.unit_price) AS sales
      FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN variants v ON v.id = oi.variant_id JOIN products p ON p.id = v.product_id
      WHERE ${live} AND substr(${pp}, 1, 7) = ? GROUP BY v.id ORDER BY qty DESC LIMIT 8`).bind(month).all(),
    env.DB.prepare(VARIANT_STATS_SQL + ' WHERE v.active = 1 AND p.active = 1').all(),
  ]);
  const { results: refundDue } = await env.DB.prepare(`SELECT id, code, status, paid_amount FROM orders
    WHERE status IN ('cancelled', 'returned') AND paid_amount > 0.005 ORDER BY id DESC LIMIT 20`).all();
  const all = variants.results.map((v) => withForecast(v, settings));
  const watch = all.filter((v) => v.is_low || v.runs_out_before_eta)
    .sort((a, b) => (b.runs_out_before_eta - a.runs_out_before_eta) || (a.stock - b.stock)).slice(0, 20);
  const out = {
    today: t, month: m, month_key: month,
    open: Object.fromEntries(byStatus.results.map((r) => [r.status, r.n])),
    channels: byChannel.results, unpaid, top: top.results,
    watch: owner ? watch : watch.map(hideCost),
    incoming_units: sum(all.map((v) => v.incoming)),
    refund_due: refundDue,
  };
  if (owner) out.stock_value = r2((await env.DB.prepare('SELECT COALESCE(SUM(remaining * unit_cost), 0) AS v FROM lots WHERE remaining > 0').first()).v);
  if (owner) {
    const { results: owe } = await env.DB.prepare(`SELECT pu.id,
        (SELECT COALESCE(SUM(COALESCE(total_usd, qty * unit_cny / pu.cny_rate)), 0) FROM purchase_items WHERE purchase_id = pu.id)
        - (SELECT COALESCE(SUM(amount), 0) FROM purchase_payments WHERE purchase_id = pu.id) AS owed
      FROM purchases pu WHERE pu.status != 'cancelled'`).all();
    const due = owe.filter((x) => x.owed > 0.005);
    out.owed_suppliers = { amount: r2(sum(due.map((x) => x.owed))), batches: due.length };
  }
  return json(out);
});

// ---------- entry ----------
export default {
  // 01:00 UTC = 08:00 in Phnom Penh (wrangler.jsonc triggers.crons).
  async scheduled(event, env, ctx) {
    // Back up first; a failed backup is reported in the same Telegram chat.
    ctx.waitUntil(backupToR2(env)
      .catch((e) => (console.error('backup failed', e), tgSend(env, `⚠️ ការបម្រុងទុកទិន្នន័យប្រចាំយប់មិនបានសម្រេច · Nightly backup failed: ${e.message}`).catch(() => {})))
      .then(() => dailyDigest(env)).then((text) => tgSend(env, text)));
    ctx.waitUntil(env.DB.prepare('DELETE FROM shop_stats WHERE day < ?').bind(addDays(todayPP(), -400)).run());
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.pathname === '/robots.txt') return robotsTxt(url);
      if (url.pathname === '/sitemap.xml') return sitemapXml(env, url).catch((e) => (console.error(e), new Response('error', { status: 500 })));
      if (url.pathname === '/shop') return shopPage(req, env, url);
    }
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/photo/') && !url.pathname.startsWith('/pub/')) return env.ASSETS.fetch(req);
    try {
      const r = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!r) throw new HttpError(404, 'not_found');
      const m = url.pathname.match(r.re);
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const user = await currentUser(req, env);
      if (r.access !== 'public' && !user) throw new HttpError(401, 'login_required');
      if (r.access === 'owner' && user.role !== 'owner') throw new HttpError(403, 'owner_only');
      if (r.access.startsWith('perm:')) needPerm(user, r.access.slice(5));
      // Same-origin check on writes: the session cookie must not work from another site.
      if (req.method !== 'GET') {
        const origin = req.headers.get('origin');
        if (origin && origin !== url.origin) throw new HttpError(403, 'bad_origin');
      }
      await ensureLots(env);
      return await r.handler({ req, env, url, user, params, ctx });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.extra || {}) }, e.status);
      console.error(e);
      return json({ error: 'server_error' }, 500);
    }
  },
};
