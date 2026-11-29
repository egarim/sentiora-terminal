// Authenticated local-socket transport (#4).
//
// This is the part of the remote design that opens a door, so it is deliberately the thinnest layer
// that can work: it authorizes a request and then hands the *same line* to the existing dispatcher.
// Nothing here re-implements dispatch, framing or session bookkeeping, which means the socket cannot
// drift from stdio's behaviour.
//
// The design's decision, restated where the code is: a **local** endpoint only (Unix socket or Windows
// named pipe). Confidentiality and peer authentication belong to the operator's tunnel, not to a
// hand-rolled TLS stack inside a terminal runtime.
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { existsSync, unlinkSync } from 'node:fs';

// Bounds that #90 F6 measured the absence of: a 64 MiB line without a newline grew RSS by 327 MiB,
// 400 unauthenticated connections were held open, and one observe token kept 10,000 waits in flight.
// These are deliberately generous for a legitimate client and finite for everything else.
const MAX_LINE_BYTES = 1 << 20;      // 1 MiB: a JSON-RPC request line, not a file upload
const MAX_CONNECTIONS = 64;          // one host, one operator, a handful of clients
const MAX_INFLIGHT = 64;             // per connection; a pipeline deeper than this is a loop
// Overridable so a test can exercise it in milliseconds rather than ten seconds.
// Bytes a connection may leave unacknowledged. Bytes, not requests: MAX_INFLIGHT x response size
// is unbounded without it (#109 measured +700 MiB from one paused reader; 0008).
const DEFAULT_MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
// Read per connection, not at module load: a test that lowers it via the environment must be
// honoured even though the module was imported by an earlier test in the same file.
const bufferedBudget = () => Number(process.env.SENTIORA_MAX_BUFFERED_BYTES ?? DEFAULT_MAX_BUFFERED_BYTES);
const HANDSHAKE_TIMEOUT_MS = Number(process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS ?? 10_000); // an
// unauthenticated connection may not hold a slot forever
const unauthorized = message => Object.assign(new Error(message), { code: -32001 });

/**
 * Starts the authenticated socket transport.
 *
 * @param {object} options
 * @param {string} options.path        Unix socket path, or a Windows pipe name.
 * @param {import('./tokens.js').TokenStore} options.tokens
 * @param {(line: string, respond: (payload: object) => Promise<boolean>) => Promise<void>} options.handleRequest
 * @param {(event: object) => void} [options.audit]
 */
export function startSocketServer({ path, tokens, handleRequest, audit = () => {} }) {
  // A stale socket file from a crashed process would make listen() fail with EADDRINUSE, and the
  // operator would reasonably conclude the port was taken.
  if (process.platform !== 'win32' && existsSync(path)) {
    try { unlinkSync(path); } catch { /* the listen below will report it */ }
  }

  const sockets = new Set();
  const handleConnection = socket => {
    if (sockets.size >= MAX_CONNECTIONS) {
      // Refused before the handshake: an unauthenticated connection is the cheapest thing to
      // create and the most expensive to keep.
      socket.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Too many connections' } }) + '\n');
      audit({ event: 'socket.rejected', reason: 'connection limit' });
      return;
    }
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => { /* a client that vanishes is not the host's problem */ });
    socket.setEncoding('utf8');

    let grant = null;
    let rawToken = null;
    // An unauthenticated connection is a slot; without a deadline, 64 of them lock the transport out
    // (#103). The clock starts at connect, not at the first byte.
    const handshakeTimer = setTimeout(() => {
      if (grant !== null) return;
      audit({ event: 'socket.rejected', reason: 'handshake timeout' });
      socket.destroy();
    }, HANDSHAKE_TIMEOUT_MS);
    socket.on('close', () => clearTimeout(handshakeTimer));
    // This connection's own request-id namespace (#95, finding 4): ids are client-chosen, so two
    // connections using the same number must not share an entry in the cancellation table.
    const scope = `sock-${randomUUID()}`;
    let inflight = 0;

    let buffer = '';
    let unacknowledged = 0; // bytes the client has not taken
    // Set once this connection has refused a line: further data must not be processed (#124, M2).
    let refusing = false;
    let paused = false;
    socket.on('drain', () => { unacknowledged = 0; if (paused) { paused = false; socket.resume(); } });
    const send = payload => {
      if (socket.destroyed) return false;
      try {
        // A client that stops reading must stop us producing. `write` returns false once the
        // kernel buffer is full; ignoring that grew RSS by 148 MiB for one paused reader (#103).
        const frame = `${JSON.stringify(payload)}\n`;
        if (!socket.write(frame)) {
          // The kernel has not taken it, so these bytes are ours until `drain` says otherwise.
          // Bytes, not UTF-16 code units: `frame.length` undercounts non-ASCII payloads by up to ~3x
          // (verifier, #92). The budget is on the wire, so it is measured on the wire.
          unacknowledged += Buffer.byteLength(frame, 'utf8');
          if (unacknowledged > bufferedBudget()) {
            audit({ event: 'socket.rejected', reason: 'not reading', bytes: unacknowledged });
            socket.destroy();
            return false;
          }
          if (!paused) {
            paused = true;
            socket.pause();
          }
        } else {
          unacknowledged = 0;
        }
        return true;
      } catch { return false; }
    };

    socket.on('data', chunk => {
      if (refusing) return;
      buffer += chunk;
      if (buffer.length > MAX_LINE_BYTES) {
        refusing = true;
        send({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Request line too long' } });
        audit({ event: 'socket.rejected', reason: 'line too long', bytes: buffer.length });
        buffer = '';
        // Flush the refusal before closing. `destroy()` discards queued writes, so on macOS the
        // client saw only "connection closed" and never learned why (#92, macos-latest).
        socket.end(() => socket.destroy());
        return;
      }
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        inflight += 1;
        void handleLine(line)
          .catch(() => send({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Internal error' } }))
          .finally(() => { inflight -= 1; });
      }
    });

    const handleLine = async line => {
      let request;
      try { request = JSON.parse(line); } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Invalid request' } });
        audit({ event: 'socket.rejected', reason: 'invalid json' });
        return;
      }

      // ---- handshake -------------------------------------------------------------------------
      if (grant === null) {
        const token = request?.params?.token;
        const verified = tokens.verify(token);
        if (!verified) {
          // One answer, then the door closes: an unauthenticated connection has nothing to retry
          // with, and leaving it open would be a slot an attacker can hold.
          send({ jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32001, message: 'Unauthorized' } });
          audit({ event: 'socket.rejected', reason: 'unknown token' });
          socket.end();
          return;
        }
        grant = verified;
        rawToken = token;
        tokens.noteUse(grant.id, grant.sessionId, 'initialize');
        audit({ event: 'socket.accepted', tokenId: grant.id, sessionId: grant.sessionId, scopes: grant.scopes });
        send({
          jsonrpc: '2.0',
          id: request?.id ?? null,
          // Same shape as the stdio initialize, so a client speaks one protocol over either
          // transport -- plus what this connection is allowed to do.
          result: {
            protocolVersion: 1,
            platform: process.platform,
            arch: process.arch,
            auth: { sessionId: grant.sessionId, scopes: grant.scopes, expiresAt: grant.expiresAt },
          },
        });
        return;
      }

      // ---- authorized requests ---------------------------------------------------------------
      if (inflight > MAX_INFLIGHT) {
        // A pipeline this deep is a loop or an attack, not a client waiting for answers.
        send({ jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32001, message: 'Too many in-flight requests' } });
        audit({ event: 'socket.rejected', reason: 'in-flight limit' });
        return;
      }
      // Re-verified per request, not just at the handshake: a token revoked while a connection is
      // open (close, takeover, handover, explicit revoke) must stop working immediately. Checking
      // only at connect time would leave every live socket holding a capability the host believes
      // it revoked.
      const still = tokens.verify(rawToken);
      if (!still) {
        send({ jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32001, message: 'Unauthorized' } });
        audit({ event: 'socket.revoked', tokenId: grant.id, sessionId: grant.sessionId });
        socket.end();
        return;
      }
      grant = still;
      const method = request?.method;
      if (typeof method !== 'string') {
        send({ jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32000, message: 'Invalid request' } });
        return;
      }
      // Cancellation is refused over the socket. `pendingRequests` is a single global map keyed by a
      // client-chosen id, so a socket token could cancel the parent's in-flight terminal.wait and
      // the bridge would read that as a lost backend (#90, probe 7b). Narrowing is safe; namespacing
      // ids per connection is the follow-up.
      if (method === '$/cancelRequest') {
        send({
          jsonrpc: '2.0',
          id: request?.id ?? null,
          error: { code: -32001, message: 'Cancellation is not available over the socket transport' },
        });
        tokens.noteUse(grant.id, grant.sessionId, method, 'refused');
        return;
      }

      // Authorization happens in dispatch (#92): the token travels with the request as its
      // authority, and the dispatcher is the one place that knows what each method needs. Keeping a
      // second table here is what made every non-observe scope inert -- the transport said yes and
      // the dispatcher then asked for a different credential.
      // Recorded after the request, with the outcome it actually had. Logging "ok" before dispatch
      // meant a refused write was audited as a success (#90, finding 3).
      let outcome = 'ok';
      await handleRequest(line, async payload => {
        // `terminal.list` would otherwise hand a scoped token every session's observation.
        if (payload?.result && method === 'terminal.list' && Array.isArray(payload.result)) {
          const only = payload.result.filter(entry => entry?.sessionId === grant.sessionId);
          return send({ ...payload, result: only });
        }
        if (payload?.error) outcome = 'error';
        return send(payload);
      }, grant, scope);
      tokens.noteUse(grant.id, grant.sessionId, method, outcome);
    };
  };
  const server = net.createServer(handleConnection);

  return {
    handleConnection,
    /** Resolves once listening; rejects with the OS error, which is what an operator needs to see. */
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(path, () => {
          server.removeListener('error', reject);
          resolve({ path });
        });
      });
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      await new Promise(resolve => server.close(() => resolve()));
      if (process.platform !== 'win32') { try { unlinkSync(path); } catch { /* already gone */ } }
    },
    get connections() { return sockets.size; },
  };
}

export { unauthorized };
