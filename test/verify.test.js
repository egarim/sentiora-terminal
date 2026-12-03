import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/verify.mjs', import.meta.url));
const verify = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('a failing check prints exactly one FAIL line naming it and exits 1', () => {
  const r = verify('--check=boom=node -e "process.exit(3)"');
  assert.equal(r.status, 1);
  const fails = r.stdout.split('\n').filter(l => l.startsWith('FAIL '));
  assert.deepEqual(fails, ['FAIL boom']);
  assert.ok(!r.stdout.includes('All checks passed'));
});

test('a passing check prints PASS <name> and ends with All checks passed', () => {
  const r = verify('--check=npm test=node -e "0"');
  assert.equal(r.status, 0);
  const lines = r.stdout.trimEnd().split('\n');
  assert.ok(lines.some(l => l.startsWith('PASS npm test')));
  assert.match(lines.at(-1), /All checks passed/);
  assert.match(r.stdout, /1 passed|0 passed/);
});

test('verify runs npm test by default and never installs anything', () => {
  const src = readFileSync(script, 'utf8');
  assert.match(src, /npm test=npm test/);
  assert.doesNotMatch(src, /npm (ci|install|i)\b['" ]/);
});
