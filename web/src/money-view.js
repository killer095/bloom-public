import { locale, t } from './i18n.js';
import { openSheet } from './dialogs.js';
import { bankAccounts } from './finance-model.js';
import { moneyReport } from './money-report.js';
import { bankAccountTypes, billingCycles, categoryName, groupMoneyTags, maxPaybackPayments, moneyLabelNames, moneyLabels, moneyRows, nextBill, paybackBalance,
  paymentGroup, paymentGroups, transactionModes } from './money.js';
import { formatShoppingCost } from './shopping.js';
import { icon, moneyPaymentField, moneyTagFields, safe } from './view.js';

const activitySections = { spending: 'Spending', income: 'Income', paybacks: 'Paybacks', subscriptions: 'Subscriptions' };
const tools = { reports: 'Reports', labels: 'Manage lists' };
const sectionButton = (id, label, active, extra = '') =>
  `<button class="${extra || 'button'}${active ? ' selected' : ''}" data-act="money-section"
    data-section="${id}" aria-current="${active ? 'true' : 'false'}">${t(label)}</button>`;
const labelTypes = { money_tag: 'tag', payment_method: 'payment method', money_category: 'category' };
export const labelLists = { money_category: 'Categories', money_tag: 'Tags', payment_method: 'Payment methods' };
const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthNames = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const days = (date) => dates.format(new Date(date + 'T12:00Z'));
const option = (id, name, selected) => `<option value="${safe(id)}" ${id === selected ? 'selected' : ''}>${safe(name)}</option>`;

function chips(state, value) {
  const names = [categoryName(state, value.category), ...moneyLabelNames(state, value)].filter(Boolean);
  return names.length ? `<ul class="money-chips">${names.map((name) => `<li>${safe(name)}</li>`).join('')}</ul>` : '';
}

function editButton(row) {
  return `<button class="button" data-act="money-edit" data-id="${safe(row.id)}" aria-label="Edit ${safe(row.value.title)}" data-copy="Edit">Edit</button>`;
}

function paybackButton(row) {
  const label = paybackBalance(row.value.payback) > 0 ? 'Record repayment' : 'View repayments';
  return `<button class="button" data-act="money-payback" data-id="${safe(row.id)}"
    aria-label="${safe(t(label))} · ${safe(row.value.title)}">${t(label)}</button>`;
}

function paybackList(state, today, filter, filtering) {
  const rows = moneyRows(state, 'spend').filter(({ value }) => value.payback && (!filter || value.tags.includes(filter)))
    .map((row) => ({ row, balance: paybackBalance(row.value.payback) }))
    .sort((a, b) => (a.balance === 0) - (b.balance === 0) || b.row.value.date.localeCompare(a.row.value.date));
  const total = rows.reduce((sum, entry) => sum + entry.balance, 0);
  return `<section class="summary-card money-overview" aria-labelledby="money-activity-title">
    <div class="money-overview-head">
      <div class="summary-heading"><span class="tile">${icon('money')}</span><h2 id="money-activity-title">${t('Paybacks')}</h2></div>
      <button class="button primary-button" data-act="money-add" data-kind="spend" data-payback="true">${icon('plus', 18)} ${t('Add purchase')}</button>
    </div>
    <div class="money-total"><strong>${t('Owed to us')}</strong><b>${formatShoppingCost(total)}</b></div>
    ${filtering}</section>
    <div class="list-card">${rows.length ? `<ul>${rows.map(({ row, balance }) => {
      const { title, date, payback } = row.value;
      return `<li class="money-row"><div class="money-row-copy"><h3>${safe(title)}</h3>
        <p>${safe(payback.name)} · ${safe(days(date))}</p>
        ${balance > 0 && payback.due ? `<p class="money-credit">${t(payback.due < today ? 'Overdue' : 'Due')} ${safe(days(payback.due))}</p>` : ''}</div>
        <div class="money-row-actions"><strong>${balance > 0 ? formatShoppingCost(balance) + ' · ' + t('Still owed') : t('Repaid')}</strong>
          <div>${paybackButton(row)}${editButton(row)}</div></div></li>`;
    }).join('')}</ul>` : `<p class="empty">${t(filter ? 'No paybacks with this tag.' : 'Add a purchase you paid for and track what you get back.')}</p>`}</div>`;
}

function repaymentOptions(state, payment = {}) {
  const selected = payment.paymentMethod ? `${payment.mode}:${payment.paymentMethod}` : (payment.mode ?? '');
  const options = [['', t('Choose how received')], ['cash', t('Cash')], ['other', t('Other / unassigned')]];
  for (const { id, value } of bankAccounts(state)) {
    if (value.archived && id !== payment.paymentMethod) continue;
    for (const mode of ['upi', 'bank_transfer']) options.push([`${mode}:${id}`, `${t(transactionModes[mode])} · ${value.title}`]);
  }
  return options.map(([value, label]) => `<option value="${safe(value)}" ${selected === value ? 'selected' : ''}>${safe(label)}</option>`).join('');
}

export function paybackSheet(state, row, today) {
  const { title, date, payback } = row.value;
  const balance = paybackBalance(payback);
  openSheet(balance > 0 ? 'Record repayment' : 'Repayments', `
    <p class="sheet-copy"><strong>${safe(title)}</strong> · ${safe(payback.name)}</p>
    <dl class="payback-totals">
      <div><dt>${t('Amount owed')}</dt><dd>${formatShoppingCost(payback.amountPaise)}</dd></div>
      <div><dt>${t('Repaid')}</dt><dd>${formatShoppingCost(payback.amountPaise - balance)}</dd></div>
      <div><dt>${t('Still owed')}</dt><dd>${formatShoppingCost(balance)}</dd></div>
    </dl>
    ${balance > 0 && date <= today && payback.payments.length < maxPaybackPayments ? `
      <form id="money-payback-form" class="fields" data-id="${safe(row.id)}">
        <label class="field">${t('Amount received (₹)')}<input name="amount" inputmode="decimal" maxlength="10" value="${(balance / 100).toFixed(2)}" required></label>
        <label class="field">${t('Received on')}<input name="date" type="date" min="${safe(date)}" max="${safe(today)}" value="${safe(today)}" required></label>
        <label class="field">${t('Received via')}<select name="destination" required>${repaymentOptions(state)}</select></label>
        <p class="sheet-error" role="alert"></p>
        <div class="sheet-buttons"><button class="button primary-button" type="submit">${t('Save repayment')}</button></div>
      </form>` : ''}
    ${payback.payments.length ? `<section class="sheet-section"><h3>${t('Repayment history')}</h3>
      <ul class="feed-list">${payback.payments.slice().sort((a, b) => b.date.localeCompare(a.date)).map((payment) =>
        `<li><p>${safe(days(payment.date))} · ${formatShoppingCost(payment.amountPaise)}</p>
          <p class="field-help">${safe(payment.mode ? t(transactionModes[payment.mode]) : t('Destination unassigned'))}${payment.paymentMethod ? ' · ' + safe(state.rows[payment.paymentMethod]?.value.title ?? t('Unknown account')) : ''}</p>
          <details class="disclosure"><summary>${t('Edit receiving account')}</summary>
            <form class="fields" data-id="${safe(row.id)}" data-payment="${safe(payment.id)}" data-repayment-destination>
              <label class="field">${t('Received via')}<select name="destination" required>${repaymentOptions(state, payment)}</select></label>
              <p class="sheet-error" role="alert"></p><button class="button" type="submit">${t('Save receiving account')}</button>
            </form></details>
          <button class="button danger" data-act="money-remove-repayment" data-id="${safe(row.id)}"
            data-payment="${safe(payment.id)}">${t('Remove')}</button></li>`).join('')}</ul></section>` : ''}`);
}

function subscriptionList(state, today, filter, filtering) {
  const rows = moneyRows(state, 'subscription').filter(({ value }) => !filter || value.tags.includes(filter))
    .map((row) => ({ row, period: row.value.archived ? null : nextBill(row, state.rows, today) }))
    .sort((a, b) => Number(a.row.value.archived) - Number(b.row.value.archived)
      || (a.period ?? '').localeCompare(b.period ?? '') || a.row.value.title.localeCompare(b.row.value.title));
  return `<section class="summary-card money-overview" aria-labelledby="money-activity-title">
    <div class="money-overview-head">
      <div class="summary-heading"><span class="tile">${icon('plan')}</span><h2 id="money-activity-title">${t('Subscriptions')}</h2></div>
      <button class="button primary-button" data-act="money-add" data-kind="subscription">${icon('plus', 18)} ${t('Add subscription')}</button>
    </div>
    ${filtering}
    </section>
    <div class="list-card">${rows.length ? `<ul>${rows.map(({ row, period }) => {
      const { value } = row;
      const status = value.archived ? 'Archived' : period ? (period < today ? 'Overdue ' : 'Due ') + days(period) : '';
      return `<li class="money-row"><div class="money-row-copy"><h3>${safe(value.title)}</h3>
        <p>${safe(value.type)} · ${safe(billingCycles[value.repeat])}${status ? ' · ' + safe(status) : ''}</p>
        ${value.note ? `<p>${safe(value.note)}</p>` : ''}${chips(state, value)}</div>
        <div class="money-row-actions"><strong>${Number.isInteger(value.amountPaise) ? formatShoppingCost(value.amountPaise) : t('Amount varies')}</strong>
          <div>${period || (!value.archived && value.repeat === 'as_needed') ? `<button class="button" data-act="money-record-payment" data-id="${safe(row.id)}"
            aria-label="Record payment for ${safe(value.title)}" data-copy="Record payment">Record payment</button>` : ''}${editButton(row)}</div>
        </div></li>`;
    }).join('')}</ul>` : `<p class="empty">${filter ? 'No subscriptions with this tag.' : 'Add a subscription to track its next bill.'}</p>`}</div>`;
}

function transactionList(state, month, filter, income, filtering) {
  const rows = moneyRows(state, 'spend').filter(({ value }) => value.date.startsWith(month)
    && (value.direction === 'income') === income
    && (!filter || value.tags.includes(filter)))
    .sort((a, b) => b.value.date.localeCompare(a.value.date) || a.value.title.localeCompare(b.value.title));
  const total = rows.reduce((sum, { value }) => sum + value.amountPaise, 0);
  return `<section class="summary-card money-overview" aria-labelledby="money-activity-title">
    <div class="money-overview-head">
      <div class="summary-heading"><span class="tile">${icon('money')}</span><h2 id="money-activity-title">${t(income ? 'Income' : 'Spending')}</h2></div>
      <button class="button primary-button" data-act="money-add" data-kind="spend" data-direction="${income ? 'income' : 'expense'}">${icon('plus', 18)} ${t(income ? 'Add income' : 'Add expense')}</button>
    </div>
    <div class="money-total"><div><strong>${t(income ? 'Income total' : 'Expenses total')}</strong>
      <p>${rows.length} ${income ? (rows.length === 1 ? 'income entry' : 'income entries') : rows.length === 1 ? 'expense' : 'expenses'}</p></div><b>${formatShoppingCost(total)}</b></div>
    ${filtering}
    </section>
    <div class="list-card">${rows.length ? `<ul>${rows.map((row) => {
      const { value } = row;
      return `<li class="money-row"><div class="money-row-copy"><h3>${safe(value.title)}</h3>
        <p>${safe(days(value.date))}${value.period ? ' · Subscription bill for ' + safe(days(value.period))
          : value.subscription ? ' · ' + t('Pay-as-you-go payment') : ''}</p>
        ${value.credit ? `<p class="money-credit">${value.paidOn ? 'Credit paid ' + safe(days(value.paidOn))
          : 'On credit' + (value.due ? ' · Due ' + safe(days(value.due)) : '')}</p>` : ''}
        ${value.payback ? `<p>${safe(value.payback.name)} · ${paybackBalance(value.payback)
          ? formatShoppingCost(paybackBalance(value.payback)) + ' · ' + t('Still owed') : t('Repaid')}</p>` : ''}
        ${value.note ? `<p>${safe(value.note)}</p>` : ''}${chips(state, value)}</div>
        <div class="money-row-actions"><strong>${formatShoppingCost(value.amountPaise)}</strong><div>${income ? '' :
          `<button class="button" data-act="receipt-export" data-id="${safe(row.id)}" aria-label="Receipt for ${safe(value.title)}" data-copy="Receipt">Receipt</button>`}${value.payback ? paybackButton(row) : ''}${editButton(row)}</div></div></li>`;
    }).join('')}</ul>` : `<p class="empty">No ${income ? 'income entries' : 'expenses'} match these filters.</p>`}</div>
    ${income ? '' : '<div class="money-shopping"><button class="text-link" data-act="nav" data-tab="lists">View shopping spending in Lists</button><button class="text-link" data-act="receipt-open">Open encrypted receipt</button></div>'}`;
}

function labelManager(state, kind, query) {
  const rows = moneyRows(state, kind).sort((a, b) => a.value.title.localeCompare(b.value.title));
  const list = (entries) => `<div class="list-card"><ul>${entries.map((row) => {
    const { title, tagType, mode, accountType, bankAccount, archived } = row.value;
    const detail = [tagType, t(paymentGroups[paymentGroup(mode)] ?? ''), t(bankAccountTypes[accountType] ?? ''),
      state.rows[bankAccount]?.value.title].filter(Boolean).join(' · ');
    return `<li class="money-row" data-label-row="${safe(title + ' ' + detail)}"><div class="money-row-copy"><h3>${safe(title)}</h3>
      ${detail ? `<p>${safe(detail)}</p>` : ''}${archived ? `<p>${t('Archived')}</p>` : ''}</div>${editButton(row)}</li>`;
  }).join('')}</ul><p class="empty" data-label-empty hidden>${t('No matching entries.')}</p></div>`;
  const archive = rows.filter(({ value }) => value.archived);
  return `<section class="section" id="manage-money-lists">
    <div class="section-head money-heading"><h2>${t('Manage lists')}</h2>
      <button class="button primary-button" data-act="money-add" data-kind="${kind}">${t('New ' + labelTypes[kind])}</button></div>
    <div class="money-list-tabs" aria-label="${t('Money lists')}">${Object.entries(labelLists).map(([id, label]) =>
      `<button class="button" data-act="money-list" data-kind="${id}" aria-pressed="${id === kind}">${t(label)}</button>`).join('')}</div>
    <label class="field money-list-search">${t('Search this list')}<input id="money-list-search" type="search" value="${safe(query)}"></label>
    ${list(rows.filter(({ value }) => !value.archived))}
    ${archive.length ? `<details id="money-list-archive" class="disclosure"><summary>${t('Archived')} · ${archive.length}</summary>${list(archive)}</details>` : ''}
  </section>`;
}

export function filterMoneyLists(panel, query) {
  if (!panel) return;
  const term = query.trim().toLocaleLowerCase();
  panel.querySelectorAll('.list-card').forEach((list) => {
    const rows = [...list.querySelectorAll('[data-label-row]')];
    rows.forEach((row) => { row.hidden = !row.dataset.labelRow.toLocaleLowerCase().includes(term); });
    list.querySelector('[data-label-empty]').hidden = rows.some((row) => !row.hidden);
  });
  const archive = panel.querySelector('#money-list-archive');
  if (archive && term && archive.querySelector('[data-label-row]:not([hidden])')) archive.open = true;
}

function reportTable(report) {
  const { current, prior } = report;
  const cashFlow = (ledger) => ledger.income + (ledger.paybacksReceived ?? 0) - (ledger.cashPaid ?? ledger.expenses);
  const totals = [
    ['Income', current.income, prior.income],
    ['Expenses', current.expenses, prior.expenses],
    ['Cash paid', current.cashPaid ?? current.expenses, prior.cashPaid ?? prior.expenses],
    ...(current.paybacksReceived || prior.paybacksReceived
      ? [['Repayments received', current.paybacksReceived ?? 0, prior.paybacksReceived ?? 0]] : []),
    ['Net cash flow', cashFlow(current), cashFlow(prior)],
    ['Subscription payments', current.subscriptionPayments, prior.subscriptionPayments],
  ];
  const names = new Intl.ListFormat(locale(), { type: 'disjunction' });
  return `<p class="field-help">${safe(days(report.start))} – ${safe(days(report.end))}.
      Previous period starts ${safe(days(report.previous))}.</p>
    ${report.filters?.length ? `<ul class="money-chips" aria-label="${t('Applied filters')}">${report.filters.map(([label, value]) =>
      `<li>${safe(t(label))} · ${safe(Array.isArray(value) ? names.format(value) : value)}</li>`).join('')}</ul>` : ''}
    <div class="list-card money-report-table"><table><thead><tr><th scope="col">Total</th>
      <th scope="col">Selected</th><th scope="col" data-copy="Previous">Previous</th></tr></thead><tbody>
      ${totals.map(([title, now, before]) => `<tr><th scope="row">${t(title)}</th>
        <td>${formatShoppingCost(now)}</td><td>${formatShoppingCost(before)}</td></tr>`).join('')}</tbody></table></div>
    <section class="section"><div class="section-head"><h3>Expenses by category</h3></div>
      <div class="list-card">${current.categories.length ? `<ul>${current.categories.map(([name, amount]) =>
        `<li class="money-row"><span class="money-row-copy">${safe(name)}</span><strong>${formatShoppingCost(amount)}</strong></li>`).join('')}</ul>`
      : '<p class="empty">No categorized spending for this period.</p>'}</div></section>`;
}

function tagOptions(rows, selected) {
  return groupMoneyTags(rows).map(({ title, rows: tags }) => {
    const choices = tags.map(({ id, value }) => option(id, value.title, selected)).join('');
    return title ? `<optgroup label="${safe(title)}">${choices}</optgroup>` : choices;
  }).join('');
}

function reportFilter(key, label, emptyLabel, selected, groups) {
  const id = 'money-report-' + key;
  return `<details class="disclosure report-filter" id="${id}">
    <summary>${t(label)} <span>${selected.length ? selected.length + ' ' + t('selected') : t(emptyLabel)}</span></summary>
    <div class="report-filter-options">${groups.map(({ title, options }) => `<fieldset class="report-filter-group">
      <legend class="${title ? '' : 'sr'}">${safe(title || t(label))}</legend>
      ${options.length ? options.map(([value, text]) => `<label class="check-field">
        <input type="checkbox" id="${id}-${safe(encodeURIComponent(value))}" value="${safe(value)}"
          data-report-filter="${key}" ${selected.includes(value) ? 'checked' : ''}><span>${safe(text)}</span></label>`).join('')
        : `<p class="field-help">${t('No choices yet.')}</p>`}
    </fieldset>`).join('')}</div>
  </details>`;
}

function reportsView(state, { period, date, end, filters }) {
  const custom = period === 'custom';
  const valid = !custom || Boolean(date && end && date <= end);
  const hasFilters = Object.values(filters).some((values) => values.length);
  const types = groupMoneyTags(moneyRows(state, 'money_tag'));
  const rowOptions = (rows) => rows.map(({ id, value }) => [id, value.title]);
  const filter = (key, label, none, options) => reportFilter(key, label, none, filters[key] ?? [], [{ options }]);
  const inputDate = (id, label, value) => `<label class="field">${t(label)}<input type="date" id="${id}"
    min="2000-02-01" max="9999-10-31" value="${safe(value)}" required></label>`;
  return `<div class="section-head"><h2 data-copy="Cash flow report">Cash flow report</h2></div>
    <div class="money-filters">
      <label class="field">${t('Period')}<select id="money-report-period">${option('weekly', t('Weekly'), period)}
        ${option('monthly', t('Monthly'), period)}${option('custom', t('Custom range'), period)}</select></label>
      ${inputDate('money-report-date', custom ? 'Start date' : 'Date in period', date)}
      ${custom ? inputDate('money-report-end', 'End date', end) : ''}
    </div>
    <details class="disclosure" id="money-report-filters" ${hasFilters ? 'open' : ''}>
      <summary>${t('Report filters')}</summary>
      <p class="field-help">${t('A transaction must match at least one choice in each filter you use.')}</p>
      <div class="report-filter-grid">
      ${filter('payer', 'Person', 'All profiles', state.people.map(({ id, name }) => [id, name]))}
      ${filter('paymentMethod', 'Account or card', 'All accounts and cards', rowOptions(moneyRows(state, 'payment_method')))}
      ${filter('mode', 'Payment type', 'All payment types', Object.entries(transactionModes).map(([id, title]) => [id, t(title)]))}
      ${filter('category', 'Category', 'All categories', rowOptions(moneyRows(state, 'money_category')))}
      ${filter('tagType', 'Tag type', 'All tag types', types.filter(({ key }) => key).map(({ key, title }) => [key, title]))}
      ${reportFilter('tag', 'Tag value', 'All tags', filters.tag ?? [], types.length
        ? types.map(({ title, rows }) => ({ title: title || t('Tags without a type'), options: rowOptions(rows) }))
        : [{ options: [] }])}
      </div>
      ${hasFilters ? `<button class="button" data-act="money-clear-report-filters">${t('Clear filters')}</button>` : ''}
    </details>
    ${valid ? reportTable(moneyReport(state, period, date, filters, end))
      : `<p class="field-help" role="status">${t('Choose an end date on or after the start date.')}</p>`}
    <p class="field-help">Cash flow uses payment dates. Shopping costs and private loan payments enter this report only when recorded in Money.</p>
    <div class="money-nav money-report-files"><button class="button" data-act="money-export-report" data-copy="Download encrypted report"
      ${valid ? '' : 'disabled'}>Download encrypted report</button>
      <button class="button" data-act="money-open-report">Open encrypted report</button></div>`;
}

function transactionMode(value) {
  return `<label class="field money-payment-field" data-copy="Payment type">Payment type<select name="mode">
    ${option('', t('Unspecified'), value)}${Object.entries(transactionModes).map(([id, title]) => option(id, t(title), value)).join('')}
    </select></label>`;
}

export function openMoneyReport(report) {
  const titles = { weekly: 'Weekly cash flow report', monthly: 'Monthly cash flow report', custom: 'Custom cash flow report' };
  openSheet(titles[report.period], reportTable(report));
}

export function moneyView(state, today, section, month, filter, report, list, search) {
  const transactions = section === 'spending' || section === 'income';
  const months = new Set([today.slice(0, 7), month]);
  if (transactions) moneyRows(state, 'spend').forEach(({ value }) => months.add(value.date.slice(0, 7)));
  const filtering = Object.hasOwn(activitySections, section) ? `<div class="money-filters">
    ${transactions ? `<label class="field" data-copy="Month">Month<select id="money-month">${[...months].sort().reverse().map((id) =>
      option(id, monthNames.format(new Date(id + '-01T12:00Z')), month)).join('')}</select></label>` : ''}
    <details class="disclosure" id="money-tag-filters" ${filter ? 'open' : ''}><summary>${t('Filter by tag')}</summary>
      <label class="field"><span class="sr">${t('Filter by tag')}</span><select id="money-tag-filter">${option('', t('All tags'), filter)}${
        tagOptions(moneyRows(state, 'money_tag'), filter)}</select></label></details>
    </div>` : '';
  return `<div class="intro"><h1 data-copy="Money">Money</h1></div>
  <div class="narrow"><nav class="money-navigation" aria-label="Money sections">
    <div class="money-activity">${Object.entries(activitySections).map(([id, label]) => sectionButton(id, label, section === id)).join('')}</div>
    <div class="money-tools">${Object.entries(tools).map(([id, label]) => sectionButton(id, label, section === id, 'text-link')).join('')}</div>
  </nav>
  ${section === 'labels' ? labelManager(state, list, search)
    : section === 'reports' ? reportsView(state, report)
      : transactions ? transactionList(state, month, filter, section === 'income', filtering)
        : section === 'paybacks' ? paybackList(state, today, filter, filtering)
          : subscriptionList(state, today, filter, filtering)}</div>`;
}

export function moneySheet(state, kind, today, row, payment, direction) {
  const value = row?.value ?? payment ?? {};
  const label = labelTypes[kind];
  const recurring = kind === 'subscription';
  const usageBased = recurring && value.repeat === 'as_needed';
  const income = kind === 'spend' && (value.direction ?? direction) === 'income';
  const title = label || (recurring ? 'subscription' : income ? 'income' : 'expense');
  const canBuyOnCredit = kind === 'spend' && !income && !value.subscription;
  const nameLabel = kind === 'money_tag' ? 'Tag value' : 'Name';
  const fields = label ? `${kind === 'money_tag' ? `<label class="field">${t('Tag type')}<input name="tagType"
    maxlength="40" value="${safe(value.tagType)}" list="money-tag-types" placeholder="e.g. Project"></label>
    <datalist id="money-tag-types">${groupMoneyTags(moneyRows(state, 'money_tag')).filter(({ key }) => key)
      .map(({ title }) => `<option value="${safe(title)}"></option>`).join('')}</datalist>` : ''}
    <label class="field">${t(nameLabel)}<input name="title" autocomplete="off" maxlength="100" value="${safe(value.title)}" required></label>
    ${kind === 'payment_method' ? `<p class="field-help">Use a nickname such as HDFC *2345. Archive an account or card to remove it from new transactions.</p>
      <label class="field" data-copy="Account or card type">Account or card type<select name="mode">${option('', t('Unspecified'), paymentGroup(value.mode))}
        ${Object.entries(paymentGroups).map(([id, name]) => option(id, t(name), paymentGroup(value.mode))).join('')}</select></label>
      <label class="field" data-bank-account-type ${paymentGroup(value.mode) === 'bank_transfer' ? '' : 'hidden'}>${t('Bank account type')}<select name="accountType">
        ${option('', t('Unspecified'), value.accountType)}${Object.entries(bankAccountTypes).map(([id, name]) => option(id, t(name), value.accountType)).join('')}</select></label>
      <label class="field" data-bank-account-link ${value.mode === 'debit_card' ? '' : 'hidden'}>${t('Linked bank account')}<select name="bankAccount">
        ${option('', t('Unspecified'), value.bankAccount)}${bankAccounts(state).filter(({ id, value: entry }) => !entry.archived || id === value.bankAccount)
          .map(({ id, value: entry }) => option(id, entry.title, value.bankAccount)).join('')}</select></label>` : ''}`
    : `<label class="field">${t(income ? 'Source' : recurring ? 'Vendor' : 'Expense name')}<input name="title" autocomplete="off" maxlength="100" value="${safe(value.title)}" required></label>
    <div class="field-grid"><label class="field"><span ${recurring ? 'data-subscription-amount' : ''}>${t(usageBased ? 'Typical amount (optional)' : 'Amount (₹)')}</span>
      <input name="amount" inputmode="decimal" maxlength="10" value="${Number.isInteger(value.amountPaise) ? (value.amountPaise / 100).toFixed(2) : ''}" ${usageBased ? '' : 'required'}></label>
    <label class="field" ${recurring ? 'data-subscription-date' : ''} ${usageBased ? 'hidden' : ''}><span ${canBuyOnCredit ? 'data-expense-date' : ''}>${t(recurring ? 'First bill date'
      : income ? 'Received on' : value.credit ? 'Purchase date' : 'Paid on')}</span><input name="date" type="date"
      min="2000-01-01" max="9999-12-31" value="${safe(value.date || today)}" ${usageBased ? 'disabled' : 'required'}></label></div>
    ${recurring ? `<div class="field-grid"><label class="field" data-copy="Type">Type<input name="type" maxlength="40" placeholder="e.g. Streaming" value="${safe(value.type)}" required></label>
      <label class="field" data-copy="Recurrence">Recurrence<select name="repeat">${Object.entries(billingCycles).map(([id, name]) => option(id, t(name), value.repeat || 'monthly')).join('')}</select></label></div>` : ''}
    ${value.period ? `<p class="field-help">Subscription bill for ${safe(days(value.period))}</p>` : ''}
    <div class="field-grid">${transactionMode(value.mode)}${moneyPaymentField(state, value)}</div>
    <details class="disclosure" ${value.payer || value.credit || value.note || value.category ? 'open' : ''}>
      <summary data-copy="More details">More details</summary>
      <label class="field money-payment-field">${t(income ? 'Received by' : 'Paid by')}<select name="payer">
        ${option('', t('Unspecified'), value.payer)}${state.people.map(({ id, name }) => option(id, name, value.payer)).join('')}</select></label>
      <label class="field money-payment-field" data-copy="Category">Category<select name="category">${option('', t('Uncategorized'), value.category)}
        ${moneyLabels(state, 'money_category', [value.category]).map(({ id, value: category }) => option(id, category.title, value.category)).join('')}</select></label>
      <label class="field" data-copy="About">About<textarea name="note" maxlength="240" rows="2">${safe(value.note)}</textarea></label>
      ${canBuyOnCredit ? `<label class="check-field" data-copy="Purchase on credit"><input type="checkbox" name="credit" ${value.credit ? 'checked' : ''}> Purchase on credit</label>
        <div class="field-grid" data-credit-fields ${value.credit ? '' : 'hidden'}>
          <label class="field" data-copy="Due date">Due date<input type="date" name="due" value="${safe(value.due)}"></label>
          <label class="field" data-copy="Settled date">Settled date<input type="date" name="paidOn" value="${safe(value.paidOn)}"></label>
        </div>` : ''}
    </details>
    ${canBuyOnCredit ? `<label class="check-field"><input type="checkbox" name="paybackEnabled" ${value.payback ? 'checked' : ''}
        ${value.payback?.payments.length ? 'disabled' : ''}>${t('Someone will pay us back')}</label>
      <fieldset class="fields money-payback-fields" data-payback-fields ${value.payback ? '' : 'hidden disabled'}>
        <label class="field">${t('Who owes us?')}<input name="paybackName" list="payback-people" autocomplete="off"
          value="${safe(value.payback?.name)}" maxlength="80" required></label>
        <datalist id="payback-people">${state.people.map(({ name }) => `<option value="${safe(name)}"></option>`).join('')}</datalist>
        <div class="field-grid"><label class="field">${t('Amount owed (₹)')}<input name="paybackAmount" inputmode="decimal" maxlength="10"
          value="${value.payback?.amountPaise ? (value.payback.amountPaise / 100).toFixed(2) : ''}" placeholder="${t('Full amount')}" aria-describedby="payback-amount-help"></label>
        <label class="field">${t('Payback due date (optional)')}<input type="date" name="paybackDue" value="${safe(value.payback?.due)}"></label></div>
        <p class="field-help" id="payback-amount-help">${t('Leave the amount owed blank if they owe the full purchase amount.')}</p>
      </fieldset>` : ''}
    ${moneyTagFields(state, value)}`;
  openSheet(payment?.subscription ? 'Record subscription payment' : payment?.shoppingSource ? 'Record shopping purchase' : (row ? 'Edit ' : 'Add ') + title,
    `<form id="money-form" data-kind="${kind}" data-id="${safe(row?.id)}" data-subscription="${safe(value.subscription)}"
      data-period="${safe(value.period)}" data-shopping-source="${safe(value.shoppingSource)}"${income ? ' data-direction="income"' : ''}>
      <div class="fields">${fields}${row && kind !== 'spend' ? `<label class="money-archive"><input type="checkbox" name="archived" ${value.archived ? 'checked' : ''}>Archived</label>` : ''}
      <p class="sheet-error" role="alert"></p></div><div class="sheet-buttons">
      ${row && kind === 'spend' ? `<button class="button danger" type="button" data-act="money-delete" data-id="${safe(row.id)}">Delete ${title}</button>` : ''}
      <button class="button" type="button" data-act="close" data-copy="Cancel">Cancel</button>
      <button class="button primary-button" type="submit">${t(payment?.subscription ? 'Save payment' : 'Save ' + title)}</button>
    </div></form>`);
}
