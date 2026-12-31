# Round 1.8.0 — 2026-12-31

Work.ink Bypass 1.8.0 round notes. Written by the repo agent from the changelog and the real checks.

## Changes
- New check `package_manifest` and action `fix_package_manifest`: verifies package.json name, version, license, author, repository, engines, scripts and key files, and repairs missing or wrong fields while keeping extra keys.
- Context weight now fades with context age: a context that has not run for a while loses its weight, so the action kind rate leads again until fresh outcomes arrive.
- Failure streak penalty now compounds: each failure in a row lowers the score by 15%, capped at 4 failures, and a success resets it.
- `status` shows the context weight for each action context.
- Decision rules: package.json repair runs after docs and before README truth.
- README repo agent section describes the new check, action, context age weight and compounding streak penalty.
- Tests: new tests for context age weight, compounding streak penalty and the package manifest action.

## Checks
- 20/20 repo checks ok after the round notes, the docs index and the README Files list were synced
- Tests: 99/99 passed
- Note written when 17/20 checks were ok (tests, docs index and the round note were still open); fixed in the next cycles

## Learning
- Learned rate: blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha 0.35). The context weight grows with context confidence up to 0.5 and fades when that context is stale, so a new or stale context leans on the kind rate first. A failure streak lowers the score by 15% for each failure in a row (capped at 4) until a success resets it. Rates that have not run for 12 hours decay back toward 0.5 with a 3-day half-life.
- Hit rate: 100% (19/19), recent 100% (19/19) over the last 20 outcomes.
- add_ci_workflow: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- fix_files_list: rate 0.833, recent 0.911, confidence 50%, streak 0, win streak 4 (best 4) (4 wins, 0 losses).
- rebuild_userscript: rate 0.800, recent 0.859, confidence 43%, streak 0, win streak 3 (best 3) (3 wins, 0 losses).
- refresh_checksums: rate 0.667, recent 0.675, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- sync_version: rate 0.667, recent 0.667, confidence 20%, streak 0, win streak 1 (best 1) (1 wins, 0 losses).
- update_research_index: rate 0.833, recent 0.911, confidence 50%, streak 0, win streak 4 (best 4) (4 wins, 0 losses).
- write_round_notes: rate 0.857, recent 0.942, confidence 56%, streak 0, win streak 5 (best 5) (5 wins, 0 losses).
- Blocked: none.

## Agent
```text
agent: nothing to do · hit rate 100% (19/19) · 0 blocked
```

Before this cycle: 19 wins in 19 tries (100%), 0 blocked, 27 recorded cycle(s).
