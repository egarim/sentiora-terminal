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
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => { /* a client that vanishes is not the host's problem */ });
    socket.setEncoding('utf8');

    let grant = null;
    let rawToken = null;
    // This connection's own request-id namespace (#95, finding 4): ids are client-chosen, so two
    // connections using the same number must not share an entry in the cancellation table.
    const scope = `sock-${randomUUID()}`;

    let buffer = '';
    const send = payload => {
      if (socket.destroyed) return false;
      try { socket.write(`${JSON.stringify(payload)}\n`); return true; } catch { return false; }
    };

    socket.on('data', chunk => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        void handleLine(line).catch(() => send({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Internal error' } }));
      }
    });

    const handleLine = async line => {
      let request;
      try { request = JSON.parse(line); } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Invalid request' } });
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
  });

  return {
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
