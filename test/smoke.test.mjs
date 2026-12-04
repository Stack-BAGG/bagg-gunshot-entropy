import { test } from 'node:test';
import assert from 'node:assert/strict';

test('test runner is wired up and Web Crypto is available', async () => {
  assert.ok(globalThis.crypto?.subtle, 'crypto.subtle must exist in Node');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(0));
  assert.equal(
    Buffer.from(digest).toString('hex'),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );
});
