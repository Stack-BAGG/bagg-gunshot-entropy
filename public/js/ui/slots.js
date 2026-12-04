// View slots and setup choices (contract C7, R-03, R-11, R-15).
//
// Every slot is an empty, named container in index.html that exists from page load and persists for
// the life of the page. A later Unit fills a slot from its init and empties it from a wipe hook; it
// never edits a U1 view file. U1's thin controls sit in wrappers marked
// `data-thin="<name>" data-thin-slot="<slot>"`; claimSlot(slot) sets `data-replaced` on them, and
// one stylesheet rule hides every `[data-thin][data-replaced]`, which removes the thin control from
// the tab order and the accessibility tree (so there are never two counters, two Reveal buttons or
// two Start over buttons). Slots hold interface elements only, never secrets.

export const SLOT_NAMES = Object.freeze([
  'setup.mic',
  'setup.options',
  'tray.extras',
  'tray.dice',
  'tray.layout',
  'result.qr',
  'result.audit',
  'result.actions',
]);

/** U1's defaults for the setup choices object (frontend-components.md). */
export const DEFAULT_CHOICES = Object.freeze({
  wordCount: 12,
  mode: 'live',
  thresholdDb: -12,
  useMicrophone: false,
});

/**
 * @param {{ root?: Document | HTMLElement }} [options] defaults to the page's document
 */
export function createSlots({ root } = {}) {
  const getRoot = () => root ?? globalThis.document;
  const providers = new Map();
  const choiceCallbacks = [];

  function assertKnown(name) {
    if (!SLOT_NAMES.includes(name)) throw new Error(`unknown slot: ${String(name)}`);
  }

  return {
    /**
     * The empty container for a slot.
     * @param {string} name one of SLOT_NAMES
     * @returns {HTMLElement}
     */
    getSlot(name) {
      assertKnown(name);
      const element = getRoot().querySelector(`[data-slot="${name}"]`);
      if (!element) throw new Error(`slot container missing from the page: ${name}`);
      return element;
    },

    /**
     * Called by the Unit that fills a slot: hides every thin U1 control that belongs to it.
     * @param {string} name one of SLOT_NAMES
     */
    claimSlot(name) {
      assertKnown(name);
      for (const wrapper of getRoot().querySelectorAll(`[data-thin][data-thin-slot="${name}"]`)) {
        wrapper.setAttribute('data-replaced', '');
      }
    },

    /**
     * The setup choices: U1's defaults with every Unit's part merged over them, in registration order.
     * @returns {{ wordCount: 12 | 24, mode: 'live' | 'tap', thresholdDb: number, useMicrophone: boolean }}
     */
    getChoices() {
      const merged = { ...DEFAULT_CHOICES };
      for (const provide of providers.values()) Object.assign(merged, provide());
      return merged;
    },

    /**
     * A Unit supplies its own part of the choices (U3: mode, thresholdDb; U5: wordCount, mode).
     * Registering the same name again replaces the earlier provider.
     * @param {string} name
     * @param {() => Partial<typeof DEFAULT_CHOICES>} fn
     */
    setChoicesProvider(name, fn) {
      if (typeof name !== 'string' || name === '')
        throw new TypeError('provider name must be a string');
      if (typeof fn !== 'function') throw new TypeError('provider must be a function');
      providers.set(name, fn);
    },

    /**
     * Listen for a Unit changing its part of the choices (R-11), for example U3 updating the
     * slider range when U5 changes the mode.
     * @param {() => void} cb
     */
    onChoiceChange(cb) {
      if (typeof cb !== 'function') throw new TypeError('onChoiceChange: cb must be a function');
      choiceCallbacks.push(cb);
    },

    /** Called by a Unit after it changes its part of the choices; runs every onChoiceChange callback. */
    notifyChoiceChange() {
      for (const cb of choiceCallbacks) {
        try {
          cb();
        } catch {
          // isolated: one listener failing never blocks the others
        }
      }
    },
  };
}

const defaults = createSlots();
export const getSlot = defaults.getSlot;
export const claimSlot = defaults.claimSlot;
export const getChoices = defaults.getChoices;
export const setChoicesProvider = defaults.setChoicesProvider;
export const onChoiceChange = defaults.onChoiceChange;
export const notifyChoiceChange = defaults.notifyChoiceChange;
