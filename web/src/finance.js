import { openSheet } from './dialogs.js';
import { bankAccounts, parseBalance, reconcileMonth, reserveTypes } from './finance-model.js';
import { bankAccountTypes, moneyRows, parseAmount, paybackBalance } from './money.js';
import { locale, t } from './i18n.js';
import { validDate } from './schedule.js';
import { formatShoppingCost as rupees } from './shopping.js';
import { safe } from './view.js';

const debtTypes = { emi: 'EMI', loan: 'Loan', card: 'Card balance', supplier: 'Supplier credit', other: 'Other credit' };
const buttons = (label) => `<p class="sheet-error" role="alert"></p><div class="sheet-buttons">
  <button class="button" type="button" data-act="finance-open" data-copy="Back">Back</button>
  <button class="button primary-button" type="submit">${label}</button></div>`;
const currencyInput = (label, name, amount, required = false, max = 14) => `<label class="field">${t(label)}<input name="${name}" inputmode="decimal"
  maxlength="${max}" value="${Number.isInteger(amount) ? (amount / 100).toFixed(2) : ''}" ${required ? 'required' : ''}></label>`;
const dayInput = (label, name, date, required = false) => `<label class="field">${label}<input name="${name}" type="date"
  min="2000-01-01" max="9999-12-31" value="${safe(date)}" ${required ? 'required' : ''}></label>`;

export function financeSheet(positions, state, today) {
  const active = positions.filter(({ value }) => !value.archived);
  const expenses = moneyRows(state, 'spend');
  const credits = expenses.filter(({ value }) => value.credit && (!value.paidOn || value.paidOn > today));
  const owed = expenses.reduce((sum, { value }) => sum + (value.payback ? paybackBalance(value.payback) : 0), 0);
  const sum = (rows) => rows.reduce((total, row) => total + row.value.balancePaise, 0);
  const reserves = active.filter((row) => row.kind === 'reserve');
  const liquid = reserves.filter(({ value }) => !value.type || ['cash', 'bank'].includes(value.type));
  const group = (kind, heading, add) => `<section class="sheet-section"><div class="section-head money-heading">
    <h3>${heading}</h3><button class="button" data-act="finance-edit" data-kind="${kind}">${add}</button></div>
    <ul class="list-card">${positions.filter((row) => row.kind === kind).map(({ id, value, payments }) => `<li class="money-row">
      <div class="money-row-copy"><strong>${safe(value.title)}</strong><p>${rupees(value.balancePaise)} · ${safe(value.date)}${value.archived ? ' · Archived' : ''}</p>
      ${kind === 'reserve' ? `<p>${safe([t(reserveTypes[value.type] ?? 'Unclassified reserve'), value.institution].filter(Boolean).join(' · '))}</p>
        ${value.note ? `<p>${safe(value.note)}</p>` : ''}` : `<p>${safe(debtTypes[value.type])}${value.due ? ' · ' + (value.due < today ? 'Overdue ' : 'Due ') + safe(value.due) : ''}
        ${value.installmentPaise ? ' · Installment ' + rupees(value.installmentPaise) : ''}</p>
        ${payments.length ? `<details><summary>Recent payments</summary><ul>${payments.map((p) =>
          `<li>${safe(p.date)} · ${rupees(p.amountPaise)}</li>`).join('')}</ul></details>` : ''}`}</div>
      <div class="money-row-actions"><div><button class="button" data-act="finance-edit" data-id="${safe(id)}"
        aria-label="Edit ${safe(value.title)}" data-copy="Edit">Edit</button>${kind === 'debt' && !value.archived && value.balancePaise > 0 ?
          `<button class="button" data-act="finance-pay" data-id="${safe(id)}" aria-label="Log payment for ${safe(value.title)}" data-copy="Log payment">Log payment</button>` : ''}</div></div>
      </li>`).join('') || '<li class="empty">Nothing recorded yet.</li>'}</ul></section>`;
  openSheet('Admin money dashboard', `<div class="sheet-buttons"><button class="button primary-button" data-act="finance-month">${t('Monthly balances')}</button></div>
    <dl class="finance-totals"><div><dt>${t('Cash and bank reserves')}</dt><dd>${rupees(sum(liquid))}</dd></div>
      <div><dt>${t('Other assets')}</dt><dd>${rupees(sum(reserves) - sum(liquid))}</dd></div>
      <div><dt>Loans and credit balances</dt><dd>${rupees(sum(active.filter((row) => row.kind === 'debt')))}</dd></div>
      <div><dt data-copy="Unpaid purchases">Unpaid purchases</dt><dd>${rupees(credits.reduce((sum, row) => sum + row.value.amountPaise, 0))}</dd></div>
      <div><dt>${t('Owed to us')}</dt><dd>${rupees(owed)}</dd></div></dl>
    ${group('reserve', t('Cash and assets'), t('Add reserve'))}${group('debt', 'Loans and credits', 'Add obligation')}
    ${credits.length ? `<section class="sheet-section"><h3>Unpaid purchases from Spending</h3>
      <ul class="feed-list">${credits.map(({ value }) => `<li><p>${safe(value.title)} · ${rupees(value.amountPaise)}
        ${value.due ? ' · Due ' + safe(value.due) : ''}</p></li>`).join('')}</ul></section>` : ''}
    <div class="sheet-buttons"><button class="button" data-act="settings" data-copy="Back to settings">Back to settings</button></div>`);
}

export function positionSheet(kind, today, row) {
  const value = row?.value ?? {};
  openSheet(kind === 'reserve' ? 'Cash or asset reserve' : 'Loan or credit', `<form id="finance-form" class="fields"
    data-kind="${kind}" data-id="${safe(row?.id)}" data-revision="${row?.revision ?? 0}">
    <label class="field">Name or masked account<input name="title" value="${safe(value.title)}" placeholder="HDFC *2345" maxlength="100" required></label>
    ${kind === 'debt' ? `<label class="field" data-copy="Type">Type<select name="type">${Object.entries(debtTypes)
      .map(([id, label]) => `<option value="${id}" ${id === value.type ? 'selected' : ''}>${label}</option>`).join('')}</select></label>` :
      `<label class="field">${t('Reserve type')}<select name="type">
        ${row ? `<option value="">${t('Unclassified reserve')}</option>` : ''}${Object.entries(reserveTypes)
          .map(([id, label]) => `<option value="${id}" ${id === value.type ? 'selected' : ''}>${t(label)}</option>`).join('')}</select></label>
      <label class="field">${t('Institution or location (optional)')}<input name="institution" value="${safe(value.institution)}" maxlength="80"></label>
      <label class="field">${t('Note (optional)')}<textarea name="note" maxlength="160" rows="2">${safe(value.note)}</textarea></label>`}
    ${currencyInput(kind === 'reserve' ? 'Available balance (₹)' : 'Outstanding balance (₹)', 'balance', value.balancePaise, true, kind === 'reserve' ? 13 : 10)}
    ${dayInput('Balance as of', 'date', value.date ?? today, true)}
    ${kind === 'debt' ? currencyInput('Installment amount (₹)', 'installment', value.installmentPaise)
      + dayInput('Next due date', 'due', value.due) : ''}
    ${row ? `<label class="check-field"><input type="checkbox" name="archived" ${value.archived ? 'checked' : ''}>Archive this record</label>` : ''}
    ${buttons('Save')}</form>`);
}

export function paymentSheet(row, today) {
  openSheet('Log payment', `<form id="finance-pay-form" class="fields" data-id="${safe(row.id)}" data-revision="${row.revision}">
    <p class="sheet-copy">${safe(row.value.title)} · ${rupees(row.value.balancePaise)} outstanding</p>
    ${currencyInput('Amount paid (₹)', 'amount', Math.min(row.value.installmentPaise || row.value.balancePaise, row.value.balancePaise), true)}
    ${dayInput('Payment date', 'date', today, true)}${dayInput('Next due date', 'due', row.value.due >= today ? row.value.due : '')}
    ${buttons('Log payment')}</form>`);
}

export function positionValue(kind, values) {
  const title = values.title.trim();
  if (!title || /\d(?:[ .-]?\d){11,}/.test(title)) throw new Error('Use a nickname or only the last four digits.');
  if (!validDate(values.date) || (values.due && !validDate(values.due))) throw new Error('Choose a valid date.');
  const reserve = kind === 'reserve';
  const institution = values.institution?.trim();
  const note = values.note?.trim();
  if ([institution, note].some((text) => text && /\d(?:[ .-]?\d){11,}/.test(text))) throw new Error('Use only masked account details.');
  return { title, date: values.date, archived: values.archived === 'on', balancePaise: reserve ? parseBalance(values.balance) : parseAmount(values.balance),
    ...(reserve ? { ...(values.type ? { type: values.type } : {}), ...(institution ? { institution } : {}), ...(note ? { note } : {}) } : {}),
    ...(kind === 'debt' ? { type: values.type, ...(values.due ? { due: values.due } : {}),
      ...(values.installment ? { installmentPaise: parseAmount(values.installment) } : {}) } : {}) };
}

function sourceName(state, source) {
  return source === 'cash' ? t('Cash on hand') : state.rows[source]?.value.title ?? t('Bank account');
}

const recorded = (amount) => Number.isSafeInteger(amount) ? rupees(amount) : t('Not recorded');
const differenceLabel = (difference) => difference === 0 ? t('Tallies') : difference === null ? t('Enter both balances')
  : difference > 0 ? rupees(difference) + ' · ' + t('More than expected') : rupees(-difference) + ' · ' + t('Less than expected');
const currentBalance = (records, month, source) => records.find((row) => row.source === source && row.month === month + '-01');

export function financeMonthSheet(state, today, month, records, transfers = []) {
  const accounts = bankAccounts(state).filter(({ id, value }) => !value.archived || currentBalance(records, month, id));
  const sources = ['cash', ...accounts.map(({ id }) => id)];
  openSheet('Monthly balances', `<div data-finance-month-panel>
    <button class="text-link" data-act="finance-open">${t('Back to admin dashboard')}</button>
    <label class="field">${t('Month')}<input type="month" id="finance-month" min="2000-01" max="${today.slice(0, 7)}"
      value="${safe(month)}" placeholder="YYYY-MM" inputmode="text"></label>
    <ul class="list-card finance-accounts">${sources.map((source) => {
      const row = currentBalance(records, month, source);
      const { difference } = reconcileMonth(state, source, month, row?.value, today, transfers);
      const type = source === 'cash' ? '' : bankAccountTypes[state.rows[source]?.value.accountType];
      const name = sourceName(state, source);
      return `<li class="money-row"><div class="money-row-copy"><h3>${safe(name)}</h3>${type ? `<p>${t(type)}</p>` : ''}
        <p>${t('Opening balance')} · ${recorded(row?.value.openingPaise)}</p>
        <p>${t('Closing balance')} · ${recorded(row?.value.closingPaise)}</p>
        <p class="${difference ? 'money-credit' : ''}">${differenceLabel(difference)}</p></div>
        <button class="button" data-act="finance-balance" data-source="${safe(source)}"
          aria-label="${t('Review balance')} · ${safe(name)}">${t('Review balance')}</button></li>`;
    }).join('')}</ul>
    <p class="field-help">${t('Bank accounts in Money → Manage lists appear here. Cash on hand includes all entries marked Cash.')}</p>
    <section class="sheet-section"><div class="sheet-buttons"><h3>${t('Account transfers')}</h3>
      ${accounts.some(({ value }) => !value.archived) ? `<button class="button" data-act="finance-transfer-add">${t('Record transfer')}</button>` : ''}</div>
      ${transfers.length ? `<ul class="feed-list">${transfers.map((transfer) => `<li><div>
        <strong>${safe(sourceName(state, transfer.source))} → ${safe(sourceName(state, transfer.destination))}</strong>
        <p>${safe(transfer.date)} · ${rupees(transfer.amountPaise)}</p>${transfer.note ? `<p>${safe(transfer.note)}</p>` : ''}</div>
        <button class="button danger" data-act="finance-transfer-remove" data-id="${safe(transfer.id)}">${t('Remove')}</button></li>`).join('')}</ul>` : `<p>${t('No account transfers this month.')}</p>`}
    </section>
  </div>`);
}

export function transferSheet(state, today, month) {
  const accounts = [['cash', t('Cash')], ...bankAccounts(state).filter(({ value }) => !value.archived).map(({ id, value }) => [id, value.title])];
  const options = `<option value="">${t('Choose an account')}</option>${accounts.map(([id, name]) => `<option value="${safe(id)}">${safe(name)}</option>`).join('')}`;
  openSheet('Record transfer', `<form id="finance-transfer-form" class="fields" data-id="${crypto.randomUUID()}">
    <label class="field">${t('From account')}<select name="source" required>${options}</select></label>
    <label class="field">${t('To account')}<select name="destination" required>${options}</select></label>
    ${currencyInput('Amount (₹)', 'amount', undefined, true)}
    <label class="field">${t('Date')}<input type="date" name="date" min="2000-01-01" max="${safe(today)}" value="${safe(month === today.slice(0, 7) ? today : month + '-01')}" required></label>
    <label class="field">${t('Note (optional)')}<textarea name="note" maxlength="160" rows="2"></textarea></label>
    <p class="sheet-copy">${t('A transfer moves money between your accounts and appears in both monthly balances.')}</p>
    <p class="sheet-error" role="alert"></p><div class="sheet-buttons"><button class="button" type="button" data-act="finance-month">${t('Back')}</button>
      <button class="button primary-button" type="submit">${t('Save transfer')}</button></div></form>`);
}

export function monthBalanceSheet(state, today, month, records, source, transfers = []) {
  const row = currentBalance(records, month, source);
  const value = row?.value ?? {};
  const previous = records.find((entry) => entry.source === source && entry.month < month + '-01');
  const priorClosing = previous?.value.closingPaise;
  const result = reconcileMonth(state, source, month, value, today, transfers);
  const title = sourceName(state, source);
  const monthName = new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(month + '-01T12:00Z'));
  openSheet(title, `<form id="finance-month-form" class="fields" data-source="${safe(source)}" data-month="${safe(month)}"
    data-revision="${row?.revision ?? 0}">
    <p class="sheet-copy">${safe(monthName)}</p>
    <div class="field-grid">
      ${currencyInput('Opening balance (₹)', 'opening', value.openingPaise ?? (!row ? priorClosing : null))}
      ${currencyInput('Closing balance (₹)', 'closing', value.closingPaise)}
    </div>
    ${!row && Number.isSafeInteger(priorClosing) ? `<p class="field-help">${t('Opening balance suggested from last month’s closing balance.')}</p>` : ''}
    <dl class="finance-totals">
      <div><dt>${t('Recorded income')}</dt><dd>${rupees(result.income)}</dd></div>
      ${result.repayments ? `<div><dt>${t('Repayments received')}</dt><dd>${rupees(result.repayments)}</dd></div>` : ''}
      ${result.transferIn ? `<div><dt>${t('Transfers in')}</dt><dd>${rupees(result.transferIn)}</dd></div>` : ''}
      ${result.transferOut ? `<div><dt>${t('Transfers out')}</dt><dd>${rupees(result.transferOut)}</dd></div>` : ''}
      <div><dt>${t('Recorded payments')}</dt><dd>${rupees(result.paid)}</dd></div>
      <div><dt>${t('Expected balance')}</dt><dd>${recorded(result.expected)}</dd></div>
      <div><dt>${t('Difference')}</dt><dd>${differenceLabel(result.difference)}</dd></div>
    </dl>
    ${result.unassignedRepayments ? `<p class="field-help">${t('Repayments without a receiving account')} · ${rupees(result.unassignedRepayments)}. ${t('Assign accounts in Money → Paybacks before reconciling.')}</p>` : ''}
    ${result.entries.length ? `<details class="disclosure"><summary>${t('Recorded transactions')} · ${result.entries.length}</summary>
      <ul class="list-card">${result.entries.map(({ title: name, date, amountPaise }) => `<li class="money-row">
        <div class="money-row-copy"><strong>${safe(name)}</strong><p>${safe(date)}</p></div><strong>${rupees(amountPaise)}</strong></li>`).join('')}</ul>
    </details>` : ''}
    <details class="disclosure" ${value.otherInPaise || value.otherOutPaise || value.note ? 'open' : ''}>
      <summary>${t('Transfers and other adjustments')}</summary>
      <div class="field-grid">
        ${currencyInput('Other money in (₹)', 'otherIn', value.otherInPaise || undefined)}
        ${currencyInput('Other money out (₹)', 'otherOut', value.otherOutPaise || undefined)}
      </div>
      <label class="field">${t('Note (optional)')}<textarea name="note" maxlength="160" rows="2">${safe(value.note)}</textarea></label>
      <p class="field-help">${t('Use these fields for movements missing from this account’s recorded activity. Avoid entering recorded repayments again.')}</p>
    </details>
    <p class="field-help">${t('Record the month-end balance or use today’s balance while the month is open. The comparison uses dated payments and linked debit cards.')}</p>
    <p class="sheet-error" role="alert"></p>
    <div class="sheet-buttons"><button class="button" type="button" data-act="finance-month">${t('Back')}</button>
      <button class="button primary-button" type="submit">${t('Save balance')}</button></div>
  </form>`);
}
