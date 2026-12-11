import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeLanded, replay, normPhone, PERMS, permsOf } from '../worker/index.js';

const PERM_KEYS = Object.keys(PERMS);
import { DICT } from '../public/i18n.js';

test('a batch line is entered as totals; per-item grams and dollars are worked out', () => {
  // 100 bags, 25 kg box, $170 paid, $45 of batch costs (shipping, customs...).
  const [line] = computeLanded([{ qty: 100, total_g: 25000, total_usd: 170 }], 45);
  assert.equal(line.unit_g, 250);
  assert.equal(line.unit_usd, 1.7);
  assert.equal(line.line_usd, 215);
  assert.equal(line.landed_unit, 2.15);
});

test('batch costs are shared by weight; damaged units raise the per-unit cost', () => {
  const [light, heavy] = computeLanded([
    { qty: 10, total_g: 1000, total_usd: 10, received_qty: 10, damaged_qty: 0 },
    { qty: 10, total_g: 2000, total_usd: 10, received_qty: 10, damaged_qty: 2 },
  ], 30);
  assert.equal(light.extra_usd, 10);
  assert.equal(heavy.extra_usd, 20);
  assert.equal(light.landed_unit, 2);        // ($10 + $10) / 10
  assert.equal(heavy.landed_unit, 3.75);     // ($10 + $20) / 8 good units
});

test('batch costs fall back to value, then item count, when no weights', () => {
  const [a, b] = computeLanded([{ qty: 1, total_usd: 1 }, { qty: 1, total_usd: 2 }], 9);
  assert.equal(a.extra_usd, 3);
  assert.equal(b.extra_usd, 6);
  const [c, d] = computeLanded([{ qty: 1 }, { qty: 3 }], 8);
  assert.equal(c.extra_usd, 2);
  assert.equal(d.extra_usd, 6);
});

test('oldest batch sells first; each sale keeps its real batch cost', () => {
  const lots = [{ id: 1, unit_cost: 2 }, { id: 2, unit_cost: 3 }];
  const moves = [
    { qty: 5, lot_id: 1 },
    { qty: -4, ref_type: 'order', ref_id: 10 },   // 4 from batch 1
    { qty: 5, lot_id: 2 },
    { qty: -3, ref_type: 'order', ref_id: 11 },   // 1 from batch 1, 2 from batch 2
  ];
  const r = replay(moves, lots);
  assert.deepEqual(r.remaining, { 1: 0, 2: 3 });
  assert.equal(r.orderCost[10], 2);
  assert.equal(r.orderCost[11], 2.6667);
  assert.equal(r.current_cost, 3);
});

test('a cancel gives units back to the batches the order took; a pre-order waits for the next batch', () => {
  const lots = [{ id: 1, unit_cost: 2 }, { id: 2, unit_cost: 4 }];
  const r = replay([
    { qty: 2, lot_id: 1 },
    { qty: -3, ref_type: 'order', ref_id: 7 },    // 2 from batch 1, 1 waiting
    { qty: 5, lot_id: 2 },                        // fills the waiting unit
    { qty: 3, ref_type: 'order', ref_id: 8 },     // unrelated recount up -> current batch
    { qty: -1, ref_type: 'order', ref_id: 9 },
    { qty: 1, ref_type: 'order', ref_id: 9 },     // order 9 cancelled
  ], lots);
  assert.equal(r.orderCost[7], 2.6667);           // (2x2 + 1x4) / 3
  assert.deepEqual(r.remaining, { 1: 0, 2: 7 });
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
    set_: ['shop_name', 'shop_phone', 'khr_rate', 'retail_margin_pct', 'wholesale_markup', 'wholesale_min_qty', 'min_margin_pct', 'low_stock', 'lead_time_days'] };
  const ternary = ['setup_title', 'login_title', 'create_owner', 'login', 'confirm_cancel', 'confirm_return', 'disable', 'enable', 'no_match', 'no_products', 'counted_qty', 'add_expense', 'edit_expense', 'tg_step1', 'tg_step2', 'tg_step3', 'tg_step4', 'doc_invoice', 'doc_receipt', 'doc_no', 'doc_bill_to', 'doc_item', 'doc_unit_price', 'doc_amount', 'doc_delivery', 'doc_thanks', 'label_from', 'label_paid', 'pcs', 'date', 'qty', 'subtotal', 'discount', 'total', 'paid', 'balance_due', 'payment', 'archive', 'restore', 'refunds', 'err_has_children', 'err_owner_only', 'recost_help', 'batch_costs_help', 'no_items_yet', 'pick_product_first', 'retail', 'wholesale', 'save', 'add', 'preorders_ready', 'preorders_waiting', 'preorders_ready_help', 'preorders_waiting_help'];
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
