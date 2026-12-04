// SetupView: the Start and Simulate shot controls of the Setup card (AC1.1.1, US1.4). U1 offers the
// defaults only (12 words, Live Range); U3 and U5 fill the setup slots with the real choices and
// claim `setup.options`, which hides this thin wrapper.

/**
 * @param {{ controller: ReturnType<typeof import('../controller.js').createController>,
 *           doc?: Document, simulate: () => void }} deps
 */
export function createSetupView({ controller, doc = globalThis.document, simulate }) {
  const section = doc.getElementById('setup');
  const startButton = doc.getElementById('start-button');
  const simulateButton = doc.getElementById('simulate-setup-button');
  let previous = controller.getState();

  startButton.addEventListener('click', () => controller.start());
  simulateButton.addEventListener('click', () => simulate());

  function render() {
    const state = controller.getState();
    section.hidden = state !== 'SETUP';
    if (state === 'SETUP' && previous !== 'SETUP') {
      // After Start over the focus returns to the first control of the card.
      startButton.focus();
    }
    previous = state;
  }

  controller.onChange(render);
  render();
  return { render };
}
