// Composition root: builds the page from its parts. The only file (with units.js) allowed to import
// across layers. No work happens at import time beyond this wiring.

import { createController } from './controller.js';
import { createSimulator } from './sim/simulator.js';
import * as slots from './ui/slots.js';
import { createSetupView } from './ui/setup-view.js';
import { createMessagesView } from './ui/messages-view.js';
import { createTrayView } from './ui/tray-view.js';
import { createResultView } from './ui/result-view.js';
import { createFooterView } from './ui/footer-view.js';
import { startVisibilityWatch } from './ui/privacy-guard.js';
import { unitInits } from './units.js';

const controller = createController({ getChoices: slots.getChoices });
const simulator = createSimulator({
  submitShot: (measurement) => controller.submitShot(measurement),
});

/** Simulate Shot: the first one also starts the ceremony (FR3.3). */
function simulate() {
  if (controller.getState() === 'SETUP') controller.start();
  simulator.fire();
}

function init() {
  createFooterView();
  createMessagesView({ controller });
  createSetupView({ controller, simulate });
  createTrayView({ controller, simulate });
  createResultView({ controller });

  // Fails closed: not inside any try, so if it throws, startup stops visibly instead of the page
  // running without pause and re-blur on hide.
  startVisibilityWatch((hidden) => (hidden ? controller.pause() : controller.resume()));

  // Each Unit is isolated: one that fails leaves its slot empty and the rest of the page working.
  for (const unitInit of unitInits) {
    try {
      unitInit({ controller, slots });
    } catch {
      // silent by design: no message, no console, nothing stored
    }
  }
}

init();
