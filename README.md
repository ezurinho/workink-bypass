# Work.ink Bypass

A userscript that skips the ad steps on work.ink and sends you straight to the destination.

No popups. No "read this article". No "install this extension". You open the link, the script does the rest.

## Install

1. Install a userscript manager:
   - [Tampermonkey](https://www.tampermonkey.net/) (Chrome, Brave, Edge, Opera)
   - [Violentmonkey](https://violentmonkey.github.io/) (Chrome, Brave, Edge, Firefox)
2. Open the raw script:
   `https://raw.githubusercontent.com/ezurinho/workink-bypass/main/workink-bypass.user.js`
3. Your manager asks to install it. Click **Install**.
4. Open any work.ink link. That's it.

Updates come from this repo automatically (`@updateURL`).

## What it does

- **Skips the social steps** — follows / joins are marked as done.
- **Skips the ad steps** — read articles, browser extension, Opera GX, Norton, PDF editor, Better Deals and more.
- **Blocks popups** — `workink.click` and `pass.work.ink` tabs never open.
- **Hides the paywall / sign in modal** — it stops covering the page.
- **Clicks the final button** — "Proceed to destination" gets clicked for you.
- **Decodes the destination** — work.ink hides the real link in a `duf` param (reversed base64). The script decodes it and goes there.
- **Status badge** — a small pill in the corner shows what is happening. Click it to hide it.

## How it works

work.ink talks to its server over a WebSocket (`wss://work.ink/_api/v2/ws`) with JSON packets:

| Packet | Direction | Meaning |
| --- | --- | --- |
| `c_announce` | client → server | "I want this link" |
| `s_link_info` | server → client | socials + monetization script |
| `s_start_recaptcha_check` | server → client | solve the captcha |
| `s_recaptcha_okay` | server → client | captcha passed |
| `c_social_started` | client → server | a social step is done |
| `c_monetization` | client → server | an ad step is done |
| `s_monetization` | server → client | token for the browser extension step |
| `s_link_destination` | server → client | the final URL (maybe with `duf`) |

The script wraps `window.WebSocket` at `document-start`, so it sees every packet the page gets.
When the captcha passes, it sends the social and monetization events itself instead of waiting for you to click through the ads.
When the destination arrives, it decodes `duf` and navigates.

The captcha is **not** faked. The page solves it normally (Cloudflare Turnstile / reCAPTCHA). The script only skips the steps after it.

## Settings

Open the script in your userscript manager and edit `CONFIG` at the top:

```js
const CONFIG = {
  skipSocials: true,        // auto-complete the "follow / join" steps
  skipMonetization: true,   // auto-complete the ad / task steps
  blockPopups: true,        // block workink.click and pass.work.ink tabs
  hidePaywall: true,        // hide the work.ink paywall modal
  autoClick: true,          // click the final "Proceed to destination" button
  showBadge: true,          // small status pill in the corner
  socialDelay: 1200,        // ms between social steps
  monetizationDelay: 400,   // ms between monetization steps
  destinationDelay: 20000,  // ms to wait before clicking "Proceed to destination"
  debug: false,             // log every WebSocket packet to the console
};
```

Turn `debug: true` and open the browser console if something does not work.

## Files

- `workink-bypass.user.js` — the userscript.
- `LICENSE` — MIT.

## Notes

- Works on Chrome, Brave, Edge and Opera (any Chromium browser with a userscript manager).
- The script runs only on `work.ink`, `*.work.ink`, `workink.click` and `/direct/?*` pages.
- work.ink changes its site from time to time. If a step stops working, open an issue with the console output (`debug: true`).
- This is for personal use. Respect the sites you visit and their terms.
