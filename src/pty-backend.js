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
