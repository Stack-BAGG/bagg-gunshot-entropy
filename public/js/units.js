// The list of later Units' init functions (contract C7). Empty in U1: a Unit adds one import and
// one entry here, and edits nothing else. Each entry is called once by main.js with the shared
// objects: `{ controller, slots }`.

/** @type {Array<(shared: { controller: unknown, slots: unknown }) => void>} */
export const unitInits = [];
