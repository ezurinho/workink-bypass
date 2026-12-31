# Round 1.10.0 — 2026-12-31

Work.ink Bypass 1.10.0 round notes. Written by the repo agent from the changelog and the real checks.

## Changes
- New check `docs_agent_section` and action `sync_agent_section`: the README Repo agent section must match the CLI section text, and the agent rewrites the section when it drifts.
- Failure caution now fades with age: the failure streak penalty decays on the same 12-hour delay and 3-day half-life as the rate, so an old failure stops dragging the score forever while a fresh one still counts.
- Post-action verification: after an action reports ok, the agent checks the matching real repo check again and records a loss if that check still fails.
- Decision rules: the README agent section sync runs after the README Files list as low-priority housekeeping.
- `write_round_notes` and the README Repo agent section describe the new check, action, fading caution and post-action verification.
- Tests: new tests for fading failure caution, post-action verification and the README agent section sync.

## Checks
- 22/22 repo checks ok after the round notes, the docs index and the README Files list were synced
- Tests: 105/105 passed
- Note written when 19/22 checks were ok (tests, docs index and the round note were still open); fixed in the next cycles

## Learning
- Learned rate: blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha 0.35). The context weight grows with context confidence up to 0.5 and fades when that context is stale, so a new or stale context leans on the kind rate first. Once a context has 4 tries, its recent results also count more. A failure streak lowers the score by 15% for each failure in a row (capped at 4) until a success resets it, and that caution fades on the same clock as the rate decay. Rates that have not run for 12 hours decay back toward 0.5 with a 3-day half-life. After each action the agent verifies the matching real check and records a win only when that check passes.
- Hit rate: 100% (25/25), recent 100% (20/20) over the last 20 outcomes.
- add_ci_workflow: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- fix_files_list: rate 0.875, recent 0.962, confidence 60%, streak 0, win streak 6 (best 6) (6 wins, 0 losses).
- rebuild_userscript: rate 0.800, recent 0.859, confidence 43%, streak 0, win streak 3 (best 3) (3 wins, 0 losses).
- refresh_checksums: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- sync_version: rate 0.667, recent 0.667, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- update_research_index: rate 0.875, recent 0.962, confidence 60%, streak 0, win streak 6 (best 6) (6 wins, 0 losses).
- write_round_notes: rate 0.889, recent 0.976, confidence 64%, streak 0, win streak 7 (best 7) (7 wins, 0 losses).
- Blocked: none.

## Agent
```text
agent: nothing to do · hit rate 100% (25/25) · 0 blocked
```

Before this cycle: 25 wins in 25 tries (100%), 0 blocked, 36 recorded cycle(s).
