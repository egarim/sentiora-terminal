/**
 * Framing for the PTY host <-> runtime channel (`docs/decisions/0009`).
 *
 * A child process owns node-pty so that `3221225477` kills the host rather than the runtime. That
 * means a wire format between them, and this is it: a length-prefixed JSON frame, because a line
 * delimiter would be ambiguous the moment anything carries terminal bytes — which is all this
 * carries.
 *
 *   frame := <decimal byte length> "\\n" <UTF-8 JSON payload>
 *
 * Why not JSON per line: PTY output contains `\\n` constantly. Why not a fixed header: length is the
 * only field we need, and a decimal line is debuggable by eye.
 *
 * The decoder is incremental and must survive a frame split across chunks, several frames in one
 * chunk, and a declared length that never arrives — the three things a real pipe does.
 */

const MAX_FRAME_BYTES = 8 * 1024 * 1024; // a frame larger than this is a bug or an attack, not a keystroke

export function encodeFrame(message) {
  const payload = Buffer.from(JSON.stringify(message), 'utf8');
  if (payload.length > MAX_FRAME_BYTES) {
    throw new Error(`frame too large: ${payload.length} bytes`);
  }
  return Buffer.concat([Buffer.from(`${payload.length}\n`, 'ascii'), payload]);
}

/**
 * Feed chunks in, take messages out. Throws on a malformed frame rather than guessing: a desync in
 * this stream would attribute one session's bytes to another, which 0009 exists to prevent.
 */
export function createFrameDecoder({ maxFrameBytes = MAX_FRAME_BYTES } = {}) {
  let buffer = Buffer.alloc(0);

  return {
    push(chunk) {
      buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      const messages = [];

      for (;;) {
        const newline = buffer.indexOf(0x0a);
        if (newline === -1) break;

        const header = buffer.subarray(0, newline).toString('ascii');
        if (!/^\d+$/.test(header)) {
          throw new Error(`malformed frame header: ${JSON.stringify(header.slice(0, 40))}`);
        }

        const length = Number(header);
        if (length > maxFrameBytes) {
          throw new Error(`frame too large: ${length} bytes`);
        }
        if (buffer.length < newline + 1 + length) break; // the payload has not arrived yet

        const payload = buffer.subarray(newline + 1, newline + 1 + length);
        buffer = buffer.subarray(newline + 1 + length);
        messages.push(JSON.parse(payload.toString('utf8')));
      }

      return messages;
    },

    /** Bytes held but not yet a complete frame; used by tests and by a bounded-buffer guard. */
    get pending() {
      return buffer.length;
    },
  };
}

export { MAX_FRAME_BYTES };
