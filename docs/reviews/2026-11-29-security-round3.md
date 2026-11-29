# Review — third round on the #96–#101 fixes (socket bounds, per-connection ids, takeover rollback, audit, mailbox attribution)

- **Reviewer:** independent reviewer agent (`reviewer3`, delegated by `lead`). I did not author any of the
  changes under review.
- **Commit:** `edb1a1958279f150652fe279d6339f7d97eba5d8` (merge of #101). It contains #96 `478fc3e`,
  #97 `39d6484`, #98 `5f4f4e2`, #99 `eadecfe`, #100 `272c615`, #101 `41b848e`. `origin/main` advanced to
  `3aac9f7` (the #90-F7 merge, #102) while this review was being written; **this record judges only
  `edb1a195`** and does not cover F7.
- **Date:** 2026-11-29
- **Role:** Reviewer (correctness/architecture/security), per
  `docs/decisions/0003-three-roles-builder-reviewer-verifier.md`. This is a **third round**: it judges the
  fixes for `docs/reviews/2026-11-29-security-artifacts.md` (#90) and
  `docs/reviews/2026-11-29-security-re-review.md` (#95), and looks for regressions those fixes introduced.
- **Environment:** Windows 11 Pro (`10.0.26200`), Node `v24.18.1`, npm `11.16.0`. Every measurement below
  is a real `src/server.js` dispatcher; the socket probes use the real `src/socket-transport.js`. The only
  non-product code is a throwaway copy of `src/` used for mutation runs, named where it is used.

## Scope

Examined at the commit above:

- **A.** `src/socket-transport.js` — `MAX_LINE_BYTES`, `MAX_CONNECTIONS`, `MAX_INFLIGHT`, the per-connection
  `scope`, the `$/cancelRequest` refusal, the post-dispatch outcome audit, the `terminal.list` filter.
- **B.** `src/server.js` — `SCOPE_FOR_METHOD`, the owner/capability substitution (`:330-338`),
  `terminal.list` gating (`:319-325`), `pendingRequests` keyed by `scope:id` (`:480-507`),
  `terminal.takeover` commit/rollback (`:386-410`), `terminal.handover` (`:411-425`),
  the rotation audits, `terminal.post` attribution (`:352`).
- **C.** `src/tokens.js` — `label`, `record`, `revoke`, `revokeSession`, `noteUse`, `describe`.
- **D.** Tests as tests, not as evidence: `AUTH-09`…`AUTH-17` in `test/socket-transport.test.js` and
  `test/handover.test.js`, and `TK-07` in `test/server.test.js` — including ten mutation runs against a
  copy of the tree.
- **E.** The documents whose claims these fixes change: `docs/security/trust-boundaries.md`,
  `docs/integrations/agent-client.md`, `docs/tutorials/02-agents-and-subagents.md`,
  `docs/security/takeover-design.md`, `docs/security/remote-transport-threat-model.md`.

Deliberately **not** in scope: everything in **Not examined** below. `docs/release/readiness.md` was read
for context only and not edited, per the commission.

## What I executed

Setup (a scratch worktree; the existing checkout was untouched):

```
git fetch origin
git worktree add C:\Users\joche\source\repos\st-review3 -b review/security-round3 origin/main
npm ci
git rev-parse HEAD   # edb1a1958279f150652fe279d6339f7d97eba5d8
```

Shipped suites, at that commit:

| command | result |
| --- | --- |
| `npm test` | **exit 0** (unit, native, server, fault, agent and desktop suites; the last reports 91/91) |
| `npm run test:server` | **107/107 pass**, 134.6 s |

Independent probes (throwaway, under `%TEMP%\st-r3-probe`, not committed; the socket ones start the real
transport, the state ones drive the real dispatcher with a scripted response sink so "the response was
never delivered" is exact):

| probe | what it exercises | result |
| --- | --- | --- |
| **P1** bounds | a line at the exact byte ceiling, 200 pipelined requests, an oversized line, connection recycling | see Q1 / findings 1, 2 and 4 |
| **P2** backpressure | real server subprocess, client handshakes then **pauses its read side**, requests 256 recordings | server RSS **75 → 223 MiB**, +148 MiB, linear |
| **P3a** takeover | undelivered takeover, then a delivered one; owner, capability, retired set, boundary, audit, delegation | rollback clean on all six |
| **P3b** handover/label | undelivered handover; cross-session revoke; label shapes | handover **strands**; label bounded and optional |
| **P3c** retired set | rollback over a non-empty retired set, and at the 8-entry bound | preserved, except the oldest is evicted |
| **P4** audit | 9 request shapes on a real socket server, stderr captured | 2 refusal classes unrecorded; no token value |
| **P5** label reach | grant with a unique label, then observe / list / recording / mailbox / audit | the label appears only in the `terminal.grant` result |

Mutation runs (a copy of `src/` and `test/` under `%TEMP%\st-r3-mut` with a `node_modules` junction; each
patch was asserted to have applied before the run):

| # | mutation | test | expected | measured |
| --- | --- | --- | --- | --- |
| M1 | remove the line cap (`if (false)`) | AUTH-15 | fail | **fail** (283 ms) |
| M2 | `MAX_CONNECTIONS = 1_000_000` | AUTH-16 | fail | **fail** (20.2 s timeout) |
| M3 | delegated post reverts to `senderFor(...)` (`from: null`) | AUTH-17 | fail | **fail** |
| M4 | empty the takeover `rollback()` | TK-07 | fail | **fail** |
| M1b | keep the line cap but drop `socket.end()` | AUTH-15 | fail | **fail** (the "connection closes" half is real) |
| M8 | pass the shared `'stdio'` scope instead of the connection scope | AUTH-13 | fail | **fail** |
| M9 | remove the `$/cancelRequest` refusal | AUTH-10b | fail | **fail** (21.4 s) |
| M5 | `MAX_INFLIGHT = 1_000_000` | all `AUTH-*` | fail | **pass 14/14 — gap** |
| M6 | rollback no longer deletes `previousOwner` from `retiredOwners` | TK-07 | fail | **pass — gap** |
| M7 | rotation audited at dispatch instead of commit | TK-07 | fail | **pass — gap** |

The four mutation tests the commission named (AUTH-15, AUTH-16, AUTH-17, TK-07) **all fail when the
behaviour they protect is disabled**, so round 2's finding 3 (a test that passed with its fix removed) is
not repeated by these four. M5/M6/M7 record what is still not asserted (finding 7).

## Answers to the commission's questions

### 1. Do the new bounds hold under adversarial input?

**Partly.** Line, connection and per-connection concurrency bounds hold for a live connection; two
unbounded paths remain.

- **A line at the limit.** The check is `buffer.length > MAX_LINE_BYTES` on the whole buffer *including* the
  newline, so the effective maximum is 1 MiB − 1 including `\n`. Measured: a total of 1,048,575 and
  1,048,576 chars (with `\n`) are accepted and dispatched; 1,048,577 and 1,048,578 are refused with
  `-32000 Request line too long`. That is a one-byte boundary ambiguity, not a defect.
- **Many small lines.** 200 pipelined `terminal.wait` lines in one write: **64 results and 136
  `-32001 Too many in-flight requests`**. Every id is answered, so no client hangs; but a legitimate
  pipelined client loses requests and the refusal carries the authorization code (a client that treats
  `-32001` as "token revoked" will reconnect). The `inflight > MAX_INFLIGHT` test allows 65, not 64.
- **Slow drip that never completes a line.** The cap fires at 1 MiB; there is still no handshake deadline,
  so 64 connections can be held open without a token (finding 5).
- **Half-close / stop reading.** Two separate problems, both measured — finding 1 (write backpressure) and finding 2
  (in-flight work survives the connection). Backpressure is the severe one: `send()` ignores
  `socket.write() === false` (`src/socket-transport.js:61-64`), so a client that pauses its read side makes
  the server buffer whole responses without limit.

### 2. Does the per-connection scope isolate ids, over a connection's life and after a reconnect?

**Yes.** `scope = sock-${randomUUID()}` is minted per connection (`src/socket-transport.js:57`),
`handleRequest` keys `pendingRequests` by `${scope}:${id}` (`src/server.js:498`), and `cancelRequest` reads
only its own key. AUTH-13 (the parent cancels an id that a socket request is also using; the parent's
request is the one cancelled, the socket's completes) passes, and **M8** (passing the shared `'stdio'`
scope again) makes it fail in 5.5 s. A reconnect mints a new scope, so the same id on the new connection is
a different entry. The socket's own `$/cancelRequest` is refused, so a socket cannot even cancel its own
ids; that is a deliberate narrowing, not an isolation failure. Reusing an id on one connection overwrites
the earlier entry (ordinary JSON-RPC duplicate-id behaviour), which is harmless here because cancellation
is refused.

### 3. Does takeover rollback leave any state inconsistent when the response is lost?

**No — all six named pieces of state are correct (P3a, P3c).** With the response built and reported
undelivered:

| state | after rollback |
| --- | --- |
| owner token | restored (`s.owner === previousOwner`); the previous owner could type |
| takeover capability | restored; a retry with it succeeded |
| retired set | `previousOwner` removed (size 0 from an empty set; size 1 and the older entry intact from a non-empty one) |
| boundary marker | unchanged (0 boundaries from the undelivered attempt; exactly 1 after the retried, delivered takeover) |
| audit | **no** `takeover.rotate` line for the undelivered attempt; exactly 1 after the delivered one |
| delegated tokens | the delegated token still revocable (`{revoked:1}`) after rollback; gone (`Unknown token`) after commit |

The one inconsistency is cosmetic: if the retired set is already at its 8-entry bound, the dispatch-side
`while(size>8)` evicts the oldest entry permanently, and the rollback cannot restore it — measured
8 → 7 (P3c). Consequence: an owner displaced nine rotations ago is told `Input ownership required` instead
of `Ownership lost`. Diagnostic only.

**`terminal.handover` was not converted.** Its rotation, revocation and audit still happen in `dispatch`
before the response, so a lost handover response still strands the session (finding 3).

### 4. Can the `label` reach anywhere it should not?

**No authority leak found, and it is optional.** `TokenStore.grant` sanitises it
(`typeof label === 'string' && label.trim() ? label.trim().slice(0,64) : null`,
`src/tokens.js:50`) and every non-string,
empty or whitespace label becomes `null`; a 200-character label becomes 64; a newline or NUL inside a label
is preserved in the value but never written anywhere unescaped. Verified with P3b:

- omitted / `''` / `'   '` / `42` / `{evil:true}` → `label: null`;
- **P5**: a grant labelled `MARKER-7f3a` returns the label in the `terminal.grant` result **only** — it is
  absent from `terminal.observe`, `terminal.list`, `terminal.recording`, `terminal.mailbox` and the audit
  (1 line for the grant), and no token value appears in the audit or in `observe`/`list`;
- it reaches exactly one channel: the `from` field of a message in the token's **own** session's mailbox,
  prefixed `delegate:` (`delegate:reviewer`, or `delegate:tok-1` with no label). It cannot be posted into
  another session: `mailboxFor` is called with the token's own session and the substituted capability.
- `TokenStore.describe()` also carries the label, but `describe()` has no caller outside tests.

`delegate:` cannot equal a bare session id, so a label cannot impersonate a session sender. Two residuals,
both informational: the `from` field is now an untyped string whose contract changed from
`<session id> | null` to `<session id> | delegate:<label> | null` without updating the one consumer that
assumes a session id — `apps/desktop/bridge/session-bridge.js:654` maps anything else to `null` (unreachable
today: the desktop holds no scoped tokens); and a non-string label is silently dropped rather than refused,
contrary to the module's "refused rather than dropped" rule for scopes.

### 5. Does the audit now record the truth for every path?

**For every dispatched request, yes; for two transport-level refusals, no.** P4, real socket server,
stderr captured:

| path | answer | audit |
| --- | --- | --- |
| refused scope (`observe` token, `terminal.type`) | `-32001` | `token.use … outcome:"error"` ✔ |
| unknown method | `-32001` | `token.use … outcome:"error"` ✔ |
| session that does not exist | `-32000` | `token.use … outcome:"error"` ✔ |
| missing `id` / wrong `jsonrpc` | `-32000` | `token.use … outcome:"error"` ✔ |
| `$/cancelRequest` | `-32001` | `token.use … outcome:"refused"` ✔ |
| revocation mid-connection | drop | `token.revoke` + `socket.revoked` ✔ |
| oversized line | `-32000` | `socket.rejected`, reason `line too long` ✔ |
| **invalid JSON** | `-32000` | **no line** ✘ |
| **method not a string** | `-32000` | **no line** ✘ |
| **`Too many in-flight requests`** (6 in P4) | `-32001` | **no line** ✘ |

A mutation of the old defect (M7 — audit the rotation at dispatch, so an undelivered takeover is audited as
a rotation) is not detected by TK-07, so "the audit describes only rotations the caller learned about" is a
code property with no test. The `token.use` outcome is taken from the payload, not from `send()`'s return
value, so a dispatched request whose **response** could not be written is still audited `ok`; for every
socket-reachable method that is truthful (the action happened), and the one rollback path that would make
it false — an undelivered `terminal.takeover` — is unreachable over the socket because the scope table
refuses it.

### 6. Did any fix weaken an earlier property?

**No weakening found.** Checked by execution, not by reading the diff:

- **List filtering / gating** — AUTH-12 passes: an `input` token is refused `-32001 Insufficient scope:
  terminal.list requires observe`, and an `observe` token gets exactly its own session. The dispatcher now
  filters as well as gates (`src/server.js:323-324`), so the transport's filter is redundant but harmless.
- **Session scoping** — AUTH-01b passes; the substitution still runs after the scope check and overwrites
  the request's `owner`/`capability`; a cross-session name is refused before dispatch.
- **Single-use takeover** — TK-02 passes. Consuming the capability in `dispatch` (before commit) is what
  keeps it single-use under a same-chunk race; only an **undelivered** takeover restores it, and its new
  owner token was never delivered.
- **Handover revocation** — AUTH-09 passes; and it now also revokes when the response is lost (which is part
  of why finding 3 is unrecoverable).
- **Cancellation** — AUTH-10b was rewritten and now fails when the refusal is removed (M9, 21.4 s), so
  round 2's finding 3 is genuinely fixed. The refusal itself is now belt-and-braces: with the per-connection
  scope, a forwarded cancellation could only reach the same connection's ids.
- **Authority-moving methods** stay unreachable to a token: AUTH-05 passes for `create`/`grant`/`takeover`,
  and `handover`/`revoke` are refused by the same `SCOPE_FOR_METHOD` check before dispatch.

### 7. Mutation-testing the new security tests

All four named tests are genuine (table above). Three gaps remain in the same class as round 2's finding 3:
`MAX_INFLIGHT` (one of the three bounds #100 claims) is not asserted by **any** shipped test — removing it
leaves all 14 socket tests green; and TK-07 does not notice a rollback that keeps the old owner in the
retired set, nor a rotation audited before delivery.

## Findings

### 1. MEDIUM — response backpressure is unbounded: a `record` token can grow the host without limit

**What is wrong.** `send` ignores the `socket.write()` return value and never pauses the socket
(`src/socket-transport.js:61-64`), and `MAX_INFLIGHT` counts requests, not bytes buffered. A client that
completes the handshake and then stops reading makes the server buffer every response in memory.

**Demonstration (P2, real server subprocess, client paused after the handshake, `record` token, recording
response 588,641 bytes).** Four batches of 64 `terminal.recording` requests:

```
base 75 MiB → 111 → 149 → 186 → 223 MiB   (+148 MiB over 256 requests, linear)
```

Each batch completes (the in-flight counter drains) so the client can issue the next one indefinitely. A
session with `recordBytes` at the 16 MiB ceiling makes a batch `64 × ~22 MiB`, and a `record` token is a
least-privilege delegation. This is the part of #90 F6's recommendation ("pause the socket when `write()`
returns false") that #100 did not implement; the threat model's T7 still promises a per-token rate limit,
which also does not exist.

**Recommendation.** Honor backpressure (`if (!socket.write(line)) socket.pause()` and resume on `'drain'`),
and cap the per-connection buffered bytes as well as the request count. Add a test with a paused client and
a large `terminal.recording` response.

### 2. MEDIUM — the in-flight bound is per live connection, so destroying the connection leaves its requests running

**What is wrong.** `MAX_INFLIGHT` is checked against a per-connection counter (`src/socket-transport.js:125`),
and nothing on the socket's `close` path aborts the `handleRequest` work already dispatched. A client can
fill its 64 slots with `terminal.wait`/`terminal.stream` long polls, destroy the socket (releasing the
`MAX_CONNECTIONS` slot), reconnect, and repeat. The waits stay registered on the session's waiter set for
their full 30 s.

**Demonstration (P1, real transport in-process so `s.waiters` is inspectable).** 100 rounds of
{handshake → 65 `terminal.wait {timeoutMs:30000}` → destroy the socket}:

```
rounds 100  connectionsOpen 0  session.waiters 0 → 6400
RSS 75 → 108 MiB, 10.3 s  (623 waits/s on a sequential harness)
```

The 6,400 pending waits exist with **zero connections open**; a parallel client can multiply the rate, and
each waiter is a timer plus closure plus a `pendingRequests` entry with a 30 s lifetime. This is
availability only, but it comes from an `observe` token — the scope a read-only watcher is given. No
shipped test covers `MAX_INFLIGHT` at all (M5).

**Recommendation.** Abort a connection's in-flight requests on `close` (an `AbortController` per connection,
raced in `handleRequest`), or refuse to tear down until they settle. Add a test: fill a connection, destroy
it, and assert the waiter set does not grow.

### 3. MEDIUM — `terminal.handover` still strands the session when its response is lost

**What is wrong.** #97 made `terminal.takeover` a committed operation; `terminal.handover`
(`src/server.js:411-425`) still rotates the owner, retires the old token and revokes the session's
delegations inside `dispatch`, before the response is written. A lost or timed-out response leaves a
session whose owner token nobody holds.

**Demonstration (P3b, scripted sink reports non-delivery).**

```
responseBuiltWithOwner true   ownerRotatedAnyway true   oldOwnerRetired true
takeoverCapability null       rotationAudited 1         delegation revoked
old owner terminal.type  → "Ownership lost"
old owner terminal.close → "Ownership lost"
sessionStillRegistered true
```

The capability is `null` because the session was created without `takeover`, which is the default and the
common case; with one, a supervisor could still recover. The agent client exposes `handover`
(`packages/agent-client/index.mjs:293`), so a client timeout is enough. This is the unfixed half of #90 F4,
not a regression.

**Recommendation.** Give `handover` the same deferred commit/rollback treatment as takeover (rotate on
dispatch, retire/revoke/audit on commit, restore on rollback) and add the handover analogue of TK-07. If
handover is deliberately not made recoverable, say so where `handover` is documented, because "the owner
gives the keyboard away" currently also means "a lost response burns one of 16 slots".

### 4. LOW — the line cap calls `end()` rather than `destroy()` and never clears `buffer`

**What is wrong.** On the over-limit path the server sends one error, audits, calls `socket.end()` and
returns, leaving `buffer` at its over-limit size (`src/socket-transport.js:68-73`). `end()` is a half-close;
on POSIX the read side stays open, so a client that ignores the FIN keeps appending to `buffer` — the
unbounded-growth defect the cap exists to prevent, one platform over.

**Demonstration (P1, Windows).** After the refusal the server processed at least one more 64 KiB chunk
before the named pipe closed: two `socket.rejected` `line too long` lines with `bytes` 1,114,112 then
1,179,648, then the client's writes failed. Windows named pipes do not support the half-close that POSIX
sockets do, so the growth was bounded here at ~2 chunks; **I did not execute the POSIX path**, where
`shutdown(SHUT_WR)` leaves reads open. Also: `bytes` is `buffer.length` (UTF-16 code units), not bytes.

**Recommendation.** `socket.destroy()` after the refusal, and reset `buffer`. Add a Linux test that keeps
writing after the refusal and asserts the process RSS stays flat.

### 5. LOW — no handshake deadline, so the connection cap is a complete lockout

**What is wrong.** There is still no timer for a connection that never authenticates; the only bound is
`MAX_CONNECTIONS = 64` (`src/socket-transport.js:19,41`). A process that can reach the endpoint — any local
process the named pipe's default security descriptor admits, or any process that can open the Unix socket
file — can hold all 64 slots with unauthenticated connections and deny the socket transport for as long as
it likes (the host process and stdio are unaffected). This is #90 F8's handshake-deadline recommendation,
still absent.

**Recommendation.** Drop a connection that has not handshaken within a few seconds, and add it to the
`AUTH-16` test.

### 6. LOW — two transport-level refusals are invisible to the audit

**What is wrong.** Requests refused before `handleRequest` (invalid JSON, non-string `method`) and requests
refused by the in-flight cap produce no audit line at all (P4: 2 + 6 refusals, zero lines). Every other
refusal examined is recorded. The audit is the T8 control for silent abuse, and a flood of these is
exactly the traffic it cannot see.

**Recommendation.** Audit the three classes with the same shape as the existing refusals (`socket.rejected`
with a reason, or `token.use` with `outcome:"refused"`), and assert one of them in a test.

### 7. LOW — one of the three new bounds is untested, and TK-07 does not pin two rollback properties

**What is wrong.** Mutation M5 (`MAX_INFLIGHT` removed) leaves **all 14** socket tests green: the in-flight
bound has no test. M6 (rollback keeps the old owner in `retiredOwners`) and M7 (rotation audited at
dispatch) both leave TK-07 green. These are the same "a test that cannot fail" class as round 2's finding 3;
the four tests the commission named are genuine, but the coverage around #100 and #97 is not complete.

**Recommendation.** A test that pipelines `MAX_INFLIGHT + 1` requests and asserts the refusal; a TK-07
assertion that no `takeover.rotate` line exists for the undelivered attempt; and an assertion on the retired
set or the `Ownership lost` answer after rollback.

### 8. LOW — the fixes left the operator-facing documents wrong, and one edit introduced a typo

**What is wrong.** Every claim-bearing document this work touches is still incorrect somewhere:

- `docs/security/trust-boundaries.md:14` now reads "…never a network listener. Behind it, there is no
  **listeninger**, or HTTP surface." The patch that was meant to answer #90 finding 11 introduced a typo,
  and the body is unchanged and still false: `:21-25` "The runtime speaks … stdin/stdout and **nothing
  else**", "There is no network listener to authenticate and no IPC endpoint to discover", "(design only,
  nothing in it is implemented yet)", `:27-29` "The remote transport **does not exist yet**", `:33-35`
  "Only the process holding the pipe can send requests", "Nothing is authenticated". The capability table
  (`:44-49`) and the verification map (`:91-104`) list no scoped token, no socket and no `AUTH-*` test.
  This is the document an operator reads before exposing `--socket`, and round 2's finding 2 is therefore
  only cosmetically addressed.
- `docs/tutorials/02-agents-and-subagents.md:72` — "**`from` names the sender, and only an edge post gets
  one.** … the session's own mailbox capability, which is the host speaking — no sender" is false since
  #101: a delegated post uses the session's own capability and **does** get a sender (`delegate:<label>`).
- `terminal.grant`'s new `label` parameter and the `delegate:` sender shape are undocumented in
  `docs/integrations/agent-client.md:34` and `docs/streaming-and-recording.md:272-284`.
- `docs/security/takeover-design.md`: its TK-07 is "takeover of a session already owned by a human is
  refused rather than chaining"; the shipped TK-07 is the rollback test. Its TK-05 is still "a non-boolean
  takeover parameter is refused". Step 3 ("from token id, to token id") is not met — `takeover.rotate`
  carries `sessionId` only, and owner tokens have no id.

**Recommendation.** Rewrite the trust-boundary transport section for the socket (party, handshake, token
gate, what it does not protect: peer authentication, the 64-slot lockout, the operator tunnel), fix the
tutorial's `from` sentence, document `label`/`delegate:`, and renumber the design's test plan or map it to
the shipped test names.

### Residuals from earlier rounds (re-checked, unchanged, not regressions)

- **`terminal.revoke` is still not session-scoped.** P3b: the owner of session B revoked session A's token
  (`{revoked:1}`) and the token was really dead (a second revoke answered `Unknown token`). A bogus token
  now answers `Unknown token` rather than a false success, which is an improvement. (#90 F9.)
- `terminal.list` still returns `parent` — another session's runtime id (#90 F14).
- No per-token rate limit, despite threat-model T7; `takeover.rotate` lacks the from/to ids the design
  promises; `MCP-04`'s containment regex omits `takeover`; the socket `initialize` still advertises fewer
  fields than stdio; the owner/capability comparisons are not constant-time.
- `terminal.handover` revoking delegations *before* the response is part of finding 3 (it makes the strand
  unrecoverable), not a separate isolation defect.

### Informational

- `inflight > MAX_INFLIGHT` allows 65 concurrent requests, not 64.
- The effective line ceiling is `MAX_LINE_BYTES − 1` characters including the newline.
- A refused in-flight request and the cancellation refusal both use `-32001`, the authorization code.
- The over-limit audit can itself be flooded (one line per chunk until the peer's writes fail).

## Per-fix table

| fix | claim | verdict |
| --- | --- | --- |
| **#96** | `terminal.list` needs `observe`; AUTH-10b can now fail; docs corrected | **list: confirmed** (AUTH-12, and the dispatcher filter is now the primary one). **cancellation test: confirmed** (M9 fails the test in 21.4 s). **docs: regressed** — the trust-boundary patch added a typo and left the body contradicting it (finding 8). |
| **#97** | a takeover whose response is lost no longer strands the session | **confirmed for takeover** (P3a: owner, capability, retired set, boundary, audit, delegation all correct; TK-07 fails when rollback is emptied, M4). **Not confirmed for handover** (finding 3). |
| **#98** | request ids are namespaced per connection | **confirmed** (AUTH-13; M8 fails the test in 5.5 s; reconnect gets a fresh scope). |
| **#99** | the audit records the outcome a request had; rotations audited | **confirmed for dispatched requests** (P4: refused scope/unknown method/cross-session are `error`, cancel is `refused`, rotations are recorded once and only on commit; AUTH-14). **Two transport-level refusals still produce no line** (finding 6); no token value appears in any audit line. |
| **#100** | bound socket input, connections and in-flight requests | **partially confirmed.** Line cap (AUTH-15, M1, M1b) and connection cap (AUTH-16, M2) hold. In-flight holds only per live connection: **finding 1** (backpressure) and **finding 2** (teardown) leave memory unbounded, and **finding 7** (M5) shows `MAX_INFLIGHT` has no test. `end()` instead of `destroy()` on the line path is finding 4. |
| **#101** | a delegated mailbox post names its delegate | **confirmed** (AUTH-17, M3; P3b label shapes). No leak to logs, DTOs or another session's mailbox. **Documentation contradicted** (finding 8); the `from` contract change is not reflected in the one consumer that assumes a session id (informational). |
| **#90-F7** (revocation reaching in-flight waits) | — | **not in the reviewed commit.** It was pushed as `42a7098` / branch `fix/92-inflight-revocation` during this review and merged to `main` as `3aac9f7` (PR #102) after it; I did not review it (see Not examined). Its per-token abort hook addresses revocation, not finding 2, which is connection teardown. |

## Verdict

**pass-with-follow-ups.**

Four of the six fixes do exactly what they claim (#96's list gate and rewritten cancellation test, #98, #99
and #101). The list is gated again; cancellation ids are namespaced per connection and the rewritten
AUTH-10b can fail; `token.use` now records the outcome the request had and both rotations are audited; and a
delegated post is attributed to its delegate with an optional, bounded label that reaches nothing else. The
mutation runs show every one of those behaviours is load-bearing, and the four tests the commission named all
fail when disabled. That is a real improvement over round 2, and I found **no regression in an earlier code
property** — list filtering, session scoping and single-use takeover still hold. The one regression is in a
document (#96's trust-boundary edit, finding 8).

The other two fixes are partial, and that is why this is not a pass. #97 fixed takeover but not handover: a
lost `terminal.handover` response still strands a session and burns one of 16 slots (finding 3). #100's headline
("bound … in-flight requests") is only true for a live connection: two unbounded-memory paths remain, and
both are reachable with an ordinary delegated credential — a `record` token can make the host buffer
responses without limit by not reading (finding 1, +148 MiB measured), and an `observe` token can accumulate
thousands of pending waits by recycling connections (finding 2, 6,400 waits with zero connections open, measured).
Those three are MEDIUM; the rest are LOW.

`docs/release/readiness.md` should keep the socket-limits and handover rows builder-only until findings 1–3 are
addressed; I did not edit that file, per the commission.

## Not examined

- **POSIX and macOS.** Every test, probe and mutation ran on Windows 11. The Unix-domain-socket path, its
  file permissions, the stale-socket unlink race, and — most importantly for finding 4 — whether a half-closed
  socket keeps its read side open were **not executed**. Finding 4's POSIX half is a code-level argument, not a
  measurement.
- **A real multi-user host.** Whether another local OS user can connect to the Windows named pipe under
  Node's default security descriptor was not tested, so the severity of finding 5 (64-slot lockout) is bounded by
  "a process that can already reach the pipe".
- **The #90-F7 change.** It was not in `edb1a195`; it landed on `main` as `3aac9f7` (PR #102) after this
  review began. I saw its commit message and diff at a glance (a per-token `AbortController` raced against
  delegated waits) but did not run it, mutate it, or judge its tests or its `AUTH-18`.
- **The desktop UI and bridge.** Not rendered, not clicked. I read `session-bridge.js` only to check how a
  `from` value is consumed; I did not re-run the IPC/bridge suites for this diff.
- **The native, fault-injection and Playwright suites separately.** They ran inside `npm test`, which
  exited 0, but I did not inspect their output or treat them as evidence for any finding.
- **Load and endurance.** The bounds probes are single clients at the scale stated; I did not run
  `test/bench/*` or measure the host under a sustained parallel attack, so the rates in findings 1 and 2 are lower
  bounds on what a real attacker achieves.
- **Constant-time comparison and timing side channels** on `owner`/`capability`; noted, not measured.
- **The Python client, MCP adapter and agent-client behaviour** beyond reading the one `handover` call site.
- **The individual issue acceptance criteria** of #92/#96–#101 as a Verifier run. This is a review of the
  fixes and their tests, not an independent execution of the issue text.
- **`docs/release/readiness.md`** — read for context, not edited.
