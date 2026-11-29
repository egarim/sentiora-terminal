import test from 'node:test';
import assert from 'node:assert/strict';

import { createPtyHost } from '../src/pty-host.js';

/**
 * The host is the seam `0009` replaces with a child process. A seam that cannot be substituted is a
 * convention, and this project has already shipped one of those (#143: a guard in no npm script).
 * These tests drive the host with a fake backend, so "the runtime goes through the host" is a fact
 * about the host rather than a comment above it.
 */
function fakeBackend() {
  const calls = [];
  return {
    calls,
    spawn(file, args, options) {
      calls.push({ file, args, options });
      return { pid: 4242, file, args };
    },
  };
}

test('the host delegates spawn to its backend and counts it', () => {
  const backend = fakeBackend();
  const host = createPtyHost({ backend });

  const child = host.spawn('cmd.exe', ['/c', 'echo hi'], { cols: 80, rows: 24 });

  assert.equal(host.spawned, 1, 'the host must count what it spawned');
  assert.equal(backend.calls.length, 1, 'the host must delegate rather than create a PTY itself');
  assert.deepEqual(backend.calls[0].args, ['/c', 'echo hi']);
  assert.equal(child.pid, 4242, 'the host must return the backend child unchanged');
});

test('the span of the host is exactly its backend', () => {
  const backend = fakeBackend();
  const host = createPtyHost({ backend });
  host.spawn('a', [], {});
  host.spawn('b', [], {});
  assert.equal(host.spawned, 2);
  assert.deepEqual(backend.calls.map(call => call.file), ['a', 'b'], 'no call may bypass the backend');
});
