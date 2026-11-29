# 0004 — node-pty 1.2-beta: experimental adoption authorized

- **Status:** adopted 2026-11-29 by the owner. Supersedes the "wait for an explicit adoption decision"
  clause of `docs/decisions/0002` **for experimentation only**.
- **main stays on stable node-pty 1.1.0 + local patches.** The beta lives on an isolated branch.

## Decision

The owner authorizes an **experimental** adoption of node-pty 1.2-beta on an isolated branch. No
further authorization is required to run these experiments.

The experiment must measure, against the stable baseline:

1. **native crashes** — the `STATUS_ACCESS_VIOLATION` (`3221225477`) that has reddened CI six times;
2. **shutdown hangs** — the teardown path fixed for 1.1.0 in #68;
3. **resource consumption** — RSS, handles and threads per session, and at the ceiling;
4. **session cleanup** — no surviving children, measured with the pid-reuse-safe identity oracle;
5. **concurrent workloads** — the lifecycle stress bench at matched scale;
6. **endurance** — a bounded endurance tier, with the same instrumentation.

**If the beta does not resolve the native crash**, investigation of alternative backends and process
isolation is authorized. That is an experiment, not a rewrite: `main` ships on what is measured, not on
what is newer.

## Why the decision is scoped this way

`0002` recorded that a prerelease may be evaluated on a branch and that adoption needs an explicit
decision. This record *is* that decision, for evaluation. It deliberately does not say "adopt": the
only honest basis for adoption is the measurement list above, and a measurement that has not been run
cannot support one.

## What "isolated branch" means here

- `experiment/node-pty-1.2`, branched from `main`.
- The two local patches (`scripts/patch-node-pty.mjs`) must be re-validated against the beta, not
  assumed: if upstream fixed either defect, the patch becomes a no-op or an error, and the experiment
  must say which.
- Results go in `docs/validation/node-pty-1.2-experiment.md` with the environment and the exact
  commands, in the same style as the existing validation records.
- `main` is not touched until a separate adoption record exists. That record, if it comes, will cite
  this one's measurements.
