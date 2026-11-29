import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = new URL('../src/', import.meta.url);

/**
 * The seam exists so the native PTY layer can move behind a process boundary (#21, 0009).
 * A second direct import would quietly defeat that, so it is a test rather than a convention.
 */
test('only src/pty-backend.js imports node-pty', async () => {
  // Recursive, and it catches dynamic import too: a guard that only sees static imports in one
  // directory is a guard that can be walked around (#143, found by the verifier).
  const walk = async dir => {
    const entries = await readdir(dir, { withFileTypes: true });
    const out = [];
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...await walk(full));
      else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out;
  };
  const root = fileURLToPath(SRC);
  const files = await walk(root);
  const offenders = [];
  for (const full of files) {
    if (full === join(root, 'pty-backend.js')) continue;
    const source = await readFile(full, 'utf8');
    // Import statements only: several files legitimately *mention* node-pty in comments.
    const staticImport = /^\s*import\s[^\n]*from\s+['"]node-pty['"]/m.test(source);
    const dynamicImport = /import\(\s*['"]node-pty['"]\s*\)/m.test(source);
    const required = /^\s*(?:const|let|var)\s+\w+\s*=\s*require\(\s*['"]node-pty['"]\s*\)/m.test(source);
    if (staticImport || dynamicImport || required) offenders.push(full.slice(root.length + 1));
  }
  assert.deepEqual(offenders, [], `these modules bypass the PTY seam: ${offenders.join(', ')}`);
});

test('the seam exposes what a backend must provide', async () => {
  const backend = await import('../src/pty-backend.js');
  assert.equal(typeof backend.spawn, 'function', 'a backend must provide spawn(file, args, options)');
});
