# Round 1.5.0 — 2026-12-30

Work.ink Bypass 1.5.0 round notes. Written by the repo agent from the changelog and the real checks.

## Changes
- Repo agent learning upgrade: a failure streak now lowers an action score by 15% until a success resets it, so a healthy action runs first after one failure.
- Recent hit rate over the last 20 outcomes in `status` and in round notes.
- Blocked actions now keep the last error detail, shown in `status` and in round notes.
- New check `docs_index` and action `update_research_index`: the agent writes and keeps `docs/research/README.md` with a link for every round note.
- New check `docs_files_list` and action `fix_files_list`: the agent checks the README Files section against the real repo files and syncs it.
- Round notes written by the agent now include a `## Learning` section with the current rates, streaks, confidence and blocks.
- Decision rules: the docs index and the README Files list are low-priority housekeeping actions that run after round notes, so the agent never sits idle.
- `status` shows the recent hit rate and the failure detail of blocked actions.
- README repo agent section describes the new checks, actions and learning.
- Tests: new tests for the streak caution score, recent hit rate, blocked error detail, the research docs index, the README Files list and the extended real CLI cycle.

## Checks
- 16/16 repo checks ok after the docs index and the README Files list were synced
- Tests: 88/88 passed
- Note written when 13/16 checks were ok (tests and docs index were still open); fixed in the next cycles

## Learning
- Learned rate: blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha 0.35). A failure streak lowers the score by 15% until a success resets it.
- Hit rate: 100% (5/5), recent 100% (5/5) over the last 20 outcomes.
- rebuild_userscript: rate 0.750, recent 0.783, confidence 33%, streak 0 (2 wins, 0 losses).
- refresh_checksums: rate 0.667, recent 0.675, confidence 20%, streak 0 (1 wins, 0 losses).
- sync_version: rate 0.667, recent 0.667, confidence 20%, streak 0 (1 wins, 0 losses).
- write_round_notes: rate 0.667, recent 0.675, confidence 20%, streak 0 (1 wins, 0 losses).
- Blocked: none.

## Agent
```text
agent: Write round notes · hit rate 100% (5/5) · 0 blocked
```

Before this cycle: 5 wins in 5 tries (100%), 0 blocked, 4 recorded cycle(s).
