# Changelog

## 1.12.0 — 2026-12-31

### Added
- New check `memory_context_age` and action `prune_agent_memory`: flags memory contexts that have not run for 90 days, drops them and their old history entries, and verifies the memory file after pruning.
- Status reporting: `status` and round notes show the trend per action and context (up, down or flat), `status` shows the last failure detail per action, and `run` shows the win streak momentum when it applies.

### Changed
- Decision rules: memory context pruning runs after memory health compaction and before the userscript rebuild.
- `write_round_notes` and the README Repo agent section describe context pruning, trend and last failure reporting.
- Tests: new tests for stale memory contexts, status trend and last failure, and the prune action.

## 1.11.0 — 2026-12-31

### Added
- New check `license_file` and action `fix_license`: verifies LICENSE is MIT with an ezurinho copyright line and restores the standard MIT license file when it is missing or broken.
- Win streak momentum: an action with 4 or more wins in a row gets a small score bonus (5% per extra win, capped at 15%). The bonus fades with age and a failure resets it.

### Changed
- Decision rules: license repair runs after README truth and before the CI workflow check.
- `write_round_notes` and the README Repo agent section describe the win streak momentum and the license check.
- Tests: new tests for win streak momentum and the license check.

## 1.10.0 — 2026-12-31

### Added
- New check `docs_agent_section` and action `sync_agent_section`: the README Repo agent section must match the CLI section text, and the agent rewrites the section when it drifts.
- Failure caution now fades with age: the failure streak penalty decays on the same 12-hour delay and 3-day half-life as the rate, so an old failure stops dragging the score forever while a fresh one still counts.
- Post-action verification: after an action reports ok, the agent checks the matching real repo check again and records a loss if that check still fails.

### Changed
- Decision rules: the README agent section sync runs after the README Files list as low-priority housekeeping.
- `write_round_notes` and the README Repo agent section describe the new check, action, fading caution and post-action verification.
- Tests: new tests for fading failure caution, post-action verification and the README agent section sync.

## 1.9.0 — 2026-12-31

### Added
- Context recency: once a context has 4 tries, its recent results (EMA) blend into the context rate, so a context that starts failing reacts faster.
- New check `memory_health` and action `compact_agent_memory`: checks that stats tries match wins plus losses, contexts are clean, blocked entries are valid and history is well formed, and compacts the memory file while keeping valid data.

### Changed
- Decision rules: memory compaction runs right after memory repair and before the userscript rebuild.
- The test cache ignores empty or crashed test runs, so the next cycle runs the tests again instead of caching a 0/0 failure.
- `status` and round notes describe the context recency rule.
- README repo agent section describes the new check, action and context recency.
- Tests: new tests for context recency, memory health and the compact action.

## 1.8.0 — 2026-12-31

### Added
- New check `package_manifest` and action `fix_package_manifest`: verifies package.json name, version, license, author, repository, engines, scripts and key files, and repairs missing or wrong fields while keeping extra keys.
- Context weight now fades with context age: a context that has not run for a while loses its weight, so the action kind rate leads again until fresh outcomes arrive.
- Failure streak penalty now compounds: each failure in a row lowers the score by 15%, capped at 4 failures, and a success resets it.
- `status` shows the context weight for each action context.

### Changed
- Decision rules: package.json repair runs after docs and before README truth.
- README repo agent section describes the new check, action, context age weight and compounding streak penalty.
- Tests: new tests for context age weight, compounding streak penalty and the package manifest action.

## 1.7.0 — 2026-12-30

### Added
- Confidence-weighted context blending: the context rate weight now grows with context tries (up to 0.5), so a new context leans on the action kind rate first and a proven context gets more say.
- Win streaks in the agent summary, `status` and round notes: the current and best win streak per action and context, computed from history and reset by a failure.
- New check `docs_agent_actions` and action `fix_agent_docs`: the README Repo agent section must list every agent action with a short description, and the agent writes or repairs that list when actions change.

### Changed
- Decision rules: the README agent actions list is housekeeping after round notes and the docs index, and before the README Files list.
- README repo agent section describes the new learning, the README actions list and the win streaks.
- Tests: new tests for confidence-weighted context blending, win streaks and the README agent actions list.

## 1.6.0 — 2026-12-30

### Added
- Time-aware learning: an action rate that has not run for 12 hours decays back toward 0.5 with a 3-day half-life, so old results lose weight and fresh outcomes win. Ranked candidates carry a `stale` flag.
- New check `ci_workflow` and action `add_ci_workflow`: the agent adds `.github/workflows/check.yml` (runs `npm run check` on push and pull requests) and leaves custom workflows for a human.
- New check `panel_agent_line`: verifies the userscript settings panel still has the agent line, the light card style and the `WorkinkBypassAgentRuntime` export.
- The English check now also covers `docs/research/README.md` and every round note.

### Changed
- Decision rules: the CI workflow action runs before round notes; the README Files list now also tracks the CI workflow file.
- Round notes written by the agent describe the time-decay rule; `run` shows `, stale` on a decayed choice.
- README repo agent section describes the new checks, action and time-aware learning.
- Tests: new tests for time decay, stale ranking, the CI workflow action, the panel line check and the wider English check.

## 1.5.0 — 2026-12-30

### Added
- Repo agent learning upgrade: a failure streak now lowers an action score by 15% until a success resets it, so a healthy action runs first after one failure.
- Recent hit rate over the last 20 outcomes in `status` and in round notes.
- Blocked actions now keep the last error detail, shown in `status` and in round notes.
- New check `docs_index` and action `update_research_index`: the agent writes and keeps `docs/research/README.md` with a link for every round note.
- New check `docs_files_list` and action `fix_files_list`: the agent checks the README Files section against the real repo files and syncs it.
- Round notes written by the agent now include a `## Learning` section with the current rates, streaks, confidence and blocks.

### Changed
- Decision rules: the docs index and the README Files list are low-priority housekeeping actions that run after round notes, so the agent never sits idle.
- `status` shows the recent hit rate and the failure detail of blocked actions.
- README repo agent section describes the new checks, actions and learning.
- Tests: new tests for the streak caution score, recent hit rate, blocked error detail, the research docs index, the README Files list and the extended real CLI cycle.

## 1.4.0 — 2026-12-29

### Added
- Repo agent learning upgrade: context-aware success rates, a recency-weighted rate that reacts faster, a failure streak counter that resets on success, and a cooldown before a blocked action is retried.
- Cooldown: a blocked action waits 30 minutes before a retry. Each extra failure doubles the wait, up to 24 hours. A success clears the block.
- Exploration: when the top action is blocked or cooling down, the agent picks the next best action and marks it as explored.
- Per-action confidence, recent rate, streak and per-context stats in `status`.
- Every cycle is recorded in memory (`cycles` and `last_observation`) even when there is nothing to fix.
- New checks: userscript header (metadata, update URLs and match rules), test file syntax and round notes.
- New actions: `fix_userscript_header` and `write_round_notes`. The second writes `docs/research/round-<version>.md` from the changelog and the real checks.
- Faster observation: in-process syntax checks and a cached `node --test` result keyed by a file fingerprint saved in memory.
- Round notes for 1.4.0 in `docs/research/round-1.4.0.md`.

### Changed
- Decision rules: memory repair has higher priority; round notes are a low-priority housekeeping action so the agent never sits idle.
- `normalizeMemory` repairs the new fields and rebuilds context stats from old history.
- README repo agent section describes the new learning, checks and actions.
- Tests: new tests for context rates, recency weighting, streaks, cooldown, exploration, confidence, cycle recording, the test cache, userscript header repair and round notes.

## 1.3.0 — 2026-12-29

### Added
- Repo agent: a small autonomous agent with no LLM and no chat. It runs the same loop in every ezurinho repo: OBSERVE, DECIDE, ACT, LEARN. Core in `src/agent.js`, CLI in `tools/agent-cli.mjs`.
- Agent memory in `.agent/memory.json`. Every action outcome is saved, wins raise the action rate, and an action that fails twice for the same context is blocked and skipped until a success clears it.
- Agent checks: version consistency, build freshness, syntax, checksums, tests, README docs, README truth, English check and memory file.
- Agent actions: sync version strings, rebuild the userscript agent core, refresh `SHA256SUMS.txt`, fix docs, fix README truth and repair memory.
- CLI commands: `node tools/agent-cli.mjs run [--dry-run] [--json]`, `status [--json]` and `reset-memory`.
- Light card at the top of the controls panel with the agent line: last decision, hit rate and blocked count. The userscript keeps its own agent memory in `wi-bypass-agent-memory`.
- Error log in `wi-bypass-errors` (last 10 errors) so the panel agent can trim it and show it in its observation.
- `window.WorkinkBypassAgent` (core) and `window.WorkinkBypassAgentRuntime` (browser agent instance) on link pages.
- `package.json`, `tools/build.mjs` and `SHA256SUMS.txt`. `npm run build` updates the embedded agent core and the checksum, `npm run check` verifies syntax, build and tests.
- 21 new tests for the agent loop, scoring, learning, blocks, memory, dry run, browser fixes and the real CLI cycle.

### Changed
- The userscript has a `SCRIPT_VERSION` constant, checked against `@version`, `package.json`, README and CHANGELOG by the repo agent.
- README has a new "Repo agent" section and lists the new storage keys and files.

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
