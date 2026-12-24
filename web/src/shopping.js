import { moneyReferences } from './money.js';

export const SHOPPING_TEMPLATE_LIMIT = 12;
const MAX_COST_PAISE = 99_999_999;
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function field(value, limit, label) {
  if (value == null) return '';
  if (typeof value !== 'string' || Array.from(value.trim()).length > limit) {
    throw new Error(label + ' must be at most ' + limit + ' characters.');
  }
  return value.trim();
}

function itemDetails(input) {
  const details = {};
  const quantity = field(input.quantity, 48, 'Quantity');
  const category = field(input.category, 48, 'Category');
  if (quantity) details.quantity = quantity;
  if (category) details.category = category;
  return details;
}

export function parseCostPaise(amount) {
  const value = String(amount ?? '').trim();
  if (!value) return undefined;
  if (!/^(?:\d{1,6}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) {
    throw new Error('Enter a purchase cost from ₹0 to ₹9,99,999.99 with at most two decimals.');
  }
  const [rupees, paise = ''] = value.split('.');
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
}

export function validateShopping(item, input) {
  if (input.templateItems !== undefined) {
    if (!Array.isArray(input.templateItems) || input.templateItems.length === 0 ||
        input.templateItems.length > SHOPPING_TEMPLATE_LIMIT) {
      throw new Error('A template needs 1 to ' + SHOPPING_TEMPLATE_LIMIT + ' grocery items.');
    }
    item.templateItems = Array.from(input.templateItems, (line) => {
      if (!line || typeof line !== 'object') throw new Error('Enter a name for each template item.');
      const title = field(line.title, 100, 'Item name');
      if (!title) throw new Error('Enter a name for each template item.');
      return { title, ...itemDetails(line) };
    });
    if (new TextEncoder().encode(JSON.stringify(item)).length > 3000) {
      throw new Error('This template is too long. Use shorter item names or split it in two.');
    }
    return item;
  }

  Object.assign(item, itemDetails(input));
  const { tags, paymentMethod } = moneyReferences(input);
  if (tags.length) item.tags = tags;
  if (paymentMethod) item.paymentMethod = paymentMethod;
  item.checked = input.checked === true;
  if (input.costPaise !== undefined) {
    if (!Number.isInteger(input.costPaise) || input.costPaise < 0 || input.costPaise > MAX_COST_PAISE) {
      throw new Error('Enter a purchase cost from ₹0 to ₹9,99,999.99.');
    }
    item.costPaise = input.costPaise;
  }
  if (input.bundleId !== undefined || input.bundleName !== undefined) {
    if (typeof input.bundleId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(input.bundleId)) {
      throw new Error('This shopping bundle is invalid.');
    }
    const bundleName = field(input.bundleName, 100, 'Bundle name');
    if (!bundleName) throw new Error('This shopping bundle needs a name.');
    item.bundleId = input.bundleId;
    item.bundleName = bundleName;
  }
  return item;
}

export const isShoppingTemplate = (row) => row?.kind === 'grocery' && !row.deleted && Array.isArray(row.value.templateItems);
export const isShoppingItem = (row) => row?.kind === 'grocery' && !row.deleted && !isShoppingTemplate(row);

export const formatShoppingCost = (paise) => money.format(paise / 100);

export function shoppingSummary(rows) {
  const result = { totalPaise: 0, priced: 0, unpriced: 0 };
  for (const row of rows) {
    if (!isShoppingItem(row) || !row.value.checked) continue;
    if (Number.isInteger(row.value.costPaise)) {
      result.totalPaise += row.value.costPaise;
      result.priced++;
    } else {
      result.unpriced++;
    }
  }
  return result;
}

export function shoppingGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    const { bundleId, bundleName, category } = row.value;
    const key = bundleId ? 'bundle:' + bundleId : 'category:' + (category || '').toLowerCase();
    if (!groups.has(key)) groups.set(key, { name: bundleName || category || '', rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()].sort((a, b) =>
    Number(!a.name) - Number(!b.name) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export function shoppingDetail(value) {
  return [value.quantity, value.category, value.note,
    value.checked && Number.isInteger(value.costPaise) ? formatShoppingCost(value.costPaise) : '']
    .filter(Boolean).join(' · ');
}
