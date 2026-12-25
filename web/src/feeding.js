export const breasts = { left: 'Left', right: 'Right', both: 'Both', neither: 'Neither · bottle only' };
export const qualities = {
  active: 'Active sucking and swallowing', sleepy: 'Started sucking, fell asleep',
  refused: 'Refused / cried', drowsy: 'Unable to wake sufficiently', bottle: 'Bottle only',
};
export const supplements = { none: 'None', expressed: 'Expressed breast milk', formula: 'Formula', both: 'Both' };

function amount(raw, max) {
  if (raw == null || raw === '') return null;
  if (!/^\d{1,4}$/.test(String(raw)) || Number(raw) > max) throw new Error('Enter a valid whole number or leave it blank.');
  return Number(raw);
}

export function feedingDetails(input) {
  const { breast, supplement } = input;
  const quality = breast === 'neither' ? 'bottle' : input.quality;
  if (!Object.hasOwn(breasts, breast) || !Object.hasOwn(supplements, supplement) ||
    !Object.hasOwn(qualities, quality) || (quality === 'bottle') !== (breast === 'neither')) {
    throw new Error('Choose the side, feeding quality and supplement.');
  }
  if (breast === 'neither' && supplement === 'none') throw new Error('Choose the milk offered by bottle.');
  const minutes = breast === 'neither' ? null : amount(input.minutes, 1440);
  if (minutes > 0 && ['refused', 'drowsy'].includes(quality)) throw new Error('For this attempt enter zero active minutes or leave it blank.');
  return { breast, quality, minutes, supplement,
    expressed: ['expressed', 'both'].includes(supplement) ? amount(input.expressed, 9999) : null,
    formula: ['formula', 'both'].includes(supplement) ? amount(input.formula, 9999) : null };
}

export function summarizeFeeds(notes, person, date) {
  const entries = notes.filter((n) => n.feeding && n.person === person && n.date === date)
    .sort((a, b) => b.time.localeCompare(a.time) || b.createdAt - a.createdAt);
  const active = entries.filter((n) => n.feeding.quality === 'active');
  const summary = { entries, attempts: entries.length, active: active.length, lastAttempt: entries[0],
    lastActive: active[0], minutes: 0, expressed: 0, formula: 0, missing: new Set() };
  for (const { feeding } of entries) {
    for (const key of ['minutes', 'expressed', 'formula']) {
      if (key === 'minutes' ? feeding.breast === 'neither' : ![key, 'both'].includes(feeding.supplement)) continue;
      if (feeding[key] == null) summary.missing.add(key);
      else summary[key] += feeding[key];
    }
  }
  return summary;
}

export function feedingLabel(feed) {
  return [feed.minutes == null ? feed.breast === 'neither' ? '' : 'Duration unknown' : feed.minutes + ' min',
    feed.breast === 'neither' ? '' : breasts[feed.breast], qualities[feed.quality],
    feed.supplement === 'none' ? 'No supplement' : '',
    ...['expressed', 'formula'].filter((key) => [key, 'both'].includes(feed.supplement)).map((key) =>
      supplements[key] + (feed[key] == null ? ' · amount unknown' : ' · ' + feed[key] + ' mL'))].filter(Boolean).join(' · ');
}
