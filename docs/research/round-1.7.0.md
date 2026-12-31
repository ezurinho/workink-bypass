# Round 1.7.0 — 2026-12-31

Work.ink Bypass 1.7.0 round notes. Written by the repo agent from the changelog and the real checks.

## Changes
- Confidence-weighted context blending: the context rate weight now grows with context tries (up to 0.5), so a new context leans on the action kind rate first and a proven context gets more say.
- Win streaks in the agent summary, `status` and round notes: the current and best win streak per action and context, computed from history and reset by a failure.
- New check `docs_agent_actions` and action `fix_agent_docs`: the README Repo agent section must list every agent action with a short description, and the agent writes or repairs that list when actions change.
- Decision rules: the README agent actions list is housekeeping after round notes and the docs index, and before the README Files list.
- README repo agent section describes the new learning, the README actions list and the win streaks.
- Tests: new tests for confidence-weighted context blending, win streaks and the README agent actions list.

## Checks
- 19/19 repo checks ok after the round notes, the docs index and the README Files list were synced
- Tests: 96/96 passed
- Note written when 16/19 checks were ok (tests, docs index and the round note were still open); fixed in the next cycles

## Learning
- Learned rate: blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha 0.35). The context weight grows with context confidence up to 0.5, so a new context leans on the kind rate first. A failure streak lowers the score by 15% until a success resets it. Rates that have not run for 12 hours decay back toward 0.5 with a 3-day half-life.
- Hit rate: 100% (16/16), recent 100% (16/16) over the last 20 outcomes.
- add_ci_workflow: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- fix_files_list: rate 0.800, recent 0.863, confidence 43%, streak 0, win streak 3 (best 3) (3 wins, 0 losses).
- rebuild_userscript: rate 0.800, recent 0.859, confidence 43%, streak 0, win streak 3 (best 3) (3 wins, 0 losses).
- refresh_checksums: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- sync_version: rate 0.667, recent 0.667, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- update_research_index: rate 0.800, recent 0.863, confidence 43%, streak 0, win streak 3 (best 3) (3 wins, 0 losses).
- write_round_notes: rate 0.833, recent 0.911, confidence 50%, streak 0, win streak 4 (best 4) (4 wins, 0 losses).
- Blocked: none.

## Agent
```text
agent: nothing to do · hit rate 100% (16/16) · 0 blocked
```

Before this cycle: 16 wins in 16 tries (100%), 0 blocked, 23 recorded cycle(s).
