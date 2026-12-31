# Round 1.11.0 — 2026-12-31

Work.ink Bypass 1.11.0 round notes. Written by the repo agent from the changelog and the real checks.

## Changes
- New check `license_file` and action `fix_license`: verifies LICENSE is MIT with an ezurinho copyright line and restores the standard MIT license file when it is missing or broken.
- Win streak momentum: an action with 4 or more wins in a row gets a small score bonus (5% per extra win, capped at 15%). The bonus fades with age and a failure resets it.
- Decision rules: license repair runs after README truth and before the CI workflow check.
- `write_round_notes` and the README Repo agent section describe the win streak momentum and the license check.
- Tests: new tests for win streak momentum and the license check.

## Checks
- 23/23 repo checks ok after the round notes, the docs index and the README Files list were synced
- Tests: 107/107 passed
- Note written when 20/23 checks were ok (tests, docs index and the round note were still open); fixed in the next cycles

## Learning
- Learned rate: blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha 0.35). The context weight grows with context confidence up to 0.5 and fades when that context is stale, so a new or stale context leans on the kind rate first. Once a context has 4 tries, its recent results also count more. A failure streak lowers the score by 15% for each failure in a row (capped at 4) until a success resets it, and that caution fades on the same clock as the rate decay. A win streak of 4 or more adds a small momentum bonus (5% per extra win, capped at 15%) that fades with age and resets on a failure. Rates that have not run for 12 hours decay back toward 0.5 with a 3-day half-life. After each action the agent verifies the matching real check and records a win only when that check passes.
- Hit rate: 100% (28/28), recent 100% (20/20) over the last 20 outcomes.
- add_ci_workflow: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- fix_files_list: rate 0.889, recent 0.976, confidence 64%, streak 0, win streak 7 (best 7) (7 wins, 0 losses).
- rebuild_userscript: rate 0.800, recent 0.859, confidence 43%, streak 0, win streak 3 (best 3) (3 wins, 0 losses).
- refresh_checksums: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- sync_version: rate 0.667, recent 0.667, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- update_research_index: rate 0.889, recent 0.976, confidence 64%, streak 0, win streak 7 (best 7) (7 wins, 0 losses).
- write_round_notes: rate 0.900, recent 0.984, confidence 67%, streak 0, win streak 8 (best 8) (8 wins, 0 losses).
- Blocked: none.

## Agent
```text
agent: nothing to do · hit rate 100% (28/28) · 0 blocked
```

Before this cycle: 28 wins in 28 tries (100%), 0 blocked, 40 recorded cycle(s).
