/**
 * The PTY backend seam (`docs/decisions/0006`, item 1).
 *
 * The runtime must not import `node-pty` directly, because the decision after 0006 is to move the
 * native layer behind a process boundary (`docs/decisions/0009`). This module is the only place that
 * names it, so that change has a single file to touch rather than a codebase.
 *
 * The surface is deliberately the whole of `node-pty` for now: a seam that exposes only what today's
 * callers use would move again the moment a caller needs something else, and the point of the seam is
 * to make the *next* change cheap, not this one clever.
 *
 * A future backend must provide at least:
 *   spawn(file, args, options) -> { pid, onData, onExit, write, resize, kill, ... }
 *
 * Nothing else in `src/` may import `node-pty`.
 */
export * from 'node-pty';

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Whether the installed node-pty carries this project's ConPTY patch.
 *
 * The patch is applied by `scripts/patch-node-pty.mjs`, which runs as a `postinstall` — and npm
 * blocks install scripts in common configurations, so a package can install with node-pty unpatched
 * and nothing says so (#163). Exposing the state is the difference between a silent degradation and
 * a fact a caller can act on.
 */
export const ptyPatched = (() => {
  try {
    const agent = fileURLToPath(new URL('../node_modules/node-pty/lib/conpty_console_list_agent.js', import.meta.url));
    return readFileSync(agent, 'utf8').includes('_consoleListExitGuard');
  } catch {
    return false; // no node-pty installed, or no agent file: nothing is patched
  }
})();
