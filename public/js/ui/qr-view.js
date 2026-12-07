// QR view (U2, contract C3): places a QR code of `bitcoin:<address>` in the `result.qr` slot when
// the result exists, and removes it again on Start over. It sees only the public address text
// (BR3.3) and imports only the encoder. A failure anywhere leaves the slot empty: no message, no
// console output, and the address and its Copy button are unaffected (BR3.1).

import { encodeQr } from '../encoding/qr.js';

const SLOT = 'result.qr';
const CAPTION = 'Scan to send to this address';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * Wire the view to the controller. Called once by main.js with the shared objects.
 * @param {{
 *   controller: { onAddressReady: Function, registerWipe: Function, getState: () => string },
 *   slots: { getSlot: (name: string) => HTMLElement, claimSlot: (name: string) => void },
 *   encode?: (text: string) => { svg: string },
 * }} shared `encode` is for tests; the page uses the real encoder
 */
export function init({ controller, slots, encode = encodeQr }) {
  /** The slot content this view placed, or null. */
  let tile = null;
  /** Bumped by the wipe hook so a late address-ready places nothing. */
  let generation = 0;

  function clear() {
    if (tile) tile.remove();
    tile = null;
  }

  function buildTile(slot, svgText) {
    const doc = slot.ownerDocument;
    const parsed = new doc.defaultView.DOMParser().parseFromString(svgText, 'image/svg+xml');
    const root = parsed.documentElement;
    // DOMParser does not throw on bad markup: it returns a document holding a parsererror.
    if (
      !root ||
      root.localName !== 'svg' ||
      root.namespaceURI !== SVG_NAMESPACE ||
      parsed.getElementsByTagName('parsererror').length > 0
    ) {
      throw new Error('QR drawing is not a valid SVG document');
    }
    const element = doc.createElement('div');
    element.className = 'qr-tile';
    element.appendChild(doc.importNode(root, true));
    const caption = doc.createElement('p');
    caption.className = 'qr-caption';
    caption.textContent = CAPTION;
    element.appendChild(caption);
    return element;
  }

  controller.onAddressReady((info) => {
    const mine = generation;
    clear();
    try {
      if (controller.getState() !== 'RESULT') return;
      const slot = slots.getSlot(SLOT);
      const built = buildTile(slot, encode(info.uri).svg);
      if (mine !== generation) return;
      slots.claimSlot(SLOT);
      slot.replaceChildren(built);
      tile = built;
    } catch {
      // BR3.1: stay silent and leave the slot empty.
    }
  });

  controller.registerWipe('qr', () => {
    generation += 1;
    try {
      clear();
    } catch {
      // BR3.2: the wipe hook never throws.
    }
  });
}
