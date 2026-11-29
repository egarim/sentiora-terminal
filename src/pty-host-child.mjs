/**
 * The PTY host process (`docs/decisions/0009`).
 *
 * This is the process that owns node-pty. If the native layer dies, THIS dies — and the runtime,
 * which holds the sessions registry, the tokens and the JSON-RPC surface, survives to report it.
 *
 * Protocol: `src/pty-host-protocol.js` frames. Ops in, events out.
 *
 *   in : { op:'spawn', id, file, args, options }
 *        { op:'write', id, data }
 *        { op:'resize', id, cols, rows }
 *        { op:'kill', id }
 *   out: { ev:'spawned', id, pid }
 *        { ev:'data', id, data }
 *        { ev:'exit', id, exitCode, signal }
 *        { ev:'error', id, message }
 *
 * It knows nothing about sessions, scopes or ownership: those stay in the runtime, which is what
 * keeps the security boundary on the side that a crash cannot take down.
 */
import * as pty from './pty-backend.js';
import { createFrameDecoder, encodeFrame } from './pty-host-protocol.js';

const send = message => {
  try {
    process.stdout.write(encodeFrame(message));
  } catch (error) {
    // A parent that has gone away is not this process's problem to report.
    process.exit(0);
  }
};

const children = new Map();
const decoder = createFrameDecoder();

function handle(message) {
  switch (message?.op) {
    case 'spawn': {
      try {
        const child = pty.spawn(message.file, message.args ?? [], message.options ?? {});
        children.set(message.id, child);
        child.onData(data => send({ ev: 'data', id: message.id, data }));
        child.onExit(({ exitCode, signal }) => {
          children.delete(message.id);
          send({ ev: 'exit', id: message.id, exitCode, signal });
        });
        send({ ev: 'spawned', id: message.id, pid: child.pid });
      } catch (error) {
        send({ ev: 'error', id: message.id, message: String(error?.message ?? error) });
      }
      break;
    }
    case 'write': {
      const child = children.get(message.id);
      if (child) child.write(message.data);
      break;
    }
    case 'resize': {
      const child = children.get(message.id);
      if (child) child.resize(message.cols, message.rows);
      break;
    }
    case 'kill': {
      const child = children.get(message.id);
      if (child) {
        try { child.kill(); } catch { /* already gone */ }
      }
      break;
    }
    default:
      send({ ev: 'error', id: message?.id ?? null, message: `unknown op ${JSON.stringify(message?.op)}` });
  }
}

// A host whose runtime died abruptly (a crash, a killed test harness) would otherwise linger with its
// ConPTY children: on Windows a child does not die with its parent. Poll the parent pid and exit when
// it is gone — the orphan guard (#21).
const parentPid = Number(process.env.SENTIORA_HOST_PARENT_PID ?? 0);
if (parentPid > 0) {
  setInterval(() => {
    try {
      process.kill(parentPid, 0);
    } catch {
      for (const child of children.values()) {
        try { child.kill(); } catch { /* already gone */ }
      }
      process.exit(0);
    }
  }, 1000).unref?.();
}

process.stdin.on('data', chunk => {
  let messages;
  try {
    messages = decoder.push(chunk);
  } catch (error) {
    send({ ev: 'error', id: null, message: String(error?.message ?? error) });
    process.exit(1);
  }
  for (const message of messages) handle(message);
});

// A closed stdin means the runtime is gone: kill what we own rather than leaking ConPTY children.
process.stdin.on('end', () => {
  for (const child of children.values()) {
    try { child.kill(); } catch { /* already gone */ }
  }
  process.exit(0);
});
