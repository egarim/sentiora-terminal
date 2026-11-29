# Review — independent execution of the acceptance criteria (#16, #19, #4)

- **Reviewer:** Independent Verifier — a delegated agent (`verifier`, DeepSeek Harness) that did not
  write any of the code under test and had no part in the changes, the tests, or the summaries.
- **Commit:** `bdc4e57a3271462d9bd8d67f2ac19fa258242e7f` (`origin/main`, merge of PR #86)
- **Date:** 2026-11-29
- **Role:** Verifier (independent execution)

This record executes the acceptance criteria **taken from the issue texts**, not from
`docs/release/readiness.md` or `docs/validation/runs/main-sweep-2026-11-29.md`. Where those documents
state a number, the number below is what I observed myself.

## Scope

**Examined.**

- A fresh worktree at `origin/main`, installed from scratch (`npm ci`, `npm --prefix apps/desktop ci`),
  so the node-pty postinstall patch ran before any test.
- Every suite the repository defines for the gates in #16, #19 and #4: unit, native, server, fault,
  agent, UI, desktop, Playwright E2E, the .NET contract check, the Python self-check, and the
  lifecycle-stress harness at 0.25 and at full scale.
- The **test source** for the criteria that are easy to fake: `ST14-05` (capacity),
  `test/bench/lifecycle-stress.mjs` thresholds, `E2E-05/06/07/13/14/15/16` and the E2E harness,
  `MCP-01..05`, `TK-01..06`, `AUTH-05/07/08/01b/02/04`, `U03` (child-side resize), and the Python
  `selfcheck.py`.
- `docs/decisions/0003…`, `docs/reviews/README.md`, `AGENTS.md`, and the two claims documents.

**Deliberately not examined** — see [Not examined](#not-examined). In particular this is **not** the
independent security review that #4's comments say is outstanding; that is a different role and a
different competence.

## Environment

| | |
| --- | --- |
| commit | `bdc4e57a3271462d9bd8d67f2ac19fa258242e7f` (`origin/main`) |
| branch / worktree | `verify/acceptance` at `C:\Users\joche\source\repos\st-verify-independent` (created fresh; the owner's checkout was not touched) |
| OS | Windows 11 Pro, version 10.0.26200, ARM 64-bit |
| node / npm | v24.18.1 / 11.16.0 |
| dotnet SDK | 10.0.400 |
| python | 3.14.7 |
| node-pty | 1.1.0 + `scripts/patch-node-pty.mjs` (postinstall reported: `patched …/node-pty/lib/windowsPtyAgent.js (failed-connect cleanup, console-list exit guard)`) |
| Playwright | `@playwright/test` 1.65.1; chromium-1255 was already installed, so no browser download was needed |
| install | `npm ci` → 3 packages; `npm --prefix apps/desktop ci` → 75 packages. Both exit 0. npm 11 emitted `allow-scripts` warnings for node-pty's and esbuild's install scripts; neither prevented the native tests or the Vite build, so the prebuilt artefacts were sufficient. |

Working tree was clean at every commit/push point (`git status -sb` showed only the branch line until
this record was added).

## What I executed

Every command below was run by me in the worktree above. "Result" is what the tool printed; exit codes
are the process's own, not inferred.

| # | command | exit | result |
| --- | --- | --- | --- |
| 1 | `npm ci` | 0 | 3 packages; node-pty patched by postinstall |
| 2 | `npm --prefix apps/desktop ci` | 0 | 75 packages; 0 vulnerabilities |
| 3 | `npm run test:unit` | 0 | **71 tests, 71 pass, 0 fail, 0 skipped**, 7.2 s |
| 4 | `npm run test:native` | 0 | **24 pass, 0 fail, 0 skipped**, 68.3 s |
| 5 | `npm run test:server` | 0 | **96 pass, 0 fail, 0 skipped**, 119.3 s |
| 6 | `npm run test:fault` | 0 | **10 pass, 0 fail, 0 skipped**, 23.2 s (`SENTIORA_FAULT_FILL` unset, so FI-09/FI-10 ran) |
| 7 | `npm run test:agent` | 0 | **7 pass, 0 fail, 0 skipped**, 9.8 s |
| 8 | `npm run test:ui` | 0 | **8 pass, 0 fail**, VIEW-01..08 |
| 9 | `npm run test:desktop` | 0 | **91 pass, 0 fail, 0 skipped**, 31.1 s |
| 10 | `npm --prefix apps/desktop run build` | 0 | `tsc --noEmit` clean; Vite built 56 modules, 2.12 s |
| 11 | `npm --prefix apps/desktop run test:e2e` | 0 | **17 passed**, 1.6 m (this run built first and overlapped a .NET build) |
| 12 | `dotnet run --project clients/dotnet/Sentiora.ContractCheck -- .` | 0 | **17 PASS lines**, `CONTRACT CHECK PASSED in 2965ms`, `host shutdown: 1045ms forced=False` |
| 13 | `python clients/python/selfcheck.py .` | 0 | `PYTHON CLIENT SELF-CHECK PASSED: 12 checks, 0 failure(s)` |
| 14 | `node test/bench/lifecycle-stress.mjs 0.25 --assert` | 0 | `THRESHOLDS 0 breach(es), 0 skipped, 20 declared limits, 45 in-process sessions`, 83.3 s |
| 15 | `node test/bench/lifecycle-stress.mjs 1 --assert` | 0 | `THRESHOLDS 0 breach(es), 0 skipped, 20 declared limits, 172 in-process sessions`, 151.7 s |
| 16 | `npx --prefix apps/desktop playwright test` (second E2E run, no rebuild) | 0 | **17 passed**, 34.2 s |
| 17 | `node --test --test-timeout=180000 test/handover.test.js` (re-run of the previously racy TK-06) | 0 | **12 pass, 0 fail**, TK-06 included |

Totals: **299 passing, 0 failing, 0 skipped** across the six `npm test` suites (71 + 24 + 96 + 10 + 7 +
91), which is exactly the count `readiness.md` claims; plus 8 UI, 17 E2E, 17 .NET and 12 Python checks.

Two runs of the same suites are represented for stability: E2E twice (17/17 both times), and the
handover/takeover file twice (inside `test:server` and again alone). No test failed at any point, and
no `STATUS_ACCESS_VIOLATION` (`3221225477`) occurred in any run.

### Stress detail (scale 1, the claim in `readiness.md`)

`RESULT` reported, per phase:

| phase | observed |
| --- | --- |
| A sequential | 100 sessions, 0 ready/echo/close failures, startup p95 122 ms, close p95 58 ms |
| B concurrent | 10 sessions, becameReady 10/10, allReadyMs 1068, **crossTalk 0** |
| C cancellation | 20 interrupted, wrongExitCode 0, interrupt p95 1043 ms |
| D unexpected exit | **exitDetected 20/20, inputRejected 20/20, recoveredWithNewSession 20/20** |
| E resize | 25 cycles, 0 child disagreements, 0 write errors |
| F input | 200 inputs, 0 failures, round-trip p95 46 ms |
| G shutdown | 5 active sessions, exitCode 0, **shutdownMs 1105** (author claimed 1096) |

Resources: baseline 54.2 MB RSS / 199 Win32 handles / 13 threads → peak (10 concurrent) 160.7 MB / 508
/ 32 → final 69.4 MB / 500 / 11. Growth per session: sockets **1.00** (limit 1.5), Win32 handles
**1.75** (limit 3), message ports **0**, RSS **+15.2 MB** (limit 250), thread growth **−2** (limit 5).

## Acceptance judgement

### #16 — concurrent session and resource exhaustion stress tests

Issue text: *"Test bounded capacity, hundreds of lifecycle iterations, concurrent operations,
recovery after exhaustion, memory/threads/handles; define reproducible limits and report
measurements."*

| criterion (issue text) | met? | evidence I executed |
| --- | --- | --- |
| bounded capacity | **met** | `ST14-05` passed: fills the registry to `SESSION_LIMIT`, the next create is refused with `/Session limit/`, `sessions` stays at the limit, draining returns every slot, re-create succeeds. `ST14-12` passed: a pipelined burst of `limit+8` creates registers no more than the limit. I read both assertions; they test the criterion, not just "a test exists". |
| hundreds of lifecycle iterations | **met** | full scale run: **172 in-process sessions** (A 100, B 10, C 20, D 20, E 25 cycles, F 200 inputs, G 5). 0.25 scale gives 45, which is *not* "hundreds" — I ran scale 1 for this criterion. |
| concurrent operations | **met** | phase B: 10 sessions, `becameReady 10/10`, `crossTalk 0`; assert in `evaluateThresholds` compares success count to that phase's own session count. |
| recovery after exhaustion | **met (capacity)** | phase D: 20/20 exit detected, 20/20 subsequent input rejected, 20/20 recovered with a new session; plus `ST14-05`'s fill→refuse→drain→recreate. Resource-exhaustion (fd) *recovery* was not run — see Not examined. |
| memory / threads / handles | **met, bounded rather than leak-free** | thresholds on sockets (1.5/session), Win32 handles (3/session), message ports (2 absolute), threads (5 absolute), RSS (250 MB). Observed 1.00 socket and 1.75 handle per session — inside the limits, and the harness documents that node-pty 1.1.0 leaks roughly that much per session by construction. |
| define reproducible limits | **met** | `THRESHOLDS` declares **20 limits**, each with a stated reason in comments; a breach prints a machine-readable `BREACH` line and sets exit 1; a *skipped* check is printed separately and is not treated as a pass; an unknown flag exits 64 instead of silently running unasserted. |
| report measurements | **met** | one `RESULT` JSON line with per-phase distributions, handle/thread/RSS samples at phase boundaries, `thresholdInputs`, `thresholds`, `breaches`, `skippedChecks`, `exitCode`. |
| verification gate: forced clean rebuild; independent runner; logs, exit codes, skips, failures; commit/OS/runtime recorded; flaky re-runs; merged main | **met on one machine** | fresh worktree + clean `npm ci`; I am the independent runner; every exit code above is 0 and every suite reports 0 skipped locally; commit/OS/arch/node/dotnet/python recorded; E2E and TK-06 re-run; the commit is `origin/main`. Multi-OS is CI's job and I did not verify it. |

### #19 — real desktop UI interaction tests

Issue text: *"Exercise actual terminal input/output, tabs, splits, resize, focus, settings and process
exit against real PTY bridge. Record browser versus native desktop coverage; packaging remains
deferred."*

All seven named behaviours are driven through the browser against `src/server.js` with **real
shells** (`startApp({ real: true })` → `createRealBackend`), not the scriptable fake. I read each spec
and confirmed the assertion matches the behaviour named.

| criterion (issue text) | met? | evidence I executed |
| --- | --- | --- |
| input / output | **met** | `E2E-05` passed: characters typed into the pane reach a real child and `echo SENTIORA_E2E_OK` is asserted as *visible text* through xterm's screen-reader tree — it can only exist if both halves worked. |
| tabs | **met** | `E2E-07` passed: `Alt+T` produces a second tab with its own session, and the new tab is `aria-selected=true`. |
| splits | **met** | `E2E-13` passed: `Alt+D` → exactly 2 panes, exactly 1 `.pane--active`, active leaf id changed from before, and `document.activeElement` is the xterm textarea. That last assertion is what distinguishes a split from the defect the author described. |
| resize | **met** | `E2E-06` passed: viewport change alters the cols×rows chip and it does not just change locally — the chip is published from the runtime's `observation`/`resize` result (`useTerminalSession.ts`). Child-side truth is separately asserted by `U03`, which makes the fixture print `SIZE:120x40` / `SIZE:40x10` and matches the child's own report; `U03` passed in `test:desktop`. |
| focus | **met** | `E2E-14` passed: `Alt+Shift+ArrowLeft` moves the active pane to a different leaf and `Alt+Shift+ArrowRight` moves it back — both directions, so it is not a one-way cycle. `E2E-13` additionally pins keyboard focus to the terminal textarea. |
| settings | **met** | `E2E-15` passed: toggling screen-reader mode is read back from `GET /api/settings` (server is the source of truth), the panel closes, the app is re-entered through the launch URL, and the checkbox is asserted checked. |
| process exit | **met** | `E2E-16` passed: `exit` typed into a real shell, status bar asserted to match `/exit \d+/` — child exit → runtime → bridge → status bar. |
| record browser vs native coverage; packaging deferred | **partially met** | Browser coverage is recorded and was reproduced (17 Playwright tests). The fake-vs-real-runtime split is stated in `docs/desktop/living-terminal.md`. But that section is titled *"Interaction tests in a real browser (E2E-01..07)"* and documents only 7 tests; the repository now has 17, and E2E-13..17 (splits, focus, settings, process exit, takeover) are not recorded there. Native desktop coverage is **absent** because Tauri packaging is blocked (documented in the same file, §8/§11) — "packaging remains deferred" is met, the coverage record is stale. |

### #4 — M4: MCP, Python and human takeover

Issue text: *"Add MCP adapter and Python client, explicit input ownership transfer and authenticated
remote transport in later slices. Never bypass provider authorization."*

| criterion (issue text) | met? | evidence I executed |
| --- | --- | --- |
| MCP adapter | **met** | `packages/mcp-server` speaks MCP over stdio and maps onto the runtime's JSON-RPC. `MCP-01..05` passed in `test:server`: initialize/tools-list, a real session created→typed→observed→closed through tools, unknown tool/session handled as error results, and **no tool result contains `owner`, `mailbox` or `childMailbox`** (`MCP-04`), i.e. the model is never handed a capability. |
| Python client | **met** | `clients/python/sentiora_client.py`, standard library only. Direct run: `12 checks, 0 failure(s)` — protocol version, real pid, mailbox ≠ owner, echo round-trip, objective state, posted message sequencing, mailbox delivery, handover issuing a new token, old token refused after handover, new owner closes, registry empty. `PY-01` also runs it inside `test:server` and passed. **Caveat:** the node gate asserts `>= 9` passes, not 12 — see finding F1. |
| explicit input ownership transfer | **met** | Cooperative `terminal.handover` (`OW-01..04`, `AGENT-06`, Python self-check) and preemptive `takeover` capability (`TK-01..04`: cannot type, single-use, absent sessions cannot be displaced, displaced owner told `Ownership lost`; `TK-06`: recording boundary between writers). Bridge/UI path: `E2E-17` passed — clicking "Take over" shows "you hold input" and the API reports `takenOver: true`. |
| authenticated remote transport | **met for an authenticated out-of-process transport; not a network listener** | `--socket` (UDS / named pipe) handshake requires a token (`AUTH-08`: refused, connection closed), per-request scope **and** session check (`AUTH-02`, `AUTH-01b`), revocation reaches an already-open connection (`AUTH-04`), and the socket refuses `create`/`grant`/`revoke`/`takeover`/`handover` (`AUTH-05`). It is deliberately local-only: there is no TLS listener, and the design doc argues the operator's tunnel supplies confidentiality. If "remote" is read as "over a network", this is **not met**; that reading is a design decision recorded in `docs/security/remote-transport-threat-model.md`, not an oversight. |
| never bypass provider authorization | **met on the evidence inspected; not a security assurance** | The MCP adapter never returns a capability (`MCP-04`); the socket cannot move authority (`AUTH-05`); `terminal.grant` is owner-only (`AUTH-01`); tokens are scoped and unknown scopes are refused, not dropped (`AUTH-02b`). These are functional tests, not a security review. |

**#4's own outstanding gate.** Its comment thread says the last item it needs is an **independent
security review** of the six shipped security artifacts. I did not perform one. Nothing above should be
read as one, and #4 cannot be closed as "independently verified" on this record.

## Findings

| # | severity | finding | how it was demonstrated |
| --- | --- | --- | --- |
| F1 | minor | The Python gate is weaker than the documented claim: `test/python-client.test.js` asserts `passes.length >= 9`, while the claim and the direct run are **12**. A regression that silently dropped 3 checks would keep `test:server` green. | `test/python-client.test.js:45`; direct run printed 12 PASS lines. |
| F2 | minor | `readiness.md` says "299 passing, 0 failing" and marks the fault suite as CI-enforced at 10. That cannot hold on the two Windows CI cells: `ci.yml` sets `SENTIORA_FAULT_FILL=0` on Windows, so FI-09/FI-10 are **skipped** there (297 pass + 2 skip). The gate is deliberate and documented in `ci.yml` and in the test file; the readiness table does not mention it. | `ci.yml:119-147`; `test/fault-injection.test.js:35-55`; local run had the variable unset and got 10/10. |
| F3 | minor | The desktop interaction-test documentation is stale: `docs/desktop/living-terminal.md` §"Interaction tests in a real browser (E2E-01..07)" documents 7 tests and the 4-fake/3-real split; the repo has **17**, and the five tests added for splits, focus, settings, process exit and takeover are not recorded there. This is the document that would satisfy #19's "record browser versus native coverage". | `living-terminal.md:718-746` vs `e2e/` listing of 17 tests (observed passing). |
| F4 | info | The 0.25-scale run is **45 sessions**, below the "hundreds" the issue names; I therefore also ran the full 1.0 gate (172 sessions) rather than judging the criterion from the smaller run. Also, the "10+ minutes" expectation was pessimistic: 83 s at 0.25, 152 s at full scale on this machine. | Both stress runs above. |
| F5 | info | `STATUS_ACCESS_VIOLATION` did not occur in any run, including the full-scale stress. That is **not** evidence #21 is fixed — the author says the same — and FI-09/FI-10 remain gated on CI Windows. | Absence in all logs; the defect is intermittent by construction. |
| F6 | info | `npm ci` under npm 11 skipped node-pty's and esbuild's install scripts (`allow-scripts` warnings). Nothing failed because of it: the native ConPTY suites passed and the Vite/esbuild build succeeded from prebuilt platform packages. Recorded so a future reader does not mistake the warning for a broken install. | Install stderr; `test:native`, `test:server`, desktop `build` all exit 0. |
| F7 | info | Harmless stderr noise from `node-pty/lib/conpty_console_list_agent.js` (`Error: AttachConsole failed`) during native and stress runs. No test failed; the patch guards this helper. | stderr captured in `test:native` and both stress runs. |

No discrepancy was found in the pass/fail counts themselves: every suite count matches
`readiness.md` and `main-sweep-2026-11-29.md` exactly (with F2's Windows-cell caveat), and the full
stress reproduces 172 sessions / 0 breaches with `shutdownMs 1105` against the claimed 1096.

## Verdict

**pass-with-follow-ups.**

All executed acceptance evidence for #16 and #19 passed on this machine, and the #4 slices that can be
demonstrated by execution are present and asserted by tests that test the named criterion. The
follow-ups are that (a) the Python gate should assert 12, not 9; (b) the readiness count needs the
Windows-cell skip stated; (c) the desktop interaction-coverage record is stale for E2E-13..17; and
(d) #4's independent security review is still outstanding and is not supplied by this record.

## Not examined

This is the part that makes this a review rather than an impression.

- **Security review of #4's artifacts.** Not attempted. It requires threat modelling and adversarial
  reading, not execution, and #4 itself asks for it separately.
- **The CI matrix.** One machine (win32/arm64). The five-OS, Node 22/24 cells and the non-root arm64
  container were not run; I did not inspect their logs.
- **Native desktop coverage / packaging.** Tauri packaging is blocked and no `src-tauri` exists; all
  browser evidence is Chromium via Playwright, not a packaged native app.
- **Resource-exhaustion benches other than lifecycle stress:** `test/bench/fd-exhaustion.mjs`,
  `test/bench/endurance.mjs` (1 h / 8 h / 24 h), `test/bench/conpty-external-kill.mjs`,
  `test/bench/conpty-provider-bench.mjs` were **not** run. #16's "resource exhaustion" axis beyond
  bounded capacity is therefore not covered by my execution.
- **Code correctness beyond the assertions.** I read the tests listed in Scope to check *what they
  assert*; I did not review `src/`, the bridge, or the UI for defects the tests do not target.
- **All other issues** (#1, #2, #3, #5, #7, #17, #21's fix status, #24, #35, #63–#85, …) and the docs
  outside the four files named in Scope.
- **Flake probability.** Two runs of E2E and two of the handover/takeover file; one run of everything
  else. Two clean runs reduce, but do not eliminate, the chance of an intermittent failure.
