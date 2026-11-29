/**
 * The runtime side of the child-process host (`docs/decisions/0009`).
 *
 * Presents the same shape `createPtyHost` expects — `spawn(file, args, options)` returning a
 * node-pty-like handle — but the handle's methods are frames on a pipe to `pty-host-child.mjs`.
 *
 * `spawn` is asynchronous here, which is why the session-slot reservation landed first (#157): the
 * runtime had to be able to yield without letting two pipelined creates past the limit.
 */
import { spawn as spawnProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createFrameDecoder, encodeFrame } from './pty-host-protocol.js';

const CHILD_SCRIPT = fileURLToPath(new URL('./pty-host-child.mjs', import.meta.url));

export function createChildBackend({ script = CHILD_SCRIPT, spawnTimeoutMs = 15000 } = {}) {
  const proc = spawnProcess(process.execPath, [script], {
    stdio: ['pipe', 'pipe', 'inherit'],
    // The host uses this to notice that we are gone and reap its PTYs (#21).
    env: { ...process.env, SENTIORA_HOST_PARENT_PID: String(process.pid) },
  });
  const decoder = createFrameDecoder();
  const waiting = new Map(); // id -> { resolve, reject, timer }
  const handles = new Map(); // id -> { onData, onExit, pid }
  let nextId = 1;
  let dead = null;

  // A dead host makes the next write throw EPIPE; that must surface as our own error, not as an
  // unhandled 'error' event that takes the test process with it.
  proc.stdin.on('error', () => { /* reported through `dead` and the exit handler */ });
  proc.on('error', () => { /* spawn failure is reported by the first `frame` call */ });

  proc.on('exit', (code, signal) => {
    dead = { code, signal };
    for (const { reject } of waiting.values()) {
      reject(new Error(`pty host exited (${code ?? signal}) before answering`));
    }
    waiting.clear();
    for (const handle of handles.values()) {
      for (const cb of handle.onExit) cb({ exitCode: code ?? 1, signal: signal ?? null });
    }
    handles.clear();
  });

  proc.stdout.on('data', chunk => {
    let messages;
    try {
      messages = decoder.push(chunk);
    } catch {
      return; // a corrupt frame from our own child is fatal to it, not to us; the exit handler reports it
    }
    for (const message of messages) {
      if (message.ev === 'spawned') {
        const entry = waiting.get(message.id);
        if (entry) {
          clearTimeout(entry.timer);
          waiting.delete(message.id);
          const handle = handles.get(message.id);
          if (handle) handle.pid = message.pid;
          entry.resolve(message);
        }
      } else if (message.ev === 'data') {
        const handle = handles.get(message.id);
        if (handle) for (const cb of handle.onData) cb(message.data);
      } else if (message.ev === 'exit') {
        const handle = handles.get(message.id);
        handles.delete(message.id);
        if (handle) for (const cb of handle.onExit) cb({ exitCode: message.exitCode, signal: message.signal });
      } else if (message.ev === 'error') {
        const entry = waiting.get(message.id);
        if (entry) {
          clearTimeout(entry.timer);
          waiting.delete(message.id);
          entry.reject(new Error(message.message));
        }
      }
    }
  });

  const frame = message => {
    if (dead) throw new Error(`pty host is not running (${dead.code ?? dead.signal})`);
    proc.stdin.write(encodeFrame(message));
  };

  return {
    async spawn(file, args, options) {
      const id = nextId++;
      const state = { pid: undefined, onData: [], onExit: [] };
      handles.set(id, state);

      let timer;
      const answer = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`pty host did not answer spawn within ${spawnTimeoutMs} ms`));
        }, spawnTimeoutMs);
        waiting.set(id, { resolve, reject, timer });
      });

      try {
        frame({ op: 'spawn', id, file, args, options });
      } catch (error) {
        // The host is already gone. Without this the 15 s timer outlives the caller and keeps the
        // event loop alive — a test suite reports that as leaked async work.
        clearTimeout(timer);
        waiting.delete(id);
        handles.delete(id);
        throw error;
      }
      await answer;

      return {
        get pid() { return state.pid; },
        onData(cb) { state.onData.push(cb); },
        onExit(cb) { state.onExit.push(cb); },
        write(data) { frame({ op: 'write', id, data }); },
        resize(cols, rows) { frame({ op: 'resize', id, cols, rows }); },
        kill() { try { frame({ op: 'kill', id }); } catch { /* the host is gone; nothing to kill */ } },
      };
    },

    /** Closes stdin, which is how the child knows the runtime has gone and should reap its PTYs. */
    dispose() {
      try { proc.stdin.end(); } catch { /* already closed */ }
    },

    /** Kills the host process outright — what a native crash does. Tests use it to prove the runtime
     * learns about the death instead of waiting forever. */
    terminate() {
      try { proc.kill(); } catch { /* already gone */ }
    },

    get alive() { return dead === null; },
  };
}
