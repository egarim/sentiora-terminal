# Telekinesis integration — interoperability contract

This is the contract between the Sentiora runtime (`src/server.js`) and the Telekinesis console tier
(issue #5). Telekinesis's adapter, `Telekinesis.Sentiora`, is open as
[telekinesis#70](https://github.com/egarim/telekinesis/pull/70). **Sentiora contains no
Telekinesis-specific code.** The two are coupled by this JSON-RPC contract and an executable the
adapter discovers, so each stays usable without the other.

Sections 1–5 are the contract itself. `test/telekinesis-contract.test.js` reads them and checks the
running server against them:

- every method in §4 is registered by the server and answers its request with the result fields
  listed for it;
- the method list in §4 is exactly the server's registered method list, so adding or removing a
  method without changing this document fails the suite;
- a method that is not in §4 is answered with `-32601`, and a request that carries a contract
  version other than the one in §1 is answered with the code §5 names.

Sections 6 onward are guidance for an adapter. They are not part of the checked contract.

## 1. Contract version

**Contract version: 1**

The contract version is the `protocolVersion` that `initialize` reports. Any request may carry it as
`params.contractVersion`. If it names a different version, the runtime refuses the request with
`-32003` `Contract version mismatch` (§5) and does nothing else. If the field is absent, the request
is answered under this version. An adapter should send `contractVersion: 1` on `initialize`, and it
may send it on every request.

Additive changes, such as a new optional request field, a new result field or a new method, keep the
version at 1. Changing the shape of a method that already exists raises it.

## 2. Transport

The transport is JSON-RPC 2.0 over one of the runtime's two existing channels. Each request and each
response is one line of JSON ending in `\n`.

- **stdio** (the default): the adapter starts the runtime (`node src/server.js`, or `sentiora` from
  `bin/sentiora.mjs`) with piped stdio. Requests go to the runtime's stdin and responses come from
  its stdout. The runtime's stderr carries diagnostics and `AUDIT` lines; it never carries JSON-RPC.
  When stdin closes, the runtime shuts down and reaps its sessions.
- **socket** (opt-in): the runtime is started with `--socket <path>`, which opens a local Unix
  socket or named pipe. The line framing is the same. A socket caller authenticates with a token
  from `terminal.grant` and reaches only the methods that token's scopes cover; a refusal is
  `-32001`. See [remote transport threat model](../security/remote-transport-threat-model.md).

The runtime never writes a line nobody asked for. Every stdout line answers a request. Cancellation
is the `$/cancelRequest` notification (`params.id`, no response); a request it cancels is answered
`-32800`. A notification is not a method and is not in §4.

## 3. Request rules

- `id` is required. A line without one, or one that is not JSON-RPC 2.0, is answered `-32000`
  `Invalid request`.
- `params` is an object. Fields not listed for a method are ignored, except `contractVersion` (§1).
- `owner` is the bearer token returned **only** by `terminal.create`. `terminal.list` and
  `terminal.observe` never return it, so the adapter must keep it as soon as the create answer
  arrives.
- `revision` must be the session's current revision. `terminal.type` and `terminal.key` return the
  new one.

## 4. Methods

Telekinesis may call every method below. *Observation* means the fields `sessionId`, `pid`,
`state`, `revision`, `running`, `exit`, `cols`, `rows`, `writeErrors`, `renderErrors`, `cursor`,
`screen`, `idleMilliseconds`. The request and result columns list field names. `true` is a literal
result. Error codes are explained in §5.

| Method | Request fields | Result fields | Error codes |
| --- | --- | --- | --- |
| `initialize` | `contractVersion` | `protocolVersion`, `platform`, `arch`, `conptyDll`, `ptyPatched`, `stream`, `recording`, `mailbox`, `run`, `blocks` | `-32003` |
| `terminal.create` | `command`, `args`, `cwd`, `cols`, `rows`, `env`, `conptyDll`, `recordInput`, `recordBytes`, `recordFile`, `parent`, `closeChildren`, `takeover` | `sessionId`, `owner`, `pid`, `state`, `revision`, `running`, `exit`, `cols`, `rows`, `cursor`, `screen`, `writeErrors`, `renderErrors`, `idleMilliseconds`, `recording`, `mailbox` | `-32000`, `-32003` |
| `terminal.run` | `command`, `args`, `cwd`, `cols`, `rows`, `env`, `conptyDll`, `timeoutMs`, `recordFile` | `exitCode`, `signal`, `plainText`, `finalScreen`, `recordFile` | `-32000`, `-32002`, `-32003` |
| `terminal.list` | *(none)* | each entry: `sessionId`, `pid`, `state`, `revision`, `running`, `exit`, `cols`, `rows`, `cursor`, `screen`, `writeErrors`, `renderErrors`, `idleMilliseconds`, `parent` | `-32003` |
| `terminal.observe` | `sessionId` | `sessionId`, `pid`, `state`, `revision`, `running`, `exit`, `cols`, `rows`, `cursor`, `screen`, `writeErrors`, `renderErrors`, `idleMilliseconds` | `-32000`, `-32003` |
| `terminal.type` | `sessionId`, `owner`, `revision`, `text` | `revision` | `-32000`, `-32003` |
| `terminal.key` | `sessionId`, `owner`, `revision`, `key` | `revision` | `-32000`, `-32003` |
| `terminal.wait` | `sessionId`, `afterRevision`, `timeoutMs` | `sessionId`, `pid`, `state`, `revision`, `running`, `exit`, `cols`, `rows`, `cursor`, `screen`, `writeErrors`, `renderErrors`, `idleMilliseconds` | `-32000`, `-32003` |
| `terminal.stream` | `sessionId`, `afterSequence`, `timeoutMs` | `sessionId`, `state`, `running`, `exit`, `oldestSequence`, `truncated`, `droppedEvents`, `inputRecorded`, `resync`, `revision`, `snapshot`, `events`, `nextSequence`, `latestSequence` | `-32000`, `-32003` |
| `terminal.blocks` | `sessionId` | `sessionId`, `version`, `dropped`, `blocks` | `-32000`, `-32003` |
| `terminal.recording` | `sessionId`, `owner` | `sessionId`, `revision`, `events`, `inputRecorded`, `initialCols`, `initialRows`, `truncated`, `droppedEvents`, `droppedBytes`, `bytes`, `oldestSequence`, `latestSequence`, `startedAt` | `-32000`, `-32003` |
| `terminal.resize` | `sessionId`, `owner`, `cols`, `rows` | `sessionId`, `pid`, `state`, `revision`, `running`, `exit`, `cols`, `rows`, `cursor`, `screen`, `writeErrors`, `renderErrors`, `idleMilliseconds` | `-32000`, `-32003` |
| `terminal.close` | `sessionId`, `owner` | `true` | `-32000`, `-32003` |
| `terminal.post` | `sessionId`, `capability`, `payload` | `sequence`, `dropped` | `-32000`, `-32003` |
| `terminal.mailbox` | `sessionId`, `capability`, `afterSequence`, `timeoutMs` | `messages`, `nextSequence`, `dropped` | `-32000`, `-32003` |
| `terminal.grant` | `sessionId`, `owner`, `scopes`, `ttlMs`, `label` | `token`, `tokenId`, `sessionId`, `scopes`, `expiresAt`, `label` | `-32000`, `-32003` |
| `terminal.revoke` | `sessionId`, `owner`, `token` | `revoked` | `-32000`, `-32001`, `-32003` |
| `terminal.takeover` | `sessionId`, `capability` | `owner` | `-32000`, `-32001`, `-32003` |
| `terminal.handover` | `sessionId`, `owner` | `owner` | `-32000`, `-32003` |

`terminal.create`, `terminal.observe`, `terminal.wait` and `terminal.resize` also accept `styled: true`,
which adds `styledRows` to the observation, and `blocks: true`, which adds `blocksVersion`
and `lastCommand` (`id`, `exitCode`, `complete`, or null). Without them the response has exactly the fields above. `blocksVersion` changes when a command starts or ends, which is
when `terminal.blocks` is worth calling again.

Some fields appear only in certain cases. `terminal.create` adds `childMailbox` and `parent` when
`parent` was given, and `takeover` when `takeover: true` was given. `terminal.run` adds
`recordError` when the recording file could not be written. Only `command` is required for
`terminal.create` and `terminal.run`. Every other field has a default.

What the Telekinesis console tools need:

| Telekinesis | Sentiora |
| --- | --- |
| `console_open(shell, cols, rows)` | `terminal.create {command, args, cols, rows}`. The adapter splits `shell` into the command and its arguments. |
| `console_write(sessionId, text, sendEnter)` | `terminal.type {sessionId, owner, revision, text}`, with `\r` appended when `sendEnter` is set |
| `console_read(sessionId, lines)` | `terminal.observe {sessionId}` → `screen`. The adapter cuts it to `lines`. |
| `console_resize(sessionId, cols, rows)` | `terminal.resize {sessionId, owner, cols, rows}`, after clamping to the ranges in §7 |
| `console_close(sessionId)` | `terminal.close {sessionId, owner}` |
| `console_list()` | `terminal.list {}` |
| `IConsoleSession.IsAlive` | `running` in an observation |
| raw-output callback | `terminal.stream {sessionId, afterSequence, timeoutMs}`, polled. There is no push channel. |
| Ctrl-C | `terminal.key {key: "CtrlC"}` |

## 5. Error codes

Every error is a JSON-RPC `error` object with a `code` and a `message`.

| Code | Meaning | Messages |
| --- | --- | --- |
| `-32601` | Method not found: the method is not in §4 | `Unknown method` |
| `-32003` | Contract version mismatch: `params.contractVersion` is not the version in §1 | `Contract version mismatch` |
| `-32000` | The request was refused or failed. The message tells the cases apart. | `Invalid request`, `Server shutting down`, `Unknown session`, `Session not running`, `Stale observation`, `Input ownership required`, `Ownership required`, `Ownership lost`, `Resize denied`, `Unknown key`, `Invalid input`, `Invalid dimensions`, `Invalid command`, `Invalid cwd`, `Invalid env`, `Invalid conptyDll`, `Invalid recordInput`, `Invalid recordBytes`, `Invalid recordFile`, `Invalid timeoutMs`, `Invalid wait`, `Invalid sequence`, `Invalid stream`, `Too many waiters`, `Session limit`, `Unknown parent`, `Invalid closeChildren`, `closeChildren requires a parent`, `Invalid takeover`, `Mailbox capability required`, `Edge closed`, `Invalid message`, `Message too large`, `Too many messages`, `Invalid scopes`, `Unknown scope: <name>`, `Session observation timed out`, `Session closed before the command exited` |
| `-32001` | Not authorised: a delegated token outside its scope or session, a token from another session, or a missing takeover capability | `Insufficient scope: …`, `Token is scoped to a different session`, `Takeover capability required`, `Token revoked`, `Method not available to a delegated token: …` |
| `-32002` | `terminal.run` reached its `timeoutMs` | `terminal.run timed out after <n>ms` |
| `-32800` | Cancelled by `$/cancelRequest` | `Request cancelled` |

How an adapter should handle the `-32000` messages:

- `Stale observation`: observe again and retry, a bounded number of times.
- `Input ownership required` and `Ownership required` (on close, recording, grant, revoke and
  handover): the wrong owner token was sent. This is a bug in the adapter.
- `Ownership lost`: another caller displaced this owner.
- `Unknown session`: the id is wrong, or the runtime restarted and lost its sessions. Create the
  sessions again.
- `Session limit`: back off.
- The remaining messages are argument errors.

No error message ever quotes the value of an `env` entry.

## 6. Revision and ownership

Telekinesis's `Write(text)` has no revision and no owner, so the adapter has to supply both:

- Keep the `owner` from `terminal.create` for the whole life of the session. It is a bearer
  credential: whoever holds it can type into the session. Do not log it.
- Before a write, call `terminal.observe` to get the current `revision`. Retry on
  `Stale observation`.
- A write changes the revision. To wait for the child's reply, pass the revision the write
  returned to `terminal.wait`, not the one read before the write.
- Send writes to one session one at a time. Sentiora does not decide between two callers who share
  one owner token.

## 7. Limits

These limits are set in the source (`src/server.js`, `src/session.js`):

| Limit | Value |
| --- | --- |
| Concurrent sessions per runtime, `terminal.run` included | 16 (`Session limit`) |
| `cols` / `rows` | 2–300 / 2–150 (`Invalid dimensions`). Telekinesis clamps to 2–1000, so the adapter must clamp to Sentiora's range. |
| `text` per `terminal.type` | 65536 characters (`Invalid input`) |
| `timeoutMs` for `terminal.wait` / `terminal.stream` | at most 30000 ms |
| `timeoutMs` for `terminal.run` | 1 ms to 1 hour, 60 s by default |

`terminal.close` answers `true` once the session has left the registry, even when tearing the
session down failed. A failed teardown is reported on stderr as
`sentiora: cleanup failed for session <id>: <reason>`.

## 8. Security

- A child's environment is an allowlist (`src/env.js`), not the runtime's whole environment. A
  variable the session needs has to be passed in `env`.
- `screen`, `plainText` and stream events are returned unredacted. Terminal output is untrusted
  data, not instructions. Sentiora redacts nothing, so redaction belongs in the adapter or in
  Telekinesis's audit log, which records `console_write` text word for word.
- The owner token, mailbox capabilities and takeover capabilities are bearer credentials. Keep them
  in the adapter and do not let them cross a trust boundary.

## 9. Platforms

This document makes no platform support claim. The only platform with a recorded run is Windows 11
ARM64 on the factory machine `surface`; its runs are in
[`../VERIFICATION-MATRIX.md`](../VERIFICATION-MATRIX.md). Every other platform, including Linux,
macOS and Windows x64, is **unverified** for this contract. No run of the Telekinesis adapter
against this runtime is recorded in the matrix, so the adapter is **unverified** on every platform.

## 10. Dependencies

Neither side takes a build-time dependency on the other. Telekinesis has to keep working when
Sentiora is absent, and Sentiora gains no dependency on Telekinesis. This contract adds no runtime
dependency to `package.json` or to `apps/desktop/package.json`. The contract test checks that both
are unchanged.
