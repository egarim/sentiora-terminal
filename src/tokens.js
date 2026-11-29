// Scoped authority for callers that are not the session's owner (#4, remote transport).
//
// Today the owner token is the session's whole authority: whoever holds it can type, resize, close and
// read the recording. A remote or third-party caller must not get that, so this store issues narrower
// tokens: one session, a named set of scopes, an expiry, and a revocation path.
//
// Two properties are deliberate:
//   * only a hash is kept, so a token that leaks out of this module's memory cannot be recovered from
//     a dump of it -- the same reason a password store keeps hashes;
//   * every issue, use, revocation and expiry is audited with a token *id*, never the token.
import { createHash, randomBytes } from 'node:crypto';

/** What a token may do. Anything not named here is refused rather than ignored. */
export const SCOPES = Object.freeze(['observe', 'input', 'mailbox', 'record', 'admin']);

const DEFAULT_TTL_MS = 15 * 60 * 1000;
const MAX_TTL_MS = 8 * 60 * 60 * 1000;

const hashOf = token => createHash('sha256').update(String(token)).digest('hex');

export class TokenStore {
  #byHash = new Map();
  #audit;
  #onRevoke;
  #ttlMs;
  #maxTtlMs;
  #counter = 0;

  constructor({ audit = () => {}, onRevoke = () => {}, ttlMs = DEFAULT_TTL_MS, maxTtlMs = MAX_TTL_MS } = {}) {
    this.#audit = audit;
    // Called whenever a grant stops being valid, so a request that is already blocked on it can
    // stop waiting (#90, finding 7). A revocation that only affects the next request leaves the
    // current one running for as long as it takes.
    this.#onRevoke = onRevoke;
    this.#ttlMs = ttlMs;
    this.#maxTtlMs = maxTtlMs;
  }

  /**
   * Issues a token for one session. `scopes` must be a non-empty subset of SCOPES; an unknown scope is
   * an error rather than being dropped, because a caller that asks for something it cannot have has a
   * bug, and silently narrowing it hides the bug until it matters.
   */
  grant({ sessionId, scopes, ttlMs = this.#ttlMs, label = null } = {}) {
    if (typeof sessionId !== 'string' || !sessionId) throw Error('Invalid session');
    if (!Array.isArray(scopes) || scopes.length === 0) throw Error('Invalid scopes');
    const unknown = scopes.filter(scope => !SCOPES.includes(scope));
    if (unknown.length) throw Error(`Unknown scope: ${unknown.join(', ')}`);
    const lifetime = Math.min(Math.max(Number(ttlMs) || this.#ttlMs, 1), this.#maxTtlMs);

    const token = randomBytes(32).toString('hex');
    const id = `tok-${(++this.#counter).toString(36)}`;
    const expiresAt = Date.now() + lifetime;
    // A label names the delegate for attribution; it is a description, never a secret, and bounded.
    const safeLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 64) : null;
    this.#byHash.set(hashOf(token), { id, sessionId, scopes: [...new Set(scopes)], expiresAt, label: safeLabel });
    this.#audit({ event: 'token.issue', tokenId: id, sessionId, scopes: [...new Set(scopes)], expiresAt });
    return { token, tokenId: id, sessionId, scopes: [...new Set(scopes)], expiresAt, label: safeLabel };
  }

  /** The grant for a live token, or null. Expiry is applied here, not by the caller. */
  verify(token) {
    if (typeof token !== 'string' || token.length === 0) return null;
    const key = hashOf(token);
    const entry = this.#byHash.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.#byHash.delete(key);
      this.#audit({ event: 'token.expire', tokenId: entry.id, sessionId: entry.sessionId });
      this.#onRevoke(entry);
      return null;
    }
    return { ...entry, scopes: [...entry.scopes] };
  }

  /** Records an event that is not a token operation -- a rotation, for instance (#90, finding 3). */
  record(event) { this.#audit(event); }

  /** Records that a verified token was used for something. Called by the transport, not by verify. */
  noteUse(tokenId, sessionId, method, outcome = 'ok') {
    this.#audit({ event: 'token.use', tokenId, sessionId, method, outcome });
  }

  revoke(token) {
    const key = hashOf(token);
    const entry = this.#byHash.get(key);
    if (!entry) throw Error('Unknown token');
    this.#byHash.delete(key);
    this.#audit({ event: 'token.revoke', tokenId: entry.id, sessionId: entry.sessionId });
    this.#onRevoke(entry);
    return true;
  }

  /** Every token for a session: what close, takeover and handover must call. */
  revokeSession(sessionId) {
    let revoked = 0;
    for (const [key, entry] of this.#byHash) {
      if (entry.sessionId !== sessionId) continue;
      this.#byHash.delete(key);
      this.#audit({ event: 'token.revoke', tokenId: entry.id, sessionId, reason: 'session' });
      this.#onRevoke(entry);
      revoked += 1;
    }
    return revoked;
  }

  revokeAll(reason = 'shutdown') {
    let revoked = 0;
    for (const [key, entry] of this.#byHash) {
      this.#byHash.delete(key);
      this.#audit({ event: 'token.revoke', tokenId: entry.id, sessionId: entry.sessionId, reason });
      this.#onRevoke(entry);
      revoked += 1;
    }
    return revoked;
  }

  /** Live tokens, for tests and diagnostics. Never includes a token value. */
  describe() {
    return [...this.#byHash.values()].map(entry => ({ ...entry, scopes: [...entry.scopes] }));
  }

  get size() { return this.#byHash.size; }
}
