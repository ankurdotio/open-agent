import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'crypto';
import {
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  parseTwoFactorKey,
} from './secretBox';

test('parseTwoFactorKey validates 32-byte base64 key', () => {
  const rawKey = randomBytes(32).toString('base64');
  assert.equal(parseTwoFactorKey(rawKey)?.length, 32);
  assert.equal(parseTwoFactorKey('short-key'), null);
  assert.equal(parseTwoFactorKey(''), null);
});

test('encryptSecret and decryptSecret round-trip', () => {
  const key = randomBytes(32);
  const secret = 'JBSWY3DPEHPK3PXP';

  const cipherText = encryptSecret(secret, key);
  assert.notEqual(cipherText, secret);
  assert.equal(decryptSecret(cipherText, key), secret);
});

test('decryptSecret rejects tampered payload', () => {
  const key = randomBytes(32);
  const cipherText = encryptSecret('MY_TOTP_SECRET', key);
  const parts = cipherText.split('.');
  parts[2] = parts[2].slice(0, -1) + (parts[2].endsWith('A') ? 'B' : 'A');

  assert.throws(() => decryptSecret(parts.join('.'), key));
});

test('constantTimeEqual checks equality safely', () => {
  assert.equal(constantTimeEqual('123456', '123456'), true);
  assert.equal(constantTimeEqual('123456', '654321'), false);
  assert.equal(constantTimeEqual('123456', '1234'), false);
});