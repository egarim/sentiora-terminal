import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIX_PERMISSIONS = fileURLToPath(new URL('../scripts/fix-native-permissions.mjs', import.meta.url));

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

test('the package ships and runs the native permission fix its postinstall needs', () => {
  // node-pty publishes the darwin spawn-helper at mode 644, so without this step every
  // PTY spawn on macOS fails with "posix_spawnp failed". Both halves are asserted: the
  // manifest names the script, and the script is in the tarball an install unpacks.
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(pkg.scripts.postinstall, /scripts\/fix-native-permissions\.mjs/,
    'postinstall must run scripts/fix-native-permissions.mjs');
  const files = packFiles();
  assert.ok(files.includes('scripts/fix-native-permissions.mjs'),
    'scripts/fix-native-permissions.mjs is named by postinstall and must ship');
});

test('the permission fix makes a staged spawn-helper executable', { skip: process.platform === 'win32' ? 'chmod execute bits are POSIX-only' : false }, t => {
  // Hermetic: copy the script next to a fake node-pty package so its `require('node-pty')`
  // resolves locally, then assert it chmods that package's prebuilt helper. This is the
  // behaviour `npm ci` relies on for the darwin helper without needing a real mac.
  const directory = mkdtempSync(join(tmpdir(), 'sentiora-perm-'));
  t.after(() => { try { rmSync(directory, { recursive: true, force: true }); } catch { /* gone */ } });
  const ptyRoot = join(directory, 'node_modules', 'node-pty');
  mkdirSync(join(ptyRoot, 'lib'), { recursive: true });
  mkdirSync(join(ptyRoot, 'prebuilds', 'darwin-arm64'), { recursive: true });
  writeFileSync(join(ptyRoot, 'package.json'), JSON.stringify({ name: 'node-pty', version: '0.0.0', main: 'lib/index.js' }));
  writeFileSync(join(ptyRoot, 'lib', 'index.js'), '');
  const helper = join(ptyRoot, 'prebuilds', 'darwin-arm64', 'spawn-helper');
  writeFileSync(helper, 'not really a binary');
  // Start without the execute bit so the test can only pass once the script has set it.
  chmodSync(helper, 0o644);
  const script = join(directory, 'fix-native-permissions.mjs');
  copyFileSync(FIX_PERMISSIONS, script);

  const result = spawnSync(process.execPath, [script], { cwd: directory, encoding: 'utf8' });
  assert.equal(result.status, 0, `the permission fix must exit 0: ${result.stderr || result.stdout}`);
  assert.ok((statSync(helper).mode & 0o111) !== 0, 'spawn-helper must be executable after the postinstall step');
});

test('the installed darwin spawn-helper is executable after npm ci', { skip: process.platform !== 'darwin' ? 'macOS only' : false }, () => {
  // The acceptance criterion is about the install, not only about the script in isolation:
  // resolve the node-pty that `npm ci` left behind and inspect the helper it will spawn.
  let dir = dirname(createRequire(import.meta.url).resolve('node-pty'));
  let packageRoot = null;
  for (let depth = 0; depth < 5; depth += 1) {
    try {
      if (statSync(join(dir, 'prebuilds')).isDirectory()) { packageRoot = dir; break; }
    } catch { /* keep walking */ }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  assert.ok(packageRoot, 'node-pty must be installed with its prebuilds directory');
  for (const platform of ['darwin-arm64', 'darwin-x64']) {
    const helper = join(packageRoot, 'prebuilds', platform, 'spawn-helper');
    let mode;
    try { mode = statSync(helper).mode; } catch { continue; }
    assert.ok((mode & 0o111) !== 0, `${helper} must be executable; postinstall did not run`);
  }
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

const runBin = args => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/sentiora.mjs', import.meta.url)), ...args], {
  encoding: 'utf8',
});

test('the shipped CLI answers --version with the package version', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const result = runBin(['--version']);
  assert.equal(result.status, 0, `--version must exit 0: ${result.stderr}`);
  assert.equal(result.stdout.trim(), pkg.version, '--version must print the version a user would report in a bug');
});

test('the shipped CLI answers --help without starting the runtime', () => {
  // A --help that hangs is indistinguishable from a broken install: the runtime would be waiting on
  // stdin. This is the check that the flag is handled before main() is called.
  const result = runBin(['--help']);
  assert.equal(result.status, 0, `--help must exit 0: ${result.stderr}`);
  assert.match(result.stdout, /sentiora-terminal/, 'help must name the thing');
  assert.match(result.stdout, /--socket/, 'help must mention the transport flag a user needs');
});
