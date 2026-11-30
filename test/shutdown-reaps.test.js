import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const SERVER = fileURLToPath(new URL('../src/../src/server.js', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/interactive.mjs', import.meta.url));

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

/**
 * `#21`: a runtime that exits must not leave its PTY children behind.
 *
 * This is the reproduction reduced to a test: create a session, close stdin (the normal end of a
 * stdio runtime), and require the child to be gone. Before the fix in `shutdown()`, the kill was
 * issued but the process exited first — one `interactive.mjs` survived every run, and 228 had
 * accumulated on a developer machine, the oldest twelve days old.
 */
test('a runtime that exits leaves no PTY behind', async t => {
  if (process.platform !== 'win32') {
    t.skip('the leak was measured on Windows; process teardown differs elsewhere');
    return;
  }

  const runtime = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  t.after(() => { try { runtime.kill(); } catch { /* already gone */ } });

  let buffered = '';
  const created = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the runtime did not answer terminal.create')), 20000);
    runtime.stdout.setEncoding('utf8');
    runtime.stdout.on('data', chunk => {
      buffered += chunk;
      let newline;
      while ((newline = buffered.indexOf('\n')) !== -1) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        if (!line.trim()) continue;
        try {
          const message = JSON.parse(line);
          if (message.id === 1) { clearTimeout(timer); resolve(message); }
        } catch { /* not ours */ }
      }
    });
    runtime.stdin.write(`${JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'terminal.create',
      params: { command: process.execPath, args: [FIXTURE], cols: 80, rows: 24 },
    })}\n`);
    runtime.stdin.end();
  });

  assert.ok(created.result?.sessionId, `create failed: ${JSON.stringify(created.error)}`);
  const { pid } = created.result;

  // The echo shape: stdin closes immediately after the single request, possibly before the runtime
  // has finished answering it. That timing is what the leak reproduction used (#21).
  runtime.stdin.end();
  await new Promise(resolve => runtime.on('exit', resolve));

  let gone = false;
  // 20 x 100 ms, not 6 s: without the wait in shutdown() the child lingers for several seconds
  // before node-pty's console-list agent times out, so a generous poll cannot tell the fix
  // from its absence (#21).
  for (let attempt = 0; attempt < 20 && !gone; attempt += 1) {
    await sleep(100);
    gone = !alive(pid);
  }

  assert.ok(gone, `the PTY (pid ${pid}) outlived the runtime that owned it — this is the 228-process leak`);
});
