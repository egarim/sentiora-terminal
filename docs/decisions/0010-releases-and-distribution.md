# 0010 — Releases and distribution

- **Status:** proposed 2026-11-30. No decision taken; the owner's answers to the questions at the end are required before any release work starts.
- **Context:** nothing is publishable today. `package.json` is `"private": true` with no `bin` and no `files`; `apps/desktop` is a private Vite app with no `src-tauri` or Electron; `.github/workflows/ci.yml` has no release job; `clients/dotnet` and `clients/python` carry no package metadata. The only supported way to run the runtime is a git clone and `npm ci`.

## The question this answers

"Will there be releases, how are executables distributed, and how does someone install this?"

Today the honest answer is: **from source only**, and this record exists so that stops being improvised at the first release.

## Options, with their real costs

| channel | what a user gets | effort | catch |
| --- | --- | --- | --- |
| **npm package** | `npx sentiora-terminal` | small | needs Node ≥22; `node-pty` native prebuilds per platform (CI already patches the Linux mode-644 issue) |
| **GitHub Releases** | tarball + checksum | small | still needs Node unless bundled; needs a per-OS/arch build matrix |
| **Standalone binary** (Node SEA, `pkg`, `bun --compile`) | one `.exe` | **large** | `node-pty` is native *and* spawns `conpty_console_list_agent.js`; SEA must embed a `.node` plus a helper script the loader starts by path |
| **Desktop installer** (Tauri → MSI/NSIS) | `Sentiora-Setup-x.y.z.msi` | **large** | needs Rust + MSVC — the toolchain `#7` defers; Tauri is small but is a second toolchain next to Node |
| **Desktop installer** (Electron) | same | medium | bundles Node (the runtime can live inside), ~100 MB, Chromium updates |
| **winget / scoop / choco** | `winget install Sentiora` | medium | winget requires a **published, signed installer**; it is a front door, not a build step |
| **Docker** | `docker run` | small | ConPTY and console semantics in a container are wrong; useful only for protocol CI |

## The one cost that is not effort

Every Windows channel except npm ends at **Authenticode signing**. An unsigned MSI or `.exe` triggers SmartScreen, and winget will not accept it. Options: an OV/EV certificate (roughly $200–400/yr) or Azure Trusted Signing (subscription). Everything else — npm, GitHub Releases, SHA-256 sums, `actions/attest-build-provenance` — is free and compatible with the standing "no paid infrastructure" preference.

## Proposed sequence

**Stage 0 — be honest about today.** A README section that says how to run from source, and no pretence of an installer. (Done in the same change as this record.)

**Stage 1 — npm.** Remove `private`, add `bin` and `files`, publish `0.1.x`. The smallest change that makes the thing installable, needs no signing, and does not pretend the runtime is something other than a Node program.

**Stage 2 — GitHub Releases from a CI matrix** (win32-x64, win32-arm64, linux, macos) with checksums and build provenance. Free, and gives a pinned artefact instead of a clone.

**Stage 3 — desktop installer**, Tauri preferred (`#7`), **only after `#21` is resolved.** Shipping an installer for a runtime that leaves orphaned processes and dies with `3221225477` distributes a defect to people who cannot debug it. Electron is the fallback if Rust is a non-starter.

**Stage 4 — winget/scoop** once a signed installer exists.

## What is deliberately excluded

- **Standalone binaries before Stage 2 proves the packaging works.** `node-pty`'s native library plus its console-list helper make SEA the least predictable option; doing it first would spend the effort where it is most likely to fail.
- **Auto-update.** It implies signing, a manifest service, and a rollback story; none of those exist.
- **Killing the source path.** `npm ci && node src/server.js` stays documented — it is what every test in this repository runs.

## Questions the owner must answer

1. **Name and scope** — `sentiora-terminal` on npm, or a `@sentiora/terminal` scope?
2. **Platforms for v1** — Windows first (the crash is Windows-only), or the full matrix immediately?
3. **Signing budget** — yes or no. It decides whether an installer is real or the release stays a zip on GitHub.
4. **Tauri or Electron** — a second toolchain (Rust + MSVC) with a small output, or a large output with one toolchain.

Until 1–4 are answered this record stays *proposed*, and no release workflow is written.

## Packaging hazards found by actually packing it

Stage 1 was rehearsed end to end (pack, install into a clean directory, run real requests). It worked —
`initialize` answered and `terminal.create` spawned a real PTY — and surfaced two things that matter more
for distribution than for this repository:

1. **npm blocked the install scripts.** The installation printed `npm warn allow-scripts` for both
   `sentiora-terminal@0.1.0 (postinstall: node scripts/patch-node-pty.mjs)` and `node-pty@1.1.0`.
   So a user who installs the package from npm may get an **unpatched node-pty**, and the
   `AttachConsole failed` behaviour the patch exists to suppress comes back. A published package
   cannot rely on `postinstall` running.
2. **That is visible in the run.** The session created through the installed package answered
   correctly and then node-pty's `conpty_console_list_agent.js` failed on the console list — the
   same error the patch treats.

### What this implies for Stage 1

The patch has to be applied where it cannot be skipped:

- **runtime application** — patch on first load (`src/pty-backend.js` is already the single entry point,
  so it is one place), or
- **a patched dependency** — publish under our own scope with the patch applied, or use a `patch:`/`overrides`
  mechanism the installer honours, or
- **document that scripts must be allowed** — weakest: every user must know to pass the right flag, and
  the failure is silent when they do not.

Whichever is chosen must be verified the same way this was: `npm pack`, install into a clean directory,
run a session, and check stderr. Packaging that is only tested from the repository is not tested.

### Decision taken (2026-11-30): report the state, do not trust `postinstall`

`initialize` now returns `ptyPatched: true|false`, read from the installed
`node-pty/lib/conpty_console_list_agent.js` by `src/pty-backend.js`. It is `false` in this very
workspace, because install scripts were blocked here too.

Why this and not one of the three options above: it is the only one that is *true under all
installers*. Runtime patching and a patched dependency both change where the patch comes from, and
both can still be defeated by a different package manager or a read-only `node_modules`. A reported
fact cannot: a caller that needs the patch can refuse to run, and one that does not can proceed.

The user-facing instruction stays: run `node scripts/patch-node-pty.mjs` after install if
`ptyPatched` is false. What changes is that the failure is no longer silent.
