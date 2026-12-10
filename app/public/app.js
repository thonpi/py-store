import { t, getLang, setLang, PROVINCES, DICT } from './i18n.js';

// ---------- state & helpers ----------
const S = { me: null, settings: {}, cats: [], suppliers: [], products: null };
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const owner = () => S.me?.role === 'owner';
// Staff permissions the owner switches on per person (Settings → Users). The server enforces them too.
const PERMS = ['order_price', 'order_cancel', 'preorder', 'customer_payment', 'stock_adjust', 'expense_add', 'cod_settle'];
const can = (perm) => owner() || (S.me?.perms || []).includes(perm);
const n = (x) => Number(x) || 0;
const r2 = (x) => Math.round(n(x) * 100) / 100;
const money = (x) => `<span class="money">${n(x) < 0 ? '-' : ''}$${Math.abs(n(x)).toFixed(2)}</span>`;
const moneyText = (x) => `$${n(x).toFixed(2)}`;
const khr = (x) => `${(Math.round((n(x) * n(S.settings.khr_rate || 4000)) / 100) * 100).toLocaleString('en-US')}៛`;
const pct = (x) => `${Math.round(x * 100)}%`;
const parseDate = (s) => (s ? new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z') : null);
const fmtDate = (s, time = true) => {
  const d = parseDate(s);
  if (!d) return '';
  return d.toLocaleString(getLang() === 'km' ? 'km-KH' : 'en-GB', time
    ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' });
};
const todayYMD = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const daysUntil = (ymd) => (ymd ? Math.round((Date.parse(ymd + 'T00:00:00Z') - Date.parse(todayYMD() + 'T00:00:00Z')) / 86400e3) : null);
const pname = (o) => (getLang() === 'en' && o.name_en ? o.name_en : o.name_km);
// The shop's name comes from Settings: "PY Store - ហាង ភីវ៉ាយ" → parts ["PY Store", "ហាង ភីវ៉ាយ"].
const DEFAULT_SHOP = 'PY Store - ហាង ភីវ៉ាយ';
const shopName = () => S.settings.shop_name || DEFAULT_SHOP;
const shopParts = () => shopName().split(/\s+[-–·|]\s+/);
// Placeholder for products without a photo: the first word of the name, e.g. "PY".
const shopInitials = () => shopParts()[0].split(' ')[0].slice(0, 3) || '?';
const brandHtml = (name = shopParts()[0]) => { const [first, ...rest] = name.split(' '); return `<b>${esc(first)}</b> ${esc(rest.join(' '))}`; };
const photo = (key, cls = 'thumb') => (key ? `<img class="${cls}" src="/photo/${encodeURIComponent(key)}" alt="" loading="lazy">` : `<div class="${cls}">${esc(shopInitials())}</div>`);

// Categories: the owner's own list, one level of sub-categories, archived ones kept for old products.
const catById = (id) => S.cats.find((c) => c.id == id);
const catName = (c) => (c ? (getLang() === 'en' && c.name_en ? c.name_en : c.name) : '');
const catLabel = (id) => { const c = catById(id); if (!c) return ''; const pc = c.parent_id && catById(c.parent_id); return pc ? `${catName(pc)} › ${catName(c)}` : catName(c); };
const catOrdered = (keep = (c) => c.active) => S.cats.filter((c) => !c.parent_id).flatMap((top) =>
  [top, ...S.cats.filter((c) => c.parent_id === top.id)]).filter(keep);
const catOptions = (sel, keep) => catOrdered(keep || ((c) => c.active || c.id == sel))
  .map((c) => opt(c.id, (c.parent_id ? '\u00a0\u00a0└ ' : '') + catName(c) + (c.active ? '' : ` (${t('archived')})`), sel)).join('');
// A product is "in" a category when it is mapped to it or to one of its sub-categories.
const inCat = (id, cat) => !cat || String(id) === String(cat) || String(catById(id)?.parent_id) === String(cat);
const badge = (status) => `<span class="badge ${esc(status)}">${esc(t('st_' + status))}</span>`;
const opt = (value, label, sel) => `<option value="${esc(value)}"${String(sel ?? '') === String(value) ? ' selected' : ''}>${esc(label)}</option>`;
const field = (name, label, value = '', attrs = '') => `<div><label for="f-${name}">${esc(label)}</label><input id="f-${name}" name="${name}" value="${esc(value ?? '')}" ${attrs}></div>`;
const query = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
const go = (hash) => { location.hash = hash; };

function toast(msg, bad = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.tm);
  toast.tm = setTimeout(() => (el.className = ''), 2600);
}

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) {
    if (opts.raw) {
      init.body = opts.body;
      init.headers['content-type'] = opts.type;
    } else {
      init.body = JSON.stringify(opts.body);
      init.headers['content-type'] = 'application/json';
    }
  }
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') {
    S.me = null;
    render();
  }
  if (!res.ok) {
    const err = new Error(t('err_' + data.error) || data.error || 'Error');
    err.code = data.error;
    err.data = data;
    throw err;
  }
  return data;
}

const formData = (form) => Object.fromEntries(new FormData(form).entries());

async function loadProducts(force = false) {
  if (!S.products || force) S.products = await api('/api/products');
  return S.products;
}
function allVariants() {
  return (S.products || []).flatMap((p) => p.variants.filter((v) => v.active).map((v) => ({ ...v, product: p })));
}
function searchVariants(q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  return allVariants().filter((v) =>
    [v.sku, v.option, v.product.name_km, v.product.name_en].some((x) => String(x || '').toLowerCase().includes(q))).slice(0, 10);
}

// Suggested prices from cost and the category's (or shop's) margin settings.
function suggest(cost, categoryId) {
  const c = catById(categoryId) || {};
  const pc = (c.parent_id && catById(c.parent_id)) || {};
  const m = Math.min(95, c.retail_margin_pct ?? pc.retail_margin_pct ?? S.settings.retail_margin_pct);
  const mk = c.wholesale_markup ?? pc.wholesale_markup ?? S.settings.wholesale_markup;
  return {
    retail: cost > 0 ? Math.max(0.5, Math.round((cost / (1 - m / 100)) * 2) / 2) : 0,
    wholesale: cost > 0 ? Math.round(cost * mk * 10) / 10 : 0,
  };
}
const marginOf = (price, cost) => (price > 0 ? (price - cost) / price : null);
function marginTag(price, cost) {
  const m = marginOf(price, cost);
  if (m === null || !cost) return '';
  const low = m * 100 < S.settings.min_margin_pct;
  return `<span class="badge ${m < 0 ? 'bad' : low ? 'warn' : 'ok'}">${pct(m)}</span>`;
}

// Same landed-cost formula as the server (worker/index.js computeLanded), for live preview while typing.
function computeLanded(p, items) {
  const goods = items.map((i) => n(i.qty) * n(i.unit_cny));
  const gT = goods.reduce((a, b) => a + b, 0);
  const w = items.map((i) => n(i.qty) * n(i.weight_g));
  const wT = w.reduce((a, b) => a + b, 0);
  const fee = 1 + n(p.agent_fee_pct) / 100;
  const shared = n(p.freight_usd) + n(p.other_fees_usd);
  const byW = p.alloc === 'weight' && wT > 0;
  const rate = n(p.cny_rate) || 1;
  return items.map((it, k) => {
    const dom = gT > 0 ? (n(p.domestic_ship_cny) * goods[k]) / gT : 0;
    const china = ((goods[k] + dom) * fee) / rate;
    const share = byW ? w[k] / wT : gT > 0 ? goods[k] / gT : 1 / items.length;
    const total = china + shared * share;
    return { total, unit: n(it.qty) > 0 ? total / n(it.qty) : 0 };
  });
}

// ---------- shell ----------
const NAV = [
  ['#/', 'nav_home'], ['#/orders', 'nav_orders'], ['#/products', 'nav_products'],
  ['#/purchases', 'nav_purchases', owner], ['#/money', 'nav_money', () => moneyTabs().length > 0], ['#/customers', 'nav_customers'], ['#/settings', 'nav_settings'],
];

function shell() {
  const cur = '#/' + (location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || '');
  return `
  <header class="top">
    <a class="brand" href="#/">${brandHtml()}</a>
    <div class="who">
      <span class="name">${esc(S.me.name)}${owner() ? '' : ' · ' + esc(t('role_staff'))}</span>
      <button id="lang" type="button">${getLang() === 'km' ? 'EN' : 'ខ្មែរ'}</button>
      <button id="logout" type="button">${esc(t('logout'))}</button>
    </div>
  </header>
  <div class="layout">
    <nav class="side">${NAV.filter(([, , show]) => !show || show()).map(([h, k]) =>
      `<a href="${h}" class="${cur === h || (h !== '#/' && cur.startsWith(h)) ? 'on' : ''}">${esc(t(k))}</a>`).join('')}</nav>
    <main id="view"><p class="muted">${esc(t('loading'))}</p></main>
  </div>
  ${location.hash.startsWith('#/orders/new') ? '' : `<a class="fab" href="#/orders/new">+ ${esc(t('new_order'))}</a>`}`;
}

async function render() {
  const app = $('#app');
  document.documentElement.lang = getLang();
  document.title = shopName();
  if (!S.me) return renderAuth(app);
  app.innerHTML = shell();
  $('#lang').onclick = () => { setLang(getLang() === 'km' ? 'en' : 'km'); render(); };
  $('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }); S.me = null; render(); };
  const view = $('#view');
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/';
  const match = ROUTES.find(([re]) => re.test(path));
  try {
    if (!match) throw new Error(t('err_not_found'));
    await match[1](view, ...path.match(match[0]).slice(1));
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`;
  }
  window.scrollTo(0, 0);
}

async function renderAuth(app) {
  const r = await fetch('/api/me').then((x) => x.json());
  if (r.user) { S.me = r.user; S.settings = r.settings; return boot(); }
  const setup = r.needsSetup;
  app.innerHTML = `<div class="auth"><form class="card stack" id="authf">
    <div class="brand">${brandHtml((r.settings?.shop_name || DEFAULT_SHOP).split(/\s+[-–·|]\s+/)[0])}</div>
    <div class="muted">${esc((r.settings?.shop_name || DEFAULT_SHOP).split(/\s+[-–·|]\s+/)[1] || '')}</div>
    <h1>${esc(t(setup ? 'setup_title' : 'login_title'))}</h1>
    ${setup ? `<p class="muted small">${esc(t('setup_help'))}</p>` + field('name', t('your_name'), '', 'required') : ''}
    ${field('username', t('username'), '', 'required autocomplete="username" autocapitalize="none"')}
    ${field('password', t('password'), '', `required type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" ${setup ? 'minlength="8"' : ''}`)}
    <button class="btn primary" style="width:100%">${esc(t(setup ? 'create_owner' : 'login'))}</button>
    <p class="row small"><button type="button" class="btn ghost sm" id="lang2">${getLang() === 'km' ? 'English' : 'ខ្មែរ'}</button></p>
  </form></div>`;
  $('#lang2').onclick = () => { setLang(getLang() === 'km' ? 'en' : 'km'); render(); };
  $('#authf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(setup ? '/api/setup' : '/api/login', { method: 'POST', body: formData(e.target) });
      await boot();
    } catch (err) { toast(err.message, true); }
  };
}

async function boot() {
  const r = await api('/api/me');
  S.me = r.user;
  S.settings = r.settings;
  if (S.me) {
    S.cats = await api('/api/categories');
    if (owner()) S.suppliers = await api('/api/suppliers');
  }
  render();
}

// ---------- dashboard ----------
async function viewDashboard(v) {
  const d = await api('/api/dashboard');
  const stat = (label, value, sub = '') => `<div class="card stat"><div class="label">${esc(label)}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
  const openCount = ['new', 'confirmed', 'packed', 'shipped', 'delivered'];
  v.innerHTML = `
  <div class="stack">
    <h1>${esc(t('nav_home'))}</h1>
    <div class="grid">
      ${stat(t('today_sales'), money(d.today.sales), `${d.today.orders} ${esc(t('orders_unit'))}${owner() ? ' · ' + esc(t('profit')) + ' ' + money(d.today.profit) : ''}`)}
      ${stat(t('month_sales'), money(d.month.sales), `${d.month.orders} ${esc(t('orders_unit'))}${owner() ? ' · ' + esc(t('profit')) + ' ' + money(d.month.profit) : ''}`)}
      ${stat(t('unpaid_cod'), money(d.unpaid.amount), `${d.unpaid.n} ${esc(t('orders_unit'))}`)}
      ${owner() ? stat(t('stock_value'), money(d.stock_value), esc(t('at_cost'))) : ''}
      ${stat(t('incoming_units'), `<span class="num">${d.incoming_units}</span>`, `<a href="#/purchases">${esc(t('see_pipeline'))}</a>`)}
    </div>
    ${d.refund_due?.length ? `<div class="card"><h2>${esc(t('refund_due_title'))}</h2><p class="hint">${esc(t('refund_due_help'))}</p>
      <table>${d.refund_due.map((o) => `<tr class="link" data-href="#/orders/${o.id}"><td class="num"><b>${esc(o.code)}</b></td><td>${badge(o.status)}</td><td class="num">${money(o.paid_amount)}</td></tr>`).join('')}</table></div>` : ''}
    <div class="card">
      <h2>${esc(t('open_orders'))}</h2>
      <div class="chips">${openCount.map((s) => `<a class="chip" href="#/orders?status=${s}">${esc(t('st_' + s))}<span class="n num">${d.open[s] || 0}</span></a>`).join('')}</div>
    </div>
    <div class="card">
      <h2>${esc(t('stock_watch'))}</h2>
      ${d.watch.length ? `<div class="table-wrap"><table>
        <tr><th>${esc(t('product'))}</th><th class="num">${esc(t('on_hand'))}</th><th class="num">${esc(t('incoming'))}</th><th>${esc(t('eta'))}</th><th class="num">${esc(t('sold_30'))}</th><th>${esc(t('status'))}</th>${owner() ? '<th></th>' : ''}</tr>
        ${d.watch.map((w) => `<tr class="link" data-href="#/products/${w.product_id}">
          <td>${esc(pname(w))}<div class="hint">${esc(w.sku)} ${esc(w.option || '')}</div></td>
          <td class="num">${w.stock}</td><td class="num">${w.incoming || '–'}</td>
          <td class="small">${w.next_eta ? esc(etaText(w.next_eta)) : '–'}</td>
          <td class="num">${w.sold_30}</td>
          <td>${forecastTag(w)}</td>
          ${owner() ? `<td><a class="btn sm" href="#/purchases/new?variant=${w.id}" onclick="event.stopPropagation()">${esc(t('reorder'))}</a></td>` : ''}
        </tr>`).join('')}</table></div>` : `<p class="muted">${esc(t('stock_all_good'))}</p>`}
    </div>
    <div class="grid2">
      <div class="card"><h2>${esc(t('top_products'))}</h2>
        ${d.top.length ? `<table>${d.top.map((x) => `<tr class="link" data-href="#/products/${x.product_id}"><td>${esc(pname(x))} <span class="hint">${esc(x.option || '')}</span></td><td class="num">${x.qty}</td><td class="num">${money(x.sales)}</td></tr>`).join('')}</table>` : `<p class="muted">${esc(t('no_data'))}</p>`}
      </div>
      <div class="card"><h2>${esc(t('by_channel'))}</h2>
        ${d.channels.length ? `<table>${d.channels.map((c) => `<tr><td>${esc(t('ch_' + c.channel))}</td><td class="num">${c.orders}</td><td class="num">${money(c.sales)}</td></tr>`).join('')}</table>` : `<p class="muted">${esc(t('no_data'))}</p>`}
      </div>
    </div>
  </div>`;
  bindRowLinks(v);
}

function bindRowLinks(root) {
  $$('[data-href]', root).forEach((el) => (el.onclick = () => go(el.dataset.href)));
}

function etaText(eta) {
  const d = daysUntil(eta);
  if (d === null) return '';
  if (d < 0) return `${eta} · ${t('overdue')} ${-d}${t('days_short')}`;
  if (d === 0) return `${eta} · ${t('today')}`;
  return `${eta} · ${t('in_days').replace('{n}', d)}`;
}

function forecastTag(v) {
  if (v.runs_out_before_eta) return `<span class="badge bad">${esc(t('runs_out_before_eta').replace('{d}', v.runout_date))}</span>`;
  if (v.stock <= 0) return `<span class="badge bad">${esc(t('out_of_stock'))}</span>`;
  if (v.is_low) return `<span class="badge warn">${esc(t('low_stock'))}</span>`;
  if (v.days_left != null) return `<span class="badge ok">${esc(t('days_left').replace('{n}', v.days_left))}</span>`;
  return '';
}

// ---------- orders ----------
const ORDER_FLOW = ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'paid'];
const EDITABLE_ORDER = ['new', 'confirmed', 'packed'];
const CHANNELS = ['facebook', 'tiktok', 'khmer24', 'telegram', 'walkin', 'other'];
const COURIERS = ['អ្នកដឹកផ្ទាល់ / Own rider', 'J&T Express', 'VET Express', 'Capitol Express', 'Grab', 'Nham24'];

async function viewOrders(v) {
  const q = query();
  const status = q.status || 'open';
  const list = await api(`/api/orders?status=${encodeURIComponent(status === 'all' ? '' : status)}&q=${encodeURIComponent(q.q || '')}`);
  const tabs = ['open', ...ORDER_FLOW, 'cancelled', 'returned', 'all'];
  v.innerHTML = `
  <div class="stack">
    <div class="spread"><h1>${esc(t('nav_orders'))}</h1><div class="row"><a class="btn" href="#/labels?status=${['new', 'confirmed', 'packed'].includes(status) ? status : 'packed'}">${esc(t('labels'))}</a><a class="btn primary" href="#/orders/new">+ ${esc(t('new_order'))}</a></div></div>
    <form id="qf" class="row"><input name="q" class="grow" placeholder="${esc(t('search_orders'))}" value="${esc(q.q || '')}" style="max-width:420px"><button class="btn">${esc(t('search'))}</button></form>
    <div class="chips">${tabs.map((s) => `<a class="chip ${s === status ? 'on' : ''}" href="#/orders?status=${s}">${esc(s === 'open' ? t('open') : s === 'all' ? t('all') : t('st_' + s))}</a>`).join('')}</div>
    <div class="card" style="padding:0">
      ${list.length ? `<div class="table-wrap"><table>
        <tr><th>${esc(t('order'))}</th><th>${esc(t('customer'))}</th><th>${esc(t('status'))}</th><th class="num">${esc(t('total'))}</th>${owner() ? `<th class="num">${esc(t('profit'))}</th>` : ''}<th>${esc(t('date'))}</th></tr>
        ${list.map((o) => `<tr class="link" data-href="#/orders/${o.id}">
          <td><b class="num">${esc(o.code)}</b><div class="hint">${esc(t('ch_' + o.channel))} · ${o.units || 0} ${esc(t('pcs'))}</div></td>
          <td>${esc(o.customer_name || '')}<div class="hint num">${esc(o.phone || '')}</div></td>
          <td>${badge(o.status)}${o.paid_amount < o.total && !['cancelled', 'returned'].includes(o.status) ? `<div class="hint">${esc(t('pay_' + o.payment_method))}</div>` : ''}</td>
          <td class="num">${money(o.total)}</td>
          ${owner() ? `<td class="num">${money(o.profit)}</td>` : ''}
          <td class="small muted">${esc(fmtDate(o.created_at))}</td></tr>`).join('')}
      </table></div>` : `<p class="muted" style="padding:1rem">${esc(t('no_orders'))}</p>`}
    </div>
  </div>`;
  $('#qf').onsubmit = (e) => { e.preventDefault(); go(`#/orders?status=${status}&q=${encodeURIComponent(e.target.q.value)}`); };
  bindRowLinks(v);
}

// Item lines with product search, shared by New order and Edit items.
// lines: [{ v: variant (with .product), qty, price, had? }]. Expects #ps, #pr and #lines in the page.
function lineEditor({ lines, getTier, onChange }) {
  const priceFor = (vr) => (getTier() === 'wholesale' && vr.wholesale_price > 0 ? vr.wholesale_price : vr.retail_price);
  function draw() {
    const tier = getTier();
    $('#lines').innerHTML = lines.length ? `<tr><th>${esc(t('product'))}</th><th class="num">${esc(t('qty'))}</th><th class="num">${esc(t('price'))}</th><th class="num">${esc(t('line_total'))}</th><th></th></tr>` +
      lines.map((l, i) => `<tr>
        <td>${esc(pname(l.v.product))} <span class="hint">${esc(l.v.option || '')} · ${esc(l.v.sku)}</span>
          <div class="hint ${l.qty > l.v.stock + (l.had || 0) ? 'bad' : ''}">${esc(t('in_stock'))}: ${l.v.stock}${l.had ? ` (+${l.had} ${esc(t('on_this_order'))})` : ''}${l.v.incoming ? ` · ${esc(t('incoming'))} ${l.v.incoming}${l.v.next_eta ? ' (' + esc(l.v.next_eta) + ')' : ''}` : ''}</div>
          ${tier === 'wholesale' && l.qty < S.settings.wholesale_min_qty ? `<div class="hint warn">${esc(t('below_wholesale_min').replace('{n}', S.settings.wholesale_min_qty))}</div>` : ''}</td>
        <td class="num"><input type="number" min="1" step="1" inputmode="numeric" value="${l.qty}" data-i="${i}" data-k="qty" style="width:70px"></td>
        <td class="num"><input type="number" min="0" step="0.01" inputmode="decimal" value="${l.price}" data-i="${i}" data-k="price" style="width:90px"${can('order_price') ? '' : ' readonly title="' + esc(t('perm_order_price')) + '"'}></td>
        <td class="num">${money(l.qty * l.price)}</td>
        <td><button type="button" class="btn ghost sm" data-del="${i}" aria-label="${esc(t('remove'))}">✕</button></td></tr>`).join('')
      : `<tr><td class="muted">${esc(t('no_items_yet'))}</td></tr>`;
    $$('#lines input').forEach((inp) => (inp.onchange = () => {
      const l = lines[inp.dataset.i];
      l[inp.dataset.k] = inp.dataset.k === 'qty' ? Math.max(1, parseInt(inp.value) || 1) : r2(inp.value);
      draw();
    }));
    $$('#lines [data-del]').forEach((b) => (b.onclick = () => { lines.splice(b.dataset.del, 1); draw(); }));
    if (onChange) onChange();
  }
  const ps = $('#ps'), pr = $('#pr');
  ps.oninput = () => {
    const res = searchVariants(ps.value);
    pr.hidden = !res.length;
    pr.innerHTML = res.map((vr) => `<button type="button" data-id="${vr.id}">${photo(vr.product.photo_key)}<span class="grow">${esc(pname(vr.product))} <span class="hint">${esc(vr.option || '')} · ${esc(vr.sku)}</span>
      <div class="hint">${esc(t('in_stock'))}: <b>${vr.stock}</b>${vr.incoming ? ` · +${vr.incoming} ${vr.next_eta ? esc(vr.next_eta) : ''}` : ''}</div></span>${money(priceFor(vr))}</button>`).join('');
    $$('button', pr).forEach((b) => (b.onclick = () => {
      const vr = allVariants().find((x) => x.id == b.dataset.id);
      const ex = lines.find((l) => l.v.id === vr.id);
      if (ex) ex.qty += 1; else lines.push({ v: vr, qty: 1, price: priceFor(vr) });
      ps.value = ''; pr.hidden = true; draw(); ps.focus();
    }));
  };
  ps.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('button', pr)?.click(); } };
  return { draw, repriceAll: () => { lines.forEach((l) => (l.price = priceFor(l.v))); draw(); } };
}

// Sends the order; when the server refuses for a reason the user may override (short stock → pre-order,
// over a shop's credit limit → owner only), asks and resends with that flag. Returns null if the user declines.
async function withOverrides(send) {
  const flags = {};
  for (let i = 0; i < 3; i++) {
    try {
      return await send(flags);
    } catch (err) {
      if (err.code === 'not_enough_stock') {
        const names = err.data.short.map((s) => {
          const vr = allVariants().find((x) => x.id === s.variant_id);
          return `• ${vr ? pname(vr.product) + ' ' + (vr.option || '') : s.variant_id}: ${t('in_stock')} ${s.stock}, ${t('need')} ${s.need}`;
        }).join('\n');
        if (!err.data.can_override) throw new Error(`${t('err_not_enough_stock')} ${t('ask_owner')}\n${names}`);
        if (!confirm(`${t('not_enough_confirm')}\n\n${names}`)) return null;
        flags.allow_preorder = true;
      } else if (err.code === 'over_credit_limit') {
        const d = err.data;
        const msg = t('over_credit_msg').replace('{owed}', moneyText(d.owed)).replace('{after}', moneyText(d.after)).replace('{limit}', moneyText(d.limit));
        if (!d.can_override) throw new Error(msg + ' ' + t('over_credit_staff'));
        if (!confirm(msg + '\n\n' + t('over_credit_confirm'))) return null;
        flags.allow_over_credit = true;
      } else throw err;
    }
  }
  return null;
}

async function viewOrderItems(v, id) {
  const [o] = await Promise.all([api('/api/orders/' + id), loadProducts(true)]);
  if (!EDITABLE_ORDER.includes(o.status)) { go('#/orders/' + id); return; }
  // Units already on this order count as available to it ("had").
  const lines = o.items.map((i) => {
    const vr = allVariants().find((x) => x.id === i.variant_id)
      || { id: i.variant_id, sku: i.sku, option: i.option, stock: 0, product: { name_km: i.name_km, name_en: i.name_en } };
    return { v: vr, qty: i.qty, price: i.unit_price, had: i.qty };
  });
  v.innerHTML = `<form id="oif" class="stack" autocomplete="off">
    <h1>${esc(t('edit_items'))} · <span class="num">${esc(o.code)}</span></h1>
    <div class="card">
      <div class="search"><input id="ps" placeholder="${esc(t('search_product'))}"><div class="results" id="pr" hidden></div></div>
      <div class="table-wrap"><table id="lines"></table></div>
      <div class="totals" id="tot" style="margin-top:1rem"></div>
    </div>
    <div class="row"><button class="btn primary" id="save">${esc(t('save'))}</button><a class="btn ghost" href="#/orders/${o.id}">${esc(t('cancel'))}</a></div>
  </form>`;
  const ed = lineEditor({ lines, getTier: () => o.tier, onChange: () => {
    const sub = lines.reduce((s, l) => s + l.qty * l.price, 0);
    const total = sub - o.discount + o.delivery_fee;
    $('#tot').innerHTML = `<div><span>${esc(t('subtotal'))}</span>${money(sub)}</div>
      ${o.discount ? `<div><span>${esc(t('discount'))}</span>${money(-o.discount)}</div>` : ''}
      <div><span>${esc(t('delivery_fee'))}</span>${money(o.delivery_fee)}</div>
      <div class="big"><span>${esc(t('total'))}</span><span>${money(total)}</span></div>
      <div class="muted"><span>${esc(t('was'))}</span><span>${money(o.total)}</span></div>`;
  } });
  $('#oif').onsubmit = async (e) => {
    e.preventDefault();
    if (!lines.length) return toast(t('err_no_items'), true);
    const items = lines.map((l) => ({ variant_id: l.v.id, qty: l.qty, unit_price: l.price }));
    $('#save').disabled = true;
    try {
      const r = await withOverrides((flags) => api(`/api/orders/${id}/items`, { method: 'PUT', body: { items, ...flags } }));
      if (!r) return;
      toast(t('saved'));
      go('#/orders/' + id);
    } catch (err) { toast(err.message, true); } finally { $('#save') && ($('#save').disabled = false); }
  };
  ed.draw();
}

async function viewOrderNew(v) {
  await loadProducts(true);
  const lines = [];
  let tier = 'retail';
  v.innerHTML = `
  <form id="of" class="stack" autocomplete="off">
    <h1>${esc(t('new_order'))}</h1>
    <div class="card"><h2>${esc(t('customer'))}</h2>
      <div class="fields">
        ${field('phone', t('phone'), '', 'required inputmode="tel" placeholder="012 345 678"')}
        ${field('name', t('name'))}
        <div><label>${esc(t('province'))}</label><select name="province"><option value="">–</option>${PROVINCES.map((p) => opt(p, p)).join('')}</select></div>
        <div><label>${esc(t('channel'))}</label><select name="channel">${CHANNELS.map((c) => opt(c, t('ch_' + c), 'facebook')).join('')}</select></div>
        <div class="wide"><label>${esc(t('address'))}</label><input name="address"></div>
      </div>
      <p id="custinfo" class="hint"></p>
    </div>
    <div class="card"><div class="spread"><h2>${esc(t('items'))}</h2>
      <div class="chips"><span class="chip on" data-tier="retail">${esc(t('tier_retail'))}</span><span class="chip" data-tier="wholesale">${esc(t('tier_wholesale'))}</span></div></div>
      <div class="search"><input id="ps" placeholder="${esc(t('search_product'))}"><div class="results" id="pr" hidden></div></div>
      <div class="table-wrap"><table id="lines"></table></div>
    </div>
    <div class="card"><h2>${esc(t('delivery_payment'))}</h2>
      <div class="fields">
        ${field('delivery_fee', t('delivery_fee'), '0', 'type="number" step="0.01" min="0" inputmode="decimal"')}
        ${field('delivery_cost', t('delivery_cost'), '0', 'type="number" step="0.01" min="0" inputmode="decimal"')}
        ${can('order_price') ? field('discount', t('discount'), '0', 'type="number" step="0.01" min="0" inputmode="decimal"') : ''}
        <div><label>${esc(t('courier'))}</label><input name="courier" list="couriers"><datalist id="couriers">${COURIERS.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
        <div><label>${esc(t('payment'))}</label><select name="payment_method">${['cod', 'aba', 'cash'].map((m) => opt(m, t('pay_' + m), 'cod')).join('')}</select></div>
        ${field('paid_amount', t('paid_now'), '0', 'type="number" step="0.01" min="0" inputmode="decimal"')}
        <div class="wide"><label>${esc(t('note'))}</label><input name="note"></div>
      </div>
      <div class="totals" id="tot" style="margin-top:1rem"></div>
    </div>
    <div class="row"><button class="btn primary" id="save">${esc(t('save_order'))}</button><a class="btn ghost" href="#/orders">${esc(t('cancel'))}</a></div>
  </form>`;
  const f = $('#of');

  const ed = lineEditor({ lines, getTier: () => tier, onChange: drawTotals });
  function drawTotals() {
    const sub = lines.reduce((s, l) => s + l.qty * l.price, 0);
    const disc = n(f.discount?.value);
    const total = sub - disc + n(f.delivery_fee.value);
    $('#tot').innerHTML = `<div><span>${esc(t('subtotal'))}</span>${money(sub)}</div>
      ${disc ? `<div><span>${esc(t('discount'))}</span>${money(-disc)}</div>` : ''}
      <div><span>${esc(t('delivery_fee'))}</span>${money(f.delivery_fee.value)}</div>
      <div class="big"><span>${esc(t('total'))}</span><span>${money(total)}</span></div>
      <div class="muted"><span></span><span>${khr(total)}</span></div>`;
  }
  ['discount', 'delivery_fee'].forEach((k) => f[k] && (f[k].oninput = drawTotals));

  $$('[data-tier]').forEach((c) => (c.onclick = () => {
    tier = c.dataset.tier;
    $$('[data-tier]').forEach((x) => x.classList.toggle('on', x === c));
    ed.repriceAll();
  }));

  // Returning customers: fill in their details from the phone number.
  f.phone.oninput = async () => {
    const p = f.phone.value.replace(/\D/g, '');
    if (p.length < 9) return ($('#custinfo').textContent = '');
    const c = await api('/api/customers/lookup?phone=' + encodeURIComponent(f.phone.value)).catch(() => null);
    if (!c) return ($('#custinfo').textContent = t('new_customer'));
    $('#custinfo').innerHTML = `${esc(t('returning_customer'))}: <a href="#/customers/${c.id}">${esc(c.name || c.phone)}</a>${c.type === 'wholesale' ? ' · ' + esc(t('tier_wholesale')) : ''}`;
    if (!f.name.value) f.name.value = c.name || '';
    if (!f.address.value) f.address.value = c.address || '';
    if (!f.province.value && c.province) f.province.value = c.province;
    if (c.type === 'wholesale') $('[data-tier="wholesale"]').click();
  };

  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!lines.length) return toast(t('err_no_items'), true);
    const d = formData(f);
    const body = {
      customer: { phone: d.phone, name: d.name }, province: d.province, address: d.address, channel: d.channel, tier,
      items: lines.map((l) => ({ variant_id: l.v.id, qty: l.qty, unit_price: l.price })),
      discount: d.discount || 0, delivery_fee: d.delivery_fee, delivery_cost: d.delivery_cost, courier: d.courier,
      payment_method: d.payment_method, paid_amount: d.paid_amount, note: d.note,
    };
    $('#save').disabled = true;
    try {
      const r = await withOverrides((flags) => api('/api/orders', { method: 'POST', body: { ...body, ...flags } }));
      if (!r) return;
      toast(t('saved') + ' ' + r.code);
      go('#/orders/' + r.id);
    } catch (err) { toast(err.message, true); } finally { $('#save') && ($('#save').disabled = false); }
  };
  ed.draw();
  f.phone.focus();
}

function refundDialog(o) {
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form method="dialog" class="stack" id="rf">
    <h2>${esc(t('refund'))}: <span class="num">${esc(o.code)}</span></h2>
    <p class="small">${esc(t('refund_help'))}</p>
    ${field('amount', t('amount_usd'), o.paid_amount.toFixed(2), `type="number" step="0.01" min="0.01" max="${o.paid_amount}" required inputmode="decimal"`)}
    <div><label>${esc(t('refunded_from'))}</label><select name="method">${opt('aba', t('pay_aba'), o.payment_method)}${opt('cash', t('pay_cash'), o.payment_method)}</select></div>
    ${field('refunded_at', t('date'), todayYMD(), 'type="date" required')}
    <div class="row"><button class="btn primary" value="ok">${esc(t('record_refund'))}</button><button class="btn ghost" value="cancel" formnovalidate>${esc(t('not_now'))}</button></div>
  </form>`;
  document.body.append(dlg);
  dlg.onclose = async () => {
    const d = formData($('#rf', dlg));
    const ok = dlg.returnValue === 'ok';
    dlg.remove();
    if (!ok) return;
    try { await api(`/api/orders/${o.id}/refund`, { method: 'POST', body: d }); toast(t('saved')); render(); } catch (err) { toast(err.message, true); }
  };
  dlg.showModal();
}

function customerMessage(o) {
  const lines = o.items.map((i) => `- ${i.name_km}${i.option ? ' (' + i.option + ')' : ''} x${i.qty} = ${moneyText(i.qty * i.unit_price)}`);
  return [
    `សួស្តី ${o.customer?.name || ''} 🙏`,
    `ការកម្ម៉ង់លេខ ${o.code}`,
    ...lines,
    o.discount ? `បញ្ចុះតម្លៃ: -${moneyText(o.discount)}` : null,
    `សេវាដឹក: ${moneyText(o.delivery_fee)}`,
    `សរុប: ${moneyText(o.total)} (${khr(o.total)})`,
    o.paid_amount > 0 ? `បានបង់: ${moneyText(o.paid_amount)} · នៅសល់: ${moneyText(Math.max(0, o.total - o.paid_amount))}` : null,
    o.address || o.province ? `អាសយដ្ឋាន: ${[o.address, o.province].filter(Boolean).join(', ')}` : null,
    o.tracking ? `លេខតាមដាន: ${o.courier || ''} ${o.tracking}` : null,
    `អរគុណច្រើនដែលបានគាំទ្រ ${shopName()} ❤️`,
  ].filter(Boolean).join('\n');
}

async function viewOrder(v, id) {
  const o = await api('/api/orders/' + id);
  const closed = ['cancelled', 'returned'].includes(o.status);
  const idx = ORDER_FLOW.indexOf(o.status);
  const next = !closed && idx >= 0 && idx < ORDER_FLOW.length - 1 ? ORDER_FLOW[idx + 1] : null;
  const balance = Math.max(0, o.total - o.paid_amount);
  v.innerHTML = `
  <div class="stack">
    <div class="spread">
      <div><h1 class="num">${esc(o.code)} ${badge(o.status)}</h1>
        <div class="muted small">${esc(t('ch_' + o.channel))} · ${esc(t('tier_' + o.tier))} · ${esc(fmtDate(o.created_at))} · ${esc(o.created_by_name || '')}</div></div>
      <div class="row noprint">
        <a class="btn" href="#/orders/${o.id}/invoice">${esc(t(o.total - o.paid_amount <= 0.005 ? 'doc_receipt' : 'doc_invoice'))}</a>
        <button class="btn" id="copy">${esc(t('copy_message'))}</button>
        ${next ? `<button class="btn primary" id="next">${esc(t('mark_as'))} ${esc(t('st_' + next))}</button>` : ''}
      </div>
    </div>
    ${!closed ? `<div class="steps">${ORDER_FLOW.map((s, i) => `<span class="${i < idx ? 'done' : i === idx ? 'cur' : ''}">${esc(t('st_' + s))}</span>`).join('')}</div>` : ''}
    <div class="grid2">
      <div class="card">
        <h2>${esc(t('customer'))}</h2>
        ${o.customer ? `<p><a href="#/customers/${o.customer.id}"><b>${esc(o.customer.name || '–')}</b></a><br>
          <a class="num" href="tel:${esc(o.customer.phone)}">${esc(o.customer.phone)}</a><br>
          <span class="muted">${esc([o.address, o.province].filter(Boolean).join(', '))}</span></p>` : ''}
        ${o.note ? `<p class="alert">${esc(o.note)}</p>` : ''}
      </div>
      <div class="card">
        <div class="spread"><h2>${esc(t('items'))}</h2>${EDITABLE_ORDER.includes(o.status) ? `<a class="btn sm noprint" href="#/orders/${o.id}/items">${esc(t('edit_items'))}</a>` : ''}</div>
        <table>${o.items.map((i) => `<tr><td>${photo(i.photo_key)}</td><td><a href="#/products/${i.product_id}">${esc(pname(i))}</a><div class="hint">${esc(i.option || '')} · ${esc(i.sku)}</div></td>
          <td class="num">${i.qty} × ${money(i.unit_price)}</td><td class="num">${money(i.qty * i.unit_price)}</td></tr>`).join('')}</table>
        <div class="totals" style="margin-top:.75rem">
          <div><span>${esc(t('subtotal'))}</span>${money(o.subtotal)}</div>
          ${o.discount ? `<div><span>${esc(t('discount'))}</span>${money(-o.discount)}</div>` : ''}
          <div><span>${esc(t('delivery_fee'))}</span>${money(o.delivery_fee)}</div>
          <div class="big"><span>${esc(t('total'))}</span>${money(o.total)}</div>
          <div><span>${esc(t('paid'))} (${esc(t('pay_' + o.payment_method))})</span>${money(o.paid_amount)}</div>
          ${balance > 0 && !closed ? `<div><b>${esc(t('balance_due'))}</b><b>${money(balance)}</b></div>` : ''}
          ${closed && o.paid_amount > 0.005 ? `<div class="alert" style="display:block;margin-top:.5rem">${esc(t('refund_due_msg'))} <b>${money(o.paid_amount)}</b>
            ${can('order_cancel') ? `<div style="margin-top:.4rem"><button type="button" class="btn sm dark noprint" id="refund">${esc(t('refund'))}</button></div>` : ''}</div>` : ''}
          ${owner() ? `<div class="muted"><span>${esc(t('delivery_cost'))}</span>${money(o.delivery_cost)}</div><div><b>${esc(t('profit'))}</b><b>${money(o.profit)}</b></div>` : ''}
        </div>
      </div>
    </div>
    ${o.payments && o.payments.length ? `<div class="card"><h2>${esc(t('payments'))}</h2><table>${o.payments.map((p) => `<tr>
      <td class="small">${esc(p.received_at)}</td><td>${esc(t('pay_' + p.method))}${p.settlement_id ? ` <span class="hint">COD-${p.settlement_id}</span>` : ''}${p.note && !p.settlement_id ? ` <span class="hint">${esc(t('pn_' + p.note) || p.note)}</span>` : ''}</td>
      <td class="small muted">${esc(p.user_name || '')}</td><td class="num">${money(p.amount)}</td></tr>`).join('')}</table></div>` : ''}
    <form class="card noprint" id="ef">
      <h2>${esc(t('delivery_payment'))}</h2>
      <div class="fields">
        <div><label>${esc(t('courier'))}</label><input name="courier" list="couriers" value="${esc(o.courier || '')}"><datalist id="couriers">${COURIERS.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
        ${field('tracking', t('tracking'), o.tracking)}
        <div><label>${esc(t('payment'))}</label><select name="payment_method">${['cod', 'aba', 'cash'].map((m) => opt(m, t('pay_' + m), o.payment_method)).join('')}</select></div>
        ${field('paid_amount', t('paid'), o.paid_amount, 'type="number" step="0.01" min="0" inputmode="decimal"')}
        ${field('delivery_fee', t('delivery_fee'), o.delivery_fee, 'type="number" step="0.01" min="0" inputmode="decimal"')}
        ${can('order_price') ? field('discount', t('discount'), o.discount, 'type="number" step="0.01" min="0" inputmode="decimal"') : ''}
        ${owner() ? field('delivery_cost', t('delivery_cost'), o.delivery_cost, 'type="number" step="0.01" min="0" inputmode="decimal"') : ''}
        <div><label>${esc(t('province'))}</label><select name="province"><option value="">–</option>${PROVINCES.map((p) => opt(p, p, o.province)).join('')}</select></div>
        <div class="wide"><label>${esc(t('address'))}</label><input name="address" value="${esc(o.address || '')}"></div>
        <div class="wide"><label>${esc(t('note'))}</label><input name="note" value="${esc(o.note || '')}"></div>
      </div>
      <div class="row" style="margin-top:1rem"><button class="btn dark">${esc(t('save'))}</button>
        <span class="grow"></span>
        ${!closed && can('order_cancel') ? `<button type="button" class="btn danger sm" data-st="cancelled">${esc(t('cancel_order'))}</button>` : ''}
        ${!closed && can('order_cancel') && ['shipped', 'delivered', 'paid'].includes(o.status) ? `<button type="button" class="btn danger sm" data-st="returned">${esc(t('mark_returned'))}</button>` : ''}
      </div>
    </form>
    <div class="card"><h2>${esc(t('history'))}</h2><ul class="timeline">${o.events.map((e) => `<li>${badge(e.status)} ${esc(fmtDate(e.created_at))} · ${esc(e.user_name || '')}${e.note ? ' · ' + esc(t('ev_' + e.note) || e.note) : ''}</li>`).join('')}</ul></div>
  </div>`;
  const setStatus = async (status) => {
    try {
      await api('/api/orders/' + id, { method: 'PATCH', body: { status } });
      toast(t('saved'));
      // A paid order that is cancelled or returned: offer to record the refund straight away.
      if (['cancelled', 'returned'].includes(status) && o.paid_amount > 0.005) S.askRefund = o.id;
      render();
    } catch (e) { toast(e.message, true); }
  };
  if ($('#refund')) $('#refund').onclick = () => refundDialog(o);
  if (S.askRefund === o.id) { S.askRefund = null; if (closed && o.paid_amount > 0.005 && can('order_cancel')) refundDialog(o); }
  if (next) $('#next').onclick = () => setStatus(next);
  $$('[data-st]').forEach((b) => (b.onclick = () => confirm(t(b.dataset.st === 'cancelled' ? 'confirm_cancel' : 'confirm_return')) && setStatus(b.dataset.st)));
  $('#copy').onclick = async () => {
    const text = customerMessage(o);
    try { await navigator.clipboard.writeText(text); toast(t('copied')); } catch { prompt(t('copy_message'), text); }
  };
  $('#ef').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/orders/' + id, { method: 'PATCH', body: formData(e.target) }); toast(t('saved')); render(); } catch (err) { toast(err.message, true); }
  };
}

// ---------- products ----------
async function viewProducts(v) {
  const q = query();
  const products = await loadProducts(true);
  const filter = q.f || 'all';
  const cat = q.cat || '';
  const text = (q.q || '').toLowerCase();
  const list = products.filter((p) => {
    if (!inCat(p.category_id, cat)) return false;
    if (text && ![p.name_km, p.name_en, ...p.variants.map((x) => x.sku + ' ' + (x.option || ''))].some((s) => String(s || '').toLowerCase().includes(text))) return false;
    if (filter === 'low') return p.variants.some((x) => x.is_low);
    if (filter === 'incoming') return p.variants.some((x) => x.incoming > 0);
    if (filter === 'risk') return p.variants.some((x) => x.runs_out_before_eta);
    return true;
  });
  const sumBy = (p, k) => p.variants.reduce((s, x) => s + n(x[k]), 0);
  const href = (o) => '#/products?' + new URLSearchParams({ f: filter, cat, q: q.q || '', ...o });
  v.innerHTML = `
  <div class="stack">
    <div class="spread"><h1>${esc(t('nav_products'))} <span class="muted small">${products.length}</span></h1><div class="row"><a class="btn" href="#/pricelist">${esc(t('price_list'))}</a>${owner() ? `<a class="btn primary" href="#/products/new">+ ${esc(t('new_product'))}</a>` : ''}</div></div>
    <form id="qf" class="row"><input name="q" class="grow" style="max-width:360px" placeholder="${esc(t('search_product'))}" value="${esc(q.q || '')}">
      <select name="cat" style="width:auto"><option value="">${esc(t('all_categories'))}</option>${catOptions(cat, (c) => c.active || String(c.id) === cat)}</select>
      <button class="btn">${esc(t('search'))}</button></form>
    <div class="chips">${[['all', 'all'], ['low', 'low_stock'], ['incoming', 'incoming'], ['risk', 'risk_filter']].map(([k, l]) =>
      `<a class="chip ${filter === k ? 'on' : ''}" href="${href({ f: k })}">${esc(t(l))}</a>`).join('')}</div>
    <div class="card" style="padding:0">
      ${list.length ? list.map((p) => {
        const stock = sumBy(p, 'stock'), inc = sumBy(p, 'incoming');
        const prices = p.variants.map((x) => x.retail_price).filter(Boolean);
        const eta = p.variants.map((x) => x.next_eta).filter(Boolean).sort()[0];
        const risk = p.variants.some((x) => x.runs_out_before_eta), low = p.variants.some((x) => x.is_low);
        return `<a class="list-item" href="#/products/${p.id}">${photo(p.photo_key)}
          <div class="grow"><b>${esc(pname(p))}</b> ${p.category_id ? `<span class="hint">${esc(catLabel(p.category_id))}</span>` : ''}
            <div class="small muted">${p.variants.length} ${esc(t('variants_unit'))} · ${prices.length ? money(Math.min(...prices)) + (Math.max(...prices) > Math.min(...prices) ? '–' + money(Math.max(...prices)) : '') : '–'}</div>
            <div class="small">${esc(t('on_hand'))} <b class="num">${stock}</b>${inc ? ` · <span style="color:#126B45">+${inc} ${esc(t('incoming'))}${eta ? ' · ' + esc(eta) : ''}</span>` : ''}
              ${risk ? `<span class="badge bad">${esc(t('risk_filter'))}</span>` : low ? `<span class="badge warn">${esc(t('low_stock'))}</span>` : ''}</div>
          </div></a>`;
      }).join('') : `<p class="muted" style="padding:1rem">${esc(t(products.length ? 'no_match' : 'no_products'))}</p>`}
    </div>
  </div>`;
  $('#qf').onsubmit = (e) => { e.preventDefault(); go(href({ q: e.target.q.value, cat: e.target.cat.value })); };
}

function variantRow(x = {}, catId) {
  const s = suggest(n(x.cost), catId);
  return `<tr data-vid="${x.id || ''}">
    <td><input name="sku" value="${esc(x.sku || '')}" placeholder="${esc(t('auto'))}" style="width:120px"></td>
    <td><input name="option" value="${esc(x.option || '')}" placeholder="${esc(t('option_ph'))}" style="width:130px"></td>
    <td><input name="weight_g" type="number" min="0" step="1" value="${esc(x.weight_g ?? '')}" style="width:80px"></td>
    <td><input name="cost" type="number" min="0" step="0.01" value="${x.cost ? r2(x.cost) : ''}" style="width:85px"></td>
    <td><input name="retail_price" type="number" min="0" step="0.05" value="${esc(x.retail_price || '')}" style="width:85px">
      <div class="hint">${x.cost ? `${marginTag(n(x.retail_price), n(x.cost))} ${esc(t('suggest'))} <a href="#" data-sug="${s.retail}|${s.wholesale}">${moneyText(s.retail)}</a>` : ''}</div></td>
    <td><input name="wholesale_price" type="number" min="0" step="0.05" value="${esc(x.wholesale_price || '')}" style="width:85px">
      <div class="hint">${x.cost ? moneyText(s.wholesale) : ''}</div></td>
    <td><input name="low_stock" type="number" min="0" step="1" value="${esc(x.low_stock ?? '')}" placeholder="${S.settings.low_stock}" style="width:65px"></td>
    <td><input name="active" type="checkbox" ${x.active === 0 ? '' : 'checked'}></td>
  </tr>`;
}

async function viewProduct(v, id) {
  const isNew = id === 'new';
  const p = isNew ? { variants: [] } : await api('/api/products/' + id);
  const edit = owner();
  const head = `<div class="spread"><h1>${isNew ? esc(t('new_product')) : esc(pname(p))}</h1>
    <div class="row">${!isNew ? `<button class="btn" id="post">${esc(t('copy_post'))}</button>${p.photo_key ? `<a class="btn" href="/photo/${encodeURIComponent(p.photo_key)}" download="${esc(p.name_en || 'product')}.jpg">${esc(t('download_photo'))}</a>` : ''}` : ''}
    ${!isNew && owner() ? `<a class="btn" href="#/purchases/new?product=${p.id}">${esc(t('reorder'))}</a>` : ''}</div></div>`;

  const infoView = `<div class="card"><div class="row" style="align-items:flex-start">${photo(p.photo_key, 'thumb lg')}
    <div class="grow"><p><b>${esc(p.name_km)}</b>${p.name_en ? `<br><span class="muted">${esc(p.name_en)}</span>` : ''}</p>
    <p class="small">${esc(catLabel(p.category_id))}</p>${p.notes ? `<p class="small">${esc(p.notes)}</p>` : ''}</div></div>
    <div class="table-wrap"><table><tr><th>SKU</th><th>${esc(t('option'))}</th><th class="num">${esc(t('price'))}</th><th class="num">${esc(t('wholesale'))}</th></tr>
    ${p.variants.filter((x) => x.active).map((x) => `<tr><td class="num">${esc(x.sku)}</td><td>${esc(x.option || '')}</td><td class="num">${money(x.retail_price)}<div class="hint">${khr(x.retail_price)}</div></td><td class="num">${money(x.wholesale_price)}</td></tr>`).join('')}</table></div></div>`;

  const infoForm = `<form id="pf" class="card stack">
    <div class="row" style="align-items:flex-start">
      <div>${photo(p.photo_key, 'thumb lg')}${!isNew ? `<label class="btn sm" style="margin-top:.4rem">${esc(t('photo'))}<input type="file" accept="image/*" id="photo" hidden></label>` : ''}</div>
      <div class="fields grow">
        ${field('name_km', t('name_km'), p.name_km, 'required')}
        ${field('name_en', t('name_en'), p.name_en)}
        <div><label>${esc(t('category'))} · <a href="#/categories">${esc(t('manage'))}</a></label><select name="category_id"><option value="">–</option>${catOptions(p.category_id)}</select></div>
        <div><label>${esc(t('supplier'))}</label><select name="supplier_id"><option value="">–</option>${S.suppliers.map((s) => opt(s.id, s.name, p.supplier_id)).join('')}</select></div>
        <div class="wide"><label>${esc(t('source_url'))}</label><div class="row"><input name="source_url" class="grow" value="${esc(p.source_url || '')}" placeholder="https://detail.1688.com/...">${p.source_url ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(p.source_url)}">↗</a>` : ''}</div></div>
        <div class="wide"><label>${esc(t('note'))}</label><input name="notes" value="${esc(p.notes || '')}"></div>
      </div>
    </div>
    <div><h3>${esc(t('variants'))}</h3><p class="hint">${esc(t('variants_help'))}</p>
      <div class="table-wrap"><table id="vt"><tr><th>SKU</th><th>${esc(t('option'))}</th><th>${esc(t('weight_g'))}</th><th>${esc(t('cost'))}</th><th>${esc(t('retail'))}</th><th>${esc(t('wholesale'))}</th><th>${esc(t('low_at'))}</th><th>${esc(t('active'))}</th></tr>
      ${(p.variants.length ? p.variants : [{}]).map((x) => variantRow(x, p.category_id)).join('')}</table></div>
      <button type="button" class="btn sm" id="addv" style="margin-top:.5rem">+ ${esc(t('add_variant'))}</button></div>
    <div class="row"><button class="btn primary">${esc(t('save'))}</button>${!isNew ? `<span class="grow"></span><button type="button" class="btn danger sm" id="archive">${esc(t('archive'))}</button>` : ''}</div>
  </form>`;

  const stockPanel = isNew ? '' : `
  <div class="card"><h2>${esc(t('stock_forecast'))}</h2>
    <div class="table-wrap"><table>
      <tr><th>SKU</th><th class="num">${esc(t('on_hand'))}</th><th class="num">${esc(t('incoming'))}</th><th class="num">${esc(t('forecast'))}</th><th>${esc(t('eta'))}</th><th class="num">${esc(t('sold_30'))}</th><th>${esc(t('status'))}</th>${can('stock_adjust') ? '<th></th>' : ''}</tr>
      ${p.variants.filter((x) => x.active).map((x) => {
        const tot = Math.max(1, x.forecast);
        return `<tr><td class="num">${esc(x.sku)}<div class="hint">${esc(x.option || '')}</div></td>
        <td class="num"><b>${x.stock}</b></td><td class="num">${x.incoming || '–'}</td><td class="num">${x.forecast}
          <div class="fbar"><i class="on" style="width:${Math.max(0, x.stock) / tot * 100}%"></i><i class="in" style="width:${x.incoming / tot * 100}%"></i></div></td>
        <td class="small">${x.next_eta ? esc(etaText(x.next_eta)) : '–'}</td>
        <td class="num">${x.sold_30}<div class="hint">${x.daily ? x.daily + '/' + esc(t('day')) : ''}</div></td>
        <td>${forecastTag(x)}</td>
        ${can('stock_adjust') ? `<td class="row"><button class="btn sm" data-adj="${x.id}">${esc(t('adjust'))}</button>${owner() ? `<a class="btn sm" href="#/purchases/new?variant=${x.id}">${esc(t('reorder'))}</a>` : ''}</td>` : ''}</tr>`;
      }).join('')}
    </table></div>
    ${p.incoming.length ? `<h3 style="margin-top:1rem">${esc(t('incoming_batches'))}</h3><table>${p.incoming.map((i) => {
      const vr = p.variants.find((x) => x.id === i.variant_id) || {};
      return `<tr${owner() ? ` class="link" data-href="#/purchases/${i.purchase_id}"` : ''}><td class="num">${esc(i.code)}</td><td>${badge(i.status)}</td><td>${esc(vr.sku)} ${esc(vr.option || '')}</td><td class="num">+${i.qty}</td><td class="small">${i.eta ? esc(etaText(i.eta)) : esc(t('no_eta'))}</td></tr>`;
    }).join('')}</table>` : ''}
  </div>
  <div class="card"><h2>${esc(t('movements'))}</h2>
    ${p.moves.length ? `<div class="table-wrap"><table>${p.moves.map((m) => `<tr><td class="small muted">${esc(fmtDate(m.created_at))}</td><td class="num">${esc(m.sku)}</td><td>${esc(t('mv_' + m.type))}</td>
      <td class="num" style="color:${m.qty > 0 ? 'var(--ok)' : 'var(--bad)'}">${m.qty > 0 ? '+' : ''}${m.qty}</td>
      <td class="small">${m.ref_type === 'order' ? `<a href="#/orders/${m.ref_id}">${esc(m.note || '')}</a>` : m.ref_type === 'purchase' && owner() ? `<a href="#/purchases/${m.ref_id}">${esc(m.note || '')}</a>` : esc(m.note || '')}</td>
      <td class="small muted">${esc(m.user_name || '')}</td></tr>`).join('')}</table></div>` : `<p class="muted">${esc(t('no_data'))}</p>`}
  </div>`;

  v.innerHTML = `<div class="stack">${head}${edit ? infoForm : infoView}${stockPanel}</div>`;
  bindRowLinks(v);
  if (!isNew) $('#post').onclick = async () => {
    const text = postText(p);
    try { await navigator.clipboard.writeText(text); toast(t('copied_post')); } catch { prompt(t('copy_post'), text); }
  };
  $$('[data-adj]').forEach((b) => (b.onclick = () => stockDialog(p.variants.find((x) => x.id == b.dataset.adj), p)));
  if (!edit) return;

  const f = $('#pf');
  const bindSug = () => $$('[data-sug]', f).forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    const [r, w] = a.dataset.sug.split('|');
    const tr = a.closest('tr');
    $('[name=retail_price]', tr).value = r;
    $('[name=wholesale_price]', tr).value = w;
  }));
  bindSug();
  $('#addv').onclick = () => { $('#vt tbody').insertAdjacentHTML('beforeend', variantRow({}, p.category_id)); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(f);
    const variants = $$('#vt tr[data-vid]').map((tr) => {
      const g = (k) => $(`[name=${k}]`, tr);
      const row = { sku: g('sku').value, option: g('option').value, weight_g: g('weight_g').value, retail_price: g('retail_price').value,
        wholesale_price: g('wholesale_price').value, low_stock: g('low_stock').value, active: g('active').checked, cost: g('cost').value };
      if (tr.dataset.vid) row.id = Number(tr.dataset.vid);
      return row;
    }).filter((r) => r.id || r.sku || r.option || r.retail_price || $$('#vt tr[data-vid]').length === 1);
    try {
      const body = { name_km: d.name_km, name_en: d.name_en, category_id: d.category_id, supplier_id: d.supplier_id, source_url: d.source_url, notes: d.notes, variants };
      if (isNew) {
        const r = await api('/api/products', { method: 'POST', body });
        toast(t('saved'));
        go('#/products/' + r.id);
      } else {
        await api('/api/products/' + id, { method: 'PATCH', body });
        toast(t('saved'));
        render();
      }
    } catch (err) { toast(err.message, true); }
  };
  if (isNew) return;
  $('#archive').onclick = async () => {
    if (!confirm(t('confirm_archive'))) return;
    await api('/api/products/' + id, { method: 'PATCH', body: { active: false } });
    go('#/products');
  };
  $('#photo').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const blob = await shrinkImage(file);
      await api(`/api/products/${id}/photo`, { method: 'PUT', body: blob, raw: true, type: 'image/jpeg' });
      toast(t('saved'));
      render();
    } catch (err) { toast(err.message, true); }
  };
}

// Khmer caption for a Facebook / TikTok / Khmer24 post: name, each variant's price in $ and ៛, availability, contact.
function postText(p) {
  const live = p.variants.filter((x) => x.active && x.retail_price > 0);
  const tag = (s) => '#' + String(s || '').replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  const avail = (x) => (x.stock > 0 ? '✅ មានស្តុក' : x.incoming > 0 ? `⏳ កម្ម៉ង់ទុកមុន · មកដល់ ${x.next_eta || 'ឆាប់ៗ'}` : '❌ អស់ពីស្តុក');
  const s = S.settings;
  return [
    `🔥 ${p.name_km}${p.name_en ? ' | ' + p.name_en : ''}`,
    '',
    ...live.map((x) => `▪️ ${x.option ? x.option + ' — ' : ''}${moneyText(x.retail_price)} (${khr(x.retail_price)}) ${avail(x)}`),
    '',
    '🚚 ដឹកជញ្ជូនទូទាំងប្រទេស · ទូទាត់ពេលទទួលទំនិញ (COD)',
    s.shop_phone ? `📞 ${s.shop_phone}` : null,
    s.shop_telegram ? `💬 ${s.shop_telegram}` : null,
    s.catalog_enabled === '1' ? `🛍️ ${location.origin}/shop` : null,
    '',
    [tag(shopParts()[0]), tag(catById(p.category_id)?.name), tag(p.name_km), '#ទំនិញល្អតម្លៃថោក', '#Cambodia'].filter((x) => x.length > 1).join(' '),
  ].filter((l) => l !== null).join('\n');
}

// Phone photos are large: resize to max 1000px JPEG before upload.
async function shrinkImage(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1000 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
}

function stockDialog(x, p) {
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form method="dialog" class="stack" id="sf">
    <h2>${esc(t('adjust'))}: ${esc(pname(p))} ${esc(x.option || '')}</h2>
    <p class="muted small">${esc(t('on_hand'))}: <b>${x.stock}</b>${owner() ? ` · ${esc(t('cost'))}: ${money(x.cost)}` : ''}</p>
    <div><label>${esc(t('adjust_type'))}</label><select name="type">
      ${(owner() ? ['receive', 'adjust', 'damage', 'sample', 'return'] : ['adjust', 'damage', 'sample', 'return']).map((k) => opt(k, t('adj_' + k))).join('')}</select></div>
    <div id="qwrap">${field('qty', t('qty'), '', 'type="number" step="1" required inputmode="numeric"')}</div>
    ${owner() ? `<div id="cwrap">${field('unit_cost', t('unit_cost_usd'), '', 'type="number" step="0.01" min="0" inputmode="decimal"')}<p class="hint">${esc(t('unit_cost_help'))}</p></div>` : ''}
    ${field('note', t('note'))}
    <div class="row"><button class="btn primary" value="ok">${esc(t('save'))}</button><button class="btn ghost" value="cancel" formnovalidate>${esc(t('cancel'))}</button></div>
  </form>`;
  document.body.append(dlg);
  const f = $('#sf', dlg);
  const sync = () => {
    if ($('#cwrap', dlg)) $('#cwrap', dlg).hidden = f.type.value !== 'receive';
    $('label[for=f-qty]', dlg).textContent = f.type.value === 'adjust' ? t('counted_qty') : t('qty');
  };
  f.type.onchange = sync;
  sync();
  dlg.onclose = async () => {
    const ok = dlg.returnValue === 'ok';
    const d = formData(f);
    dlg.remove();
    if (!ok) return;
    let qty = parseInt(d.qty) || 0;
    if (d.type === 'adjust') qty = qty - x.stock; // counted quantity → difference
    if (!qty) return toast(t('no_change'));
    try {
      await api('/api/stock/adjust', { method: 'POST', body: { variant_id: x.id, type: d.type, qty, unit_cost: d.unit_cost, note: d.note } });
      toast(t('saved'));
      render();
    } catch (e) { toast(e.message, true); }
  };
  dlg.showModal();
}

// ---------- purchases & incoming pipeline ----------
const PURCHASE_FLOW = ['ordered', 'warehouse', 'shipping', 'received'];

async function viewPurchases(v) {
  const q = query();
  const tab = q.tab || 'open';
  const [list, incoming] = await Promise.all([api('/api/purchases'), api('/api/incoming')]);
  const shown = tab === 'open' ? list.filter((p) => PURCHASE_FLOW.slice(0, 3).includes(p.status)) : list;
  // Incoming units per SKU, with each batch's ETA.
  const bySku = {};
  for (const i of incoming) (bySku[i.variant_id] ||= { ...i, batches: [] }).batches.push(i);
  v.innerHTML = `
  <div class="stack">
    <div class="spread"><h1>${esc(t('nav_purchases'))}</h1><a class="btn primary" href="#/purchases/new">+ ${esc(t('new_purchase'))}</a></div>
    <div class="chips"><a class="chip ${tab === 'open' ? 'on' : ''}" href="#/purchases?tab=open">${esc(t('on_the_way'))}</a><a class="chip ${tab === 'all' ? 'on' : ''}" href="#/purchases?tab=all">${esc(t('all'))}</a></div>
    <div class="card" style="padding:0">
      ${shown.length ? `<div class="table-wrap"><table>
        <tr><th>${esc(t('purchase'))}</th><th>${esc(t('status'))}</th><th>${esc(t('eta'))}</th><th class="num">${esc(t('units'))}</th><th class="num">${esc(t('goods_cny'))}</th></tr>
        ${shown.map((p) => `<tr class="link" data-href="#/purchases/${p.id}"><td><b class="num">${esc(p.code)}</b><div class="hint">${esc(p.supplier_name || '')} ${esc(p.forwarder || '')}</div></td>
          <td>${badge(p.status)}</td><td class="small">${p.status === 'received' ? esc(fmtDate(p.received_at, false)) : p.eta ? esc(etaText(p.eta)) : esc(t('no_eta'))}</td>
          <td class="num">${p.units || 0}</td><td class="num">¥${n(p.goods_cny).toFixed(2)}</td></tr>`).join('')}
      </table></div>` : `<p class="muted" style="padding:1rem">${esc(t('no_purchases'))}</p>`}
    </div>
    <div class="card"><h2>${esc(t('incoming_by_item'))}</h2>
      ${Object.keys(bySku).length ? `<div class="table-wrap"><table>
        <tr><th>${esc(t('product'))}</th><th class="num">${esc(t('incoming'))}</th><th>${esc(t('batches'))}</th></tr>
        ${Object.values(bySku).map((s) => `<tr class="link" data-href="#/products/${s.product_id}"><td>${esc(pname(s))}<div class="hint">${esc(s.sku)} ${esc(s.option || '')}</div></td>
          <td class="num"><b>+${s.batches.reduce((a, b) => a + b.qty, 0)}</b></td>
          <td class="small">${s.batches.map((b) => `${esc(b.code)}: +${b.qty} · ${b.eta ? esc(etaText(b.eta)) : esc(t('no_eta'))}`).join('<br>')}</td></tr>`).join('')}
      </table></div>` : `<p class="muted">${esc(t('nothing_incoming'))}</p>`}
    </div>
  </div>`;
  bindRowLinks(v);
}

async function viewPurchaseForm(v, id) {
  await loadProducts(true);
  const isNew = !id;
  const q = query();
  const p = isNew
    ? { status: 'ordered', cny_rate: S.settings.cny_rate, agent_fee_pct: S.settings.agent_fee_pct, alloc: 'weight', ordered_at: todayYMD(), items: [] }
    : await api('/api/purchases/' + id);
  let lines = p.items.map((i) => ({ variant_id: i.variant_id, qty: i.qty, unit_cny: i.unit_cny, weight_g: i.weight_g }));
  // "Reorder" from a product or SKU: start with those items at the last China price.
  if (isNew) {
    const pre = q.variant ? allVariants().filter((x) => x.id == q.variant)
      : q.product ? allVariants().filter((x) => x.product.id == q.product) : [];
    lines = pre.map((x) => ({ variant_id: x.id, qty: Number(q.qty) || Math.max(1, Math.ceil(x.daily * 30) || 1), unit_cny: x.last_cny || '', weight_g: x.weight_g }));
    if (pre[0]?.product.supplier_id) p.supplier_id = pre[0].product.supplier_id;
  }
  const vById = (vid) => allVariants().find((x) => x.id == vid);
  const numF = (k, label, step = '0.01') => field(k, label, p[k] ?? '', `type="number" step="${step}" min="0" inputmode="decimal"`);
  v.innerHTML = `
  <form id="pf" class="stack" autocomplete="off">
    <h1>${isNew ? esc(t('new_purchase')) : esc(t('edit')) + ' ' + esc(p.code)}</h1>
    <div class="card"><h2>${esc(t('batch_info'))}</h2>
      <div class="fields">
        <div><label>${esc(t('supplier'))}</label><div class="row"><select name="supplier_id" class="grow"><option value="">–</option>${S.suppliers.map((s) => opt(s.id, s.name, p.supplier_id)).join('')}</select><button type="button" class="btn sm" id="addsup">+</button></div></div>
        <div><label>${esc(t('status'))}</label><select name="status">${PURCHASE_FLOW.slice(0, 3).map((s) => opt(s, t('st_' + s), p.status)).join('')}</select></div>
        ${field('ordered_at', t('ordered_at'), p.ordered_at, 'type="date"')}
        ${field('eta', t('eta_full'), p.eta, 'type="date"')}
        ${field('forwarder', t('forwarder'), p.forwarder)}
        ${field('tracking', t('tracking'), p.tracking)}
      </div></div>
    <div class="card" id="costs"><h2>${esc(t('costs'))}</h2>
      <div class="fields">
        ${numF('cny_rate', t('cny_rate'), '0.0001')}
        ${numF('agent_fee_pct', t('agent_fee_pct'))}
        ${numF('domestic_ship_cny', t('domestic_ship_cny'))}
        ${numF('freight_usd', t('freight_usd'))}
        ${numF('other_fees_usd', t('other_fees_usd'))}
        <div><label>${esc(t('alloc'))}</label><select name="alloc">${opt('weight', t('alloc_weight'), p.alloc)}${opt('value', t('alloc_value'), p.alloc)}</select></div>
      </div>
      <p class="hint">${esc(t('costs_help'))}</p></div>
    <div class="card"><h2>${esc(t('items'))}</h2>
      <div class="search"><input id="ps" placeholder="${esc(t('search_product'))}"><div class="results" id="pr" hidden></div></div>
      <p class="hint">${esc(t('purchase_new_product_hint'))} <a href="#/products/new">${esc(t('new_product'))}</a></p>
      <div class="table-wrap"><table id="lines"></table></div>
      <div class="totals" id="tot"></div>
    </div>
    <div class="card">${field('notes', t('note'), p.notes)}</div>
    <div class="row"><button class="btn primary" id="save">${esc(t('save'))}</button><a class="btn ghost" href="${isNew ? '#/purchases' : '#/purchases/' + id}">${esc(t('cancel'))}</a></div>
  </form>`;
  const f = $('#pf');
  const header = () => formData(f);
  function draw() {
    const h = header();
    const calc = computeLanded(h, lines);
    $('#lines').innerHTML = lines.length ? `<tr><th>${esc(t('product'))}</th><th class="num">${esc(t('qty'))}</th><th class="num">${esc(t('unit_cny'))}</th><th class="num">${esc(t('weight_g'))}</th><th class="num">${esc(t('landed_unit'))}</th><th class="num">${esc(t('suggest'))}</th><th></th></tr>` +
      lines.map((l, i) => {
        const vr = vById(l.variant_id) || { product: {} };
        const s = suggest(calc[i].unit, vr.product.category_id);
        return `<tr><td>${esc(pname(vr.product))}<div class="hint">${esc(vr.sku)} ${esc(vr.option || '')} · ${esc(t('on_hand'))} ${vr.stock ?? ''} · ${esc(t('sold_30'))} ${vr.sold_30 ?? ''}</div></td>
          <td class="num"><input data-i="${i}" data-k="qty" type="number" min="1" step="1" value="${esc(l.qty)}" style="width:75px"></td>
          <td class="num"><input data-i="${i}" data-k="unit_cny" type="number" min="0" step="0.01" value="${esc(l.unit_cny)}" style="width:80px"></td>
          <td class="num"><input data-i="${i}" data-k="weight_g" type="number" min="0" step="1" value="${esc(l.weight_g)}" style="width:75px"></td>
          <td class="num"><b>${money(calc[i].unit)}</b><div class="hint">${esc(t('was'))} ${money(vr.cost)}</div></td>
          <td class="num small">${money(s.retail)}<div class="hint">${esc(t('wholesale'))} ${money(s.wholesale)}</div></td>
          <td><button type="button" class="btn ghost sm" data-del="${i}">✕</button></td></tr>`;
      }).join('') : `<tr><td class="muted">${esc(t('no_items_yet'))}</td></tr>`;
    const goods = lines.reduce((s, l) => s + n(l.qty) * n(l.unit_cny), 0);
    const total = calc.reduce((s, c) => s + c.total, 0);
    const kg = lines.reduce((s, l) => s + n(l.qty) * n(l.weight_g), 0) / 1000;
    $('#tot').innerHTML = `<div><span>${esc(t('goods_cny'))}</span><span class="num">¥${goods.toFixed(2)}</span></div>
      <div><span>${esc(t('weight_total'))}</span><span class="num">${kg.toFixed(2)} kg</span></div>
      <div class="big"><span>${esc(t('landed_total'))}</span>${money(total)}</div>`;
    $$('#lines input').forEach((inp) => (inp.onchange = () => { lines[inp.dataset.i][inp.dataset.k] = inp.value; draw(); }));
    $$('#lines [data-del]').forEach((b) => (b.onclick = () => { lines.splice(b.dataset.del, 1); draw(); }));
  }
  $$('input, select', $('#costs')).forEach((el) => (el.oninput = draw));
  const ps = $('#ps'), pr = $('#pr');
  ps.oninput = () => {
    const res = searchVariants(ps.value);
    pr.hidden = !res.length;
    pr.innerHTML = res.map((vr) => `<button type="button" data-id="${vr.id}">${photo(vr.product.photo_key)}<span class="grow">${esc(pname(vr.product))} <span class="hint">${esc(vr.option || '')} · ${esc(vr.sku)}</span></span><span class="hint">${vr.last_cny ? '¥' + vr.last_cny : ''}</span></button>`).join('');
    $$('button', pr).forEach((b) => (b.onclick = () => {
      const vr = vById(b.dataset.id);
      if (!lines.some((l) => l.variant_id == vr.id)) lines.push({ variant_id: vr.id, qty: 1, unit_cny: vr.last_cny || '', weight_g: vr.weight_g || '' });
      ps.value = ''; pr.hidden = true; draw();
    }));
  };
  $('#addsup').onclick = async () => {
    const name = prompt(t('supplier_name'));
    if (!name) return;
    const r = await api('/api/suppliers', { method: 'POST', body: { name } });
    S.suppliers = await api('/api/suppliers');
    f.supplier_id.innerHTML = `<option value="">–</option>${S.suppliers.map((s) => opt(s.id, s.name, r.id)).join('')}`;
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!lines.length) return toast(t('err_no_items'), true);
    const body = { ...header(), items: lines };
    try {
      const r = isNew ? await api('/api/purchases', { method: 'POST', body }) : await api('/api/purchases/' + id, { method: 'PATCH', body });
      toast(t('saved'));
      go('#/purchases/' + (isNew ? r.id : id));
    } catch (err) { toast(err.message, true); }
  };
  draw();
}

async function viewPurchase(v, id) {
  const p = await api('/api/purchases/' + id);
  const open = PURCHASE_FLOW.slice(0, 3).includes(p.status);
  const idx = PURCHASE_FLOW.indexOf(p.status);
  const received = p.status === 'received';
  v.innerHTML = `
  <div class="stack">
    <div class="spread"><div><h1 class="num">${esc(p.code)} ${badge(p.status)}</h1>
      <div class="muted small">${esc(p.supplier_name || '')} · ${esc(t('ordered_at'))} ${esc(p.ordered_at || '–')} · ${esc(p.created_by_name || '')}</div></div>
      ${open ? `<div class="row"><a class="btn" href="#/purchases/${p.id}/edit">${esc(t('edit'))}</a></div>` : ''}</div>
    ${p.status !== 'cancelled' ? `<div class="steps">${PURCHASE_FLOW.map((s, i) => `<span class="${i < idx ? 'done' : i === idx ? 'cur' : ''}">${esc(t('st_' + s))}</span>`).join('')}</div>` : ''}
    ${open ? `<div class="card"><h2>${esc(t('pipeline_update'))}</h2>
      <form id="stf" class="row">
        <select name="status" style="width:auto">${PURCHASE_FLOW.slice(0, 3).map((s) => opt(s, t('st_' + s), p.status)).join('')}</select>
        <label style="margin:0">${esc(t('eta_full'))}</label><input name="eta" type="date" value="${esc(p.eta || '')}" style="width:auto">
        <button class="btn dark">${esc(t('save'))}</button>
      </form>
      ${p.eta ? `<p class="small">${esc(etaText(p.eta))}</p>` : `<p class="hint warn">${esc(t('set_eta_hint'))}</p>`}</div>` : ''}
    <div class="card"><h2>${esc(t('items'))}</h2>
      <form id="rf"><div class="table-wrap"><table>
        <tr><th>${esc(t('product'))}</th><th class="num">${esc(t('qty'))}</th><th class="num">${esc(t('unit_cny'))}</th>
          ${open ? `<th class="num">${esc(t('received_qty'))}</th><th class="num">${esc(t('damaged_qty'))}</th>` : received ? `<th class="num">${esc(t('received_qty'))}</th><th class="num">${esc(t('damaged_qty'))}</th>` : ''}
          <th class="num">${esc(t('landed_unit'))}</th><th class="num">${esc(t('price'))}</th></tr>
        ${p.items.map((i) => `<tr><td><a href="#/products/${i.product_id}">${esc(pname(i))}</a><div class="hint">${esc(i.sku)} ${esc(i.option || '')}</div></td>
          <td class="num">${i.qty}</td><td class="num">¥${n(i.unit_cny).toFixed(2)}</td>
          ${open ? `<td class="num"><input type="number" min="0" step="1" name="r${i.id}" value="${i.qty}" style="width:75px"></td><td class="num"><input type="number" min="0" step="1" name="d${i.id}" value="0" style="width:65px"></td>`
            : received ? `<td class="num">${i.received_qty}</td><td class="num">${i.damaged_qty || 0}</td>` : ''}
          <td class="num"><b>${money(i.landed_unit)}</b></td>
          <td class="num">${money(i.retail_price)} ${marginTag(i.retail_price, i.landed_unit)}</td></tr>`).join('')}
      </table></div>
      <div class="totals" style="margin-top:.75rem">
        <div><span>${esc(t('goods_cny'))}</span><span class="num">¥${p.totals.goods_cny.toFixed(2)}</span></div>
        <div><span>${esc(t('cny_rate'))}</span><span class="num">${p.cny_rate}</span></div>
        <div><span>${esc(t('agent_fee_pct'))}</span><span class="num">${p.agent_fee_pct}%</span></div>
        <div><span>${esc(t('domestic_ship_cny'))}</span><span class="num">¥${n(p.domestic_ship_cny).toFixed(2)}</span></div>
        <div><span>${esc(t('freight_usd'))}</span>${money(p.freight_usd)}</div>
        <div><span>${esc(t('other_fees_usd'))}</span>${money(p.other_fees_usd)}</div>
        <div><span>${esc(t('weight_total'))}</span><span class="num">${p.totals.weight_kg} kg</span></div>
        <div class="big"><span>${esc(t('landed_total'))}</span>${money(p.totals.total_usd)}</div>
      </div>
      ${open ? `<div class="alert" style="margin-top:1rem">${esc(t('receive_help'))}</div>
        <div class="row" style="margin-top:.75rem"><button class="btn primary">${esc(t('receive_btn'))}</button><span class="grow"></span><button type="button" class="btn danger sm" id="cancelp">${esc(t('cancel_purchase'))}</button></div>` : ''}
      </form>
      ${received ? `<div style="margin-top:1rem"><button class="btn" id="applyp">${esc(t('apply_suggested'))}</button><p class="hint">${esc(t('apply_suggested_help'))}</p></div>` : ''}
    </div>
    ${p.forwarder || p.tracking || p.notes ? `<div class="card small">${p.forwarder ? `<p>${esc(t('forwarder'))}: ${esc(p.forwarder)}</p>` : ''}${p.tracking ? `<p>${esc(t('tracking'))}: ${esc(p.tracking)}</p>` : ''}${p.notes ? `<p>${esc(p.notes)}</p>` : ''}</div>` : ''}
  </div>`;
  if (open) {
    $('#stf').onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/purchases/' + id, { method: 'PATCH', body: { status_only: true, ...formData(e.target) } }); toast(t('saved')); render(); } catch (err) { toast(err.message, true); }
    };
    $('#rf').onsubmit = async (e) => {
      e.preventDefault();
      if (!confirm(t('confirm_receive'))) return;
      const d = formData(e.target);
      const items = p.items.map((i) => ({ id: i.id, received_qty: d['r' + i.id], damaged_qty: d['d' + i.id] }));
      try { await api(`/api/purchases/${id}/receive`, { method: 'POST', body: { items } }); toast(t('received_ok')); render(); } catch (err) { toast(err.message, true); }
    };
    $('#cancelp').onclick = async () => {
      if (!confirm(t('confirm_cancel_purchase'))) return;
      await api('/api/purchases/' + id, { method: 'PATCH', body: { status_only: true, status: 'cancelled' } });
      render();
    };
  }
  if (received) {
    $('#applyp').onclick = async () => {
      // New prices from each SKU's current average cost (after this batch), grouped by product.
      await loadProducts(true);
      const byProduct = {};
      for (const i of p.items) {
        const vr = allVariants().find((x) => x.id === i.variant_id);
        if (!vr) continue;
        const s = suggest(vr.cost, vr.product.category_id);
        (byProduct[vr.product.id] ||= []).push({ id: vr.id, retail_price: s.retail, wholesale_price: s.wholesale, _old: vr.retail_price, _name: `${pname(vr.product)} ${vr.option || ''}` });
      }
      const list = Object.values(byProduct).flat();
      const msg = list.map((x) => `• ${x._name}: ${moneyText(x._old)} → ${moneyText(x.retail_price)}`).join('\n');
      if (!confirm(`${t('apply_suggested')}?\n\n${msg}`)) return;
      for (const [pid, vs] of Object.entries(byProduct))
        await api('/api/products/' + pid, { method: 'PATCH', body: { variants: vs.map(({ _old, _name, ...x }) => x) } });
      toast(t('saved'));
      render();
    };
  }
}

// ---------- customers ----------
async function viewCustomers(v) {
  const q = query();
  const type = q.type || '';
  const list = await api(`/api/customers?q=${encodeURIComponent(q.q || '')}&type=${type}`);
  v.innerHTML = `<div class="stack">
    <h1>${esc(t('nav_customers'))}</h1>
    <form id="qf" class="row"><input name="q" class="grow" style="max-width:360px" placeholder="${esc(t('search_customers'))}" value="${esc(q.q || '')}"><button class="btn">${esc(t('search'))}</button></form>
    <div class="chips">${[['', 'all'], ['retail', 'tier_retail'], ['wholesale', 'tier_wholesale']].map(([k, l]) => `<a class="chip ${type === k ? 'on' : ''}" href="#/customers?type=${k}">${esc(t(l))}</a>`).join('')}</div>
    <div class="card" style="padding:0">${list.length ? `<div class="table-wrap"><table>
      <tr><th>${esc(t('name'))}</th><th>${esc(t('province'))}</th><th class="num">${esc(t('orders_unit'))}</th><th class="num">${esc(t('spent'))}</th><th class="num">${esc(t('owes'))}</th><th>${esc(t('last_order'))}</th></tr>
      ${list.map((c) => `<tr class="link" data-href="#/customers/${c.id}"><td>${esc(c.name || '–')} ${c.type === 'wholesale' ? `<span class="badge ch">${esc(t('tier_wholesale'))}</span>` : ''}<div class="hint num">${esc(c.phone)}</div></td>
        <td class="small">${esc(c.province || '')}</td><td class="num">${c.orders}</td><td class="num">${money(c.spent)}</td><td class="num">${c.owed > 0.005 ? `<b>${money(c.owed)}</b>` : '–'}</td><td class="small muted">${esc(fmtDate(c.last_order, false))}</td></tr>`).join('')}
    </table></div>` : `<p class="muted" style="padding:1rem">${esc(t('no_customers'))}</p>`}</div></div>`;
  $('#qf').onsubmit = (e) => { e.preventDefault(); go(`#/customers?type=${type}&q=${encodeURIComponent(e.target.q.value)}`); };
  bindRowLinks(v);
}

async function viewCustomer(v, id) {
  const c = await api('/api/customers/' + id);
  v.innerHTML = `<div class="stack">
    <h1>${esc(c.name || c.phone)} ${c.type === 'wholesale' ? `<span class="badge ch">${esc(t('tier_wholesale'))}</span>` : ''}</h1>
    <div class="grid">
      <div class="card stat"><div class="label">${esc(t('owes'))}</div><div class="value">${money(c.owed)}</div>
        ${c.type === 'wholesale' ? `<div class="sub">${esc(t('credit_limit'))} ${money(c.credit_limit)}${c.owed > c.credit_limit + 0.005 ? ` · <span class="badge bad">${esc(t('over_limit'))}</span>` : ''}</div>` : ''}</div>
      <div class="card stat"><div class="label">${esc(t('spent'))}</div><div class="value">${money(c.orders.filter((o) => !['cancelled', 'returned'].includes(o.status)).reduce((s, o) => s + o.total, 0))}</div><div class="sub">${c.orders.length} ${esc(t('orders_unit'))}</div></div>
    </div>
    ${c.owed > 0.005 && can('customer_payment') ? `<form id="payf" class="card"><h2>${esc(t('receive_payment'))}</h2><p class="hint">${esc(t('receive_payment_help'))}</p><div class="fields">
      ${field('amount', t('amount_usd'), c.owed.toFixed(2), 'type="number" step="0.01" min="0.01" required inputmode="decimal"')}
      <div><label>${esc(t('received_into'))}</label><select name="method">${opt('aba', t('pay_aba'))}${opt('cash', t('pay_cash'))}</select></div>
      ${field('received_at', t('date'), todayYMD(), 'type="date" required')}
      ${field('note', t('note'))}
    </div><button class="btn primary" style="margin-top:1rem">${esc(t('record_payment'))}</button></form>` : ''}
    <form id="cf" class="card"><div class="fields">
      ${field('phone', t('phone'), c.phone, 'required inputmode="tel"')}
      ${field('name', t('name'), c.name)}
      <div><label>${esc(t('type'))}</label><select name="type">${opt('retail', t('tier_retail'), c.type)}${opt('wholesale', t('tier_wholesale'), c.type)}</select></div>
      <div><label>${esc(t('province'))}</label><select name="province"><option value="">–</option>${PROVINCES.map((p) => opt(p, p, c.province)).join('')}</select></div>
      <div><label>${esc(t('found_us'))}</label><select name="source"><option value="">–</option>${CHANNELS.map((ch) => opt(ch, t('ch_' + ch), c.source)).join('')}</select></div>
      ${owner() ? field('credit_limit', t('credit_limit'), c.credit_limit, 'type="number" step="1" min="0" inputmode="decimal"') : ''}
      <div class="wide"><label>${esc(t('address'))}</label><input name="address" value="${esc(c.address || '')}"></div>
      <div class="wide"><label>${esc(t('note'))}</label><input name="notes" value="${esc(c.notes || '')}"></div>
    </div><div class="row" style="margin-top:1rem"><button class="btn dark">${esc(t('save'))}</button><a class="btn" href="tel:${esc(c.phone)}">${esc(t('call'))}</a></div></form>
    <div class="card" style="padding:0"><h2 style="padding:1rem 1rem 0">${esc(t('nav_orders'))} (${c.orders.length})</h2>
      <table>${c.orders.map((o) => `<tr class="link" data-href="#/orders/${o.id}"><td class="num"><b>${esc(o.code)}</b></td><td>${badge(o.status)}</td><td class="num">${money(o.total)}</td>
        <td class="num small">${!['cancelled', 'returned'].includes(o.status) && o.total - o.paid_amount > 0.005 ? `${esc(t('balance_due'))} ${money(o.total - o.paid_amount)}` : ''}</td><td class="small muted">${esc(fmtDate(o.created_at))}</td></tr>`).join('')}</table></div>
  </div>`;
  bindRowLinks(v);
  $('#cf').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/customers/' + id, { method: 'PATCH', body: formData(e.target) }); toast(t('saved')); render(); } catch (err) { toast(err.message, true); }
  };
  const payf = $('#payf');
  if (payf) payf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api(`/api/customers/${id}/payments`, { method: 'POST', body: formData(payf) });
      toast(t('saved') + ': ' + r.applied.map((a) => a.code).join(', '));
      render();
    } catch (err) { toast(err.message, true); }
  };
}

// ---------- categories (owner): master data mapped onto products ----------
async function viewCategories(v) {
  if (!owner()) throw new Error(t('err_owner_only'));
  S.cats = await api('/api/categories');
  const q = query();
  const c = q.edit === 'new' ? { active: 1, sort: 0, parent_id: q.parent ? Number(q.parent) : null } : q.edit ? catById(q.edit) : null;
  const s = S.settings;
  const tops = S.cats.filter((x) => !x.parent_id);
  const row = (x) => `<tr class="link" data-href="#/categories?edit=${x.id}">
    <td>${x.parent_id ? '<span class="muted">└</span> ' : ''}${x.parent_id ? esc(x.name) : `<b>${esc(x.name)}</b>`} ${x.active ? '' : `<span class="badge">${esc(t('archived'))}</span>`}</td>
    <td class="small">${esc(x.name_en || '')}</td>
    <td class="num"><a href="#/products?cat=${x.id}" onclick="event.stopPropagation()">${x.products}</a></td>
    <td class="num small">${x.retail_margin_pct != null ? x.retail_margin_pct + '%' : '–'} · ${x.wholesale_markup != null ? '×' + x.wholesale_markup : '–'}</td>
    <td>${!x.parent_id ? `<a class="btn sm ghost" href="#/categories?edit=new&parent=${x.id}" onclick="event.stopPropagation()">+ ${esc(t('sub_category'))}</a>` : ''}</td></tr>`;
  const form = c ? `<form id="cf" class="card stack">
    <h2>${esc(c.id ? t('edit_category') + ': ' + c.name : t('new_category'))}</h2>
    <div class="fields">
      ${field('name', t('name_km'), c.name, 'required')}
      ${field('name_en', t('name_en'), c.name_en)}
      <div><label>${esc(t('parent_category'))}</label>${c.children ? `<p class="hint">${esc(t('has_sub_categories'))}</p><input type="hidden" name="parent_id" value="">`
        : `<select name="parent_id"><option value="">${esc(t('top_level'))}</option>${tops.filter((x) => x.id !== c.id).map((x) => opt(x.id, catName(x), c.parent_id)).join('')}</select>`}</div>
      ${field('retail_margin_pct', t('set_retail_margin_pct'), c.retail_margin_pct ?? '', `type="number" step="1" min="0" max="95" placeholder="${esc(s.retail_margin_pct)}"`)}
      ${field('wholesale_markup', t('set_wholesale_markup'), c.wholesale_markup ?? '', `type="number" step="0.05" min="0" placeholder="${esc(s.wholesale_markup)}"`)}
      ${field('sort', t('sort_order'), c.sort ?? 0, 'type="number" step="1"')}
    </div>
    <p class="hint">${esc(t('category_margin_help'))}</p>
    <div class="row"><button class="btn primary">${esc(t('save'))}</button><a class="btn ghost" href="#/categories">${esc(t('cancel'))}</a>
      ${c.id ? `<span class="grow"></span><button type="button" class="btn sm" id="arch">${esc(t(c.active ? 'archive' : 'restore'))}</button><button type="button" class="btn danger sm" id="del">${esc(t('delete'))}</button>` : ''}</div>
  </form>` : '';
  v.innerHTML = `<div class="stack">
    <div class="spread"><h1>${esc(t('categories'))} <span class="muted small">${S.cats.length}</span></h1>
      <div class="row"><a class="btn ghost" href="#/settings">← ${esc(t('nav_settings'))}</a><a class="btn primary" href="#/categories?edit=new">+ ${esc(t('new_category'))}</a></div></div>
    <p class="hint">${esc(t('categories_page_help'))}</p>
    ${form}
    <div class="card" style="padding:0">${S.cats.length ? `<div class="table-wrap"><table>
      <tr><th>${esc(t('name'))}</th><th>English</th><th class="num">${esc(t('nav_products'))}</th><th class="num">${esc(t('margin_markup'))}</th><th></th></tr>
      ${tops.flatMap((x) => [x, ...S.cats.filter((k) => k.parent_id === x.id)]).map(row).join('')}</table></div>`
      : `<p class="muted" style="padding:1rem">${esc(t('categories_empty'))}</p>`}</div>
  </div>`;
  bindRowLinks(v);
  const f = $('#cf');
  if (!f) return;
  const done = async () => { S.cats = await api('/api/categories'); S.products = null; toast(t('saved')); go('#/categories'); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/categories' + (c.id ? '/' + c.id : ''), { method: c.id ? 'PATCH' : 'POST', body: formData(f) });
      await done();
    } catch (err) { toast(err.message, true); }
  };
  if (!c.id) return f.name.focus();
  $('#arch').onclick = async () => {
    try { await api('/api/categories/' + c.id, { method: 'PATCH', body: { active: !c.active } }); await done(); } catch (err) { toast(err.message, true); }
  };
  $('#del').onclick = async () => {
    if (c.children) return toast(t('err_has_children'), true);
    if (!c.products) {
      if (!confirm(t('confirm_delete'))) return;
      try { await api('/api/categories/' + c.id, { method: 'DELETE' }); await done(); } catch (err) { toast(err.message, true); }
      return;
    }
    // In use: move its products to another category first.
    const dlg = document.createElement('dialog');
    dlg.innerHTML = `<form method="dialog" class="stack">
      <h2>${esc(t('delete'))}: ${esc(c.name)}</h2>
      <p class="small">${esc(t('move_products_help').replace('{n}', c.products))}</p>
      <div><label>${esc(t('move_products_to'))}</label><select name="to">${catOptions('', (x) => x.active && x.id !== c.id)}</select></div>
      <div class="row"><button class="btn danger" value="ok">${esc(t('move_and_delete'))}</button><button class="btn ghost" value="cancel" formnovalidate>${esc(t('cancel'))}</button></div>
    </form>`;
    document.body.append(dlg);
    dlg.onclose = async () => {
      const to = $('select', dlg).value;
      const go2 = dlg.returnValue === 'ok';
      dlg.remove();
      if (!go2 || !to) return;
      try { await api(`/api/categories/${c.id}?move_to=${to}`, { method: 'DELETE' }); await done(); } catch (err) { toast(err.message, true); }
    };
    dlg.showModal();
  };
}

// ---------- settings ----------
async function viewSettings(v) {
  const pw = `<form id="pwf" class="card"><h2>${esc(t('change_password'))}</h2><div class="fields">
    ${field('current', t('current_password'), '', 'type="password" required autocomplete="current-password"')}
    ${field('password', t('new_password'), '', 'type="password" required minlength="8" autocomplete="new-password"')}
    </div><button class="btn dark" style="margin-top:1rem">${esc(t('save'))}</button></form>`;
  if (!owner()) {
    v.innerHTML = `<div class="stack"><h1>${esc(t('nav_settings'))}</h1>${pw}</div>`;
    return bindPw();
  }
  const [users, tg] = await Promise.all([api('/api/users'), api('/api/telegram/status')]);
  S.cats = await api('/api/categories');
  S.suppliers = await api('/api/suppliers');
  const s = S.settings;
  const nf = (k, step = '0.01') => field(k, t('set_' + k), s[k], `type="number" step="${step}" min="0" inputmode="decimal"`);
  v.innerHTML = `<div class="stack">
    <h1>${esc(t('nav_settings'))}</h1>
    <form id="sf" class="card"><h2>${esc(t('shop_settings'))}</h2><div class="fields">
      ${field('shop_name', t('set_shop_name'), s.shop_name)}${field('shop_phone', t('set_shop_phone'), s.shop_phone)}
      <div class="wide">${field('shop_address', t('set_shop_address'), s.shop_address)}</div>
      ${field('shop_messenger', t('set_shop_messenger'), s.shop_messenger, 'placeholder="https://m.me/…"')}${field('shop_telegram', t('set_shop_telegram'), s.shop_telegram, 'placeholder="https://t.me/…"')}
      <div class="wide"><label class="row" style="color:var(--ink);font-size:.95rem"><input type="checkbox" name="catalog_enabled" ${s.catalog_enabled === '1' ? 'checked' : ''}> ${esc(t('set_catalog_enabled'))}
        ${s.catalog_enabled === '1' ? `<a href="/shop" target="_blank" rel="noopener">/shop ↗</a>` : ''}</label></div>
      ${nf('cny_rate', '0.0001')}${nf('khr_rate', '1')}${nf('agent_fee_pct')}${nf('retail_margin_pct')}${nf('wholesale_markup')}${nf('wholesale_min_qty', '1')}${nf('min_margin_pct')}${nf('low_stock', '1')}${nf('lead_time_days', '1')}
    </div><p class="hint">${esc(t('settings_help'))}</p><button class="btn dark" style="margin-top:.5rem">${esc(t('save'))}</button></form>

    <div class="card" id="tg"><h2>${esc(t('telegram'))}</h2>
      <p class="small">${tg.token ? `✅ ${esc(t('tg_token_ok'))}` : `⬜ ${esc(t('tg_token_missing'))}`}<br>
        ${tg.chat_id ? `✅ ${esc(t('tg_chat_set'))} <span class="num">${esc(tg.chat_id)}</span>` : `⬜ ${esc(t('tg_chat_missing'))}`}</p>
      <ol class="small">${['tg_step1', 'tg_step2', 'tg_step3', 'tg_step4'].map((k) => `<li>${esc(t(k))}</li>`).join('')}</ol>
      <div class="row"><button class="btn sm" id="tgfind" ${tg.token ? '' : 'disabled'}>${esc(t('tg_find'))}</button>
        <button class="btn sm dark" id="tgtest" ${tg.token && tg.chat_id ? '' : 'disabled'}>${esc(t('tg_test'))}</button></div>
      <div id="tgchats" style="margin-top:.5rem"></div>
    </div>
    <div class="card"><div class="spread"><h2>${esc(t('categories'))}</h2><a class="btn sm dark" href="#/categories">${esc(t('manage'))}</a></div>
      <p class="hint">${esc(t('categories_help'))}</p>
      <p class="small">${catOrdered().filter((c) => !c.parent_id).map((c) => esc(catName(c))).join(' · ') || esc(t('categories_empty'))}</p></div>

    <div class="card"><h2>${esc(t('suppliers'))}</h2>
      <div class="table-wrap"><table id="supt"><tr><th>${esc(t('name'))}</th><th>${esc(t('platform'))}</th><th>${esc(t('link'))}</th><th>${esc(t('contact'))}</th><th></th></tr>
      ${[...S.suppliers, {}].map((x) => `<tr data-id="${x.id || ''}"><td><input name="name" value="${esc(x.name || '')}" placeholder="${x.id ? '' : '+ ' + esc(t('new_supplier'))}"></td>
        <td><input name="platform" list="plats" value="${esc(x.platform || '')}"></td><td><input name="url" value="${esc(x.url || '')}"></td>
        <td><input name="contact" value="${esc(x.contact || '')}"></td><td><button class="btn sm" data-savesup>${esc(t('save'))}</button></td></tr>`).join('')}
      </table><datalist id="plats"><option value="1688"><option value="Pinduoduo"><option value="Taobao"><option value="Agent"><option value="Local"></datalist></div></div>

    <div class="card"><h2>${esc(t('users'))}</h2><p class="hint">${esc(t('users_help'))}</p>
      <table>${users.map((u) => `<tr><td>${esc(u.name)}<div class="hint">${esc(u.username)}</div></td><td>${esc(t('role_' + u.role))}</td>
        <td>${u.active ? `<span class="badge ok">${esc(t('active'))}</span>` : `<span class="badge">${esc(t('disabled'))}</span>`}</td>
        <td class="row">${u.id !== S.me.id ? `<button class="btn sm" data-toggle="${u.id}" data-active="${u.active}">${esc(t(u.active ? 'disable' : 'enable'))}</button><button class="btn sm" data-reset="${u.id}">${esc(t('reset_password'))}</button>${u.role === 'staff' ? `<button class="btn sm" data-perms="${u.id}">${esc(t('permissions'))}</button>` : ''}` : ''}</td></tr>
        ${u.role === 'staff' ? `<tr><td colspan="4" class="hint" style="border-top:0;padding-top:0">${esc(t('can_do'))}: ${u.perms.length ? u.perms.map((k) => esc(t('perm_' + k))).join(' · ') : esc(t('perm_none'))}</td></tr>` : ''}`).join('')}</table>
      <form id="uf" class="fields" style="margin-top:1rem">
        ${field('name', t('name'), '', 'required')}${field('username', t('username'), '', 'required autocapitalize="none"')}
        ${field('password', t('password'), '', 'required minlength="8" type="text" autocomplete="off"')}
        <div><label>${esc(t('role'))}</label><select name="role">${opt('staff', t('role_staff'))}${opt('owner', t('role_owner'))}</select></div>
        <div><label>&nbsp;</label><button class="btn dark">+ ${esc(t('add_user'))}</button></div>
      </form></div>
    ${pw}
  </div>`;
  bindPw();
  $('#sf').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    d.catalog_enabled = e.target.catalog_enabled.checked ? '1' : '0';
    try { S.settings = await api('/api/settings', { method: 'PUT', body: d }); toast(t('saved')); render(); } catch (err) { toast(err.message, true); }
  };
  const rowData = (tr) => Object.fromEntries($$('input', tr).map((i) => [i.name, i.value]));
  $$('[data-savesup]').forEach((b) => (b.onclick = async () => {
    const tr = b.closest('tr'), d = rowData(tr);
    if (!d.name) return;
    try { await api('/api/suppliers' + (tr.dataset.id ? '/' + tr.dataset.id : ''), { method: tr.dataset.id ? 'PATCH' : 'POST', body: d }); toast(t('saved')); render(); } catch (err) { toast(err.message, true); }
  }));
  $$('[data-toggle]').forEach((b) => (b.onclick = async () => {
    await api('/api/users/' + b.dataset.toggle, { method: 'PATCH', body: { active: b.dataset.active !== '1' } });
    render();
  }));
  $$('[data-perms]').forEach((b) => (b.onclick = () => permsDialog(users.find((u) => u.id == b.dataset.perms))));
  $$('[data-reset]').forEach((b) => (b.onclick = async () => {
    const pass = prompt(t('new_password'));
    if (!pass) return;
    try { await api('/api/users/' + b.dataset.reset, { method: 'PATCH', body: { password: pass } }); toast(t('saved')); } catch (err) { toast(err.message, true); }
  }));
  $('#tgfind').onclick = async () => {
    try {
      const chats = await api('/api/telegram/chats');
      $('#tgchats').innerHTML = chats.length ? chats.map((c) => `<div class="row small"><span class="grow">${esc(c.title)} <span class="hint">${esc(c.type)} · ${esc(c.id)}</span></span>
        <button class="btn sm" data-chat="${esc(c.id)}">${esc(t('tg_use'))}</button></div>`).join('') : `<p class="hint">${esc(t('tg_no_chats'))}</p>`;
      $$('[data-chat]').forEach((b) => (b.onclick = async () => {
        S.settings = await api('/api/settings', { method: 'PUT', body: { telegram_chat_id: b.dataset.chat } });
        toast(t('saved'));
        render();
      }));
    } catch (err) { toast(err.message, true); }
  };
  $('#tgtest').onclick = async () => {
    try { await api('/api/telegram/test', { method: 'POST' }); toast(t('tg_sent')); } catch (err) { toast(err.message, true); }
  };
  $('#uf').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/users', { method: 'POST', body: formData(e.target) }); toast(t('saved')); render(); } catch (err) { toast(err.message, true); }
  };
}
// Owner ticks what one staff member may do. Cost, suppliers, purchases and profit stay hidden whatever is ticked.
function permsDialog(u) {
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form method="dialog" class="stack" id="pf">
    <h2>${esc(t('permissions'))}: ${esc(u.name)}</h2>
    <p class="hint">${esc(t('permissions_help'))}</p>
    ${PERMS.map((k) => `<label class="row" style="gap:.6rem;margin:0;align-items:flex-start"><input type="checkbox" name="${k}" style="width:auto;margin-top:.2rem"${u.perms.includes(k) ? ' checked' : ''}>
      <span style="flex:1;min-width:0">${esc(t('perm_' + k))}<div class="hint">${esc(t('permh_' + k))}</div></span></label>`).join('')}
    <div class="row"><button class="btn primary" value="ok">${esc(t('save'))}</button><button class="btn ghost" value="cancel" formnovalidate>${esc(t('cancel'))}</button></div>
  </form>`;
  document.body.append(dlg);
  dlg.onclose = async () => {
    const perms = PERMS.filter((k) => $(`[name=${k}]`, dlg).checked);
    const ok = dlg.returnValue === 'ok';
    dlg.remove();
    if (!ok) return;
    try { await api('/api/users/' + u.id, { method: 'PATCH', body: { perms } }); toast(t('saved')); render(); } catch (err) { toast(err.message, true); }
  };
  dlg.showModal();
}

function bindPw() {
  $('#pwf').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/me/password', { method: 'POST', body: formData(e.target) }); toast(t('saved')); e.target.reset(); } catch (err) { toast(err.message, true); }
  };
}

// ---------- money (owner): COD settlement, expenses, profit & loss, stock report ----------
const EXPENSE_CATS = ['ads_facebook', 'ads_tiktok', 'ads_khmer24', 'packaging', 'delivery', 'rent', 'salary', 'utilities', 'platform_fees', 'other'];
const MONEY_TABS = ['cod', 'expenses', 'pnl', 'stock'];
const moneyTabs = () => MONEY_TABS.filter((k) => owner() || (k === 'cod' && can('cod_settle')) || (k === 'expenses' && can('expense_add')));
const thisMonth = () => todayYMD().slice(0, 7);
const ageDays = (sql) => Math.floor((Date.now() - parseDate(sql)) / 86400e3);

async function viewMoney(v) {
  const q = query();
  const tabs = moneyTabs();
  if (!tabs.length) throw new Error(t('err_owner_only'));
  const tab = tabs.includes(q.tab) ? q.tab : tabs[0];
  v.innerHTML = `<div class="stack">
    <h1>${esc(t('nav_money'))}</h1>
    <div class="chips">${tabs.map((k) => `<a class="chip ${k === tab ? 'on' : ''}" href="#/money?tab=${k}">${esc(t('tab_' + k))}</a>`).join('')}</div>
    <div id="mv"><p class="muted">${esc(t('loading'))}</p></div></div>`;
  const mv = $('#mv');
  if (tab === 'cod') return moneyCod(mv, q);
  if (tab === 'expenses') return moneyExpenses(mv, q);
  if (tab === 'pnl') return moneyPnl(mv, q);
  return moneyStock(mv);
}

async function moneyCod(mv, q) {
  const [open, history] = await Promise.all([api('/api/cod/open'), api('/api/cod/settlements')]);
  const courier = q.courier ?? (open.couriers[0]?.courier || '');
  const list = open.orders.filter((o) => (o.courier || '') === courier);
  mv.innerHTML = `<div class="stack">
    ${open.couriers.length ? `<div class="grid">${open.couriers.map((c) => `<a class="card stat" style="text-decoration:none;${(c.courier || '') === courier ? 'outline:2px solid var(--coral)' : ''}" href="#/money?tab=cod&courier=${encodeURIComponent(c.courier)}">
      <div class="label">${esc(c.courier || t('no_courier'))}</div><div class="value">${money(c.amount)}</div>
      <div class="sub">${c.parcels} ${esc(t('parcels'))} · ${esc(t('oldest'))} ${ageDays(c.oldest)} ${esc(t('days_short'))}</div></a>`).join('')}</div>` : `<p class="muted">${esc(t('cod_none_open'))}</p>`}
    ${list.length ? `<form id="sf" class="card stack">
      <h2>${esc(t('cod_settle_title'))}: ${esc(courier || t('no_courier'))}</h2>
      <p class="hint">${esc(t('cod_settle_help'))}</p>
      <div class="table-wrap"><table>
        <tr><th><input type="checkbox" id="all" checked aria-label="${esc(t('all'))}"></th><th>${esc(t('order'))}</th><th>${esc(t('customer'))}</th><th>${esc(t('tracking'))}</th><th class="num">${esc(t('balance_due'))}</th></tr>
        ${list.map((o) => `<tr><td><input type="checkbox" name="o" value="${o.id}" data-bal="${o.balance}" checked></td>
          <td><a href="#/orders/${o.id}" class="num">${esc(o.code)}</a><div class="hint">${badge(o.status)} ${esc(fmtDate(o.created_at, false))}</div></td>
          <td>${esc(o.customer_name || '')}<div class="hint num">${esc(o.phone || '')}</div></td><td class="small">${esc(o.tracking || '')}</td>
          <td class="num">${money(o.balance)}</td></tr>`).join('')}
      </table></div>
      <div class="fields">
        <div><label>${esc(t('cod_collected'))}</label><div class="stat"><div class="value" id="exp"></div></div></div>
        ${field('amount', t('cod_received'), '', 'type="number" step="0.01" min="0" required inputmode="decimal"')}
        <div><label>${esc(t('received_into'))}</label><select name="method">${opt('aba', t('pay_aba'))}${opt('cash', t('pay_cash'))}</select></div>
        ${field('received_at', t('date'), todayYMD(), 'type="date" required')}
        <div class="wide">${field('note', t('note'))}</div>
      </div>
      <p id="fees" class="hint"></p>
      <div><button class="btn primary">${esc(t('cod_record'))}</button></div>
    </form>` : ''}
    <div class="card" style="padding:0"><h2 style="padding:1rem 1rem 0">${esc(t('cod_history'))}</h2>
      ${history.length ? `<div class="table-wrap"><table><tr><th>${esc(t('date'))}</th><th>${esc(t('courier'))}</th><th class="num">${esc(t('parcels'))}</th><th class="num">${esc(t('cod_collected'))}</th><th class="num">${esc(t('cod_received'))}</th><th class="num">${esc(t('courier_fees'))}</th></tr>
        ${history.map((s) => `<tr><td class="small">${esc(s.received_at)}<div class="hint">${esc(t('pay_' + s.method))} · ${esc(s.user_name || '')}</div></td><td>${esc(s.courier || '')}</td>
          <td class="num">${s.parcels}</td><td class="num">${money(s.collected)}</td><td class="num"><b>${money(s.amount)}</b></td><td class="num">${money(s.fees)}</td></tr>`).join('')}</table></div>`
        : `<p class="muted" style="padding:0 1rem 1rem">${esc(t('no_data'))}</p>`}
    </div></div>`;
  const f = $('#sf');
  if (!f) return;
  const boxes = $$('input[name=o]', f);
  const expected = () => r2(boxes.filter((b) => b.checked).reduce((s, b) => s + n(b.dataset.bal), 0));
  const sync = () => {
    $('#exp').innerHTML = money(expected());
    if (!f.amount.dataset.touched) f.amount.value = expected().toFixed(2);
    const fees = r2(expected() - n(f.amount.value));
    $('#fees').innerHTML = fees > 0 ? `${esc(t('courier_fees'))}: <b>${money(fees)}</b> · ${esc(t('fees_split_help'))}` : fees < 0 ? `<span class="hint bad">${esc(t('err_amount_more_than_expected'))}</span>` : '';
  };
  boxes.forEach((b) => (b.onchange = sync));
  $('#all').onchange = (e) => { boxes.forEach((b) => (b.checked = e.target.checked)); sync(); };
  f.amount.oninput = () => { f.amount.dataset.touched = '1'; sync(); };
  sync();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const order_ids = boxes.filter((b) => b.checked).map((b) => Number(b.value));
    if (!order_ids.length) return toast(t('err_no_items'), true);
    const d = formData(f);
    const fees = r2(expected() - n(d.amount));
    if (!confirm(t('cod_confirm').replace('{n}', order_ids.length).replace('{a}', moneyText(d.amount)).replace('{f}', moneyText(fees)))) return;
    try {
      await api('/api/cod/settlements', { method: 'POST', body: { courier, order_ids, amount: d.amount, method: d.method, received_at: d.received_at, note: d.note } });
      toast(t('saved'));
      render();
    } catch (err) { toast(err.message, true); }
  };
}

async function moneyExpenses(mv, q) {
  const month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : thisMonth();
  const r = await api('/api/expenses?month=' + month);
  const byCat = {};
  for (const e of r.expenses) byCat[e.category] = r2((byCat[e.category] || 0) + e.amount);
  const form = (e = {}) => `<form id="ef" class="card stack" data-id="${e.id || ''}">
    <h2>${esc(t(e.id ? 'edit_expense' : 'add_expense'))}</h2>
    <div class="fields">
      ${field('spent_at', t('date'), e.spent_at || todayYMD(), 'type="date" required')}
      <div><label>${esc(t('category'))}</label><select name="category">${EXPENSE_CATS.map((c) => opt(c, t('exp_' + c), e.category)).join('')}</select></div>
      ${field('amount', t('amount_usd'), e.amount ?? '', 'type="number" step="0.01" min="0.01" required inputmode="decimal"')}
      <div><label>${esc(t('paid_from'))}</label><select name="method">${opt('aba', t('pay_aba'), e.method)}${opt('cash', t('pay_cash'), e.method)}</select></div>
      <div class="wide">${field('note', t('note'), e.note)}</div>
      <div><label>${esc(t('receipt_photo'))}</label><input type="file" name="photo" accept="image/*"></div>
    </div>
    <div class="row"><button class="btn primary">${esc(t('save'))}</button>${e.id ? `<a class="btn ghost" href="#/money?tab=expenses&month=${month}">${esc(t('cancel'))}</a><span class="grow"></span><button type="button" class="btn danger sm" id="del">${esc(t('delete'))}</button>` : ''}</div>
  </form>`;
  mv.innerHTML = `<div class="stack">
    <form id="mf" class="row"><label style="margin:0">${esc(t('month'))}</label><input type="month" name="month" value="${month}" style="width:auto"></form>
    <div class="grid">
      <div class="card stat"><div class="label">${esc(t('expenses_total'))}</div><div class="value">${money(r.total)}</div><div class="sub">${r.expenses.length} ${esc(t('entries'))}</div></div>
      ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, a]) => `<div class="card stat"><div class="label">${esc(t('exp_' + c))}</div><div class="value">${money(a)}</div></div>`).join('')}
    </div>
    ${r.own ? `<p class="hint">${esc(t('own_expenses_only'))}</p>` : ''}
    <div id="formwrap">${form()}</div>
    <div class="card" style="padding:0">${r.expenses.length ? `<div class="table-wrap"><table>
      <tr><th>${esc(t('date'))}</th><th>${esc(t('category'))}</th><th>${esc(t('note'))}</th><th class="num">${esc(t('amount_usd'))}</th><th></th></tr>
      ${r.expenses.map((e) => `<tr${r.own ? '' : ` class="link" data-edit="${e.id}"`}><td class="small">${esc(e.spent_at)}</td><td>${esc(t('exp_' + e.category))}<div class="hint">${esc(t('pay_' + e.method))} · ${esc(e.user_name || '')}</div></td>
        <td class="small">${esc(e.note || '')}</td><td class="num">${money(e.amount)}</td>
        <td>${e.photo_key ? `<a href="/photo/${encodeURIComponent(e.photo_key)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">🧾</a>` : ''}</td></tr>`).join('')}
    </table></div>` : `<p class="muted" style="padding:1rem">${esc(t('no_expenses'))}</p>`}</div></div>`;
  $('#mf').month.onchange = (e) => go(`#/money?tab=expenses&month=${e.target.value}`);
  const bindForm = () => {
    const f = $('#ef');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const d = formData(f);
      const file = f.photo.files[0];
      delete d.photo;
      try {
        const id = f.dataset.id;
        const res = await api('/api/expenses' + (id ? '/' + id : ''), { method: id ? 'PATCH' : 'POST', body: d });
        if (file) await api(`/api/expenses/${id || res.id}/photo`, { method: 'PUT', body: await shrinkImage(file), raw: true, type: 'image/jpeg' });
        toast(t('saved'));
        render();
      } catch (err) { toast(err.message, true); }
    };
    const del = $('#del');
    if (del) del.onclick = async () => {
      if (!confirm(t('confirm_delete'))) return;
      await api('/api/expenses/' + f.dataset.id, { method: 'DELETE' });
      toast(t('saved'));
      render();
    };
  };
  bindForm();
  $$('[data-edit]').forEach((tr) => (tr.onclick = () => {
    $('#formwrap').innerHTML = form(r.expenses.find((e) => e.id == tr.dataset.edit));
    bindForm();
    $('#formwrap').scrollIntoView({ behavior: 'smooth' });
  }));
}

async function moneyPnl(mv, q) {
  const month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : thisMonth();
  const r = await api('/api/reports/pnl?month=' + month);
  const cats = EXPENSE_CATS.filter((c) => r.rows.some((m) => m.expenses[c]));
  const row = (label, get, opts = {}) => `<tr${opts.strong ? ' style="font-weight:700"' : ''}><td${opts.indent ? ' style="padding-left:1.2rem"' : ''}>${esc(label)}</td>
    ${r.rows.map((m) => `<td class="num">${opts.raw ? get(m) : money(get(m))}</td>`).join('')}</tr>`;
  const margin = (m) => (m.sales + m.delivery_fees > 0 ? pct(m.net_profit / (m.sales + m.delivery_fees)) : '–');
  const cash = r.cash_in;
  const cashTotal = Object.values(cash).reduce((s, x) => s + x, 0);
  mv.innerHTML = `<div class="stack">
    <form id="mf" class="row"><label style="margin:0">${esc(t('month'))}</label><input type="month" name="month" value="${month}" style="width:auto"></form>
    <div class="grid">
      <div class="card stat"><div class="label">${esc(t('net_profit'))} · ${esc(month)}</div><div class="value">${money(r.rows[0].net_profit)}</div><div class="sub">${esc(t('net_margin'))} ${margin(r.rows[0])}</div></div>
      <div class="card stat"><div class="label">${esc(t('gross_profit'))}</div><div class="value">${money(r.rows[0].gross_profit)}</div><div class="sub">${r.rows[0].orders} ${esc(t('orders_unit'))}</div></div>
      <div class="card stat"><div class="label">${esc(t('expenses_total'))}</div><div class="value">${money(r.rows[0].expenses_total)}</div></div>
      <div class="card stat"><div class="label">${esc(t('cash_in_month'))}</div><div class="value">${money(cashTotal)}</div>
        <div class="sub">${Object.entries(cash).map(([k, a]) => `${esc(t(k === 'cod_fees' ? 'courier_fees' : k === 'refunds' ? 'refunds' : 'pay_' + k))} ${money(a)}`).join(' · ')}</div></div>
    </div>
    <div class="card" style="padding:0"><h2 style="padding:1rem 1rem 0">${esc(t('pnl_title'))}</h2><div class="table-wrap"><table>
      <tr><th></th>${r.rows.map((m) => `<th class="num">${esc(m.month)}</th>`).join('')}</tr>
      ${row(t('orders_unit'), (m) => m.orders, { raw: true })}
      ${row(t('pnl_sales'), (m) => m.sales)}
      ${row(t('pnl_delivery_fees'), (m) => m.delivery_fees)}
      ${row(t('pnl_cogs'), (m) => -m.cogs)}
      ${row(t('delivery_cost'), (m) => -m.delivery_cost)}
      ${row(t('gross_profit'), (m) => m.gross_profit, { strong: true })}
      ${cats.map((c) => row(t('exp_' + c), (m) => -(m.expenses[c] || 0), { indent: true })).join('')}
      ${row(t('expenses_total'), (m) => -m.expenses_total)}
      ${row(t('net_profit'), (m) => m.net_profit, { strong: true })}
      ${row(t('net_margin'), margin, { raw: true })}
    </table></div><p class="hint" style="padding:0 1rem 1rem">${esc(t('pnl_help'))}</p></div>
    <div class="card"><h2>${esc(t('channel_profit'))} · ${esc(month)}</h2>
      ${r.channels.length ? `<div class="table-wrap"><table><tr><th>${esc(t('channel'))}</th><th class="num">${esc(t('orders_unit'))}</th><th class="num">${esc(t('gross_profit'))}</th><th class="num">${esc(t('ad_spend'))}</th><th class="num">${esc(t('after_ads'))}</th></tr>
        ${r.channels.map((c) => `<tr><td>${esc(t('ch_' + c.channel))}</td><td class="num">${c.orders}</td><td class="num">${money(c.gross_profit)}</td><td class="num">${money(c.ads)}</td>
          <td class="num"><b style="color:${c.after_ads < 0 ? 'var(--bad)' : 'inherit'}">${money(c.after_ads)}</b></td></tr>`).join('')}</table></div>
        <p class="hint">${esc(t('channel_profit_help'))}</p>` : `<p class="muted">${esc(t('no_data'))}</p>`}
    </div></div>`;
  $('#mf').month.onchange = (e) => go(`#/money?tab=pnl&month=${e.target.value}`);
}

async function moneyStock(mv) {
  const r = await api('/api/reports/stock');
  mv.innerHTML = `<div class="stack">
    <div class="card"><h2>${esc(t('reorder_now'))}</h2>
      <p class="hint">${esc(t('reorder_help').replace('{n}', r.lead_time))} <a href="#/settings">${esc(t('nav_settings'))}</a></p>
      ${r.reorder.length ? `<div class="table-wrap"><table>
        <tr><th>${esc(t('product'))}</th><th class="num">${esc(t('on_hand'))}</th><th class="num">${esc(t('per_day'))}</th><th class="num">${esc(t('days_left_col'))}</th><th class="num">${esc(t('incoming'))}</th><th class="num">${esc(t('suggest_qty'))}</th><th></th></tr>
        ${r.reorder.map((x) => `<tr><td><a href="#/products/${x.product_id}">${esc(pname(x))}</a><div class="hint">${esc(x.sku)} ${esc(x.option || '')}</div></td>
          <td class="num">${x.stock}</td><td class="num">${x.daily}</td><td class="num"><b>${x.days_left}</b></td>
          <td class="num">${x.incoming || '–'}${x.next_eta ? `<div class="hint">${esc(x.next_eta)}</div>` : ''}</td>
          <td class="num"><b>${x.suggest_qty}</b></td>
          <td><a class="btn sm" href="#/purchases/new?variant=${x.id}&qty=${x.suggest_qty}">${esc(t('reorder'))}</a></td></tr>`).join('')}</table></div>`
        : `<p class="muted">${esc(t('reorder_none'))}</p>`}
    </div>
    <div class="grid">${r.buckets.map((b) => `<div class="card stat"><div class="label">${esc(t('idle_over').replace('{n}', b.days))}</div><div class="value">${money(b.value)}</div><div class="sub">${b.skus} SKU</div></div>`).join('')}</div>
    <div class="card"><h2>${esc(t('dead_stock'))}</h2><p class="hint">${esc(t('dead_stock_help'))}</p>
      ${r.dead.length ? `<div class="table-wrap"><table>
        <tr><th>${esc(t('product'))}</th><th class="num">${esc(t('on_hand'))}</th><th class="num">${esc(t('idle_days'))}</th><th>${esc(t('last_sale'))}</th><th class="num">${esc(t('money_tied'))}</th></tr>
        ${r.dead.map((x) => `<tr class="link" data-href="#/products/${x.product_id}"><td>${esc(pname(x))}<div class="hint">${esc(x.sku)} ${esc(x.option || '')}</div></td>
          <td class="num">${x.stock}</td><td class="num"><span class="badge ${x.bucket >= 90 ? 'bad' : 'warn'}">${x.idle_days}</span></td>
          <td class="small">${x.last_sale ? esc(fmtDate(x.last_sale, false)) : esc(t('never_sold'))}</td><td class="num">${money(x.value)}</td></tr>`).join('')}</table></div>`
        : `<p class="muted">${esc(t('dead_none'))}</p>`}
    </div></div>`;
  bindRowLinks(mv);
}

// ---------- price list: retail or wholesale, print or copy as text for Telegram/Messenger ----------
async function viewPriceList(v) {
  const q = query();
  const tier = q.tier === 'wholesale' ? 'wholesale' : 'retail';
  const cat = q.cat || '';
  const products = (await loadProducts(true)).filter((p) => inCat(p.category_id, cat) && p.variants.some((x) => x.active));
  const priceOf = (x) => (tier === 'wholesale' && x.wholesale_price > 0 ? x.wholesale_price : x.retail_price);
  const avail = (x) => (x.stock > 0 ? t('available') : x.incoming > 0 ? t('preorder_eta').replace('{d}', x.next_eta || '…') : t('out_of_stock'));
  const href = (o) => '#/pricelist?' + new URLSearchParams({ tier, cat, ...o });
  const shop = shopName();
  const text = () => [
    `${shop} · ${t(tier === 'wholesale' ? 'price_list_wholesale' : 'price_list_retail')} · ${todayYMD()}`,
    tier === 'wholesale' ? t('min_qty_line').replace('{n}', S.settings.wholesale_min_qty) : null,
    '',
    ...products.flatMap((p) => [
      `▪️ ${pname(p)}`,
      ...p.variants.filter((x) => x.active && priceOf(x) > 0).map((x) => `   ${x.option || ''} ${moneyText(priceOf(x))} (${khr(priceOf(x))}) · ${avail(x)}`),
    ]),
    '',
    [S.settings.shop_phone, S.settings.shop_telegram].filter(Boolean).join(' · '),
  ].filter((l) => l !== null).join('\n');
  v.innerHTML = `<div class="stack">
    <div class="spread noprint"><h1>${esc(t('price_list'))}</h1>
      <div class="row"><button class="btn" id="copy">${esc(t('copy_text'))}</button><button class="btn dark" id="print">${esc(t('print'))}</button></div></div>
    <div class="row noprint">
      <div class="chips">${['retail', 'wholesale'].map((k) => `<a class="chip ${tier === k ? 'on' : ''}" href="${href({ tier: k })}">${esc(t('tier_' + k))}</a>`).join('')}</div>
      <select id="cat" style="width:auto"><option value="">${esc(t('all_categories'))}</option>${catOptions(cat, (c) => c.active || String(c.id) === cat)}</select>
    </div>
    <div class="card">
      <div class="spread"><div><h2 style="margin:0">${esc(shop)}</h2><div class="muted small">${esc(t(tier === 'wholesale' ? 'price_list_wholesale' : 'price_list_retail'))} · ${esc(todayYMD())}</div></div>
        <div class="small muted right">${esc(S.settings.shop_phone || '')}<br>${esc(S.settings.shop_telegram || '')}</div></div>
      ${tier === 'wholesale' ? `<p class="hint">${esc(t('min_qty_line').replace('{n}', S.settings.wholesale_min_qty))}</p>` : ''}
      <div class="table-wrap"><table>
        ${products.map((p) => p.variants.filter((x) => x.active).map((x, i) => `<tr>
          <td style="width:60px">${i === 0 ? photo(p.photo_key) : ''}</td>
          <td>${i === 0 ? `<b>${esc(pname(p))}</b><br>` : ''}<span class="small">${esc(x.option || '')}</span> <span class="hint">${esc(x.sku)}</span></td>
          <td class="small">${esc(avail(x))}</td>
          <td class="num"><b>${money(priceOf(x))}</b><div class="hint">${khr(priceOf(x))}</div></td></tr>`).join('')).join('')}
      </table></div>
    </div></div>`;
  $('#cat').onchange = (e) => go(href({ cat: e.target.value }));
  $('#print').onclick = () => window.print();
  $('#copy').onclick = async () => {
    try { await navigator.clipboard.writeText(text()); toast(t('copied')); } catch { prompt(t('copy_text'), text()); }
  };
}

// ---------- printed documents: invoice / receipt (one language per document) and parcel labels ----------
// Text in a fixed language, whatever the screen language is: a document is either Khmer or English, never mixed.
const tl = (lang, k) => DICT[lang][k] ?? DICT.en[k] ?? '';

async function viewInvoice(v, id) {
  const q = query();
  const lang = q.lang === 'en' ? 'en' : 'km';
  const o = await api('/api/orders/' + id);
  const T = (k) => tl(lang, k);
  const nm = (i) => (lang === 'en' && i.name_en ? i.name_en : i.name_km);
  const balance = r2(o.total - o.paid_amount);
  const title = T(balance <= 0.005 ? 'doc_receipt' : 'doc_invoice');
  const day = (parseDate(o.created_at) || new Date()).toISOString().slice(0, 10);
  const s = S.settings;
  v.innerHTML = `<div class="stack">
    <div class="row noprint">
      <a class="btn ghost" href="#/orders/${o.id}">← ${esc(o.code)}</a><span class="grow"></span>
      ${['km', 'en'].map((l) => `<a class="chip ${l === lang ? 'on' : ''}" href="#/orders/${o.id}/invoice?lang=${l}">${l === 'km' ? 'ខ្មែរ' : 'English'}</a>`).join('')}
      <button class="btn dark" id="print">${esc(t('print'))}</button>
    </div>
    <article class="doc card" lang="${lang}">
      <div class="spread" style="align-items:flex-start">
        <div><div class="doc-shop">${esc(shopName())}</div>
          <div class="small">${esc(s.shop_address || '')}</div><div class="small num">${esc(s.shop_phone || '')}</div></div>
        <div class="right"><div class="doc-title">${esc(title)}</div>
          <div class="small">${esc(T('doc_no'))}: <b class="num">${esc(o.code)}</b></div><div class="small">${esc(T('date'))}: <span class="num">${day}</span></div></div>
      </div>
      <div class="doc-to"><div class="hint">${esc(T('doc_bill_to'))}</div>
        <b>${esc(o.customer?.name || '')}</b> <span class="num">${esc(o.customer?.phone || '')}</span><br>
        <span class="small">${esc([o.address, o.province].filter(Boolean).join(', '))}</span></div>
      <table class="doc-table">
        <tr><th>#</th><th>${esc(T('doc_item'))}</th><th class="num">${esc(T('qty'))}</th><th class="num">${esc(T('doc_unit_price'))}</th><th class="num">${esc(T('doc_amount'))}</th></tr>
        ${o.items.map((i, k) => `<tr><td class="num">${k + 1}</td><td>${esc(nm(i))}${i.option ? ` <span class="small">(${esc(i.option)})</span>` : ''}</td>
          <td class="num">${i.qty}</td><td class="num">${money(i.unit_price)}</td><td class="num">${money(i.qty * i.unit_price)}</td></tr>`).join('')}
      </table>
      <div class="totals">
        <div><span>${esc(T('subtotal'))}</span>${money(o.subtotal)}</div>
        ${o.discount ? `<div><span>${esc(T('discount'))}</span>${money(-o.discount)}</div>` : ''}
        ${o.delivery_fee ? `<div><span>${esc(T('doc_delivery'))}</span>${money(o.delivery_fee)}</div>` : ''}
        <div class="big"><span>${esc(T('total'))}</span>${money(o.total)}</div>
        <div class="small"><span></span><span>${khr(o.total)}</span></div>
        <div><span>${esc(T('paid'))}</span>${money(o.paid_amount)}</div>
        ${balance > 0.005 ? `<div><b>${esc(T('balance_due'))}</b><b>${money(balance)}</b></div>` : ''}
      </div>
      <p class="small" style="margin-top:1.5rem">${esc(T('payment'))}: ${esc(T('pay_' + o.payment_method))}</p>
      <p class="doc-thanks">${esc(T('doc_thanks'))}</p>
    </article></div>`;
  $('#print').onclick = () => window.print();
}

async function viewLabels(v) {
  const q = query();
  const status = ['new', 'confirmed', 'packed'].includes(q.status) ? q.status : 'packed';
  const list = await api('/api/orders?status=' + status);
  const T = (k) => tl('km', k); // couriers in Cambodia read Khmer
  const s = S.settings;
  v.innerHTML = `<div class="stack">
    <div class="spread noprint"><h1>${esc(t('labels'))}</h1><button class="btn dark" id="print">${esc(t('print'))}</button></div>
    <div class="chips noprint">${['new', 'confirmed', 'packed'].map((k) => `<a class="chip ${k === status ? 'on' : ''}" href="#/labels?status=${k}">${esc(t('st_' + k))}</a>`).join('')}</div>
    <p class="hint noprint">${esc(t('labels_help'))}</p>
    ${list.length ? `<div class="labels">${list.map((o) => {
      const due = r2(o.total - o.paid_amount);
      return `<label class="lbl"><input type="checkbox" class="noprint" checked>
        <div class="lbl-from">${esc(T('label_from'))}: ${esc(shopName())} · <span class="num">${esc(s.shop_phone || '')}</span></div>
        <div class="lbl-to">${esc(o.customer_name || '')}</div>
        <div class="lbl-phone num">${esc(o.phone || '')}</div>
        <div class="lbl-addr">${esc([o.address, o.province].filter(Boolean).join(', '))}</div>
        <div class="spread lbl-foot"><span class="num">${esc(o.code)} · ${o.units || 0} ${esc(T('pcs'))}${o.courier ? ' · ' + esc(o.courier) : ''}</span>
          <span class="lbl-cod">${due <= 0.005 ? esc(T('label_paid')) : `${o.payment_method === 'cod' ? 'COD' : esc(T('balance_due'))} ${moneyText(due)}<small> ${khr(due)}</small>`}</span></div>
      </label>`;
    }).join('')}</div>` : `<p class="muted">${esc(t('no_orders'))}</p>`}
  </div>`;
  // Unticked labels are not printed.
  $$('.lbl input').forEach((cb) => (cb.onchange = () => cb.closest('.lbl').classList.toggle('skip', !cb.checked)));
  $('#print').onclick = () => window.print();
}

// ---------- routes ----------
const ROUTES = [
  [/^\/$/, viewDashboard],
  [/^\/orders$/, viewOrders],
  [/^\/orders\/new$/, viewOrderNew],
  [/^\/orders\/(\d+)$/, viewOrder],
  [/^\/orders\/(\d+)\/items$/, viewOrderItems],
  [/^\/products$/, viewProducts],
  [/^\/products\/(new|\d+)$/, viewProduct],
  [/^\/purchases$/, viewPurchases],
  [/^\/purchases\/new$/, (v) => viewPurchaseForm(v)],
  [/^\/purchases\/(\d+)\/edit$/, viewPurchaseForm],
  [/^\/purchases\/(\d+)$/, viewPurchase],
  [/^\/customers$/, viewCustomers],
  [/^\/customers\/(\d+)$/, viewCustomer],
  [/^\/settings$/, viewSettings],
  [/^\/categories$/, viewCategories],
  [/^\/money$/, viewMoney],
  [/^\/pricelist$/, viewPriceList],
  [/^\/orders\/(\d+)\/invoice$/, viewInvoice],
  [/^\/labels$/, viewLabels],
];

window.addEventListener('hashchange', render);
boot().catch(() => render());
