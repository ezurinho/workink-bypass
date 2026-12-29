# Round 1.4.0 — 2026-12-29

Work.ink Bypass 1.4.0 round notes. Written by the repo agent from the changelog and the real checks.

## Changes
- Repo agent learning upgrade: context-aware success rates, a recency-weighted rate that reacts faster, a failure streak counter that resets on success, and a cooldown before a blocked action is retried.
- Cooldown: a blocked action waits 30 minutes before a retry. Each extra failure doubles the wait, up to 24 hours. A success clears the block.
- Exploration: when the top action is blocked or cooling down, the agent picks the next best action and marks it as explored.
- Per-action confidence, recent rate, streak and per-context stats in `status`.
- Every cycle is recorded in memory (`cycles` and `last_observation`) even when there is nothing to fix.
- New checks: userscript header (metadata, update URLs and match rules), test file syntax and round notes.
- New actions: `fix_userscript_header` and `write_round_notes`. The second writes `docs/research/round-<version>.md` from the changelog and the real checks.
- Faster observation: in-process syntax checks and a cached `node --test` result keyed by a file fingerprint saved in memory.
- Round notes for 1.4.0 in `docs/research/round-1.4.0.md`.
- Decision rules: memory repair has higher priority; round notes are a low-priority housekeeping action so the agent never sits idle.
- `normalizeMemory` repairs the new fields and rebuilds context stats from old history.
- README repo agent section describes the new learning, checks and actions.
- Tests: new tests for context rates, recency weighting, streaks, cooldown, exploration, confidence, cycle recording, the test cache, userscript header repair and round notes.

## Checks
- 13/14 repo checks ok before this note (the note itself was the last missing check)
- Tests: 83/83 passed
- After this note: 14/14 checks ok, tests 83/83 (cached on the next cycle)

## Learning
- Context-aware rate: each action kind keeps stats per context. The learned rate blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha 0.35).
- Failure streak: stored on the kind and on the context. It goes up on a failure and resets to zero on a success.
- Cooldown: an action blocked after two failures waits 30 minutes before a retry. Each extra failure doubles the wait, up to 24 hours. A cooled-down action gets a lower score, so a healthy lower-ranked action runs first and the retry only runs when it is alone.
- Exploration: when the top action is blocked or cooling down, the agent picks the next best action and marks the cycle as explored.
- Confidence: `tries / (tries + 4)` per action kind and per context, shown in `status`.
- Memory: every real cycle increments `cycles` and stores `last_observation`. Dry runs never write memory.
- Observation: syntax checks run in process with `node:vm`, and `node --test` results are cached by a SHA-256 fingerprint of the files the tests read. Repeat cycles skip the test run.

## Agent
```text
agent: Write round notes · hit rate 100% (3/3) · 0 blocked
```

Before this cycle: 3 wins in 3 tries (100%), 0 blocked, 1 recorded cycle(s).
