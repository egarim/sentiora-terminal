import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { ptyPatched } from '../src/pty-backend.js';

const AGENT = fileURLToPath(new URL('../node_modules/node-pty/lib/conpty_console_list_agent.js', import.meta.url));

/**
 * `#163`: npm blocks install scripts in common configurations, so a package can install with node-pty
 * unpatched and nothing says so. `initialize` now reports `ptyPatched`, and this pins it to the file.
 *
 * The assertion is deliberately not `assert.equal(ptyPatched, true)`: on a machine where the patch ran
 * it is true, on one where install scripts were blocked it is false, and both are legitimate. What is
 * never legitimate is the flag disagreeing with the installed code.
 */
test('ptyPatched reports what is actually installed', () => {
  const expected = existsSync(AGENT) && readFileSync(AGENT, 'utf8').includes('_consoleListExitGuard');
  assert.equal(ptyPatched, expected, `ptyPatched should be ${expected} for the installed node-pty`);
});

test('ptyPatched is a boolean, so a caller can branch on it', () => {
  assert.equal(typeof ptyPatched, 'boolean');
});
