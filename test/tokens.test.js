// The token store is the reusable half of the remote transport (#4). These tests deliberately run
// without any socket: scoping, expiry, revocation and auditing are properties of the store, and
// testing them here means the transport layer has less to get wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCOPES, TokenStore } from '../src/tokens.js';

test('AUTH-02 a token carries exactly the scopes it was granted', () => {
  const store = new TokenStore();
  const granted = store.grant({ sessionId: 's1', scopes: ['observe'] });

  const verified = store.verify(granted.token);
  assert.deepEqual(verified.scopes, ['observe']);
  assert.equal(verified.sessionId, 's1');

  // An input token cannot be mistaken for an observe token: the scopes are the whole authority.
  const writer = store.grant({ sessionId: 's1', scopes: ['input'] });
  assert.deepEqual(store.verify(writer.token).scopes, ['input']);
  assert.notDeepEqual(store.verify(writer.token).scopes, store.verify(granted.token).scopes);
});

test('AUTH-02b an unknown scope is refused rather than dropped', () => {
  const store = new TokenStore();
  // Silently narrowing would hide a caller bug until the day it mattered.
  assert.throws(() => store.grant({ sessionId: 's1', scopes: ['observe', 'sudo'] }), /Unknown scope: sudo/);
  assert.throws(() => store.grant({ sessionId: 's1', scopes: [] }), /Invalid scopes/);
  assert.equal(store.size, 0, 'a refused grant leaves nothing behind');
  for (const scope of SCOPES) assert.doesNotThrow(() => store.grant({ sessionId: 's1', scopes: [scope] }));
});

test('AUTH-03 a token stops working when it expires', async () => {
  const store = new TokenStore({ ttlMs: 30 });
  const granted = store.grant({ sessionId: 's1', scopes: ['observe'], ttlMs: 30 });
  assert.ok(store.verify(granted.token), 'live before expiry');
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(store.verify(granted.token), null, 'dead after it');
  assert.equal(store.size, 0, 'and swept, not merely refused');
});

test('AUTH-03b a caller cannot ask for a lifetime beyond the ceiling', () => {
  const store = new TokenStore({ maxTtlMs: 1000 });
  const granted = store.grant({ sessionId: 's1', scopes: ['observe'], ttlMs: 60 * 60 * 1000 });
  assert.ok(granted.expiresAt - Date.now() <= 1000, 'clamped to the maximum');
});

test('AUTH-04 revocation by session kills every token for it, and nothing else', () => {
  const store = new TokenStore();
  const a = store.grant({ sessionId: 'a', scopes: ['observe'] });
  const b = store.grant({ sessionId: 'b', scopes: ['observe'] });
  assert.equal(store.revokeSession('a'), 1);
  assert.equal(store.verify(a.token), null);
  assert.ok(store.verify(b.token), 'another session is untouched');
  assert.equal(store.revokeAll(), 1);
  assert.equal(store.size, 0);
});

test('AUTH-06 the audit log names the token but never contains it', () => {
  const events = [];
  const store = new TokenStore({ audit: event => events.push(event) });
  const granted = store.grant({ sessionId: 's1', scopes: ['observe', 'input'] });
  store.noteUse(granted.tokenId, 's1', 'terminal.observe');
  assert.equal(store.verify(granted.token).sessionId, 's1');
  store.revokeSession('s1');

  assert.deepEqual(events.map(event => event.event), ['token.issue', 'token.use', 'token.revoke']);
  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes(granted.token), false, 'a token must never reach the audit log');
  assert.ok(serialized.includes(granted.tokenId), 'but its id does');
});

test('AUTH-06b a forged or truncated token verifies as nothing, without throwing', () => {
  const store = new TokenStore();
  const granted = store.grant({ sessionId: 's1', scopes: ['observe'] });
  const forged = granted.token.slice(0, -2) + (granted.token.endsWith('00') ? '11' : '00');
  assert.equal(store.verify(forged), null);
  assert.equal(store.verify(''), null);
  assert.equal(store.verify(null), null);
  assert.equal(store.verify(12345), null);
  assert.ok(store.verify(granted.token), 'the real one is unaffected');
});
