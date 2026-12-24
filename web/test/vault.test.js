import assert from 'node:assert/strict';
import test from 'node:test';
import { createVault, generateVaultPassword, openVault, seal, validateEnvelope } from '../vault/crypto.js';

const passphrase = 'sample-copper-weaver-owl';
const item = { id: crypto.randomUUID(), label: 'Demo login 🌱', username: 'example',
  password: '  sample-test-password  ', note: 'Synthetic data only' };

test('vault can generate a 24-character base64url password from 18 random bytes', () => {
  const generated = generateVaultPassword();
  assert.match(generated, /^[A-Za-z0-9_-]{24}$/);
  assert.notEqual(generated, generateVaultPassword());
});

test('vault encrypts every entry field and authenticates the password and ciphertext', async () => {
  const { key, envelope } = await createVault(passphrase, [item]);
  const stored = JSON.stringify(envelope);
  for (const value of Object.values(item)) assert.ok(!stored.includes(value));
  assert.equal(key.extractable, false);
  assert.equal(key.algorithm.length, 256);
  assert.deepEqual((await openVault(envelope, passphrase)).entries, [item]);
  await assert.rejects(openVault(envelope, 'different-demo-vault-password'));
  const cipher = envelope.ciphertext;
  const tampered = { ...envelope, ciphertext: (cipher[0] === 'A' ? 'B' : 'A') + cipher.slice(1) };
  await assert.rejects(openVault(tampered, passphrase));
  const iv = envelope.iv;
  await assert.rejects(openVault({ ...envelope, iv: (iv[0] === 'A' ? 'B' : 'A') + iv.slice(1) }, passphrase));
});

test('vault uses a fresh IV per write and a fresh key per password change', async () => {
  const { key, envelope } = await createVault(passphrase);
  const changed = await seal([item], key, envelope.salt);
  assert.notEqual(changed.iv, envelope.iv);
  assert.deepEqual((await openVault(changed, passphrase)).entries, [item]);
  const nextPassword = 'demo-fern-canoe-new-password';
  const rotated = (await createVault(nextPassword, [item])).envelope;
  assert.notEqual(rotated.salt, changed.salt);
  await assert.rejects(openVault(rotated, passphrase));
  assert.deepEqual((await openVault(rotated, nextPassword)).entries, [item]);
});

test('vault rejects unsupported metadata, malformed envelopes and invalid entries', async () => {
  const { envelope } = await createVault(passphrase);
  for (const bad of [null, {}, { ...envelope, version: 2 }, { ...envelope, rounds: 9_000_000 },
    { ...envelope, salt: 'AA==' }, { ...envelope, ciphertext: envelope.ciphertext + ' ' },
    { ...envelope, plaintext: item }]) {
    assert.throws(() => validateEnvelope(bad));
  }
  await assert.rejects(createVault('short'));
  await assert.rejects(createVault(passphrase, [item, item]));
});
