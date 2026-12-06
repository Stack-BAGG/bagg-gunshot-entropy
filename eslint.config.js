// ESLint flat config. Dev-only; never shipped to the browser.
// Enforces: no console (NFR3.1), no Math.random (NFR2.2), no setInterval (NFR6.5),
// and one-way layering between directories (logical-components.md).

const browserGlobals = {
  window: 'readonly',
  document: 'readonly',
  navigator: 'readonly',
  crypto: 'readonly',
  performance: 'readonly',
  requestAnimationFrame: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  queueMicrotask: 'readonly',
  Promise: 'readonly',
  Float32Array: 'readonly',
  Uint8Array: 'readonly',
  Uint32Array: 'readonly',
  DataView: 'readonly',
  ArrayBuffer: 'readonly',
  BigInt: 'readonly',
  TextEncoder: 'readonly',
  HTMLElement: 'readonly',
  HTMLButtonElement: 'readonly',
  DOMParser: 'readonly',
  Node: 'readonly',
  Event: 'readonly',
  Error: 'readonly',
  RangeError: 'readonly',
  TypeError: 'readonly',
  Map: 'readonly',
  Set: 'readonly',
  Math: 'readonly',
  Number: 'readonly',
  Array: 'readonly',
  Object: 'readonly',
  String: 'readonly',
  JSON: 'readonly',
  Symbol: 'readonly',
  isFinite: 'readonly',
  Infinity: 'readonly',
  NaN: 'readonly',
  globalThis: 'readonly',
};

const nodeGlobals = {
  ...browserGlobals,
  process: 'readonly',
  Buffer: 'readonly',
  URL: 'readonly',
  console: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  setImmediate: 'readonly',
  AbortController: 'readonly',
  fetch: 'readonly',
  structuredClone: 'readonly',
  TextDecoder: 'readonly',
  Intl: 'readonly',
};

const baseRules = {
  'no-undef': 'error',
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
  'no-var': 'error',
  'prefer-const': 'error',
  eqeqeq: 'error',
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
};

const layerPatterns = (groups) => ({
  'no-restricted-imports': ['error', { patterns: groups }],
});

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'public/vendor/**',
      'aidlc/**',
      '.claude/**',
      'test/fixtures/**',
    ],
  },
  {
    // Everything shipped to the browser.
    files: ['public/js/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: browserGlobals },
    rules: {
      ...baseRules,
      'no-console': 'error',
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Math.random is banned (NFR2.2).' },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'setInterval', message: 'No polling timers (NFR6.5).' },
        { name: 'localStorage', message: 'No storage (NFR3.2).' },
        { name: 'sessionStorage', message: 'No storage (NFR3.2).' },
        { name: 'indexedDB', message: 'No storage (NFR3.2).' },
        { name: 'fetch', message: 'No network (NFR1.1).' },
        { name: 'XMLHttpRequest', message: 'No network (NFR1.1).' },
        { name: 'WebSocket', message: 'No network (NFR1.1).' },
      ],
    },
  },
  {
    // Layer 0: shared leaf, imports nothing.
    files: ['public/js/secrets.js'],
    rules: layerPatterns([{ group: ['*'], message: 'secrets.js imports nothing.' }]),
  },
  {
    // Layer 1: crypto imports only itself, secrets.js and vendor.
    files: ['public/js/crypto/**/*.js'],
    rules: layerPatterns([
      {
        group: ['../controller.js', '../ui/*', '../sim/*', '../main.js', '../units.js'],
        message: 'crypto/ may import only crypto/, secrets.js and vendor/.',
      },
    ]),
  },
  {
    // Layer 2: controller and simulator never import views.
    files: ['public/js/controller.js', 'public/js/sim/**/*.js'],
    rules: layerPatterns([
      {
        group: ['./ui/*', '../ui/*', './main.js', '../main.js', './units.js', '../units.js'],
        message: 'The controller side must not import views or the composition root.',
      },
    ]),
  },
  {
    // Layer 3: views may import the controller and slots, never crypto/ or sim/.
    files: ['public/js/ui/**/*.js'],
    rules: layerPatterns([
      {
        group: [
          '../crypto/*',
          '../sim/*',
          '../vendor/*',
          '../../vendor/*',
          '../main.js',
          '../units.js',
        ],
        message: 'Views must not import crypto/, sim/ or vendor/.',
      },
    ]),
  },
  {
    // The QR encoder is a pure leaf: it imports nothing at all (BR3.3, NFR3.9). A later block
    // replaces an earlier one's value for the same rule, so the Math.random ban is repeated.
    files: ['public/js/encoding/**/*.js'],
    rules: {
      ...layerPatterns([{ group: ['*'], message: 'The QR encoder imports nothing.' }]),
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Math.random is banned (NFR2.2).' },
      ],
    },
  },
  {
    // The audio edge (U3): imports only its own folder, never crypto/, the controller or a view
    // (NFR3.15). The detector imports nothing at all. The Math.random ban and console ban are
    // repeated because a later block replaces an earlier one's value for the same rule.
    files: ['public/js/audio/**/*.js'],
    languageOptions: {
      globals: {
        AudioContext: 'readonly',
        MediaStream: 'readonly',
        MediaStreamTrack: 'readonly',
        Float32Array: 'readonly',
      },
    },
    rules: {
      'no-console': 'error',
      ...layerPatterns([
        {
          regex: '^(?!\\./)',
          message: 'audio/ may import only files in its own folder (NFR3.15).',
        },
      ]),
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Math.random is banned (NFR2.2).' },
      ],
    },
  },
  {
    files: ['public/js/audio/detector.js'],
    rules: layerPatterns([{ group: ['*'], message: 'The detector imports nothing.' }]),
  },
  {
    // The views that build nodes never assign markup text (NFR10.6, NFR10.7).
    files: [
      'public/js/ui/qr-view.js',
      'public/js/ui/mic-view.js',
      'public/js/ui/choices-view.js',
      'public/js/ui/dice-view.js',
      'public/js/ui/audit-view.js',
      'public/js/ui/privacy-guard.js',
    ],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Math.random is banned (NFR2.2).' },
        { property: 'innerHTML', message: 'Build nodes; never assign markup text (NFR10.6).' },
        { property: 'outerHTML', message: 'Build nodes; never assign markup text (NFR10.6).' },
      ],
    },
  },
  {
    // The microphone view may import only the audio edge and the slots (NFR3.15).
    files: ['public/js/ui/mic-view.js'],
    rules: layerPatterns([
      {
        regex: '^(?!\\.\\./audio/capture\\.js$|\\./slots\\.js$)',
        message: 'mic-view.js may import only audio/capture.js and ui/slots.js.',
      },
    ]),
  },
  {
    // The privacy guard (U4, contract C4) imports nothing at all (NFR3.20).
    files: ['public/js/ui/privacy-guard.js'],
    rules: layerPatterns([{ group: ['*'], message: 'privacy-guard.js imports nothing.' }]),
  },
  {
    // The choices view (U5) imports nothing at all (NFR3.21).
    files: ['public/js/ui/choices-view.js'],
    rules: layerPatterns([{ group: ['*'], message: 'choices-view.js imports nothing.' }]),
  },
  {
    // Composition root: the only files allowed to import across layers.
    files: ['public/js/main.js', 'public/js/units.js'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Node tooling and tests.
    files: ['scripts/**/*.mjs', 'test/**/*.mjs', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: nodeGlobals },
    rules: baseRules,
  },
];
