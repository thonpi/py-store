// Shared UI building blocks: every screen builds its forms, numbers and figures from these, so a field,
// a number box or a label/value pair looks and behaves the same everywhere (and is fixed in one place).
// Layout rules that go with them live in style.css: boxes in one row line up (.fields uses subgrid),
// a hint under a box only makes its row taller, and a table cell is never itself a flex row.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const n = (x) => Number(x) || 0;
export const r2 = (x) => Math.round(n(x) * 100) / 100;
export const money = (x) => `<span class="money">${n(x) < 0 ? '-' : ''}$${Math.abs(n(x)).toFixed(2)}</span>`;
export const moneyText = (x) => `$${n(x).toFixed(2)}`;

// <option>, selected when it matches.
export const opt = (value, label, sel) => `<option value="${esc(value)}"${String(sel ?? '') === String(value) ? ' selected' : ''}>${esc(label)}</option>`;

// A labelled text box for a .fields grid.
export const field = (name, label, value = '', attrs = '') =>
  `<div><label for="f-${name}">${esc(label)}</label><input id="f-${name}" name="${name}" value="${esc(value ?? '')}" ${attrs}></div>`;

// A labelled number box for a .fields grid (money by default). Use `id` when the same name repeats on a page;
// `name: false` for boxes that are read by data-* attributes instead of by the form.
export function numField(name, label, value = '', { step = '0.01', id = 'f-' + name, attrs = '', min = '0' } = {}) {
  return `<div><label for="${esc(id)}">${esc(label)}</label><input id="${esc(id)}"${name ? ` name="${esc(name)}"` : ''} type="number" min="${min}" step="${step}"
    inputmode="${step === '1' ? 'numeric' : 'decimal'}" value="${esc(value ?? '')}" ${attrs}></div>`;
}

// A small label over a bold value, for figure grids (.kv).
export const kv = (label, valueHtml) => `<div><span class="hint">${esc(label)}</span><b>${valueHtml}</b></div>`;

// The shop's mark (sales/brand): a smiling shopping bag with the first word of the shop name on it.
// Colours can be changed for placeholders (e.g. a faint bag where a product has no photo).
export const BRAND = { leaf: '#14735A', deep: '#0D3B30', sun: '#FFC233', cream: '#FFF7E8' };
export function bagMark(text = '', { body = BRAND.sun, handle = BRAND.sun, ink = BRAND.deep, holes = BRAND.leaf } = {}) {
  return `<svg class="bag" viewBox="0 0 200 210" aria-hidden="true">
  <path d="M66 74 V56 a34 34 0 0 1 68 0 V74" fill="none" stroke="${handle}" stroke-width="15" stroke-linecap="round"/>
  <rect x="18" y="62" width="164" height="144" rx="30" fill="${body}"/>
  <circle cx="66" cy="80" r="7.5" fill="${holes}"/><circle cx="134" cy="80" r="7.5" fill="${holes}"/>
  ${text ? `<text x="100" y="158" text-anchor="middle" font-family="Fredoka, sans-serif" font-weight="700" font-size="${text.length > 2 ? 58 : 76}" fill="${ink}">${esc(text)}</text>` : ''}
  <path d="M74 176 q26 16 52 0" fill="none" stroke="${ink}" stroke-width="8" stroke-linecap="round"/></svg>`;
}

// A delivery time window: "18:00–21:00" in Khmer, "6–9 PM" in English.
export function timeRange(from, to, lang = 'km') {
  if (!from || !to) return '';
  if (lang !== 'en') return `${from}–${to}`;
  const f = (x) => { const [h, m] = x.split(':').map(Number); return { t: m ? `${h % 12 || 12}:${String(m).padStart(2, '0')}` : String(h % 12 || 12), ap: h < 12 ? 'AM' : 'PM' }; };
  const a = f(from), b = f(to);
  return a.ap === b.ap ? `${a.t}–${b.t} ${b.ap}` : `${a.t} ${a.ap} – ${b.t} ${b.ap}`;
}
// Options written "Black / White / Pink" are separate choices for the customer.
export const optionParts = (o) => String(o || '').split('/').map((x) => x.trim()).filter(Boolean);
