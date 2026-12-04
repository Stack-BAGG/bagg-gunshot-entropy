// FooterView: the release checksum (US4.1, AC4.1.1 to AC4.1.3). The page never computes it. A
// release build replaces the text; a development build shows "not set".

export const CHECKSUM_UNSET = 'not set';

/** @param {{ doc?: Document }} [deps] */
export function createFooterView({ doc = globalThis.document } = {}) {
  const element = doc.getElementById('release-checksum');
  if (element && element.textContent.trim() === '') element.textContent = CHECKSUM_UNSET;
  return { text: () => element?.textContent ?? CHECKSUM_UNSET };
}
