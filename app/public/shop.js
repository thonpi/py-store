// Public shop: no login. List from /api/public/catalog, one product from /api/public/products/:id.
// A product's page is /shop?p=<id> (shareable). Customers order through the shop's Telegram chat
// with the order message already written.
const DICT = {
  km: {
    search: 'ស្វែងរកទំនិញ…', all: 'ទាំងអស់', in: 'មានស្តុក', out: 'អស់ពីស្តុក', from: 'ចាប់ពី', products: 'មុខទំនិញ',
    call: 'ហៅទូរស័ព្ទ', off: 'ហាងមិនទាន់បើកនៅឡើយទេ។', none: 'រកមិនឃើញទំនិញ', back: 'ទំនិញទាំងអស់', gone: 'ទំនិញនេះមិនមានទៀតទេ។',
    option: 'ជ្រើសរើស', qty: 'ចំនួន', order_tg: 'កម្ម៉ង់តាម Telegram', ask_tg: 'សួរតាម Telegram', order_chat: 'កម្ម៉ង់តាមការជជែក',
    order_hint: 'សារកម្ម៉ង់សរសេររួចហើយ គ្រាន់តែចុច "ផ្ញើ"', copied: 'បានចម្លងសារ — បិទភ្ជាប់ក្នុងការជជែក ហើយចុចផ្ញើ',
    copied_tg: 'សារក៏ត្រូវបានចម្លងដែរ — បើការជជែកទទេ សូមបិទភ្ជាប់វា',
    desc: 'ព័ត៌មានលម្អិត', photos: 'រូប', perk1: '🚚 ដឹកជញ្ជូនទូទាំងប្រទេស', perk2: '💵 ទូទាត់ពេលទទួលទំនិញ (COD) ឬ ABA',
    msg_hi: 'សួស្តី {shop}! ខ្ញុំចង់កម្ម៉ង់៖', msg_ask: 'សួស្តី {shop}! ខ្ញុំចង់សួរអំពី៖', msg_opt: 'ជម្រើស', msg_qty: 'ចំនួន', msg_price: 'តម្លៃ',
  },
  en: {
    search: 'Search products…', all: 'All', in: 'In stock', out: 'Sold out', from: 'from', products: 'products',
    call: 'Call', off: 'The shop is not open yet.', none: 'No products found', back: 'All products', gone: 'This product is no longer available.',
    option: 'Choose', qty: 'Quantity', order_tg: 'Order on Telegram', ask_tg: 'Ask on Telegram', order_chat: 'Order in chat',
    order_hint: 'Your order message is written for you — just press Send', copied: 'Message copied — paste it in the chat and send',
    copied_tg: 'The message is copied too — if the chat is empty, paste it',
    desc: 'Details', photos: 'photos', perk1: '🚚 Delivery nationwide', perk2: '💵 Cash on delivery (COD) or ABA',
    msg_hi: 'Hello {shop}! I would like to order:', msg_ask: 'Hello {shop}! I would like to ask about:', msg_opt: 'Option', msg_qty: 'Quantity', msg_price: 'Price',
  },
};
let lang = localStorage.getItem('pys_shop_lang') || 'km';
const t = (k) => DICT[lang][k];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

let D = null;          // catalogue
let shop = null;       // shop details (from either endpoint)
const view = { cat: '', q: '', scroll: 0 };
let current = null;    // product page state

const money = (x) => `$${Number(x).toFixed(2)}`;
const khr = (x) => `${(Math.round((x * ((shop && shop.khr_rate) || 4000)) / 100) * 100).toLocaleString('en-US')}៛`;
const name = (p) => (lang === 'en' && p.name_en ? p.name_en : p.name_km);
const photoUrl = (key) => `/pub/photo/${encodeURIComponent(key)}`;
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');
// The shop's Telegram, however it was typed in Settings: https://t.me/x, t.me/x, @x or x.
function telegramUrl(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (/^https?:\/\/(t\.me|telegram\.me)\//i.test(s)) return s.replace(/^http:/i, 'https:');
  const u = s.replace(/^(t\.me\/|telegram\.me\/|@)/i, '');
  return /^[A-Za-z0-9_]{4,32}$/.test(u) ? `https://t.me/${u}` : '';
}
const shopParts = () => {
  const n = (shop && shop.name) || 'PY Store';
  const [a, ...b] = n.split(/\s+-\s+/);
  return [a, b.join(' - ')];
};

const ICON = {
  tg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.3 18.7 19.4c-.2 1.1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.4-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13 1.4 11.5c-1-.3-1.1-1 .2-1.5L20.5 2.8c.9-.3 1.7.2 1.4 1.5Z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12Z"/></svg>',
};
// The shop's mark: a smiling shopping bag with the first word of the shop name (sales/brand).
const bag = (text, { body = '#FFC233', handle = '#FFC233', ink = '#0D3B30', holes = '#14735A' } = {}) => `<svg viewBox="0 0 200 210" aria-hidden="true">
  <path d="M66 74 V56 a34 34 0 0 1 68 0 V74" fill="none" stroke="${handle}" stroke-width="15" stroke-linecap="round"/>
  <rect x="18" y="62" width="164" height="144" rx="30" fill="${body}"/>
  <circle cx="66" cy="80" r="7.5" fill="${holes}"/><circle cx="134" cy="80" r="7.5" fill="${holes}"/>
  ${text ? `<text x="100" y="158" text-anchor="middle" font-family="Fredoka, sans-serif" font-weight="700" font-size="${text.length > 2 ? 58 : 76}" fill="${ink}">${esc(text)}</text>` : ''}
  <path d="M74 176 q26 16 52 0" fill="none" stroke="${ink}" stroke-width="8" stroke-linecap="round"/></svg>`;

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'show';
  clearTimeout(toast.tm);
  toast.tm = setTimeout(() => (el.className = ''), 3200);
}

// ---------- header, footer ----------
function chrome() {
  document.documentElement.lang = lang;
  $('#lang').textContent = lang === 'km' ? 'EN' : 'ខ្មែរ';
  const [a, b] = shopParts();
  $('#mark').innerHTML = bag(a.split(/\s+/)[0].slice(0, 3));
  $('#n1').textContent = a;
  $('#n2').textContent = b;
  $('#n2').hidden = !b;
  if (!shop) return;
  const tg = telegramUrl(shop.telegram);
  $('#contact').innerHTML = [
    tg ? `<a class="btn light" href="${esc(tg)}" target="_blank" rel="noopener">${ICON.tg} Telegram</a>` : '',
    !tg && safeUrl(shop.messenger) ? `<a class="btn light" href="${esc(shop.messenger)}" target="_blank" rel="noopener">${ICON.chat} Messenger</a>` : '',
    shop.phone ? `<a class="btn ghost" href="tel:${esc(shop.phone.replace(/\s/g, ''))}">${ICON.phone} ${esc(shop.phone)}</a>` : '',
  ].join('');
  $('#foot').innerHTML = `<span>© ${new Date().getFullYear()} ${esc(shop.name || '')}</span><span>${esc(t('perk1'))} · ${esc(t('perk2'))}</span>`;
}

// ---------- list ----------
const catOf = (id) => D.categories.find((c) => c.id === id);
const topOf = (id) => { const c = catOf(id); return c ? (c.parent_id && catOf(c.parent_id) ? c.parent_id : c.id) : null; };
const cname = (c) => (c ? (lang === 'en' && c.name_en ? c.name_en : c.name) : '');

function card(p) {
  const prices = p.variants.map((v) => v.price);
  const min = Math.min(...prices), max = Math.max(...prices);
  const inStock = p.variants.some((v) => v.availability === 'in');
  const opts = p.variants.map((v) => v.option).filter(Boolean);
  return `<a class="card${inStock ? '' : ' sold'}" href="/shop?p=${p.id}" data-p="${p.id}">
    <div class="img">${p.photo_key ? `<img src="${photoUrl(p.photo_key)}" alt="${esc(name(p))}" loading="lazy">` : `<div class="noimg">${bag('', { body: '#14735A', handle: '#14735A', ink: '#14735A', holes: '#FFF7E8' })}</div>`}
      ${p.photos > 1 ? `<span class="pill n">📷 ${p.photos}</span>` : ''}${inStock ? '' : `<span class="pill out">${esc(t('out'))}</span>`}</div>
    <div class="body">
      ${p.category_id ? `<span class="cat">${esc(cname(catOf(p.category_id)))}</span>` : ''}
      <span class="name">${esc(name(p))}</span>
      ${opts.length > 1 ? `<div class="opts">${opts.slice(0, 3).map((o) => `<span>${esc(o)}</span>`).join('')}${opts.length > 3 ? `<span>+${opts.length - 3}</span>` : ''}</div>` : ''}
      <div class="price">${min < max ? `<span class="from">${esc(t('from'))}</span>` : ''}<b>${money(min)}</b><span class="riel">${khr(min)}</span></div>
      <span class="stock${inStock ? '' : ' out'}">${esc(t(inStock ? 'in' : 'out'))}</span>
    </div></a>`;
}

function filtered() {
  const q = view.q.trim().toLowerCase();
  return D.products.filter((p) => (!view.cat || String(topOf(p.category_id)) === view.cat) &&
    (!q || [p.name_km, p.name_en, cname(catOf(p.category_id)), ...p.variants.map((v) => v.option)].some((x) => String(x || '').toLowerCase().includes(q))));
}

function renderGrid() {
  const list = filtered();
  $('#count').textContent = `${list.length} ${t('products')}`;
  $('#grid').innerHTML = list.map(card).join('');
  $('#none').hidden = list.length > 0;
  $$('.chip').forEach((c) => c.classList.toggle('on', c.dataset.cat === view.cat));
}

function renderList() {
  current = null;
  document.title = (shop && shop.name) || 'PY Store';
  const used = new Set(D.products.map((p) => topOf(p.category_id)).filter(Boolean));
  const chips = D.categories.filter((c) => !c.parent_id && used.has(c.id));
  $('#shop').innerHTML = `
    <div class="bar" id="bar"><label class="search">${ICON.search}<input id="q" type="search" placeholder="${esc(t('search'))}" value="${esc(view.q)}" aria-label="${esc(t('search'))}"></label>
      ${chips.length > 1 ? `<div class="chips">${[{ id: '', name: t('all') }, ...chips].map((c) => `<button type="button" class="chip" data-cat="${c.id}">${esc(c.id ? cname(c) : c.name)}</button>`).join('')}</div>` : ''}</div>
    <p class="count" id="count"></p>
    <div class="grid" id="grid"></div>
    <p class="empty" id="none" hidden>${esc(t('none'))}</p>`;
  renderGrid();
  $('#q').oninput = (e) => { view.q = e.target.value; renderGrid(); };
  $$('.chip').forEach((c) => (c.onclick = () => { view.cat = c.dataset.cat; renderGrid(); }));
  window.scrollTo(0, view.scroll);
}

// ---------- product page ----------
function orderMessage(p, v, qty, ask) {
  const url = `${location.origin}/shop?p=${p.id}`;
  const head = t(ask ? 'msg_ask' : 'msg_hi').replace('{shop}', shop.name || '');
  const lines = [head, `🛍️ ${name(p)}`];
  if (v && v.option) lines.push(`▪️ ${t('msg_opt')}: ${v.option}`);
  if (!ask) {
    lines.push(`▪️ ${t('msg_qty')}: ${qty}`);
    lines.push(`▪️ ${t('msg_price')}: ${money(v.price)}${qty > 1 ? ` × ${qty} = ${money(v.price * qty)}` : ''} (${khr(v.price * qty)})`);
  }
  lines.push(`🔗 ${url}`);
  return lines.join('\n');
}

function renderProduct() {
  const p = current.p;
  const v = p.variants[current.vi];
  const inStock = v.availability === 'in';
  const tg = telegramUrl(shop.telegram);
  const chat = tg || safeUrl(shop.messenger);
  document.title = `${name(p)} · ${shop.name || ''}`;
  const pics = p.photos.length ? p.photos : [];
  $('#shop').innerHTML = `
    <a class="back" href="/shop" id="back">← ${esc(t('back'))}</a>
    <div class="detail">
      <div class="gallery">
        <div class="gwrap"><div class="track" id="track">${pics.length ? pics.map((k, i) => `<img src="${photoUrl(k)}" alt="${esc(name(p))} ${i + 1}" ${i ? 'loading="lazy"' : ''}>`).join('')
          : `<div class="noimg">${bag('', { body: '#14735A', handle: '#14735A', ink: '#14735A', holes: '#FFF7E8' })}</div>`}</div>
          ${pics.length > 1 ? `<button class="nav prev" type="button" data-go="-1" aria-label="‹">‹</button><button class="nav next" type="button" data-go="1" aria-label="›">›</button>
          <div class="dots">${pics.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>` : ''}</div>
        ${pics.length > 1 ? `<div class="thumbs">${pics.map((k, i) => `<button type="button" data-i="${i}"${i ? '' : ' class="on"'}><img src="${photoUrl(k)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
      </div>
      <div class="info">
        ${p.category_id && D ? `<span class="cat">${esc(cname(catOf(p.category_id)))}</span>` : ''}
        <h1>${esc(name(p))}</h1>
        <div class="price"><b>${money(v.price)}</b><span class="riel">${khr(v.price)}</span></div>
        <span class="stock${inStock ? '' : ' out'}">${esc(t(inStock ? 'in' : 'out'))}</span>
        ${p.variants.length > 1 || v.option ? `<p class="label">${esc(t('option'))}</p>
          <div class="choices">${p.variants.map((x, i) => `<button type="button" data-v="${i}" class="${i === current.vi ? 'on' : ''}${x.availability === 'in' ? '' : ' out'}">${esc(x.option || '—')}${p.variants.length > 1 && x.price !== v.price ? ` · ${money(x.price)}` : ''}</button>`).join('')}</div>` : ''}
        ${inStock ? `<p class="label">${esc(t('qty'))}</p><div class="qty"><button type="button" data-q="-1" ${current.qty <= 1 ? 'disabled' : ''} aria-label="−">−</button><output>${current.qty}</output><button type="button" data-q="1" ${current.qty >= 99 ? 'disabled' : ''} aria-label="+">+</button></div>` : ''}
        <div class="actions">
          ${chat ? `<a class="btn big ${tg ? 'tg' : 'primary'}" id="order" href="${esc(chat)}" target="_blank" rel="noopener">${tg ? ICON.tg : ICON.chat} ${esc(t(!inStock ? (tg ? 'ask_tg' : 'order_chat') : tg ? 'order_tg' : 'order_chat'))}</a>` : ''}
          ${shop.phone ? `<a class="btn big outline" href="tel:${esc(shop.phone.replace(/\s/g, ''))}">${ICON.phone} ${esc(t('call'))} ${esc(shop.phone)}</a>` : ''}
          ${tg ? `<p class="hint">${esc(t('order_hint'))}</p>` : ''}
        </div>
        <div class="perks"><span>${esc(t('perk1'))}</span><span>${esc(t('perk2'))}</span></div>
        ${p.description ? `<div class="desc"><h2>${esc(t('desc'))}</h2><p>${esc(p.description)}</p></div>` : ''}
      </div>
    </div>`;
  bindProduct(p, v, tg, chat, inStock);
}

function bindProduct(p, v, tg, chat, inStock) {
  const track = $('#track');
  const show = (i) => track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
  const idx = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  $$('[data-i]').forEach((b) => (b.onclick = () => show(Number(b.dataset.i))));
  $$('[data-go]').forEach((b) => (b.onclick = () => show(Math.min(p.photos.length - 1, Math.max(0, idx() + Number(b.dataset.go))))));
  track.onscroll = () => {
    const i = idx();
    $$('.thumbs button').forEach((b, k) => b.classList.toggle('on', k === i));
    $$('.dots i').forEach((d, k) => d.classList.toggle('on', k === i));
  };
  $$('[data-v]').forEach((b) => (b.onclick = () => { current.vi = Number(b.dataset.v); current.qty = 1; keepGallery(renderProduct); }));
  $$('[data-q]').forEach((b) => (b.onclick = () => { current.qty = Math.min(99, Math.max(1, current.qty + Number(b.dataset.q))); keepGallery(renderProduct); }));
  const order = $('#order');
  if (order) order.onclick = async (e) => {
    const text = orderMessage(p, v, current.qty, !inStock);
    // Telegram opens the shop's chat with the message typed in; the copy is a fallback for other apps.
    e.preventDefault();
    let copied = true;
    try { await navigator.clipboard.writeText(text); } catch { copied = false; /* the Telegram link still carries the text */ }
    if (tg) {
      const u = new URL(tg);
      u.searchParams.set('text', text);
      window.open(u.toString(), '_blank', 'noopener');
      if (copied) toast(t('copied_tg'));
    } else {
      window.open(chat, '_blank', 'noopener');
      toast(t(copied ? 'copied' : 'order_chat'));
    }
  };
}

// Re-render the product page without jumping the photo or the page.
function keepGallery(fn) {
  const track = $('#track');
  const left = track ? track.scrollLeft : 0;
  const y = window.scrollY;
  fn();
  const t2 = $('#track');
  if (t2) t2.scrollLeft = left;
  window.scrollTo(0, y);
}

// ---------- routing ----------
const productId = () => Number(new URLSearchParams(location.search).get('p')) || 0;

async function loadCatalog() {
  if (D) return D;
  const r = await fetch('/api/public/catalog');
  if (!r.ok) return null;
  D = await r.json();
  shop = D.shop;
  return D;
}

async function route() {
  const id = productId();
  if (!id) {
    if (!(await loadCatalog())) { chrome(); $('#shop').innerHTML = `<p class="empty">${esc(t('off'))}</p>`; return; }
    chrome();
    renderList();
    return;
  }
  const [r] = await Promise.all([fetch('/api/public/products/' + id), loadCatalog()]);
  if (!r.ok) {
    chrome();
    $('#shop').innerHTML = `<a class="back" href="/shop" id="back">← ${esc(t('back'))}</a><p class="empty">${esc(t(r.status === 404 && D ? 'gone' : 'off'))}</p>`;
    return;
  }
  const data = await r.json();
  shop = data.shop;
  const first = data.product.variants.findIndex((x) => x.availability === 'in');
  current = { p: data.product, vi: Math.max(0, first), qty: 1 };
  chrome();
  renderProduct();
  window.scrollTo(0, 0);
}

function go(url) {
  if (!productId()) view.scroll = window.scrollY;
  history.pushState(null, '', url);
  route();
}

// Links inside the shop change the page without reloading it.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/shop"]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});
window.addEventListener('popstate', route);
window.addEventListener('scroll', () => { const b = $('#bar'); if (b) b.classList.toggle('lifted', window.scrollY > 120); }, { passive: true });
$('#lang').onclick = () => {
  lang = lang === 'km' ? 'en' : 'km';
  localStorage.setItem('pys_shop_lang', lang);
  chrome();
  if (current) keepGallery(renderProduct); else if (D) { view.scroll = window.scrollY; renderList(); }
};
chrome();
route();
