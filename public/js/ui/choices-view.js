// ChoicesView (U5, contracts C7, frontend-components.md): fills `setup.options` with two native
// radio groups, Words (12, 24) and Mode (Live Range, Tap Test). It does not claim the slot, so
// U1's Start and Simulate Shot buttons stay after the choices. It imports nothing.
//
// The choice lives in two closure variables, never in storage. It is supplied to the controller
// through the choices provider `options`, and each change tells the other Units (U3's slider)
// through notifyChoiceChange. Elements are built with createElement, textContent and setAttribute;
// no timer, promise or animation frame is used.

const SLOT = 'setup.options';
const GROUPS = [
  {
    name: 'words',
    legend: 'Words',
    options: [
      ['12', '12 words'],
      ['24', '24 words'],
    ],
  },
  {
    name: 'mode',
    legend: 'Mode',
    options: [
      ['live', 'Live Range (gunshot)'],
      ['tap', 'Tap Test (dry-fire)'],
    ],
  },
];

/**
 * @param {{ controller: object, slots: object, deps?: { document?: Document } }} shared
 *   `deps` is for tests; the page passes none and the real document is read at call time
 */
export function init({ controller, slots, deps = {} }) {
  const slot = slots.getSlot(SLOT);
  const doc = deps.document ?? slot.ownerDocument;
  const hint = doc.querySelector('[data-testid="setup-hint"]');
  let wordCount = 12;
  let mode = 'live';

  function el(tag, attrs, text) {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const radios = [];
  const fieldsets = GROUPS.map((group) => {
    const set = el('fieldset', { class: 'choices', 'data-testid': `choices-${group.name}` });
    set.append(el('legend', { class: 'label' }, group.legend));
    group.options.forEach(([value, text], i) => {
      const input = el('input', { type: 'radio', name: group.name, value });
      if (i === 0) input.setAttribute('checked', '');
      const label = el('label', { class: 'choices__option' });
      label.append(input, el('span', {}, text));
      set.append(label);
      radios.push(input);
    });
    set.addEventListener('change', (event) => {
      const { name, value } = event.target;
      if (name === 'words') wordCount = value === '24' ? 24 : 12;
      else mode = value === 'tap' ? 'tap' : 'live';
      syncHint();
      slots.notifyChoiceChange();
    });
    return set;
  });

  /** Only the first sentence changes; the sentence about Simulate Shot stays as it is. */
  function syncHint() {
    if (hint)
      hint.textContent = hint.textContent.replace(/fire \d+ shots/, `fire ${wordCount} shots`);
  }

  slot.replaceChildren(...fieldsets);
  slots.setChoicesProvider('options', () => ({ wordCount, mode }));
  controller.registerWipe('options', () => {
    wordCount = 12;
    mode = 'live';
    for (const radio of radios) radio.checked = radio.defaultChecked;
    syncHint();
    slots.notifyChoiceChange();
  });
}
