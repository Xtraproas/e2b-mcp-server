import test from 'node:test';
import assert from 'node:assert/strict';
import { isAuthorizedBearer, redactSecrets, safeErrorMessage } from '../src/security.ts';

test('accepts only the exact configured bearer token', () => {
  assert.equal(isAuthorizedBearer('Bearer abc123', 'abc123'), true);
  assert.equal(isAuthorizedBearer('bearer abc123', 'abc123'), true);
  assert.equal(isAuthorizedBearer('Bearer abc123 ', 'abc123'), false);
  assert.equal(isAuthorizedBearer(undefined, 'abc123'), false);
});

test('rejects missing or weakly configured secrets', () => {
  assert.equal(isAuthorizedBearer('Bearer abc123', undefined), false);
  assert.equal(isAuthorizedBearer('Bearer abc123', ''), false);
});

test('redacts bearer tokens and E2B keys from diagnostic text', () => {
  const message = 'Authorization: Bearer super-secret e2b_key_123';
  const result = redactSecrets(message);
  assert.equal(result.includes('super-secret'), false);
  assert.equal(result.includes('e2b_key_123'), false);
});

test('safeErrorMessage returns a useful sanitized message', () => {
  assert.equal(safeErrorMessage(new Error('Request failed with Bearer topsecret')), 'Request failed with Bearer [REDACTED]');
  assert.equal(safeErrorMessage('plain failure'), 'plain failure');
});
