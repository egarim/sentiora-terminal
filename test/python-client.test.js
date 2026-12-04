// The Python client (issue #4, M4 slice 4). The client itself is checked by a Python self-check
// script, because the point of it is that a host with only the standard library can drive a
// terminal — and checking it should not itself require a Python test framework.
//
// This wrapper runs that script and asserts on its output, so the Python client is part of the
// same `npm run test:server` gate as everything else. It skips (visibly) when no Python is present.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SELFCHECK = fileURLToPath(new URL('../clients/python/selfcheck.py', import.meta.url));

async function findPython() {
  for (const candidate of ['python', 'python3']) {
    try {
      const { stdout } = await execFileAsync(candidate, ['--version'], { timeout: 10000 });
      if (/Python 3\./.test(stdout)) return candidate;
    } catch {
      // try the next one
    }
  }
  return null;
}

test('PY-01 the Python client drives a real session end to end', { timeout: 120000 }, async t => {
  const python = await findPython();
  if (!python) {
    // A skipped gate must not be indistinguishable from a passed one. CI runners ship Python 3, so a
    // missing interpreter there means the environment changed under us and this client is silently
    // unverified — a failure, not a skip. A developer machine without Python still skips visibly,
    // because there the absence is expected rather than a regression (issue #65).
    if (process.env.CI) {
      assert.fail('no Python 3 on a CI runner: the Python client would go unverified (see issue #65)');
    }
    t.skip('no Python 3 on this machine');
    return;
  }

  const { stdout } = await execFileAsync(python, [SELFCHECK, ROOT], { timeout: 120000 });
  const passes = stdout.split('\n').filter(line => line.startsWith('PASS '));
  // Exactly the published count, not a floor: #89 found the gate passing at 9 of 12, which
  // would let three checks disappear without a red cell.
  assert.equal(passes.length, 12, `expected 12 passing checks, saw ${passes.length}`);
  assert.match(stdout, /PYTHON CLIENT SELF-CHECK PASSED/);
});

// T-SEN-08: run_to_exit, through the same client module the self-check drives. Kept out of the
// self-check so its published count of 12 still means what it says.
test('T-SEN-08-P1 the Python client runs a command to its end with run_to_exit', { timeout: 120000 }, async t => {
  const python = await findPython();
  if (!python) {
    if (process.env.CI) assert.fail('no Python 3 on a CI runner: run_to_exit would go unverified (see issue #65)');
    t.skip('no Python 3 on this machine');
    return;
  }
  const script = [
    'import json, sys',
    'sys.path.insert(0, sys.argv[1])',
    'from sentiora_client import SentioraClient, SentioraError',
    'with SentioraClient.start() as client:',
    "    ok = client.run_to_exit('node test/fixtures/run-success.mjs')",
    "    failed = client.run_to_exit('node test/fixtures/run-fail.mjs')",
    '    try:',
    "        client.run_to_exit('node test/fixtures/run-sleep.mjs', timeout_ms=1000)",
    '        timed_out = None',
    '    except SentioraError as error:',
    '        timed_out = str(error)',
    "    print(json.dumps({'ok': ok, 'failed': failed, 'timedOut': timed_out}))",
  ].join('\n');
  const clientDir = fileURLToPath(new URL('../clients/python', import.meta.url));
  const { stdout } = await execFileAsync(python, ['-c', script, clientDir], { cwd: ROOT, timeout: 120000 });
  const { ok, failed, timedOut } = JSON.parse(stdout.trim().split('\n').pop());
  assert.equal(ok.exitCode, 0);
  assert.match(ok.plainText, /RUN_SUCCESS/);
  assert.equal(failed.exitCode, 7);
  assert.match(timedOut ?? '', /timed out/);
});
