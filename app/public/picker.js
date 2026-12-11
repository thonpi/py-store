// Our own option picker for every <select> in the app (PYS-31).
// The native <select> stays in the page — forms, values and change events work as before — but tapping it
// opens this list instead of the browser's: a bottom sheet on phones, a centred list on wider screens,
// with a search box when the list is long. Add data-native to a <select> to keep the browser's picker.
import { t } from './i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SEARCH_FROM = 8;

function labelOf(sel) {
  if (sel.getAttribute('aria-label')) return sel.getAttribute('aria-label');
  const byFor = sel.id && document.querySelector(`label[for="${CSS.escape(sel.id)}"]`);
  const lab = byFor || sel.closest('label') || sel.closest('div')?.querySelector(':scope > label');
  return lab ? lab.textContent.replace(/·.*$/, '').trim() : '';
}

export function openPicker(sel) {
  if (sel.disabled || document.querySelector('dialog.picker')) return;
  const items = [];
  for (const el of sel.children) {
    if (el.tagName === 'OPTGROUP') {
      items.push({ group: el.label });
      for (const o of el.children) items.push({ o });
    } else items.push({ o: el });
  }
  const opts = items.filter((x) => x.o);
  const dlg = document.createElement('dialog');
  dlg.className = 'picker';
  const title = labelOf(sel);
  dlg.innerHTML = `<div class="picker-head"><b>${esc(title)}</b><button type="button" class="picker-x" aria-label="${esc(t('close'))}">✕</button></div>
    ${opts.length >= SEARCH_FROM ? `<input type="search" class="picker-q" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}" autocomplete="off">` : ''}
    <div class="picker-list" role="listbox" aria-label="${esc(title)}">${items.map((x) => x.group != null
      ? `<div class="picker-group">${esc(x.group)}</div>`
      : `<button type="button" role="option" data-i="${x.o.index}" aria-selected="${x.o.selected}" ${x.o.disabled ? 'disabled' : ''} class="${x.o.selected ? 'on' : ''}">
          <span>${esc(x.o.textContent.trim() || '–')}</span>${x.o.selected ? '<span aria-hidden="true">✓</span>' : ''}</button>`).join('')}
    <p class="picker-none" hidden>${esc(t('no_match'))}</p></div>`;
  document.body.append(dlg);
  const done = (index) => {
    if (index != null && sel.selectedIndex !== index) {
      sel.selectedIndex = index;
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    shut();
  };
  const shut = () => {
    if (!dlg.isConnected) return;
    if (dlg.open) dlg.close();
    dlg.remove();
    sel.focus({ preventScroll: true });
  };
  dlg.addEventListener('close', shut);                       // Escape
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) return shut();                     // tap on the backdrop
    const b = e.target.closest('button[data-i]');
    if (b) done(Number(b.dataset.i));
    else if (e.target.closest('.picker-x')) shut();
  });
  const list = dlg.querySelector('.picker-list');
  const buttons = [...list.querySelectorAll('button[data-i]')];
  const q = dlg.querySelector('.picker-q');
  if (q) q.addEventListener('input', () => {
    const s = q.value.trim().toLowerCase();
    let shown = 0;
    for (const b of buttons) { const hit = !s || b.textContent.toLowerCase().includes(s); b.hidden = !hit; shown += hit; }
    list.querySelectorAll('.picker-group').forEach((g) => (g.hidden = !!s));
    dlg.querySelector('.picker-none').hidden = shown > 0;
  });
  dlg.addEventListener('keydown', (e) => {
    const vis = buttons.filter((b) => !b.hidden && !b.disabled);
    const i = vis.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (i < 0 ? 0 : Math.min(vis.length - 1, i + 1)) : Math.max(0, i - 1);
      vis[next]?.focus();
    } else if (e.key === 'Enter' && document.activeElement === q && vis.length) {
      e.preventDefault();
      done(Number(vis[0].dataset.i));
    }
  });
  dlg.showModal();
  const cur = list.querySelector('button.on');
  if (q && !matchMedia('(pointer: coarse)').matches) q.focus();   // no keyboard pop-up on phones
  else (cur || buttons[0])?.focus();
  cur?.scrollIntoView({ block: 'center' });
}

const enhanced = (sel) => sel && sel.tagName === 'SELECT' && !sel.multiple && !sel.hasAttribute('data-native') && sel.size <= 1;

// Selects ignore the pointer (CSS); a tap on one is found here by position and opens the picker.
document.addEventListener('click', (e) => {
  if (e.button !== 0 || e.target.closest('dialog.picker')) return;
  const sel = [...e.target.querySelectorAll?.('select') || []].find((s) => {
    if (!enhanced(s)) return false;
    const r = s.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  });
  if (sel) { e.preventDefault(); openPicker(sel); }
}, true);

// A label pointing at a select opens it too.
document.addEventListener('click', (e) => {
  const lab = e.target.closest('label[for]');
  const sel = lab && document.getElementById(lab.htmlFor);
  if (enhanced(sel) && !e.target.closest('a')) { e.preventDefault(); openPicker(sel); }
});

// Keyboard: Enter, Space, Alt+↓ or F4 on a focused select open the picker; ↑/↓ still step through options.
document.addEventListener('keydown', (e) => {
  const sel = e.target;
  if (!enhanced(sel)) return;
  if (e.key === 'Enter' || e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown')) { e.preventDefault(); openPicker(sel); }
}, true);
