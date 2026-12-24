import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alarmFeedUrl, androidPairingLink } from '../src/alarm-setup.js';

const origin = 'https://dev.bloom.example';
const secret = 'a'.repeat(64);
const calendar = `${origin}/calendar/${secret}.ics`;

test('Android pairing sends the private schedule to Bloom Alarms with a public install fallback', () => {
  const expected = `${origin}/alarms/${secret}.json`;
  assert.equal(alarmFeedUrl(calendar, origin), expected);
  const intent = androidPairingLink(calendar, origin);
  assert.match(intent, /^intent:\/\/pair\/#Intent;scheme=bloom-alarms;package=com\.bloom\.alarms;/);
  assert.equal(decodeURIComponent(/;S\.alarmLink=([^;]+)/.exec(intent)[1]), expected);
  assert.equal(decodeURIComponent(/;S\.browser_fallback_url=([^;]+)/.exec(intent)[1]), origin + '/install?device=android#android');
});

test('Android pairing rejects other origins, path formats, protocol and URL extras', () => {
  for (const url of [calendar.replace('dev.', ''), calendar.replace('https:', 'http:'),
    calendar.replace('.ics', '.json'), calendar + '?other=yes', calendar + '#other']) {
    assert.throws(() => androidPairingLink(url, origin), /Invalid Bloom device link/);
  }
});

test('Android-specific pairing preserves its separate token and leaves the install page token-free', () => {
  const link = `${origin}/alarms/device/${secret}.json`;
  assert.equal(alarmFeedUrl(link, origin), link);
  const intent = androidPairingLink(link, origin);
  assert.equal(decodeURIComponent(/;S\.alarmLink=([^;]+)/.exec(intent)[1]), link);
  assert.doesNotMatch(decodeURIComponent(/;S\.browser_fallback_url=([^;]+)/.exec(intent)[1]), /[a-f0-9]{64}/);
});

test('the phone alerts sheet explains the 35-alarm limit of older Bloom Alarms builds in English and Telugu', async () => {
  const { ALARM_FEED_LIMITS, alarmVersionNote } = await import('../src/alarm-setup.js');
  assert.deepEqual(ALARM_FEED_LIMITS, { legacy: 35, current: 350 });
  assert.match(alarmVersionNote, /0\.10 or later keeps up to 350/);
  assert.match(alarmVersionNote, /0\.9 or older keeps only the next 35/);
  const source = await (await import('node:fs/promises')).readFile(new URL('../src/i18n.js', import.meta.url), 'utf8');
  for (const text of [alarmVersionNote, 'Submitted', 'Bloom records when you submit this evidence, not when a chosen photo was taken. Photo location and camera details are removed before upload.']) {
    assert.ok(source.includes(JSON.stringify(text) + ':'), 'missing Telugu for ' + text);
  }
  const android = await (await import('node:fs/promises')).readFile(new URL('../../alarm-companion/build.gradle.kts', import.meta.url), 'utf8');
  assert.match(android, /versionName = "0\.10"/);
});
