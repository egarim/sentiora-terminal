# 0008 — Bound the bytes a connection can buffer

- **Status:** proposed 2026-11-29. Blocks nothing; requires review before implementation.
- **Context:** #109, the fourth review — *"response backpressure bounds the next batch, not the in-flight one: 65 × response size per connection, 64 connections per token (measured +700 MiB)."*

## The gap

`send()` now stops reading when the client stops draining, so **new** requests are not dispatched. But the requests already dispatched still produce responses, and a paused socket keeps accepting them into its write buffer. Measured: one paused connection with an `observe+record` token grew RSS **89 → 789 MiB** over 65 responses (3.17 MB recording each). A second batch added nothing — the connection was paused — so the growth is bounded per *pause*, not per connection lifetime, but 700 MiB is not a bound anyone would call safe.

## Decision

**A connection has a byte budget for unacknowledged writes.** When it is exceeded, the connection is destroyed and audited — not paused further, not queued.

| parameter | value | rationale |
| --- | --- | --- |
| `MAX_BUFFERED_BYTES` | 8 MiB per connection | larger than any legitimate response this runtime produces (`terminal.recording` of a 16 MiB recording is the ceiling case) and far below the 700 MiB observed |
| accounting | bytes written while `write()` returns `false`; reset on `'drain'` | that is exactly what the kernel has not accepted |
| action | `audit({event:'socket.rejected', reason:'not reading', bytes})` then `socket.destroy()` | failing the one client is the point; the host must not grow for it |

## Why destroy and not queue

Queueing preserves the connection and moves the unbounded growth into our heap — the same failure with an extra copy. Pausing harder is what already happens and it does not stop an in-flight batch. Destroying is the only action that returns the memory, and the client that is not reading has already lost the right to the responses it is not taking.

## Why 8 MiB and not "the largest response"

Because the alternative — no cap, rely on `MAX_INFLIGHT` — is what produced the measurement. `MAX_INFLIGHT` bounds *request count*, and 64 requests × 3 MB is 192 MB per connection before any copying; the cap is on bytes because bytes are the resource that ran out.

## Test plan (required before this ships)

1. **A client that stops reading** after the handshake, with `MAX_BUFFERED_BYTES` lowered to a few kilobytes by environment, requests recordings until the connection is destroyed; the audit line is asserted, and the host's RSS is measured before and after to show it stays flat.
2. **A normal client** is unaffected under the default budget — the existing `AUTH-*` suite is the control.
3. **Mutation**: remove the accounting and the first test must fail (memory grows, connection stays open).

## Open questions for review

1. Is per-connection the right scope, or should the budget be per *token*, since a token can open several connections?
2. Should a client that is merely slow — not hostile — get a grace period before destruction, or is 8 MiB already generous enough that slowness means brokenness?
3. Does destroying mid-response corrupt anything the client has already committed to? (`terminal.recording` is read-only, so the answer is probably "no", but the same code path serves `terminal.post`.)

## Attempt, 2026-11-29 — implemented, mutation-verified, reverted

The implementation landed and behaved: `MAX_BUFFERED_BYTES` counted bytes written while `write()`
returned false, audited `not reading`, destroyed the connection; all 18 existing socket tests stayed
green under the default 8 MiB budget.

The mutation also worked: with the cap disabled, `AUTH-24` (a client that pauses after the handshake
and requests a 200 KB recording) failed in 3.4 s.

**It was reverted anyway, because the test was not deterministic.** Alone it passed in 3.3 s; inside
`npm run test:server` it failed at 7.7 s, and at 14.2 s after widening the polls. The observation is
asynchronous — audit write, then destruction, seen by a client that reads nothing — and a longer poll
does not make it a gate. A flaky security test trains people to retry it, which is the practice
`0001` exists to stop, and it lets the guard be removed later without anyone noticing which failure
was real.

### What the next attempt needs

Not a longer sleep. The test must **drive the timing**: a fake socket whose `write()` returns `false`
on demand, so the budget is crossed at a known moment and the destruction is observed synchronously.
That is the same class of fix the review demanded for `C06` (barriers, not hoping the scheduler
cooperates), and it is a harness change rather than a test tweak.

## Harness design, for the implementation

The previous attempt failed on observation, not on the bound. The shape that makes it deterministic:

1. **Inject the socket.** `createServer` currently builds a handler that closes over a real
   `net.Socket`. Extract the per-connection logic into `handleConnection(socket, context)` and have the
   server call it with a real socket. Tests call the same function with a fake.
2. **The fake controls `write()`** — returning `false` on a chosen call and recording every frame — and
   records `destroy()` synchronously. Then "the budget was exceeded and the connection was cut" is an
   assertion about a return value, not about an event that may or may not arrive.
3. **The audit sink is already injectable** (`startSocketServer` takes `audit`), so the `not reading`
   record is asserted from the same call.

This is the same fix the review demanded for `C06` in custodia: force the interleaving instead of
hoping the scheduler produces it, and keep the live-socket test as complementary evidence rather than
as the gate.
