// TrayView: shot counter, progress, peak and interval readout, SIMULATED tag, Simulate shot and
// Start over, and the dot row (US2.3, US2.6, FR6.2, AC2.3.1, AC2.3.5). The dice themselves are
// drawn by dice-view.js (U4) in the `tray.dice` slot.

const pad = (n) => String(n).padStart(2, '0');

/**
 * @param {{ controller: ReturnType<typeof import('../controller.js').createController>,
 *           doc?: Document, simulate: () => void }} deps
 */
export function createTrayView({ controller, doc = globalThis.document, simulate }) {
  const section = doc.getElementById('tray');
  const counter = doc.getElementById('tray-heading');
  const bar = doc.getElementById('shot-progress');
  const announce = doc.getElementById('shot-announce');
  const readout = doc.getElementById('shot-readout');
  const tag = doc.getElementById('shot-tag');
  const dots = doc.getElementById('shot-dots'); // aria-hidden: the counter carries the meaning
  const simulateButton = doc.getElementById('simulate-tray-button');
  const startOver = doc.getElementById('start-over-tray-button');
  let previous = controller.getState();
  let lastAnnounced = 0;

  simulateButton.addEventListener('click', () => simulate());
  startOver.addEventListener('click', () => controller.startOver());

  /** One dot per required shot: filled disc when finished, open ring when pending. */
  function renderDots(finished, required) {
    if (dots.children.length !== required) {
      dots.replaceChildren(
        ...Array.from({ length: required }, () => {
          const dot = doc.createElement('span');
          dot.className = 'dot';
          return dot;
        }),
      );
    }
    dots.classList.toggle('dots--24', required === 24); // two rows of twelve (FR1.1)
    Array.from(dots.children).forEach((dot, i) => dot.classList.toggle('dot--done', i < finished));
  }

  function render() {
    const state = controller.getState();
    const visible = state === 'CEREMONY' || state === 'PAUSED';
    section.hidden = !visible;
    const { finished, accepted, required } = controller.getProgress();
    counter.textContent = `Shot ${pad(finished)} / ${pad(required)}`;
    bar.max = required;
    bar.value = finished;
    renderDots(finished, required);
    simulateButton.disabled = state === 'PAUSED' || accepted >= required;

    const shots = controller.getShots();
    const last = shots[shots.length - 1];
    if (last) {
      const dt = last.shotIndex === 0 ? '—' : `${(last.intervalMs / 1000).toFixed(2)} s`;
      readout.textContent = `PEAK ${last.peakDb.toFixed(1)} dBFS   Δt ${dt}`;
      tag.hidden = !last.simulatedFlag;
    } else {
      readout.textContent = 'Fire a shot or tap Simulate shot.';
      tag.hidden = true;
    }
    if (finished !== lastAnnounced) {
      lastAnnounced = finished;
      announce.textContent = finished === 0 ? '' : `Shot ${finished} of ${required}`;
    }

    if (state === 'CEREMONY' && previous === 'SETUP') counter.focus();
    previous = state;
  }

  controller.onChange(render);
  render();
  return { render };
}
