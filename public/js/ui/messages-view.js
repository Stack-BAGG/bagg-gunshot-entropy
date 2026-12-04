// MessageView: the one live region for source errors, Start over failures and the pause notice
// (functional-spec Workflow 5). Text comes from the controller's fixed strings, never from an
// error object.

export const PAUSE_NOTICE = 'Paused while the page was hidden. Shots so far are kept.';

/**
 * @param {{ controller: ReturnType<typeof import('../controller.js').createController>,
 *           doc?: Document }} deps
 */
export function createMessagesView({ controller, doc = globalThis.document }) {
  const region = doc.getElementById('messages');

  function add(role, text) {
    const box = doc.createElement('p');
    box.className = role === 'alert' ? 'msg msg--error' : 'msg';
    box.setAttribute('role', role);
    const icon = doc.createElement('span');
    icon.className = 'msg__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = role === 'alert' ? '!' : 'i';
    const words = doc.createElement('span');
    words.textContent = text;
    box.append(icon, words);
    region.append(box);
  }

  function render() {
    region.replaceChildren();
    const message = controller.getMessage();
    if (message) add(message.role, message.text);
    if (controller.getState() === 'PAUSED') add('status', PAUSE_NOTICE);
  }

  controller.onChange(render);
  render();
  return { render };
}
