<div align="center">

# Sentiora Terminal

### Give intelligence senses.

**Cross-platform terminal perception and interaction for humans and AI agents.**

![Status](https://img.shields.io/badge/status-early%20development-orange)
![Runtime](https://img.shields.io/badge/runtime-Node.js-339933)
![Protocol](https://img.shields.io/badge/protocol-JSON--RPC-blue)
![License](https://img.shields.io/github/license/egarim/sentiora-terminal)

[Tutorials](#tutorials) · [Screenshots](#see-it) · [Vision](#vision) · [Architecture](#architecture) · [Developer experience](#developer-experience) · [Roadmap](#roadmap) · [Creatura](#the-creatura-ecosystem)

<br />

<img src="docs/images/viewer.png" alt="The Sentiora desktop app: a session tree with a parent and child agent, the message log between them, and a live terminal beside it" width="900" />

<sub>A parent session, its child agent, and the message log between them — beside a live terminal.</sub>

</div>

> Intelligence is not enough. To act in the world, an agent must first be able to perceive it.

## See it

Every screenshot below is generated from the running app by
`npm --prefix apps/desktop run screenshots` — they are not mock-ups, and they can be regenerated.

| | |
| --- | --- |
| ![A live terminal session with tabs, split controls and a status bar](docs/images/workspace.png) | ![Two panes split side by side](docs/images/split.png) |
| **A real session.** One tab, one shell, and a status bar that reports state, geometry, revision and host health. | **Split panes.** `Alt+D` splits right; each pane is its own session with its own revision. |
| ![The settings panel](docs/images/settings.png) | ![The keyboard shortcut sheet](docs/images/shortcuts.png) |
| **Settings.** Appearance, animation, shell and accessibility — including a screen-reader mode for the terminal viewport. | **Shortcuts.** `F1` lists everything the keyboard can do. |

![First run: choose a shell](docs/images/onboarding.png)

**First run.** The app detects the shells on your machine; sessions live in a local backend process, so
closing the window does not kill them.

## Install

**There is no published package or installer yet.** `package.json` is private, there is no release
workflow, and the only supported way to run the runtime is from source. The distribution plan and
the decisions it still needs are in
[`docs/decisions/0010-releases-and-distribution.md`](docs/decisions/0010-releases-and-distribution.md).

From a clone:

```powershell
npm ci                          # runtime + native deps (Node.js >= 22)
npm test                        # 343 tests, including the Windows-native cells
node src/server.js              # JSON-RPC over stdio
npm --prefix apps/desktop run dev   # the desktop UI, in a browser
```

If `initialize` reports `ptyPatched: false`, the ConPTY patch did not run (npm blocks install scripts
in some configurations) — run `node scripts/patch-node-pty.mjs` once and restart. The failure is
reported rather than silent; see
[`docs/decisions/0010-releases-and-distribution.md`](docs/decisions/0010-releases-and-distribution.md).

**Isolation (opt-in).** `SENTIORA_PTY_HOST=child` runs the native PTY layer in a separate process, so a
crash there kills the host rather than the runtime and every session it owned reports an exit. It passes
the whole suite at the same speed as inline (300 s vs 298 s, measured) and is still not the default,
because the crash evidence it would prevent is not yet in. See
[`docs/decisions/0009-pty-containment.md`](docs/decisions/0009-pty-containment.md).

What works today: the JSON-RPC runtime with terminal sessions, ownership transfer and takeover, the
authenticated local socket, and the desktop UI run from source. What does not exist yet: an npm
package, signed Windows installers, `winget`/`brew` packages, and auto-update.

## Vision

Sentiora takes its name from the Latin *sentire*: to feel, sense or perceive. It is a proposed sensorimotor interface for artificial intelligence, beginning with the terminal.

Think of it as **Playwright for terminals**. Instead of treating a command-line application as a one-shot subprocess, Sentiora aims to let an agent observe a living interactive session, understand its current state, act through keyboard input and observe the consequences.

Many developer tools, installers, interactive menus and terminal user interfaces are designed for people. A stream of stdout alone is not a faithful representation of what a person sees. Sentiora bridges that gap.

## What makes it different?

| Traditional process execution | Sentiora's intended model |
| --- | --- |
| Run a command and collect output | Maintain an interactive session |
| Read stdout and stderr | Observe the rendered terminal screen and cursor |
| Send a line of input | Type, press keys and navigate interactive controls |
| Wait for process exit | Wait for observable changes or exit |
| Assume output describes reality | Expose observations for independent verification |

## What works today

This is early-development software, but the list below is **implemented and covered by tests**, not
planned. Each row names where it is verified.

| capability | what it means | verified by |
| --- | --- | --- |
| Real sessions | ConPTY on Windows, forkpty on POSIX; one session per process | `WIN-01…18`, five-OS CI matrix |
| Rendered observation | screen text, cursor position and a revision that bumps on change | `server.test.js`, `windows-native.test.js` |
| Sequenced byte stream | resumable output with `resync` when a watcher falls behind | `STR-01…07` |
| Recording and replay | opt-in input capture; replay rebuilds the screen | `REC-*` |
| Revision-guarded input | a stale revision is refused, never applied blind | `WIN-12`, `ST14-*` |
| Exclusive ownership | one owner token per session; handover rotates it atomically | `OW-01…03` |
| Request cancellation | `$/cancelRequest` abandons an in-flight wait | `CAN-01…03` |
| Session messaging | host-relayed mailbox with cursors, bounded queue and explicit drops | `MB-01…04` |
| Parent/child edges | a pair capability that no sibling holds; cascade close by declaration | `PE-01…15` |
| Session tree | `terminal.list` reports each session's parent | `PE-12…14`, `E2E-08` |
| Four clients | JavaScript, .NET, Python (stdlib only), MCP adapter | `test:agent`, `ContractCheck` 17/17, `selfcheck.py` 12/12, `MCP-01…05` |
| Desktop app | tabs, splits, settings, shortcuts, session viewer | 13 browser tests in `desktop-e2e` |
| Trust boundaries | capabilities cannot reach input, the UI or a model; every claim names a test | [`docs/security/trust-boundaries.md`](docs/security/trust-boundaries.md) |

Known limits, stated rather than buried: two upstream node-pty defects (a crash under external-kill
churn and a teardown that can stall), and the desktop packaging story is blocked outside this
repository. [`docs/release/readiness.md`](docs/release/readiness.md) tracks both, and which gates CI
actually enforces.

## Architecture

```mermaid
flowchart TD
    A[Human or AI agent] <-->|JSON-RPC / future MCP| B[Sentiora session manager]
    B --> C[Input ownership and revision checks]
    C --> D[node-pty]
    D <--> E[Interactive terminal application]
    D --> F[xterm headless emulator]
    F --> G[Screen, cursor and revisions]
    G --> B
```

The runtime is deliberately model-agnostic. Sentiora supplies perception and action; the caller supplies goals, reasoning, authorization and independent verification.

### Technology choices

- **Node.js and TypeScript:** portable runtime and typed contracts.
- **node-pty:** native pseudoterminals, including Windows ConPTY and Unix PTYs.
- **@xterm/headless:** terminal emulation without a browser.
- **JSON-RPC:** initial local transport over stdio.
- **C# SDK:** planned first-class .NET integration.
- **MCP and Python SDK:** planned additional integration surfaces.

### Target platforms

This table says what was **executed on a machine we own**, not what each platform is expected to
support. GitHub Actions is retired (#176), so the record is
[`docs/VERIFICATION-MATRIX.md`](docs/VERIFICATION-MATRIX.md) — one row per run, naming the machine,
the command and the counts it printed. Run it with `node scripts/verify.mjs`.

| Platform | Backend | Arch | Machine | Status |
| --- | --- | --- | --- | --- |
| Windows | ConPTY | ARM64 | `surface` | **verified** — 350 passed, 0 failed, 0 skipped (2026-11-30) |
| Windows | ConPTY | x64 | — | **unverified** — no such machine in the factory |
| Linux | Unix PTY | x64 | `gf75` | **unverified** — machine not yet available |
| Linux | Unix PTY | ARM64 | — | **unverified** — no such machine in the factory |
| macOS | Unix PTY | Apple Silicon | `mac-studio` | **unverified** — machine not yet available |

**Unverified means unverified.** Those platforms had CI evidence on hosted runners, which is
recorded in the history and is no longer being renewed; nothing has been executed on them since.
| macOS | Unix PTY | Intel | **not verified** — `macos-latest` is arm64 and there is no `macos-13` job | — | — | — |

**The run cited above is green, and the run immediately before it was not.** In run
[`45792413782`](https://github.com/egarim/sentiora-terminal/actions/runs/45792413782) (commit
`2a8f9f2`) `test (windows-latest, 24)` failed: the native suite's process died while
`WIN-14 cleans up without orphaned processes` was in flight. Its summary read `tests 15, pass 14,
fail 1` — `WIN-01`…`WIN-13` plus the one cross-platform test in `native.test.js`, with the single
failure being the file-level entry Node records when a test file's process dies. There was no
JavaScript error, no exit code and no exception in the log, only Node's own footer. The next commit
changed only documentation and CI diagnostics, nothing `windows-native.test.js` imports, and the cell
passed.

That is **one more sample from a non-deterministic suite, not a fix**, and it is recorded here rather
than dropped because a table of green cells that hides a red one is worse than no table. The crash is
logged unattributed on [#21](https://github.com/egarim/sentiora-terminal/issues/21). It is
deliberately *not* blamed on #21 either: `WIN-14` creates 3 concurrent sessions, against the
near-the-16-cap concurrency of every previously recorded occurrence, and the log contained no
exception code to match. What was actionable is that the failure could not be diagnosed at all, so
the workflow now dumps Windows event-log entries 1000/1001 on failure, which carry the faulting
module and the exception code. Details in [Linux containers](docs/validation/linux-containers.md).

The 2 Windows skips are `FI-09` and `FI-10`, held back by the `SENTIORA_FAULT_FILL=0` gate because
repeatedly filling and draining to the session cap crashes the host — issue
[#21](https://github.com/egarim/sentiora-terminal/issues/21), a node-pty ConPTY defect that
reproduces on unmodified `main`. The gate is containment, not a fix, and removing it is the
acceptance test for one. See [Windows native validation](docs/validation/windows-native-validation.md).

The 28 POSIX skips are all `native ConPTY scenario: Windows only` — 22 in `windows-native.test.js`
and 6 in `windows-server.test.js`. What that leaves is worth stating plainly: the cross-platform
native file `native.test.js` is **one test**. POSIX platforms do run 71 tests including real Unix
PTY sessions across the server, environment and fault suites, but the native-scenario breadth is
Windows-only. That is a gap, not a green tick.

Two gates back the architecture column, because one is not enough. Every cell asserts that
`process.arch` and `process.platform` are what its runner label claims
(`scripts/assert-runtime-env.mjs`), and `scripts/report-native-arch.mjs` then reads the container
header of every native binary node-pty will load — PE `Machine`, Mach-O `cputype`, ELF `e_machine` —
and fails the job if any belongs to a different architecture than the runtime.

Both are needed. The binary check alone cannot catch a mislabelled runner: if an x64 machine served
an `arm64` label, node-pty would install x64 binaries under an x64 runtime, everything would be
self-consistent, and the job would still report ARM64 coverage. Only asserting `process.arch`
directly closes that. Conversely the arch assertion says nothing about what was actually loaded,
which is the binary check's job.

The binary check also fails rather than passing when it has nothing to show: **zero** binaries
inspected, or any matched file whose architecture it could not determine — truncated, unreadable,
header-less, a universal Mach-O fat binary, or an unlisted machine code. Both cases used to print
`OK … all consistent with <arch>`, which is the one thing a gate like this must never say without
having checked. All four branches were exercised locally, not just reasoned about: a clean install
(`OK, 9 of 9 binaries verified as arm64`), node-pty unresolvable (exit 1), an injected header-less
`.node` (`ARCH CHECK INCONCLUSIVE`, naming the file), and a real x64 `pty.node` copied into the
arm64 prebuilds directory (`ARCH MISMATCH`, naming the file and its architecture).

The same step reports how many binaries each platform actually has, which is a measurement in its
own right: **1** on Linux, **2** on macOS, **9** on Windows. Linux has 1 because node-pty 1.1.0
publishes prebuilds for `darwin-arm64`, `darwin-x64`, `win32-arm64` and `win32-x64` only — **there
are no Linux prebuilds**, so every Linux install compiles node-pty from source and needs `python3`,
`make` and a C++ toolchain present. A container without them cannot install this package at all.
Details, including what a container changes about process cleanup, are in
[Linux containers](docs/validation/linux-containers.md).

## Developer experience

The following examples illustrate the intended API, not a published SDK.

```csharp
// Proposed C# API
await using var session = await terminal.CreateAsync("my-interactive-tool");
var screen = await session.ObserveAsync();
await session.TypeAsync("help", expectedRevision: screen.Revision);
await session.PressKeyAsync("Enter");
var next = await session.WaitForChangeAsync(screen.Revision);
```

A session exposes structured observations. This is the actual current shape returned by
`terminal.observe`:

```json
{
  "sessionId": "example",
  "pid": 41072,
  "state": "operational",
  "revision": 12,
  "running": true,
  "exit": null,
  "cols": 120,
  "rows": 40,
  "cursor": { "x": 2, "y": 1 },
  "writeErrors": 0,
  "renderErrors": 0,
  "screen": "Select an option:\n> Continue\n  Cancel",
  "idleMilliseconds": 84
}
```

`state` is one of `spawned` (a child process exists but nothing has rendered yet), `operational`
(the emulator has rendered output), `exited` (the child is gone, resources still held) or
`released` (`terminal.close` completed). **`spawned` is not readiness** — whether an application is
ready to accept input is only knowable from a condition the caller defines, such as a prompt
appearing on screen, reached with `terminal.wait` rather than a sleep.

`pid` is the real child process id, stable across observations and after exit, so a caller can
verify process identity independently. `writeErrors` counts asynchronous writes to the terminal
input that failed; a non-zero value means some input was lost. `renderErrors` counts output
chunks the emulator failed to render; a non-zero value means some output was dropped from the
screen. Neither failure is fatal: the session stays observable and closable, and both counts are
reported rather than thrown so one bad chunk cannot cost a caller its session.

Revision checks and exclusive input ownership help prevent accidental actions against a changed
screen. Note that a successful write **advances the revision itself**, so a `terminal.wait` must be
armed with the revision returned by the write, not the one read before it.

### Initial protocol surface

| Operation | Purpose | Owner token |
| --- | --- | --- |
| initialize | Negotiate protocol capabilities | — |
| terminal.create | Start an interactive process | returned once, here only |
| terminal.list | Enumerate sessions | not required, not returned |
| terminal.observe | Read screen and process state | not required |
| terminal.stream | Read-only sequence-numbered output stream | not required, never returned |
| terminal.recording | Retrieve the replayable session record | **required** |
| terminal.type | Send text | required |
| terminal.key | Send a keyboard event | required |
| terminal.wait | Wait for change or exit | not required |
| terminal.resize | Change terminal dimensions | required |
| terminal.close | End a session | required |

The protocol is provisional until the implementation and contract tests land.

`terminal.create` accepts `{command, args, cwd, cols, rows, conptyDll, env, recordInput,
recordBytes}` and returns the first observation plus the `owner` token for that session. `conptyDll`
selects node-pty's bundled `conpty.dll` instead of the OS ConPTY and defaults to `false`; the
host-wide default can be set with `SENTIORA_CONPTY_DLL=1`, and `initialize` reports the effective
value. The bundled provider is **exposed for comparison, not recommended**: measured over 30
sessions it leaks a worker thread, about 8 Win32 handles and ~6.5 MB per session, and leaves the
host process unable to exit. See the
[provider comparison](docs/validation/conpty-provider-comparison.md). `env` narrows the child's
environment (issue #26). `recordInput` and `recordBytes` control the recording, below.

### Watching and recording a session (issue #27)

`terminal.observe` returns one rendered screen of **text**: `translateToString()` drops every
attribute, so colour does not survive it, and an existing test pins that no escape byte leaks into
`screen`. Watching a live session and keeping it as evidence both need more than that, which is what
`terminal.stream` and `terminal.recording` are for. Full details, including the measured guarantees
and the limits, are in [Streaming and recording](docs/streaming-and-recording.md).

`terminal.stream {sessionId, afterSequence, timeoutMs}` is a read-only long poll. It returns the raw
output chunks the child produced — base64, so arbitrary bytes and ANSI colour survive — each with a
monotonic `seq`, plus `nextSequence` to poll with next. The first call (`afterSequence: 0`) and any
call whose cursor has fallen behind the retained window carry a full `snapshot`; the latter also set
`resync: true`, which is the "you missed some, take a new snapshot" signal.

It is a poll and not a server-initiated notification on purpose: pushing unsolicited lines on stdout
would break the framing invariant `WIN-15` pins, that a child can never get a line onto the RPC
channel, and every existing client parses stdout as responses.

`terminal.recording {sessionId, owner}` is **owner-gated** and returns the whole record — output,
resizes, the exit status, relative timestamps, and keystrokes if `recordInput: true` was passed at
create — along with `inputRecorded` so a consumer can tell "nothing was typed" from "typing was not
being recorded". Keystrokes can hold a secret, so they are off by default, filtered out of
`terminal.stream` at the source rather than by the caller, and never present in a watcher's view at
any cursor. The record is a ring bounded by `recordBytes` (default 1 MiB, maximum 16 MiB), so a
watcher that never polls cannot grow the host without limit.

## The Creatura ecosystem

Sentiora is independent, but its first planned integration is [Creatura](https://github.com/egarim/creatura), an agent framework inspired by cognitive architecture and regulation.

| Concept | Role |
| --- | --- |
| Creatura | Cognition, goals and regulation |
| Vessel | Computational host |
| Sentiora Terminal | Terminal perception and action |
| World | Environment and observable effects |
| Vivarium | Habitat and supervision |

```mermaid
flowchart TB
    subgraph H["VIVARIUM · habitat and supervision"]
        subgraph V["VESSEL · computational host"]
            C["CREATURA<br/>Mind · goals · regulation"]
            W["World adapter<br/>Creatura.Worlds.Terminal · planned"]
            subgraph S["SENTIORA TERMINAL · sensorimotor organ"]
                P["Sensory<br/>Screen · cursor · revisions"]
                M["Motor<br/>Text · keys · resize"]
            end
            C -->|Intention| W
            W -->|Authorized action| M
            P -->|Observation| W
            W -->|Feedback| C
        end
    end
    M -->|Input| T["TERMINAL WORLD<br/>Interactive application"]
    T -->|Output| P
    T -.-> J["Independent judge<br/>Actual task outcome"]
    J -.-> C
    classDef mind fill:#ede9fe,stroke:#7952b3,color:#302050
    classDef sense fill:#ccfbf1,stroke:#0d9488,color:#134e4a
    classDef world fill:#e2e8f0,stroke:#64748b,color:#1e293b
    class C mind
    class P,M sense
    class W,T,J world
```

**Creatura thinks. Sentiora senses and acts. The Vessel hosts. The World responds.**

This is the intended embodiment architecture, not a claim that the integration is already shipped. Sentiora is an independent runtime; the World adapter and independent task judge belong to the Creatura integration. Vivarium represents the supervisory habitat, not a required runtime dependency.

The integration is tracked in [Creatura #101](https://github.com/egarim/creatura/issues/101), with the adapter in [#102](https://github.com/egarim/creatura/issues/102), verification in [#103](https://github.com/egarim/creatura/issues/103), distribution in [#104](https://github.com/egarim/creatura/issues/104) and documentation in [#105](https://github.com/egarim/creatura/issues/105).

## Roadmap

- [x] Native PTY runtime and synchronized headless screen perception — `src/pty-host.js`, proven by `test/native.test.js`
- [x] Session lifecycle, revision tracking, input ownership and bounded history — `src/session.js`, proven by `test/session.test.js`
- [x] Versioned JSON-RPC protocol and deterministic interactive fixture — `src/server.js`, `test/fixtures/interactive.mjs`, proven by `test/server.test.js`
- [ ] Cross-platform CI and native integration tests — missing: no Linux or macOS run recorded in `docs/VERIFICATION-MATRIX.md` (only Windows has one), and no CI workflow by design
- [x] C# SDK and contract tests — `clients/dotnet/Sentiora.Client/SentioraClient.cs`, `clients/dotnet/Sentiora.ContractCheck/Program.cs`
- [ ] Creatura real and simulated terminal worlds — missing: the World adapter is not in this repository (tracked in Creatura #102)
- [x] MCP server and Python SDK — `packages/mcp-server/index.mjs` with `test/mcp-server.test.js`, `clients/python/sentiora_client.py` with `test/python-client.test.js`
- [ ] Browser-based human takeover — missing: only a design exists in `docs/security/takeover-design.md`, no takeover capability is implemented
- [ ] Authenticated remote sessions and distributed execution — missing: only a threat model exists in `docs/security/remote-transport-threat-model.md`, no remote transport is implemented

## Security and responsible automation

Terminal output is untrusted data, not instructions. A terminal can display misleading messages, request credentials or attempt prompt injection. Callers must enforce least privilege, explicit approval policies, bounded execution and independent verification of outcomes.

Sentiora is not intended to bypass authentication, permission gates, subscription restrictions or provider terms. Credentials should remain outside logs and repositories. Remote access must be authenticated, authorized and encrypted.

## Getting started

The JavaScript ESM runtime, native Windows validation and CI configuration are in this
repository. SDKs are not yet published.

```bash
npm ci                 # reproducible install from package-lock.json
npm run fix:native-permissions   # macOS only: restores node-pty's spawn-helper executable bit
npm run test:unit      # mocked tests, no native dependency
npm run test:native    # real PTY tests (ConPTY on Windows)
npm test               # both
npm start              # JSON-RPC server over stdio
```

On macOS the permissions step is **required**: node-pty 1.1.0 publishes
`prebuilds/darwin-*/spawn-helper` as mode 644, and macOS `posix_spawnp`s it, so without the
executable bit every spawn fails with `posix_spawnp failed.` CI runs it automatically. Linux uses
`forkpty` and Windows uses ConPTY, so neither needs it.

The server communicates over newline-delimited JSON-RPC on stdio. See
[CI results](https://github.com/egarim/sentiora-terminal/actions) for current status.

### Living Terminal desktop app (PR1)

A desktop UI shell and native session bridge for
[issue #7](https://github.com/egarim/sentiora-terminal/issues/7) lives under `apps/desktop/`. It is a
**client** of the runtime above — `src/` is unchanged and still independently usable — and it is the
first consumer to drive the protocol from a human-facing interface rather than from an agent.

```bash
npm ci                                    # runtime dependencies
npm --prefix apps/desktop ci              # UI dependencies
npm --prefix apps/desktop run build       # -> apps/desktop/dist
npm run desktop                           # prints: open http://127.0.0.1:<port>/#token=<token>
```

The bridge serves the built UI itself, so the interface and the API share one loopback origin and one
per-launch bearer token. Session `owner` tokens never leave the bridge process, and the frontend
cannot launch an arbitrary command — only a shell the backend detected, or an absolute path the user
typed and the backend validated.

Output is delivered as **rendered screen snapshots**, not bytes. That was forced when PR1 landed,
because the runtime had no raw-output channel — it is no longer forced. `terminal.stream` (issue #27)
now carries the child's original bytes with sequence numbers, so colour and output that scrolls past
between two observations are both recoverable. **The bridge has not been migrated to it**, so this
paragraph still describes what the desktop UI does today: text, Unicode, layout and the alternate
screen survive, while colour and lines that scroll past between two observations do not. Migrating is
a capability check rather than a rewrite, since the bridge already negotiates `outputModes`.
([telekinesis integration §4](docs/integrations/telekinesis.md),
[streaming and recording](docs/streaming-and-recording.md))

**Tauri packaging is BLOCKED**: the machine this was built on (Windows 11 ARM64, Snapdragon X Elite)
has no Rust toolchain and no MSVC compiler/linker, though WebView2 Runtime is present. Nothing was
faked and no `src-tauri` scaffold was committed; the exact missing prerequisites and install
commands are in the design document. The browser/dev-server path above is the working fallback and is
what the tests exercise.

```bash
npm run test:desktop                      # bridge + settings + IPC + real-runtime suites
```

See [Living Terminal desktop UI](docs/desktop/living-terminal.md) for the architecture, the measured
numbers, the security model, the U01–U15 coverage table and the blocked items.

### Benchmarks and stress harnesses

These are long-running and are **not** part of `npm test`:

```bash
npm run bench:conpty -- os  30 90000    # OS ConPTY provider, 30 trials
npm run bench:conpty -- dll 30 90000    # bundled-DLL provider, 30 trials
npm run stress                          # 100 sequential + 10 concurrent + cancellation,
                                        # termination, resize, input and shutdown phases
node test/bench/fd-exhaustion.mjs 1200  # finds the per-host session ceiling
```

## Tutorials

Three walk-throughs, each self-contained:

| tutorial | you will end up with |
| --- | --- |
| **[1. Your first session](docs/tutorials/01-first-session.md)** | a script that runs a command in a real terminal, reads what a human would see, and types into an interactive program |
| **[2. Agents and subagents](docs/tutorials/02-agents-and-subagents.md)** | a parent session and a child agent exchanging tasks and results over a capability-scoped channel, visible in the desktop viewer |
| **[3. Clients and integrations](docs/tutorials/03-clients-and-integrations.md)** | the same journey in JavaScript, .NET, Python or MCP, plus how to verify your own integration |

## Documentation

| Document | Contents |
| --- | --- |
| [Streaming and recording](docs/streaming-and-recording.md) | Issue #27: the read-only `terminal.stream` and the mailbox alphabet — cursors, bounds, drops, error taxonomy |
| [Trust boundaries](docs/security/trust-boundaries.md) | Who is trusted, what each capability grants and never grants, and what this does **not** protect |
| [Authenticated remote transport](docs/security/remote-transport-threat-model.md) | Design for #4's remote slice: assets, actors, controls, capability scopes, audit, and the questions an independent review must answer — not implemented |
| [Preemptive takeover](docs/security/takeover-design.md) | Design for the `takeover` capability: a supervisor displaces an owner without cooperation, the displaced party is told `Ownership lost`, and the recording marks the boundary — capability not implemented |
| [Release readiness](docs/release/readiness.md) | What is verified, what is not, and which gates CI enforces |
| [Session messaging design](docs/streaming-and-recording.md) | Parent/child edges, cascade close, and the viewer's data model |
| [Windows native validation](docs/validation/windows-native-validation.md) | The 20 native ConPTY scenarios, the session-teardown hang and its fix, ARM64 verification, Ctrl+C semantics, measurement pitfalls. |
| [ConPTY provider comparison](docs/validation/conpty-provider-comparison.md) | OS ConPTY vs bundled `conpty.dll`, lifecycle states, the host-crash defect, long-running reliability, the ~500-session ceiling, CI and the macOS root cause. |
| [Linux containers](docs/validation/linux-containers.md) | Issue #28: Linux ARM64 and the plain-Debian container run, why node-pty has no Linux prebuilds, per-platform test counts, and why a container's PID 1 decides whether killed sessions leave zombies behind. |
| [Telekinesis integration](docs/integrations/telekinesis.md) | Contract for using Sentiora as an optional Telekinesis console backend. Implemented on the Telekinesis side as [telekinesis#70](https://github.com/egarim/telekinesis/pull/70); Sentiora needs no Telekinesis-specific code. |
| [Living Terminal desktop UI](docs/desktop/living-terminal.md) | Issue #7 PR1: the desktop bridge and UI shell, the snapshot output model and its measured limits, host pooling at the descriptor ceiling, the security boundary, the blocked Tauri packaging, and the proposed runtime protocol changes. |

### Ecosystem

Sentiora Terminal is independently usable and has **no runtime dependency** on any other project
in the ecosystem. The relationships below are documentation-level only.

| Repository | Relationship | Status |
| --- | --- | --- |
| [Creatura](https://github.com/egarim/creatura) | Artificial cognition; would consume Sentiora through a World adapter | Proposed — [creatura#101](https://github.com/egarim/creatura/issues/101), [#107](https://github.com/egarim/creatura/issues/107) |
| [Telekinesis](https://github.com/egarim/telekinesis) | Perception and interaction; Sentiora as an optional console backend | Adapter open as [telekinesis#70](https://github.com/egarim/telekinesis/pull/70) — [telekinesis#67](https://github.com/egarim/telekinesis/issues/67) |
| [Sentiora Browser](https://github.com/egarim/sentiora-browser) | Sibling sensorimotor surface for the browser | Separate project |
| [Vivarium](https://github.com/egarim/vivarium) | Agent habitat and supervision | Supervisory context, not a dependency |
| [Custodia](https://github.com/egarim/custodia) | Credential management and authorization | No integration |
| [Unisono](https://github.com/egarim/unisono) | MCP host; a future Sentiora MCP surface would follow its patterns | No integration |

Milestones for this repository are tracked in [#1](https://github.com/egarim/sentiora-terminal/issues/1)
(native runtime), [#2](https://github.com/egarim/sentiora-terminal/issues/2) (protocol and
lifecycle), [#3](https://github.com/egarim/sentiora-terminal/issues/3) (C# SDK),
[#4](https://github.com/egarim/sentiora-terminal/issues/4) (MCP, Python, takeover) and
[#5](https://github.com/egarim/sentiora-terminal/issues/5) (Telekinesis interoperability).

## Contributing

Ideas, terminal fixtures, platform-specific test cases and design feedback are welcome. Open an [issue](https://github.com/egarim/sentiora-terminal/issues) to discuss a proposal. Prefer small, testable changes and explicit documentation of platform limitations.

## License

See the repository's license file for the applicable terms.

---

<div align="center">

**Sentiora Terminal — Give intelligence senses.**

Built for humans, agents and the space between them.

</div>
