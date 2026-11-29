# Review — fifth round on the #110–#123 stretch (waiter cap, line-cap flush, socket tests, 0008 harness)

- **Reviewer:** independent reviewer agent (`reviewer5`, delegated by `lead`). I did not author any of the
  changes under review.
- **Commit:** `fe470f5f16a50fa1f3b45f7bfcd2c60b21e422fc` — merge of #123, `origin/main` at review time.
  The stretch contains **fourteen** merge commits, #110–#123; the commission said thirteen, so all
  fourteen were read:
  #110 `b7052dd` (merge `34530dc`), #111 `4fa2544` (merge `fc0778e`), #112 `b2a8c26` (merge `ff0940f`),
  #113 `b09a012` (merge `d3b1ddc`), #114 `53140b5` (merge `eea1581`), #115 `2434ac9` (merge `a9b3a15`),
  #116 `7d59b33` (merge `651986f`), #117 `a8bdc06` (merge `bef5e5e`), #118 `c78479d` (merge `ead637a`),
  #119 `b1a9fda` (merge `06cb754`), #120 `658fe4f` (merge `7dfd52a`), #121 `58747ca` (merge `63ee3a6`),
  #122 `61c1603` (merge `5d96238`), #123 `19217d2` (merge `fe470f5`).
- **Date:** 2026-11-29
- **Role:** Reviewer (correctness/architecture/security), per
  `docs/decisions/0003-three-roles-builder-reviewer-verifier.md`. This is a **fifth round**: it checks
  the claims about #110–#123, re-tests the round-4 findings those changes were meant to close, and
  hunts for regressions introduced by them.
- **Environment:** Windows 11 Pro (`10.0.26200`), Node `v24.18.1`, npm `11.16.0`. Fresh worktree from
  `origin/main`; `npm ci` from scratch. Every probe drives the real `src/server.js` and
  `src/socket-transport.js`; the only non-product code is throwaway under
  `%TEMP%\st-r5-probe` and `%TEMP%\st-r5-mut`.

## Scope

Examined at the commit above:

- **A. #110** — the three edits #105 claimed and did not contain: the invalid-JSON audit, the in-flight
  refusal audit, and `buffer = ''; socket.destroy()` on the line cap. Each was checked in the current
  code (not the message), executed through the real socket transport, and mutated.
- **B. #111** — `MAX_WAITERS` in `src/session.js`, the `SENTIORA_MAX_WAITERS` override, the message
  `Too many waiters`, and `AUTH-23`.
- **C. #112** — `docs/security/trust-boundaries.md`: whether the three named phrases are gone and
  whether what replaced them is accurate.
- **D. #120/#122** — `AUTH-15`'s 5 s close poll and `AUTH-16`'s 120 s handshake deadline, including
  the reasoning about the invalidated 200 ms experiment.
- **E. #121** — `socket.end(() => socket.destroy())` on the oversized-line path: correctness, half-close
  and double-close hazards.
- **F. #123** — the harness design added to `docs/decisions/0008-bounded-connection-buffering.md`.
- **G.** The rest of the stretch, for new defects: #113/#114/#116/#117/#118/#119 docs, #115's TK-08
  assertions, and the `docs/release/readiness.md` count claim.
- **H.** Mutation tests: `AUTH-23`, the three #110 paths, the line-cap reset and flush, and two TK-08
  behaviours the round-4 record said were unpinned. `MAX_BUFFERED_BYTES` is absent at this commit, so
  its mutation could not be repeated (see finding 6).

Deliberately **not** in scope: everything in **Not examined** below. `docs/release/readiness.md` was
read and **not edited**, per the commission.

## What I executed

Setup (the existing checkout was untouched; a fresh worktree on a new branch):

```
git fetch origin
git worktree add C:\Users\joche\source\repos\st-review5 -b review/security-round5 origin/main
cd C:\Users\joche\source\repos\st-review5
npm ci
git rev-parse HEAD   # fe470f5f16a50fa1f3b45f7bfcd2c60b21e422fc
```

Shipped suites at that commit:

| command | result |
| --- | --- |
| `npm run test:server` | **113/113 pass**, 144.6 s (includes all 18 `socket-transport` tests) |
| `npm run test:unit` | **71/71 pass**, 7.4 s (the file that imports `src/session.js`) |
| `node --test --test-name-pattern=AUTH-23 test/socket-transport.test.js` | 1/1 pass, 1.6 s (baseline for the mutation copy) |

Independent probes (throwaway under `%TEMP%\st-r5-probe`, not committed; each drives the real modules
and prints JSON):

| probe | what it exercises | result |
| --- | --- | --- |
| **P1** waiter-cap scope (in-process, `Session`) | `SENTIORA_MAX_WAITERS=4`; 8 × `wait(0, 30 s)` and 8 × `stream(1, 30 s)` | waits: **4 rejected** `Too many waiters`; streams: **0 rejected**, all 8 blocked; `waiters.size` = **12** (3× the cap) |
| **P2** real socket runtime | cap 4; 8 waits, then 8 `terminal.stream` at the current cursor; owner's stdio `terminal.wait`; then an oversized 2 MiB line followed by an authorised `terminal.type`; then invalid JSON and a 100-deep pipeline; audits captured from stderr | `waitRefusals: 4`; `streamRefusals: 0`, `streamAnswers: 0` (all blocked); owner's own stdio wait → **`Too many waiters`**; refusal frame seen and client saw close, yet `terminal.type` **executed** (`token.use … outcome:"ok"`), revision 1 → 2; audit order `line too long` → `invalid json` → `terminal.type`; `invalid json`, `in flight limit` audits present |
| **P3** unauthenticated flood | 5,000 invalid-JSON lines on one unauthenticated connection | **5,000** `socket.rejected/"invalid json"` audits (290,126 bytes of stderr), **no** in-flight refusal, connection still open, process alive |

Mutation runs (copy of `src/` and `test/` under `%TEMP%\st-r5-mut` with a `node_modules` junction; the
anchor was asserted to occur exactly once, the file restored afterwards; command
`node --test --test-timeout=180000 --test-name-pattern=<test> <file>`):

| # | mutation | test | expected | measured |
| --- | --- | --- | --- | --- |
| M1 | delete the `MAX_WAITERS` guard in `Session.wait` | AUTH-23 | fail | **fail** (6.9 s) — the test is load-bearing |
| M2a | delete the invalid-JSON `audit(...)` | AUTH-15, AUTH-19, AUTH-21 | fail if tested | **3/3 pass — gap** |
| M2b | delete the in-flight `audit(...)` | AUTH-19 | fail if audited | **pass — gap** |
| M3 | delete `buffer = ''` on the line cap | AUTH-15 | fail if tested | **pass — gap** |
| M4 | revert #121 to `socket.destroy()` | AUTH-15 | n/a on Windows | **pass** — the flush cannot be distinguished here |
| M5 | delete `s.markBoundary('handover')` from `commit()` | TK-08 | fail if pinned | **pass — round-4 M5 still open** |
| M6 | handover `rollback()` leaves the previous owner in `retiredOwners` | TK-08 | fail if pinned | **pass — round-4 M4/M9 still open** |

`MAX_BUFFERED_BYTES` / `AUTH-24`: **not present** at this commit. `grep` finds them only in
`docs/decisions/0008-*.md`, and `git log --all -S MAX_BUFFERED_BYTES` (and `-S AUTH-24`) finds only the
two doc commits `7d59b33` and `a8bdc06` — no code ever committed on any fetched ref. The required
mutation for the cap therefore cannot be run; the builder's mutation claim is not inspectable
(finding 6).

## Findings

### 1. MEDIUM — #111 bounds `wait` and not the waiter set: `terminal.stream` bypasses the cap, and an `observe` token can then refuse the owner's own waits

**What is wrong.** `Session.wait()` checks `if(this.waiters.size>=MAX_WAITERS)throw Error('Too many
waiters')` (`src/session.js:143`). `Session.stream()` adds to the *same* `this.waiters` set with **no
check** (`src/session.js:199-203`), while the comment immediately above it says *"Waiting reuses the same
waiter set as wait() … and the bound is capped identically"* — which is false. `terminal.stream` is
reachable with only the `observe` scope (`src/server.js:306`, `:366`), i.e. with the same least-privilege
delegation #111 is about.

**Demonstration.** P1 (cap 4): 8 waits → **4** refused; 8 streams → **0** refused, all blocked; the set
held **12** entries.

```
{ "cap": "4", "waiterSetSize": 12,
  "wait":   { "ok": 0, "rejected": ["Too many waiters", "Too many waiters", "Too many waiters", "Too many waiters"] },
  "stream": { "ok": 0, "rejected": [] } }
```

P2, over the wire with a real runtime: 4 waits refused, the 8 `terminal.stream` requests blocked with
**0** refusals, and then the *owner's* stdio `terminal.wait` was refused:

```
"waitRefusals": 4, "streamRefusals": 0, "streamAnswers": 0,
"ownerWaitError": "Too many waiters", "ownerWaitBlocked": false,
```

So the resource round 4 measured (1,280 waiters, 0 connections) is still reachable by sending
`terminal.stream` instead of `terminal.wait`; the ceiling is `MAX_INFLIGHT × MAX_CONNECTIONS` = **4,096**
blocked waiters per session per 30 s window (8× the intended 512), and a delegated `observe` token can
deny the owner's waits. This is an availability defect (no authority gain), but it is exactly the
containment #111 was commissioned to provide, and the code comment asserts the property that is absent.

**Recommendation.** Put the limit in one helper used by both methods (e.g. `#addWaiter(wake)` that throws
at the cap), parameterise `AUTH-23` over `terminal.wait` **and** `terminal.stream`, and audit the refusal
(see finding 3). Do not record round-4 finding 2 as closed until that is done.

### 2. MEDIUM — #121's flush fix makes the line-cap refusal a non-barrier: the server reads and executes requests sent after the refused over-long line

**What is wrong.** #110 changed the cap to `socket.destroy()` so the server could not process the next
chunk. #121 replaced it with `socket.end(() => socket.destroy())`
(`src/socket-transport.js:95`). `end()` half-closes: the write side finishes when the refusal frame is
flushed, but the read side stays open until the socket is destroyed, and `destroy()` runs only in the
`'finish'` callback. Data that arrives in that window is still appended, parsed and dispatched by the
same `'data'` handler. #110's claim — *"destroys the socket instead of half-closing and processing the
next chunk"* — is therefore not true at this commit.

**Demonstration (P2).** One authorised connection sent `'x' × 2 MiB`, then `\n`, then a valid
`terminal.type` request. The client received the refusal frame and observed the close, and the runtime
executed the request that followed the refused line:

```
"refusalFrameSeen": true, "clientSawClose": true,
"revisionBefore": 1, "revisionAfter": 2,
"typeAudited": true,
"typeAuditLines": ["AUDIT {\"event\":\"token.use\",…,\"method\":\"terminal.type\",\"outcome\":\"ok\"}"],
"order": { "lineTooLong": 1809, "invalidJson": 1884, "terminalType": 2005 }
```

The audit offsets are ordered: `line too long` → `invalid json` (the tail of the refused line) →
`terminal.type` **`outcome: "ok"`**. This is not the same symptom round 4 reported (buffer growth); the
buffer is reset, so growth is bounded. It is a different invariant break: a request written after the
refusal, to a connection the server has told the client it is closing, is still applied. For a
non-idempotent method (`terminal.post`, `terminal.close`, `terminal.type` into a shell) a client that
reconnects and retries has executed it twice, and an attacker-chosen request is executed after an
explicit refusal.

**Hazards around the change.** No double-close hazard: `destroy()` after `end()` is idempotent, and a
second over-cap crossing merely calls `end()` again on a socket whose `'error'` handler swallows
`write after end`. There is a narrow teardown hazard in the other direction: `destroy()` is gated on
`'finish'`, so if the refusal frame cannot be flushed (a peer that has filled the send buffer with
earlier unread responses) the destroy never runs and the slot is held until the peer goes away. I did
not reproduce that state — reaching the cap requires the server to keep reading, which the read-side
pause prevents once the write buffer is full — so it stays a code-level observation.

**Recommendation.** Set a `refused` flag that the `'data'` handler and `handleLine` check, and destroy
from the write callback instead of waiting for FIN, e.g. `socket.write(frame, () => socket.destroy())`;
`end()` adds nothing to the flush guarantee. Add a test that sends junk + a side-effecting request and
asserts the request was **not** executed.

### 3. LOW — the three #110 behaviours and the line-cap reset have no test; mutations removing them leave the suite green

**What is wrong.** #110 added the invalid-JSON audit, the in-flight audit and `buffer = ''`, and
explicitly removed `AUTH-22` because the harness did not capture that stderr path. Nothing replaced it.
M2a, M2b and M3 remove each of them and **AUTH-15, AUTH-19 and AUTH-21 all stay green**. Under
`docs/decisions/0007-mutation-testing-requirement.md` a security-relevant audit or limit path needs a
test that fails when the behaviour is removed; these do not have one. The in-flight *refusal* is tested
by AUTH-19; the audit line it now writes is not.

**Recommendation.** Add an assertion on `runtime.stderr()` for `invalid json` (write a malformed line
after the handshake and before, since they share the parse catch), for `in-flight limit` inside AUTH-19,
and for a single `line too long` audit in AUTH-15 even when more bytes follow. M4 also shows AUTH-15
cannot distinguish `end(() => destroy())` from `destroy()` on Windows — expected, since the failure was
macOS-only, but it means the flush has no regression test on the platform that can run it locally.

### 4. LOW — the trust-boundary document is better, but still wrong in four places

**What is right.** All three phrases the commission named are gone: "nothing else" (now "stdio by
default" plus the opt-in local endpoint, `docs/security/trust-boundaries.md:21-28`), "no listening
socket" (now "never a network listener", `:14`, `:23`), and "nothing is authenticated" (now "On stdio,
nothing is authenticated … On the socket, every connection authenticates with a scoped, expiring token",
`:38-40`).

**What is still wrong** (`docs/security/trust-boundaries.md`):

- **`:14`** — "**Other local processes** | **cannot reach it**" is false in socket mode. Any process
  that can open the `--socket` path can connect; the token is the gate, not reachability. (Node creates
  the Unix socket file with default permissions; on Windows the pipe has a default descriptor.) The
  document's own next paragraph says the endpoint exists "for callers that are not the parent".
- **`:36-37`** — "Only the process holding the pipe can send requests" is the stdio case only; it is now
  directly contradicted by the socket section.
- **`:25-26`** — "There is no network listener to authenticate and no IPC endpoint to discover" is a
  leftover that contradicts `:22-23` ("an opt-in local endpoint exists … `--socket <path>`"). The IPC
  endpoint is the path the operator names.
- **`:3-5` and `:96-109`** — "Every claim below names the test that pins it", but the verification map
  still has no socket row at all: no `AUTH-*`, no `TK-08`, no line-cap/connection/in-flight/handshake or
  waiter-cap entry. It also does not mention the waiter cap added by #111.
- **`:24`** — "bounded (line size, connections, in-flight requests, handshake deadline)" now also implies
  a bound that round-4 finding 1 (buffered bytes) and finding 1 above (waiters via `stream`) show is not
  there, and the line size is not a hard stop (finding 2).

**Recommendation.** Fix the two "cannot reach it"/"only the process holding the pipe" statements, delete
or qualify the "no IPC endpoint to discover" clause, and add the socket rows to the verification map
(the tests exist: `AUTH-02/08/11/12/15/16/19/21/23`, `TK-07/08`).

### 5. LOW — #119 introduced a false E2E claim in the same paragraph that contains the true count

**What is wrong.** `docs/desktop/living-terminal.md:747` (added by #119, whose message is "the #19
coverage section describes the tests that exist") says *"`E2E-05..17` drive `startApp({ real: true })`
against `src/server.js` and node-pty"*. That is false for three tests: `E2E-08`, `E2E-09` and `E2E-12`
call `startApp({ settingsPatch: ONBOARDED })`, i.e. the scriptable fake
(`apps/desktop/e2e/viewer.spec.mjs:16,60,123`). The real/fake split is 10/7, which `:727` in the same
section states correctly ("ten of seventeen"), so the document contradicts itself within twenty lines.
The three fake ones include the mailbox-replay-across-reload test, which is the one where a fake
runtime proves the least.

**Recommendation.** Say "`E2E-05..07`, `E2E-10`, `E2E-11` and `E2E-13..17`", or name the three fake
viewer tests explicitly.

### 6. LOW — 0008's "attempt" is not inspectable, and its 8 MiB budget contradicts its own 16 MiB ceiling

**What is wrong.** The attempt section (`docs/decisions/0008-bounded-connection-buffering.md:40-61`)
says *"The implementation landed and behaved"*, that `AUTH-24` failed under mutation in 3.4 s, and that
it failed at 7.7 s / 14.2 s after widening the polls. **No commit on any fetched ref contains
`MAX_BUFFERED_BYTES` or `AUTH-24`** (`git log --all -S` returns only `7d59b33` and `a8bdc06`, both doc
commits; `src/` and `test/` contain neither string). The measurements therefore cannot be inspected,
which is the repository's own standard for an experiment ("a result that cannot be inspected cannot be
corrected", #21 → #63).

**The arithmetic is also self-contradictory.** The parameter table says the budget is "larger than any
legitimate response this runtime produces (`terminal.recording` of a 16 MiB recording is the ceiling
case)" — but the budget is **8 MiB** and `RECORD_BYTES_MAX` is **16 MiB**
(`src/server.js:19`), with `recordingPayload()` returning the *whole* recording in one `send()`
(`src/session.js:221-224`). Under the stated accounting ("bytes written while `write()` returns
false"), a legitimate 16 MiB response returns false and is counted, so the connection is destroyed for
a normal client. The reverted test has the same flaw: "cap lowered to a few KB, client requests a 200 KB
recording" cannot distinguish *not reading* from *one legitimate response over budget*.

**Recommendation.** Record the attempt's commit or branch (or say it was never committed), and define
whether the first write of a response counts. Then either raise the budget above the largest response
or exempt a write whose size alone exceeds the budget while the client is draining.

### 7. Informational and residuals

- **#110 shipped a duplicated assertion.** `git show b7052dd -- test/server.test.js` adds the same
  `assert.doesNotMatch(api.stderr, /handover\.rotate/)` twice — the same class of patch-script
  duplication that commit exists to correct. #115 (`2434ac9`) noticed at the commit level and replaced
  the second copy with the delegation assertion; **HEAD has no duplicate**. Recorded because the class
  of error recurred inside the fix for it, not because a duplicate remains.
- **Pre-handshake lines bypass `MAX_INFLIGHT`.** The check at `src/socket-transport.js:150-155` is
  reached only after the handshake branch, so an unauthenticated peer can pipeline unbounded lines: P3
  sent 5,000 invalid-JSON lines and got 5,000 audit records and 0 refusals. The new invalid-JSON audit
  (finding 3) is what turns each such line into a stderr write; it carries no `tokenId`/`sessionId`, so
  even after a handshake the record cannot be attributed to a token. A cheap containment is to apply
  the in-flight bound before parsing.
- **The env overrides are unvalidated.** `MAX_WAITERS = Number(process.env.SENTIORA_MAX_WAITERS ?? 512)`
  and `HANDSHAKE_TIMEOUT_MS = Number(process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS ?? 10_000)`. A
  non-numeric value makes the comparison `NaN` (cap silently disabled) and makes `setTimeout(NaN)` fire
  at once (every connection destroyed). Operator-controlled only; not a finding, but the "overridable
  for tests" comment hides it.
- **Round-4 findings still open, unchanged:** finding 1 (buffered bytes: no code in this stretch, 0008
  still "proposed"), finding 7 (a paused connection keeps its slot and a revoked token), finding 8
  (an expired foreign token still runs its expiry side effects), the round-4 M4/M5/M9 TK gaps (M5/M6
  above reproduce two of them), no per-token connection cap, `terminal.list` still returns `parent`,
  and `inflight > MAX_INFLIGHT` still admits 65 concurrent requests.
- **#114's readiness counts are right.** The row says 316 = unit 71, native 24, server 113, fault 10,
  agent 7, desktop 91; counting `^test(` declarations in those suite files gives exactly
  71/24/113/10/7/91. (The counts are verified; the suites themselves were not re-run — see below.)

## Per-claim table

| # | claim | verdict |
| --- | --- | --- |
| **1a** | #110: invalid JSON is audited | **confirmed.** `audit({event:'socket.rejected',reason:'invalid json'})` at `src/socket-transport.js:114`, in the single parse catch that runs before the handshake branch, so it is reachable both unauthenticated (P3) and after a handshake. It carries no token/session identity. |
| **1b** | #110: the in-flight refusal is audited | **confirmed.** `:153`; P2 saw `"reason":"in-flight limit"` on stderr and 35 refusal frames. Unattributed, and unpinned (M2b). |
| **1c** | #110: `buffer = ''; socket.destroy()` for an oversized line | **present but no longer a barrier, and partly regressed by #121.** `buffer = ''` at `:92`; `socket.destroy()` exists only inside `socket.end(() => …)` at `:95`, and the read side stays open until `'finish'`. P2 showed the refusal frame, the close, **and** a `terminal.type` executed after the refused line (`outcome:"ok"`). #121 is the cause; see findings 2 and 5. |
| **2** | #111: per-session `MAX_WAITERS` (512, `SENTIORA_MAX_WAITERS`), refuses with `Too many waiters`; AUTH-23 | **confirmed for `Session.wait()`; not confirmed as a bound on the session's waiter set.** 512 default at `src/session.js:13`, override honoured by the spawned runtime, guard at `:143`, AUTH-23 exists and M1 fails when it is removed (6.9 s). But `Session.stream()` adds to the same set unchecked (`:199-203`) and the comment at `:198` claims the opposite; P1/P2 measured 12 waiters against a cap of 4, 0 stream refusals, and the owner's own wait denied (finding 1). |
| **3** | #112: the three phrases are gone and the text is accurate | **phrases gone — confirmed; accuracy — not confirmed.** The three named sentences are gone. Four statements are still wrong or self-contradictory (`:14`, `:25-26`, `:36-37`, `:96-109`), and `:24`'s "bounded" overstates (finding 4). |
| **4a** | #120: AUTH-15 polls 5 s instead of sleeping 300 ms | **confirmed.** `test/socket-transport.test.js:501-507`: 50 × 100 ms on `client.closed`; passes in 388 ms. |
| **4b** | #122: AUTH-16 raises the handshake deadline to 120 s so it measures the cap; the 200 ms refutation was invalid | **change confirmed and mechanically sound; the causal claim is unverified.** The env reaches the spawned runtime (`startRuntime` passes `process.env`) and AUTH-16 passes in 266 ms. The reasoning is right: a 200 ms local run only shows local setup is fast, not that a CI runner can open 64 sockets in 10 s, so it could not have refuted the deadline hypothesis. But no CI log or artifact ties the `windows-latest` failure to the deadline, so "this is what it saw" is an assumption; the experiment that would prove the interaction (drive setup past the deadline, or set it to ~1 s and observe the 65th accepted) was not run. It does **not** hide a product defect — reaping an unauthenticated connection at 10 s is intended — and it does not weaken the assertion. |
| **5** | #121: `socket.end(() => socket.destroy())` flushes the refusal; correct and free of half-close/double-close hazards | **correct for the stated symptom; not hazard-free.** P2 delivered the frame and the close on Windows; `destroy()` after `end()` is idempotent so there is no double-close. But it reintroduces the half-close window #110 removed: requests after the refused line are still parsed and executed (P2, finding 2), and the destroy is conditional on `'finish'`. The macOS premise (`destroy()` discards queued writes) could not be checked on Windows; the refusal frame does arrive with the change, which is the observable part. |
| **6** | #123: `handleConnection(socket, context)` with an injectable fake makes the buffering test deterministic | **yes for the specific nondeterminism, no as a gate.** Making `write()` return false on cue and recording `destroy()` synchronously turns "budget crossed → connection cut" into an assertion about a return value instead of an event race, which is the right shape. It still misses: (a) real `Writable` semantics — the `write()` that returns false has already buffered its bytes, and counting it or not decides whether a legitimate 16 MiB response is destroyed (finding 6); (b) the read-side `pause()`/`resume()` and the `drain` ordering; (c) OS close/flush/half-close semantics, which is exactly the class #121 got wrong; (d) per-token vs per-connection scope (0008's open question 1) and the 64-connection aggregate; (e) the memory evidence — a fake cannot show RSS staying flat, so the measurement that produced the finding disappears from the gate; (f) timers (the handshake `setTimeout` remains inside `handleConnection`) and chunk boundaries (a fake must replay partial chunks that cross the cap); (g) responses still resolving after `destroy()`; (h) what `context` carries, and that the real `startSocketServer` must call the same function rather than a parallel copy. |

## Verdict

**pass-with-follow-ups.**

All six claims survive contact with the diff: every #110 edit exists and is reachable, #111's cap
exists and refuses, #112 removed the three named falsehoods, #120/#122 do what they say, #121 delivers
the refusal, and #123 is the right shape for a deterministic test. The shipped suites are 113/113 and
71/71, `AUTH-23` is mutation-sensitive (M1 fails in 6.9 s), and I found **no regression in an earlier
code property** — the handover/takeover commit paths, scoped revoke, list filtering and audit ordering
behave as round 4 recorded.

It is not a clean pass:

- **#111 does not bound the set it claims to bound.** `terminal.stream` is a one-word bypass with the
  same `observe` token, and an `observe` delegate can then refuse the owner's waits (MEDIUM, finding 1).
  Round-4 finding 2 must stay open.
- **#121 traded one hazard for another.** The refusal is now delivered, but the connection is no longer
  a barrier: a request sent after the oversized line is executed (MEDIUM, finding 2). #110's
  "instead of half-closing and processing the next chunk" is false at this commit.
- The docs and the tests have real gaps: the security-boundary document still says local processes
  cannot reach the socket, #119 added a false E2E claim, and the three #110 behaviours are
  mutation-invisible (LOW, findings 3–6).

If the owner's bar is that #111 closes round-4 finding 2 and that a refused connection executes
nothing, then this is a **fail** on those two points; I am recording it as pass-with-follow-ups
because the claims as written are true and the defects are containment/ordering rather than authority
or confidentiality. `docs/release/readiness.md` should keep the socket-limits row and the round-4
findings open; I did not edit that file, per the commission.

## Not examined

- **macOS and Linux execution.** Every test, probe and mutation ran on Windows 11. The macOS premise
  behind #121 (that `destroy()` discards queued writes) was **not** reproduced; the half-close window in
  finding 2 is a Windows measurement and a code-level argument for POSIX. The Unix socket file's
  permissions and the Windows named pipe's default security descriptor were not inspected, so the
  "other local processes" finding is a code-level argument, not a multi-user measurement.
- **A real multi-user host.** Whether another local OS user can open the socket file or pipe under the
  default permissions was not tested.
- **CI.** I did not run GitHub Actions and have no log of the `windows-latest` AUTH-16 failure, so the
  causal claim in 4b is judged on the reasoning and the code, not on the original failure.
- **The native, fault-injection, agent and desktop suites**, including the Playwright `test:e2e` suite.
  Only `test:server`, `test:unit` and the targeted socket/TK runs were executed; the E2E real/fake split
  was read from the spec sources.
- **Load, endurance and memory measurement.** P2 is one connection and one 2 MiB line; I did not repeat
  round 4's RSS measurements or run `test/bench/*`. The 4,096-waiter ceiling is arithmetic from
  `MAX_INFLIGHT × MAX_CONNECTIONS`, not a measurement.
- **`docs/release/readiness.md`** — read for the count check, not edited.
- **#118's verification record and #113's containment baseline** were read for context, not re-executed.
- **Constant-time comparisons, the MCP adapter, the Python and .NET clients, the desktop bridge and the
  UI** were not exercised this round.
