import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeLanded, normPhone, PERMS, permsOf } from '../worker/index.js';

const PERM_KEYS = Object.keys(PERMS);
import { DICT } from '../public/i18n.js';

test('landed cost matches the worked example in the proposal', () => {
  // 100 bags x ¥12, ¥30 China shipping, 3% agent fee, ¥7.1 = $1, 25 kg x $1.5/kg freight.
  const p = { cny_rate: 7.1, agent_fee_pct: 3, domestic_ship_cny: 30, freight_usd: 37.5, other_fees_usd: 0, alloc: 'weight' };
  const [line] = computeLanded(p, [{ qty: 100, unit_cny: 12, weight_g: 250 }]);
  assert.equal(line.line_usd, 215.94);
  assert.equal(Math.round(line.landed_unit * 100) / 100, 2.16);
});

test('freight is shared by weight; damaged units raise the per-unit cost', () => {
  const p = { cny_rate: 7, agent_fee_pct: 0, domestic_ship_cny: 0, freight_usd: 30, other_fees_usd: 0, alloc: 'weight' };
  const [light, heavy] = computeLanded(p, [
    { qty: 10, unit_cny: 7, weight_g: 100, received_qty: 10, damaged_qty: 0 },  // 1 kg
    { qty: 10, unit_cny: 7, weight_g: 200, received_qty: 10, damaged_qty: 2 },  // 2 kg
  ]);
  assert.equal(light.freight_usd, 10);
  assert.equal(heavy.freight_usd, 20);
  assert.equal(light.landed_unit, 2);        // ($10 goods + $10 freight) / 10
  assert.equal(heavy.landed_unit, 3.75);     // ($10 + $20) / 8 good units
});

test('freight falls back to goods value when no weights are entered', () => {
  const p = { cny_rate: 1, agent_fee_pct: 0, freight_usd: 9, alloc: 'weight' };
  const [a, b] = computeLanded(p, [{ qty: 1, unit_cny: 1 }, { qty: 1, unit_cny: 2 }]);
  assert.equal(a.freight_usd, 3);
  assert.equal(b.freight_usd, 6);
});

test('Cambodian phone numbers are normalised', () => {
  assert.equal(normPhone('+855 12 345 678'), '012345678');
  assert.equal(normPhone('012-345-678'), '012345678');
  assert.equal(normPhone('85597 1234567'), '0971234567');
  assert.equal(normPhone('97 123 4567'), '0971234567');
});

test('Khmer and English have the same keys, and every key the app uses exists', () => {
  const km = Object.keys(DICT.km).sort(), en = Object.keys(DICT.en).sort();
  assert.deepEqual(km.filter((k) => !en.includes(k)), [], 'missing in en');
  assert.deepEqual(en.filter((k) => !km.includes(k)), [], 'missing in km');
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const used = [...src.matchAll(/\bt\('([a-z0-9_]+)'\)/g)].map((m) => m[1]);
  const prefixed = { st_: ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'paid', 'returned', 'cancelled', 'ordered', 'warehouse', 'shipping', 'received'],
    ch_: ['facebook', 'tiktok', 'khmer24', 'telegram', 'walkin', 'other'], pay_: ['cod', 'aba', 'cash'], tier_: ['retail', 'wholesale'],
    role_: ['owner', 'staff'],
    exp_: ['ads_facebook', 'ads_tiktok', 'ads_khmer24', 'packaging', 'delivery', 'rent', 'salary', 'utilities', 'platform_fees', 'other'],
    tab_: ['cod', 'expenses', 'pnl', 'stock'], perm_: PERM_KEYS, permh_: PERM_KEYS, pn_: ['opening', 'correction', 'customer_payment', 'refund'], ev_: ['preorder', 'items_edited', 'cod_settlement', 'customer_payment', 'refund'], mv_: ['receive', 'sale', 'cancel', 'return', 'damage', 'adjust', 'sample'],
    adj_: ['receive', 'adjust', 'damage', 'sample', 'return'],
    set_: ['shop_name', 'shop_phone', 'cny_rate', 'khr_rate', 'agent_fee_pct', 'retail_margin_pct', 'wholesale_markup', 'wholesale_min_qty', 'min_margin_pct', 'low_stock', 'lead_time_days'] };
  const ternary = ['setup_title', 'login_title', 'create_owner', 'login', 'confirm_cancel', 'confirm_return', 'disable', 'enable', 'no_match', 'no_products', 'counted_qty', 'add_expense', 'edit_expense', 'tg_step1', 'tg_step2', 'tg_step3', 'tg_step4', 'doc_invoice', 'doc_receipt', 'doc_no', 'doc_bill_to', 'doc_item', 'doc_unit_price', 'doc_amount', 'doc_delivery', 'doc_thanks', 'label_from', 'label_paid', 'pcs', 'date', 'qty', 'subtotal', 'discount', 'total', 'paid', 'balance_due', 'payment', 'archive', 'restore', 'refunds', 'err_has_children', 'err_owner_only'];
  const all = [...used, ...ternary, ...Object.entries(prefixed).flatMap(([p, ks]) => ks.map((k) => p + k))];
  const missing = [...new Set(all)].filter((k) => !(k in DICT.km));
  assert.deepEqual(missing, []);
});

test('staff permissions: defaults, saved choices, owner has all, UI list matches the server', () => {
  assert.deepEqual(permsOf({ role: 'staff', perms: null }), ['order_price', 'order_cancel', 'preorder', 'customer_payment']);
  assert.deepEqual(permsOf({ role: 'staff', perms: '["expense_add","bogus"]' }), ['expense_add']);
  assert.deepEqual(permsOf({ role: 'staff', perms: '[]' }), []);
  assert.deepEqual(permsOf({ role: 'owner', perms: '[]' }), PERM_KEYS);
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const ui = JSON.parse(src.match(/const PERMS = (\[[^\]]*\]);/)[1].replace(/'/g, '"'));
  assert.deepEqual(ui, PERM_KEYS);
});
