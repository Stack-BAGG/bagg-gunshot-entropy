// README headings and the manual QA checklist (US4.2, US4.6, US4.7, AC4.2.4, AC4.6.1, AC4.7.1,
// AC4.7.2, NFR6.20, NFR8.13, NFR9.8, NFR9.9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const checklist = readFileSync(new URL('../docs/qa-checklist.md', import.meta.url), 'utf8');

const headings = (text) => [...text.matchAll(/^#{1,4} (.+)$/gm)].map((m) => m[1].trim());

/** The text of the section that starts at `heading`, up to the next heading of the same level. */
function section(text, heading) {
  const lines = text.split('\n');
  const at = lines.findIndex(
    (line) => /^#{2,3} /.test(line) && line.replace(/^#+ /, '') === heading,
  );
  assert.ok(at >= 0, `heading ${heading} exists`);
  const level = lines[at].match(/^#+/)[0].length;
  const out = [];
  for (const line of lines.slice(at + 1)) {
    const next = line.match(/^(#+) /);
    if (next && next[1].length <= level) break;
    out.push(line);
  }
  return out.join('\n');
}

test('the README has every required section heading (AC4.6.1, NFR9.9)', () => {
  const have = headings(readme);
  for (const name of [
    'Threat model and warning',
    'The mixing formula',
    'Verify zero network',
    'Verify the offline file',
    'Audit map: BIP-39 and BIP-84',
    'Browser support',
    'Releases and verifying a release',
    'Contributing',
    'Licence',
  ]) {
    assert.ok(have.includes(name), `README heading "${name}" is missing`);
  }
});

test('the mixing section has a worked example with the formula', () => {
  const body = section(readme, 'The mixing formula');
  assert.match(body, /H_0 = SHA256\(/);
  assert.match(body, /H_n = SHA256\(/);
  assert.match(body, /### Worked example/);
  assert.match(body, /ffb3d6e164244b0e563a2ab1c4e43d6a1c7923f006c45bab3735f9aa9589d132/);
  assert.match(body, /ddbaba21385b39df2417f5cda186d76fc6bc80a99bb4964b8bdc8572619339dc/);
});

test('the warning text of the result card is repeated in the threat model (AC4.6.1)', () => {
  const body = section(readme, 'Threat model and warning');
  assert.match(body, /camera\/bounty demo warning/);
  assert.match(body, /crypto\.getRandomValues/);
});

test('the offline section explains the file:// microphone caveat and the localhost alternative (AC4.2.4)', () => {
  const body = section(readme, 'Verify the offline file');
  assert.match(body, /file:\/\//);
  assert.match(body, /microphone/i);
  assert.match(body, /localhost/);
  assert.match(body, /sha256sum -c/);
});

test('the zero-network section names the scan and the Network tab', () => {
  const body = section(readme, 'Verify zero network');
  assert.match(body, /Network tab/);
  assert.match(body, /npm run scan:network/);
});

test('the audit map names BIP-39, BIP-32, BIP-84 and Bech32 and the official vector', () => {
  const body = section(readme, 'Audit map: BIP-39 and BIP-84');
  for (const needle of [
    'BIP-39',
    'BIP-32',
    "m/84'/0'/0'/0/0",
    'bech32',
    'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
  ]) {
    assert.ok(body.includes(needle), needle);
  }
});

test('the releases section gives the tag rule and lists the owner prerequisites', () => {
  const body = section(readme, 'Releases and verifying a release');
  assert.match(body, /vMAJOR\.MINOR\.PATCH/);
  assert.match(body, /on `main`/);
  assert.match(body, /tag ruleset for `v\*`/);
  assert.match(body, /contents: write/);
  assert.match(body, /required status check/);
  assert.match(body, /bagg-gunshot-entropy-public\.zip/);
});

test('the contributing section states the PR and callout rules', () => {
  const body = section(readme, 'Contributing');
  assert.match(body, /pull request/);
  assert.match(body, /public\/js\/crypto\//);
  assert.match(body, /public\/_headers/);
});

test('every relative link in the README points at a file that exists', async () => {
  const { existsSync } = await import('node:fs');
  const links = [...readme.matchAll(/\]\((?!https?:|#)([^)#]+)(#[^)]*)?\)/g)].map((m) => m[1]);
  assert.ok(links.length >= 4);
  for (const link of links) {
    assert.ok(existsSync(new URL(`../${link}`, import.meta.url)), `${link} exists`);
  }
});

test('every in-page anchor in the README matches a heading', () => {
  const slug = (title) =>
    title
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');
  const slugs = new Set(headings(readme).map(slug));
  for (const [, anchor] of readme.matchAll(/\]\(#([^)]+)\)/g)) {
    assert.ok(slugs.has(anchor), `#${anchor} has a heading`);
  }
});

test('the QA checklist names the four browsers and every manual item (NFR9.8, NFR8.13, NFR6.20)', () => {
  for (const browser of ['iOS Safari', 'Android Chrome', 'Desktop Chrome', 'Desktop Firefox']) {
    assert.ok(checklist.includes(browser), browser);
  }
  const items = [
    /real microphone/i,
    /Tap Test/,
    /24 words/,
    /tumble/,
    /reduce motion/,
    /320 px/,
    /Pause and re-blur/,
    /Back-forward cache/,
    /Keyboard/,
    /Screen reader/,
    /0 requests/,
    /under 100 ms/,
    /under 1 second/,
    /18 px/,
    /7:1 contrast/,
    /colour alone/,
    /Footer checksum/,
    /\.sha256/,
    /warning/i,
  ];
  for (const item of items) assert.match(checklist, item);
});

test('the QA checklist numbers its rows 1 to 19 without a gap', () => {
  const numbers = [...checklist.matchAll(/^\| (\d+) \|/gm)].map((m) => Number(m[1]));
  assert.deepEqual(
    numbers,
    Array.from({ length: 19 }, (_, i) => i + 1),
  );
});
