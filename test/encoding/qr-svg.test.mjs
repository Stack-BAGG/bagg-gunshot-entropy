// Markup rules for the QR drawing (BR1.5, NFR10.5): attributes only, 4-module quiet zone, the two
// palette colours, a label that never contains the address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { encodeMatrix, encodeQr } from '../../public/js/encoding/qr.js';

const URI = 'bitcoin:bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const SAMPLES = [URI, 'Hello, QR', 'x'.repeat(200)];

function parseSvg(svg) {
  const { DOMParser } = new JSDOM('').window;
  return new DOMParser().parseFromString(svg, 'image/svg+xml');
}

test('the markup holds no style, script, href, url() or event attribute', () => {
  for (const text of SAMPLES) {
    const { svg } = encodeQr(text);
    assert.ok(!/<\s*(script|style)/i.test(svg), 'no script or style element');
    assert.ok(!/\bstyle\s*=/i.test(svg), 'no style attribute');
    assert.ok(!/href/i.test(svg), 'no href');
    assert.ok(!/url\(/i.test(svg), 'no url()');
    assert.ok(!/\son[a-z]+\s*=/i.test(svg), 'no event attribute');
    assert.ok(!/https?:/i.test(svg.replace('http://www.w3.org/2000/svg', '')), 'no other URL');
  }
});

test('the document parses as SVG with the expected structure and no parser error', () => {
  const doc = parseSvg(encodeQr(URI).svg);
  assert.equal(doc.getElementsByTagName('parsererror').length, 0);
  const root = doc.documentElement;
  assert.equal(root.localName, 'svg');
  assert.equal(root.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(root.getAttribute('role'), 'img');
  assert.equal(root.getAttribute('shape-rendering'), 'crispEdges');
  assert.deepEqual(
    Array.from(root.children).map((el) => el.localName),
    ['rect', 'path'],
  );
});

test('the viewBox is the symbol size plus a 4-module quiet zone on every side', () => {
  for (const text of SAMPLES) {
    const { size } = encodeMatrix(text);
    const root = parseSvg(encodeQr(text).svg).documentElement;
    assert.equal(root.getAttribute('viewBox'), `0 0 ${size + 8} ${size + 8}`);
    const rect = root.querySelector('rect');
    assert.equal(rect.getAttribute('width'), String(size + 8));
    assert.equal(rect.getAttribute('height'), String(size + 8));
  }
});

test('the background is ivory, the modules are charcoal, and the path covers the dark modules', () => {
  const text = URI;
  const { size, modules } = encodeMatrix(text);
  const root = parseSvg(encodeQr(text).svg).documentElement;
  assert.equal(root.querySelector('rect').getAttribute('fill'), '#F4F1EA');
  const path = root.querySelector('path');
  assert.equal(path.getAttribute('fill'), '#111315');
  // Re-draw the runs from the path data and compare with the matrix, shifted by the quiet zone.
  const drawn = Array.from({ length: size }, () => new Array(size).fill(false));
  for (const [, x, y, length] of path.getAttribute('d').matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let i = 0; i < Number(length); i++) drawn[Number(y) - 4][Number(x) - 4 + i] = true;
  }
  assert.deepEqual(drawn, modules);
});

test('the label is fixed and never contains the address', () => {
  for (const text of SAMPLES) {
    const { svg } = encodeQr(text);
    const label = parseSvg(svg).documentElement.getAttribute('aria-label');
    assert.equal(label, 'QR code for the address');
    assert.ok(!svg.includes('bc1q'), 'the address text is not in the markup');
  }
});
