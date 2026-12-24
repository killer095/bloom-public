import { categoryName, groupMoneyTags, moneyRows, moneyTagName, tagTypeKey, transactionModes } from './money.js';
import { dateOffset, dayDistance, validDate } from './schedule.js';

function monthStart(date, offset) {
  const [year, month] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10);
}

function ranges(period, date) {
  if (period === 'weekly') {
    const weekday = new Date(date + 'T00:00Z').getUTCDay();
    const start = dateOffset(date, -((weekday + 6) % 7));
    return [dateOffset(start, -7), start, dateOffset(start, 7)];
  }
  return [-1, 0, 1].map((offset) => monthStart(date, offset));
}

const choices = (value) => new Set(Array.isArray(value) ? value : value ? [value] : []);

function matchingRows(state, { payer, category, tagType, tag }) {
  const typedTags = tagType.size ? new Set(moneyRows(state, 'money_tag')
    .filter(({ value }) => tagType.has(tagTypeKey(value.tagType))).map(({ id }) => id)) : null;
  return moneyRows(state, 'spend').filter(({ value }) =>
    (!payer.size || payer.has(value.payer))
    && (!category.size || category.has(value.category))
    && (!tag.size || value.tags.some((id) => tag.has(id)))
    && (!typedTags || value.tags.some((id) => typedTags.has(id))));
}

function filterLabels(state, filters) {
  const tagTypes = new Map(filters.tagType.size ? groupMoneyTags(moneyRows(state, 'money_tag'))
    .map(({ key, title }) => [key, title]) : []);
  return [
    ['Person', filters.payer, (id) => state.people.find((person) => person.id === id)?.name ?? 'Selected profile'],
    ['Account or card', filters.paymentMethod, (id) => state.rows[id]?.value.title ?? 'Selected account'],
    ['Payment type', filters.mode, (id) => transactionModes[id] ?? 'Selected payment type'],
    ['Category', filters.category, (id) => categoryName(state, id) || 'Selected category'],
    ['Tag type', filters.tagType, (key) => tagTypes.get(key) ?? key],
    ['Tag', filters.tag, (id) => state.rows[id] ? moneyTagName(state.rows[id].value) : 'Selected tag'],
  ].filter(([, ids]) => ids.size).map(([label, ids, name]) => {
    const names = [...ids].map(name);
    return [label, names.length === 1 ? names[0] : names];
  });
}

function ledger(state, rows, start, end, { paymentMethod, mode }) {
  const result = { income: 0, expenses: 0, cashPaid: 0, subscriptionPayments: 0, count: 0, categories: [] };
  const categories = new Map();
  const accountMatches = (value) => (!paymentMethod.size || paymentMethod.has(value.paymentMethod))
    && (!mode.size || mode.has(value.mode));
  for (const { value } of rows) {
    for (const payment of value.payback?.payments ?? []) {
      if (accountMatches(payment) && payment.date >= start && payment.date < end) {
        result.paybacksReceived = (result.paybacksReceived ?? 0) + payment.amountPaise;
      }
    }
    if (!accountMatches(value)) continue;
    const paymentDate = value.credit ? value.paidOn : value.date;
    if (value.direction !== 'income' && paymentDate && paymentDate >= start && paymentDate < end) {
      result.cashPaid += value.amountPaise;
    }
    if (value.date < start || value.date >= end) continue;
    result.count++;
    if (value.direction === 'income') {
      result.income += value.amountPaise;
      continue;
    }
    result.expenses += value.amountPaise;
    if (value.subscription) result.subscriptionPayments += value.amountPaise;
    categories.set(value.category, (categories.get(value.category) ?? 0) + value.amountPaise);
  }
  result.categories = [...categories].map(([id, amount]) => [categoryName(state, id) || 'Uncategorized', amount])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return result;
}

export function moneyReport(state, period, date, filters = {}, lastDate) {
  if (!['weekly', 'monthly', 'custom'].includes(period) || !validDate(date) || date < '2000-02-01' || date > '9999-10-31') {
    throw new Error('Choose a valid reporting date.');
  }
  let previous;
  let start;
  let end;
  if (period === 'custom') {
    if (!validDate(lastDate) || lastDate < date || lastDate > '9999-10-31') {
      throw new Error('Choose an end date on or after the start date.');
    }
    start = date;
    end = dateOffset(lastDate, 1);
    const previousTime = Date.parse(start + 'T00:00Z') - dayDistance(start, end) * 86_400_000;
    previous = new Date(Math.max(Date.UTC(2000, 0, 1), previousTime)).toISOString().slice(0, 10);
  } else {
    [previous, start, end] = ranges(period, date);
  }
  const selected = {
    payer: choices(filters.payer), paymentMethod: choices(filters.paymentMethod), mode: choices(filters.mode),
    category: choices(filters.category), tagType: choices(filters.tagType), tag: choices(filters.tag),
  };
  const rows = matchingRows(state, selected);
  const selections = filterLabels(state, selected);
  return { period, previous, start, end: dateOffset(end, -1), ...(selections.length ? { filters: selections } : {}),
    current: ledger(state, rows, start, end, selected), prior: ledger(state, rows, previous, start, selected) };
}

export function validateReport(report) {
  const totals = ['income', 'expenses', 'subscriptionPayments', 'count'];
  const nonnegative = (amount) => Number.isSafeInteger(amount) && amount >= 0;
  const validLedger = (ledger) => ledger && totals.every((key) => nonnegative(ledger[key]))
    && (ledger.cashPaid === undefined || nonnegative(ledger.cashPaid))
    && (ledger.paybacksReceived === undefined || nonnegative(ledger.paybacksReceived))
    && Array.isArray(ledger.categories) && ledger.categories.every((pair) =>
      Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && pair[0].length <= 200 && nonnegative(pair[1]));
  const filterText = (text) => typeof text === 'string' && text.length <= 300;
  const validFilters = report?.filters === undefined || (Array.isArray(report.filters) && report.filters.length <= 6
    && report.filters.every((pair) => Array.isArray(pair) && pair.length === 2 && filterText(pair[0])
      && (filterText(pair[1]) || (Array.isArray(pair[1]) && pair[1].length > 0 && pair[1].every(filterText)))));
  if (!['weekly', 'monthly', 'custom'].includes(report?.period) || !validFilters
    || ![report.previous, report.start, report.end].every(validDate)
    || report.previous >= report.start || report.start > report.end
    || !validLedger(report.current) || !validLedger(report.prior)) throw new Error('This file does not contain a Bloom Money report.');
  return report;
}
