#!/usr/bin/env node
/**
 * The local verification gate (`docs/decisions/0011` / T-SEN-01).
 *
 * GitHub Actions is retired (#176). What `ci.yml` did on a hosted runner now happens here, on a
 * machine we own, and the result is recorded in `docs/VERIFICATION-MATRIX.md` — because a claim
 * about what was executed is only useful if someone wrote down which machine executed it.
 *
 *   node scripts/verify.mjs                 runs `npm test`, PASS/FAIL per check
 *   node scripts/verify.mjs --with-clients  also the .NET contract check and the Python self-check
 *   node scripts/verify.mjs --json          machine-readable summary, for recording a matrix row
 *
 * Exits non-zero on the first failure, with the failing step named. That is the whole contract:
 * a green run means every suite on this machine passed, and nothing else is implied.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = new Set(process.argv.slice(2));
const withClients = args.has('--with-clients');
const asJson = args.has('--json');

const steps = [];
const env = {
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  release: os.release(),
  cpus: os.cpus().length,
  machine: os.hostname(),
  hostArch: os.arch(),
  ptyPatched: null,
  startedAt: new Date().toISOString(),
};

const run = (label, command, { optional = false } = {}) => {
  const started = Date.now();
  const result = spawnSync(command, { cwd: ROOT, shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const ms = Date.now() - started;
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const pass = result.status === 0;

  // node --test prints one summary per suite; sum them rather than trusting the exit code alone.
  const passes = [...output.matchAll(/^ℹ pass (\d+)$/gm)].map(m => Number(m[1]));
  const fails = [...output.matchAll(/^ℹ fail (\d+)$/gm)].map(m => Number(m[1]));
  const skips = [...output.matchAll(/^ℹ skipped (\d+)$/gm)].map(m => Number(m[1]));
  const sum = values => values.reduce((a, b) => a + b, 0);

  steps.push({
    label, command, ms, pass,
    tests: sum(passes) + sum(fails) + sum(skips),
    passed: sum(passes), failed: sum(fails), skipped: sum(skips),
    optional,
  });

  if (!asJson) {
    const counts = passes.length ? ` (${sum(passes)} passed, ${sum(fails)} failed, ${sum(skips)} skipped)` : '';
    process.stdout.write(`${pass ? 'PASS' : 'FAIL'} ${label}${pass ? ` ${ms} ms${counts}` : ''}\n`);
    // Detail is indented so the only line starting with `FAIL ` is the one naming the check.
    if (!pass) process.stdout.write(`${output.split('\n').filter(l => /not ok|✖|Error/.test(l)).slice(0, 12).map(l => `  ${l}`).join('\n')}\n`);
  }

  if (!pass && !optional) {
    finish(1);
    process.exit(1);
  }
  return pass;
};

function finish(code) {
  const finishedAt = new Date().toISOString();
  const summary = {
    env,
    steps: steps.map(s => ({ ...s, command: s.command })),
    ok: code === 0,
    finishedAt,
  };
  if (process.env.SENTIORA_VERIFY_JSON) {
    // The matrix records this verbatim; nothing is inferred from stdout formatting.
    writeFileSync(process.env.SENTIORA_VERIFY_JSON, JSON.stringify(summary, null, 2));
  }
  if (asJson) process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}

// A version check is not a formality: the runtime uses `node --test` reporters and ESM features that
// changed across majors, and a suite that cannot parse its own runner reports as a failure here.
const major = Number(process.version.replace(/^v/, '').split('.')[0]);
if (!Number.isFinite(major) || major < 22) {
  process.stderr.write(`verify: Node >= 22 is required, found ${process.version}\n`);
  process.exit(1);
}

if (!asJson) {
  process.stdout.write(
    `sentiora verify\n` +
    `  node     ${env.node}\n` +
    `  platform ${env.platform} ${env.arch} (${env.hostArch})\n` +
    `  release  ${env.release}\n` +
    `  machine  ${env.machine}, ${env.cpus} cpus\n\n`,
  );
}

// The same suites `ci.yml`'s matrix job ran, in the same order, so a comparison with a historical CI
// run is meaningful. The desktop e2e (Playwright) needs browsers and is deliberately excluded.
// The check is the project's post-install `npm test`, which already chains those suites. Nothing here
// installs anything: dependencies must already be in place. `--check name=command` (repeatable)
// replaces the default, which is how the failure reporting is tested.
const custom = process.argv.slice(2).filter(a => a.startsWith('--check=')).map(a => a.slice('--check='.length));
if (custom.length === 0) custom.push('npm test=npm test');
for (const spec of custom) {
  const at = spec.indexOf('=');
  run(spec.slice(0, at), spec.slice(at + 1));
}

if (withClients) {
  if (existsSync(`${ROOT}clients/dotnet/Sentiora.ContractCheck`)) {
    run('dotnet contract', 'dotnet run --project clients/dotnet/Sentiora.ContractCheck -- .');
  }
  if (existsSync(`${ROOT}clients/python/selfcheck.py`)) {
    run('python selfcheck', 'python clients/python/selfcheck.py .');
  }
}

const summary = finish(0);
if (!asJson) {
  const passed = summary.steps.reduce((a, s) => a + s.passed, 0);
  const failed = summary.steps.reduce((a, s) => a + s.failed, 0);
  const skipped = summary.steps.reduce((a, s) => a + s.skipped, 0);
  const checks = summary.steps.length;
  process.stdout.write(`\n${passed} passed, ${failed} failed, ${skipped} skipped on ${env.platform}/${env.arch}\n`);
  process.stdout.write(`All checks passed (${checks} ${checks === 1 ? 'check' : 'checks'})\n`);
}
process.exit(0);
