# Manual QA checklist

Run this by hand before every release, on the commit that will be tagged. CI cannot test a phone, a real microphone or a screen reader, so these checks are done by a person and are not part of the automated gates. Nothing here replaces the three required checks (`network-scan`, `crypto-tests`, `lint-and-bundle`).

## How to run it

- Browsers (the latest two versions of each): **iOS Safari**, **Android Chrome**, **desktop Chrome**, **desktop Firefox**.
- Reference phone: one real phone, named in the record below, used for the timing and legibility items.
- Test against the hosted preview (`npx wrangler dev`, or the deployed site) and against the offline file from the release build. Use a throwaway phrase; never put funds on a phrase made during QA.
- Mark each cell `pass`, `fail` or `n/a` and note the browser versions. Any `fail` blocks the release.

## Record

| Field | Value |
|---|---|
| Commit or tag | |
| Date | |
| Tester | |
| Reference phone and OS | |
| iOS Safari version | |
| Android Chrome version | |
| Desktop Chrome version | |
| Desktop Firefox version | |

## Checklist

| # | Item | iOS Safari | Android Chrome | Desktop Chrome | Desktop Firefox |
|---|---|---|---|---|---|
| 1 | Real microphone ceremony: Enable microphone, grant permission, the page shows "Microphone on", the live meter moves, a real gunshot or loud clap counts one shot, the result appears after 12 shots, and the browser's recording indicator turns off at the result | | | | |
| 2 | Microphone stops: after the result and after Start over the browser's recording indicator is off and Enable microphone is offered again | | | | |
| 3 | Echo cancellation, noise suppression and auto gain: if the browser ignored the settings, the warning chip is shown (iOS Safari sometimes ignores them) | | | | |
| 4 | Tap Test mode: choose Tap Test, the slider range and default change, a hand clap counts one shot, and one clap never counts twice | | | | |
| 5 | 24-word choice: choose 24 words, the page asks for 24 shots, the result shows 24 words | | | | |
| 6 | Simulate Shot ceremony (no microphone): 12 shots, every shot marked SIMULATED, the audit panel says all shots were simulated | | | | |
| 7 | Dice tumble: the five dice tumble on every shot and show their values at once; with the system "reduce motion" setting on, no tumble plays and the values still appear | | | | |
| 8 | 24-word grid on a 320 px wide phone (or the browser's 320 px device mode): two columns, no word is cut off, no horizontal scrolling | | | | |
| 9 | Pause and re-blur: reveal the phrase, then switch tab or lock the phone; on return the phrase is blurred again and the ceremony is paused or resumable as designed | | | | |
| 10 | Back-forward cache: finish a ceremony, leave the page by following a link, press Back; the page does not show the old phrase, address or QR, and is back at Setup | | | | |
| 11 | Keyboard only (desktop): Tab reaches every control in a sensible order with a visible focus ring; Enter and Space work on buttons, the radio groups and the audit summary; no keyboard trap | | | | |
| 12 | Screen reader (VoiceOver on iOS Safari, TalkBack on Android Chrome, one on desktop): shot count, state changes, the warning banner and the result are announced; the blurred phrase is not read until revealed | | | | |
| 13 | Network tab: open the developer tools (remote debugging for the phones), reload, run a whole ceremony: **0 requests** other than loading the page, its script and its stylesheet; nothing is stored (no cookies, no local or session storage, no IndexedDB) | | | | |
| 14 | Warning banner: the camera/bounty-demo warning is visible on the result card at every width | | | | |
| 15 | Legibility on the reference phone: body text is at least 18 px and readable at arm's length and filmed over the shoulder; primary text and the dice meet 7:1 contrast (measured with the browser's tools); nothing is shown by colour alone | | | | |
| 16 | Latency on the reference phone: from a shot (tap or real) to the dice showing is under 100 ms of the app's own processing (use the browser's Performance panel or remote debugging) | | | | |
| 17 | Derivation time on the reference phone: from the last shot to the address showing is under 1 second | | | | |
| 18 | Offline file: open `bagg-gunshot-entropy-offline.html` from the release build (`file://`, and again from `localhost` if the microphone is refused on `file://`); a Simulate Shot ceremony works and the page makes 0 requests | | | | |
| 19 | Footer checksum: the hosted page's footer "Offline build sha256" equals the checksum in the release's `bagg-gunshot-entropy-offline.html.sha256` (compare character by character, or with `sha256sum -c`) | | | | |

## After the run

- File any `fail` as an issue with the browser, version and steps; fix it and run the failed rows again on the new commit before tagging.
- Keep the filled-in record with the pull request or release notes.
