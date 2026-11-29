# 0006 — node-pty 1.2-beta.18 rejected; backend abstraction authorized

- **Status:** decided 2026-11-29 by the owner. Supersedes `0004` (which authorized the experiment).
- **`main` stays on node-pty 1.1.0 + the two local patches.**

## Decision

**Do not adopt node-pty 1.2.0-beta.18.** The experiment existed to find out whether adoption would be
an improvement, not to justify a migration that had already been chosen.

The evidence, as far as it was measured (`docs/validation/node-pty-1.2-experiment.md`, branch
`experiment/node-pty-1.2`, `bdc4e57` + the dependency change):

| dimension | stable 1.1.0 + patches | 1.2.0-beta.18 |
| --- | --- | --- |
| `WIN-01` real ConPTY smoke | pass | pass |
| `npm run test:server` | 96/96 (before the #91 additions) | **5 teardown failures, then a hang** |
| `3221225477` observed in that run | intermittently, six CI cells over the project | **0** |

The five failures were `ST14-01`, `ST14-06`, `ST14-08`, `ST14-09`, `ST14-11` — all teardown or
rollback — followed by a hang with no summary after 25 minutes. That is worse than an intermittent
crash, because it is deterministic and silent, and it is the exact failure mode #68 spent an
investigation eliminating.

`_releaseAfterFailedConnect` is **obsolete upstream** in 1.2: it now disposes the worker, sockets and
pty in its own `catch`. `_consoleListExitGuard` still applies and still matters.

## What is preserved, and what is not

Preserved: the branch, the dependency pin, the adapted patcher (which skips the obsolete patch instead
of failing on a moved anchor), the preliminary report, and the five failing test ids.

**Not preserved, because it was never measured:** crash rate over N external-kill cycles, shutdown-hang
rate, RSS/handles/threads, cleanup via the identity oracle, concurrent workloads at scale, endurance.
The report says so. A future adoption decision would need those, not this one repeated.

## #21 does not close

The owner does not accept the native crash as a permanent limitation. `STATUS_ACCESS_VIOLATION`
(`3221225477`) has reddened CI on seven separate cells in this project's history, plus two file-level
hangs and one `Invalid pty handle` spawn failure. Keeping the stable version is a *mitigation*, not a
fix.

## Authorized follow-on work (isolated branches, no further approval)

1. **A replaceable PTY backend abstraction** — a seam between the runtime and node-pty such that a
   different backend can be substituted **without changing the public protocol, the client SDKs
   (.NET, Python, JS) or the desktop application**.
2. **Alternative native backends** evaluated behind that seam.
3. **Failure-containment strategies** — what the host does when a session's native layer dies.

The architectural objective, in the owner's words:

> A terminal session may fail without the terminal infrastructure failing.

That is the acceptance test for this work: kill a session's backend ungracefully and the host, its
registry, its other sessions and its protocol surface must survive.
