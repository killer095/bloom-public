import assert from 'node:assert/strict';
import test from 'node:test';
import { authEntry, checkNewPassword, invitationLink, newInviteToken, readInvite } from '../src/family.js';

const origin = 'https://bloom.example';

test('invite links carry random tokens only in the fragment', () => {
  const token = newInviteToken();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(token, newInviteToken());
  const link = new URL(invitationLink(origin, token));
  assert.equal(link.origin, origin);
  assert.equal(link.search, '');
  assert.equal(readInvite(link.href), token);
  assert.equal(readInvite(' ' + token + ' '), token);
  assert.equal(readInvite(origin + '/?invite=' + token), '');
  assert.equal(readInvite('javascript:example#invite=' + token), '');
  assert.equal(readInvite(origin + '/#invite=broken'), '');
  assert.deepEqual(authEntry(link.href), { invite: token, recovery: false, code: null, clean: '/' });
  assert.equal(authEntry(origin + '/#invite=broken').clean, '/');
});

test('recovery consumes credentials and failure parameters while preserving unrelated state', () => {
  assert.deepEqual(authEntry(origin + '/?recover=1&code=secret&view=today#error'),
    { invite: '', recovery: true, code: 'secret', clean: '/?view=today#error' });
  assert.deepEqual(authEntry(origin + '/?recover=1&error=denied&error_code=expired&error_description=Sorry'),
    { invite: '', recovery: true, code: null, clean: '/' });
  assert.equal(authEntry(origin + '/?code=ordinary').code, null);
});

test('new passwords need sufficient length and matching confirmation', () => {
  assert.doesNotThrow(() => checkNewPassword('a long password', 'a long password'));
  assert.throws(() => checkNewPassword('tiny', 'tiny'), /eight characters/);
  assert.throws(() => checkNewPassword('a long password', 'wrong confirmation'), /do not match/);
});
