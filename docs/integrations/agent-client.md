# Agent clients for the Sentiora runtime

Status: prototype, measured against the real runtime on `win32 arm64`, node v24.18.1,
`main` @ `82e1bbe`. This is the Sentiora half of M3 (#3); the consumer is
[Creatura](https://github.com/egarim/creatura) issue
[#102 `Creatura.Worlds.Terminal`](https://github.com/egarim/creatura/issues/102).

Two implementations exist, both dependency-free, and both speak the same
`protocolVersion 1` JSON-RPC:

| Client | Language | Path | Use |
| --- | --- | --- | --- |
| `agent-client` | ESM JavaScript, zero deps | `packages/agent-client/index.mjs` | JS/Node hosts, CI harnesses, the reference for other ports |
| `Sentiora.Client` | C# / .NET, zero package refs | `clients/dotnet/Sentiora.Client` | Creatura's World adapter and any .NET host |
| `sentiora_client` | Python 3, standard library only | `clients/python/sentiora_client.py` | hosts that cannot install packages; a self-check (`clients/python/selfcheck.py`) runs under `test:server` |

Who may hold which capability, and what each one never grants: [docs/security/trust-boundaries.md](../security/trust-boundaries.md).

## The contract, in one table

| Method | Purpose | Sharp edge the client hides |
| --- | --- | --- |
| `initialize` | protocol/capability version | returns `stream: 1`, `recording: 1` |
| `terminal.create` | spawn a shell under a ConPTY | the response carries the `owner` token and is the *only* place it appears |
| `terminal.observe` | screen + objective state (`pid`, `revision`, `running`, `exit`, geometry) | rendered screen, not bytes |
| `terminal.type` | input | requires the **current** revision; a stale one is rejected, so the client observes and retries |
| `terminal.wait` | block until the revision changes | no cancellation in the protocol; the client's timeout is the only exit |
| `terminal.stream` | the child's raw bytes with sequence numbers | first attach returns a **snapshot**, not bytes; falling behind returns `resync` |
| `terminal.close` | tear down and free the slot | once the create response is delivered, close must succeed or the slot leaks |
| `terminal.list` | observations of all sessions, each with its `parent` (or `null`) | never returns owner tokens; the parent link is cleared when the edge dies |
| `$/cancelRequest` | abandon an in-flight request by id (LSP shape) | a **notification**, so it is never answered; the request it names answers with `-32800`, and the underlying wait is not interrupted — only its result is discarded |
| `terminal.handover` | the current owner gives input rights away; a new owner token is returned | the old token is refused everywhere at once, and this is **cooperative**: a caller that does not hold the token cannot seize the session. Both clients return a **new handle**; the handle you passed in keeps a dead token, which is the contract, not an oversight |
| `terminal.takeover` | preemptive takeover: a supervisor displaces the owner with the single-use capability from `create {takeover: true}` | returns a **new** owner token; the displaced holder is told `ownership-lost`, and the capability is consumed |
| `terminal.grant` | mint a **scoped, expiring** token for one session (`observe` / `input` / `mailbox` / `record` / `admin`) | owner only; unknown scopes are refused, not dropped; only a hash is stored; 15 min default, 8 h ceiling |
| `terminal.revoke` | revoke one token, or every token for a session | owner only; close, takeover and handover revoke automatically |
| `terminal.post` | enqueue a message for a session | uses the **mailbox capability**, never the owner token: it can message, it can never type |
| `terminal.mailbox` | drain messages after a cursor, long-polling | the client's request timeout is the poll timeout **plus** its own, so a legitimate long poll is not reported as a dead host |

Facts the client derives for its caller: the exit code (from the stream's `exit` event, not
from polling the screen), and the next stream cursor.

## C# quickstart

```csharp
await using var client = await SentioraClient.StartAsync(@"C:\repo\src\server.js");
var session = await client.CreateAsync(new CreateSessionRequest
{
    Command = @"C:\Program Files\nodejs\node.exe",
    Args = new[] { "app.js" },
    Cols = 100, Rows = 30,
});
await client.WaitForTextAsync(session, "ready>");
await client.SendLineAsync(session, "status");
var (text, frame, cursor) = await client.WaitForTextAsync(session, "OK", afterSequence: 0);
await client.CloseAsync(session);
```

Run the executable contract check (no test framework, restores offline):

```
dotnet run --project clients/dotnet/Sentiora.ContractCheck -- <repo-root>
```

## Measured results

`Sentiora.ContractCheck`, `win32/arm64`, real `src/server.js`, real ConPTY:

```
PASS create returns a real child pid
PASS first bytes are readable through terminal.stream
PASS type is revision-armed and accepted
PASS command output is observable as bytes
PASS observe reports objective state and revision
PASS close returns true
PASS a closed session leaves the registry
PASS child exit code is observable through the stream (7)
PASS a failed spawn is an error
CONTRACT CHECK PASSED
```

`test/agent-client.test.js` (JS): 3/3 pass — bytes, failed shell, exit code.

## Two runtime defects this exposed

1. **A failed spawn used to leak the ConoutConnection worker, and the host then never
   exited.** With the failed-spawn check enabled, `DisposeAsync` waited 20 047 ms and set
   `ForcedShutdown = true`; with that check skipped the same client shut the host down in
   5 026 ms (the normal ConPTY tail). The cause is upstream: on Windows
   `WindowsTerminal`'s constructor throws from `conptyNative.connect()` after
   `new ConoutConnection(...)` has started a worker, and the caller never receives a
   terminal to kill, so the worker and its sockets are never disposed.
   **Fixed on the Sentiora side** (`fix/failed-spawn-host-exit`): an unusable `cwd` and a
   missing absolute `command` are rejected before anything is spawned. With that fix the
   same check reports a JSON-RPC error, the host shuts down in 5 023 ms with
   `forced=False`, and the JS client's failed-shell test drops from 20 s to 208 ms. The
   remaining class - a command that exists but cannot be executed - still reaches
   `connect()`, so a node-pty constructor-cleanup patch is still the class-level fix.
2. **`#21` is an agent-facing defect, not just a CI flake.** A blocked host and a
   0xC0000005 crash both turn into a client timeout with no human to retry. A World
   adapter must treat `SentioraException`/timeout as a failed episode and recycle the host.

## Deliberately out of scope here

- MCP mapping (`console_*` tools) stays in Telekinesis; a Node MCP server for this repo
  would be a thin wrapper over `packages/agent-client`.
- Push transport. `terminal.stream` is a poll with a cursor; a push variant needs the
  framing decision in `docs/desktop/living-terminal.md` §9.1.
- Approvals and human handoff: ownership is the `owner` token; leases belong to #7 PR3.

## Connecting over the socket

The runtime can also listen on a **local** endpoint — a Unix socket or a Windows named pipe — for
callers that are not its parent process. It is opt-in and there is no network bind:

```bash
node src/server.js --socket /run/user/1000/sentiora.sock      # POSIX
node src/server.js --socket \\.\pipe\sentiora                  # Windows
```

A client connects and **handshakes with a token minted by `terminal.grant`**:

```jsonc
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"token":"<from terminal.grant>"}}
// -> {"result":{"protocolVersion":1,"auth":{"sessionId":"…","scopes":["observe"],"expiresAt":…}}}
```

What the connection may then do is exactly its scopes, for exactly its session:

| scope | methods |
| --- | --- |
| `observe` | `terminal.observe`, `terminal.wait`, `terminal.stream`, `terminal.list` (filtered to the token's session) |
| `input` | `terminal.type`, `terminal.key`, `terminal.resize`, `terminal.close` |
| `mailbox` | `terminal.post`, `terminal.mailbox` |
| `record` | `terminal.recording` |

Refused over the socket whatever the scopes: `terminal.create`, `terminal.grant`, `terminal.revoke`,
`terminal.takeover`, `terminal.handover`. Those move authority, and they stay on the trusted side.

**Known limitation, found by independent review (#90):** only the `observe` scope is enforced end to
end so far. An `input`, `record` or `mailbox` token is issued and scope-checked, but the dispatcher
still asks for the owner or mailbox capability, so those scopes cannot yet act. Granting them is
therefore not a grant of authority today; the wiring is tracked in issue #91. Do not rely on a
non-observe scope until that issue closes.

**Known limitation, found by independent review (#90):** only the `observe` scope is enforced end to
end so far. An `input`, `record` or `mailbox` token is issued and scope-checked, but the dispatcher
still asks for the owner or mailbox capability, so those scopes cannot yet act. Granting them is not a
grant of authority today; the wiring is tracked in issue #91. Do not rely on a non-observe scope until
that issue closes.

Revocation reaches an open connection: `terminal.revoke`, `terminal.close`, a takeover or a handover
makes the next request on that socket fail with `-32001` and the connection is dropped.

Confidentiality and peer authentication are the operator's tunnel (SSH, WireGuard, Tailscale), not
this runtime — see [`../security/remote-transport-threat-model.md`](../security/remote-transport-threat-model.md).
