// Public catalogue: read-only, no login. Data from /api/public/catalog.
const DICT = {
  km: { search: 'ស្វែងរកទំនិញ…', all: 'ទាំងអស់', in: 'មានស្តុក', pre: 'កម្ម៉ង់ទុកមុន', out: 'អស់ពីស្តុក', arrives: 'មកដល់', order: 'កម្ម៉ង់',
    call: 'ហៅទូរស័ព្ទ', off: 'កាតាឡុកមិនទាន់បើកទេ។', none: 'រកមិនឃើញទំនិញ', copied: 'បានចម្លងសារ — បិទភ្ជាប់ក្នុងការជជែក',
    msg: 'សួស្តី! ខ្ញុំចង់កម្ម៉ង់៖', from: 'ចាប់ពី', choose: 'ជ្រើសម៉ូដ' },
  en: { search: 'Search products…', all: 'All', in: 'In stock', pre: 'Pre-order', out: 'Sold out', arrives: 'arrives', order: 'Order',
    call: 'Call', off: 'The catalogue is not open yet.', none: 'No products found', copied: 'Message copied — paste it in the chat',
    msg: 'Hello! I would like to order:', from: 'from', choose: 'Choose' },
};
let lang = localStorage.getItem('pys_shop_lang') || 'km';
const t = (k) => DICT[lang][k];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (s) => document.querySelector(s);
let D = null, cat = '', q = '';

const money = (x) => `$${Number(x).toFixed(2)}`;
const khr = (x) => `${(Math.round((x * (D.shop.khr_rate || 4000)) / 100) * 100).toLocaleString('en-US')}៛`;
const name = (p) => (lang === 'en' && p.name_en ? p.name_en : p.name_km);
// Only http(s) links from settings are used as links.
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'show';
  setTimeout(() => (el.className = ''), 2600);
}

function render() {
  document.documentElement.lang = lang;
  $('#lang').textContent = lang === 'km' ? 'EN' : 'ខ្មែរ';
  if (!D) return;
  const s = D.shop;
  document.title = s.name || 'PY Store';
  $('#shopname').textContent = s.name || 'PY Store';
  const chat = safeUrl(s.messenger) || safeUrl(s.telegram);
  $('#contact').innerHTML = [
    safeUrl(s.messenger) ? `<a class="btn sm" href="${esc(s.messenger)}" target="_blank" rel="noopener">Messenger</a>` : '',
    safeUrl(s.telegram) ? `<a class="btn sm" href="${esc(s.telegram)}" target="_blank" rel="noopener">Telegram</a>` : '',
    s.phone ? `<a class="btn sm" href="tel:${esc(s.phone.replace(/\s/g, ''))}">${esc(t('call'))} ${esc(s.phone)}</a>` : '',
  ].join('');
  // Top categories as chips; a chip also shows its sub-categories' products.
  const catOf = (id) => D.categories.find((c) => c.id === id);
  const topOf = (id) => { const c = catOf(id); return c ? (c.parent_id && catOf(c.parent_id) ? c.parent_id : c.id) : null; };
  const used = new Set(D.products.map((p) => topOf(p.category_id)).filter(Boolean));
  const chips = D.categories.filter((c) => !c.parent_id && used.has(c.id));
  const cname = (c) => (lang === 'en' && c.name_en ? c.name_en : c.name);
  const list = D.products.filter((p) => (!cat || String(topOf(p.category_id)) === cat) &&
    (!q || [p.name_km, p.name_en, ...p.variants.map((v) => v.option)].some((x) => String(x || '').toLowerCase().includes(q))));
  $('#shop').innerHTML = `
    <input id="q" placeholder="${esc(t('search'))}" value="${esc(q)}">
    ${chips.length > 1 ? `<div class="chips">${[{ id: '', name: t('all') }, ...chips].map((c) => `<span class="chip ${String(c.id) === cat ? 'on' : ''}" data-cat="${c.id}">${esc(c.id ? cname(c) : c.name)}</span>`).join('')}</div>` : ''}
    ${list.length ? `<div class="pgrid">${list.map((p, i) => {
      const prices = p.variants.map((v) => v.price);
      const min = Math.min(...prices), max = Math.max(...prices);
      return `<div class="pcard">
        ${p.photo_key ? `<img src="/pub/photo/${encodeURIComponent(p.photo_key)}" alt="${esc(name(p))}" loading="lazy">` : '<div class="noimg">PY</div>'}
        <div class="body"><b>${esc(name(p))}</b>
          <div class="price">${min < max ? esc(t('from')) + ' ' : ''}${money(min)} <span class="small muted">${khr(min)}</span></div>
          ${p.variants.map((v) => `<div class="vline"><span>${esc(v.option || '')} ${p.variants.length > 1 ? money(v.price) : ''}</span>
            <span class="badge ${v.availability === 'in' ? 'ok' : v.availability === 'pre' ? 'warn' : 'bad'}">${esc(t(v.availability))}${v.availability === 'pre' && v.eta ? ' · ' + esc(v.eta) : ''}</span></div>`).join('')}
          ${chat ? `<button class="btn primary sm" data-order="${i}">${esc(t('order'))}</button>` : ''}
        </div></div>`;
    }).join('')}</div>` : `<p class="muted">${esc(t('none'))}</p>`}`;
  $('#q').oninput = (e) => { q = e.target.value.toLowerCase(); const pos = e.target.selectionStart; render(); $('#q').focus(); $('#q').setSelectionRange(pos, pos); };
  document.querySelectorAll('[data-cat]').forEach((c) => (c.onclick = () => { cat = c.dataset.cat; render(); }));
  // Order: copy a ready message, then open the shop's chat.
  document.querySelectorAll('[data-order]').forEach((b) => (b.onclick = async () => {
    const p = list[b.dataset.order];
    const text = `${t('msg')} ${name(p)}${p.variants.length > 1 ? ' (' + t('choose') + ': ' + p.variants.map((v) => v.option).filter(Boolean).join(' / ') + ')' : ''}`;
    try { await navigator.clipboard.writeText(text); toast(t('copied')); } catch { /* the chat still opens */ }
    window.open(chat, '_blank', 'noopener');
  }));
}

$('#lang').onclick = () => { lang = lang === 'km' ? 'en' : 'km'; localStorage.setItem('pys_shop_lang', lang); render(); };
fetch('/api/public/catalog').then(async (r) => {
  if (!r.ok) { $('#shop').innerHTML = `<p class="muted">${esc(t('off'))}</p>`; return; }
  D = await r.json();
  render();
});
