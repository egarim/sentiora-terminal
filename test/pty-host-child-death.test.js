import test from 'node:test';
import assert from 'node:assert/strict';

import { createChildBackend } from '../src/pty-host-child-client.js';

test('when the host process dies, the runtime is told rather than left waiting', async t => {
  // This is the whole point of 0009: a `3221225477` inside the host must surface as a dead session in
  // the runtime, not as a runtime that hangs.
  const backend = createChildBackend();
  t.after(() => { backend.terminate(); backend.dispose(); });

  const child = await backend.spawn(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    { name: 'xterm-256color', cols: 80, rows: 24 },
  );

  const exit = new Promise(resolve => child.onExit(resolve));
  backend.terminate();

  // No Promise.race: a pending timer outlives the test and node reports it as leaked async work.
  // A hang here is caught by the runner's own timeout instead.
  const result = await exit;
  assert.ok(result.exitCode !== undefined, 'a dead host must produce an exit for each session it owned');
  assert.equal(backend.alive, false, 'the runtime must know the host is gone');
  await assert.rejects(() => backend.spawn(process.execPath, ['-e', '1'], {}), /pty host is not running/);
});
