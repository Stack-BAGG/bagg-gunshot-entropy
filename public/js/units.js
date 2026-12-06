// The list of later Units' init functions (contract C7). A Unit adds one import and one entry here,
// and edits nothing else. Each entry is called once by main.js with the shared objects:
// `{ controller, slots }`. The privacy guard (U4) is not listed: main.js starts it directly.

import { init as initQr } from './ui/qr-view.js';
import { init as initMic } from './ui/mic-view.js';
import { init as initChoices } from './ui/choices-view.js';
import { init as initDice } from './ui/dice-view.js';
import { init as initAudit } from './ui/audit-view.js';

/** @type {Array<(shared: { controller: unknown, slots: unknown }) => void>} */
// Order matters: initChoices comes after initMic so the `options` provider's mode wins in getChoices().
export const unitInits = [initQr, initMic, initChoices, initDice, initAudit];
