import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decryptBackup, encryptBackup } from '../src/backup.js';
import { calendarSlots, emptyHousehold, validateItem } from '../src/model.js';
import {
  SHOPPING_TEMPLATE_LIMIT, formatShoppingCost, isShoppingItem, isShoppingTemplate,
  parseCostPaise, shoppingGroups, shoppingSummary,
} from '../src/shopping.js';

const bundleId = '00000000-0000-4000-8000-000000000013';
const item = (id, input) => ({
  id, kind: 'grocery', value: validateItem('grocery', input, []), rev: 0, deleted: false,
});

test('grocery values preserve structure and cannot use the calendar', () => {
  const groceries = item('milk', { title: 'Milk ', note: 'Buy cold', quantity: ' 1 L ', category: ' Dairy ',
    checked: true, offline: true, date: '2026-11-22', costPaise: parseCostPaise('.50') });
  assert.deepEqual(groceries.value, {
    title: 'Milk', note: 'Buy cold', quantity: '1 L', category: 'Dairy', person: 'everyone',
    date: null, time: null, repeat: 'once', checked: true, offline: false, costPaise: 50,
  });
  const state = emptyHousehold();
  state.rows[groceries.id] = groceries;
  assert.equal(calendarSlots(state), 0);
  assert.equal(isShoppingItem(groceries), true);
  assert.equal(isShoppingItem({ ...groceries, deleted: true }), false);
  assert.equal(isShoppingItem(item('old-grocery', { title: 'Old record', note: '2 kg' })), true);
  assert.throws(() => item('oversize', { title: 'Rice', quantity: 'x'.repeat(49) }), /Quantity/);
  assert.throws(() => item('bad-bundle', { title: 'Rice', bundleName: 'Breakfast' }), /bundle/);
});

test('spending totals exact paise for picked-up items with a price', () => {
  const rows = [
    item('free', { title: 'Free sample', checked: true, costPaise: parseCostPaise('0') }),
    item('milk', { title: 'Milk', checked: true, costPaise: parseCostPaise('14.10') }),
    item('apples', { title: 'Apples', checked: true, costPaise: parseCostPaise('45.71') }),
    item('eggs', { title: 'Eggs', checked: true }),
    item('future', { title: 'Tea', costPaise: parseCostPaise('24.99') }),
  ];
  assert.deepEqual(shoppingSummary(rows), { totalPaise: 5981, priced: 3, unpriced: 1 });
  assert.equal(formatShoppingCost(5981), '₹59.81');
  assert.equal(parseCostPaise('999999.99'), 99999999);
  assert.equal(parseCostPaise(' '), undefined);
  for (const amount of ['-1', '1e2', '1.123', '1000000', ' 1,200 ', '₹40']) {
    assert.throws(() => parseCostPaise(amount), /purchase cost/);
  }
});

test('templates are bounded and keep their individual grocery lines', () => {
  const template = item('tea', { title: 'Tea supplies', checked: true,
    templateItems: [{ title: 'Tea', quantity: ' 2 boxes ', category: ' Pantry ', costPaise: 992 },
      { title: 'Honey' }] });
  assert.equal(isShoppingTemplate(template), true);
  assert.equal(isShoppingItem(template), false);
  assert.equal(template.value.checked, false);
  assert.deepEqual(template.value.templateItems, [{ title: 'Tea', quantity: '2 boxes', category: 'Pantry' }, { title: 'Honey' }]);
  assert.throws(() => item('empty', { title: 'Empty', templateItems: [] }), /grocery items/);
  assert.throws(() => item('oversize', { title: 'Oversize',
    templateItems: Array(SHOPPING_TEMPLATE_LIMIT + 1).fill({ title: 'Item' }) }), /grocery items/);
  assert.throws(() => item('invalid', { title: 'Invalid', templateItems: [{ title: ' ' }] }), /item/);
  assert.throws(() => item('large', { title: 'Large',
    templateItems: Array(SHOPPING_TEMPLATE_LIMIT).fill({ title: '林'.repeat(100) }) }), /too long/);
});

test('categories and independently added bundles stay distinct and survive encrypted backup', async () => {
  const anotherBundleId = '00000000-0000-4000-8000-000000000014';
  const rows = [
    item('apple', { title: 'Apple', category: 'Produce' }),
    item('plum', { title: 'Plum', category: 'produce' }),
    item('wheat', { title: 'Wheat', category: 'Grains', bundleId, bundleName: 'Bread' }),
    item('yeast', { title: 'Yeast', checked: true, quantity: '7 g', costPaise: 1000, bundleId, bundleName: 'Bread' }),
    item('flour', { title: 'Flour', bundleId: anotherBundleId, bundleName: 'Bread' }),
    item('tea', { title: 'Tea' }),
  ];
  assert.deepEqual(shoppingGroups(rows).map(({ name, rows: children }) => [name, children.map(({ id }) => id)]),
    [['Bread', ['wheat', 'yeast']], ['Bread', ['flour']], ['Produce', ['apple', 'plum']], ['', ['tea']]]);
  rows.push(item('template', { title: 'Bread', templateItems: [{ title: 'Flour', quantity: '500 g' }] }));
  const state = emptyHousehold();
  state.rows = Object.fromEntries(rows.map((row) => [row.id, row]));
  const password = 'private grocery backup for test';
  const restored = await decryptBackup(await encryptBackup(state, password), password);
  assert.deepEqual(restored.rows, state.rows);
});
