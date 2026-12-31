# Round 1.6.0 — 2026-12-30

Work.ink Bypass 1.6.0 round notes. Written by the repo agent from the changelog and the real checks.

## Changes
- Time-aware learning: an action rate that has not run for 12 hours decays back toward 0.5 with a 3-day half-life, so old results lose weight and fresh outcomes win. Ranked candidates carry a `stale` flag.
- New check `ci_workflow` and action `add_ci_workflow`: the agent adds `.github/workflows/check.yml` (runs `npm run check` on push and pull requests) and leaves custom workflows for a human.
- New check `panel_agent_line`: verifies the userscript settings panel still has the agent line, the light card style and the `WorkinkBypassAgentRuntime` export.
- The English check now also covers `docs/research/README.md` and every round note.
- Decision rules: the CI workflow action runs before round notes; the README Files list now also tracks the CI workflow file.
- Round notes written by the agent describe the time-decay rule; `run` shows `, stale` on a decayed choice.
- README repo agent section describes the new checks, action and time-aware learning.
- Tests: new tests for time decay, stale ranking, the CI workflow action, the panel line check and the wider English check.

## Checks
- 18/18 repo checks ok after the CI workflow, the docs index and the README Files list were synced
- Tests: 93/93 passed
- Note written when 14/18 checks were ok (tests, docs index and CI workflow were still open); fixed in the next cycles

## Learning
- Learned rate: blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha 0.35). A failure streak lowers the score by 15% until a success resets it. Rates that have not run for 12 hours decay back toward 0.5 with a 3-day half-life.
- Hit rate: 100% (9/9), recent 100% (9/9) over the last 20 outcomes.
- fix_files_list: rate 0.667, recent 0.675, confidence 20%, streak 0 (1 wins, 0 losses).
- rebuild_userscript: rate 0.800, recent 0.859, confidence 43%, streak 0 (3 wins, 0 losses).
- refresh_checksums: rate 0.667, recent 0.675, confidence 20%, streak 0 (1 wins, 0 losses).
- sync_version: rate 0.667, recent 0.667, confidence 20%, streak 0 (1 wins, 0 losses).
- update_research_index: rate 0.667, recent 0.675, confidence 20%, streak 0 (1 wins, 0 losses).
- write_round_notes: rate 0.750, recent 0.789, confidence 33%, streak 0 (2 wins, 0 losses).
- Blocked: none.

## Agent
```text
agent: Write round notes · hit rate 100% (9/9) · 0 blocked
```

Before this cycle: 9 wins in 9 tries (100%), 0 blocked, 10 recorded cycle(s).
