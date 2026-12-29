# Changelog

## 1.2.0 — 2026-12-29

### Added
- Controls panel in the badge: toggles for every option, delay fields, a reset button and the total links bypassed. Settings are saved in `wi-bypass-config`.
- `blockDetections` option. It drops `c_adblocker_detected`, `c_monocle`, `c_env_check`, `c_focus_lost` and `c_bot_detected`, sets `isAdblockEnabled` to false in `s_link_info`, and answers the Stripe adblock check.
- Countdown before the final click, a **Go** button and the `Alt+Shift+G` shortcut to skip the wait.
- `outgoing.work.ink` destination decoder (base64url + XOR token). Nested `duf` and outgoing links resolve too.
- Support for `workink.net`, `workink.me`, `*.workink.click` and `*.work.ink` link hosts.
- Lifetime link counter (`wi-bypass-count`) in the controls panel and badge tooltip.
- WebSocket frames sent as Blob or ArrayBuffer are read as text.
- `Esc` closes the controls panel.

### Changed
- `destinationDelay` now really waits after the destination arrives before the final click. The 1.1.0 retry path skipped the wait.
- The popup blocker lets the real destination link open in a new tab and blocks Monocle / Spur popups and blank popups.
- The paywall style is added at document-start (no flash) and can be toggled live from the controls panel.
- Popup, detection, auto-click and paywall hooks check the config on every call, so panel changes work without a reload.
- The `.cta-btn` auto click runs once per element and only when the button is visible.
- `mergeConfig` treats `off` and `no` as false strings too.
- `duf` decoding handles a raw `+` turned into a space by the query parser.
- `handleClickPage` hides the page right away, clears the body when it is ready, and uses `location.replace`.
- Direct pages redirect at document-start with a real anchor and retry on DOM ready.
- Token confirm accepts nested and flat `s_monetization` payloads.

### Fixed
- The destination retry flow no longer jumps out before `destinationDelay`.
- The badge no longer re-writes the same status text on every countdown tick.
- `work.ink/direct/?duf=...` pages are handled as direct pages instead of link pages.

## 1.1.0 — 2026-12-29

### Added
- Step stats: the badge shows how many social and ad steps were skipped. Turn it off with `showStats: false`.
- Copy button in the badge: copies the decoded destination link.
- Hide badge button and `Alt+Shift+B` shortcut. The choice is saved in localStorage. `showBadge` sets the default.
- Retry logic when the destination arrives before the page is ready or the final button is missing.
- More monetization types: `browserExtension2` and a full offer sequence for unknown types.
- Browser extension check mock (`wk_installed`) so extension steps pass.
- `workink-bypass.test.js` with `node --test` coverage for the pure helpers.
- `wi-bypass-config` localStorage and `window.WORKINK_BYPASS_CONFIG` overrides.

### Changed
- The `duf` decoder accepts reversed base64, plain base64 and URL-safe base64.
- Type detection uses word boundaries, so `readArticles2` no longer hides `readArticles`.
- Clearer debug logs behind `debug: true`.
- Token confirm works for any monetization type that sends a token.

### Fixed
- Clicking the badge no longer hides it by accident. Use the × button or the shortcut.

## 1.0.0 — 2026-12-28

### Added
- First release.
- Skips social steps, ad steps, popups and the paywall modal.
- Decodes the `duf` destination and goes there.
- Status badge in the corner.
