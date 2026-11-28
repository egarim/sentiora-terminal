# Preemptive takeover — design

- **Status:** implemented end to end. `TK-01…06` and `AGENT-07` cover the protocol and the recording
  marker; `E2E-17` covers the desktop path — the bridge holds the capability, the pane's "Take over"
  button asks it to displace, and the status bar says **you hold input**. Last slice of #4; the
  ownership part of #7's PR3.
- **Independent review: outstanding**, as with everything security-shaped here.
- **Companions:** [`trust-boundaries.md`](trust-boundaries.md),
  [`remote-transport-threat-model.md`](remote-transport-threat-model.md).

## The gap

`terminal.handover` is **cooperative**: the current owner gives input rights away. That is the right
default, and it is not enough for the case this slice exists for.

A human watching an agent work needs the keyboard **now** — the agent is in a loop, or stuck at a
prompt, or about to do something expensive. Waiting for the agent to agree is waiting for the thing
that is malfunctioning. The alternative today is to kill the session, which throws away exactly the
state the human wants to inspect.

So: **preemptive takeover** — a human takes input rights without the current owner's cooperation, and
the owner finds out it has lost them, rather than silently typing into someone else's terminal.

## Why it cannot be built on the owner token

The owner token lives with the party being displaced. A takeover that needs it is not preemptive, and
a takeover that can *steal* it is indistinguishable from a bug that loses it. So takeover must be a
**separate authority**, granted before the need arises:

| capability | minted | held by | grants |
| --- | --- | --- | --- |
| `owner` | `terminal.create` | the client that created the session | typing, keys, resize, close, recording, handover |
| `takeover` | `terminal.create` (same response) | the **supervisor** — the desktop bridge, or an operator client | `terminal.takeover`, and nothing else |

- The `takeover` capability **cannot type**. It can only convert itself into an owner token by
  displacing the current one.
- It is *not* handed to a model, and not to the agent behind an MCP client: `MCP-04`-style containment
  applies (`trust-boundaries.md`).
- A session created without a supervisor has no takeover capability. Takeover is opt-in at creation,
  like `closeChildren`.

## What takeover does

```
takeover(capability) -> { owner: <new token>, displaced: <old token id> }
```

1. The runtime **rotates** the owner token to a fresh value and returns it to the caller.
2. The displaced token is **revoked**, not merely outranked: the old holder's next write fails with a
   **typed** error (`ownership-lost`), never a silent success and never a generic failure.
3. The rotation is recorded in the audit log (`takeover`, from token id, to token id, session id).
4. If the session records input, the recording gains a **boundary marker** at the rotation point, so a
   replay does not attribute the human's keystrokes to the agent.

### The displaced party must be able to tell

This is the part that makes the feature honest rather than merely authoritative. An agent whose next
`terminal.type` returns `ownership-lost` can stop, report, and adapt. An agent that gets
`Ownership required` — the error a *stranger* gets — cannot tell "you were displaced" from "your token
was wrong", and the two demand different behaviour.

For that reason the runtime distinguishes three answers:

| situation | error |
| --- | --- |
| token was valid, session has a new owner | `ownership-lost` (a lifecycle event) |
| token never matched this session | `ownership required` (a caller bug) |
| session is gone | `unknown session` / `session-not-running` |

**Partly implemented already.** The error distinction is in the runtime as of this change: a
session keeps a bounded set of retired owner tokens (last 8), and a displaced token is answered
`Ownership lost` while a token that never matched still gets `Input ownership required`. `OW-04`
pins both, and `OW-01` was updated because it had been asserting the ambiguous string. The
takeover capability itself is **not** implemented.

Today the first and second are the same string. That is a real defect this design closes, and it is
worth fixing even if takeover never ships.

### Handing back

Takeover is not a one-way door, but it is not automatic either: the human calls `handover`, exactly as
any owner would. An **agent** cannot take the keyboard back on its own; if the product wants that, it
is a lease, with a policy, and it is a separate design. Say so, rather than leaving it implied.

## The bridge case

The desktop bridge is the natural supervisor: it already holds every session's owner token, and a human
clicking "Take over" in the UI is the whole use case.

- The bridge holds `takeover` alongside `owner`; the UI never sees either.
- The pane must **say** who holds input. A takeover that is invisible is a support ticket: the human
  types and nothing happens, because the agent still owns the session, or the agent types and the
  human's line is interleaved. The status bar already has room for one chip; use it.
- What about the agent's in-flight command? Untouched. Takeover takes the *keyboard*, not the process.
  Killing the agent's work is a different action (`terminal.close`) and should stay separate.

## Threats

| threat | control |
| --- | --- |
| a compromised client takes every session over | takeover capability is supervisor-only, not handed to models; audited; UI shows it |
| an agent loops `takeover` to steal back | takeover does not grant takeover: the capability is consumed on use and re-minted only by the runtime's policy, not by the caller |
| takeover racing an in-flight write | the displaced token is revoked before the new one is usable; the revision guard rejects a write prepared against the old owner |
| a takeover used to read a recording | takeover grants input, not `record`; separate scopes (see the remote design) |
| silent interleaving | the boundary marker in the recording, and the owner chip in the UI |

## Non-goals

- **Preempting the process.** Takeover governs the keyboard.
- **Automatic give-back.** A lease model is a separate design with its own policy.
- **Remote takeover without the remote transport's scopes.** It needs the `takeover` scope *and* the
  transport's authentication; neither substitutes for the other.

## Test plan (to be written with the implementation)

| id | assertion |
| --- | --- |
| TK-01 | `takeover` with the supervisor capability rotates the owner token; the new one types |
| TK-02 | the displaced token's next `terminal.type` returns **`ownership-lost`**, not `ownership required` |
| TK-03 | a stranger's token still gets `Ownership required` — the two are distinguishable |
| TK-04 | a session created without a supervisor has no takeover path |
| TK-05 | takeover is audited, and the audit line carries no token value |
| TK-06 | with input recording on, the recording marks the boundary between agent and human |
| TK-07 | takeover of a session that is already owned by a human is refused rather than chaining |
