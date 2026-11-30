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

## Decision taken (2026-11-30): opt-in, revisit on CI data

The child-process host is implemented (`src/pty-host-child.mjs`, `src/pty-host-child-client.js`),
selectable with `SENTIORA_PTY_HOST=child`, and it passes the entire suite:

| path | full suite | leftover processes |
| --- | --- | --- |
| inline (default) | ~155 s | 0 |
| child process | ~302 s | 0 |

**Owner decision: keep it opt-in for now, and revisit after CI data.** The reasoning, recorded so it
is not re-litigated: the ~2× suite time is a proxy for a per-keystroke IPC hop that has not been
measured, and one green run of a synthetic suite is not evidence that the crash is contained.

### The revisit trigger

Flip the default when **both** hold:

1. the `windows-latest` crash signature (`harness op rpc … did not answer`, `Invalid pty`, `3221225477`)
   has stopped appearing across several pull requests on the inline path — the prediction recorded on
   #21 after #165; or it still appears and the same signature does **not** appear with
   `SENTIORA_PTY_HOST=child`;
2. a measured per-command latency for `terminal.type` through the host is acceptable for interactive use.

The mechanism is reversible with the same environment variable, which is why opt-in is not a commitment.
