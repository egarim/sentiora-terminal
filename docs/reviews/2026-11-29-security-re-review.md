# Review — re-review of the #94 scope enforcement (and the #91 fixes it builds on)

- **Reviewer:** independent reviewer agent (`re-reviewer`, delegated by `lead`). I did not author any of
  the changes under review, and I did not read the author's test results as evidence — every claim below
  is my own execution or a line reference into the commit.
- **Commit:** `6b5f6e1cea1934e7faa13c634bd5da2760cf97e5` (merge of #94). It contains #91 `52e855c`
  (handover revocation, socket-cancellation refusal) and #94 `5f75fbf` (dispatcher authorization;
  numeric error codes).
- **Date:** 2026-11-29
- **Role:** Reviewer (correctness/architecture/security), per
  `docs/decisions/0003-three-roles-builder-reviewer-verifier.md`. This is a **re-review** of the three
  HIGH findings in `docs/reviews/2026-11-29-security-artifacts.md` (#90).
- **Environment:** Windows 11 (`10.0.26200`, win32/arm64), Node `v24.18.1`, npm `11.16.0`. Every
  runtime measurement below is a real `src/server.js` process; the only fake is a throwaway **mutation**
  of a copy of the source, and it is named where it is used.

## Scope

Examined at the commit above:

- **A.** `src/server.js`: `dispatch` (`SCOPE_FOR_METHOD`, the `auth` block, the substitution at `:331`,
  every `case`), `unauthorized` (`:299`), `handleRequest` (`:457-493`, the numeric-code path at `:488`),
  `terminal.grant`/`revoke`/`takeover`/`handover`.
- **B.** `src/socket-transport.js`: the handshake branch, per-request `verify`, the `$/cancelRequest`
  refusal, the `terminal.list` filter, and what was removed from the transport in #94.
- **C.** `src/tokens.js` (`grant`, `verify`, `revoke`, `revokeSession`, `noteUse`) and
  `Session.ownershipError`/`input`/`resize`/`close` in `src/session.js`.
- **D.** `test/socket-transport.test.js` (AUTH-02/01b/04/05/07/08/10b/11) and `test/handover.test.js`
  (OW-*, TK-*, AUTH-01/01b/09/10), judged as tests — including mutation runs to see what they can
  detect.
- **E.** The claim-bearing documents this diff touches or contradicts: `docs/integrations/agent-client.md`,
  `docs/security/trust-boundaries.md`, `docs/streaming-and-recording.md` (mailbox semantics).
- **F.** The pre-#94 commit `894b48c` as a behaviour baseline, so "did the fix weaken a refusal?" is a
  measurement rather than an impression.

Deliberately **not** in scope: everything in **Not examined** below.

## The four claims, and whether each is confirmed

| # | claim | verdict |
| --- | --- | --- |
| 1 | `terminal.handover` revokes delegated tokens (`tokens.revokeSession`) — AUTH-09 | **confirmed.** Open connection: next request `-32001 Unauthorized`, socket dropped. New connection: the pre-handover token cannot handshake and is closed. A token minted after the handover works. Verified with a positive control first (the token observed *before* the handover), which the shipped AUTH-09 does not do. |
| 2 | socket `$/cancelRequest` is refused — AUTH-10b | **confirmed in the product, not in the test.** At HEAD the socket receives `-32001 Cancellation is not available over the socket transport` and the parent's in-flight `terminal.wait` completes normally. But the shipped AUTH-10b **passes with the refusal removed** (finding 3), and it never has a parent request to protect. |
| 3 | scopes are enforced by the dispatcher; the transport holds no table; input types without an owner token, record reads the recording — AUTH-11 | **confirmed for 10 of the 11 entries in the table, and not for `terminal.list`** (finding 1). The transport's table really is gone. input/record/mailbox all work end to end over a real socket; request-supplied `owner`/`capability` cannot override the substitution. |
| 4 | `handleRequest` propagates numeric error codes instead of collapsing to `-32000` | **confirmed, and no leak found.** The only numeric codes a client can receive are `-32001` (authorization) and `-32800` (cancellation); stdio semantics are unchanged (cancellation is still `-32800`), a failing spawn still answers `-32000 'Cannot create process, error code: 193'` because node-pty's `code` is a string, and no message carries a path, stack frame or `node_modules` reference. |

## What I executed

My own worktree (the existing checkout was untouched):

```
git fetch origin
git worktree add C:\Users\joche\source\repos\st-rereview -b review/security-round2 origin/main
npm ci
git rev-parse HEAD   # 6b5f6e1cea1934e7faa13c634bd5da2760cf97e5
```

Shipped suites, all at that commit:

| command | result |
| --- | --- |
| `node --test --test-timeout=180000 --test-concurrency=1 test/socket-transport.test.js` | **8/8 pass** |
| `node --test --test-timeout=180000 --test-concurrency=1 test/handover.test.js` | **14/14 pass** |
| `node --test ... test/tokens.test.js test/cancellation.test.js test/identity.test.js test/mailbox.test.js test/mcp-server.test.js` | **26/26 pass** |
| `node --test --test-timeout=180000 --test-concurrency=1 test/server.test.js` | **16/16 pass** |
| `npm run test:server` | **100/100 pass**, 125.6 s — reproduces PR #94's claim |

No shipped test fails. Every finding below is therefore about behaviour the tests do not assert, or about
a path they do not visit.

Independent probes (throwaway, under `%TEMP%\st-rereview-probe`, not committed; each spawns the real
runtime over stdio plus a real Windows named pipe, and each check is a discrete assertion):

| probe | result |
| --- | --- |
| **P1 scope matrix** — one token per scope, method by method | 27/27 checks observed (the three `SCOPE-GAP` lines are finding 1); the probe process then exited on a bug in my own harness — a `grant` attempted after the session was closed — after the last check, so the malformed-params block was re-run separately as P2 |
| **P2 malformed params** — 16 shapes across 8 methods, prototype pollution, liveness afterwards | 34/34 |
| **P3 handover/takeover/close revocation** — open connection **and** new connection, with a positive control | 12/12 |
| **P4 cancellation** — parent request vs socket cancel, and the id-collision residual | 5/5 |
| **P5 `terminal.list` scope** — the same probe run at HEAD and at `894b48c` | HEAD 1/4, `894b48c` 4/4 (finding 1) |
| **P6 error codes** — 7 internal failures on stdio, 4 socket refusals, cancellation, the audit line | 16/16 |
| **P7 handshake boundary** — privileged methods as the first line, malformed first line, expired token | 9/9 |
| **M1–M4 mutation runs** — one fix removed per copy of the source, shipped test or probe re-run | see "Do the new tests assert the positive case genuinely?" and finding 3 |

~103 independent assertions plus four mutation runs. The mutation trees live under `%TEMP%` and are
copies with a `node_modules` junction; the repository was not modified.

## Answers to the commission's questions

### Can a delegated token reach anything outside `SCOPE_FOR_METHOD`?

**No method outside the table is reachable.** Every request carrying an auth context hits the table check
first (`src/server.js:312`), before `initialize`, `terminal.create` or the session lookup. Measured over a
socket with a real token (P1):

| method | answer |
| --- | --- |
| `initialize` (a second one on an open connection) | `-32001 Method not available to a delegated token: initialize` |
| `terminal.create` | `-32001 … terminal.create` — no session is created |
| `terminal.list` | **reaches the handler without a scope check** — finding 1 |
| `terminal.takeover` / `terminal.grant` / `terminal.revoke` / `terminal.handover` | `-32001 … <method>`; the authority-moving methods are gone from any token's reach |
| an unknown method (`terminal.nope`) | `-32001 … terminal.nope`, before any session lookup |
| malformed `params` (`null`, a string, an array, a number, nested objects) | never reaches a handler: `-32000 Unknown session` / `Invalid dimensions` / `Stale observation`, 34/34 in P2, and the connection stays usable |

The first line on a socket is still consumed by the handshake branch whatever its `method` (P7: a
first-line `terminal.create` creates nothing, a first-line `terminal.close` closes nothing, a first-line
`$cancelRequest` cancels nothing — all answered with the `initialize` shape). That predates this diff and
fails closed; it is not a route to a handler.

### Can the authorization substitution be abused?

**No abuse found, and the substitution cannot be steered by the request.** `p={...p,owner:s.owner,…}`
(`src/server.js:331`) runs *after* the scope check and overrides whatever the client sent:

- an `input` token sent `terminal.type` with `owner:'attacker'` and `capability:'attacker'` — accepted, and
  the bytes reached the PTY (`CANARY-INPUT` visible in a trusted-side observation);
- an `observe` token that presents the **real owner token** in `params.owner` is still refused
  `-32001 Insufficient scope: terminal.type requires input` — the token, not the parameter, is the
  authority;
- a `mailbox` token sent `terminal.post` with `capability:'not-the-capability'` — accepted because the
  capability was replaced with the session's own; a `mailbox` token naming **another** session is refused
  `Token is scoped to a different session`;
- a `mailbox` token cannot type, an `input` token cannot observe (`-32001 Insufficient scope`), a `record`
  token can read the recording and cannot type;
- the substitution covers every authority parameter of every reachable method (`owner` for
  type/key/resize/close/recording, `capability` for post/mailbox); the methods that take a *different*
  authority (`grant`/`revoke`/`handover` take `owner`, `takeover` takes `capability`) are refused before
  the substitution runs, so a delegated token cannot hand a session over by presenting the owner value.

### Does the error-code propagation leak anything, or change stdio semantics?

**No leak found.** Details in claim 4 above. Two observations:

- The distinction is now useful to a defender and a client: `-32001` is authorization, `-32000` is
  everything else on the socket. It also gives a token a small **existence/scope oracle**: a token for
  session A learns "Unknown session" (the id does not exist) vs "scoped to a different session" (it
  does), and learns which methods are in the table. That is pre-existing (the transport made the same
  distinction), and the ids are UUIDs, so the authority gained is nil; noted, not raised.
- One message is misleading rather than leaky: the cancellation refusal uses `-32001`, which the rest of
  the protocol uses for authorization. A client that treats "`-32001` ⇒ token revoked, reconnect" will
  reconnect on a cancellation attempt. Cosmetic; no security effect.

### Did removing the transport's checks weaken any refusal #90 relied on?

**Yes — exactly one, and it is finding 1.** Measured against the pre-#94 commit rather than argued:

```
894b48c  scopes=[input]   terminal.list -> -32001: Insufficient scope: terminal.list requires observe
894b48c  scopes=[mailbox] terminal.list -> -32001: Insufficient scope: terminal.list requires observe
894b48c  scopes=[record]  terminal.list -> -32001: Insufficient scope: terminal.list requires observe
6b5f6e1  scopes=[input]   terminal.list -> result: 1 session, screen="CANARY-INPUT…"
```

`create`, `grant`, `revoke`, `takeover` and `handover` are still refused (now by the dispatcher, with the
same `-32001`); unknown methods are still refused; the cross-session refusal is still made, now with the
session resolved from `p.sessionId` **and** compared to `auth.sessionId` (`:325`). The `terminal.list`
observe requirement is the one that was lost.

### Do the new tests assert the positive case genuinely?

**AUTH-09 and AUTH-11 do; AUTH-10b does not.** I tested this by removing each fix from a copy of the
source and re-running the shipped test:

| mutation | shipped test | result |
| --- | --- | --- |
| delete `tokens.revokeSession(s.id)` from `terminal.handover` (`src/server.js:396`) | AUTH-09 | **fails** — `revoked: 1` vs `revoked: 0`. A genuine regression test for the store state. |
| delete `owner:s.owner` from the substitution (`src/server.js:331`) | AUTH-11 | **fails** — `Input ownership required`. Genuine. |
| replace the `$/cancelRequest` refusal with the pre-#91 forward to `handleRequest` (`src/socket-transport.js:118-126`) | AUTH-10b | **passes**, after 21.5 s. See finding 3. |

Two qualifications on the tests that do hold:

- **AUTH-09** asserts the effect through a second API (`terminal.revoke` returns `{revoked:0}`) rather
  than through the socket, and never checks that the token worked *before* the handover. It is
  falsifiable (M1) but it does not pin #90's acceptance text ("a handover makes the next request on that
  socket fail"); my P3 does.
- **AUTH-11**'s `terminal.type` assertion accepts either a result **or** `Stale observation`
  (`test/socket-transport.test.js:313`). That is defensible — `Stale observation` is thrown *after* the
  ownership check, so it still proves the substitution happened — but it does not prove a write was
  accepted. My P1 observed a real accepted write whose bytes reached the PTY. AUTH-11 also covers only
  `input` and `record`; `mailbox` is never granted a token in **any** shipped test (grep: no
  `scopes: [… 'mailbox' …]` in `test/`), and `terminal.list`'s scope is never tested with a non-observe
  token.

## Findings

### 1. MEDIUM — a token without `observe` can read the session's screen through `terminal.list`

**What is wrong.** `terminal.list` is in the scope table as `observe` (`src/server.js:301`), but the
method returns from `dispatch` at `src/server.js:319`, **before** the `if(auth)` block at `:324-327` that
would check the scope. The only remaining limit is the transport's result filter
(`src/socket-transport.js:135-138`), which narrows the answer to the token's own session — not to its
scope. So an `input`, `mailbox`, `record` or `admin` token receives exactly the observation that
`terminal.observe` would have refused.

**Demonstration (P5, real socket, same probe, two commits).** At `894b48c` the transport refused it; at
HEAD it does not:

```
894b48c  scopes=[input]   terminal.list -> refused -32001: Insufficient scope: terminal.list requires observe
894b48c  scopes=[mailbox] terminal.list -> refused -32001: Insufficient scope: terminal.list requires observe
894b48c  scopes=[record]  terminal.list -> refused -32001: Insufficient scope: terminal.list requires observe
894b48c  scopes=[observe] terminal.list -> ALLOWED

6b5f6e1  scopes=[input]   terminal.list -> ALLOWED (1 session, screen="CANARY-INPUT…")
6b5f6e1  scopes=[mailbox] terminal.list -> ALLOWED (1 session, screen="CANARY-INPUT…")
6b5f6e1  scopes=[record]  terminal.list -> ALLOWED (1 session, screen="CANARY-INPUT…")
6b5f6e1  scopes=[observe] terminal.list -> ALLOWED
```

The screen in that output is the canary the `input` token itself had typed in the same probe, i.e. the
response really is the session's screen and not an empty shape. In the same probe the same `input` token
was refused `terminal.observe` with `-32001 Insufficient scope: terminal.observe requires observe` — so
the two paths disagree about the same authority.

**Why it matters.** It is a **regression against the pre-fix transport**, not a pre-existing gap, and it
inverts a security property the token store exists for: `record` is a separate scope precisely because
"a recording can contain what was typed, which is precisely what may hold a secret"
(`src/server.js:346-347`), and an `input` token is the one you hand a typist who should not read the
screen. The documented table (`docs/integrations/agent-client.md:131`) and the dispatcher's own table both
say `terminal.list` needs `observe`. It cannot cross sessions (the filter holds, and `dispatch` only
returns `auth.sessionId`) and it needs an owner-minted token, so it is not escalation from nothing — but
it is authority the owner did not grant.

**Recommendation.** Check the scope before the list early return — the smallest change is to put `terminal.list` after the `auth` block (or duplicate the scope check inside the early return):

```js
if(method==='terminal.list'){
  if(auth&&!auth.scopes.includes('observe'))throw unauthorized('Insufficient scope: terminal.list requires observe');
  if(auth){
    const only=sessions.get(auth.sessionId);
    return only?[{...await only.observe(),parent:sessionParent.get(only.id)??null}]:[];
  }
  return Promise.all([...sessions.values()].map(…));
}
```

Add a test per non-observe scope: grant `input` (and `mailbox`, `record`), handshake, `terminal.list`, and
assert `-32001`. That is the test AUTH-11 stops one line short of.

### 2. LOW — `agent-client.md` now contradicts itself about scopes, and the trust boundary still denies the socket exists

**What is wrong.** The fix's own documentation is two opposite statements in consecutive paragraphs
(`docs/integrations/agent-client.md`):

- `:139-142` — "**Scopes are enforced by the dispatcher (#92).** … A token that lacks the scope is
  refused with `-32001`, whatever else it presents."
- `:144-148` — "**Known limitation, found by independent review (#90):** only the `observe` scope is
  enforced end to end so far. … Granting them is not a grant of authority today; the wiring is tracked in
  issue #92. **Do not rely on a non-observe scope until that issue closes.**"

Issue #92 is still **open**, but only for the *other* #90 findings (takeover rollback, socket limits, audit
and so on); its scope-enforcement item is what this PR implements. The second paragraph's behavioural
claims — "only the `observe` scope is enforced end to end so far", "those scopes cannot yet act", "do not
rely on a non-observe scope" — are false at this commit (P1). It is also a leftover of a duplication:
`git show 894b48c:docs/integrations/agent-client.md` has that paragraph **twice** (lines 139 and 145 —
#91 inserted it twice); #94 replaced one copy and left the other.

Separately, `docs/security/trust-boundaries.md:14` still says "The only transport is stdio; there is no
listening socket, pipe server, or HTTP surface", and `:27-29` still says the transport "does not exist
yet". That is #90 finding 11, unchanged; the canonical trust-boundary document — the one an operator reads
before exposing the endpoint — is the document that stayed wrong.

**Why it matters.** #90 finding 11 was rated LOW as a documentation defect, and it is still exactly that
— but the operator-facing capability table is now the *only* place the scope contract is written down,
and it simultaneously promises enforcement and withdraws it. A client that obeys the second paragraph will
not use the `input` token the first paragraph says works.

**Recommendation.** Delete `:144-148`; update `trust-boundaries.md` with the socket as a party, the token
gate, and what it does not protect (peer authentication is the operator's tunnel).

### 3. LOW — AUTH-10b passes with the fix removed, because it accepts "no answer" and never has a parent request to protect

**What is wrong.** The test (`test/socket-transport.test.js:265-286`) sends a `$/cancelRequest` for id 38
and then accepts **any** of: a `-32001` answer, or **no answer at all** within 20 s
(`client.next().catch(() => null)` → `assert.match(but?.error?.message ?? 'no answer', /…|no answer/)`).
It also never has a request in flight on the parent, so the cross-principal property its name asserts —
"a socket token cannot cancel another client request" — is not exercised. Id 38 is not pending, so even
the pre-fix code would have cancelled nothing and would have sent nothing.

**Demonstration (M3).** A copy of `src/` with the refusal block (`src/socket-transport.js:118-126`)
replaced by the pre-#91 forwarding:

```
node --test --test-name-pattern=AUTH-10b test/socket-transport.test.js
✔ AUTH-10b a socket token cannot cancel another client request (21523.3748ms)
  tests 1  pass 1  fail 0
```

The 21.5 s is the swallowed 20 s timeout taking the `'no answer'` branch. The same mutation *does* expose
the defect the test exists for (M4, one stdio `terminal.wait` id `555001`, one socket cancel):

```
HEAD          socket answer: {"code":-32001,"message":"Cancellation is not available over the socket transport"}
              parent request: {"ok":true}                       (ran to its own 4 s conclusion)
guard removed  socket answer: NONE (no response)
              parent request: {"code":-32800,"message":"Request cancelled"}
```

so the product fix is real and load-bearing; only the test cannot tell.

**Recommendation.** Rewrite the test to assert the property, not the message: start a stdio
`terminal.wait` with a known id, send the socket `$/cancelRequest` for that id, assert the socket receives
a definite `-32001` **within a short bound** (fail if there is no answer), and assert the parent's wait
still returns a result.

### 4. LOW — the request-id namespace is still global: a socket request can steal the parent's cancel entry

**What is wrong.** #90 finding 3's root cause is `pendingRequests`, one map keyed only by the
client-chosen JSON-RPC id (`src/server.js:449`, `:467`, `:476`). #91 refused the socket's *cancellation
path*, which closes the attack, but the map itself is unchanged, so a socket request that reuses a
pending stdio id overwrites the parent's cancel entry. The parent's own `$/cancelRequest` then aborts the
socket's request, and the parent's request can no longer be cancelled at all.

**Demonstration (P4).** Parent `terminal.wait` id `777777` pending; socket `terminal.wait` with the same
id; parent sends `$/cancelRequest {id:777777}`:

```
parent: result (not cancelled; ran the full 3000 ms)
socket: {"code":-32800,"message":"Request cancelled"}
```

Impact is availability, not authority: a delegated token can make a parent cancellation land on the wrong
request (and the desktop bridge treats a cancelled pump as a lost backend, per #90 finding 3). It needs
the id, and ids are small sequential integers. #94's commit message calls per-connection namespacing the
follow-up; I am recording that it is still needed, and that the socket client itself now receives a
cancellation it did not ask for.

### 5. INFORMATIONAL — a `mailbox` token posts as the host (no `from`), and can drain the host's mailbox

**What is wrong (by design, but under-documented).** For `terminal.post`/`terminal.mailbox` the dispatcher
substitutes the session's **own** mailbox capability (`src/server.js:330-331`). `senderFor` returns `null`
for that capability (`:154-160`), so a post made by a delegated token is indistinguishable from one made
by the host (`from: null`), and the same token can drain messages addressed to the session's owner (e.g.
from a child agent). P1: a `mailbox` token with a wrong `capability` posted `{sequence:1}` and then
drained it. This is the documented "mailbox: post, mailbox" scope and is not an escalation; it is an
**attribution** gap in a design (#4) whose stated goals include least privilege and auditing, and no
shipped test grants a mailbox token at all, so neither the positive nor the negative behaviour is pinned.

**Recommendation.** Decide whether a delegated mailbox token should get a per-token capability (so `from`
is attributable) or should not be able to drain; either way add the positive test AUTH-11 lacks.

### Still open from #90 (not regressions — recorded so the verdict is not read as broader than it is)

Re-checked by inspection, and by probe where cheap:

- **F4** lost takeover/handover response still strands the session: the rotation has no
  `commit`/`rollback` (unchanged).
- **F5** no audit event for a takeover/handover, and `token.use` is still written `outcome:"ok"`
  **before** dispatch: P6 captured
  `{"event":"token.use",…,"method":"terminal.grant","outcome":"ok"}` for a method the dispatcher refused.
- **F6** unbounded socket: no line cap, `maxConnections`, handshake deadline, in-flight cap or
  backpressure (code unchanged; **not re-measured**).
- **F7** revocation does not reach a request already in flight (code unchanged; **not re-measured**).
- **F8** malformed first line is answered `-32000` and the connection **stays open** (P7: confirmed,
  unchanged) — no handshake deadline.
- **F9** `terminal.revoke` is still not session-scoped (`tokens.revoke` by hash only, `tokens.js:73-80`).
- **F10** `ttlMs` is still widened by `Number(ttlMs) || this.#ttlMs` (`tokens.js:44`).
- **F11** see finding 2.
- **F12–F14** unchanged by this diff: stale "you hold input" chip, replay discards the boundary, the
  MCP-04 regex, the socket `initialize` omitting `stream`/`recording`/`mailbox`, non-constant-time
  comparisons.

## Verdict

**pass-with-follow-ups.**

The two HIGH findings #90 filed against `terminal.handover` and the inert scopes are **genuinely fixed**,
and the third (cross-transport cancellation) is fixed in substance — I could not reproduce #90's attacks
at this commit, and the mutation runs show every fix is load-bearing (removing the handover revocation,
the owner substitution or the cancellation refusal changes the measured outcome). The delegation model now
behaves as documented: an `input` token types with no owner token in the request, a `record` token reads the
recording, a `mailbox` token posts, none of them can move authority, and the transport's duplicate table
is gone. The dispatch code is smaller and the substitution is not steerable by the request. That is a
real improvement over #90's "observe-only" state, and the four claims in the commission are confirmed
except as noted.

It is not a clean pass, for one reason: **claim 3 is not complete**. The fix removed the transport's
`terminal.list` scope check and did not move it, so a token without `observe` reads the screen — an
authority the pre-fix code refused and the documentation still says is refused (finding 1, MEDIUM). The
test that was supposed to prove the scope contract (AUTH-11) stops one method short of it, and the test
that was supposed to prove the cancellation fix (AUTH-10b) passes with the fix removed (finding 3). Neither
of those is a reason to redo the fix; both are reasons not to treat the scope table as verified until the
list path is checked and the tests assert what their names say.

`docs/release/readiness.md` should keep the socket/authorization rows builder-only until finding 1 is
fixed and finding 3 is rewritten — I did not edit that file, per the commission.

## Not examined

- **POSIX and macOS.** Every test, probe and mutation ran on Windows 11 (win32/arm64). The Unix-domain
  socket path, its file permissions, the stale-socket unlink race and the Linux CI cells were not
  exercised.
- **A real multi-user host.** Whether another local OS user can connect to the Windows named pipe under
  Node's default security descriptor was not tested, and I did not test a POSIX socket file's mode.
- **The operator tunnel.** No SSH/WireGuard/Tailscale path, no TLS listener, no proof-of-possession.
- **The full `npm test`.** I ran `npm run test:server` (100/100), `test/socket-transport.test.js` (8/8),
  `test/handover.test.js` (14/14) and the five adjacent suites (26/26). I did **not** run `test:native`,
  `test:fault`, `test:agent`, the desktop suites (`test:desktop`, `test:ui`, Playwright `test:e2e`), the
  endurance or stress benches.
- **The desktop UI and bridge.** Not rendered, not clicked; I did not re-run the IPC/bridge suites for
  this diff. The bridge's pump behaviour under a cancelled wait is cited from #90, not re-measured here.
- **#90 findings 4, 6, 7, 9, 10, 12, 13, 14** were checked by reading the code at this commit, not
  re-measured with probes; F4/F6/F7 in particular could behave differently under load.
- **The mailbox scope against a real child/edge pair** over the socket; only the session's own mailbox
  was exercised.
- **Timing side channels** on the non-constant-time `owner`/`capability` comparisons; noted by #90, not
  measured.
- **The Python client change** in #91 (`>= 9` → `== 12`). It ran inside `test:server` and passed; I did
  not review its correctness as an acceptance gate.
- **`docs/release/readiness.md`** — read for context, not edited, per the commission.
