import test from 'node:test';
import assert from 'node:assert/strict';

import { createChildBackend } from '../src/pty-host-child-client.js';

/**
 * These tests drive the child-process host the way the runtime will: spawn a PTY, read its output,
 * see its exit. If this works, `0009`'s boundary is real — the PTY lives in another process.
 */

test('a PTY runs end to end through the child host', async t => {
  const backend = createChildBackend();
  t.after(() => { backend.terminate(); backend.dispose(); });

  const child = await backend.spawn(
    process.execPath,
    ['-e', "process.stdout.write('CHILD-HOST-OK')"],
    { name: 'xterm-256color', cols: 80, rows: 24 },
  );

  assert.equal(typeof child.pid, 'number', 'spawn must report the pid the child process created');

  let output = '';
  child.onData(data => { output += data; });
  const exit = await new Promise(resolve => child.onExit(resolve));

  assert.equal(exit.exitCode, 0);
  assert.match(output, /CHILD-HOST-OK/, `the child host must relay its output, saw ${JSON.stringify(output)}`);
});

test('input written through the host reaches the PTY', async t => {
  const backend = createChildBackend();
  t.after(() => { backend.terminate(); backend.dispose(); });

  // A PTY echoes what is written to it, so this proves the write op crosses the boundary.
  const child = await backend.spawn(
    process.execPath,
    ['-e', "process.stdin.setRawMode?.(true); process.stdin.resume(); process.stdin.on('data', d => process.stdout.write('ECHO:' + d))"],
    { name: 'xterm-256color', cols: 80, rows: 24 },
  );

  let output = '';
  child.onData(data => { output += data; });
  child.write('ping');

  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.match(output, /ECHO:.*ping/s, `input must reach the PTY, saw ${JSON.stringify(output)}`);
  child.kill();
});

test('the host reports an exit for a killed session', async t => {
  const backend = createChildBackend();
  t.after(() => { backend.terminate(); backend.dispose(); });

  const child = await backend.spawn(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    { name: 'xterm-256color', cols: 80, rows: 24 },
  );

  const exit = new Promise(resolve => child.onExit(resolve));
  child.kill();
  const result = await exit;
  assert.ok(result.exitCode !== undefined, 'an exit must be reported, with a code or a signal');
});
