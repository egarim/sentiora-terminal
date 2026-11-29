# Review — M4 acceptance for #4 (MCP, Python, human takeover)

- **Reviewer:** Independent Reviewer (`reviewer-m4`, a delegated agent). I did not author any of the
  changes, tests, or summaries under review.
- **Commit:** `8c4b8bd65ce2e574a9e5b6e59a6e2c83d6db3705` — `origin/main`, merge of #144 ("wire and widen
  the seam guard, correct the readiness figures"). Fresh worktree, `npm ci` from scratch.
- **Date:** 2026-11-29
- **Role:** Reviewer (correctness/architecture/security) / acceptance, per
  `docs/decisions/0003-three-roles-builder-reviewer-verifier.md`.
- **Environment:** Windows 11 Pro (`10.0.26200`), Node `v24.18.1`, npm `11.16.0`, Python `3.14.7`,
  .NET `10.0.400`. Every runtime measurement drove the real `src/server.js` over its real stdio or
  real named pipe; probes and mutations were throwaway under `%TEMP%\st-m4-probe` and were restored.

The acceptance criteria below are taken from the **issue text** (`gh issue view 4`), including the
owner's "Detail for human takeover" comment — the only place the issue states what "done" means. They
are not taken from `docs/release/readiness.md`, the builder's summary comments, or the earlier
reviews. Where a builder claim is quoted, it is checked against the assertion, not the test name.

## Scope

Examined at the commit above:

- **MCP adapter** — `packages/mcp-server/index.mjs`, `test/mcp-server.test.js`, `MCP-01..05`: does the
  suite speak the protocol against the real runtime, and does `MCP-04` actually contain a capability?
- **Python client** — `clients/python/sentiora_client.py`, `selfcheck.py`, `test/python-client.test.js`,
  `PY-01`: run it, and establish that it drives `src/server.js` and a real PTY.
- **Human takeover** — `test/handover.test.js` (`OW-01..04`, `TK-01..06`), `test/server.test.js`
  (`TK-07`, `TK-08`), `test/agent-client.test.js` (`AGENT-06`, `AGENT-07`), `apps/desktop/e2e/
  behaviours.spec.mjs` (`E2E-17`), `apps/desktop/bridge/session-bridge.js`; read every assertion.
- **Scopes** — `AUTH-*` in `test/socket-transport.test.js`, `test/tokens.test.js`, `test/handover.test.js`
  and `SCOPE_FOR_METHOD` in `src/server.js`; adversarial attempts against an `observe`-only token.
- **Audit** — the transport's audit calls in `src/socket-transport.js` and the `#92` closure claim that
  each has a mutation-sensitive test; two mutations were applied and reverted by me.
- **The `#92` residuals** the earlier rounds recorded (`takeover.rotate` ids, `MCP-04`'s regex), checked
  for current state rather than re-reported as new.

Deliberately **not** in scope: the items in [Not examined](#not-examined).
`docs/release/readiness.md` was read and **not edited**, per the commission.

## What I executed

Setup:

```
git fetch origin
git worktree add C:\Users\joche\source\repos\st-review-m4 -b review/m4-acceptance origin/main
cd C:\Users\joche\source\repos\st-review-m4
npm ci
git rev-parse HEAD          # 8c4b8bd65ce2e574a9e5b6e59a6e2c83d6db3705
```

Shipped suites and clients:

| command | result |
| --- | --- |
| `npm run test:server` | **124/124 pass**, 148.8 s (includes `handover.test.js`, `mcp-server.test.js`, `python-client.test.js`) |
| `npm run test:unit` | **73/73 pass**, 7.5 s |
| `npm run test:agent` | **7/7 pass**, 10.0 s |
| `node --test --test-name-pattern=MCP test/mcp-server.test.js` | **5/5 pass**, 3.7 s |
| `python clients/python/selfcheck.py .` | **PYTHON CLIENT SELF-CHECK PASSED: 12 checks, 0 failure(s)** |
| `dotnet run --project clients/dotnet/Sentiora.ContractCheck -- .` | **17/17 PASS**, `CONTRACT CHECK PASSED in 2927ms`, `host shutdown: 1045ms forced=False` |

Negative control for the MCP "real runtime" question:

| probe | result |
| --- | --- |
| `SENTIORA_SERVER=<nonexistent> node --test --test-name-pattern=MCP-03 test/mcp-server.test.js` | **fails**: `terminal_create returned an error: runtime exited (code=1 signal=null) before answering`. The adapter spawns the configured server path; `MCP-03` is not backed by a stub. |

Independent probes (throwaway, not committed; each drives the real runtime):

| probe | what it does | result |
| --- | --- | --- |
| **P1 `scope-probe.mjs`** | real `--socket` runtime, real named pipe; `observe`-only token; 18 methods attempted, including `terminal.type`/`key`/`resize`/`close` once with the **real owner token supplied in `params`** | Observe/stream/list work; **every** input/record/mailbox/authority method refused `-32001`: `Insufficient scope`, `Insufficient scope: terminal.close requires input`, `Method not available to a delegated token: terminal.grant/revoke/handover/takeover/create`. Owner still types afterwards. |
| **P2 `handover-race-probe.mjs`** | real PTY, `--raw-echo` fixture; old-owner `terminal.type` **pipelined in one stdin write** with `terminal.handover`; then both owners type at the same instant; then old owner tries `resize`/`recording`/`close` | 6 runs: the in-flight type was applied before the rotation once and refused `Ownership lost` five times; the new owner typed **once**, the old owner's simultaneous type **zero** times; the PTY echoed `AA`×1, `BB`×1, `CC`×0, `DD`×0. Old `recording`/`close` → `Ownership lost`; old `resize` → **`Resize denied`** (F3). |
| **P3 `capability-probe.mjs`** | `takeover` capability used as the `owner` token; then a hand-back chain A→B→C | capability → `terminal.type` "Input ownership required", `resize` "Resize denied", `close` "Ownership required"; chain works, C types, A and B get `Ownership lost`. |

Mutations (applied to the worktree, the test run, then the file restored and the worktree checked
clean with `git status --porcelain`):

| # | mutation | test | expected | measured |
| --- | --- | --- | --- | --- |
| M1 | delete `audit({reason:'unknown token'})` (`src/socket-transport.js:151`) | `AUTH-32` | fail | **fail, 66 ms** (`the refusal must be audited, saw []`) |
| M2 | delete `audit({reason:'handshake timeout'})` (`:68`) | `AUTH-21` | fail | **fail, 1068 ms** (stderr no longer matches `/handshake timeout/`) |
| M3 | `Session.input` accepts the takeover capability as owner (`src/session.js:130`: `owner!==this.owner && owner!==this.takeoverCapability`) | full `test/handover.test.js` (15 tests) | expected fail if "the capability cannot type" is pinned | **15/15 pass — the claim is unpinned** (F2) |

M1 and M2 confirm the `#92` closure claim for the two audit lines I chose; M3 is the counter-example
to the issue's claim that `TK-01` pins "the capability cannot type".

## Per-criterion table

Each row names the test or command that is supposed to assert the criterion, and the assertion I read
(not the test name).

| # | criterion (issue text) | test / command, and the assertion read | verdict |
| --- | --- | --- | --- |
| 1 | **Add MCP adapter** | `MCP-01` asserts `protocolVersion`, `capabilities.tools`, `serverInfo.name`; `MCP-02` asserts the six tool names; `MCP-03` creates `process.execPath` + fixture and asserts a real `pid > 0`, `FIXTURE READY`, `ECHO:MCP-OK`, close, empty list; `MCP-04` asserts no `"owner"`/`"mailbox"`/`"childMailbox"` in three results; `MCP-05` asserts `isError` results and a live adapter afterwards. Runs against the real `src/server.js` (negative control above). All 5 pass. | **met** |
| 2 | **Add Python client** | `python clients/python/selfcheck.py .` → 12 `PASS` lines, exit 0. It calls `SentioraClient.start(src/server.js)`, creates a real PTY (`pid > 0`), round-trips `echo PY-OK`, mailbox post/drain, handover, stale-token close refused, new owner closes, registry empty. `PY-01` asserts **exactly** 12 pass lines, not a floor. | **met** |
| 3 | **Explicit input ownership transfer** | `OW-01` asserts a different token, stale type and close both `/Ownership lost/`; `OW-02` asserts the new owner types, resizes and closes; `OW-03` asserts a refused handover rotates nothing; `OW-04` asserts retired → `Ownership lost`, stranger → `Input ownership required`; `AGENT-06` asserts the new handle types and the old handle's close rejects. | **met** |
| 4 | **Human takeover moves the keyboard** | `TK-01` asserts the new owner's `terminal.type` returns a result and the displaced owner's returns `/Ownership lost/`; `TK-07` does the same after an undelivered takeover and retry; `AGENT-07` asserts the agent's `sendLine` rejects `/Ownership lost|ownership/i`; `E2E-17` clicks "Take over", asserts the status bar shows **you hold input** and the API reports `takenOver: true`. P3 confirms the capability itself cannot type. | **met** |
| 5 | **"the capability cannot type — it only converts itself into an owner token (TK-01)"** | `TK-01` never passes `session.takeover` to `terminal.type`/`resize`/`close`. `TK-03` tries `''`, `'guessed'`, the owner and the mailbox — not the takeover capability. Mutation M3 (accept the capability as owner) leaves `handover.test.js` **15/15 green**. The behaviour is correct (P3 refuses all three) but **no shipped test pins it**. | **not met** (test claim false; behaviour correct — F2) |
| 6 | "it is single-use (TK-02)" | `TK-02` asserts the second `terminal.takeover` with the same capability gives `/Takeover capability required/`. | **met** |
| 7 | "a session created without it cannot be displaced (TK-03)" | `TK-03` asserts `session.takeover === undefined` and refuses four candidate capabilities. | **met** |
| 8 | "the displaced owner is told `Ownership lost` (TK-01, OW-04)" | `TK-01`, `OW-01`, `OW-04`, `AGENT-06`, `TK-07`, `TK-08` all assert it for `terminal.type`/`close`; P2 also gets it for `recording` and `close`. **`terminal.resize` returns the generic `Resize denied`** for the retired token (F3). | **met for the keyboard; not uniform** |
| 9 | **"tests where both sides type at the moment of a handover show one writer and no lost or repeated key"** (the issue's `Done means`) | `git grep` over `test/` and `apps/desktop/e2e/` finds **no such test**: `TK-06` types sequentially (agent, then human) and counts recording events; `TK-07`/`TK-08` type sequentially around an undelivered rotation; no test pipelines a write with a handover or runs both owners concurrently. P2 shows the property holds (one writer, no duplicate), but the **test the issue requires does not exist**. | **not met** (F1) |
| 10 | "the old token is refused afterwards" | `OW-01` asserts stale `terminal.type` and `terminal.close` → `/Ownership lost/`; `OW-04`, `AGENT-06`, `TK-07`, `TK-08` likewise; the Python and .NET self-checks assert the stale close fails. P2 additionally shows stale `resize`/`recording` are refused (resize's message is generic). | **met** |
| 11 | "there is exactly one owner at any time" | Structural: one `s.owner` string, checked synchronously before every write. P2's simultaneous old/new type: new accepted, old `Ownership lost`, PTY saw one key. No shipped test exercises the simultaneous case (same gap as #9), but the behaviour holds. | **met by probe; test gap** |
| 12 | "input already refused or in flight is never sent later" | P2 pipelines `terminal.type` and `terminal.handover` in one write, 6 runs: the type is either applied **before** the rotation (and echoed once) or refused `Ownership lost`; it is never applied after. No dedicated shipped test. | **met by probe; test gap** |
| 13 | "a lost owner can be replaced by the host that created the session, not by a watcher" | `TK-04` asserts the capability is absent from `terminal.list` and `terminal.observe`; `TK-03` asserts an unopted session has no capability; `TK-02` single-use; `desktop-ipc` asserts no capability in any response body. The host (bridge) holds the capability; a watcher cannot mint or use one. | **met** |
| 14 | "Every handover and the owner of each input are in the session's record (who, not what was typed)" | `TK-06` asserts exactly one `boundary` event with `reason:'takeover'`, positioned **between** the agent's and the human's `input` events; `TK-07`/`TK-08` assert exactly one `takeover.rotate`/`handover.rotate` audit for a delivered rotation and none for an undelivered one. The boundary carries the reason, not an owner id; the rotation audit carries `sessionId`, not the from/to token ids the design specifies (carried-over round-4 residual, F7). | **met at the role level; identity is positional, not recorded** |
| 15 | "hand the keyboard ... and back" | No shipped test hands over twice. P3's chain A→B→C: C types, A and B are `Ownership lost`. | **behaviour met; no test (info)** |
| 16 | **Authenticated remote transport** | `AUTH-07` no socket by default; `AUTH-08` handshake without a token → `-32001` + close; `AUTH-02`/`AUTH-01b` scope + session-scoped; `AUTH-04` revocation reaches an open connection; `AUTH-05` refuses `create`/`grant`/`revoke`/`takeover`/`handover` remotely; `AUTH-15..33` line/connection/in-flight/handshake/byte-budget limits and audits. Local socket only — the design's explicit decision, not a network listener (`docs/security/remote-transport-threat-model.md`). | **met as designed** |
| 17 | **Never bypass provider authorization** | P1 driving an `observe` token over the real socket: `terminal.type`, `key`, `resize`, `close`, `recording`, `post`, `mailbox`, `grant`, `revoke`, `handover`, `takeover`, `create` all refused `-32001`; supplying the real owner token in `params` changes nothing; owner still types afterwards. `AUTH-11` input token types with no owner token; `AUTH-12` input token cannot list; `AUTH-05` no remote authority. `AUTH-02` itself only tries `type` — it does not try `close`/`resize` (F4). | **met by probe; shipped test under-asserts** |
| 18 | **Audit: every transport audit line mutation-sensitive** (`#92` closure) | `AUTH-27` invalid json, `AUTH-26` line too long + accepted, `AUTH-30` in-flight limit, `AUTH-31` connection limit, `AUTH-32` unknown token, `AUTH-33` revoked, `AUTH-28` not reading, `AUTH-21` handshake timeout. I applied M1 and M2 myself: each test failed when its audit call was removed and passed when restored. | **met** |

## Findings

### 1. HIGH (acceptance) — the issue's explicit `Done means` test does not exist

**What is wrong.** The owner's "Detail for human takeover" comment ends:

> Done means: tests where both sides type at the moment of a handover show one writer and no lost or
> repeated key; the old token is refused afterwards.

There is no such test at `8c4b8bd`. `TK-06` types sequentially — the agent types, the takeover runs,
the human types — and asserts the boundary sits between two recorded `input` events. `TK-07` and
`TK-08` type sequentially around an undelivered rotation. No test pipelines a `terminal.type` with a
`terminal.handover` in one write, no test runs both owners' writes concurrently, and no test counts
keys at the PTY. `git grep` over `test/` and `apps/desktop/e2e/` for `one writer`, `repeated key`,
`no lost`, `both sides`, `both owners`, `Promise.all` finds nothing that does it (`Promise.all` appears
only in `desktop-bridge.test.js:260` and `desktop-native.test.js:290`, both about observations/read
frames).

**How it was demonstrated.** The absence is grep- and test-list-verifiable. I also ran the test the
issue asks for as a throwaway probe (`P2`): real PTY, `--raw-echo` fixture, old-owner `terminal.type`
pipelined with `terminal.handover`, then both owners typing at the same instant. Across 6 runs:
the in-flight type was applied before the rotation once and refused `Ownership lost` five times; the
new owner's key arrived **once**; the old owner's concurrent key arrived **zero** times; the old token
was refused on type/recording/close afterwards. The **behaviour is correct** — the deliverable is the
test. This is the same class as the round-3/4 test gaps: the criterion is a test, not a sentence in a
comment.

**Why it blocks closing.** The owner wrote the done-condition as a test. #4 cannot be said to meet its
own acceptance criteria while that test is absent, whatever the code does.

### 2. MEDIUM (security test gap) — the claimed `TK-01` assertion "the capability cannot type" is not in `TK-01`

**What is wrong.** The issue comment for the takeover slice says:

> Four properties, each with a test:
> - the capability **cannot type** — it only converts itself into an owner token (`TK-01`);
> - it is **single-use** ... (`TK-02`);
> - a session created without it cannot be displaced ... (`TK-03`);
> - the displaced owner is told **`Ownership lost`** ... (`TK-01`, `OW-04`).

`TK-01` (test/handover.test.js:162-188) asserts the capability exists, that takeover rotates, that the
new owner types, and that the **old owner** is told `Ownership lost`. It never passes `session.takeover`
as an `owner` to `terminal.type` (or `resize`/`close`). `TK-03` tries `''`, `'guessed'`, the owner and
the mailbox, not the takeover capability. So the property "the capability cannot type" has no test at
all.

**How it was demonstrated.** Mutation M3: in `Session.input`, accept `owner === this.takeoverCapability`
in addition to the real owner. Run the whole `test/handover.test.js`: **15/15 pass**. If the runtime
ever acquired that defect, the suite would stay green. The behaviour itself is correct today — P3
sends the capability as owner and gets `Input ownership required` (type), `Resize denied` (resize),
`Ownership required` (close).

**Recommendation.** Add the three attempts to `TK-01` (or a new `TK-09`), with the mutation repeated:
`terminal.type`/`terminal.resize`/`terminal.close` with `owner: session.takeover` must be refused, and
the test must fail when the capability is accepted as an owner.

### 3. LOW (product/documentation inconsistency) — a displaced owner's `resize` gets `Resize denied`, not `Ownership lost`

**What is wrong.** Every owner-gated method except resize uses `ownershipError`, which distinguishes a
retired token (`Ownership lost`) from a stranger (`Ownership required` / `Input ownership required`).
`Session.resize` (`src/session.js:148-152`) does:

```js
async resize(owner,cols,rows){
  await this.pending;
  if(owner!==this.owner||this.closed||this.exit)throw Error('Resize denied');
```

So the displaced agent is refused, but cannot tell "I lost the keyboard" from "wrong token" or "the
session ended" — the distinction `docs/security/takeover-design.md:55-68` says the feature exists to
provide, and the issue says the displaced owner "finds out". `terminal.type`, `close` and `recording`
all answer `Ownership lost`; resize alone does not.

**How it was demonstrated.** P2: after a handover, the old owner's `terminal.resize` →
`{"code":-32000,"message":"Resize denied"}`; the same token's `terminal.type`,
`terminal.recording`, `terminal.close` → `Ownership lost`. P3: the takeover capability as owner →
`Resize denied` too (which is fine for a never-owner, but it means the message cannot distinguish).

**Recommendation.** Use `this.ownershipError(owner)` in `resize` (and keep `Resize denied` for the
closed/exited cases), then assert retired → `Ownership lost` in `OW-01`/`TK-01`. Alternatively, delete
the design's "never a generic failure" claim for resize; do not leave both.

### 4. LOW (test under-assertion) — `AUTH-02`'s "nothing else" tries only `type`

`AUTH-02`'s name is "a token can do what its scopes say and nothing else", but its negative assertion
is a single `terminal.type` (`test/socket-transport.test.js:214-219`). `terminal.close` and
`terminal.resize` — the other two paths in the reviewer's brief — are not attempted. The dispatcher
does refuse them (`SCOPE_FOR_METHOD` maps both to `input`; P1 confirms `Insufficient scope`), so the
product is correct; the test's "nothing else" is narrower than its name. **Recommendation:** add close
and resize attempts to `AUTH-02`, and one method from each other scope.

### 5. LOW (test under-assertion) — `E2E-17`'s name says "displaces the agent", the assertion only checks the chip

`E2E-17` ("taking over displaces the agent and says so") clicks the button, asserts the status bar
contains "you hold input" and that `/api/sessions` reports `takenOver: true`. Its own comment says
"the UI cannot test the agent's token". The displacement itself is asserted at the protocol level by
`TK-01`/`AGENT-07`, so this is not a behaviour gap — but the E2E row cannot fail if the runtime
silently left the old owner able to type. **Recommendation:** either rename it to what it asserts
(the UI reflects a takeover) or have the test drive the old owner's token through the bridge and
assert `Ownership lost` (or a 4xx on the old descriptor).

### 6. LOW (carried-over residual) — `MCP-04`'s containment regex omits `takeover`

`test/mcp-server.test.js:139` checks `"owner"|"mailbox"|"childMailbox"`, not `"takeover"`. This was
recorded in #90 finding 11 and round 3/4, and it is still present. It is **latent, not exploitable
today**: the adapter's `terminal_create` schema/`callTool` never sends `takeover: true`, so the
capability is never minted for it, and the create result is `{sessionId,pid,state}`. The property
"no capability in a tool result" holds; the test would not notice a future `takeover` leak.
**Recommendation:** add `|"takeover"` to the regex (one character class) and keep the note that the
adapter does not request it.

### 7. LOW (carried-over residual) — the rotation audit carries no from/to token ids, and no test asserts the audit carries no token

`terminal.takeover`/`terminal.handover` commit `tokens.record({event:'takeover.rotate',sessionId})`
(`src/server.js:429,452`). The design (`takeover-design.md:51`) says the rotation is recorded
"from token id, to token id, session id"; `TK-07`/`TK-08` assert only the count of the event. This was
recorded in round 4 as a residual and is unchanged. No security value leaks (the record has no token
value); the "who" in the issue's record is the session id plus the boundary position, not the two
token ids. **Recommendation:** either add the token ids (ids, not values) or correct the design
sentence; add an assertion that the rotation audit contains neither token value while doing it.

### 8. Informational — hand-back and the simultaneous-writer property have no shipped test

P2/P3 show both work: A→B→C with C typing and A/B refused, and one writer at the instant of handover.
They belong with F1: the "and back" half of the issue's first sentence is also only probe-verified.

## Verdict

**fail on acceptance — #4 cannot close as written.** In the repository's three-role language this is
**not a code fail**: every behaviour the issue names is present, I exercised it against the real
runtime, and the shipped suites are green (server 124/124, unit 73/73, agent 7/7, Python 12/12, .NET
17/17). What is missing is the **acceptance record**:

1. **F1 (blocker):** the issue's own `Done means` — a test where both sides type at the moment of a
   handover, asserting one writer and no lost/repeated key — does not exist. P2 shows the behaviour is
   correct, so this is a test to write, not a defect to fix.
2. **F2 (blocker for the claim):** the issue says `TK-01` tests that the takeover capability cannot
   type. It does not; mutation M3 leaves the whole handover suite green. Add the assertion and repeat
   the mutation.
3. **F3 (fix or correct the claim):** `terminal.resize` answers a displaced owner `Resize denied`
   rather than `Ownership lost`, contrary to the design's typed-error promise.
4. **F4/F5/F6/F7** are one-line test widenings and carried-over residuals; none should hold the
   issue, but F4 in particular is what makes "an observe token cannot type/close/resize" true only by
   inspection of the dispatcher plus my probe, not by the named test.

If the owner re-scopes criterion 9 (the concurrency `Done means`) as a follow-up, then the remaining
blockers are F2 (a security assertion the issue claims exists) and F3 (a diagnostic inconsistency);
with those, this is a `pass-with-follow-ups`. I am not taking that decision for the owner: as written,
the criterion is unmet.

`docs/release/readiness.md` should keep the M4 takeover rows **builder + independent acceptance
pending** until F1/F2 land. I did not edit that file.

## Not examined

- **macOS and Linux execution.** Every suite, probe, mutation and socket ran on Windows 11. The
  `AUTH-29` end-callback discrimination is documented as macOS-only and was not reproduced.
- **Playwright E2E execution.** `apps/desktop/node_modules` is absent and `playwright` is not
  installed in the root `npm ci`, so `E2E-17` was **read, not run**. I read
  `apps/desktop/e2e/harness.mjs` to confirm `real: true` uses `src/server.js`, and
  `session-bridge.js:663-675` to confirm the bridge calls the real `terminal.takeover` and replaces
  the owner token.
- **The desktop UI/theme, the Tauri packaging, and the bridge/IPC suites as executed tests.** I ran
  the protocol and client suites above; the bridge and IPC takeover tests were read
  (`test/desktop-bridge.test.js:776-796`, `test/desktop-ipc.test.js:697-713`) but not executed.
- **Multi-user host and socket permissions.** Whether another local OS user can open the named pipe /
  Unix socket under the default permissions was not measured; this review treats the token as the gate
  and did not test the OS descriptor.
- **CI.** I did not run GitHub Actions and have no logs for the `windows-latest`/`macos-latest` cells;
  the `#92` flake history is taken from the issue, not reproduced.
- **The `#92` resource residuals** (`0008`'s bounded-connection budget beyond the byte budget, the
  per-token connection cap, the in-flight bound following the operation rather than the connection)
  were read for context and not re-measured. `AUTH-23`, `AUTH-25`, `AUTH-26..33` pass.
- **Load, endurance, stress and memory.** No `test/bench/*`, no RSS measurement; P2 is a single
  session and a handful of keys.
- **The MCP adapter against a third-party MCP client.** The test speaks the protocol over stdio
  directly; no real MCP host (Claude Desktop, etc.) was driven.
- **The .NET client's UI/desktop path and the Python client's handover-back flow.** The .NET contract
  check was run (17/17); the Python hand-back was not exercised beyond its self-check.
