import { openSheet } from './dialogs.js';
import { t } from './i18n.js';
import { formatShoppingCost } from './shopping.js';
import { validDate } from './schedule.js';
import { safe } from './view.js';

const label = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const metrics = [
  ['Income', 'incomePaise', formatShoppingCost],
  ['Spending', 'expensePaise', formatShoppingCost],
  ['Repayments received', 'paybacksReceivedPaise', formatShoppingCost, true],
  ['Subscription payments', 'subscriptionPaise', formatShoppingCost],
  ['Tasks checked off', 'tasksCompleted', String],
  ['Reminders checked off', 'remindersCompleted', String],
  ['Meal preps done', 'mealsPrepared', String],
];

export function openSavedFamilyReview(value) {
  if (!value || !['weekly', 'monthly'].includes(value.period) || !validDate(value.date) ||
      !value.summary || !value.summary.previous || ![value.summary, value.summary.previous].every((summary) =>
        metrics.every(([, key, , optional]) => (optional && summary[key] === undefined)
          || (Number.isSafeInteger(summary[key]) && summary[key] >= 0)))) {
    throw new Error('This is not a valid Bloom family review.');
  }
  const weekly = value.period === 'weekly';
  monthlyReviewSheet({ owner: true, reviews: [{ [weekly ? 'week' : 'month']: value.date, summary: value.summary }] }, weekly, true);
}

export function monthlyReviewSheet({ owner, reviews }, weekly = false, imported = false) {
  const title = weekly ? 'Weekly reviews' : 'Monthly reviews';
  openSheet(title, !owner ? '<p class="sheet-copy">Reviews are available to family admins.</p>'
    : reviews.length ? reviews.map(({ month, week, summary, seenAt }) => `
      <section class="sheet-section">
        <h3>${weekly ? safe('Week of ' + week) : safe(label.format(new Date(month.slice(0, 7) + '-01T12:00Z')))}</h3>
        <div class="list-card money-report-table"><table><thead><tr>
          <th scope="col">Total</th><th scope="col">${weekly ? 'This week' : 'This month'}</th><th scope="col" data-copy="Previous">Previous</th>
        </tr></thead><tbody>
          ${metrics.filter(([, key, , optional]) => !optional || summary[key] || summary.previous?.[key])
        .map(([name, key, format]) => `<tr><th scope="row">${t(name)}</th>
            <td>${safe(format(summary[key] ?? 0))}</td><td>${safe(format(summary.previous?.[key] ?? 0))}</td></tr>`).join('')}
        </tbody></table></div>
        ${seenAt || weekly || imported ? '' : `<button class="button" data-act="monthly-review-seen" data-month="${safe(month.slice(0, 7))}">Mark as read</button>`}
        ${imported ? '' : `<button class="button" data-act="export-family-review" data-period="${weekly ? 'weekly' : 'monthly'}"
          data-date="${safe(weekly ? week : month)}" data-copy="Download encrypted review">Download encrypted review</button>`}
      </section>`).join('')
      : '<p class="sheet-copy">A review appears here after the end of the period.</p>');
}
