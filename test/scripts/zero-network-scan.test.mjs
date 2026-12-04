import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  FOOTER_URLS,
  SVG_NAMESPACE,
  formatFindings,
  scan,
  scanText,
  stripJsComments,
} from '../../scripts/zero-network-scan.mjs';

const FIXTURES = fileURLToPath(new URL('../fixtures/scan/', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../../scripts/zero-network-scan.mjs', import.meta.url));

function withTempTree(files, fn) {
  const root = mkdtempSync(join(tmpdir(), 'bagg-scan-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(root, name);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, content);
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const fixtureNames = readdirSync(FIXTURES).filter((n) => n.endsWith('.fixture'));
const failing = fixtureNames.filter((n) => !n.startsWith('ok-'));
const passing = fixtureNames.filter((n) => n.startsWith('ok-'));

test('there is a failing fixture for every rule the plan names', () => {
  const rules = failing.map((n) => n.split('.')[0]);
  for (const rule of [
    'fetch',
    'xmlhttprequest',
    'websocket',
    'eventsource',
    'sendbeacon',
    'importscripts',
    'dynamic-import',
    'js-remote-url',
    'remote-script',
    'remote-link',
    'remote-image',
    'remote-iframe',
    'remote-form-action',
    'meta-refresh',
    'a-ping',
    'remote-anchor',
    'url-in-text',
    'css-url',
    'css-import',
    'css-remote-url',
    'inline-script',
    'inline-style',
    'inline-style-attr',
    'inline-handler',
    'javascript-url',
  ]) {
    assert.ok(rules.includes(rule), `missing negative fixture for rule ${rule}`);
  }
});

for (const name of failing) {
  const rule = name.split('.')[0];
  const realName = name.replace(/\.fixture$/, '').replace(/^[^.]+\./, `${rule}.`);
  test(`negative fixture ${name} is caught by rule ${rule}`, () => {
    const content = readFileSync(join(FIXTURES, name), 'utf8');
    withTempTree({ [`public/${realName}`]: content }, (root) => {
      const findings = scan(join(root, 'public'));
      assert.ok(
        findings.some((f) => f.rule === rule),
        `expected rule ${rule}, got: ${formatFindings(findings) || 'nothing'}`,
      );
    });
  });
}

for (const name of passing) {
  test(`positive fixture ${name} passes`, () => {
    const content = readFileSync(join(FIXTURES, name), 'utf8');
    const realName = name.replace(/^ok-/, '').replace(/\.fixture$/, '');
    withTempTree({ [`public/${realName}`]: content }, (root) => {
      assert.deepEqual(scan(join(root, 'public')), []);
    });
  });
}

test('the allowances are exactly the SVG namespace and the two footer URLs', () => {
  assert.equal(SVG_NAMESPACE, 'http://www.w3.org/2000/svg');
  assert.deepEqual(FOOTER_URLS, [
    'https://github.com/Stack-BAGG/bagg-gunshot-entropy',
    'https://github.com/Stack-BAGG/bagg-gunshot-entropy/releases',
  ]);
});

test('a footer URL with an extra character is not allowed', () => {
  const html = '<a href="https://github.com/Stack-BAGG/bagg-gunshot-entropy/">x</a>';
  assert.ok(scanText('html', html, 'x.html').some((f) => f.rule === 'remote-anchor'));
  const other = '<img src="https://github.com/Stack-BAGG/bagg-gunshot-entropy">';
  assert.ok(scanText('html', other, 'x.html').some((f) => f.rule === 'remote-image'));
});

test('a footer URL is not allowed as a script string', () => {
  const js = "const u = 'https://github.com/Stack-BAGG/bagg-gunshot-entropy';";
  assert.ok(scanText('js', js, 'x.js').some((f) => f.rule === 'js-remote-url'));
});

test('findings carry file, line and rule but never the offending text', () => {
  const findings = scanText(
    'js',
    "const a = 1;\nconst b = 'https://x.example.invalid/secret';\n",
    'a.js',
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 2);
  assert.ok(!JSON.stringify(findings[0]).includes('secret'));
});

test('comments are stripped but strings, template literals and regexes are not', () => {
  const src = "a(); // fetch(\nconst s = '// not a comment';\nconst r = /\\/\\/'/;\n/* x */ b();";
  const out = stripJsComments(src);
  assert.ok(!out.includes('fetch('));
  assert.ok(out.includes("'// not a comment'"));
  assert.ok(out.includes("/\\/\\/'/"));
  assert.equal(out.split('\n').length, src.split('\n').length);
  assert.equal(stripJsComments('/* never closed').trim(), '');
});

test('an inline script is allowed only in allow-inline mode, and its contents are still scanned', () => {
  const html =
    '<!doctype html><script>fetch("x")</script><style>@import "https://a.example.invalid/x.css";</style>';
  const strict = scanText('html', html, 'o.html').map((f) => f.rule);
  assert.ok(strict.includes('inline-script') && strict.includes('inline-style'));
  const inline = scanText('html', html, 'o.html', { allowInline: true }).map((f) => f.rule);
  assert.ok(!inline.includes('inline-script') && !inline.includes('inline-style'));
  assert.ok(inline.includes('fetch'), 'inline script body is still scanned');
  assert.ok(inline.includes('css-import'), 'inline style body is still scanned');
});

test('folders named aidlc, .claude or node_modules inside the target are still scanned', () => {
  withTempTree(
    {
      'aidlc/bad.js': "fetch('https://x.example.invalid')",
      '.claude/bad.js': "fetch('https://x.example.invalid')",
      'node_modules/bad.js': "fetch('https://x.example.invalid')",
      'public/ok.js': 'export const x = 1;',
    },
    (root) => {
      const files = scan(root).map((f) => f.file);
      assert.ok(files.some((f) => f.startsWith('aidlc')));
      assert.ok(files.some((f) => f.startsWith('.claude')));
      assert.ok(files.some((f) => f.startsWith('node_modules')));
    },
  );
});

test('code files with unusual extensions are scanned (.cjs, .xhtml, .txt, .map)', () => {
  withTempTree(
    {
      'y.cjs': "fetch('https://x.example.invalid/')",
      'z.xhtml': '<script src="https://x.example.invalid/a.js"></script>',
      'n.txt': 'see https://x.example.invalid/',
      'm.js.map': '{"sources":["https://x.example.invalid/a.js"]}',
    },
    (root) => {
      const files = new Set(scan(root).map((f) => f.file));
      for (const f of ['y.cjs', 'z.xhtml', 'n.txt', 'm.js.map']) assert.ok(files.has(f), f);
    },
  );
});

test('a single file target is scanned (the offline bundle case)', () => {
  withTempTree({ 'offline.html': '<img src="https://x.example.invalid/a.png">' }, (root) => {
    const findings = scan(join(root, 'offline.html'));
    assert.deepEqual(
      findings.map((f) => f.rule),
      ['remote-image'],
    );
  });
});

test('files that cannot load anything (markdown, licences) are not scanned', () => {
  withTempTree(
    {
      'public/vendor/MANIFEST.md': 'https://registry.npmjs.org/x',
      'public/vendor/LICENSE': 'https://x',
    },
    (root) => assert.deepEqual(scan(join(root, 'public')), []),
  );
});

test('the CLI exits 1 on a violation and 0 on a clean tree', () => {
  withTempTree({ 'public/bad.js': "fetch('./x')" }, (root) => {
    const bad = spawnSync(process.execPath, [SCRIPT, join(root, 'public')], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /\[fetch\]/);
  });
  withTempTree({ 'public/good.js': 'export const x = 1;' }, (root) => {
    const good = spawnSync(process.execPath, [SCRIPT, join(root, 'public')], { encoding: 'utf8' });
    assert.equal(good.status, 0);
  });
  withTempTree({ 'o.html': '<script>var a = 1;</script>' }, (root) => {
    const file = join(root, 'o.html');
    assert.equal(spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8' }).status, 1);
    assert.equal(
      spawnSync(process.execPath, [SCRIPT, file, '--allow-inline'], { encoding: 'utf8' }).status,
      0,
    );
  });
});
