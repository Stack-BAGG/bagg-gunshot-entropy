// AuditView (U4, contracts C6 and C7): a native <details> in the `result.audit` slot, closed by
// default. At RESULT it copies exactly three fields out of controller.getAudit(), one by one (never
// spreading or iterating the object), so nothing else can ever be shown: no seed bytes, entropy,
// mnemonic or pool bytes. Built with createElement and textContent; no timer; the wipe hook empties
// and closes it.

const SLOT = 'result.audit';
const DIGEST = /^[0-9a-f]{64}$/;
export const AUDIT_SUMMARY = 'Audit: how the pool was built';
export const AUDIT_ALL_SIMULATED = 'All shots were simulated: not gunshot-generated';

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

  const panel = el('details', { class: 'audit', 'data-testid': 'audit-panel' });
  const body = el('div', { class: 'audit__body', 'data-testid': 'audit-body' });
  panel.append(el('summary', { class: 'audit__summary' }, AUDIT_SUMMARY), body);

  function fill() {
    const audit = controller.getAudit();
    const flags = Array.isArray(audit.simulatedFlags) ? [...audit.simulatedFlags] : [];
    const count = Number.isInteger(audit.shotCount) && audit.shotCount > 0 ? audit.shotCount : 0;
    const hex = audit.finalPoolSha256Hex;
    const digest = typeof hex === 'string' && DIGEST.test(hex) ? hex : 'not ready';

    const lines = [];
    if (count > 0 && flags.slice(0, count).every((flag) => flag === true)) {
      lines.push(el('p', { class: 'audit__note' }, AUDIT_ALL_SIMULATED));
    }
    lines.push(el('p', { class: 'audit__line' }, `Shots: ${count}`));
    const list = el('ul', { class: 'audit__list' });
    for (let i = 0; i < count; i++) {
      const kind = flags[i] === true ? 'SIMULATED' : 'real';
      list.append(el('li', {}, `Shot ${i + 1}: ${kind}`));
    }
    lines.push(
      list,
      el(
        'p',
        { class: 'audit__digest', 'data-testid': 'audit-digest' },
        `Pool digest (audit only, not a seed): ${digest}`,
      ),
    );
    body.replaceChildren(...lines);
  }

  function clear() {
    body.replaceChildren();
    panel.open = false;
    last = null;
  }

  let last = controller.getState();
  function render() {
    const state = controller.getState();
    if (state === last) return;
    last = state;
    if (state === 'RESULT') fill();
  }

  slot.replaceChildren(panel);
  slots.claimSlot(SLOT);
  controller.registerWipe('audit', clear);
  controller.onChange(render);
  if (last === 'RESULT') fill();
}
