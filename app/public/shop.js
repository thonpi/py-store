// Public shop: no login. List from /api/public/catalog, one product from /api/public/products/:id.
// A product's page is /shop?p=<id> (shareable). Customers pick a choice, quantity and delivery, then either
// send the order from the page (it goes to the shop's Telegram chat through the bot) or open the shop's
// Telegram with the order already written.
import { bagMark as bag, timeRange, optionParts } from './ui.js';

const DICT = {
  km: {
    search: 'ស្វែងរកទំនិញ…', all: 'ទាំងអស់', in: 'មានស្តុក', out: 'អស់ពីស្តុក', from: 'ចាប់ពី', products: 'មុខទំនិញ',
    call: 'ហៅទូរស័ព្ទ', off: 'ហាងមិនទាន់បើកនៅឡើយទេ។', none: 'រកមិនឃើញទំនិញ', back: 'ទំនិញទាំងអស់', gone: 'ទំនិញនេះមិនមានទៀតទេ។',
    option: 'ជ្រើសរើស', qty: 'ចំនួន', order_tg: 'កម្ម៉ង់តាម Telegram', ask_tg: 'សួរតាម Telegram', order_chat: 'កម្ម៉ង់តាមការជជែក',
    copied: 'បានចម្លងសារ — បិទភ្ជាប់ក្នុងការជជែក ហើយចុចផ្ញើ', copied_tg: 'សារក៏ត្រូវបានចម្លងដែរ — បើការជជែកទទេ សូមបិទភ្ជាប់វា',
    desc: 'ព័ត៌មានលម្អិត', pay: '💵 ទូទាត់ពេលទទួលទំនិញ (COD) ឬ ABA',
    msg_hi: 'សួស្តី {shop}! ខ្ញុំចង់កម្ម៉ង់៖', msg_ask: 'សួស្តី {shop}! ខ្ញុំចង់សួរអំពី៖', msg_opt: 'ជម្រើស', msg_qty: 'ចំនួន', msg_price: 'តម្លៃ', msg_dl: 'ដឹកជញ្ជូន',
    delivery: 'ការដឹកជញ្ជូន', scope_phnom_penh: 'ក្នុងភ្នំពេញ', scope_provinces: 'ទៅខេត្ត', time: 'ម៉ោងដឹក', free: 'ឥតគិតថ្លៃ',
    form_title: 'ព័ត៌មានដឹកជញ្ជូន', f_name: 'ឈ្មោះ', f_phone: 'លេខទូរស័ព្ទ', f_address: 'អាសយដ្ឋាន', f_address_ph: 'ផ្ទះ ផ្លូវ សង្កាត់ ខណ្ឌ / ខេត្ត',
    f_note: 'ចំណាំ (មិនចាំបាច់)', send: 'ផ្ញើការកម្ម៉ង់', sending: 'កំពុងផ្ញើ…', total: 'សរុប', or: 'ឬ',
    thanks: 'អរគុណ! យើងបានទទួលការកម្ម៉ង់របស់អ្នកហើយ', thanks2: 'យើងនឹងទូរស័ព្ទទៅលេខ {phone} ឆាប់ៗ ដើម្បីបញ្ជាក់។', ref: 'លេខយោង',
    order_again: 'កម្ម៉ង់ម្តងទៀត', pick_dl: 'សូមជ្រើសការដឹកជញ្ជូន', bad_phone: 'លេខទូរស័ព្ទមិនត្រឹមត្រូវ',
    err_send: 'ផ្ញើមិនបាន — សូមទូរស័ព្ទ ឬផ្ញើសារមកយើង', too_many: 'អ្នកបានផ្ញើច្រើនពេក — សូមរង់ចាំបន្តិច ឬទូរស័ព្ទមកយើង',
  },
  en: {
    search: 'Search products…', all: 'All', in: 'In stock', out: 'Sold out', from: 'from', products: 'products',
    call: 'Call', off: 'The shop is not open yet.', none: 'No products found', back: 'All products', gone: 'This product is no longer available.',
    option: 'Choose', qty: 'Quantity', order_tg: 'Order on Telegram', ask_tg: 'Ask on Telegram', order_chat: 'Order in chat',
    copied: 'Message copied — paste it in the chat and send', copied_tg: 'The message is copied too — if the chat is empty, paste it',
    desc: 'Details', pay: '💵 Cash on delivery (COD) or ABA',
    msg_hi: 'Hello {shop}! I would like to order:', msg_ask: 'Hello {shop}! I would like to ask about:', msg_opt: 'Option', msg_qty: 'Quantity', msg_price: 'Price', msg_dl: 'Delivery',
    delivery: 'Delivery', scope_phnom_penh: 'In Phnom Penh', scope_provinces: 'To provinces', time: 'Delivery time', free: 'Free',
    form_title: 'Delivery details', f_name: 'Name', f_phone: 'Phone', f_address: 'Address', f_address_ph: 'House, street, sangkat, khan / province',
    f_note: 'Note (optional)', send: 'Send order', sending: 'Sending…', total: 'Total', or: 'or',
    thanks: 'Thank you! We have your order', thanks2: 'We will call you on {phone} soon to confirm.', ref: 'Reference',
    order_again: 'Order again', pick_dl: 'Please choose a delivery', bad_phone: 'This phone number is not right',
    err_send: 'Could not send — please call or message us', too_many: 'Too many orders sent — please wait a little or call us',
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
let current = null;    // product page state: { p, ci (choice), qty, di (delivery), done }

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
// The shop's phone numbers: "097… / 012…" (any of / , ;).
const phones = () => String((shop && shop.phone) || '').split(/[/,;]+/).map((x) => x.trim()).filter(Boolean);
const tel = (ph) => `tel:${ph.replace(/[^\d+]/g, '')}`;
const shopParts = () => {
  const n = (shop && shop.name) || 'PY Store';
  const [a, ...b] = n.split(/\s+-\s+/);
  return [a, b.join(' - ')];
};
// Every choice a customer can pick: each variant's option, split on "/" ("Black / White" = two choices of one variant).
const choicesOf = (p) => p.variants.flatMap((v, vi) => {
  const parts = optionParts(v.option);
  return (parts.length ? parts : ['']).map((label) => ({ label, vi }));
});
const deliveryText = (d) => [t('scope_' + d.scope), timeRange(d.time_from, d.time_to, lang), d.note || ''].filter(Boolean).join(' · ');

const ICON = {
  tg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.3 18.7 19.4c-.2 1.1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.4-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13 1.4 11.5c-1-.3-1.1-1 .2-1.5L20.5 2.8c.9-.3 1.7.2 1.4 1.5Z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12Z"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>',
};
const noPhoto = () => bag('', { body: '#14735A', handle: '#14735A', ink: '#14735A', holes: '#FFF7E8' });

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'show';
  clearTimeout(toast.tm);
  toast.tm = setTimeout(() => (el.className = ''), 3600);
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
    tg ? `<a class="btn light" href="${esc(tg)}" target="_blank" rel="noopener" aria-label="Telegram">${ICON.tg} <span class="tx">Telegram</span></a>` : '',
    !tg && safeUrl(shop.messenger) ? `<a class="btn light" href="${esc(shop.messenger)}" target="_blank" rel="noopener" aria-label="Messenger">${ICON.chat} <span class="tx">Messenger</span></a>` : '',
    ...phones().map((ph) => `<a class="btn ghost ph" href="${esc(tel(ph))}" aria-label="${esc(ph)}">${ICON.phone} <span class="tx">${esc(ph)}</span></a>`),
  ].join('');
  $('#foot').innerHTML = `<span>© ${new Date().getFullYear()} ${esc(shop.name || '')}</span><span>${phones().map(esc).join(' · ')}${phones().length ? ' · ' : ''}${esc(t('pay'))}</span>`;
}

// ---------- list ----------
const catOf = (id) => (D ? D.categories.find((c) => c.id === id) : null);
const topOf = (id) => { const c = catOf(id); return c ? (c.parent_id && catOf(c.parent_id) ? c.parent_id : c.id) : null; };
const cname = (c) => (c ? (lang === 'en' && c.name_en ? c.name_en : c.name) : '');

function card(p) {
  const prices = p.variants.map((v) => v.price);
  const min = Math.min(...prices), max = Math.max(...prices);
  const inStock = p.variants.some((v) => v.availability === 'in');
  const opts = choicesOf(p).map((c) => c.label).filter(Boolean);
  return `<a class="card${inStock ? '' : ' sold'}" href="/shop?p=${p.id}" data-p="${p.id}">
    <div class="img">${p.photo_key ? `<img src="${photoUrl(p.photo_key)}" alt="${esc(name(p))}" loading="lazy">` : `<div class="noimg">${noPhoto()}</div>`}
      ${p.photos > 1 ? `<span class="pill n">📷 ${p.photos}</span>` : ''}${inStock ? '' : `<span class="pill out">${esc(t('out'))}</span>`}</div>
    <div class="body">
      ${p.category_id ? `<span class="cat">${esc(cname(catOf(p.category_id)))}</span>` : ''}
      <span class="name">${esc(name(p))}</span>
      ${opts.length > 1 ? `<div class="opts">${opts.slice(0, 4).map((o) => `<span>${esc(o)}</span>`).join('')}${opts.length > 4 ? `<span>+${opts.length - 4}</span>` : ''}</div>` : ''}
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
const sel = () => {
  const p = current.p;
  const c = current.choices[current.ci];
  return { p, c, v: p.variants[c.vi], d: p.delivery[current.di] || null };
};

function orderMessage(ask) {
  const { p, c, v, d } = sel();
  const qty = current.qty;
  const lines = [t(ask ? 'msg_ask' : 'msg_hi').replace('{shop}', shop.name || ''), `🛍️ ${name(p)}`];
  if (c.label) lines.push(`▪️ ${t('msg_opt')}: ${c.label}`);
  if (!ask) {
    lines.push(`▪️ ${t('msg_qty')}: ${qty}`);
    lines.push(`▪️ ${t('msg_price')}: ${money(v.price)}${qty > 1 ? ` × ${qty} = ${money(v.price * qty)}` : ''} (${khr(v.price * qty)})`);
    if (d) lines.push(`▪️ ${t('msg_dl')}: ${deliveryText(d)}`);
  }
  lines.push(`🔗 ${location.origin}/shop?p=${p.id}`);
  return lines.join('\n');
}

// Name, phone and address are remembered on this phone for the next order.
const saved = () => { try { return JSON.parse(localStorage.getItem('pys_shop_customer') || '{}'); } catch { return {}; } };

function renderProduct() {
  const { p, c, v } = sel();
  const inStock = v.availability === 'in';
  const tg = telegramUrl(shop.telegram);
  const chat = tg || safeUrl(shop.messenger);
  const canSend = shop.can_order && inStock;
  const pics = p.photos;
  const total = v.price * current.qty;
  const me = saved();
  document.title = `${name(p)} · ${shop.name || ''}`;
  $('#shop').innerHTML = `
    <a class="back" href="/shop" id="back">← ${esc(t('back'))}</a>
    <div class="detail">
      <div class="gallery">
        <div class="gwrap"><div class="track" id="track">${pics.length ? pics.map((k, i) => `<img src="${photoUrl(k)}" alt="${esc(name(p))} ${i + 1}" ${i ? 'loading="lazy"' : ''}>`).join('')
          : `<div class="noimg">${noPhoto()}</div>`}</div>
          ${pics.length > 1 ? `<button class="nav prev" type="button" data-go="-1" aria-label="‹">‹</button><button class="nav next" type="button" data-go="1" aria-label="›">›</button>
          <div class="dots">${pics.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>` : ''}</div>
        ${pics.length > 1 ? `<div class="thumbs">${pics.map((k, i) => `<button type="button" data-i="${i}"${i ? '' : ' class="on"'}><img src="${photoUrl(k)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
      </div>
      <div class="info">
        ${p.category_id && catOf(p.category_id) ? `<span class="cat">${esc(cname(catOf(p.category_id)))}</span>` : ''}
        <h1>${esc(name(p))}</h1>
        <div class="price"><b>${money(v.price)}</b><span class="riel">${khr(v.price)}</span></div>
        <span class="stock${inStock ? '' : ' out'}">${esc(t(inStock ? 'in' : 'out'))}</span>
        ${current.choices.some((x) => x.label) ? `<p class="label">${esc(t('option'))}</p>
          <div class="choices">${current.choices.map((x, i) => {
            const xv = p.variants[x.vi];
            return `<button type="button" data-c="${i}" class="${i === current.ci ? 'on' : ''}${xv.availability === 'in' ? '' : ' out'}" aria-pressed="${i === current.ci}">${esc(x.label || '—')}${xv.price !== v.price ? ` · ${money(xv.price)}` : ''}</button>`;
          }).join('')}</div>` : ''}
        ${inStock ? `<p class="label">${esc(t('qty'))}</p><div class="qty"><button type="button" data-q="-1" ${current.qty <= 1 ? 'disabled' : ''} aria-label="−">−</button><output>${current.qty}</output><button type="button" data-q="1" ${current.qty >= 99 ? 'disabled' : ''} aria-label="+">+</button></div>` : ''}
        ${p.delivery.length ? `<p class="label">${esc(t('delivery'))}</p>
          <div class="dlist">${p.delivery.map((d, i) => `<button type="button" class="dl${i === current.di ? ' on' : ''}" data-d="${i}" aria-pressed="${i === current.di}">
            <span class="ico">${d.scope === 'phnom_penh' ? '🛵' : '🚚'}</span>
            <span class="grow"><b>${esc(t('scope_' + d.scope))}</b>${d.time_from && d.time_to ? `<span class="sub">${esc(t('time'))} ${esc(timeRange(d.time_from, d.time_to, lang))}</span>` : ''}${d.note ? `<span class="sub">${esc(d.note)}</span>` : ''}</span>
            ${d.fee != null ? `<span class="fee">${d.fee > 0 ? money(d.fee) : esc(t('free'))}</span>` : ''}</button>`).join('')}</div>` : ''}

        ${current.done ? `<div class="done" id="done"><b>✅ ${esc(t('thanks'))}</b><p>${esc(t('thanks2').replace('{phone}', current.done.phone))}</p>
            <p class="small">${esc(t('ref'))}: <b>${esc(current.done.ref)}</b></p><button type="button" class="btn outline" id="again">${esc(t('order_again'))}</button></div>`
        : canSend ? `<form class="oform" id="oform" novalidate>
            <p class="label">${esc(t('form_title'))}</p>
            <label>${esc(t('f_name'))}<input name="name" required maxlength="80" autocomplete="name" value="${esc(me.name || '')}"></label>
            <label>${esc(t('f_phone'))}<input name="phone" required inputmode="tel" autocomplete="tel" placeholder="012 345 678" value="${esc(me.phone || '')}"></label>
            <label>${esc(t('f_address'))}<textarea name="address" required maxlength="300" rows="2" autocomplete="street-address" placeholder="${esc(t('f_address_ph'))}">${esc(me.address || '')}</textarea></label>
            <label>${esc(t('f_note'))}<input name="note" maxlength="300"></label>
            <input name="website" tabindex="-1" autocomplete="off" class="hp" aria-hidden="true">
            <div class="sum"><span>${esc(t('total'))}</span><b>${money(total)}</b><span class="riel">${khr(total)}</span></div>
            <button class="btn big primary" id="send">${ICON.send} ${esc(t('send'))}</button>
          </form>` : ''}
        <div class="actions">
          ${chat && !current.done ? `${canSend ? `<p class="or"><span>${esc(t('or'))}</span></p>` : ''}<a class="btn big ${tg ? 'tg' : 'primary'}${canSend ? ' alt' : ''}" id="order" href="${esc(chat)}" target="_blank" rel="noopener">${tg ? ICON.tg : ICON.chat} ${esc(t(!inStock ? (tg ? 'ask_tg' : 'order_chat') : tg ? 'order_tg' : 'order_chat'))}</a>` : ''}
          ${phones().map((ph) => `<a class="btn big outline" href="${esc(tel(ph))}">${ICON.phone} ${esc(t('call'))} ${esc(ph)}</a>`).join('')}
        </div>
        <p class="pay">${esc(t('pay'))}</p>
        ${p.description ? `<div class="desc"><h2>${esc(t('desc'))}</h2><p>${esc(p.description)}</p></div>` : ''}
      </div>
    </div>`;
  bindProduct(tg, chat, inStock);
}

function bindProduct(tg, chat, inStock) {
  const p = current.p;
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
  const redraw = () => keepGallery(renderProduct);
  $$('[data-c]').forEach((b) => (b.onclick = () => { current.ci = Number(b.dataset.c); current.qty = 1; redraw(); }));
  $$('[data-q]').forEach((b) => (b.onclick = () => { current.qty = Math.min(99, Math.max(1, current.qty + Number(b.dataset.q))); redraw(); }));
  $$('[data-d]').forEach((b) => (b.onclick = () => { current.di = Number(b.dataset.d); redraw(); }));
  // Typed details survive redraws (choice, quantity, delivery, language).
  const form = $('#oform');
  if (form) {
    for (const [k, val] of Object.entries(current.draft || {})) if (form.elements[k]) form.elements[k].value = val;
    form.oninput = () => { current.draft = Object.fromEntries(['name', 'phone', 'address', 'note'].map((k) => [k, form.elements[k].value])); };
    form.onsubmit = (e) => { e.preventDefault(); sendOrder(form); };
  }
  if ($('#again')) $('#again').onclick = () => { current.done = null; redraw(); };
  const order = $('#order');
  if (order) order.onclick = async (e) => {
    const text = orderMessage(!inStock);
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

async function sendOrder(form) {
  const { p, c, v, d } = sel();
  const f = Object.fromEntries(['name', 'phone', 'address', 'note', 'website'].map((k) => [k, form.elements[k].value.trim()]));
  for (const k of ['name', 'phone', 'address']) if (!f[k]) { form.elements[k].focus(); form.elements[k].reportValidity?.(); return; }
  if (!/^(\+?855|0)?\d{8,9}$/.test(f.phone.replace(/[\s.-]/g, ''))) { toast(t('bad_phone')); form.elements.phone.focus(); return; }
  if (p.delivery.length && !d) { toast(t('pick_dl')); return; }
  const btn = $('#send');
  btn.disabled = true;
  btn.textContent = t('sending');
  try {
    const r = await fetch('/api/public/orders', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...f, product_id: p.id, variant_id: v.id, option: c.label, qty: current.qty, delivery_option_id: d ? d.id : null }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(r.status === 429 ? t('too_many') : data.error === 'bad_phone' ? t('bad_phone') : data.error === 'pick_delivery' ? t('pick_dl') : t('err_send'));
    localStorage.setItem('pys_shop_customer', JSON.stringify({ name: f.name, phone: f.phone, address: f.address }));
    current.done = { ref: data.ref || '', phone: f.phone };
    current.draft = null;
    keepGallery(renderProduct);
    $('#done')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } catch (err) {
    toast(err.message);
    btn.disabled = false;
    btn.innerHTML = `${ICON.send} ${esc(t('send'))}`;
  }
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

// Shop activity for the owner's report: anonymous counts, each kind once per visit.
function hit(e, p = 0) {
  const key = `pys_hit_${e}_${p}`;
  try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* private mode: count anyway */ }
  const data = JSON.stringify({ e, p });
  if (!(navigator.sendBeacon && navigator.sendBeacon('/api/public/hit', new Blob([data], { type: 'application/json' })))) {
    fetch('/api/public/hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: data, keepalive: true }).catch(() => {});
  }
}
document.addEventListener('click', (e) => {
  const p = current ? current.p.id : 0;
  if (e.target.closest('a[href^="tel:"]')) hit('call', p);
  else if (e.target.closest('#order, a[href*="t.me/"], a[href*="m.me/"], a[href*="messenger.com"], a[href*="facebook.com"]')) hit('chat', p);
});

async function route() {
  const id = productId();
  if (!id) {
    if (!(await loadCatalog())) { chrome(); $('#shop').innerHTML = `<p class="empty">${esc(t('off'))}</p>`; return; }
    chrome();
    renderList();
    hit('visit');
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
  const p = data.product;
  p.delivery = p.delivery || [];
  const choices = choicesOf(p);
  const first = choices.findIndex((x) => p.variants[x.vi].availability === 'in');
  current = { p, choices, ci: Math.max(0, first), qty: 1, di: p.delivery.length === 1 ? 0 : -1, done: null, draft: null };
  chrome();
  renderProduct();
  window.scrollTo(0, 0);
  hit('visit');
  hit('view', p.id);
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
window.addEventListener('scroll', () => {
  const b = $('#bar'); if (b) b.classList.toggle('lifted', window.scrollY > 120);
  $('.head').classList.toggle('lifted', window.scrollY > 4);
}, { passive: true });
// The search bar and the gallery stick just under the sticky header, whatever its height.
const head = $('.head');
new ResizeObserver(() => document.documentElement.style.setProperty('--head-h', head.offsetHeight + 'px')).observe(head);
$('#lang').onclick = () => {
  lang = lang === 'km' ? 'en' : 'km';
  localStorage.setItem('pys_shop_lang', lang);
  chrome();
  if (current) keepGallery(renderProduct); else if (D) { view.scroll = window.scrollY; renderList(); }
};
chrome();
route();
