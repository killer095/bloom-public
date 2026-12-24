import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequest as alarmFeed } from '../functions/alarms/[feed].js';
import { onRequest as calendarFeed } from '../functions/calendar/[feed].js';

const token = 'a'.repeat(64);
const env = { SUPABASE_URL: 'https://example.test', SUPABASE_PUBLISHABLE_KEY: 'fixture-key' };
const fixture = [['synthetic-reminder', '2026-11-24', 1, '20261124T120000Z', '20261124T130000Z']];
const context = (suffix, headers, method = 'GET') => ({
  request: new Request('https://bloom.example.test/alarms/' + token + '.' + suffix, { method, headers }),
  params: { feed: token + '.' + suffix }, env,
});

test('legacy device and calendar feeds use private snapshots and expose stable offline alarm times', async (t) => {
  let current = fixture;
  let fetches = 0;
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    fetches++;
    assert.ok(['https://example.test/rest/v1/rpc/bloom_web_calendar_snapshot',
      'https://example.test/rest/v1/rpc/bloom_web_calendar_snapshot_v2'].includes(url.href));
    assert.deepEqual(JSON.parse(request.body), { p_token: token });
    return Response.json(current);
  });
  assert.equal((await alarmFeed(context('ics'))).status, 404);
  assert.equal((await alarmFeed(context('json', {}, 'POST'))).status, 405);
  assert.equal(fetches, 0);
  const response = await alarmFeed(context('json'));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /^private/);
  assert.equal(response.headers.get('cloudflare-cdn-cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    version: 1,
    alarms: [{ id: 'synthetic-reminder-2026-11-24', at: Date.parse('2026-11-24T13:00:00Z'), revision: 1 }],
  });
  const etag = response.headers.get('etag');
  assert.equal((await alarmFeed(context('json', { 'If-None-Match': etag }))).status, 304);
  assert.equal((await alarmFeed(context('json', { 'If-None-Match': '"other", W/' + etag }))).status, 304);
  assert.match(await (await calendarFeed(context('ics'))).text(), /DTSTART:20261124T130000Z/);

  current = [];
  const cancelled = await alarmFeed(context('json', { 'If-None-Match': etag }));
  assert.deepEqual(await cancelled.json(), { version: 1, alarms: [] });
  assert.notEqual(cancelled.headers.get('etag'), etag);
  current = null;
  assert.equal((await alarmFeed(context('json', { 'If-None-Match': etag }))).status, 404);
});

test('expanded Android schedule carries distinct alarms past the legacy cap and reports truncation', async (t) => {
  const occurrences = Array.from({ length: 42 }, (_, i) => [
    'slot-' + i, '2026-11-24', 1, '20261124T120000Z', '20261124T130000Z', null, { title: 'Sample reminder', note: '' },
  ]);
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url.pathname, '/rest/v1/rpc/bloom_web_alarm_detail_snapshot_v2');
    return Response.json({ occurrences, truncated: true });
  });
  const response = await alarmFeed({
    request: new Request('https://bloom.example.test/alarms/device.json', { headers: {
      Authorization: 'Bearer ' + token, 'X-Bloom-Alarm-Details': '1', 'X-Bloom-Alarm-Schedule': '2',
    } }),
    params: { feed: 'device.json' }, env,
  });
  const snapshot = await response.json();
  assert.equal(response.status, 200);
  assert.equal(snapshot.alarms.length, 42);
  assert.equal(snapshot.truncated, true);
});
