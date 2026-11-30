# 0009 — PTY failure containment

- **Status:** proposed 2026-11-29. Authorized by `0006` item 3 ("failure-containment strategies — what the host does when a session's native layer dies"). Requires review before implementation.
- **Context:** #21. Eleven CI appearances of `STATUS_ACCESS_VIOLATION` (`3221225477`) across three suites, and eighteen across this session's merges. Measured at **1 in 6** full-suite runs (~17%) under load, **0 in 4** at lower load.

## The problem, stated without adjectives

A ConPTY child killed externally takes the *host* with it. The host is the JSON-RPC runtime; when it dies, every session on it dies, the client sees a closed pipe, and the failure is indistinguishable from a client bug. The measured cost is one lost test run in six, plus whatever a user loses when it happens in production.

## The acceptance test

The owner's sentence, which is the only criterion that matters here:

> "a batch of 20 sessions, all 20 external kills, host survives, sessions report failure"

That is the shape of the test containment must pass: **N sessions, every one killed from outside, host alive, every session reporting its own death.** A strategy that keeps the host alive but leaves sessions hanging is not containment; neither is one that loses the accounting of which sessions died.

## Decision: the PTY host runs in a child process

The runtime keeps the protocol, the registry and the tokens. A **separate process** owns node-pty and the ConPTY children, and speaks a narrow line protocol to the runtime.

| concern | where it lives | why |
| --- | --- | --- |
| JSON-RPC, scopes, tokens, ownership | runtime | unchanged; the security boundary must not move |
| node-pty, ConPTY, `winpty` handles | host child | this is the code that crashes |
| session registry, buffers | runtime | survives a host restart |
| the *fact* that a session died | runtime, from the host's exit | the runtime is what must survive to report it |

Why a process and not a thread, a worker, or a `try`/`catch`: `3221225477` is an access violation. It is not a JavaScript exception, nothing in-process can catch it, and `worker_threads` share the address space — a native crash in a worker takes the process down exactly as it does today.

## What the runtime does when the host dies

1. **Mark every session that host owned `failed`** with the exit code, rather than leaving them `running`. A caller polling `terminal.observe` must see a terminal state, not a hang.
2. **Refuse new input** to those sessions; their PTY no longer exists.
3. **Restart the host lazily** on the next `terminal.create`, and record the crash in the audit stream with the exit code.
4. **Leave exit codes intact** in the public API: a failed session reports `{ ok: false, reason: 'host died', code: 3221225477 }`, not a generic error.

## Batching, and what is deliberately not decided

The open question is granularity: one host per runtime (cheap, loses every session on any crash) or one host per N sessions (bounded blast radius, more processes and more IPC). This record does **not** decide it, because the measurement that should decide it does not exist yet: how often a crash is *attributable* to one session rather than the host as a whole. If most crashes take the whole host regardless of which child caused them, per-batch isolation buys nothing and costs processes.

Proposal for review: implement **one host per runtime first**, since it satisfies the acceptance sentence above and adds a measurable baseline; then measure whether a session's crash correlates with that session. Per-batch only if it does.

## Risks this introduces

- **IPC complexity**: a new protocol, new framing, new failure modes (host not starting, host hung, partial writes). Each needs the same scrutiny the socket transport got — bounds, backpressure, audit.
- **Latency**: an extra hop per read/write. Needs a number before adoption, not an impression.
- **The protocol must not change.** The public JSON-RPC surface stays identical; this is an implementation choice behind it.
- **Resource accounting** (`0006`'s handle/thread limits) must now include the host process.

## What would make me reject this

If the measured crash rate is unchanged with the PTY work in a child — i.e. the crash is in the *runtime's* use of node-pty rather than in node-pty's native code — then the process boundary is in the wrong place and the investigation should say so rather than ship containment that contains nothing.

## Decision taken (2026-11-30): opt-in, and the cost measured correctly

**Correction, same day.** The first version of this section claimed the child host costs about 2×
the suite time (~302 s vs ~155 s). That comparison was wrong: it set a **full** suite run under the
child host against a **server-only** run inline. Measured at one commit, both full:

| path | full `npm test` | leftovers |
| --- | --- | --- |
| inline (default) | **300 s** | 0 |
| child process | **298 s** | 0 |

**0.99× — no measurable overhead.** Per-command latency, 40 `terminal.type` round trips each:

| command | inline | child |
| --- | --- | --- |
| `terminal.type` median | 0.09–0.12 ms | 0.10–0.13 ms |
| `terminal.type` p95 | 0.45 ms | 0.39–0.98 ms |
| `terminal.close` | 27 ms | 32 ms |
| `terminal.create` | 224–242 ms | 217–362 ms |

The IPC hop is ~0.01 ms per keystroke because the write is queued before the response is sent. The
host process is spawned when the runtime loads, not per session, so `create` is unchanged.

### What the owner decided, and on what basis

Opt-in for now, revisited after CI data. That decision was taken against the 2× figure, which was
wrong. It is recorded here rather than quietly re-decided: the decision stands until the owner
revisits it, but the reason has changed from "it costs 2×" to "there is no measured cost, and the
crash evidence is still outstanding".
