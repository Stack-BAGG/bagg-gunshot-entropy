import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOffline } from '../scripts/build-offline.mjs';

const HEADERS_FILE = fileURLToPath(new URL('../public/_headers', import.meta.url));

export function parseHeaders(text) {
  const headers = new Map();
  for (const line of text.split('\n')) {
    if (!line.startsWith(' ')) continue;
    const at = line.indexOf(':');
    headers.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
  }
  return headers;
}

function directives(policy) {
  const map = new Map();
  for (const part of policy.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) map.set(name, values.join(' '));
  }
  return map;
}

const headers = parseHeaders(readFileSync(HEADERS_FILE, 'utf8'));

test('_headers applies to every path', () => {
  assert.match(readFileSync(HEADERS_FILE, 'utf8'), /^\/\*\n/);
});

test('the Content-Security-Policy has every required directive and nothing looser', () => {
  const csp = directives(headers.get('content-security-policy'));
  assert.equal(csp.get('default-src'), "'none'");
  assert.equal(csp.get('script-src'), "'self'");
  assert.equal(csp.get('style-src'), "'self'");
  assert.equal(csp.get('img-src'), "'self'");
  assert.equal(csp.get('connect-src'), "'none'");
  assert.equal(csp.get('base-uri'), "'none'");
  assert.equal(csp.get('form-action'), "'none'");
  assert.equal(csp.get('frame-ancestors'), "'none'");
  assert.equal(csp.size, 8, 'no other directive may appear without a PR callout');
  for (const value of csp.values()) {
    assert.ok(!/unsafe-|\*|https?:|data:/.test(value), `loosened value: ${value}`);
  }
});

test('the other security headers are set to their required values', () => {
  const permissions = headers.get('permissions-policy');
  assert.match(permissions, /microphone=\(self\)/);
  assert.match(permissions, /camera=\(\)/);
  assert.match(permissions, /geolocation=\(\)/);
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('referrer-policy'), 'no-referrer');
  assert.equal(headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(headers.get('cache-control'), 'no-store');
});

test('the offline meta policy equals the header policy minus frame-ancestors, with hashes', async () => {
  const out = mkdtempSync(join(tmpdir(), 'bagg-headers-'));
  try {
    const { html } = await buildOffline({ outDir: out });
    const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html);
    assert.ok(meta, 'the offline file has a meta policy');
    const offline = directives(meta[1]);
    const header = directives(headers.get('content-security-policy'));
    assert.ok(!offline.has('frame-ancestors'), 'frame-ancestors is ignored in a meta tag');
    for (const [name, value] of header) {
      if (name === 'frame-ancestors') continue;
      if (name === 'script-src' || name === 'style-src') {
        assert.match(offline.get(name), /^'sha256-[A-Za-z0-9+/=]{44}'$/);
      } else {
        assert.equal(offline.get(name), value, name);
      }
    }
    assert.equal(offline.size, header.size - 1);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
