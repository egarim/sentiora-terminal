# Review — fourth round on the #104–#107 fixes (handover rotation, socket backpressure, scoped revoke, audit-order test)

- **Reviewer:** independent reviewer agent (`reviewer4`, delegated by `lead`). I did not author any of the
  changes under review.
- **Commit:** `6d74ee9f5f49e8342aac876ea319565db8854c19` (merge of #107). It contains #104 `34d2cca`
  (merge `ea3453e`), #105 `d55ddc2` (merge `9739353`), #106 `81d79f9` (merge `d7353a0`) and #107
  `2c8a127` (merge `6d74ee9`).
- **Date:** 2026-11-29
- **Role:** Reviewer (correctness/architecture/security), per
  `docs/decisions/0003-three-roles-builder-reviewer-verifier.md`. This is a **fourth round**: it judges
  the fixes for `docs/reviews/2026-11-29-security-round3.md` (#103) and looks for regressions those
  fixes introduced. The round-3 record is **not on `main`** — PR #103 is still open and the file exists
  only on `review/security-round3`; I read it from that branch (`74082e9`).
- **Environment:** Windows 11 Pro (`10.0.26200`), Node `v24.18.1`, npm `11.16.0`. Every probe below
  drives the real `src/server.js` dispatcher; the socket probes drive the real
  `src/socket-transport.js`. The only non-product code is throwaway under `%TEMP%`.

## Scope

Examined at the commit above:

- **A. #104** — `src/server.js` `terminal.handover`: rotation, deferred sink, `commit()`
  (boundary + `revokeSession` + `handover.rotate` audit), `rollback()`, `test/server.test.js` `TK-08`,
  and the `docs/security/trust-boundaries.md` sentence the commit says it repaired.
- **B. #105** — `src/socket-transport.js`: `HANDSHAKE_TIMEOUT_MS`, the `send()` pause/`drain` pair, the
  audit lines the commit message names, the line-cap path, and `AUTH-19` in
  `test/socket-transport.test.js`.
- **C. #106** — `src/server.js` `terminal.revoke`, and `AUTH-20` in `test/handover.test.js`.
- **D. #107** — the two new assertions in `TK-07` (`test/server.test.js`).
- **E.** The still-open round-3 item: the in-flight bound is per live connection and destroying a
  connection leaves its waits running. Re-checked by execution, plus a hunt for a cheap containment.
- **F.** Round-3's other open items, re-checked where the four changes touch them: #103 findings 1
  (backpressure), 4 (line cap `end()` vs `destroy()`), 5 (handshake deadline), 6 (silent refusals),
  7 (untested bounds / audit order / retired set), 8 (documents), and the `terminal.revoke` residual.

Deliberately **not** in scope: everything in **Not examined** below. `docs/release/readiness.md` was
read for one line of context and **not edited**, per the commission.

## What I executed

Setup (scratch worktree; the existing checkout was untouched):

```
git fetch origin
git worktree add C:\Users\joche\source\repos\st-review4 -b review/security-round4 origin/main
npm ci
git rev-parse HEAD   # 6d74ee9f5f49e8342aac876ea319565db8854c19
```

Shipped suites at that commit:

| command | result |
| --- | --- |
| `npm run test:server` | **111/111 pass**, 141.3 s |
| `node --test test/server.test.js` | 18/18 pass |
| `node --test test/handover.test.js test/socket-transport.test.js` | 31/31 pass |

Independent probes (throwaway, under `%TEMP%\st-r4-probe`, not committed; each imports the real
`src/` modules, changes nothing, and prints JSON):

| probe | what it exercises | result |
| --- | --- | --- |
| **P1** handover state | a real session; `dispatch`/`handleRequest` with a sink that refuses delivery; takeover as the control; owner, retired set, capability, boundary events, delegated tokens, audit lines | handover rollback clean on all six (the state table in answer 1), including through the production `handleRequest` path |
| **P1b** eviction | rollback with the retired set already at its 8-entry bound | handover and takeover both 8 → 7; the oldest entry is evicted permanently (same as round 3) |
| **P1c** concurrency | a handover and a takeover dispatched back-to-back, takeover delivered, handover rolled back | rollback restores the pre-handover owner and silently undoes the delivered takeover (informational: takeover's rollback has the same shape, not separately measured) |
| **P2** backpressure | real transport + real dispatcher in-process; a 3,167,834-byte `terminal.recording` response; one `observe+record` token; one connection that handshakes then pauses its read side; one chunk of 100 pipelined recording requests | RSS **89 → 789 MiB (+700)** on the first batch; a second batch adds **0**; resume drains 65/65; the paused connection survives token revocation |
| **P2b** line cap | 2 MiB line, then 40 × 64 KiB writes after the refusal, with `allowHalfOpen: true` | `Request line too long`; a **second** `socket.rejected` at `bytes: 1179648` (past the 1,048,576 cap) — the buffer grew after the cap and was not reset; no `destroy()` |
| **P2c** teardown | 20 rounds of {handshake → 65 `terminal.wait` → destroy the socket} | **1,280 session waiters** with **0 connections open** (round-3 finding 2 still open) |
| **P2d** handshake | unauthenticated connection left idle; authenticated connection held past the deadline | destroyed at **10,097 ms**, one `handshake timeout` audit, 0 connections; authenticated connection open past 11.5 s, no timeout audit, still serves a request |
| **P3** revoke | two sessions; same-session revoke, foreign live token, unknown token, wrong owner, timing, expired foreign token, non-string token | same-session `{revoked:1}`; foreign `-32001` and the token survives; unknown answers **identically** (`-32001` / same message); foreign median 9 µs vs unknown 7 µs; an expired foreign token still triggers that session's expiry side effects |
| **P5** refusal audit | invalid JSON, 100 pipelined waits (in-flight refusal), oversized line; audit captured as events | invalid JSON **not audited**, in-flight refusal **not audited**, oversized line audited (twice, because the buffer was not reset) |

Mutation runs (a copy of `src/` and `test/` under `%TEMP%\st-r4-mut` with a `node_modules` junction;
each anchor was asserted to apply, each mutation restored afterwards; command
`node --test --test-timeout=180000 --test-name-pattern=<test> <file>`):

| # | mutation | test | expected | measured |
| --- | --- | --- | --- | --- |
| M1 | empty the handover `rollback()` | TK-08 | fail | **fail** |
| M2 | audit `handover.rotate` at dispatch (and keep it at commit) | TK-08 | fail | **pass — gap** |
| M3 | `tokens.revokeSession` at dispatch (and keep it at commit) | TK-08 | fail | **pass — gap** |
| M4 | rollback keeps the previous owner in `retiredOwners` | TK-08 | fail | **pass — gap** |
| M5 | delete `s.markBoundary('handover')` from `commit()` | TK-08 | fail | **pass — gap** |
| M6 | audit `takeover.rotate` at dispatch instead of commit | TK-07 | fail | **fail** |
| M7 | audit `takeover.rotate` at dispatch **and** commit | TK-07 | fail | **fail** |
| M8 | remove the `takeover.rotate` audit entirely | TK-07 | fail | **fail** |
| M9 | takeover rollback keeps the old owner in `retiredOwners` (round-3 M6) | TK-07 | fail | **pass — gap, still open** |
| M10 | `MAX_INFLIGHT = 1_000_000` | AUTH-19 | fail | **fail** (6.7 s) |
| M11 | remove the `inflight > MAX_INFLIGHT` check | AUTH-19 | fail | **fail** (6.7 s) |
| M12 | remove the `target.sessionId !== s.id` check | AUTH-20 | fail | **fail** |
| M13 | invert the session check (only foreign tokens revocable) | AUTH-20 | fail | **fail** |
| M14 | unknown token keeps `-32001` but gets a different message | AUTH-20 | fail | **pass — gap** |
| M15 | unknown token gets a different code (`-32000`) | AUTH-20 | fail | **fail** |
| M16 | disable the backpressure pause (`&& !paused` → `&& false`) | all of `socket-transport.test.js` | fail | **16/16 pass — gap** |
| M17 | delete the handshake deadline entirely | all of `socket-transport.test.js` | fail | **16/16 pass — gap** |

## Answers to the commission's questions

### 1. Does the handover rollback leave any inconsistent state when the response is lost? Compare with takeover.

**No — handover rollback is now state-for-state the same as takeover, and clean on every named piece
(P1, both at `dispatch` and through the production `handleRequest` rollback path).**

| state | during the undelivered rotation | after `rollback()` |
| --- | --- | --- |
| owner | rotated (`s.owner === next`), old token answers `Ownership lost` | restored; the old owner types (`revision: 1`) |
| takeover capability | untouched (handover does not consume it) | still the original value |
| retired set | `[previousOwner]` | `[]` |
| boundary marker | 0 boundaries | 0 boundaries |
| delegated tokens | still live (a revoke during the pending window returns `{revoked:1}`) | still live (revoke returns `{revoked:1}`) |
| audit | no `handover.rotate` line | no `handover.rotate` line |

The undelivered token is a stranger afterwards (`Input ownership required`), not a second owner. The
retry hands over again, and the retried owner is the only one who can type. The same cosmetic
inconsistency round 3 reported for takeover applies: if `retiredOwners` is already at the 8-entry bound,
the dispatch-side `while(size>8)` evicts the oldest entry and rollback cannot restore it (P1b, 8 → 7).
Diagnostic only.

The one difference from takeover is a *missing* piece of state, not an inconsistent one: handover has no
capability to restore, and it does not touch one. That is correct.

Concurrency caveat (informational, not a #104 regression): rollback writes `s.owner = previousOwner`
unconditionally. If a handover and a takeover are in flight at once, a delivered takeover can be undone
by the other request's rollback (P1c). Only reachable with a scripted delivery sink, and takeover has
the same shape.

### 2. Does the backpressure pause introduce a deadlock?

**No host deadlock, and the pause does resume (P2: 65/65 responses arrive after `resume()`).** The
transport never awaits a client read: `send()` returns immediately, `handleRequest` resolves, and the
pending bytes live in the socket's write buffer. There is no cycle in which the host waits on the client
that must first read what the host is writing. The `drain`/`paused` ordering is also safe: `write()`
returning false schedules `drain` after the current synchronous block, so `paused` is always set before
the handler can fire.

What the pause **does** leave is a connection that can stall forever, and two consequences:

- **One paused connection still buffers a whole batch.** The pause stops *reading new requests*; it does
  not stop producing responses for the up-to-65 requests already dispatched. `send()` writes even when
  `paused` is true. P2 measured +700 MiB on one paused connection with a 3.17 MB response
  (`65 × 3.17 MB` of JSON). This is finding 1 below.
- **A paused connection holds its slot and its token indefinitely.** There is no post-handshake idle
  timeout, and revocation is only noticed on the *next* request (`tokens.verify` per line). P2 revoked
  the connection's token and the connection stayed open (`connections: 1`). Pre-existing, but the pause
  makes "stuck forever" the normal state of a misbehaving client.
- A paused socket does **not** hold a session waiter beyond that waiter's own bound: `terminal.wait`
  always resolves at `min(timeoutMs, 30 s)`. What grows the waiter set is the teardown path
  (question 6), not the pause.

### 3. Does the handshake timer leak or fire on an authenticated connection?

**No leak observed, and an authenticated connection is not reaped (P2d).** The timer fires at
`10,097 ms` on an idle unauthenticated connection, writes exactly one `socket.rejected`/`handshake
timeout` line, destroys it, and the slot returns to 0. An authenticated connection is still open after
11.5 s, produces no timeout audit, and still serves a request — the callback's `grant !== null` guard is
correct. `close` clears the timer, so no connection's timer outlives it. The timer does stay scheduled
for the full 10 s after a handshake and then returns; that is bounded (one timer per connection, at most
64) and harmless.

At exactly the deadline the two events race: if the deadline callback runs first it audits
`handshake timeout` and destroys a connection whose handshake bytes may already be in flight; if the
handshake runs first the callback returns early. I could not construct a case where an *accepted*
connection is destroyed, but a `socket.rejected handshake timeout` line for a connection that would have
authenticated is possible in principle. Not a defect, an audit accuracy note.

**However: no shipped test exercises the deadline at all.** M17 deletes it entirely and all 16 socket
tests still pass. Finding 5 below.

### 4. Is the scoped revoke exactly right?

**On authority, yes (P3).** Same-session revoke returns `{revoked:1}`; a foreign live token is refused
with `-32001 Token is scoped to a different session` and is still usable afterwards; an unknown token
answers with the **same code and the same message**, from the other session or from its own; a wrong
owner still gets `Ownership required` before any token lookup. The authority mutations M12/M13 fail
AUTH-20, so the test is load-bearing for the part that matters.

Two residuals:

- **The indistinguishability half is not pinned.** M14 (unknown token gets `Unknown token` but the same
  `-32001`) leaves AUTH-20 green. The code is right; the test only pins the code, not the one answer.
  The `again` assertion (re-revoking a consumed token) accidentally exercises the unknown path with the
  same code, which is why M15 (different code) is caught.
- **An expired foreign token still causes that session's expiry side effects.** `tokens.verify` applies
  expiry: it deletes the entry, audits `token.expire` and calls `onRevoke`. P3: owner B presented
  session A's expired token, got the ambiguous `-32001`, and A's blocked delegated `terminal.wait`
  rejected with `Token revoked` and A's audit gained a `token.expire` line. Requires B to know A's token
  (a bearer secret), and it can only abort a wait that A's own token would abort on the next use, so the
  impact is small — but "revocation is scoped to the session that minted the token" is not true of the
  side effects. Finding 8.

On timing: foreign median 9 µs / p95 20 µs vs unknown 7 µs / p95 10 µs over 1,500 in-process calls. The
difference is the `verify` copy allocation for a live entry, not an authority oracle: an attacker who
holds the token can already distinguish it by using it (`initialize` succeeds for a live token), and the
error is byte-identical. I did not treat this as a finding.

### 5. Does TK-07's new assertion catch a dispatch-time audit, and does TK-08 catch an emptied rollback?

**Both yes, and TK-08 catches nothing else.** M6 (audit moved to dispatch) and M7 (audited at both
places) both fail TK-07 in ~240 ms; M8 (no audit at all) also fails, because the second assertion is
two-sided (`exactly 1`). TK-08 fails an emptied `rollback()` (M1). But TK-08 **passes** when:

- the rotation is audited at dispatch (M2 — the exact defect #107 fixed for takeover),
- the session's delegations are revoked at dispatch (M3 — the half of round-3 finding 3 that made the
  lost handover unrecoverable),
- `commit()` no longer marks a recording boundary (M5),
- `rollback()` leaves the old owner in `retiredOwners` (M4).

So #104 moved four behaviours into `commit()`/`rollback()` and its one new test pins one of them. See
finding 4.

### 6. The still-open in-flight bound: is there a cheap containment?

**It is still open, and the fix the builder missed is on the session, not the socket.** P2c: 20 rounds
of {handshake → 65 waits → destroy} leaves **1,280 waiters with 0 connections open** (65 per round, each
holding a 30 s timer and a closure). `MAX_INFLIGHT` is per live connection, and destroying the socket
releases both the connection slot and the counter.

The cheap containment the builder missed: **cap the per-session waiter set** — one check in
`Session.wait()`/`Session.stream()` (or an equivalent per-session count in `dispatch`) refusing a wait
when the set is already at N. It bounds the resource the attack accumulates directly, needs no API
change, and is testable with the same 65-waits-and-destroy harness.

Cancelling at the transport layer is *not* a containment, which is worth stating because it looks like
one: `cancelRequest()` and the `tokenAborts` controllers only reject the races (`Promise.race([work,
revoked])`); the underlying `s.wait()` timer and its entry in `s.waiters` still run to completion. A
per-connection `AbortController` would need to be threaded into `Session.wait` to help, which is the
more invasive option.

## Findings

### 1. MEDIUM — backpressure bounds the next batch, not the one in flight: one paused connection buffered +700 MiB

**What is wrong.** #105 pauses the *readable* side when `write()` returns false, which stops new
requests. It does not stop responses for requests already dispatched: `send()` writes even when
`paused`, and `MAX_INFLIGHT` counts requests, not bytes. The bound the fix establishes is
`MAX_INFLIGHT × response size` — 65 × 16 MiB at the `recordBytes` ceiling — not the socket buffer. The
round-3 recommendation ("cap the per-connection buffered bytes as well as the request count") was not
implemented.

**Demonstration (P2, real transport and dispatcher in-process, one `observe+record` token, one
connection that handshakes and then pauses its read side).** One 3,167,834-byte
`terminal.recording` response; one chunk of 100 pipelined requests, so 65 are in flight before any
response is written:

```
RSS 89 MiB → 286 → 789 → 789 … 789   (+700 MiB, plateau)
second batch of 100 requests: +0 MiB   (the pause does work)
resume: 65/65 responses delivered      (the drain does work)
```

`MAX_CONNECTIONS = 64` allows 64 such connections from a single token (there is no per-token connection
cap), so a least-privilege `record` token can still drive the host into multi-gigabyte memory
territory. Extrapolating the measured ~3.4× JSON-payload-to-RSS ratio to the 16 MiB recording cap gives
roughly 3–4 GiB per connection, but the measured number needs no extrapolation to be a problem.

**Recommendation.** Count buffered bytes per connection (bytes written minus bytes drained) and refuse
or defer a request when the budget is exhausted, or await `drain` before writing the next response.
`MAX_INFLIGHT` alone cannot do it. A test: paused client, 65 large responses, assert RSS growth stays
under a budget.

### 2. MEDIUM — the line cap still half-closes and never clears `buffer`; invalid JSON and the in-flight refusal still write no audit line

**What is wrong.** #105's diff does not touch the line-cap path or the two refusal paths. In the current
tree:

- `src/socket-transport.js:87-91` — on the cap it sends one error, audits, calls `socket.end()` and
  returns, leaving `buffer` at its over-limit size. `end()` is a half-close; the read side stays open.
- `src/socket-transport.js:107-110` (invalid JSON) — no `audit()`.
- `src/socket-transport.js:144-148` (in-flight refusal) — no `audit()`.

**Demonstration (P2b and P5, Windows).** After the refusal the server processed at least one more 64 KiB
chunk and produced a **second** `socket.rejected` line at `bytes: 1,179,648`, i.e. the buffer grew past
the 1,048,576 cap because it was never reset; 40 further 64 KiB writes were attempted and the pipe did
not close until after that extra chunk. The growth path is live; **I did not execute the POSIX path**,
where a peer can keep writing after the half-close and the growth is unbounded — the same caveat as
round 3. P5 captures the audit events directly: `invalidJsonAudited: false`,
`inFlightRefusalAudited: false`, `oversizedLineAudited: true` (with two `line too long` lines).

**Recommendation.** `socket.destroy()` and `buffer = ''` on the cap; add `socket.rejected`/`token.use`
lines for invalid JSON and the in-flight refusal, and assert one of them in a test. This is round-3
finding 4 and the unaddressed half of finding 6.

### 3. HIGH (record integrity) — #105's commit message describes changes that are not in the diff

**What is wrong.** The message says: *"invalid JSON, the in-flight refusal and an oversized line wrote no
audit line. All three do now; the line cap destroys rather than half-closes and clears the buffer."* The
diff is `20 insertions, 1 deletion` in `src/socket-transport.js`, and every added line is the
backpressure pause or the handshake timer. None of the three named audit changes exists, the line cap is
still `end()`, and the oversized-line audit predates the commit. Three of the four claims in that bullet
are false. Separately, the two controls that *are* added (backpressure, handshake deadline) have no test
at all (finding 5), so round-3 findings 4 and 6 would close on the strength of a message the diff does
not support, and finding 5 on an implementation nothing exercises.

**Demonstration.** `git show d55ddc2 --numstat` → `20 1 src/socket-transport.js`; `git show d55ddc2 --
src/socket-transport.js` shows a single hunk, reproduced in the mutation/probe evidence above (P2b, and
M16/M17). The current file has no `audit()` on either refusal path.

**Recommendation.** Correct the commit/PR text, and either implement the three items or leave round-3
findings 4 and 6 open. A security fix whose message overstates its diff is a review-integrity problem
even when the code that is present is sound.

### 4. MEDIUM — TK-08 pins one of the four behaviours #104 moved into `commit()`/`rollback()`

**What is wrong.** The point of #104 was to defer the boundary marker, the delegation revocation and the
rotation audit to `commit()`, and to restore the owner and the retired set on `rollback()`. TK-08 catches
an emptied rollback (M1) and nothing else:

- M2 — `handover.rotate` audited at dispatch — **passes TK-08** (the exact class #107 fixed for takeover);
- M3 — delegations revoked at dispatch — **passes TK-08** and every other test (AUTH-09 only checks the
  delivered path), so the "a lost handover no longer burns the delegations" property is unpinned;
- M5 — no recording boundary on a delivered handover — **passes TK-08 and the whole `handover` suite**
  (the only boundary assertion in the tree is `TK-06`, for takeover);
- M4 — rollback leaves the old owner retired — **passes TK-08** (and see M9, the same gap in TK-07,
  round-3 finding 7, still open).

M4/M9 are close to unobservable through the public API (`retiredOwners` is only read by
`ownershipError`, and the restored owner passes the owner check first); their only consequence is the
8-entry eviction diagnostic. M2, M3 and M5 are observable and matter.

**Demonstration.** Mutation table M2–M5, M9. Anchors asserted applied, each mutation restored before the
next; TK-08 is green in the unmutated tree and `npm run test:server` is 111/111 at the reviewed commit.

**Recommendation.** Add to TK-08: `assert.doesNotMatch(api.stderr, /handover\.rotate/)` before the
retry and `=== 1` after it; a delegated token that still revokes after the undelivered attempt; and
`recording.events.filter(kind === 'boundary')` 0 before, 1 (`reason: 'handover'`) after the retry. For
the retired set, assert the *diagnostic* (an owner displaced more than 8 rotations ago answers
`Ownership lost`) or drop the claim; an internal-set assertion would be the only direct way.

### 5. LOW — the handshake deadline and the backpressure pause have no test

**What is wrong.** #105 adds two security controls. Neither is exercised by the shipped suite: M16
(backpressure pause disabled) and M17 (handshake deadline deleted) both leave **all 16**
`socket-transport.test.js` tests green. Only `AUTH-19` (the pre-existing `MAX_INFLIGHT`) is tested.
Round-3 finding 7's MAX_INFLIGHT recommendation is genuinely closed (M10/M11 fail).

**Demonstration.** M16/M17 above, each run against the full socket suite.

**Recommendation.** A test that leaves a connection unauthenticated for >10 s and asserts it is destroyed
with a `handshake timeout` audit; a test with a paused reader and a large response asserting the server
stops producing (and, with finding 1, that the buffered bytes are bounded).

### 6. LOW — #104's trust-boundary "repair" is the typo only; the document still contradicts the shipped socket transport

**What is wrong.** #104's PR title says "and the trust-boundary doc is repaired". The diff fixes the
`listeninger` typo in one table cell and nothing else. `docs/security/trust-boundaries.md` still says the
runtime speaks "stdin/stdout and nothing else", "There is no network listener to authenticate and no IPC
endpoint to discover", "(design only, nothing in it is implemented yet)", "The remote transport does not
exist yet", "Only the process holding the pipe can send requests" and "Nothing is authenticated" — all
false since the `--socket` transport and its token handshake shipped. The capability table and
verification map still list no scoped token and no `AUTH-*` test. This is round-3 finding 8, still open;
only its typo was fixed.

**Recommendation.** Rewrite the transport section for the socket: party, handshake, token gate, what it
does not protect (peer authentication, the 64-slot pool, the operator tunnel), and add the socket
capabilities and `AUTH-*`/`TK-08` tests to the maps.

### 7. LOW — one paused connection keeps its slot and a revoked token indefinitely

**What is wrong.** There is no post-handshake idle deadline, and a token revoked while a connection is
open is noticed only when the next request line is processed. P2: after `tokens.revoke`, the paused
connection was still open (`connections: 1`). An authenticated client that stops reading (or simply sits
idle) holds one of the 64 `MAX_CONNECTIONS` slots for as long as it likes, with a credential the host
believes is dead. Pre-existing, but the pause makes this the steady state of a slow reader.

**Recommendation.** Add a post-handshake idle deadline, and close a connection whose token fails
`verify` on a periodic check (or on revocation, via `onRevoke`), not only on the next request. Not
introduced by these four changes; recorded because #105 is the fix that touched this code.

### 8. LOW — a scoped revoke of another session's *expired* token still runs that token's expiry side effects

**What is wrong.** The scoping check calls `tokens.verify(p.token)`, and `verify` applies expiry
(delete, `token.expire` audit, `onRevoke`). A foreign token that is expired therefore still causes a
cross-session state change before the refusal.

**Demonstration (P3).** Owner B presented session A's expired token: the answer was the ambiguous
`-32001 Token is scoped to a different session`, and A's blocked delegated `terminal.wait` rejected with
`Token revoked`, with a `token.expire` line audited under A's session.

**Recommendation.** Look the token up without the expiry side effect for the scoping decision (or run
the expiry only after the session check passes). Low impact — the caller must already hold the token,
and it is dead — but the "scoped" claim should be exact.

### 9. Residuals re-checked, unchanged, not regressions

- **The in-flight bound is still per live connection** — 1,280 waiters with 0 connections (P2c). Round-3
  finding 2 open; containment recommendation in answer 6.
- **No per-token connection cap** — one valid token can hold all 64 slots (code-level consequence of
  `MAX_CONNECTIONS` + no per-token limit; P2 measured one paused connection holding a slot after
  revocation). Not introduced here.
- **`terminal.list` still returns `parent`**, no per-token rate limit despite threat-model T7,
  `takeover.rotate` still lacks the from/to ids, `MCP-04`'s regex omits `takeover`, the socket
  `initialize` advertises fewer fields than stdio, and owner/capability comparisons are not constant
  time. Not re-executed beyond the revoke timing (P3); listed so the record does not imply they closed.
- **`terminal.revoke` with a non-string `token`** (`{token: 42}`) silently falls back to revoking **all**
  of the session's tokens rather than refusing (P3). Pre-existing, owner-only, but surprising.

### Informational

- The round-3 record lives only on `review/security-round3`; PR #103 is still open, so `main` has no
  record of what was still outstanding when #104–#107 were written.
- The handover table row #104 edited no longer ends with a `|`; GFM tolerates it, and the table renders.
- `inflight > MAX_INFLIGHT` still allows 65 concurrent requests, not 64.

## Per-change table

| change | claim | verdict |
| --- | --- | --- |
| **#104** `terminal.handover` committed rotation | owner rotates immediately; boundary, revocation and audit only on commit; rollback restores | **delivered and correct.** P1: owner, retired set, capability, boundary, delegated tokens and audit are all consistent after an undelivered handover, both at `dispatch` and through the production `handleRequest` rollback path; identical to takeover. **TK-08 is too weak** (M2/M3/M5 pass broken behaviour; M4/M9 same class as round 3). Doc "repair" is the typo only (finding 6). |
| **#105** backpressure, handshake deadline, silent refusals | pause on `write() === false`, resume on `drain`; 10 s handshake; audit invalid JSON / in-flight refusal / oversized line; `destroy()` on the line cap; AUTH-19 | **partially delivered, and misdescribed.** Backpressure works for later batches but not the in-flight batch (finding 1, +700 MiB measured); the handshake deadline works (10,097 ms) but is untested (M17); the audit and `destroy()` claims are **not in the diff** (findings 2 and 3); AUTH-19 is genuine (M10/M11 fail). |
| **#106** scoped revoke | only the minting session may revoke; unknown and foreign share one answer | **delivered on authority.** P3: same-session `{revoked:1}`, foreign refused and surviving, unknown identical code+message, no meaningful timing oracle; M12/M13/M15 fail. Indistinguishability not asserted (M14), and an expired foreign token still triggers expiry side effects (finding 8). |
| **#107** TK-07 audit assertions | no rotation audit before the retry, exactly one after | **delivered and effective.** M6 (dispatch-time audit) and M7 (double audit) fail; M8 (no audit) fails because the count assertion is two-sided. M9 (retired set) remains unpinned — round-3 finding 7 partially open. |

## Verdict

**fail.**

#104, #106 and #107 do what they claim, and I found **no regression in an earlier code property** (the
round-3 takeover rollback, list gating, per-connection id namespace and single-use capability all still
behave; `npm run test:server` is 111/111). Handover is now a genuinely committed rotation, the scoped
revoke closes a real cross-session authority hole, and TK-07 can now see the audit-order defect it could
not see before.

The round fails on **#105**, for two independent reasons. Its commit message claims three changes that
are not in the diff — the invalid-JSON audit, the in-flight-refusal audit and `destroy()` on the line
cap — so round-3 findings 4 and 6 would be closed on a description the code does not support
(finding 3); the two controls it *does* add have no test at all (finding 5); and the backpressure fix
still lets one paused connection buffer an entire batch, **+700 MiB measured from a single
least-privilege `record` token** (finding 1). Round-3 findings 1 (partially), 2, 4, 6 (half), 7 (the
retired-set half) and 8 remain open.

If the message is corrected, the three audit/`destroy()` items are either implemented or explicitly left
open, the two new controls get tests, and the buffered-bytes bound is added, this becomes a
pass-with-follow-ups on the strength of #104/#106/#107 alone.

`docs/release/readiness.md` should keep the socket-limits and handover rows builder-only until findings
1–3 and the round-3 residuals close; I did not edit that file, per the commission.

## Not examined

- **POSIX and macOS.** Every test, probe and mutation ran on Windows 11. The Unix-domain-socket path,
  its file permissions, and — most importantly for finding 2 — whether a half-closed socket keeps its
  read side open were **not executed**; that half is a code-level argument.
- **A real multi-user host.** Whether another local OS user can reach the named pipe under Node's
  default security descriptor was not tested, so the 64-slot lockout and the per-token connection gap are
  bounded by "a process that can already reach the pipe".
- **Load and endurance.** The probes are one client at the scale stated; I did not run `test/bench/*` or
  a sustained parallel attack, so the memory and rate numbers are lower bounds.
- **The desktop UI, bridge and IPC.** Not rendered, not clicked, not re-run this round.
- **The native, fault-injection, agent and desktop suites.** Not run this round; only `npm run
  test:server` (111/111), `server.test.js`, `handover.test.js` and `socket-transport.test.js`.
- **The Python client, MCP adapter and agent-client behaviour** beyond reading the handover call site.
- **Constant-time comparison** on `owner`/`capability`; only the revoke path's unknown-vs-foreign timing
  was sampled (P3), in-process, which is not a network-level measurement.
- **The other round-3 residuals listed in finding 9** were re-read in the code but not re-executed
  (`terminal.list` `parent`, per-token rate limit, `takeover.rotate` ids, `MCP-04` regex, socket
  `initialize` fields).
- **`docs/release/readiness.md`** — read one line for context, not edited.
- **The four issues' acceptance criteria as a Verifier run.** This is a review of the fixes and their
  tests, not an independent execution of the issue text.
