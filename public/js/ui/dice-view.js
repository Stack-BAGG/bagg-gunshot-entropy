// DiceView (U4, contracts C6 and C7): five tiles in the `tray.dice` slot showing the dice of the
// latest settled shot. The dice visualise the pool state; the seed comes from the pool, not from
// them (FR5.2). One controller.onChange callback runs an idempotent render in the same call stack
// as the change: no timer, promise or animation frame. Elements are built with createElement,
// textContent and setAttribute; nothing is logged or stored, and the wipe hook resets the tiles.

const SLOT = 'tray.dice';
const COUNT = 5;
const BLANK = '–';
const ROLL = 'die--roll';
export const DICE_CAPTION =
  'Dice visualise the pool state; your seed comes from the pool, not from these dice';

/**
 * @param {{ controller: object, slots: object, deps?: { document?: Document } }} shared
 *   `deps` is for tests; the page passes none and the real document is read at call time
 */
export function init({ controller, slots, deps = {} }) {
  const slot = slots.getSlot(SLOT);
  const doc = deps.document ?? slot.ownerDocument;

  function el(tag, attrs, text) {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const tiles = Array.from({ length: COUNT }, (_, i) =>
    el('span', { class: `die die--${i + 1}`, role: 'img', 'data-testid': `die-${i + 1}` }),
  );
  // One persistent handler per tile (never one per shot). With reduced motion no animation runs,
  // so this never fires and the next roll or wipe removes the class instead.
  for (const tile of tiles)
    tile.addEventListener('animationend', () => tile.classList.remove(ROLL));
  let rolledFor = 0; // the finished count the tumble last played for
  const group = el('div', {
    class: 'dice',
    role: 'group',
    'aria-label': 'Dice (visualisation of the pool state)',
    'data-testid': 'dice-group',
  });
  group.append(...tiles);
  const caption = el('p', { class: 'dice-caption', 'data-testid': 'dice-caption' }, DICE_CAPTION);

  function show(index, value) {
    const tile = tiles[index];
    tile.textContent = value === null ? BLANK : String(value);
    tile.setAttribute('aria-label', `Die ${index + 1}: ${value === null ? 'no value yet' : value}`);
  }

  function reset() {
    tiles.forEach((tile, i) => {
      tile.classList.remove(ROLL);
      show(i, null);
    });
    rolledFor = 0;
  }

  /** Restart the tumble on every tile: remove, force one style recalculation, add. */
  function roll() {
    for (const tile of tiles) tile.classList.remove(ROLL);
    void tiles[0].offsetWidth;
    for (const tile of tiles) tile.classList.add(ROLL);
  }

  function render() {
    const { finished } = controller.getProgress();
    if (finished === 0) {
      rolledFor = 0;
      return;
    }
    let values;
    try {
      values = controller.getDice(finished - 1);
    } catch {
      return; // no dice for that shot: the tiles keep what they show
    }
    if (!Array.isArray(values) || values.length !== COUNT) return;
    values.forEach((value, i) => show(i, value));
    if (finished > rolledFor) {
      roll();
      rolledFor = finished;
    }
  }

  reset();
  slot.replaceChildren(group, caption);
  slots.claimSlot(SLOT);
  controller.registerWipe('dice', reset);
  controller.onChange(render);
  render();
}
