/**
 * The PTY host seam (`docs/decisions/0006` item 1, `docs/decisions/0009`).
 *
 * Today this is a pass-through: `spawn` calls the backend and remembers that it did. That is
 * deliberate, and it is the same shape as `src/pty-backend.js` one level up — the point is that
 * **every** PTY in the runtime is created through one function, so moving the host into a child
 * process (`0009`) changes this file rather than every call site.
 *
 * What a real host will add here, and nothing else in `src/` may assume otherwise:
 *   - a process boundary around the native layer, so a `3221225477` kills the host, not the runtime;
 *   - reporting the sessions it owned when it dies, so the runtime can mark them `failed`;
 *   - restart on demand.
 *
 * Nothing here may leak into the wire protocol: the JSON-RPC surface is unchanged by containment.
 */
import * as pty from './pty-backend.js';

export function createPtyHost() {
  let spawned = 0;

  return {
    /** The only way a PTY is created in this runtime. */
    spawn(file, args, options) {
      spawned += 1;
      return pty.spawn(file, args, options);
    },

    /** How many PTYs this host has created; used by tests and by the containment accounting. */
    get spawned() {
      return spawned;
    },
  };
}
