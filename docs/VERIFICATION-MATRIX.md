# Verification matrix

What was actually executed, on which machine, and what it reported. GitHub Actions is retired
(#176); this file replaces the CI dashboard as the record of evidence.

A row is evidence only if it names the **machine** and the **command**, and reports the counts that
the command printed. "It passed locally" is not a row.

## How a run is made

```powershell
node scripts/verify.mjs
```

It prints the environment, runs the same suites `ci.yml` used to run, and exits non-zero on the first
failure. To record a row:

```powershell
$env:SENTIORA_VERIFY_JSON = "$env:TEMP\verify.json"
node scripts/verify.mjs
# then copy the counts from that file into the table below
```

`node scripts/verify.mjs --with-clients` additionally runs the .NET contract check and the Python
self-check.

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
| 2026-11-30 | `surface` | win32 arm64 | v24.18.1 | unit 89, native 24, server 129, fault 10, agent 7, desktop 91 | **350 passed, 0 failed, 0 skipped** | **post-merge run on `278c3d6`** (#178), `.github/workflows/` empty — the first verification under the local model |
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

Note that the retired CI had **evidence** for both, on hosted runners. That evidence is still in the
historical record (the platform table in `README.md` cites the run ids), but it is no longer being
renewed. A platform with only historical evidence and no machine to re-run it is exactly the case
this matrix exists to make visible.

## What a green row does not mean

- **Not endurance.** One run of the suites is not a soak; `endurance.yml` also retired.
- **Not cross-platform.** It is one machine, and the platform line says which.
- **Not the desktop e2e.** Playwright needs browsers; `scripts/verify.mjs` covers `test:desktop`
  (bridge, ipc, native, tree, settings) but not `test:e2e`.
