# Authenticated remote transport — threat model and design

- **Status:** implemented on a **local endpoint** (token model + socket transport); no TLS listener
  and no network bind, by the decision below. Required by #4 (M4) and authorized under `AGENTS.md` §5.
- **Independent security review: outstanding.** This document is one engineer's threat model, not a
  reviewed one. Nothing here should be read as "audited".
- **Status of the parts:** both halves are implemented. The **token model** (`src/tokens.js`,
  `terminal.grant` / `terminal.revoke`) and the **local-socket transport** (`src/socket-transport.js`,
  `--socket <path>`): token handshake, per-request scope check, per-request session check, and
  revocation that reaches an already-open connection. Remote `create`, `grant`, `revoke`,
  `takeover` and `handover` are **refused outright**. There is no TLS listener, by the decision
  below, and no network bind: the endpoint is a Unix socket or a Windows named pipe.
- **Read first:** [`trust-boundaries.md`](trust-boundaries.md) — this design exists because that
  document's central assumption ("the pipe is the identity") cannot survive a network.

## The assumption that breaks

Today the runtime speaks newline-delimited JSON-RPC on stdin/stdout and nothing else. There is no
listener to authenticate and no endpoint to discover: **the pipe is the identity**, and the runtime is
a tool of the process that spawned it.

A remote transport replaces exactly that. The client is no longer the process that spawned the
runtime, so "it holds the pipe" stops being an authorization argument. Everything else in
`trust-boundaries.md` — capability separation, no route from a message to input, the environment
allowlist — must keep holding, and now against a party that is not the parent.

## Assets, in the order they matter

1. **Input rights** to a live session (owner token). Whoever holds it can type into a shell.
2. **Session output**, including anything a program prints: tokens, keys, customer data.
3. **Recorded input**, when `recordInput` is on. This is keystrokes; treat it as a credential.
4. **Mailbox contents** — task/result payloads between sessions.
5. **The host itself**: the process runs as a user and can spawn shells as that user.

## Threat actors

| actor | capability | relevant today |
| --- | --- | --- |
| another local user on the host | can open sockets, read files it owns, sniff some IPC | no — but a listener makes it yes |
| a network attacker on the path | eavesdrop, replay, inject | no |
| a legitimate remote client that is compromised | valid credentials, wrong intentions | **yes** — the interesting one |
| a model/agent behind an MCP client | can call tools, must never hold a capability | yes (already handled by the adapter) |
| a session (child process) | can print, can be attacked; cannot call the runtime | yes |

## Threats and controls

| # | threat | control |
| --- | --- | --- |
| T1 | eavesdropping on a session's output | transport must be **confidential**; the design does not implement crypto itself (below) |
| T2 | a stolen bearer token replayed later | short expiry, per-session scope, revocation on close and on handover, audit |
| T3 | capability confusion: a mailbox token used to type | scopes are checked server-side per method, not by name; `input` and `mailbox` never share a token |
| T4 | reaching a sibling or an unrelated session | capabilities are session-scoped; an edge token is accepted only at its two ends (already implemented, `PE-04`/`PE-11`) |
| T5 | a remote client composing arbitrary commands | remote **create is refused** unless an operator-configured shell allowlist matches; the UI already cannot compose commands, and the same rule now applies to every remote caller |
| T6 | replay of a *request* (not a token) | requests are idempotent-or-guarded: input is revision-armed, create is idempotent under the same client request id |
| T7 | denial of service by opening sessions or flooding messages | the existing bounds (16 sessions, queue depth, 100 posts/s) plus a per-token rate limit |
| T8 | silent abuse | an append-only audit log: token issue/use/revocation with `(token id, session id, method, outcome)` and **never** the token |
| T9 | credentials at rest | tokens are stored as SHA-256 hashes; a token is shown once, at issue |

## Transport decision (recommended)

**Do not ship a network listener in this runtime.** Ship the authenticated transport over a
**local endpoint** — a Unix domain socket on POSIX and a named pipe on Windows — and require the
operator to place it behind a tunnel they already trust (SSH port forwarding, WireGuard, Tailscale).

Why this is the right first cut:

- It keeps confidentiality and peer authentication in tools that are already reviewed for it, instead
  of hand-rolling TLS and certificate handling in a terminal runtime.
- "Reachable from the network" stays an explicit operator decision, made in their tunnel config
  rather than by a flag in ours.
- The access-control work — the part that is actually *ours*, and the part that is easy to get wrong —
  is identical either way, and can be built and tested against a local socket.

A native TLS listener is a later slice, and it should arrive with certificate storage, rotation and a
revocation story of its own. Not implementing it is a decision, and it is recorded here as one.

## Capability model

Tokens are **per session**, **scoped**, **expiring** and **revocable**, minted by the host:

| scope | grants | never grants |
| --- | --- | --- |
| `observe` | `terminal.observe`, `terminal.list`, `terminal.stream`, `terminal.wait` | anything that writes |
| `input` | `terminal.type`, `terminal.key`, `terminal.resize`, `terminal.close` | messages, observation of other sessions |
| `mailbox` | `terminal.post`, `terminal.mailbox` | input (already true today, `MB-04`) |
| `record` | `terminal.recording` | input |
| `admin` | `terminal.create`, `terminal.create { parent }` | *only* with an allowlisted shell |

- 256-bit opaque random tokens; only their hash is stored; shown once at issue.
- Default lifetime 15 minutes, renewable while the client is active, hard cap 8 hours per session.
- **Revocation**: `close` revokes every token for that session; `handover` rotates the owner token and
  revokes the previous one; a host shutdown revokes all. A revoked token answers `-32001
  unauthorized`, never "unknown method".

## Auditing

Append-only, one JSON object per line, to stderr (and a file when configured):

```json
{"at":"2026-11-29T00:00:00Z","event":"token.use","tokenId":"a1b2","sessionId":"…","method":"terminal.type","outcome":"ok"}
```

Never log the token, the payload, or the screen. Log the *fact* of use, so "who typed into this
session at 03:14" is answerable.

## Non-goals

- **Multi-tenant isolation.** One host serves one user's sessions; two tenants need two hosts.
- **Sandboxing.** A session runs as the host user and can do what that user can.
- **Key management / PKI.** Delegated to the tunnel, deliberately.
- **Remote code execution policy beyond shells.** The allowlist decides *which* shells, not what runs
  inside them.

## What would make this "reviewed"

The independent review named in `AGENTS.md` §5 should answer, at minimum:

1. Is "local socket + operator tunnel" an acceptable substitution for in-protocol TLS, or does it move
   a security property into configuration where it can be silently skipped?
2. Is a 15-minute renewable token the right shape, or should every request carry a proof-of-possession
   (signed, nonce-based) so a stolen bearer token is useless even inside its window?
3. Does the audit log need tamper evidence (hash chaining) to be worth keeping?

## Test plan (to be written with the implementation)

| id | assertion |
| --- | --- |
| AUTH-01 | a request without a token is refused; with a token for another session, refused |
| AUTH-02 | an `observe` token cannot type; an `input` token cannot post |
| AUTH-03 | an expired token is refused after its lifetime, and a renewed one works |
| AUTH-04 | revocation on close and on handover takes effect immediately, for every method |
| AUTH-05 | a remote `create` without an allowlisted shell is refused, and the refusal names the policy |
| AUTH-06 | the audit log records issue/use/revocation and never contains a token value |
| AUTH-07 | the runtime still answers only on its configured endpoint: no implicit network listener (`AUTH-07`) |
| AUTH-08 | a socket without a valid token is refused and the connection closed |
