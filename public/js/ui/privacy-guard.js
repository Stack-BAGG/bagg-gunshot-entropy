// PrivacyGuard (contract C4): reports when the page is hidden or shown, so the controller can pause
// the ceremony and re-blur the result card. It imports nothing and keeps only its own listener
// handles and the last reported visibility; it stores no page content.
//
// Every hide event calls onChange(true) (the controller's pause() is idempotent, so a repeated hide
// re-blurs again and a stale flag can never skip a re-blur). onChange(false) is sent only after a
// hidden report, so a resume runs once per return. The callback receives a boolean only.

let active = null;

/**
 * @param {(hidden: boolean) => void} onChange
 * @param {{ document?: Document, window?: Window }} [deps] for tests; read when called, not at import
 */
export function startVisibilityWatch(onChange, deps = {}) {
  if (typeof onChange !== 'function') throw new TypeError('onChange must be a function');
  stopVisibilityWatch();
  const doc = deps.document ?? globalThis.document;
  const win = deps.window ?? globalThis.window;
  let reportedHidden = false;

  const hide = () => {
    reportedHidden = true;
    onChange(true);
  };
  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') {
      hide();
    } else if (reportedHidden) {
      reportedHidden = false;
      onChange(false);
    }
  };

  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('pagehide', hide);
  active = { doc, win, onVisibility, hide };
}

/** Removes both listeners. Safe to call at any time and more than once. */
export function stopVisibilityWatch() {
  if (active === null) return;
  const { doc, win, onVisibility, hide } = active;
  active = null;
  doc.removeEventListener('visibilitychange', onVisibility);
  win.removeEventListener('pagehide', hide);
}
