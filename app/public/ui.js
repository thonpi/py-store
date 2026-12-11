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
