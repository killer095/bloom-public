import { breasts, qualities, supplements, feedingLabel, summarizeFeeds } from './feeding.js';
import { safe } from './view.js';

function choices(name, label, options, value) {
  return `<fieldset class="feed-choices"><legend>${label}</legend>${Object.entries(options).map(([key, text]) =>
    `<label><input type="radio" name="${name}" value="${key}" ${key === value ? 'checked' : ''} required><span>${text}</span></label>`).join('')}</fieldset>`;
}

export function feedingFields(feed = {}) {
  const number = (key, label, max) => `<label class="field" data-feed-field="${key}">${label}
    <input type="number" inputmode="numeric" min="0" step="1" max="${max}" name="${key}" value="${safe(feed[key])}" placeholder="Unknown"></label>`;
  const breastOnly = Object.fromEntries(Object.entries(qualities).filter(([key]) => key !== 'bottle'));
  return `${choices('breast', 'Breast offered', breasts, feed.breast)}
    <div data-feed-field="quality">${choices('quality', 'Feeding quality', breastOnly, feed.quality)}</div>
    ${number('minutes', 'Effective feeding duration (minutes)', 1440)}
    ${choices('supplement', 'Supplement', supplements, feed.supplement ?? 'none')}
    <div class="field-grid">${number('expressed','Expressed milk taken (mL)',9999)}${number('formula','Formula taken (mL)',9999)}</div>`;
}

export function refreshFeedFields(form) {
  const { breast, supplement } = form.elements;
  for (const block of form.querySelectorAll('[data-feed-field]')) {
    const key = block.dataset.feedField;
    block.hidden = ['minutes','quality'].includes(key) ? breast.value === 'neither' : ![key, 'both'].includes(supplement.value);
    for (const input of block.querySelectorAll('input')) input.disabled = block.hidden;
  }
}

export function feedSummary(notes, profile, today, shared) {
  const log = summarizeFeeds(notes, profile, today);
  const incomplete = [...log.missing].map((key) => ({ expressed: 'expressed milk', formula: 'formula', minutes: 'duration' })[key]);
  const portions = ['expressed','formula'].filter((key) => log[key] || log.missing.has(key))
    .map((key) => supplements[key] + ' · ' + log[key] + ' mL recorded');
  const scope = shared ? 'shared' : 'personal';
  return `<section class="list-card feed-card" aria-label="${shared ? 'Shared' : 'Private'} feeding log">
    <div class="section-head"><h3>Today’s records: ${log.attempts}</h3>
      <button class="button primary-button" data-act="log-feed" data-profile="${safe(profile)}" data-scope="${scope}">Log feeding</button></div>
    ${log.attempts ? `<p>${log.active} active · ${log.minutes} active min recorded</p>
      <p class="task-detail">Last attempt ${safe(log.lastAttempt.time)} · Last active feed ${safe(log.lastActive?.time ?? '—')}</p>
      ${portions.length ? `<p class="task-detail">${portions.join(' · ')}</p>` : ''}
      ${incomplete.length ? `<p class="task-detail">Missing values for ${incomplete.join(', ')}. Totals include recorded amounts only.</p>` : ''}
      ${log.entries.map((entry, index) => {
        const other = log.entries[index + 1];
        const near = other && Math.abs(Number(entry.time.slice(0,2)) * 60 + Number(entry.time.slice(3)) -
          Number(other.time.slice(0,2)) * 60 - Number(other.time.slice(3))) <= 5;
        return `<div class="feed-record"><div><strong>${safe(entry.time)} · ${safe(feedingLabel(entry.feeding))}</strong>
          ${entry.note ? `<span class="journal-note">${safe(entry.note)}</span>` : ''}
          <small>${safe(entry.logger)}${entry.pending ? ' · Waiting to sync' : ''}</small>
          ${near ? '<small>Two entries within five minutes. Check for a duplicate.</small>' : ''}</div>
          ${entry.editable ? `<button class="text-link" data-act="log-feed" data-scope="${scope}" data-profile="${safe(profile)}" data-id="${safe(entry.id)}">Edit</button>` : ''}</div>`;
      }).join('')}` : '<p class="task-detail">Log every opportunity, including unsuccessful attempts.</p>'}
  </section>`;
}
