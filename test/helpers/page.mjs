// Shared U4 test page: the real index.html in jsdom with the real controller, slots and views.
// Nothing patches globalThis; every view gets the jsdom document through its own argument.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createSlots } from '../../public/js/ui/slots.js';
import { createSetupView } from '../../public/js/ui/setup-view.js';
import { createTrayView } from '../../public/js/ui/tray-view.js';
import { createMessagesView } from '../../public/js/ui/messages-view.js';
import { createResultView } from '../../public/js/ui/result-view.js';
import { init as initDice } from '../../public/js/ui/dice-view.js';
import { init as initChoices } from '../../public/js/ui/choices-view.js';
import { init as initMic } from '../../public/js/ui/mic-view.js';
import { init as initAudit } from '../../public/js/ui/audit-view.js';
import { buildSimulatedMeasurement } from '../../public/js/sim/simulator.js';
import { makeController, untilState, untilFinished } from '../helpers.mjs';

export const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');

/**
 * @param {{ views?: Array<'dice' | 'audit' | 'choices' | 'mic'>, controllerOptions?: object }} [options]
 *   a page with the choices view lets the controller read its choices at Start, as the real page does
 */
export function page({ views = ['dice', 'audit'], controllerOptions } = {}) {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const slots = createSlots({ root: doc });
  const controller = makeController({
    ...(views.includes('choices') || views.includes('mic') ? { getChoices: slots.getChoices } : {}),
    ...controllerOptions,
  });
  const simulate = (n = 1) => {
    if (controller.getState() === 'SETUP') controller.start();
    for (let i = 0; i < n; i++) {
      const index = controller.getProgress().accepted;
      controller.submitShot(buildSimulatedMeasurement(1000 + index * 250));
    }
  };
  createMessagesView({ controller, doc });
  createSetupView({ controller, doc, simulate: () => simulate(1) });
  createTrayView({ controller, doc, simulate: () => simulate(1) });
  createResultView({ controller, doc });
  const deps = { document: doc };
  // the same order as units.js: the microphone view first, then the choices view
  if (views.includes('mic')) {
    const mediaDevices = { enumerateDevices: async () => [{ kind: 'audioinput' }] };
    initMic({ controller, slots, deps: { ...deps, mediaDevices } });
  }
  if (views.includes('choices')) initChoices({ controller, slots, deps });
  if (views.includes('dice')) initDice({ controller, slots, deps });
  if (views.includes('audit')) initAudit({ controller, slots, deps });
  const $ = (id) => doc.getElementById(id);
  return {
    dom,
    doc,
    slots,
    controller,
    simulate,
    $,
    shots: async (n) => {
      simulate(n);
      await untilFinished(controller, controller.getProgress().accepted);
    },
    toResult: async () => {
      simulate(12);
      await untilState(controller, 'RESULT');
    },
  };
}
