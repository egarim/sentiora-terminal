# Verification sweep — 2026-11-29

A full local run of every suite, taken after the #36–#84 work landed, to answer one question: is the
tree at `ef14339` what the documentation says it is?

This is **not** a release. It is a snapshot with its environment recorded, because a number without
one is a rumour.

## Environment

| | |
| --- | --- |
| commit | `ef14339` (merge of #84) |
| machine | win32 / arm64, Windows 11 build 26200 |
| node / npm | v24.18.1 / 11.16.0 |
| dotnet SDK | 10.0.400 |
| python | 3.14.7 |
| node-pty | 1.1.0 + the two local patches (`scripts/patch-node-pty.mjs`) |

Worktree: a fresh clone of `ef14339`, `npm ci` and `npm --prefix apps/desktop ci` from scratch, so the
postinstall patch ran before any test did.

## Results

| suite | command | result |
| --- | --- | --- |
| unit | `npm run test:unit` | **71/71** |
| native (real ConPTY) | `npm run test:native` | **24/24** |
| server, incl. socket transport | `npm run test:server` | **96/96** |
| fault injection | `npm run test:fault` | **10/10** |
| JS agent client | `npm run test:agent` | **7/7** |
| desktop UI (structural) | `npm run test:ui` | **8/8** |
| desktop bridge / tree / IPC / native | `npm run test:desktop` | **91/91** |
| desktop browser (Playwright) | `npm --prefix apps/desktop run test:e2e` | **17/17** |
| .NET contract | `dotnet run --project clients/dotnet/Sentiora.ContractCheck -- .` | **17/17** |
| Python client | `python clients/python/selfcheck.py .` | **12/12** |
| lifecycle stress, 0.25 scale | `node test/bench/lifecycle-stress.mjs 0.25 --assert` | **0 breaches**, 20 declared limits, exit 0 |

`npm test` is the first six rows: **299 passing, 0 failing**.

## Who ran it

**Builder-verified only.** Every command above was executed by the author of the changes under
test. Under `docs/decisions/0003-three-roles-builder-reviewer-verifier.md` that is a real result and
it is not independent verification. No Verifier has reproduced these numbers.

## What this run does *not* prove

- **The CI matrix.** This is one machine. The five-OS, two-Node-version matrix and the non-root arm64
  container are CI's job, and their results belong to the CI run for a commit, not to this file.
- **The crash on #21.** It did not reproduce here; that is not evidence it is fixed, and the suite
  does not claim otherwise.
- **A full-scale stress run.** This was 0.25 scale (45 in-process sessions). The 1.0 gate (172
  sessions) is in `readiness.md` and remains local-only.
- **Anything about the security review.** These are tests written by the same person who wrote the
  code; `docs/security/*` all still say so.

## Why it is kept

The previous record (`main-full-2026-11-28.md`) is what made a regression visible: it fixed the counts
in `readiness.md` to a commit, so the next stale number was obviously stale rather than plausible.
This run does the same at `ef14339`, and it is the first record that includes the socket transport,
the takeover capability and the recording boundary marker.
