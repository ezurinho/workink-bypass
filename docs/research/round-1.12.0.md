# Round 1.12.0 — 2026-12-31

Work.ink Bypass 1.12.0 round notes. Written by the repo agent from the changelog and the real checks.

## Changes
- New check `memory_context_age` and action `prune_agent_memory`: flags memory contexts that have not run for 90 days, drops them and their old history entries, and verifies the memory file after pruning.
- Status reporting: `status` and round notes show the trend per action and context (up, down or flat), `status` shows the last failure detail per action, and `run` shows the win streak momentum when it applies.
- Decision rules: memory context pruning runs after memory health compaction and before the userscript rebuild.
- `write_round_notes` and the README Repo agent section describe context pruning, trend and last failure reporting.
- Tests: new tests for stale memory contexts, status trend and last failure, and the prune action.

## Checks
- 24/24 repo checks ok after the round notes, the docs index and the README Files list were synced
- Tests: 110/110 passed
- Note written when 21/24 checks were ok (tests, docs index and the round note were still open); fixed in the next cycles

## Learning
- Learned rate: blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha 0.35). The context weight grows with context confidence up to 0.5 and fades when that context is stale, so a new or stale context leans on the kind rate first. Once a context has 4 tries, its recent results also count more. A failure streak lowers the score by 15% for each failure in a row (capped at 4) until a success resets it, and that caution fades on the same clock as the rate decay. A win streak of 4 or more adds a small momentum bonus (5% per extra win, capped at 15%) that fades with age and resets on a failure. Rates that have not run for 12 hours decay back toward 0.5 with a 3-day half-life. Contexts that have not run for 90 days and their old history entries are pruned by `prune_agent_memory`. After each action the agent verifies the matching real check and records a win only when that check passes.
- Hit rate: 100% (31/31), recent 100% (20/20) over the last 20 outcomes.
- add_ci_workflow: rate 0.667, recent 0.675, trend flat, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- fix_files_list: rate 0.900, recent 0.984, trend up, confidence 67%, streak 0, win streak 8 (best 8) (8 wins, 0 losses).
- rebuild_userscript: rate 0.800, recent 0.859, trend up, confidence 43%, streak 0, win streak 3 (best 3) (3 wins, 0 losses).
- refresh_checksums: rate 0.667, recent 0.675, trend flat, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- sync_version: rate 0.667, recent 0.667, trend flat, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- update_research_index: rate 0.900, recent 0.984, trend up, confidence 67%, streak 0, win streak 8 (best 8) (8 wins, 0 losses).
- write_round_notes: rate 0.909, recent 0.990, trend up, confidence 69%, streak 0, win streak 9 (best 9) (9 wins, 0 losses).
- Blocked: none.

## Agent
```text
agent: nothing to do · hit rate 100% (31/31) · 0 blocked
```

Before this cycle: 31 wins in 31 tries (100%), 0 blocked, 45 recorded cycle(s).
