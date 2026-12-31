# Work.ink Bypass

A userscript that skips the ad steps on work.ink and sends you straight to the destination.

Current version: 1.12.0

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
- **Skips the ad steps** — read articles, browser extension, Opera GX, Norton, external articles, PDF editor, Better Deals and more. Unknown offer types get the full offer sequence.
- **Blocks checks** — drops adblock, proxy, focus and bot packets (`c_adblocker_detected`, `c_monocle`, `c_env_check`, `c_focus_lost`, `c_bot_detected`). It sets `isAdblockEnabled` to false in the link info and returns a clean answer to the Stripe adblock check.
- **Countdown and Go** — after the destination arrives, the badge shows a short countdown. Click **Go** (or press `Alt+Shift+G`) to skip the wait. `destinationDelay` sets the wait time.
- **Controls panel** — click the sliders button in the badge to change options and delays right on the page. Changes are saved in localStorage. **Reset** puts everything back to the defaults.
- **Repo agent line** — the top of the controls panel has a light card with the repo agent report: last action, hit rate and blocked count. It runs a small local check on the saved settings, fixes broken values and learns from every result.
- **Step stats** — the badge shows how many steps were skipped (social and ads). Turn it off with `showStats: false`.
- **Copy destination** — the badge has a **Copy** button that copies the decoded final link.
- **Hide badge** — click **×** on the badge or press `Alt+Shift+B`. The choice is saved in localStorage. Press `Alt+Shift+B` again to show it.
- **Retries** — if the destination arrives before the page is ready, or the final button is not there yet, the script waits and tries again a few times, then goes straight to the link.
- **Blocks popups** — `workink.click`, `pass.work.ink` and Monocle tabs never open. The real destination link is still allowed in a new tab.
- **Hides the paywall / sign in modal** — it stops covering the page. Ad boxes are hidden too.
- **Clicks the final button** — "Proceed to destination" gets clicked for you.
- **Decodes the destination** — work.ink hides the real link in a `duf` param (reversed base64) or in an `outgoing.work.ink` token. The script decodes both, even when they are nested.
- **Status badge** — a small pill in the corner shows what is happening.
- **Debug logs** — set `debug: true` to see every WebSocket packet and step in the console.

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

The script wraps `window.WebSocket` at `document-start`, so it sees every packet the page gets and every packet it sends.
Outgoing check packets are dropped before they reach the server. Incoming link info gets `isAdblockEnabled` set to false.
When the captcha passes, it builds a step list from `CONFIG` and the link info: social steps first, then ad steps, each with a small delay.
When the destination arrives, it resolves `outgoing.work.ink` and `duf`, waits `destinationDelay`, then clicks the final button if it is there. If the page is not ready or the button is missing, it retries with small delays and then goes to the link directly.

The captcha is **not** faked. The page solves it normally (Cloudflare Turnstile / reCAPTCHA). The script only skips the steps after it.

## Settings

Open the script in your userscript manager and edit `CONFIG` at the top, or use the controls panel in the badge:

```js
const CONFIG = {
  skipSocials: true,          // auto-complete the "follow / join" steps
  skipMonetization: true,     // auto-complete the ad / task steps
  blockPopups: true,          // block workink.click and pass.work.ink tabs
  blockDetections: true,      // block adblock, proxy, focus and bot checks
  hidePaywall: true,          // hide the work.ink paywall modal
  autoClick: true,            // click the final "Proceed to destination" button
  showBadge: true,            // show the status pill by default
  showStats: true,            // show the skipped step count in the badge
  socialDelay: 1200,          // ms between social steps
  monetizationDelay: 400,     // ms between monetization steps
  destinationDelay: 20000,    // ms to wait after the destination arrives before the final click
  destinationRetries: 4,      // retries when the page is not ready or the final button is missing
  destinationRetryDelay: 800, // ms between destination retries
  debug: false,               // log WebSocket packets and steps to the console
};
```

You can also override settings without editing the script:

- Before the page loads: `window.WORKINK_BYPASS_CONFIG = { debug: true }`
- Or in localStorage: `localStorage.setItem('wi-bypass-config', '{"debug":true}')`
- Or use the controls panel in the badge (it writes `wi-bypass-config` for you).

Storage keys:

- `wi-bypass-config` — saved settings from the controls panel.
- `wi-bypass-badge-hidden` — badge visibility choice (`0` = shown, `1` = hidden).
- `wi-bypass-count` — how many links you bypassed in total. It shows in the controls panel and the badge tooltip.
- `wi-bypass-errors` — the last 10 script errors (time, scope, message). The repo agent trims it.
- `wi-bypass-agent-memory` — the browser copy of the repo agent memory (same schema as `.agent/memory.json`).

Shortcuts:

- `Alt+Shift+B` — show or hide the badge.
- `Alt+Shift+G` — go to the destination now (skip the wait).
- `Esc` — close the controls panel.

`showBadge` sets the default when nothing is saved.
Turn `debug: true` and open the browser console if something does not work.

## Tests

The script exposes its pure helpers for Node. Run the tests with:

```bash
node --test
```

Build the userscript agent block and the checksum file with `npm run build`. Check syntax, build freshness and tests in one step with `npm run check`. GitHub Actions runs `npm run check` on every push and pull request (`.github/workflows/check.yml`).

The test file is `workink-bypass.test.js`. It covers the `duf` and `outgoing.work.ink` decoders, host detection, type detection, the step list builder, monetization events, config merge, stats, badge visibility, popup rules, packet filters, token confirm, frame text reading, destination wait and countdown helpers, plus the repo agent loop, context-aware and recency-weighted learning, confidence-weighted context blending, context recency, context age weight, time-decayed rates, failure streaks, compounding streak penalty, fading failure caution, win streak momentum, win streaks, streak caution scores, recent hit rate, blocked error detail, cooldown, exploration, confidence, post-action verification, cycle recording, the test cache, package manifest, license file check, memory health, memory context age, trend and last failure reporting, context pruning, userscript header and panel checks, CI workflow, English check, round notes, the research docs index, the README Files list, the README agent actions list, the README agent section sync, memory, dry run, browser fixes and the real CLI cycle.

## Repo agent

This repo has its own small agent. No LLM and no chat: it runs a fixed loop with rules and a memory file.

1. **OBSERVE** — reads real repo signals: version strings, package manifest, license, build freshness, syntax, checksums, `node --test` results, docs, round notes, the research docs index, the README Files list, the README agent actions list, the README agent section, userscript header and panel line, CI workflow, memory health, memory context age and deps. Syntax checks run in process and the test result is cached by a file fingerprint, so repeat cycles are fast; empty test runs are not cached and run again next cycle.
2. **DECIDE** — turns failed checks into ranked actions. Each action scores `base * (0.25 + 0.75 * rate)`. The learned rate blends the kind rate, the context rate and a recency-weighted rate that reacts faster to new results. The context weight grows with context confidence and fades when that context has not run for a while, so a new or stale context leans on the kind rate first. Once a context has 4 tries, its recent results also count more. A failure streak lowers the score by 15% for each failure in a row (capped at 4) until a success resets it, and that caution fades with age on the same clock as the rate decay. A win streak of 4 or more adds a small momentum bonus (5% per extra win, capped at 15%) that fades with age and resets on a failure. Rates that have not run for a while decay back toward 0.5, so old results lose weight. When the top action is blocked or cooling down, the next best action is explored.
3. **ACT** — runs the best safe action: sync versions, rebuild the userscript, refresh checksums, fix docs, fix README truth, repair package.json, restore the license, fix the userscript header, write round notes, add the CI check workflow, update the research docs index, document agent actions in README, sync the README Files list, sync the README Repo agent section, repair memory, compact memory or prune stale memory contexts. After a successful action the agent verifies the matching real check and only records a win when that check passes. A dry run and blocked actions are skipped.
4. **LEARN** — saves every outcome in `.agent/memory.json`. A win raises the action rate. A failure streak and a win streak are tracked per action and context and reset on the opposite result. An action that fails twice for the same context is blocked with its last error and cooled down for 30 minutes (doubling up to 24 hours) before a retry. If an action says ok but its check still fails, the cycle records a loss with the check detail. Contexts that have not run for 90 days and their old history entries are pruned by `prune_agent_memory`. `status` shows the recent hit rate over the last 20 outcomes, win streaks (current and best), confidence, context weight, trend and last failure per action and context. A memory health check keeps stats, contexts, blocked entries and history consistent.

### Actions

- `sync_version` — sync version strings to package.json.
- `rebuild_userscript` — rebuild the userscript agent core and checksums.
- `refresh_checksums` — refresh SHA256SUMS.txt.
- `fix_docs` — fix README and CHANGELOG docs.
- `fix_readme_truth` — sync README hosts, keys, shortcuts and defaults with code.
- `fix_package_manifest` — repair package.json fields and scripts.
- `fix_license` — restore the MIT LICENSE file.
- `fix_userscript_header` — fix userscript header metadata, update URLs and match rules.
- `write_round_notes` — write round notes for this version.
- `add_ci_workflow` — add the CI check workflow.
- `update_research_index` — update the research docs index.
- `fix_agent_docs` — document every agent action in README.
- `fix_files_list` — sync the README Files list.
- `sync_agent_section` — sync the README Repo agent section with the CLI text.
- `repair_agent_memory` — repair the agent memory file.
- `compact_agent_memory` — compact agent memory and fix counts.
- `prune_agent_memory` — prune memory contexts older than 90 days.

```bash
node tools/agent-cli.mjs run             # one cycle: observe, decide, act, learn
node tools/agent-cli.mjs run --dry-run   # show the decision, change nothing
node tools/agent-cli.mjs run --json      # machine-readable report
node tools/agent-cli.mjs status          # hit rate, confidence, win streaks, contexts, blocked list
node tools/agent-cli.mjs reset-memory    # archive memory and start fresh
```

Memory file: `.agent/memory.json`. The userscript keeps its own copy of the same schema in localStorage (`wi-bypass-agent-memory`) for the settings panel line and exposes `window.WorkinkBypassAgent` in the page.

Report line (same format everywhere):

```text
agent: Sync version strings · hit rate 100% (1/1) · 0 blocked
```

## Files

- `workink-bypass.user.js` — the userscript (includes the built agent core).
- `workink-bypass.test.js` — Node tests for the helpers, the agent and the CLI.
- `src/agent.js` — pure repo agent core (OBSERVE, DECIDE, ACT, LEARN).
- `tools/agent-cli.mjs` — Node CLI for the repo agent.
- `tools/build.mjs` — builds the agent block in the userscript and `SHA256SUMS.txt`.
- `.github/workflows/check.yml` — runs `npm run check` on push and pull requests.
- `.agent/memory.json` — repo agent memory.
- `docs/research/README.md` — index of round notes.
- `docs/research/round-1.12.0.md` — round notes for this version, written by the repo agent.
- `package.json` — version, scripts and build metadata.
- `SHA256SUMS.txt` — checksum of `workink-bypass.user.js`.
- `CHANGELOG.md` — release notes.
- `LICENSE` — MIT.

## Notes

- Works on Chrome, Brave, Edge and Opera (any Chromium browser with a userscript manager).
- The script runs on `work.ink`, `*.work.ink`, `workink.click`, `*.workink.click`, `workink.net`, `*.workink.net`, `workink.me`, `*.workink.me` and `/direct/?*` pages.
- work.ink changes its site from time to time. If a step stops working, open an issue with the console output (`debug: true`).
- This is for personal use. Respect the sites you visit and their terms.
