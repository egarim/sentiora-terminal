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
  const files = (await readdir(SRC)).filter(name => name.endsWith('.js'));
  const offenders = [];
  for (const name of files) {
    if (name === 'pty-backend.js') continue;
    const source = await readFile(join(fileURLToPath(SRC), name), 'utf8');
    // Import statements only: several files legitimately *mention* node-pty in comments.
    if (/^\s*import\s[^\n]*from\s+['"]node-pty['"]/m.test(source)
        || /^\s*(?:const|let|var)\s+\w+\s*=\s*require\(\s*['"]node-pty['"]\s*\)/m.test(source)) {
      offenders.push(name);
    }
  }
  assert.deepEqual(offenders, [], `these modules bypass the PTY seam: ${offenders.join(', ')}`);
});

test('the seam exposes what a backend must provide', async () => {
  const backend = await import('../src/pty-backend.js');
  assert.equal(typeof backend.spawn, 'function', 'a backend must provide spawn(file, args, options)');
});
