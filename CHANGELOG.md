# Changelog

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
