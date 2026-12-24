import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const worker = (await readFile(new URL('../src/sw.js', import.meta.url), 'utf8')).replace('__BLOOM_ASSETS__', '[]');

test('scheduled pushes use one stable notification tag and show only generic copy', async () => {
  const listeners = {};
  const notices = [];
  runInNewContext(worker, { self: {
    addEventListener(name, listener) { listeners[name] = listener; },
    registration: { async showNotification(title, options) { notices.push({ title, ...options }); } },
  } });
  const token = 'a'.repeat(64);
  const data = { json: () => ({ kind: 'bloom-reminder', tag: token, title: 'Sensitive title', url: 'https://other.invalid/' }) };
  for (let count = 0; count < 2; count++) {
    let operation;
    listeners.push({ data, waitUntil(promise) { operation = promise; } });
    await operation;
  }
  assert.equal(notices.length, 2);
  assert.ok(notices.every(({ title, body, tag, renotify }) =>
    title === 'Bloom reminder' && body === 'Open Bloom to see your reminder.' && tag === 'bloom-reminder-' + token && renotify === false));
  assert.doesNotMatch(JSON.stringify(notices), /Sensitive|other\.invalid/);
});
