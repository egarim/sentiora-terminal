# Release readiness

One page answering "how close is this to a stable release", with the evidence for each claim and the
things that are genuinely not done. Measured on `e0d2b6d` (2026-11-28), win32/arm64, Node 24.18.1,
.NET SDK 10.0.400, Python 3.14.7.

Removal note: `.github/workflows/` no longer runs verification; the entry point is `scripts/verify.mjs` and the record is `docs/VERIFICATION-MATRIX.md`.

## What is verified

| gate | command | result | enforced by | verified by |
| --- | --- | --- | --- | --- |
| Node test suites | `npm test` | **350 passing, 0 failing, 0 skipped** — unit 89, native 24, server 129, fault 10, agent 7, desktop 91 | **`node scripts/verify.mjs`** on the machines in `docs/VERIFICATION-MATRIX.md`; GitHub Actions retired (#176), so ` × Node 22/24 | **builder + independent** (#89) |
| .NET contract | `dotnet run --project clients/dotnet/Sentiora.ContractCheck -- .` | **17/17 passed** | **CI** — `contract-dotnet` job (Ubuntu + Windows); the 17/17 figure itself was first observed locally on win32/arm64, .NET 10.0.400 | **builder + independent** (#89) |
| Python client | `python clients/python/selfcheck.py .` | **12/12 passed**; the gate now asserts exactly 12, not `>= 9` (#89) | **CI** — inside `test:server`; PY-01 fails on a CI runner without Python rather than skipping | **builder + independent** (#89) |
| JS agent client | `npm run test:agent` | **7/7 passed** | **CI** — part of `npm test` since #65 | **builder + independent** (#89) |
| Desktop UI | `npm run test:ui`, `test:e2e` | 8 structural + **17 browser** tests | **CI** — `desktop-ui` and `desktop-e2e` jobs | **builder + independent** (#89) |
| CI matrix | GitHub Actions | 5 OS families (incl. `windows-11-arm`), Node 22 and 24, a non-root arm64 container | CI itself | **builder** |
| Stress | `node test/bench/lifecycle-stress.mjs 1 --assert` | 172 sessions, 0 breaches, shutdown 1096 ms | **local only** — not run in CI | **builder + independent** (#89) |
| Full-suite record | `docs/validation/runs/main-full-2026-11-28.md`, `docs/validation/runs/main-sweep-2026-11-29.md` | the suites at `adefc01`, and again at `ef14339` | local only | **builder** |
| Independent verification | `docs/reviews/2026-11-29-independent-verification.md` | 16 commands reproduced: 299 tests, 17 browser, 17/17 contract, 12/12 Python, stress at 0.25 and full scale | PR #89 | **independent** |

**verified by** is not decoration. `builder` means the author of the change ran the command;
`independent` means someone who did not write it did, under `docs/reviews/README.md`. **Every row
here is `builder`** — no suite in this repository has had an independent verifier. CI is a machine
re-running the author's tests: useful, and not a verifier. See
`docs/decisions/0003-three-roles-builder-reviewer-verifier.md`.

The protocol surface is documented and tested: `protocolVersion: 1` with feature detection, 16-session
cap, revision-guarded input, exclusive ownership and cooperative handover, streaming and recording,
request cancellation (`$/cancelRequest`), the host-relayed mailbox, parent/child edges with cascade
close, and the session tree (`terminal.list` → `parent`).

Clients: JavaScript (`packages/agent-client`), .NET (`clients/dotnet`), Python (stdlib only), and an
MCP adapter that never hands a model a capability.

## What is not done

### Two defects in node-pty 1.1.0, both measured

| defect | shape | evidence |
| --- | --- | --- |
| `STATUS_ACCESS_VIOLATION` (`3221225477`) | the host process dies under external-kill churn | reproduced; diagnosed to an unsynchronised `ptyHandles` vector upstream |
| teardown never returns | the host stays alive after its stdin closes; `FI-03`/`FI-02` can stall | reproduced 2/2 with the external-kill bench; three JS containments tried and all failed |

### Update, 2026-11-30: the leak that provoked it is fixed; containment exists

Two things changed after that analysis, and neither is an upgrade:

1. **The orphan leak is fixed.** `test:server` left three `interactive.mjs` processes behind on every run,
   and 239 were found alive on a developer machine, the oldest twelve days old (#21). `shutdown()` now
   waits for its PTYs (`#161`) and `Session.close()` waits for its own (`#165`, mutation-checked by
   `TK-07`). The suite now leaves **0** processes, measured.
2. **The native layer can run in a separate process.** `SENTIORA_PTY_HOST=child` puts node-pty behind a
   pipe (`0009`); it passes the entire suite at the same speed (300 s vs 298 s, measured) and leaves
   nothing behind. It is **opt-in** by owner decision, with a mechanical revisit trigger in `0009`.

**Crash status: no `3221225477` observed in 8 consecutive CI runs since the leak fix**, every
`windows-latest` cell included, with no retries needed. That is consistent with "the leak was the
provocation" and is not proof: eight runs is not a rate, and the failure was always intermittent. The
prediction and its falsifier are recorded on #21.

Neither is fixed by any patch this repository can carry: the stall happens inside a native call.
`docs/security/trust-boundaries.md` and issue #21 carry the full analysis.

### The upgrade that would fix them is blocked on its own release

node-pty `1.2.0-beta.18` was measured to remove the crash (3/3 clean external-kill runs) but:

- `scripts/patch-node-pty.mjs` **fails loudly** on 1.2, so `npm ci` cannot complete;
- `test:server` **hangs** on 1.2 (measured twice, most recently across all 80 server tests);
- WIN-22/WIN-23 fail because `connect()` no longer throws — the spawn error model changed.

**Decision taken: wait for a stable 1.2.** The upgrade checklist is recorded on #21.

### The desktop viewer ships; its interaction tests do not

`#35` is built: tree data on the wire, models (`tree.ts`), bridge and IPC relay
(`GET /api/sessions`, `POST`/`GET /api/sessions/:id/messages`), and the component itself
(`SessionTree.ts`) with **structural tests, VIEW-01..08**, run in the `desktop-ui` job where React is
installed.

What remains is the half that needs a browser — **clicking, focus and layout** — i.e. an interaction
suite (#19). The component's logic (order, depth, selection, log, the permanent drop marker, the
orphan callout) is covered structurally.

### Packaging is blocked outside this repository

`#7`'s Tauri 2 packaging needs MSVC build tools; `#5` needs the Telekinesis side of its adapter.

## Decisions still open

Two remain genuinely open. The rest were taken and are recorded in `AGENTS.md` — this table had been
asking for approvals that had already been given, which is its own kind of defect in a status page.

| # | decision | what it unblocks |
| --- | --- | --- |
| 1 | **Adopt node-pty 1.2** (stable) to remove the `3221225477` crash, or accept it as a known risk on 1.1.0 | the last open defect; CI noise is already governed by `docs/decisions/0001…`, the version policy is `docs/decisions/0002…` |
| 2 | Design #4's preemptive takeover and authenticated remote transport | the last two slices of the integration story; needs threat modelling and independent security review |

Settled, for the record: Playwright is approved (`AGENTS.md` §1); issues may be closed when their
acceptance is independently satisfied (§4); merging over known intermittent failures follows
`docs/decisions/0001`; the node-pty stable/beta split is `docs/decisions/0002`.

## How to reproduce every number above

```bash
npm ci && npm --prefix apps/desktop ci
npm test                                              # 316 (includes the agent client)
dotnet run --project clients/dotnet/Sentiora.ContractCheck -- .   # 17
python clients/python/selfcheck.py .                  # 12
node test/bench/lifecycle-stress.mjs 1 --assert       # stress gate
```

The Windows-native suites (`npm run test:native`, `test:server`) need ConPTY and are the cells that
actually exercise a real shell; they are part of `npm test` above.

## What "stable" would mean here

A release is defensible when **all** of these hold:

- [ ] no known crash or hang in the teardown path (today: two, upstream);
- [ ] CI green on the whole matrix without any merge-time retry;
- [x] a documented protocol with a version and feature detection;
- [x] three clients passing a shared contract check, plus an MCP adapter;
- [x] a verified verification record in `docs/validation/runs/`;
- [x] documented trust boundaries with tests pinning every claim;
- [ ] the desktop viewer shipped with interaction tests (the component and its structural tests are
      in; the browser interaction suite is #19).

**Four of seven are done.** One is half done — the viewer renders and its logic is tested, but the
interaction suite needs #19. Two — no crash or hang, and green CI without a retry — depend on
node-pty, which means they depend on the upgrade decision rather than on more work in this repository.
