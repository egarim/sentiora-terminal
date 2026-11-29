# node-pty 1.2-beta.18 — experiment report (preliminary)

- **Authority:** `docs/decisions/0004-node-pty-1-2-experiment.md`.
- **Branch:** `experiment/node-pty-1.2` (not merged; `main` stays on 1.1.0 + local patches).
- **Status:** **partial**. Only the crash/teardown dimension has been measured. The other five are
  listed below as *not yet measured*, and this document says so rather than implying otherwise.
- **Builder-verified.** No independent verifier has run this experiment.

## Environment

| | |
| --- | --- |
| machine | win32 / arm64, Windows 11 build 26200 |
| node | v24.18.1 |
| stable baseline | node-pty 1.1.0 + `_releaseAfterFailedConnect` + `_consoleListExitGuard` |
| experiment | node-pty 1.2.0-beta.18 + `_consoleListExitGuard` only |
| commit | branch `experiment/node-pty-1.2` at `bdc4e57` + the dependency and patch-script changes |

## The patches, re-validated rather than assumed

`0004` required this, and it mattered:

- **`_releaseAfterFailedConnect` is obsolete upstream.** 1.2 restructured the `connect()` path and now
  performs the cleanup itself: a `catch` that kills the pty and disposes the worker, the sockets, and a
  `_failPtyConnection` path for the asynchronous case. The patcher now detects this and **skips** the
  patch instead of failing the install on a moved anchor — the defect it worked around is gone.
- **`_consoleListExitGuard` still applies** and still matters: `_getConsoleProcessList` forks
  `conpty_console_list_agent` and waits out a 5 s timeout when the child is already gone. The guard is
  applied on the beta.

## Measured: native crashes and teardown

| | stable 1.1.0 + patches | 1.2.0-beta.18 + guard |
| --- | --- | --- |
| `WIN-01` real ConPTY smoke | pass | **pass** |
| `npm run test:server` | 96/96 (before the #91 additions) | **5 failures, then hung** |
| `STATUS_ACCESS_VIOLATION` (`3221225477`) observed | intermittently, 6 times in CI across the project | **0 in this run** |

The five failures on the beta are all teardown or rollback:

- `ST14-01` an undeliverable create response rolls the session back
- `ST14-06` duplicate create requests make independent closable sessions
- `ST14-08` a rolled-back deferred create kills its child
- `ST14-09` the server survives a broken stdout and still reaps its children
- `ST14-11` shutdown during an in-flight create reaps the child

The suite then **hung**: no summary after 25 minutes, killed manually. That is the failure mode #68
spent a whole investigation eliminating, and it is worse than an intermittent crash because it is
deterministic and silent.

## Not yet measured (the other five dimensions)

- crash rate over N external-kill cycles (`bench/conpty-external-kill`);
- shutdown-hang rate over M close cycles;
- RSS / handles / threads per session and at the ceiling;
- session cleanup verified with the pid-reuse-safe identity oracle;
- concurrent workloads (lifecycle stress at matched scale);
- endurance (bounded tier).

## Preliminary conclusion

**Do not adopt 1.2.0-beta.18.** It trades an intermittent crash for deterministic teardown/rollback
breakage plus a hang, and it does not appear to be a small regression — the tests it fails are the
ones that pin the lifecycle guarantees this project is built on.

Unless a later beta fixes the rollback path, the productive line is the **alternative-backend and
process-isolation investigation** that `0004` authorizes. That experiment has not started.
