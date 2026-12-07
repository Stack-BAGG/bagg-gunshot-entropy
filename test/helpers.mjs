// Shared test helpers (not a test file: the test glob matches only *.test.mjs).
import { createController } from '../public/js/controller.js';
import { buildSimulatedMeasurement } from '../public/js/sim/simulator.js';

export const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Resolves when the controller reaches `target` (immediately if it is already there). */
export function untilState(controller, target) {
  return new Promise((resolve) => {
    if (controller.getState() === target) return resolve();
    controller.onStateChange((state) => {
      if (state === target) resolve();
    });
  });
}

export function makeController(options = {}) {
  return createController({ nextPaint: async () => {}, ...options });
}

export function shot(i) {
  return buildSimulatedMeasurement(1000 + i * 250);
}

/** Take `count` simulated shots in the same tick. */
export function fire(controller, count) {
  for (let i = 0; i < count; i++) controller.submitShot(shot(i));
}

export async function runCeremony(controller, count = 12) {
  controller.start();
  fire(controller, count);
  await untilState(controller, 'RESULT');
}

/** Resolves when `finished` shots have completed their mix and dice. */
export function untilFinished(controller, count) {
  return new Promise((resolve) => {
    const check = () => controller.getProgress().finished >= count;
    if (check()) return resolve();
    controller.onChange(() => {
      if (check()) resolve();
    });
  });
}
