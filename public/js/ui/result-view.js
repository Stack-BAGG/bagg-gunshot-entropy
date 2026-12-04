// ResultView: the result card (US3.1 to US3.6). Banner is static markup in index.html and is never
// touched here, so it cannot be hidden or closed. The seed grid is blurred by default; words are
// rendered only at RESULT and removed by the wipe hook.

import { ERROR_MESSAGE } from '../controller.js';

export const COPIED_TEXT = 'Copied';
export const COPY_FAILED_TEXT = 'Copy did not work. Select the text by hand.';
export const COPIED_MS = 3000;
export const ALL_SIMULATED_TEXT = 'All shots simulated: not gunshot-generated';

/**
 * @param {{ controller: ReturnType<typeof import('../controller.js').createController>,
 *           doc?: Document,
 *           clipboard?: { writeText: (text: string) => Promise<void> } | undefined,
 *           setTimer?: (fn: () => void, ms: number) => unknown,
 *           clearTimer?: (id: unknown) => void }} deps
 */
export function createResultView({
  controller,
  doc = globalThis.document,
  clipboard = globalThis.navigator?.clipboard,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  const section = doc.getElementById('result');
  const heading = doc.getElementById('result-heading');
  const grid = doc.getElementById('seed-grid');
  const revealButton = doc.getElementById('reveal-button');
  const copySeed = doc.getElementById('copy-seed-button');
  const seedStatus = doc.getElementById('copy-seed-status');
  const addressText = doc.getElementById('address-text');
  const copyAddress = doc.getElementById('copy-address-button');
  const addressStatus = doc.getElementById('copy-address-status');
  const notice = doc.getElementById('simulated-notice');
  const startOver = doc.getElementById('start-over-result-button');
  const deriving = doc.getElementById('deriving');
  const derivingHeading = doc.getElementById('deriving-heading');
  const errorSection = doc.getElementById('error');
  const errorHeading = doc.getElementById('error-heading');
  const errorText = doc.getElementById('error-text');
  const errorStartOver = doc.getElementById('start-over-error-button');

  let revealed = false;
  let previous = controller.getState();
  const timers = new Map();

  function setRevealed(next) {
    revealed = next;
    grid.classList.toggle('is-blurred', !next);
    grid.setAttribute('aria-hidden', next ? 'false' : 'true');
    revealButton.setAttribute('aria-pressed', next ? 'true' : 'false');
    revealButton.textContent = next ? 'Blur' : 'Reveal';
    revealButton.setAttribute('aria-label', next ? 'Blur seed phrase' : 'Reveal seed phrase');
  }

  function clearStatus(statusElement) {
    const id = timers.get(statusElement);
    if (id !== undefined) clearTimer(id);
    timers.delete(statusElement);
    statusElement.textContent = '';
    statusElement.classList.remove('copied--fail');
  }

  function flash(statusElement, text, failed) {
    clearStatus(statusElement);
    statusElement.textContent = text;
    statusElement.classList.toggle('copied--fail', failed);
    timers.set(
      statusElement,
      setTimer(() => clearStatus(statusElement), COPIED_MS),
    );
  }

  async function copy(text, statusElement) {
    try {
      if (!clipboard || typeof clipboard.writeText !== 'function') throw new Error('no clipboard');
      await clipboard.writeText(text);
      flash(statusElement, COPIED_TEXT, false);
    } catch {
      flash(statusElement, COPY_FAILED_TEXT, true);
    }
  }

  function renderWords() {
    const words = controller.getMnemonic();
    grid.replaceChildren();
    if (!words) return;
    grid.classList.toggle('seed--24', words.length === 24);
    words.forEach((word, index) => {
      const item = doc.createElement('li');
      const number = doc.createElement('span');
      number.className = 'seed__index';
      number.textContent = `${index + 1}`;
      const text = doc.createElement('span');
      text.textContent = word;
      item.append(number, text);
      grid.append(item);
    });
  }

  function renderNotice() {
    const shots = controller.getShots();
    const simulated = shots.filter((shot) => shot.simulatedFlag).length;
    if (controller.allShotsSimulated()) {
      notice.textContent = ALL_SIMULATED_TEXT;
      notice.hidden = false;
    } else if (simulated > 0) {
      notice.textContent = `SIMULATED shots: ${simulated} of ${shots.length}`;
      notice.hidden = false;
    } else {
      notice.textContent = '';
      notice.hidden = true;
    }
  }

  /** Remove every secret-bearing node and reset the card. Registered as a wipe hook. */
  function clear() {
    grid.replaceChildren();
    addressText.textContent = '';
    notice.textContent = '';
    notice.hidden = true;
    clearStatus(seedStatus);
    clearStatus(addressStatus);
    setRevealed(false);
  }

  function render() {
    const state = controller.getState();
    section.hidden = state !== 'RESULT';
    deriving.hidden = state !== 'DERIVING';
    errorSection.hidden = state !== 'ERROR';
    if (state === 'RESULT' && previous !== 'RESULT') {
      renderWords();
      const address = controller.getAddress();
      addressText.textContent = address ? address.address : '';
      renderNotice();
      setRevealed(false);
      heading.focus();
    } else if (state === 'DERIVING' && previous !== 'DERIVING') {
      derivingHeading.focus();
    } else if (state === 'ERROR' && previous !== 'ERROR') {
      errorText.textContent = ERROR_MESSAGE;
      errorHeading.focus();
    } else if (state === 'SETUP' && previous !== 'SETUP') {
      clear();
      errorText.textContent = '';
    }
    previous = state;
  }

  revealButton.addEventListener('click', () => setRevealed(!revealed));
  copySeed.addEventListener('click', () => {
    const words = controller.getMnemonic();
    if (words) copy(words.join(' '), seedStatus);
  });
  copyAddress.addEventListener('click', () => {
    const address = controller.getAddress();
    if (address) copy(address.address, addressStatus);
  });
  startOver.addEventListener('click', () => controller.startOver());
  errorStartOver.addEventListener('click', () => controller.startOver());

  controller.registerWipe('result-view', clear);
  controller.registerReblur('result-view', () => setRevealed(false));
  controller.onChange(render);
  setRevealed(false);
  render();
  return { render, isRevealed: () => revealed, setRevealed, reblur: () => setRevealed(false) };
}
