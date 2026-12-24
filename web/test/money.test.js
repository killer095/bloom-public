import assert from 'node:assert/strict';
import test from 'node:test';
import { decryptBackup, encryptBackup, encryptPrivateFile, readPrivateFile } from '../src/backup.js';
import { emptyHousehold, itemCompleted, validateItem } from '../src/model.js';
import { moneyReport, validateReport } from '../src/money-report.js';
import { monthBalanceValue, reconcileMonth, transferValue } from '../src/finance-model.js';
import { groupMoneyTags, moneyLabelNames, moneyLabels, nextBill, parseAmount, paybackBalance, paymentId, validateMoney } from '../src/money.js';
import { occurrenceKey } from '../src/schedule.js';

const subscription = '77777777-7777-4777-8777-777777777777';
const tag = '88888888-8888-4888-8888-888888888888';
const method = '99999999-9999-4999-8999-999999999999';
const manual = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bill = { title: 'Hosting', type: 'Software', note: 'Business site', date: '2027-01-31', repeat: 'monthly',
  amountPaise: 62_905, tags: [tag], paymentMethod: method, archived: false };

test('monthly balances tally posted payments and linked debit cards without counting credit purchases twice', () => {
  const state = emptyHousehold();
  const bank = validateMoney('payment_method', { title: 'Bank', mode: 'bank_transfer', accountType: 'savings' }, method);
  const debit = validateMoney('payment_method', { title: 'Debit', mode: 'debit_card', bankAccount: method }, tag);
  state.rows[method] = { id: method, kind: 'payment_method', value: bank };
  state.rows[tag] = { id: tag, kind: 'payment_method', value: debit };
  for (const [id, value] of Object.entries({
    income: { date: '2027-02-01', direction: 'income', mode: 'upi', paymentMethod: method, amountPaise: 25000 },
    groceries: { date: '2027-02-03', mode: 'debit_card', paymentMethod: tag, amountPaise: 4000 },
    credit: { date: '2027-01-31', credit: true, paidOn: '2027-02-06', mode: 'upi', paymentMethod: method, amountPaise: 1000 },
    unpaid: { date: '2027-02-07', credit: true, mode: 'upi', paymentMethod: method, amountPaise: 9000 },
    future: { date: '2027-02-20', mode: 'upi', paymentMethod: method, amountPaise: 8000 },
    cash: { date: '2027-02-02', mode: 'cash', amountPaise: 3000 },
    card: { date: '2027-02-04', mode: 'credit_card', paymentMethod: method, amountPaise: 500 },
  })) state.rows[id] = { id, kind: 'spend', value };
  const balance = monthBalanceValue({ opening: '1000', closing: '1180', otherIn: '', otherOut: '20', note: '' }, method);
  const { entries, ...totals } = reconcileMonth(state, method, '2027-02', balance, '2027-02-09');
  assert.deepEqual(totals,
    { income: 25000, paid: 5000, expected: 118000, difference: 0 });
  assert.deepEqual(entries.map(({ id }) => id), ['credit', 'groceries', 'income']);
  const cash = reconcileMonth(state, 'cash', '2027-02', null, '2027-02-09');
  assert.equal(cash.paid, 3000);
  assert.equal(cash.difference, null);
  assert.throws(() => monthBalanceValue({ opening: '-1', closing: '', otherIn: '', otherOut: '', note: '' }, 'cash'));
});

test('repayments reduce the linked balance and enter cash flow in the month received', async () => {
  const state = emptyHousehold();
  const payment = { id: tag, date: '2027-02-05', amountPaise: 750 };
  const payback = { name: 'Meera', amountPaise: 1500, due: '2027-02-07', payments: [payment] };
  const expense = { title: 'Shared purchase', date: '2027-01-31', amountPaise: 2500, payback };
  const value = validateMoney('spend', expense, manual);
  assert.equal(paybackBalance(value.payback), 750);
  state.rows[manual] = { id: manual, kind: 'spend', value };
  const report = moneyReport(state, 'monthly', '2027-02-08');
  assert.equal(report.prior.expenses, 2500);
  assert.equal(report.current.paybacksReceived, 750);
  assert.equal(report.current.income, 0);
  assert.equal(report.current.expenses, 0);
  assert.equal(validateReport(report).current.paybacksReceived, 750);
  const password = 'Synthetic repayment backup password';
  const restored = await decryptBackup(await encryptBackup(state, password), password);
  assert.deepEqual(restored.rows[manual].value.payback, payback);

  const savePayback = (update) => validateMoney('spend', { ...expense, payback: { ...payback, ...update } }, manual);
  assert.throws(() => savePayback({ amountPaise: 2501 }), /greater than the expense/);
  assert.throws(() => savePayback({ payments: [payment, payment] }), /listed twice/);
  assert.throws(() => savePayback({ payments: [{ ...payment, amountPaise: 1501 }] }), /cannot exceed/);
  assert.throws(() => savePayback({ payments: [{ ...payment, date: '2027-01-30' }] }), /on or after/);
  assert.throws(() => validateMoney('spend', { ...expense, direction: 'income' }, manual), /one-off expenses/);
});

test('repayments post once to the receiving cash or bank account on their own date', async () => {
  const state = emptyHousehold();
  state.rows[method] = { id: method, kind: 'payment_method', value: { title: 'Bank', mode: 'bank_transfer' } };
  const payments = [
    { id: tag, date: '2027-02-01', amountPaise: 500, mode: 'cash' },
    { id: crypto.randomUUID(), date: '2027-02-05', amountPaise: 700, mode: 'upi', paymentMethod: method },
    { id: crypto.randomUUID(), date: '2027-02-06', amountPaise: 300 },
  ];
  const expense = { title: 'Shared purchase', date: '2027-01-31', amountPaise: 2500, mode: 'cash',
    payback: { name: 'Meera', amountPaise: 2500, payments } };
  state.rows[manual] = { id: manual, kind: 'spend', value: validateMoney('spend', expense, manual) };
  const start = { openingPaise: 10000, closingPaise: 10500 };
  assert.equal(reconcileMonth(state, 'cash', '2027-02', start, '2027-02-09').difference, 0);
  assert.equal(reconcileMonth(state, method, '2027-02', start, '2027-02-09').expected, 10700);
  assert.equal(reconcileMonth(state, 'cash', '2027-02', start, '2027-02-02').entries.length, 1);
  assert.equal(moneyReport(state, 'monthly', '2027-02-08', { paymentMethod: method }).current.paybacksReceived, 700);
  assert.equal(moneyReport(state, 'monthly', '2027-02-08').current.income, 0);
  const restore = await decryptBackup(await encryptBackup(state, 'Synthetic repayment account password'), 'Synthetic repayment account password');
  assert.deepEqual(restore.rows[manual].value.payback.payments, payments);
  assert.throws(() => validateMoney('spend', { ...expense, payback: { ...expense.payback,
    payments: [{ ...payments[1], paymentMethod: undefined }] } }, manual), /account/);
});

test('an account transfer moves cash between accounts without becoming income or spending', () => {
  const state = emptyHousehold();
  state.rows[method] = { id: method, kind: 'payment_method', value: { title: 'Bank', mode: 'bank_transfer' } };
  const values = { date: '2027-02-05', source: method, destination: 'cash', amount: '12.50', note: 'Withdrawal' };
  const transfer = { id: manual, ...transferValue(state, values) };
  const balance = { openingPaise: 10000 };
  assert.equal(reconcileMonth(state, method, '2027-02', balance, '2027-02-08', [transfer]).expected, 8750);
  assert.equal(reconcileMonth(state, 'cash', '2027-02', balance, '2027-02-08', [transfer]).expected, 11250);
  assert.equal(reconcileMonth(state, 'cash', '2027-02', balance, '2027-02-04', [transfer]).expected, 10000);
  assert.equal(moneyReport(state, 'monthly', '2027-02-08').current.count, 0);
  assert.throws(() => transferValue(state, { ...values, destination: method }), /different active/);
  state.rows[method].value.archived = true;
  assert.throws(() => transferValue(state, values), /different active/);
});

test('reminder categories survive backup and legacy reminders still use General', async () => {
  const state = emptyHousehold();
  const input = { title: 'Synthetic reminder', date: '2027-01-31', time: '20:00' };
  const general = validateItem('reminder', input, []);
  assert.deepEqual(validateItem('reminder', { ...input, reminderType: 'general' }, []), general);
  for (const reminderType of ['medication', 'appointment']) {
    state.rows[reminderType] = { id: reminderType, kind: 'reminder', value: validateItem('reminder', { ...input, reminderType }, []) };
  }
  assert.throws(() => validateItem('reminder', { ...input, reminderType: 'invalid' }, []));
  assert.throws(() => validateItem('task', { ...input, reminderType: 'medication' }, []));
  const password = 'Synthetic reminder backup password';
  const backup = await decryptBackup(await encryptBackup(state, password), password);
  assert.equal(backup.rows.medication.value.reminderType, 'medication');
  assert.equal(backup.rows.appointment.value.reminderType, 'appointment');
});

test('Everyone has a completion per profile and Anyone keeps a shared optional completion', () => {
  const state = { ...emptyHousehold(), people: [{ id: 'alex', name: 'Alex' }, { id: 'sam', name: 'Sam' }] };
  const date = '2027-01-31';
  const input = { title: 'Check in', date, time: '20:00' };
  const row = { id: 'check-in', kind: 'reminder', value: validateItem('reminder', input, state.people) };
  const optional = { ...row, id: 'optional', value: validateItem('reminder', { ...input, person: 'anyone' }, state.people) };
  state.rows[occurrenceKey(row.id, date, 'alex')] = { value: { done: true } };
  assert.equal(itemCompleted(state, row, date, 'alex'), true);
  assert.equal(itemCompleted(state, row, date, 'sam'), false);
  assert.equal(itemCompleted(state, row, date), false);
  state.rows[occurrenceKey(row.id, date, 'sam')] = { value: { done: true } };
  assert.equal(itemCompleted(state, row, date), true);
  state.rows[occurrenceKey(optional.id, date)] = { value: { done: true } };
  assert.equal(itemCompleted(state, optional, date, 'sam'), true);
  assert.throws(() => validateItem('task', { ...input, person: 'anyone' }, state.people));
});

test('reports compare income and expenses across calendar boundaries and reopen encrypted', async () => {
  const state = emptyHousehold();
  const category = moneyLabels(state, 'money_category').find((row) => row.value.title === 'Home & bills');
  state.rows[category.id] = { ...category, value: { title: 'Household bills', archived: true } };
  const income = validateMoney('spend', { ...bill, direction: 'income', title: 'Employer', amountPaise: 50_000 }, manual);
  const expense = validateMoney('spend', { ...bill, category: category.id, date: '2027-02-01' }, tag);
  state.rows[manual] = { kind: 'spend', value: income };
  state.rows[tag] = { kind: 'spend', value: expense };
  const report = moneyReport(state, 'weekly', '2027-02-02');
  assert.equal(report.start, '2027-02-01');
  assert.equal(report.prior.income, 50_000);
  assert.deepEqual(report.current.categories, [['Household bills', 62_905]]);
  assert.equal(moneyReport(state, 'monthly', '2027-02-02').prior.income, 50_000);
  assert.throws(() => validateMoney('spend', { ...bill, direction: 'income', subscription, period: bill.date },
    paymentId(subscription, bill.date)));
  const raw = await encryptPrivateFile('money-report', report, 'synthetic file password');
  assert.ok(!raw.includes('Household bills'));
  await assert.rejects(readPrivateFile('money-report', raw, 'wrong password'));
  assert.deepEqual(validateReport(await readPrivateFile('money-report', raw, 'synthetic file password')), report);
});

test('credit purchases affect spending at purchase and cash flow at settlement', () => {
  const state = emptyHousehold();
  const date = '2027-01-31';
  const input = { title: 'Shop', date, amountPaise: 2500, payer: 'alex', mode: 'upi',
    credit: true, due: '2027-02-10', paidOn: '2027-02-04' };
  const value = validateMoney('spend', input, manual, [{ id: 'alex' }]);
  state.rows[manual] = { id: manual, kind: 'spend', value };
  const february = moneyReport(state, 'monthly', '2027-02-10');
  assert.equal(february.prior.expenses, 2500);
  assert.equal(february.prior.cashPaid, 0);
  assert.equal(february.current.expenses, 0);
  assert.equal(february.current.cashPaid, 2500);
  for (const change of [{ payer: 'other' }, { mode: 'invalid' }, { due: '2027-01-01' }, { direction: 'income' }]) {
    assert.throws(() => validateMoney('spend', { ...input, ...change }, manual, [{ id: 'alex' }]));
  }
});

test('billing uses the original day after short, leap and quarterly months', () => {
  const row = { id: subscription, value: bill };
  const rows = {};
  assert.equal(nextBill(row, rows, '2027-02-01'), '2027-01-31');
  rows[paymentId(subscription, '2027-01-31')] = { kind: 'spend', value: {} };
  assert.equal(nextBill(row, rows, '2027-02-01'), '2027-02-28');
  rows[paymentId(subscription, '2027-02-28')] = { kind: 'spend', value: {} };
  assert.equal(nextBill(row, rows, '2027-02-28'), '2027-03-31');
  rows[paymentId(subscription, '2027-02-28')].deleted = true;
  assert.equal(nextBill(row, rows, '2027-03-01'), '2027-02-28');
  assert.equal(nextBill({ id: subscription, value: { ...bill, repeat: 'quarterly' } }, rows, '2027-03-01'), '2027-04-30');
  assert.equal(nextBill({ id: subscription, value: { ...bill, date: '2024-02-29', repeat: 'yearly' } },
    { [paymentId(subscription, '2027-02-28')]: { kind: 'spend' } }, '2027-03-01'), '2028-02-29');
  assert.equal(nextBill({ id: subscription, value: { ...bill, repeat: 'weekly', date: '9999-12-31' } },
    { [paymentId(subscription, '9999-12-31')]: { kind: 'spend' } }, '9999-12-31'), null);
});

test('money validates precise paise, dates, reference bounds and payment IDs', () => {
  assert.equal(parseAmount('629.05'), bill.amountPaise);
  assert.equal(parseAmount('9999999.99'), 999_999_999);
  for (const value of ['2.345', '10000000', '', '1e5', '-2']) assert.throws(() => parseAmount(value));
  for (const bad of [{ tags: [tag, tag] }, { date: '2027-02-29' }, { note: '1234.5678.1234.5678' }, { repeat: 'daily' }]) {
    assert.throws(() => validateMoney('subscription', { ...bill, ...bad }, subscription));
  }
  assert.throws(() => validateMoney('payment_method', { title: 'Visa 1234 5678 1234 5678' }, method));
  assert.equal(validateMoney('payment_method', { title: 'Visa •1234' }, method).title, 'Visa •1234');
  assert.throws(() => validateMoney('spend', { ...bill, subscription, period: bill.date }, manual));
  const id = paymentId(subscription, bill.date);
  assert.equal(validateMoney('spend', { ...bill, subscription, period: bill.date }, id).period, bill.date);
});

test('archived labels remain on old transactions and encrypted backups preserve Money and grocery references', async () => {
  const state = emptyHousehold();
  const id = paymentId(subscription, bill.date);
  const records = [
    [subscription, 'subscription', validateMoney('subscription', bill, subscription)],
    [tag, 'money_tag', validateMoney('money_tag', { title: 'Studio', archived: true }, tag)],
    [method, 'payment_method', validateMoney('payment_method', { title: 'Business Visa •1234' }, method)],
    [id, 'spend', validateMoney('spend', { ...bill, subscription, period: bill.date }, id)],
    [manual, 'grocery', validateItem('grocery', { title: 'Milk', tags: [tag], paymentMethod: method }, [])],
  ];
  state.rows = Object.fromEntries(records.map(([id, kind, value]) => [id, { id, kind, value }]));
  assert.deepEqual(moneyLabels(state, 'money_tag'), []);
  assert.equal(moneyLabels(state, 'money_tag', [tag])[0].id, tag);
  assert.deepEqual(moneyLabelNames(state, bill), ['Business Visa •1234', 'Studio']);
  const encrypted = await encryptBackup(state, 'A synthetic backup password');
  assert.ok(!encrypted.includes('Business Visa'));
  const restored = await decryptBackup(encrypted, 'A synthetic backup password');
  for (const [id, kind, value] of records) assert.deepEqual(restored.rows[id], { id, kind, value, rev: 0, deleted: false });
});

test('typed tags and custom report filters keep historical and credit payments accurate', () => {
  const state = { ...emptyHousehold(), people: [{ id: 'alex', name: 'Alex' }, { id: 'sam', name: 'Sam' }] };
  const purpose = '66666666-6666-4666-8666-666666666666';
  const second = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  state.rows[tag] = { id: tag, kind: 'money_tag', value: validateMoney('money_tag', { title: 'Studio', tagType: 'Project', archived: true }, tag) };
  state.rows[purpose] = { id: purpose, kind: 'money_tag', value: validateMoney('money_tag', { title: 'Office', tagType: 'project' }, purpose) };
  state.rows[method] = { id: method, kind: 'payment_method', value: validateMoney('payment_method', { title: 'Office bank' }, method) };
  assert.equal(groupMoneyTags([state.rows[tag], state.rows[purpose]])[0].rows.length, 2);
  assert.deepEqual(moneyLabelNames(state, { tags: [tag] }), ['Project · Studio']);
  const expense = { ...bill, paymentMethod: method, tags: [tag], date: '2027-02-01', credit: true, paidOn: '2027-02-05', mode: 'upi' };
  state.rows[manual] = { id: manual, kind: 'spend', value: validateMoney('spend', { ...expense, payer: 'alex' }, manual, state.people) };
  state.rows[second] = { id: second, kind: 'spend', value: validateMoney('spend', { ...expense, payer: 'sam' }, second, state.people) };
  const report = moneyReport(state, 'custom', '2027-02-04', { payer: 'alex', paymentMethod: method, mode: 'upi', tagType: 'project', tag }, '2027-02-05');
  assert.equal(report.previous, '2027-02-02');
  assert.equal(report.current.expenses, 0);
  assert.equal(report.current.cashPaid, expense.amountPaise);
  assert.deepEqual(report.filters, [['Person', 'Alex'], ['Account or card', 'Office bank'], ['Payment type', 'UPI'],
    ['Tag type', 'Project'], ['Tag', 'Project · Studio']]);
  assert.deepEqual(validateReport(report), report);
  assert.throws(() => moneyReport(state, 'custom', '2027-02-05', {}, '2027-02-04'));
});

test('reports match alternatives within a filter and combine filters across a transaction', async () => {
  const people = [{ id: 'alex', name: 'Alex' }, { id: 'sam', name: 'Sam' }, { id: 'jo', name: 'Jo' }];
  const state = { ...emptyHousehold(), people };
  const put = (kind, input) => {
    const id = crypto.randomUUID();
    state.rows[id] = { id, kind, value: validateMoney(kind, input, id, people) };
    return id;
  };
  const bank = put('payment_method', { title: 'Bank' });
  const card = put('payment_method', { title: 'Card' });
  const groceries = put('money_category', { title: 'Weekly groceries' });
  const travel = put('money_category', { title: 'Travel' });
  const project = put('money_tag', { title: 'Studio', tagType: 'Project' });
  const business = put('money_tag', { title: 'Business', tagType: 'Purpose' });
  const personal = put('money_tag', { title: 'Personal', tagType: 'Purpose' });

  put('spend', { ...bill, payer: 'alex', paymentMethod: bank, mode: 'upi', category: groceries, tags: [project, business] });
  put('spend', { ...bill, payer: 'sam', paymentMethod: card, mode: 'credit_card', category: travel, tags: [personal] });
  put('spend', { ...bill, payer: 'jo', paymentMethod: bank, mode: 'upi', category: groceries, tags: [project, business] });
  put('spend', { ...bill, payer: 'alex', mode: 'cash', category: groceries, tags: [project, business] });
  put('spend', { ...bill, payer: 'sam', paymentMethod: card, mode: 'credit_card', category: groceries, tags: [] });

  const filters = { payer: ['alex', 'sam'], paymentMethod: [bank, card], mode: ['upi', 'credit_card'],
    category: [groceries, travel], tagType: ['project', 'purpose'], tag: [business, personal] };
  const report = moneyReport(state, 'monthly', bill.date, filters);
  assert.equal(report.current.count, 2);
  assert.equal(report.current.expenses, bill.amountPaise * 2);
  assert.deepEqual(report.filters, [
    ['Person', ['Alex', 'Sam']], ['Account or card', ['Bank', 'Card']], ['Payment type', ['UPI', 'Credit card']],
    ['Category', ['Weekly groceries', 'Travel']], ['Tag type', ['Project', 'Purpose']],
    ['Tag', ['Purpose · Business', 'Purpose · Personal']],
  ]);
  assert.equal(moneyReport(state, 'monthly', bill.date, { ...filters, tagType: ['project'] }).current.count, 1);
  assert.equal(moneyReport(state, 'monthly', bill.date, { tag: [] }).current.count, 5);
  const password = 'Synthetic multi-select report';
  const encrypted = await encryptPrivateFile('money-report', report, password);
  assert.deepEqual(validateReport(await readPrivateFile('money-report', encrypted, password)), report);
  assert.deepEqual(validateReport({ ...report, filters: [['Person', 'Alex']] }).filters, [['Person', 'Alex']]);
  assert.throws(() => validateReport({ ...report, filters: [['Person', ['Alex', false]]] }));
});

test('pay-as-you-go subscriptions support an optional estimate and multiple payments on one day', () => {
  const state = emptyHousehold();
  const value = validateMoney('subscription', { ...bill, repeat: 'as_needed', amountPaise: undefined }, subscription);
  assert.equal(value.date, null);
  assert.equal(value.amountPaise, null);
  assert.equal(nextBill({ id: subscription, value }, {}, bill.date), null);
  assert.equal(validateMoney('subscription', { ...value, amountPaise: 5000 }, subscription).amountPaise, 5000);
  assert.throws(() => validateMoney('subscription', { ...value, repeat: 'monthly' }, subscription));
  const payment = { ...bill, subscription, period: null, amountPaise: 1000 };
  for (const id of [manual, crypto.randomUUID()]) {
    state.rows[id] = { id, kind: 'spend', value: validateMoney('spend', payment, id) };
  }
  assert.throws(() => validateMoney('spend', { ...payment, amountPaise: null }, manual));
  assert.equal(moneyReport(state, 'monthly', bill.date).current.subscriptionPayments, 2000);
});
