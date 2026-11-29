# PTY containment — external-kill baseline, 2026-11-29

- **Authority:** `docs/decisions/0006-node-pty-1-2-rejected.md` ("investigate failure containment").
- **Question:** per the owner's objective, *a terminal session may fail without the terminal
  infrastructure failing.* This measures the current state **without** a backend seam, so the result
  says what containment is missing rather than what a seam would give us.
- **Builder-verified.** No independent verifier has run this.

## Environment

| | |
| --- | --- |
| commit | `ff0940f` (`main`) |
| machine | win32 / arm64, Windows 11 build 26200 |
| node | v24.18.1 |
| node-pty | 1.1.0 + the two local patches |
| command | `npm run bench:conpty-kill` (`test/bench/conpty-external-kill.mjs`) |

## Result

```json
{"rounds":8,"completedRounds":8,"sessionsCreated":128,"childrenKilledExternally":48,
 "hostExit":null,"failure":null,"stderrBytes":97110,"corruptLines":0,
 "elapsedMs":18203,"accessViolation":false}
```

8 rounds × 16 sessions = **128 sessions**, with **48 children killed externally** (three per round),
in 18.2 s.

- **The host survived.** `hostExit: null`, `failure: null`.
- **No access violation.** `accessViolation: false` — the `3221225477` signature did not appear.
- **The protocol stayed intact.** `corruptLines: 0` across 97 KB of stderr.
- Every round drained: `registry now 0` after each.

## What this shows

Under **external kill of the child**, containment already holds on this build: the host, its registry
and its protocol surface survive, and sessions do not leak.

## What this does not show

- **It does not explain the crash.** `ST14-05` (`STATUS_ACCESS_VIOLATION`, ten CI cells so far) is a
  *capacity + close* pattern, not an external kill. This bench says the external-kill path is sound,
  which narrows the search rather than closing it.
- **No seam.** There is no replaceable backend, so this measures one backend's behaviour, not the
  abstraction's.
- **Windows only**, one machine, one run.
- The 48 kills are 3 per round against 16 live sessions; a harsher pattern (all 16 at once) is untested.

## Next experiment

Reproduce the *actual* crash shape rather than a neighbouring one: fill the session table to its cap,
drain it, repeat — the pattern `ST14-05` exercises — and record how often `3221225477` appears and
whether the host survives it with its other sessions intact. That is the measurement the backend seam
has to improve on.
