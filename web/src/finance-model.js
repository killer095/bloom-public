import { moneyRows, paymentGroup } from './money.js';
import { validDate } from './schedule.js';

export const reserveTypes = {
  cash: 'Cash on hand', bank: 'Bank balance', deposit: 'Fixed or recurring deposit',
  investment: 'Investments', gold: 'Gold and jewellery', property: 'Property', other: 'Other asset',
};

export function parseBalance(value, signed = false) {
  const clean = String(value ?? '').trim();
  const negative = clean.startsWith('-');
  const amount = negative && signed ? clean.slice(1) : clean;
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(amount)) throw new Error('Enter a rupee amount with up to two decimal places.');
  const [rupees, paise = ''] = amount.split('.');
  const total = Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
  return negative && total ? -total : total;
}

export function monthBalanceValue(values, source) {
  const maybeBalance = (value) => value.trim() ? parseBalance(value, source !== 'cash') : null;
  const optionalMovement = (value) => value.trim() ? parseBalance(value) : 0;
  const note = values.note.trim();
  if (note.length > 160 || /\d(?:[ .-]?\d){11,}/.test(note)) throw new Error('Keep the note short and use only masked account details.');
  return { openingPaise: maybeBalance(values.opening), closingPaise: maybeBalance(values.closing),
    otherInPaise: optionalMovement(values.otherIn), otherOutPaise: optionalMovement(values.otherOut), note };
}

export const isFinanceMonth = (month) => /^\d{4}-\d{2}$/.test(month) && validDate(month + '-01');

export function bankAccounts(state) {
  return moneyRows(state, 'payment_method').filter(({ value }) => paymentGroup(value.mode) === 'bank_transfer');
}

export function transferValue(state, values) {
  const validAccounts = new Set(['cash', ...bankAccounts(state).filter(({ value }) => !value.archived).map(({ id }) => id)]);
  const { source, destination, date } = values;
  if (!validAccounts.has(source) || !validAccounts.has(destination) || source === destination) {
    throw new Error('Choose two different active cash or bank accounts.');
  }
  const amountPaise = parseBalance(values.amount);
  if (!validDate(date) || amountPaise <= 0) throw new Error('Choose a date and positive transfer amount.');
  const note = values.note.trim();
  if (note.length > 160 || /\d(?:[ .-]?\d){11,}/.test(note)) throw new Error('Keep the note short and use only masked account details.');
  return { source, destination, date, amountPaise, note };
}

function transactionAccount(state, value) {
  if (value.mode === 'cash') return 'cash';
  const method = state.rows[value.paymentMethod];
  if (method?.kind !== 'payment_method' || method.deleted) return null;
  const group = paymentGroup(value.mode || method.value.mode);
  if (group === 'bank_transfer' && paymentGroup(method.value.mode) === 'bank_transfer') return method.id;
  if (group === 'debit_card' && method.value.mode === 'debit_card') return method.value.bankAccount ?? null;
  return null;
}

export function reconcileMonth(state, source, month, balance, today, transfers = []) {
  let income = 0;
  let paid = 0;
  let repayments = 0;
  let unassignedRepayments = 0;
  let transferIn = 0;
  let transferOut = 0;
  const entries = [];
  for (const { id, value } of moneyRows(state, 'spend')) {
    for (const payment of value.payback?.payments ?? []) {
      if (!payment.date.startsWith(month + '-') || payment.date > today) continue;
      const account = transactionAccount(state, payment);
      if (!account) unassignedRepayments += payment.amountPaise;
      if (account !== source) continue;
      repayments += payment.amountPaise;
      entries.push({ id: payment.id, title: value.title + ' · ' + 'Repayment', date: payment.date, amountPaise: payment.amountPaise });
    }
    if (transactionAccount(state, value) !== source) continue;
    const date = value.credit ? value.paidOn : value.date;
    if (!date?.startsWith(month + '-') || date > today) continue;
    const incoming = value.direction === 'income';
    if (incoming) income += value.amountPaise;
    else paid += value.amountPaise;
    entries.push({ id, title: value.title, date, amountPaise: incoming ? value.amountPaise : -value.amountPaise });
  }
  for (const transfer of transfers) {
    if (!transfer.date.startsWith(month + '-') || transfer.date > today) continue;
    const incoming = transfer.destination === source;
    if (!incoming && transfer.source !== source) continue;
    if (incoming) transferIn += transfer.amountPaise;
    else transferOut += transfer.amountPaise;
    const other = incoming ? transfer.source : transfer.destination;
    const name = other === 'cash' ? 'Cash' : state.rows[other]?.value.title ?? 'Account';
    entries.push({ id: transfer.id, title: `Transfer ${incoming ? 'from' : 'to'} ${name}`, date: transfer.date,
      amountPaise: incoming ? transfer.amountPaise : -transfer.amountPaise });
  }
  const { openingPaise, closingPaise, otherInPaise = 0, otherOutPaise = 0 } = balance ?? {};
  const expected = Number.isSafeInteger(openingPaise)
    ? openingPaise + income + repayments - paid + transferIn - transferOut + otherInPaise - otherOutPaise : null;
  return { income, paid, expected, difference: expected !== null && Number.isSafeInteger(closingPaise) ? closingPaise - expected : null,
    ...(repayments ? { repayments } : {}), ...(unassignedRepayments ? { unassignedRepayments } : {}),
    ...(transferIn ? { transferIn } : {}), ...(transferOut ? { transferOut } : {}),
    entries: entries.sort((a, b) => b.date.localeCompare(a.date)) };
}
