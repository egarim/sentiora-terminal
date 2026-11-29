# Review — independent security review of the #4 artifacts (tokens, socket, takeover, UI, boundary, TK-06)

- **Reviewer:** independent reviewer agent (`reviewer`, delegated by `lead`). I did not author any of the
  changes under review.
- **Commit:** `bdc4e57a3271462d9bd8d67f2ac19fa258242e7f` (merge of #86). It contains #80 `d40df5a`,
  #81 `073672a`, #82 `09383f3`, #83 `75b4a9e`, #84 `85433ce`, and the TK-06 fix `194e30e`.
- **Date:** 2026-11-29
- **Role:** Reviewer (correctness/architecture/security), per
  `docs/decisions/0003-three-roles-builder-reviewer-verifier.md`.
- **Environment:** Windows 11 (`10.0.26200`), Node `v24.18.1`, npm `11.16.0`. Every runtime measurement
  below is a real `src/server.js` process; the one place a fake is used is stated where it is used.

## Scope

Examined, at the commit above:

- **A.** `src/tokens.js` and `terminal.grant` / `terminal.revoke` in `src/server.js` (PR #83).
- **B.** `src/socket-transport.js` and its wiring in `src/server.js` (PR #84).
- **C.** `terminal.takeover` in `src/server.js`, `Session.retiredOwners` and `Session.ownershipError`
  (PR #80).
- **D.** `apps/desktop/bridge/session-bridge.js` (`takeover`, `describe`),
  `apps/desktop/server/ipc.js`, `apps/desktop/ui/App.tsx`,
  `apps/desktop/ui/components/TerminalView.tsx` and `StatusBar.tsx` (PR #81).
- **E.** `src/recording.js` (`recordBoundary`, replay), `Session.markBoundary`, and the takeover call
  site (PR #82).
- **G.** `TK-06` and `typeAtLatest` in `test/handover.test.js`.
- **F.** The review agenda in `docs/security/remote-transport-threat-model.md` and
  `docs/security/takeover-design.md` (tunnel-vs-TLS, bearer-vs-proof-of-possession, tamper-evident
  audit). I answered these from the code; I did not re-design the features.

Deliberately **not** in scope: the rest of the runtime (mailbox/edge/stream/env/native teardown), the
POSIX and macOS paths, a real multi-user host, the operator tunnel, the full native/Playwright suites,
and any relabel of `docs/release/readiness.md` (forbidden to the reviewer). See **Not examined**.

## What I executed

Setup (a scratch worktree, so the existing checkout was untouched):

```
git fetch origin
git worktree add C:\Users\joche\source\repos\st-review-security -b review/security origin/main
npm ci
git rev-parse HEAD   # bdc4e57a3271462d9bd8d67f2ac19fa258242e7f
```

Shipped suites, all at that commit:

| command | result |
| --- | --- |
| `node --test --test-timeout=60000 test/tokens.test.js test/recording.test.js` | **30/30 pass** |
| `node --test --test-timeout=180000 --test-concurrency=1 test/handover.test.js` | **12/12 pass** (incl. TK-01…06, AUTH-01/01b) |
| `node --test --test-timeout=180000 --test-concurrency=1 test/socket-transport.test.js` | **6/6 pass** (AUTH-01b/02/04/05/07/08) |
| `node --experimental-strip-types --test --test-timeout=180000 --test-concurrency=1 test/desktop-ipc.test.js` | **20/20 pass** |
| `node --experimental-strip-types --test --test-timeout=180000 --test-concurrency=1 test/desktop-bridge.test.js` | **32/32 pass** |
| `node --test --test-timeout=120000 test/mcp-server.test.js test/agent-client.test.js` | **12/12 pass** (incl. MCP-04, AGENT-07) |

No shipped test failed. The findings below are therefore **coverage gaps and behaviour the tests do not
assert**, not regressions in the author's own suite.

Independent probes (throwaway, under `%TEMP%\st-review-probe`, not committed; each spawns the real
runtime and, where relevant, a real Windows named pipe):

- **Probe 1** — scoped-token authority on the socket, handover revocation, cross-session revoke,
  cross-client cancellation, in-flight revocation, concurrent takeover, takeover/boundary race.
- **Probe 2** — pending long-poll revocation, malformed JSON after revocation, pre-auth handshake,
  `includeInput: false` boundary visibility, and the TK-06 race.
- **Probe 3** — connection count, newline-free line size, in-flight long-poll count, pre-auth response
  flood (RSS read from the server process via `Get-Process`).
- **Probe 4** — desktop IPC/bridge with the shipped `fake-runtime`, collecting every HTTP body and the
  SSE stream.
- **Probe 5** — the bridge's own `RuntimeClient` against the real runtime, forcing a lost takeover
  response.
- **Probe 6** — TTL coercion, audit outcome, audit coverage.
- **Probe 7b** — a socket token cancelling the parent's stdio request. **Probe 8** — mailbox-scope
  authority.

## Answers to the commission's questions

### 1. Can a request reach a socket handler before authentication completes?

**No.** The first line on a connection is consumed by the handshake branch, which returns before
`handleRequest` is called (`src/socket-transport.js:92-121`). A probe sent a well-formed
`terminal.close` as the *first* line with a valid token: it received the `initialize` auth result and
the session was still present; the close was never dispatched. A first line without a token is
answered `-32001` and the socket is closed.

The related resource problem is real: an unauthenticated connection has **no handshake deadline** and
malformed first lines do **not** close it (they are answered before the token check), so a connection
can be held open forever without a token (probe 2: still open after 1.5 s; 400 held in probe 3).

### 2. Can a revoked token be used on an open connection?

- **Normal method:** no. Per-request `tokens.verify` is before dispatch (`socket-transport.js:128-134`);
  the next request answers `-32001` and the socket is dropped (probe 2). `$/cancelRequest` is also
  behind the same check (`:128` before `:142`). **Correct.**
- **A request already in flight:** **yes, until it returns.** Probe 2 held a `terminal.wait` with a
  4 s timeout, revoked the token from the trusted side, and the pending request still returned a full
  observation **3.4 s after the revocation**, with no `-32001`. The connection is only re-checked on
  the *next* request. The doc's "takes effect immediately, for every method"
  (`remote-transport-threat-model.md:131`) is therefore too strong; the exposure is bounded by the
  30 s wait ceiling.
- **Malformed JSON:** **not verified.** The `JSON.parse` error path returns `-32000` *before* the
  token check (`socket-transport.js:85-90` vs `:128`), so a revoked connection that sends only
  malformed complete lines is never told it is revoked and is never dropped (probe 2: two malformed
  lines, both `-32000`, `closed=false`). No method executes, but the slot and the connection stay.
- **Oversized line:** no newline means no token check at all, so a revoked (or unauthenticated)
  connection can grow the line buffer without bound (see question 8).

### 3. Can a token scoped to session A name session B through a non-`sessionId` parameter?

**No authority path was found.** The scope check (`socket-transport.js:172-183`) compares
`params.sessionId` and is skipped only for `terminal.list`, whose result is explicitly filtered to
`grant.sessionId` (`:186-193`); dispatch resolves the session from `p.sessionId` for every other
method, so `parent`, `afterRevision`, `afterSequence`, `payload`, `capability` and nested params
cannot select a session. A token for A naming B is refused `Token is scoped to a different session`
(`test/socket-transport.test.js` AUTH-01b, run above).

Two lesser cross-session facts:

- `terminal.list` for A returns A's `parent` field, which is **B's runtime session id** — an
  information leak, not an authority (the token still cannot name B).
- `terminal.revoke` is **not** session-scoped: it calls `tokens.revoke(p.token)`
  (`src/server.js:336-340`), which revokes whatever token hash matches, regardless of
  `entry.sessionId`. The owner of A can revoke B's token if it knows the value (probe 1:
  `{"revoked":1}`, B's token then fails). B's token is a secret, so this is low severity, but it
  contradicts AUTH-04's "kills its tokens and nothing else".

### 4. Can the takeover capability leak to the webview? Is `describe()` the only exposure path?

**No leak was found, and the capability never reaches the webview.** In a real IPC server (shipped
fake runtime, which issues `takeover-1`), every HTTP body was collected across create, takeover,
second-takeover, list and observation: neither the runtime's owner token nor `takeover-1` appeared
(probe 4). `SessionBridge.describe()` exposes only the boolean `takenOver`
(`session-bridge.js:109-131`); the capability lives in `record.takeover` and is only used as an RPC
parameter (`:665-667`). The runtime's `terminal.list`/`terminal.observe` do not return it (TK-04), and
the MCP adapter never asks for it (`packages/mcp-server/index.mjs:121-127`). The agent-client stores it
non-enumerably.

One latent gap: `MCP-04` asserts no `owner`, `mailbox` or `childMailbox` field in a tool result
(`test/mcp-server.test.js:139`) but **does not include `takeover`**. The MCP adapter does not request
it today, so there is no leak now, but the containment test would not catch the day it does.

The **"you hold input" chip can be stale**, though not falsely positive:

- `session-taken-over` is emitted by the bridge (`session-bridge.js:673`) but is **not** in
  `#wireBridgeEvents`, so it never reaches the SSE stream (`ipc.js:229-245`). Probe 4 saw
  `[session-created]` only.
- `App.tsx` updates a descriptor only from the create response, the split response and the takeover
  response (`:168-170`, `:272`, `:291-293`); it never polls `listSessions` for descriptors. A second
  webview that did not click the button never learns the session was taken over. A fresh
  `GET /api/sessions` *is* truthful (`takenOver:true`), so this is UI-state staleness, not server
  state.

### 5. Can `terminal.takeover` be replayed, or raced with an in-flight `terminal.type` so that a write lands after rotation?

**Not replayed, and no write lands after the boundary in the tested race.**

- Two `terminal.takeover` lines written in one chunk yielded exactly **one** rotation and one
  `Takeover capability required` (probe 1). The capability is nulled synchronously before any await
  (`src/server.js:341-348`), so there is no double-consumption window.
- A `terminal.type` issued *first* and a takeover issued *second* in the same chunk: the type returned
  `Ownership lost` and was never recorded (that probe had no accepted write, so `inputs=0`; the
  boundary was at `seq=2`, and no accepted write was recorded after it). `Session.input` checks the
  owner after `await this.pending` and has no await between the check, `pty.write` and `recordInput`
  (`session.js:122-132`), and takeover is synchronous, so a write cannot be accepted before the
  rotation and recorded after it.
- A lost takeover response is a different matter — see finding 4.

### 6. Does the boundary marker leak anything about input when `includeInput: false`?

**Content: no. Counts and timing: yes, and the docs slightly overstate the privacy.**

Probe 2, with `recordInput: true`: after an agent write, a takeover, and a human write, a watcher
reading `terminal.stream` with `includeInput: false` received `kinds=["boundary"]` only — no input
payload. But the boundary event carried `at=340ms`, its `seq` revealed **one hidden input before** it
(`seq 2 → 4`), and `latestSequence - nextSequence` revealed **one hidden input after** it. No per-write
length is leaked (the input event's base64 length is filtered out), but the number of input writes
(`terminal.type`/`terminal.key`) and the takeover instant are inferable. The seq-gap part is
pre-existing (every input event increments the shared sequence); the boundary adds a labeled marker
and its timestamp.

Two spec deviations: the boundary is recorded **even when `recordInput` is false** (probe 2), whereas
`takeover-design.md:52` says "If the session records input, the recording gains a boundary marker";
and `replayRecording` explicitly ignores `boundary` (`recording.js:284-289`), so the shipped replay
returns a screen and performs no attribution. The marker exists and is correctly positioned, but no
shipped consumer uses it to decide *who* typed — the reason is `'takeover'` only, and the displacing
party is not recorded.

### 7. Does TK-06's retry hide a product defect, and does it still assert position?

**It is a scheduling race, not a product defect; the position assertion is still there.**

- `Stale observation` is the documented optimistic-concurrency rejection in `Session.input`
  (`session.js:126`), not a takeover behaviour. Probe 2 reproduced it 5/5 times **with no takeover at
  all**, on a session printing every 5 ms with a 30 ms observe→type gap.
- A stale attempt is rejected before `recording.recordInput` (`session.js:126-131`), and probe 2
  confirmed a rejected write is **not** recorded (`recorded inputs=1` after one rejected + one
  accepted write). So the retry cannot inflate TK-06's `inputs.length === 2`.
- The production bridge performs the same re-observe/retry on `stale-observation` and calls it
  "normal under load, not a fault" (`session-bridge.js:481-504`), so `typeAtLatest` mirrors the
  protocol rather than papering over it.
- TK-06 still pins **position**: `inputs[0].i < boundary index` and `inputs[1].i > boundary index`
  (`test/handover.test.js:258-264`), and `boundary.length === 1`. A marker at the start, at the end, or
  duplicated would fail. What it does **not** assert is the *content* of the two input events
  (`inputs[*].data`), so a bug that recorded the right count/order with the wrong text would pass;
  the text is not the property TK-06 exists for, but it is the remaining hole.

### 8. Unbounded resource exposure in the socket layer

**Yes, in four independent dimensions, all reachable without a valid token except the third.**

| probe | observation |
| --- | --- |
| newline-free line | 64 MiB written with no `\n`: server RSS **54.4 → 381.7 MiB (+327.3)**, then `-32000 Invalid request` only after a newline (probe 3). `buffer += chunk` has no line cap and no `buffer.length` check (`socket-transport.js:74-83`). |
| connection count | **400/400** unauthenticated connections still open after 1.5 s; a legitimate handshake still works. `net.createServer` is used without `maxConnections` (`:60`), and there is no handshake timeout. |
| in-flight requests | one **observe** token sent **10,000** `terminal.wait` requests on one connection: RSS **65.2 → 98.8 MiB (+33.6)**; no per-connection concurrency limit. |
| response flood | 100,000 pre-auth requests answered with no rate limit and `send()` ignoring `socket.write() === false` (`:69-72`); RSS +4 MiB in the bounded run. |

The threat model's T7 promises "a per-token rate limit"
(`remote-transport-threat-model.md:55`); there is none in `socket-transport.js` or `tokens.js`. The IPC
boundary has `MAX_BODY_BYTES = 1 MiB` (`ipc.js:29`); the socket has no equivalent.

### Design agenda (F)

- **Local socket + operator tunnel vs TLS.** The transport binds a filesystem path only
  (`socket-transport.js:202-206`), so no TCP port is opened by this code; that part of the decision is
  honoured. It does move confidentiality and peer authentication into operator configuration, and the
  runtime neither verifies nor can verify the tunnel. For a single-user host this is defensible; the
  document should not imply the endpoint is confidential against another local user (on POSIX the
  socket file's permissions are the only local gate; not tested here).
- **Bearer token vs proof-of-possession.** A 256-bit random bearer token, SHA-256 at rest, 15-minute
  default and 8-hour ceiling, re-verified per request, is a reasonable first cut given the local
  endpoint. Proof-of-possession would not fix the actual gaps: in-flight revocation, the absent
  renewal path (a remote token cannot be renewed because `terminal.grant` is refused over the socket),
  and the absent per-session absolute cap. A stolen token is usable until expiry or until its next
  request after revocation; a pending request can outlive revocation by up to 30 s.
- **Tamper-evident audit.** Hash chaining is premature. The audit is one JSON line per event on
  stderr, with no file sink, no chaining, **no event for the takeover/handover rotation**, and
  `outcome:"ok"` for actions that failed (probe 6). Coverage and correctness are the defects;
  chaining is a later hardening step.

## Findings

### 1. HIGH — `terminal.handover` does not revoke delegated tokens, contrary to issue #83 and three documents

**What is wrong.** Issue #83's acceptance text says: "**Revocation is automatic on close, takeover and
handover.** A delegation must not outlive the session it was minted for, nor survive a change of
owner." The same sentence appears in the commit message, the `src/server.js:100` comment
("Revoked by close, takeover and handover"), and `docs/integrations/agent-client.md:35,139-140`.
The code calls `tokens.revokeSession(session.id)` from `abandon()` (close) and from the takeover case
(`src/server.js:65, 353`), but **not** from `terminal.handover` (`src/server.js:356-365`).

**Demonstration.** Probe 1: created a session, granted an `observe` token, used it on an open socket,
performed `terminal.handover`, then sent a normal request on that **same open socket** — it returned a
full observation (not `-32001`, socket not dropped). A **brand-new** connection handshook with the same
pre-handover token successfully. The owner token did rotate (the displaced owner's write returns
`Ownership lost`), so input rights are safe; the delegated read authority survives. A `record`-scoped
token would be equally affected (it still needs the owner token, so it is inert anyway).

**Why it matters.** The displaced owner keeps `terminal.observe`, `terminal.wait`, `terminal.stream`
and `terminal.list` on the session after handing the keyboard away — future screen/output, including
anything the new owner reads or prints. The stated control for a change of owner does not exist.
The test coverage is thin in both directions: `AUTH-01` grants a token and closes the session but only
asserts that a subsequent *grant* fails because the session is gone; it never verifies the token from a
socket after the close. `AUTH-01b` covers takeover; there is no handover case at all. The socket doc's
"a handover makes the next request on that socket fail" (`agent-client.md:139-140`) is false. A `record`-scoped token is not usable after a handover either,
but for a different reason (it needs the now-retired owner token), so the surviving authority is the
observe-scoped one.

**Recommendation.** Call `tokens.revokeSession(s.id)` in the `terminal.handover` case (after the
rotation), and add an AUTH test that opens a socket before the handover and asserts `-32001` after.
Decide explicitly whether the session's *mailbox* capability (not a scoped token) should survive;
`trust-boundaries.md:47` says it should, and that is a different object.

### 2. HIGH — every non-`observe` scope is inert over the socket; only observation is actually delegated

**What is wrong.** `socket-transport.js` maps `input`, `record`, `mailbox` and `admin` scopes to
methods, but every one of those dispatch handlers still requires a **different secret** that the
scoped token does not supply:

- `terminal.type/key/resize/close` reach `Session.input`/`resize`/`close`, which check
  `p.owner === s.owner` (`session.js:122-146`; `server.js:306-321`).
- `terminal.recording` checks `p.owner === s.owner` (`server.js:319`).
- `terminal.post/mailbox` reach `mailboxFor`, which requires the session's mailbox capability or a
  pair edge capability (`server.js:135-146`).
- `admin` has no method at all: `terminal.create` is in `REMOTE_REFUSED`, and no other method maps to
  `admin`, so an admin-only token is refused by the scope check for every callable method.

**Demonstration.** Probe 1/2/8, real socket:

- `input` token, `terminal.type` **without** the owner token → `Input ownership required`; **with**
  the owner token → accepted. The scoped token was a gate; the owner token was the authority.
- `record` token, `terminal.recording` without the owner token → `Ownership required`; with it → result.
- `mailbox` token, `terminal.post` without the mailbox capability → `Mailbox capability required`;
  with the capability → `{sequence:1}`.
- `admin` token, `terminal.observe` → `Insufficient scope: terminal.observe requires observe`.
- The same `input` token cannot even `terminal.observe` its own session (`Insufficient scope`).

**Why it matters.** The least-privilege delegation the token store exists to provide is only delivered
for `observe`; to let a remote client type or read the recording, the operator must hand over the
**owner token**, which is a much wider authority (and is the token the whole design says a watcher must
never hold). This fails closed — no escalation — but the documented capability table
(`agent-client.md:127-134`, `remote-transport-threat-model.md:79-88`) and the test name
"AUTH-02 a token can do what its scopes say and nothing else" overstate what is implemented.
AUTH-02 only asserts the negative case (an observe token cannot type); it never asserts that an input
token can type. The commit message and issue #83 call this "narrower authority than the owner token";
in practice it is an observe-only authority.

**Recommendation.** Make the scoped token the authority for the method it scopes: either have the
transport inject the session owner for `input`/`record` scopes (the dispatch must then distinguish
"socket token" from "owner token"), or rebind the session write guard to a capability that a scoped
token can satisfy without being the owner. Add positive tests for every scope; remove `admin` or
implement the allowlist T5 describes. Until then, document that only `observe` is usable over the
socket.

### 3. HIGH — a least-privileged socket token can cancel the parent's in-flight requests, including the bridge's pump

**What is wrong.** `pendingRequests` in `src/server.js:416-423` is a **global** map keyed only by the
client-chosen JSON-RPC id, shared by stdio and every socket connection. `cancelRequest(id)` has no
transport/session ownership check. The socket transport's comment says cancellation "can only abandon
an id this connection already sent" (`socket-transport.js:141-142`); that is not what the code does.
The socket forwards `$/cancelRequest` to the same `handleRequest` after the token check, so any
authenticated connection can cancel any id on the host.

**Demonstration.** Probe 7b: the **parent** started a `terminal.wait` on stdio with id `555001`
(30 s timeout); a socket connection holding only a session A `observe` token sent
`$/cancelRequest {id:555001}`; the parent's request came back `-32800 Request cancelled`. The ids are
small, predictable integers, so a spray over `1..N` does not require reading the parent.

**Why it matters.** On the desktop path this is not just a cancelled long poll: `SessionBridge`'s pump
treats **any** `terminal.wait` error as a lost backend —
`record.backendLost = error.message`, emits `session-lost`, stops the pump
(`session-bridge.js:216-233`). A socket token can therefore make every session the pump is watching
display "backend lost" and stop updating, without touching the session. The same global map covers
`terminal.create`; I did not win its short window in eight attempts, so the create-abort consequence is
inferred from the code, not demonstrated. This is a cross-principal integrity/availability defect that
the socket transport introduced by reusing the global dispatcher state.

**Recommendation.** Namespace `pendingRequests` per transport/connection (or include an owner key in
the map) and make `cancelRequest` verify the requester owns the id. At minimum, the socket should only
cancel ids it has seen. A test: socket token cancels a stdio id and the stdio request must survive.

### 4. MEDIUM — a lost `terminal.takeover` (or `terminal.handover`) response permanently strands the session and leaks a session slot

**What is wrong.** The takeover rotates the owner and consumes the capability **before** the response
is written (`src/server.js:341-355`), and the new owner token exists only in that response. Unlike
`terminal.create`, which has a `commit()`/`rollback()` tied to delivery confirmation
(`server.js:257-288, 391-405, 445-448`), an ownership rotation has no such guarantee. If the caller
times out or the response is lost after the rotation, the caller keeps the old (now retired) token and
the dead capability; the runtime holds the new token in `s.owner` and returns it to nobody.

**Demonstration.** Probe 5 used the bridge's own `RuntimeClient` (the class `SessionBridge` calls)
against the real runtime. A deliberately short call timeout on the **same** `client.call` path forces
the client-side abandonment that a lost or late response produces: the runtime had already rotated
before the client gave up.

- `terminal.takeover` with a 1 ms call timeout → `timeout`.
- The rotation **did** happen: `terminal.type` with the old owner → `Ownership lost`.
- Retrying the takeover with the same capability → `Takeover capability required` (consumed).
- `terminal.close` with the old owner → `Ownership lost`. The session cannot be typed into, cannot be
  closed, and no API reports the new owner; the 16-session slot is consumed until the host restarts.

**Why it matters.** The "ownership is a lease you can hand back" story assumes the caller receives the
new token. A timeout/response loss breaks that permanently. The window is narrow (the runtime rotates
synchronously), but the consequence is unrecoverable, and the same shape applies to `terminal.handover`
(the old owner gives up its token, the new one is lost). The bridge's `takeover()` also leaves
`record.takeover` set and `record.owner` stale on the rejection, so a retry keeps failing and the
`takenOver` chip stays false.

**Recommendation.** Make the rotation delivery-confirmed: return the old token's retirement only after
the response is accepted, or make the operation idempotent under a client request id and let a retry
return the same new owner (a small TTL). Alternatively, expose a supervisor-only re-mint. Add a test
that a timed-out takeover can still close the session.

### 5. MEDIUM — the takeover/handover rotation is not audited, and the audit's `outcome` is "ok" for actions that failed

**What is wrong.** `takeover-design.md:48-53` step 3 says "The rotation is recorded in the audit log
(`takeover`, from token id, to token id, session id)", and the design's test plan has **TK-05
"takeover is audited, and the audit line carries no token value."** The implementation emits no audit
event for takeover or handover (the only `audit` call sites are the `TokenStore` and the socket
transport; `grep -n audit src/server.js` finds only the store construction and the socket audit). The
shipped `TK-05` in `test/handover.test.js:230-237` is a *different* assertion ("a non-boolean takeover
parameter is refused") — the design's TK-05 is neither implemented nor tested. The design's TK-02/03/04
ids are also repurposed, so the test-plan traceability is not what the design says.

Separately, the transport logs `token.use … outcome:"ok"` **before** dispatch
(`socket-transport.js:185`) and never revises it. Probe 6: a `terminal.type` refused with
`Input ownership required` produced the audit line
`{"event":"token.use","tokenId":"tok-1",…,"method":"terminal.type","outcome":"ok"}`. The audit says
the action succeeded when it was refused.

**Why it matters.** The audit is the T8 control for "silent abuse", and the highest-impact action
(seizing input rights) leaves no record. An operator reading the log cannot answer "who took this
session over, and when". An `outcome` field that is always `ok` for dispatched methods is worse than
absent: it asserts success. Combined with finding 3, a cancelled request is also not logged as
cancelled.

**Recommendation.** Assign an auditable id to owner tokens (or log a redacted fingerprint) and emit a
`takeover`/`handover` event with `(sessionId, fromId, toId, outcome)` before responding; add the
design's TK-05. Move the `token.use` audit after the result, or record `'dispatched'` and a second
`token.result` line. Add a test that a failed `terminal.type` is not logged as `ok`.

### 6. MEDIUM — unbounded line, connection and in-flight exposure in the socket layer

**What is wrong.** No line-length cap, no connection cap, no handshake timeout, no per-connection
concurrency limit, no rate limit, and `send` ignores write backpressure (`socket-transport.js:59-83,
69-72`). See question 8 for the measurements.

**Demonstration.** Probe 3: 64 MiB newline-free → +327.3 MiB RSS; 400 unauthenticated connections held;
10,000 pending `terminal.wait` from one observe token → +33.6 MiB; 100,000 pre-auth requests answered
with +4 MiB and no backpressure. The IPC has a 1 MiB body cap; the socket has nothing.

**Recommendation.** A line cap (drop + close past e.g. 1 MiB), `server.maxConnections`, a handshake
deadline, a per-connection in-flight cap, pause the socket when `write()` returns false, and the
per-token rate limit T7 already promises. Add a test that a 2 MiB line is refused and the connection
closed.

### 7. MEDIUM — revocation is not immediate for requests already in flight

**What is wrong.** `tokens.verify` runs only when a line is read; a request that passed the check and
is awaiting a long poll is not interrupted by revocation. The design says "Revocation on close and on
handover takes effect immediately, for every method"
(`remote-transport-threat-model.md:131`; `agent-client.md:139-140`).

**Demonstration.** Probe 2: a pending 4 s `terminal.wait` returned a full observation **3.4 s after**
the token was revoked; the next request then got `-32001` and the socket dropped. A `terminal.stream`
can hold for 30 s.

**Recommendation.** Track the in-flight requests per token and reject/abort them on revoke (the
`pendingRequests` map already exists but is keyed only by id), or re-check the token before responding.
Cap the observable window and document it if abort is too invasive.

### 8. LOW — malformed JSON before/after auth keeps the connection open; no handshake deadline

**What is wrong.** `JSON.parse` failures are answered before the handshake/revocation branch
(`socket-transport.js:85-90`), so neither authentication nor revocation is reached, and the socket is
not closed. A connection that never handshakes is never timed out. Probe 2: malformed then a valid
handshake on the same socket; revoked token then two malformed lines, `closed=false`.

**Recommendation.** Check the handshake state and token before answering a parse error, or close on the
first malformed line, and add a handshake timer.

### 9. LOW — `terminal.revoke` is not scoped to the session

**What is wrong.** `tokens.revoke(p.token)` looks up by hash only (`tokens.js:73-80`;
`server.js:336-340`), so the owner of A can revoke B's token if it knows the value (probe 1:
`{"revoked":1}`). It also contradicts AUTH-04's "kills its tokens and nothing else".

**Recommendation.** Check `entry.sessionId === s.id` and refuse (or report zero revoked) otherwise.
Add a cross-session revoke test.

### 10. LOW — token lifetime shape is not what the threat model says, and `ttlMs` is silently widened

**What is wrong.** `grant()` uses `Number(ttlMs) || this.#ttlMs` (`tokens.js:44`), so `ttlMs: 0`,
`NaN`, `''` and `{}` all become the **15-minute default** instead of being refused; a caller asking
for an immediately-expiring token gets the longest default (probe 6: `0 -> 900s`,
`'not-a-number' -> 900s`, `-1000 -> 1ms`). This is the opposite of the module's own "refused rather
than dropped" philosophy for scopes. The threat model says "renewable while the client is active, hard
cap 8 hours per session" (`remote-transport-threat-model.md:90`); there is no renewal path (a socket
client cannot call `grant`) and the 8-hour cap is per **token**, not per session — an owner can
re-grant indefinitely. Expiry is swept only when a token is verified or revoked, so a never-verified
token stays in the map (and in `describe()`); issue #83 says "swept on expiry".

**Recommendation.** Reject non-finite/≤0/NaN TTLs, or clamp 0 to the minimum explicitly; add a
per-session absolute deadline or document that renewal is the caller's re-grant; add a periodic sweep
or a max map size.

### 11. LOW — the security documents contradict the shipped transport

**What is wrong.** `docs/security/trust-boundaries.md:14` still says "There is no listening socket,
pipe server, or HTTP surface", and `:27-29` says "The remote transport does not exist yet" — while
PR #84 ships `--socket` and `src/socket-transport.js`. An operator who reads the canonical trust
boundary will believe there is no local endpoint to protect. The same file's verification map has no
entry for the socket. `docs/security/remote-transport-threat-model.md` is up to date.

**Recommendation.** Update the trust-boundary document (new party, new endpoint, what the token gate
does and does not protect) and link AUTH-08/01b/02/04/05/07/08; do not leave two documents in
contradiction.

### 12. LOW — the "you hold input" chip can be stale; `session-taken-over` is not on the event stream

**What is wrong.** Probe 4: after a takeover, the SSE stream carried `session-created` only; the
bridge's `session-taken-over` event is not wired in `ipc.js:229-245`. `App.tsx` registers descriptors
only from create/split/takeover responses (`:168-170, :272, :291-293`), so a second webview never
learns. A fresh `GET /api/sessions` is truthful (`takenOver:true`); a failed/timed-out takeover leaves
the chip false while the session is actually stranded (finding 4).

**Recommendation.** Forward `session-taken-over` in `#wireBridgeEvents`, or include `takenOver` in
`session-state`/frame payloads; have the UI refresh descriptors on the event.

### 13. LOW — the boundary is recorded when input is not, replay discards it, and TK-06 does not assert content

**What is wrong.** `Session.markBoundary` always appends (`session.js:119-120`), so a
`recordInput:false` session still gets `{kind:'boundary'}` (probe 2); the design's step 4 conditions
it on recording input. `replayRecording` ignores `boundary` (`recording.js:284-289`), so the shipped
replay cannot attribute the writers; `reason` is only `'takeover'`, not an actor. TK-06 asserts the
count and position but not the two inputs' `data` (see question 7).

**Recommendation.** Decide and document the `recordInput:false` behaviour; if the marker is meant for
attribution, expose a replay/attribution consumer and an actor field; optionally assert the two input
payloads in TK-06.

### 14. LOW / informational — smaller gaps

- **MCP-04 containment regex omits `takeover`** (`test/mcp-server.test.js:139`). The MCP adapter does
  not request it today, so no leak; the test would not catch a future `takeover:true` in
  `terminal_create`.
- **`admin` is dead** and remote create is always refused: `METHOD_SCOPE` has no admin method,
  `terminal.create` is in `REMOTE_REFUSED`, and AUTH-05's "the refusal names the policy" (threat model
  T5) is implemented as "not available over the socket transport". Fine as a safe default, but the
  design's `admin` row and T5 are not implemented.
- **The socket `initialize` result omits `stream`, `recording`, `mailbox`, `conptyDll`** that the
  stdio `initialize` advertises (`server.js:300` vs `socket-transport.js:108-119`), so feature
  detection differs by transport; the comment says "Same shape as the stdio initialize".
- **Non-constant-time comparisons**: owner/capability checks use `!==`/`===` while the IPC token uses
  `timingSafeEqual` (`ipc.js:76-81`). Not exploited over this local channel; note the inconsistency.
- **`revokeAll` is unused**; shutdown revokes per session through `abandon`. Expired entries remain in
  `TokenStore.describe()` until verified. **No file sink** for the audit despite
  `remote-transport-threat-model.md:97` ("and a file when configured").
- **`terminal.list` leaks the parent runtime id** to a scoped observer of a child (info only; cannot be
  named).
- **The takeover result shape is `{owner}` only**, while `takeover-design.md:45` documents
  `{owner, displaced: <old token id>}`. The owner token has no token id, so the documented audit and
  `displaced` field both need a design decision, not just code.
- **TK-06 content**: covered in finding 13.

## Verdict

**fail** — as a security artifact set, not as a general claim that the code is unsafe to run.

No privilege escalation to input rights was found: the scoped-token model fails closed, the webview
never receives a capability (probe 4), the takeover capability is single-use under a concurrent race
(probe 1), a write issued before the takeover is refused rather than landing after the boundary
(probe 1), and the SHA-256-of-a-256-bit-random-token choice is appropriate for machine-generated
tokens. Those are real positives and the builder's tests pass (112/112 in the scoped suites).

But the artifacts do not pass independent review:

- a stated acceptance criterion of #83 is **false** (handover does not revoke delegations) and the
  same false claim is in three documents;
- the least-privilege scopes the feature exists to provide are **not wired** — only `observe` is
  usable over the socket;
- the **takeover** operation can permanently strand a session and leak one of 16 slots on a lost
  response, with no commit/rollback unlike create;
- the **audit** the takeover design requires does not exist, and its `outcome` field asserts success
  for refused actions;
- the socket is an **unbounded** line/connection/in-flight surface with no rate limit or
  backpressure, and a global `pendingRequests` map lets a least-privileged socket token **cancel the
  parent's requests** and make the bridge report "backend lost";
- revocation is **not immediate** for in-flight requests, contrary to the design's wording.

The merge policy (`docs/decisions/0001`) still permits merging builder-verified work; this record is
the independent verdict that it was not passing, and the readiness document should keep these rows
builder-only until findings 1–7 are addressed.

## Not examined

- **POSIX and macOS.** Every runtime probe and test above ran on Windows 11. The Unix-domain-socket
  path, its file permissions/umask, the stale-socket unlink race, and the Linux CI cells were not
  exercised.
- **A real multi-user host.** I did not test whether another local OS user can connect to the Windows
  named pipe (Node's default security descriptor) or to a POSIX socket file, nor whether the default
  permissions are narrower than I assume. The trust-boundary document still claims other local
  processes cannot reach the runtime; that claim is now about a different transport and I did not
  verify it.
- **The operator tunnel.** No SSH/WireGuard/Tailscale path, no TLS listener (there is none), no
  proof-of-possession implementation. The design questions are answered from the code, not measured
  on a network.
- **The full suite.** I ran the six scoped suites (112 tests) and did not run `test:native`,
  `test:fault`, `test:desktop-native`, the Playwright `test:e2e` (E2E-17), `test:ui`, the desktop
  typecheck/build, the endurance benches, or the full `npm test`.
- **The real browser UI.** I drove the IPC/bridge programmatically and read `App.tsx`,
  `TerminalView.tsx` and `StatusBar.tsx`; I did not render the app, click the actual button, or
  screen-read the chip. The chip-staleness finding is therefore about the data path, not a visual
  confirmation.
- **The MCP model boundary beyond the adapter and its tests.** I did not run a model against the
  tools; I read `packages/mcp-server/index.mjs` and ran MCP-01…05.
- **The rest of the runtime** outside the reviewed files: mailbox/parent-edge/stream semantics, the
  environment allowlist, node-pty patching/teardown, cancellation's interaction with creates beyond
  the one probe, and the recording truncation/scrollback paths beyond what the unit suite covers.
- **True concurrency/race reproduction at scale.** The takeover/type race and the TK-06 race were
  probed on one Windows machine; I did not run a stress harness or the Linux CI matrix.
- **Timing side channels** on the non-constant-time capability comparisons; noted, not measured.
- **The individual issue acceptance criteria** of #80–#84 as a Verifier run. I read the issue bodies
  and mapped their criteria in this review, but a separate Verifier execution from the issue text (as
  `docs/decisions/0003` distinguishes) is not this record.
- **`docs/release/readiness.md`**: read for context only; not edited, per the commission.
