// Zero-network static scan (CLAUDE.md CI gate 1, NFR1, NFR10.1).
//
// Usage: node scripts/zero-network-scan.mjs [path] [--allow-inline]
//   path             a directory (default: public) or one file (the offline bundle)
//   --allow-inline   permit inline <script>/<style> blocks (the offline bundle only);
//                    their contents are still scanned with the JS and CSS rules.
//
// A URL is judged by how it is used (as a load target), so a URL in a comment of an unchanged
// vendored file is not a violation (NFR1.2a). The only exact-match allowances are the SVG namespace
// string and the two footer anchor targets, as whole strings, and the anchors only as <a href>.
// The scanner never prints file content, only the file, line and rule.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
export const FOOTER_URLS = Object.freeze([
  'https://github.com/Stack-BAGG/bagg-gunshot-entropy',
  'https://github.com/Stack-BAGG/bagg-gunshot-entropy/releases',
]);

// Only documentation that cannot load or run anything is exempt; every other file under the
// target is scanned, whatever its extension or folder name.
const DOC_EXT = new Set(['.md']);
const JS_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx']);
const HTML_EXT = new Set(['.html', '.htm', '.xhtml', '.xml', '.svg']);
const URL_TOKEN = /(?:https?:)?\/\/[^\s"'`<>)\\]+/g;
const REMOTE_URL = /\bhttps?:\/\//i;

/** Replace every comment with spaces (keeping newlines) so line numbers stay correct. */
export function stripJsComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let lastSignificant = '';
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      out += blank(src.slice(i, j));
      i = j;
    } else if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2);
      const j = end === -1 ? n : end + 2;
      out += blank(src.slice(i, j));
      i = j;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && src[j] !== c) {
        if (src[j] === '\\') j++;
        j++;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      lastSignificant = c;
    } else if (
      c === '/' &&
      (lastSignificant === '' || '(,=:[!&|?{};+-*%<>~^'.includes(lastSignificant))
    ) {
      // Regular-expression literal: copy it through untouched.
      let j = i + 1;
      let inClass = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') j++;
        else if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        else if (src[j] === '/' && !inClass) break;
        j++;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      lastSignificant = '/';
    } else {
      out += c;
      if (!/\s/.test(c)) lastSignificant = c;
      i++;
    }
  }
  return out;
}

function stripCssComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function stripHtmlComments(src) {
  return src.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

/** Rules for JavaScript text (comments already removed). */
function scanJs(text, file, findings, lineOffset = 0) {
  const add = (rule, index, message) =>
    findings.push({ file, line: lineOf(text, index) + lineOffset, rule, message });
  const apis = [
    ['fetch', /\bfetch\s*\(/g, 'fetch( is not allowed'],
    ['xmlhttprequest', /\bXMLHttpRequest\b/g, 'XMLHttpRequest is not allowed'],
    ['websocket', /\bWebSocket\b/g, 'WebSocket is not allowed'],
    ['eventsource', /\bEventSource\b/g, 'EventSource is not allowed'],
    ['sendbeacon', /\bsendBeacon\b/g, 'navigator.sendBeacon is not allowed'],
    ['importscripts', /\bimportScripts\b/g, 'importScripts is not allowed'],
  ];
  for (const [rule, re, message] of apis) {
    for (const m of text.matchAll(re)) add(rule, m.index, message);
  }
  // Dynamic import() is allowed only with a literal relative specifier.
  for (const m of text.matchAll(/(?<![\w$.])import\s*\(\s*(?!['"`]\.{1,2}\/)/g)) {
    add('dynamic-import', m.index, 'dynamic import() of a non-relative or computed specifier');
  }
  for (const m of text.matchAll(URL_TOKEN)) {
    if (m[0] === SVG_NAMESPACE) continue;
    if (/^https?:/i.test(m[0])) add('js-remote-url', m.index, 'remote URL in script text');
  }
  for (const m of text.matchAll(/javascript:/gi)) add('javascript-url', m.index, 'javascript: URL');
}

/** Rules for CSS text (comments already removed). */
function scanCss(text, file, findings, lineOffset = 0) {
  const add = (rule, index, message) =>
    findings.push({ file, line: lineOf(text, index) + lineOffset, rule, message });
  for (const m of text.matchAll(/@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)/gi)) {
    if (/^(?:https?:)?\/\//i.test(m[1])) add('css-import', m.index, '@import of a remote URL');
  }
  for (const m of text.matchAll(/url\(\s*['"]?\s*((?:https?:)?\/\/[^'")\s]+)/gi)) {
    add('css-url', m.index, 'url() of a remote URL');
  }
  for (const m of text.matchAll(URL_TOKEN)) {
    if (m[0] === SVG_NAMESPACE) continue;
    if (/^https?:/i.test(m[0])) add('css-remote-url', m.index, 'remote URL in stylesheet');
  }
}

const TAG_RULE = {
  script: 'remote-script',
  link: 'remote-link',
  img: 'remote-image',
  image: 'remote-image',
  iframe: 'remote-iframe',
  frame: 'remote-iframe',
  form: 'remote-form-action',
  meta: 'meta-refresh',
  a: 'remote-anchor',
};

function parseAttributes(attrText) {
  const attrs = [];
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
  for (const m of attrText.matchAll(re)) {
    attrs.push({ name: m[1].toLowerCase(), value: m[2] ?? m[3] ?? m[4] ?? '' });
  }
  return attrs;
}

/** Rules for HTML (and SVG) text. */
function scanHtml(raw, file, findings, opts) {
  const text = stripHtmlComments(raw);
  const add = (rule, index, message) =>
    findings.push({ file, line: lineOf(text, index), rule, message });

  // Script and style element bodies.
  const blocks = /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
  let withoutBlocks = text;
  for (const m of text.matchAll(blocks)) {
    const tag = m[1].toLowerCase();
    const attrs = parseAttributes(m[2]);
    const body = m[3];
    const bodyLine = lineOf(text, m.index + m[0].indexOf(body));
    const hasSrc = attrs.some((a) => a.name === 'src');
    if (tag === 'script') {
      if (body.trim() !== '' && !hasSrc) {
        if (!opts.allowInline) add('inline-script', m.index, 'inline <script> body');
        scanJs(stripJsComments(body), file, findings, bodyLine - 1);
      }
    } else {
      if (!opts.allowInline) add('inline-style', m.index, 'inline <style> element');
      scanCss(stripCssComments(body), file, findings, bodyLine - 1);
    }
    // Blank the body only, so the opening tag (and its attributes) is still checked below.
    const closeAt = m[0].lastIndexOf('</');
    const openLen = closeAt - body.length;
    withoutBlocks = withoutBlocks.replace(
      m[0],
      m[0].slice(0, openLen) + body.replace(/[^\n]/g, ' ') + m[0].slice(closeAt),
    );
  }

  // Tags and their attributes.
  const tagRe =
    /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*\/?>/g;
  for (const m of withoutBlocks.matchAll(tagRe)) {
    const tag = m[1].toLowerCase();
    const attrs = parseAttributes(m[2]);
    for (const { name, value } of attrs) {
      if (name === 'style') add('inline-style-attr', m.index, 'style="" attribute');
      if (/^on[a-z]+$/.test(name)) add('inline-handler', m.index, `inline event handler ${name}=`);
      if (name === 'ping') add('a-ping', m.index, 'ping attribute');
      if (/^\s*javascript:/i.test(value)) add('javascript-url', m.index, 'javascript: URL');
      const isRemote = REMOTE_URL.test(value) || /^\s*\/\//.test(value);
      if (!isRemote) continue;
      if (value === SVG_NAMESPACE) continue;
      if (tag === 'a' && name === 'href' && FOOTER_URLS.includes(value)) continue;
      const token = (value.match(URL_TOKEN) ?? [])[0];
      if (token && token === SVG_NAMESPACE && value.trim() === SVG_NAMESPACE) continue;
      let rule = TAG_RULE[tag] ?? 'remote-url';
      if (tag === 'meta') rule = 'meta-refresh';
      add(rule, m.index, `remote URL in <${tag} ${name}>`);
    }
  }

  // Remote URLs left in plain text outside tags and blocks.
  const textOnly = withoutBlocks.replace(tagRe, (t) => t.replace(/[^\n]/g, ' '));
  for (const m of textOnly.matchAll(URL_TOKEN)) {
    if (/^https?:/i.test(m[0]) && m[0] !== SVG_NAMESPACE) {
      add('url-in-text', m.index, 'remote URL in page text');
    }
  }
}

export function scanText(kind, text, file, opts = {}) {
  const findings = [];
  if (kind === 'js') scanJs(stripJsComments(text), file, findings);
  else if (kind === 'css') scanCss(stripCssComments(text), file, findings);
  else if (kind === 'html') scanHtml(text, file, findings, opts);
  else {
    for (const m of text.matchAll(URL_TOKEN)) {
      if (/^https?:/i.test(m[0]) && m[0] !== SVG_NAMESPACE) {
        findings.push({
          file,
          line: lineOf(text, m.index),
          rule: 'remote-url',
          message: 'remote URL',
        });
      }
    }
  }
  return findings;
}

function kindOf(file) {
  const ext = extname(file).toLowerCase();
  if (JS_EXT.has(ext)) return 'js';
  if (ext === '.css') return 'css';
  if (HTML_EXT.has(ext)) return 'html';
  return 'text';
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      yield* walk(join(dir, entry.name));
    } else if (entry.isFile()) {
      yield join(dir, entry.name);
    }
  }
}

/**
 * Scan a directory tree or one file. Returns an array of { file, line, rule, message }.
 * Nothing under the target is skipped by folder name; only `.md` files and `LICENSE*` files are exempt.
 */
export function scan(target, opts = {}) {
  const findings = [];
  const isDir = statSync(target).isDirectory();
  const files = isDir ? [...walk(target)] : [target];
  for (const file of files.sort()) {
    const name = basename(file);
    if (DOC_EXT.has(extname(name).toLowerCase()) || /^LICENSE/i.test(name)) continue;
    const rel = isDir ? relative(target, file) : name;
    const text = readFileSync(file, 'utf8');
    findings.push(...scanText(name === '_headers' ? 'text' : kindOf(file), text, rel, opts));
  }
  return findings;
}

export function formatFindings(findings) {
  return findings.map((f) => `${f.file}:${f.line} [${f.rule}] ${f.message}`).join('\n');
}

function main(argv) {
  const args = argv.filter((a) => !a.startsWith('--'));
  const allowInline = argv.includes('--allow-inline');
  const target = args[0] ?? 'public';
  const findings = scan(target, { allowInline });
  if (findings.length > 0) {
    process.stderr.write(`zero-network scan FAILED (${findings.length} finding(s)):\n`);
    process.stderr.write(`${formatFindings(findings)}\n`);
    return 1;
  }
  process.stdout.write(`zero-network scan passed: ${target}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
