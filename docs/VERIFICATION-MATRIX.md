# Verification matrix

What was actually executed, on which machine, and what it reported. The only verification entry
point is `scripts/verify.mjs`, run on our own machines; this file is the record of its evidence.

A row is evidence only if it names the **machine** and the **command**, and reports the counts that
the command printed. "It passed locally" is not a row.

## Platforms

One row per platform. A platform with no recorded run is **unverified**, and says so.

| platform | factory machine | command (at the repository root) | recorded run |
| --- | --- | --- | --- |
| Windows | `surface` (Windows 11, ARM64) | `node scripts/verify.mjs` | [`main-full-2026-11-28.md`](validation/runs/main-full-2026-11-28.md), [`main-sweep-2026-11-29.md`](validation/runs/main-sweep-2026-11-29.md) |
| Linux | `gf75` (x64) | `node scripts/verify.mjs` | **unverified** — no run recorded under `docs/validation/runs/` |
| macOS | `mac-studio` (Apple Silicon) | `node scripts/verify.mjs` | **unverified** — no run recorded under `docs/validation/runs/` |

## Factory checks

Each factory computer runs `npm ci` and `npm test` before `node scripts/verify.mjs`, in that order,
at the repository root. A row is added only from that machine's own output: never copy a row from
another machine, and never write one for a machine that has not produced the output.

## Step by step, on a fresh Windows machine

1. Install Node.js 22 or newer and git.
2. Clone the repository and open a terminal in its root folder.
3. Install exactly what the lockfile says: `npm ci`
4. Run the tests: `npm test`
5. Run the verification at the repository root: `node scripts/verify.mjs`
   - It prints the environment, runs the suites, and exits non-zero at the first failure, naming the step.
   - To keep a machine-readable copy, set `$env:SENTIORA_VERIFY_JSON = "$env:TEMP\verify.json"` first.
   - `node scripts/verify.mjs --with-clients` also runs the .NET contract check and the Python self-check.
6. The output is printed in the terminal (and written to the `SENTIORA_VERIFY_JSON` file if set).
   Save it as a record in `docs/validation/runs/`, named for the machine and the date.
7. Add a row to the **Runs** table below with the date, machine, os / arch, node version, suite counts and
   result, and link that record from the machine's row in **Platforms**.

## Machines

| name | os | arch | role |
| --- | --- | --- | --- |
| `surface` | Windows 11 26200 | ARM64 | first factory machine; ConPTY |
| `gf75` | Linux (x64) | x64 | second factory machine; Unix PTY — **not yet available** |
| `mac-studio` | macOS | Apple Silicon | third factory machine; Unix PTY — **not yet available** |

## Runs

| date | machine | os / arch | node | suites | result | notes |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-11-30 | `surface` | win32 arm64 | v24.18.1 | unit 89, native 24, server 129, fault 10, agent 7, desktop 91 | **350 passed, 0 failed, 0 skipped** | first run of `scripts/verify.mjs`, on the T-SEN-01 branch tree |
| 2026-11-30 | `surface` | win32 arm64 | v24.18.1 | unit 89, native 24, server 129, fault 10, agent 7, desktop 91 | **350 passed, 0 failed, 0 skipped** | **post-merge run on `278c3d6`** (#178) — the first verification under the local model |
| 2026-11-30 | `surface` | win32 arm64 | v24.18.1 | the six suites **plus** `--with-clients` | **350 passed, 0 failed, 0 skipped**; dotnet ok, python ok | run on `3c20ef6` — the complete gate: runtime, contract and client in one command |

### Client checks

These are now part of the gate rather than run by hand: `node scripts/verify.mjs --with-clients`.

| date | machine | check | result |
| --- | --- | --- | --- |
| 2026-11-30 | `surface` | `node scripts/verify.mjs --with-clients` | `dotnet contract` ok (6736 ms), `python selfcheck` ok (1640 ms), alongside 350 runtime tests |

Earlier manual runs, kept because they are the first evidence for those two checks:
`dotnet run --project clients/dotnet/Sentiora.ContractCheck -- .` → CONTRACT CHECK PASSED (2886 ms);
`python clients/python/selfcheck.py .` → 12 checks, 0 failure(s).

## Unverified platforms

These have **no machine** in the factory, so nothing has been executed on them since CI stopped.
They are not "expected to work" here — they are unverified, and the README says so.

| platform | arch | why unverified |
| --- | --- | --- |
| Windows | x64 | no such machine |
| Linux | ARM64 | no such machine |

Older evidence for both is in the historical record (the platform table in `README.md` cites the
run ids), but it is no longer being renewed. A platform with only historical evidence and no machine
to re-run it is exactly the case this matrix exists to make visible.

## What a green row does not mean

- **Not endurance.** One run of the suites is not a soak; endurance is not run by `scripts/verify.mjs`.
- **Not cross-platform.** It is one machine, and the platform line says which.
- **Not the desktop e2e.** Playwright needs browsers; `scripts/verify.mjs` covers `test:desktop`
  (bridge, ipc, native, tree, settings) but not `test:e2e`.
