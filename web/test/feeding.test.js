import assert from 'node:assert/strict';
import test from 'node:test';
import { careNote } from '../src/journal-model.js';
import { summarizeFeeds } from '../src/feeding.js';

const day = '2026-12-24';
function record(time, details, person = 'baby') {
  return careNote({ id: crypto.randomUUID(), kind: 'feeding', person, date: day, time, createdAt: 1,
    feeding: { breast: 'both', supplement: 'none', ...details } });
}

test('an unsuccessful feed and its supplement count without changing the last active feed', () => {
  const active = record('06:00', { quality: 'active', minutes: '15' });
  const refused = record('08:00', { quality: 'refused', minutes: '0', supplement: 'expressed', expressed: '30' });
  const summary = summarizeFeeds([refused, active, record('09:30', { quality: 'active' }, 'sibling')], 'baby', day);
  assert.equal(summary.attempts, 2);
  assert.equal(summary.active, 1);
  assert.equal(summary.minutes, 15);
  assert.equal(summary.expressed, 30);
  assert.equal(summary.lastAttempt.time, '08:00');
  assert.equal(summary.lastActive.time, '06:00');
  assert.equal(refused.feeding.minutes, 0);
});

test('bottle-only, partial supplements and untimed older notes keep unknown quantities distinct', () => {
  const bottle = record('03:20', { breast: 'neither', supplement: 'both', expressed: '20', formula: '' });
  const sleepy = record('04:00', { quality: 'sleepy', minutes: '' });
  const summary = summarizeFeeds([bottle, sleepy, { kind: 'feeding', person: 'baby', date: day }], 'baby', day);
  assert.equal(summary.attempts, 2);
  assert.equal(summary.active, 0);
  assert.equal(summary.expressed, 20);
  assert.deepEqual([...summary.missing].sort(), ['formula','minutes']);
  assert.throws(() => record('12:30', { quality: 'refused', minutes: '4' }));
  assert.throws(() => record('', { quality: 'active' }));
  assert.throws(() => record('05:00', { quality: 'active', supplement: 'formula', formula: '-10' }));
});
