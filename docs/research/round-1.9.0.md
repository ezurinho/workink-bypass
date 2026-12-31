# Round 1.9.0 — 2026-12-31

Work.ink Bypass 1.9.0 round notes. Written by the repo agent from the changelog and the real checks.

## Changes
- Context recency: once a context has 4 tries, its recent results (EMA) blend into the context rate, so a context that starts failing reacts faster.
- New check `memory_health` and action `compact_agent_memory`: checks that stats tries match wins plus losses, contexts are clean, blocked entries are valid and history is well formed, and compacts the memory file while keeping valid data.
- Decision rules: memory compaction runs right after memory repair and before the userscript rebuild.
- The test cache ignores empty or crashed test runs, so the next cycle runs the tests again instead of caching a 0/0 failure.
- `status` and round notes describe the context recency rule.
- README repo agent section describes the new check, action and context recency.
- Tests: new tests for context recency, memory health, the compact action and the empty cache guard.

## Checks
- 21/21 repo checks ok after the round notes, the docs index and the README Files list were synced
- Tests: 102/102 passed
- Note written when 18/21 checks were ok (tests, docs index and the round note were still open); fixed in the next cycles

## Learning
- Learned rate: blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha 0.35). The context weight grows with context confidence up to 0.5 and fades when that context is stale, so a new or stale context leans on the kind rate first. Once a context has 4 tries, its recent results also count more. A failure streak lowers the score by 15% for each failure in a row (capped at 4) until a success resets it. Rates that have not run for 12 hours decay back toward 0.5 with a 3-day half-life.
- Hit rate: 100% (22/22), recent 100% (20/20) over the last 20 outcomes.
- add_ci_workflow: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- fix_files_list: rate 0.857, recent 0.942, confidence 56%, streak 0, win streak 5 (best 5) (5 wins, 0 losses).
- rebuild_userscript: rate 0.800, recent 0.859, confidence 43%, streak 0, win streak 3 (best 3) (3 wins, 0 losses).
- refresh_checksums: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- sync_version: rate 0.667, recent 0.667, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- update_research_index: rate 0.857, recent 0.942, confidence 56%, streak 0, win streak 5 (best 5) (5 wins, 0 losses).
- write_round_notes: rate 0.875, recent 0.962, confidence 60%, streak 0, win streak 6 (best 6) (6 wins, 0 losses).
- Blocked: none.

## Agent
```text
agent: nothing to do · hit rate 100% (22/22) · 0 blocked
```

Before this cycle: 22 wins in 22 tries (100%), 0 blocked, 31 recorded cycle(s).
