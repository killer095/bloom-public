import { dateOffset, dayDistance, validDate } from './schedule.js';

export const moneyKinds = ['subscription', 'spend', 'money_tag', 'payment_method', 'money_category'];
const builtInCategories = ['Groceries', 'Home & bills', 'Transport', 'Health', 'Shopping', 'Entertainment', 'Salary',
  'Business income', 'Reimbursements', 'Other'];
const categoryDefaults = builtInCategories.map((title, index) => ({
  id: 'b1000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
  kind: 'money_category',
  value: { title, archived: false },
}));
for (const [index, title] of ['Produce', 'Rice & grains', 'Dal & pulses', 'Spices', 'Dairy', 'Meal prep', 'Pooja supplies'].entries()) {
  categoryDefaults.push({ id: 'b1100000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
    kind: 'money_category', value: { title, archived: false } });
}
export const billingCycles = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  as_needed: 'Pay as you go',
};
export const transactionModes = { cash: 'Cash', debit_card: 'Debit card', credit_card: 'Credit card', upi: 'UPI',
  bank_transfer: 'Bank transfer', other: 'Other' };
export const paymentGroups = { bank_transfer: 'Bank account', debit_card: 'Debit card', credit_card: 'Credit card' };
export const paymentGroup = (mode) => mode === 'upi' ? 'bank_transfer' : Object.hasOwn(paymentGroups, mode) ? mode : '';
export const bankAccountTypes = { savings: 'Savings', current: 'Current', salary: 'Salary', overdraft: 'Overdraft', other: 'Other' };
export const tagTypeKey = (type) => (type ?? '').normalize('NFKC').trim().toLowerCase();
export const moneyTagName = ({ title, tagType }) => tagType ? tagType + ' · ' + title : title;

export function groupMoneyTags(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = tagTypeKey(row.value.tagType);
    if (!groups.has(key)) groups.set(key, { key, title: row.value.tagType ?? '', rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()].sort((a, b) => Number(!a.key) - Number(!b.key) || a.title.localeCompare(b.title));
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const accountNumber = /\d(?:[ .-]?\d){11,}/;
const maxAmount = 999_999_999;
export const maxPaybackPayments = 20;

export function parseAmount(amount) {
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(String(amount).trim())) {
    throw new Error('Enter an INR amount with up to two decimal places.');
  }
  const [rupees, paise = ''] = String(amount).trim().split('.');
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
}

function text(value, max, label, required = true) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if ((required && !clean) || Array.from(clean).length > max) {
    throw new Error(required ? `Enter a ${label} of up to ${max} characters.` : `Keep ${label} to ${max} characters.`);
  }
  if (accountNumber.test(clean)) throw new Error('Use a nickname or the last four digits for payment identification.');
  return clean;
}

export function moneyReferences(input) {
  const tags = input.tags ?? [];
  const paymentMethod = input.paymentMethod || null;
  if (!Array.isArray(tags) || tags.length > 8 || new Set(tags).size !== tags.length
    || tags.some((tag) => typeof tag !== 'string' || !uuid.test(tag))
    || (paymentMethod !== null && (typeof paymentMethod !== 'string' || !uuid.test(paymentMethod)))) {
    throw new Error('Choose up to eight tags and one saved payment method.');
  }
  return { tags, paymentMethod };
}

export const paymentId = (subscription, period) => `payment-${subscription}-${period}`;

export function paybackBalance({ amountPaise, payments }) {
  return amountPaise - payments.reduce((sum, payment) => sum + payment.amountPaise, 0);
}

export function repaymentDestination(state, selection, existing = {}) {
  if (selection === 'cash' || selection === 'other') return { mode: selection };
  const [mode, paymentMethod, extra] = String(selection ?? '').split(':');
  const account = state.rows[paymentMethod];
  if (extra !== undefined || !['upi', 'bank_transfer'].includes(mode) || account?.kind !== 'payment_method' || account.deleted
    || paymentGroup(account.value.mode) !== 'bank_transfer' || (account.value.archived && existing.paymentMethod !== paymentMethod)) {
    throw new Error('Choose how the repayment was received.');
  }
  return { mode, paymentMethod };
}

function validatePayback(input, expense) {
  const name = text(input.name, 80, 'name for who owes you');
  const { amountPaise, due, payments } = input;
  const positive = (amount) => Number.isInteger(amount) && amount > 0;
  if (!positive(amountPaise) || amountPaise > expense.amountPaise) {
    throw new Error('Enter an amount owed above zero and no greater than the expense.');
  }
  if (due && (!validDate(due) || due < expense.date)) throw new Error('Choose a due date on or after the expense date.');
  if (!Array.isArray(payments) || payments.length > maxPaybackPayments) {
    throw new Error('This expense can hold up to twenty repayments.');
  }
  const clean = payments.map((payment) => {
    if (!uuid.test(payment?.id) || !validDate(payment.date) || payment.date < expense.date || !positive(payment.amountPaise)) {
      throw new Error('Enter a positive repayment and a date on or after the expense date.');
    }
    const entry = { id: payment.id, date: payment.date, amountPaise: payment.amountPaise };
    if (payment.mode === undefined && payment.paymentMethod === undefined) return entry;
    if (!['cash', 'upi', 'bank_transfer', 'other'].includes(payment.mode)) throw new Error('Choose how the repayment was received.');
    const account = payment.paymentMethod;
    if (paymentGroup(payment.mode) === 'bank_transfer') {
      if (typeof account !== 'string' || !uuid.test(account)) throw new Error('Choose a receiving bank account.');
      entry.paymentMethod = account;
    } else if (account != null) throw new Error('Choose a bank transfer or UPI for a receiving account.');
    return { ...entry, mode: payment.mode };
  });
  if (new Set(clean.map(({ id }) => id)).size !== clean.length) throw new Error('A repayment is listed twice.');
  if (paybackBalance({ amountPaise, payments: clean }) < 0) throw new Error('Repayments cannot exceed the amount owed.');
  return { name, amountPaise, ...(due ? { due } : {}), payments: clean };
}

export function validateMoney(kind, input, id, people) {
  if (!moneyKinds.includes(kind)) throw new Error('Choose a Money record type.');
  if (kind === 'money_tag' || kind === 'payment_method' || kind === 'money_category') {
    if (!uuid.test(id)) throw new Error('Invalid label.');
    const value = { title: text(input.title, 100, 'name'), archived: input.archived === true };
    if (kind === 'money_tag' && input.tagType != null) {
      if (typeof input.tagType !== 'string') throw new Error('Enter a tag type.');
      const tagType = text(input.tagType, 40, 'tag type', false);
      if (/[\p{Cc}]/u.test(tagType)) throw new Error('Use a single line for the tag type.');
      if (tagType) value.tagType = tagType;
    }
    if (kind === 'payment_method' && input.mode) {
      if (!Object.hasOwn(transactionModes, input.mode)) throw new Error('Choose a payment type.');
      value.mode = input.mode;
    }
    if (kind === 'payment_method' && input.accountType && paymentGroup(value.mode) === 'bank_transfer') {
      if (!Object.hasOwn(bankAccountTypes, input.accountType)) throw new Error('Choose a bank account type.');
      value.accountType = input.accountType;
    }
    if (kind === 'payment_method' && input.bankAccount && value.mode === 'debit_card') {
      if (typeof input.bankAccount !== 'string' || !uuid.test(input.bankAccount) || input.bankAccount === id) {
        throw new Error('Choose a saved bank account.');
      }
      value.bankAccount = input.bankAccount;
    }
    return value;
  }
  const title = text(input.title, 100, 'vendor');
  const note = text(input.note, 240, 'notes', false);
  const usageBased = kind === 'subscription' && input.repeat === 'as_needed';
  const date = usageBased ? null : input.date;
  if (!usageBased && !validDate(date)) throw new Error('Choose a valid date.');
  const amountPaise = usageBased ? input.amountPaise ?? null : input.amountPaise;
  if (!(usageBased && amountPaise === null) && (!Number.isInteger(amountPaise) || amountPaise < 0 || amountPaise > maxAmount)) {
    throw new Error('Enter an amount up to ₹99,99,999.99.');
  }
  const value = { title, note, date, amountPaise, ...moneyReferences({
    ...input, paymentMethod: input.mode === 'cash' ? null : input.paymentMethod,
  }) };
  if (input.mode) {
    if (!Object.hasOwn(transactionModes, input.mode)) throw new Error('Choose a transaction type.');
    value.mode = input.mode;
  }
  if (input.payer) {
    if (typeof input.payer !== 'string' || !/^[a-zA-Z0-9-]{1,44}$/.test(input.payer)
      || (people && !people.some(({ id }) => id === input.payer))) throw new Error('Choose a profile from this household.');
    value.payer = input.payer;
  }
  if (input.category) {
    if (typeof input.category !== 'string' || !uuid.test(input.category)) throw new Error('Choose a valid category.');
    value.category = input.category;
  }
  if (kind === 'subscription') {
    if (!uuid.test(id) || !Object.hasOwn(billingCycles, input.repeat)) throw new Error('Choose a billing cycle.');
    return { ...value, type: text(input.type, 40, 'type'), repeat: input.repeat, archived: input.archived === true };
  }
  const subscription = input.subscription || null;
  const period = input.period || null;
  if (input.direction !== undefined && !['expense', 'income'].includes(input.direction)) throw new Error('Choose a transaction type.');
  if (input.direction === 'income') {
    if (subscription) throw new Error('Subscription payments are expenses.');
    value.direction = 'income';
  }
  if (input.payback != null) {
    if (subscription || value.direction === 'income') throw new Error('Paybacks are available for one-off expenses.');
    value.payback = validatePayback(input.payback, value);
  }
  if (input.credit === true) {
    if (subscription || value.direction === 'income') throw new Error('Credit terms are available for expenses.');
    if (input.due && (!validDate(input.due) || input.due < date)) throw new Error('Choose a due date on or after purchase.');
    if (input.paidOn && (!validDate(input.paidOn) || input.paidOn < date)) throw new Error('Choose a payment date on or after purchase.');
    value.credit = true;
    if (input.due) value.due = input.due;
    if (input.paidOn) value.paidOn = input.paidOn;
  }
  if (input.shoppingSource) {
    if (subscription || value.direction === 'income' || !/^[a-zA-Z0-9-]{1,150}$/.test(input.shoppingSource)) {
      throw new Error('Invalid shopping purchase.');
    }
    value.shoppingSource = input.shoppingSource;
  }
  if (subscription !== null
    ? !uuid.test(subscription) || (period === null ? !uuid.test(id) : !validDate(period) || id !== paymentId(subscription, period))
    : period !== null || !uuid.test(id)) throw new Error('Invalid subscription payment.');
  return { ...value, subscription, period };
}

export function moneyRows(state, kind) {
  const saved = Object.values(state.rows).filter((row) => !row.deleted && row.kind === kind);
  return kind === 'money_category'
    ? [...saved, ...categoryDefaults.filter(({ id }) => !Object.hasOwn(state.rows, id))]
    : saved;
}

export function moneyLabels(state, kind, selected = []) {
  return moneyRows(state, kind).filter(({ id, value }) => !value.archived || selected.includes(id))
    .sort((a, b) => a.value.title.localeCompare(b.value.title, undefined, { sensitivity: 'base' }));
}

export function moneyLabelNames(state, value) {
  const name = (id, kind) => {
    const row = state.rows[id];
    return row?.kind === kind && !row.deleted ? (kind === 'money_tag' ? moneyTagName(row.value) : row.value.title) : '';
  };
  return [state.people.find(({ id }) => id === value.payer)?.name, transactionModes[value.mode],
    name(value.paymentMethod, 'payment_method'), ...(value.tags ?? []).map((id) => name(id, 'money_tag'))]
    .filter(Boolean);
}

export async function groceryPurchaseId(id) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('bloom:grocery-purchase:' + id)));
  const hex = Array.from(bytes.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function categoryName(state, id) {
  if (!id) return '';
  const row = state.rows[id];
  if (row) return row.kind === 'money_category' && !row.deleted ? row.value.title : '';
  return categoryDefaults.find((entry) => entry.id === id)?.value.title ?? '';
}

function monthlyBill(anchor, offset) {
  const [year, month, day] = anchor.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + offset, 0));
  if (last.getUTCFullYear() > 9999) return null;
  last.setUTCDate(Math.min(day, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

// Start with the current cycle. Older missed periods can be entered as dated spending.
export function nextBill(row, rows, today) {
  const { date, repeat } = row.value;
  if (repeat === 'as_needed') return null;
  const months = { monthly: 1, quarterly: 3, yearly: 12 };
  const monthCount = (value) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));
  const cycle = repeat === 'weekly' ? 7 : months[repeat];
  const interval = repeat === 'weekly' ? dayDistance(date, today) : monthCount(today) - monthCount(date);
  const occurrence = (index) => repeat === 'weekly'
    ? dateOffset(date, index * cycle) : monthlyBill(date, index * cycle);
  let index = Math.max(0, Math.floor(interval / cycle));
  let period = occurrence(index);
  if (period > today && index > 0) period = occurrence(--index);
  while (period && validDate(period)) {
    const paid = rows[paymentId(row.id, period)];
    if (paid?.kind !== 'spend' || paid.deleted) return period;
    period = occurrence(++index);
  }
  return null;
}
