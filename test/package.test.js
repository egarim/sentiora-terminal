import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * What ships is decided by `files` in package.json, and nothing else checks it.
 *
 * The failure mode this guards is silent: a file added to `src/` or `bin/` that the list does not
 * mention simply does not ship, and the first person to notice is a user whose install throws at
 * runtime. `npm pack --dry-run` is the only authority on the answer.
 */
const packFiles = () => {
  const result = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: ROOT, encoding: 'utf8', shell: true });
  if (result.status !== 0) {
    throw new Error(`npm pack --dry-run failed: ${result.stderr || result.stdout}`);
  }
  const [manifest] = JSON.parse(result.stdout);
  return manifest.files.map(entry => entry.path);
};

test('the package ships everything the runtime needs to start', () => {
  const files = packFiles();
  for (const required of ['bin/sentiora.mjs', 'src/server.js', 'src/pty-backend.js', 'src/pty-host.js', 'package.json']) {
    assert.ok(files.includes(required), `${required} must be in the tarball; packed: ${files.length} files`);
  }
});

test('the package ships the patch its postinstall runs', () => {
  // If this script is missing, `npm install` fails at postinstall for everyone.
  const files = packFiles();
  assert.ok(files.includes('scripts/patch-node-pty.mjs'), 'scripts/patch-node-pty.mjs is named by postinstall and must ship');
});

test('the package does not ship the tests, the desktop app or the docs tree', () => {
  const files = packFiles();
  // One document is shipped on purpose: `0010` is what a user reads when they ask why there is no
  // installer. Everything else under docs/ is repository material, not package material.
  const allowed = new Set(['docs/decisions/0010-releases-and-distribution.md']);
  const leaked = files.filter(path =>
    (path.startsWith('test/') || path.startsWith('apps/') || path.startsWith('docs/')) && !allowed.has(path));
  assert.deepEqual(leaked, [], `these should not be in the tarball: ${leaked.slice(0, 5).join(', ')}`);
});
