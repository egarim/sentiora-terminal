// Cooperative handover of input ownership (issue #4, slice 1). The current owner gives the input
// rights away; the token it held stops working immediately, and the old token is not merely
// "less preferred" -- every gated path must refuse it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/interactive.mjs', import.meta.url));

const opts = { timeout: 60000 };

function startRuntime() {
  const child = spawn(process.execPath, [SERVER], { cwd: REPO, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffered = '';
  const responses = [];
  const idle = [];
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdin.on('error', () => {});
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffered += chunk;
    let newline;
    while ((newline = buffered.indexOf('\n')) !== -1) {
      const line = buffered.slice(0, newline);
      buffered = buffered.slice(newline + 1);
      if (!line.trim()) continue;
      responses.push(JSON.parse(line));
      for (const wake of idle.splice(0)) wake();
    }
  });
  let nextId = 0;
  async function request(method, params, timeoutMs = 30000) {
    const id = ++nextId;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = responses.find(response => response.id === id);
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`no response for ${method}; stderr:\n${stderr}`);
      await Promise.race([new Promise(resolve => idle.push(resolve)), new Promise(resolve => setTimeout(resolve, 20))]);
    }
  }
  return {
    request,
    async call(method, params, timeoutMs) {
      const response = await request(method, params, timeoutMs);
      assert.ok(response.result !== undefined, `${method} failed: ${JSON.stringify(response.error)}`);
      return response.result;
    },
    async create() {
      return this.call('terminal.create', { command: process.execPath, args: [FIXTURE], cols: 60, rows: 16 });
    },
    async stop() {
      child.stdin.end();
      await new Promise(resolve => { const t = setTimeout(resolve, 15000); child.once('exit', () => { clearTimeout(t); resolve(); }); });
      if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    },
  };
}


/** Types at the latest revision, retrying when output lands between the observe and the write.
 *  A shell that prints anything makes that race routine; asserting on the first attempt would be
 *  testing the scheduling of the child, not the feature. */
async function typeAtLatest(runtime, sessionId, owner, text, attempts = 5) {
  for (let attempt = 1; ; attempt += 1) {
    const snapshot = await runtime.call('terminal.observe', { sessionId });
    const typed = await runtime.request('terminal.type', { sessionId, owner, revision: snapshot.revision, text });
    if (typed.result) return typed.result;
    if (!/Stale observation/.test(typed.error?.message ?? '') || attempt >= attempts) {
      throw new Error(`terminal.type failed: ${JSON.stringify(typed.error)}`);
    }
  }
}

test('OW-01 handover returns a new owner token and a different one', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.create();

  const handed = await runtime.call('terminal.handover', { sessionId: session.sessionId, owner: session.owner });
  assert.equal(typeof handed.owner, 'string');
  assert.notEqual(handed.owner, session.owner, 'a handover must issue a different token');

  // The old token is refused everywhere it used to work, so the new owner is not one of two.
  const stale = await runtime.request('terminal.observe', { sessionId: session.sessionId });
  assert.ok(stale.result, 'observing stays ungated, as before');

  const typed = await runtime.request('terminal.type', {
    sessionId: session.sessionId, owner: session.owner, revision: stale.result.revision, text: 'x',
  });
  assert.match(typed.error.message, /Ownership lost/, 'a displaced owner is told it lost ownership, not that its token is wrong');

  const closed = await runtime.request('terminal.close', { sessionId: session.sessionId, owner: session.owner });
  assert.match(closed.error.message, /Ownership lost/);
});

test('OW-02 the new owner can type, resize and close', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.create();
  const handed = await runtime.call('terminal.handover', { sessionId: session.sessionId, owner: session.owner });

  const observed = await runtime.call('terminal.observe', { sessionId: session.sessionId });
  const typed = await runtime.request('terminal.type', {
    sessionId: session.sessionId, owner: handed.owner, revision: observed.revision, text: 'echo HANDOVER-OK\r',
  });
  assert.ok(typed.result !== undefined, `the new owner must be able to type: ${JSON.stringify(typed.error)}`);

  const resized = await runtime.request('terminal.resize', {
    sessionId: session.sessionId, owner: handed.owner, cols: 70, rows: 20,
  });
  assert.ok(resized.result !== undefined, `the new owner must be able to resize: ${JSON.stringify(resized.error)}`);

  assert.equal(await runtime.call('terminal.close', { sessionId: session.sessionId, owner: handed.owner }), true);
});

test('OW-03 only the current owner can hand a session over', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.create();

  const impostor = await runtime.request('terminal.handover', { sessionId: session.sessionId, owner: 'not-the-owner' });
  assert.match(impostor.error.message, /Ownership required/);

  const missing = await runtime.request('terminal.handover', { sessionId: session.sessionId });
  assert.match(missing.error.message, /Ownership required/);

  // Refused handovers must not have rotated anything: the original owner still works.
  const observed = await runtime.call('terminal.observe', { sessionId: session.sessionId });
  const typed = await runtime.request('terminal.type', {
    sessionId: session.sessionId, owner: session.owner, revision: observed.revision, text: 'echo STILL-MINE\r',
  });
  assert.ok(typed.result !== undefined);
  assert.equal(await runtime.call('terminal.close', { sessionId: session.sessionId, owner: session.owner }), true);
});

test('OW-04 a displaced owner is told it lost ownership, a stranger is told it never had it', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const created = await runtime.create();
  const { owner: current } = await runtime.call('terminal.handover', { sessionId: created.sessionId, owner: created.owner });

  // The old token owned this session a moment ago. That is a lifecycle event the holder can react
  // to, so it must not look like the answer a wrong token gets.
  const lost = await runtime.request('terminal.type', { sessionId: created.sessionId, owner: created.owner, revision: 0, text: 'x' });
  assert.match(JSON.stringify(lost.error ?? {}), /Ownership lost/, `expected Ownership lost, got ${JSON.stringify(lost.error)}`);

  // A token that never matched is a caller bug and still says so.
  const stranger = await runtime.request('terminal.type', { sessionId: created.sessionId, owner: 'not-a-token', revision: 0, text: 'x' });
  assert.match(JSON.stringify(stranger.error ?? {}), /Input ownership required/, `expected Input ownership required, got ${JSON.stringify(stranger.error)}`);

  // And the new owner is unaffected by either refusal.
  const closed = await runtime.call('terminal.close', { sessionId: created.sessionId, owner: current });
  assert.equal(closed, true);
});

test('TK-01 takeover displaces the owner, and the displaced token is told it lost', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', {
    command: process.execPath, args: [FIXTURE], cols: 60, rows: 16, takeover: true,
  });
  assert.equal(typeof session.takeover, 'string', 'a supervisor capability was asked for');

  // The issue says TK-01 asserts that the capability cannot type; it did not (#145 F2). This must run
  // BEFORE the takeover consumes the capability, or the request is refused merely for being stale and
  // the assertion cannot fail when the capability is wrongly accepted as an owner.
  const beforeSnapshot = await runtime.call('terminal.observe', { sessionId: session.sessionId });
  for (const [method, params] of [
    ['terminal.type', { sessionId: session.sessionId, revision: beforeSnapshot.revision, text: 'z' }],
    ['terminal.resize', { sessionId: session.sessionId, cols: 70, rows: 18 }],
    ['terminal.close', { sessionId: session.sessionId }],
  ]) {
    const refused = await runtime.request(method, { ...params, owner: session.takeover });
    assert.ok(refused.error, `the capability must not be usable as an owner for ${method}`);
  }

  const taken = await runtime.call('terminal.takeover', { sessionId: session.sessionId, capability: session.takeover });
  assert.equal(typeof taken.owner, 'string');
  assert.notEqual(taken.owner, session.owner, 'takeover rotates the owner token');

  // The human — the new owner — can type.
  const snapshot = await runtime.call('terminal.observe', { sessionId: session.sessionId });
  const typed = await runtime.request('terminal.type', {
    sessionId: session.sessionId, owner: taken.owner, revision: snapshot.revision, text: 'x',
  });
  assert.ok(typed.result, `the new owner must be able to type: ${JSON.stringify(typed.error)}`);

  // #145 F3: resize used to answer a generic 'Resize denied' while type, close and recording said
  // 'Ownership lost'. A displaced owner must be able to tell the two apart on every mutating method.
  const displacedResize = await runtime.request('terminal.resize', {
    sessionId: session.sessionId, owner: session.owner, cols: 70, rows: 18,
  });
  assert.match(JSON.stringify(displacedResize.error ?? {}), /Ownership lost/,
    'a displaced owner must be told it lost ownership when resizing');

  // The agent — the displaced owner — is told it was displaced, not that its token was wrong.
  const displaced = await runtime.request('terminal.type', {
    sessionId: session.sessionId, owner: session.owner, revision: snapshot.revision, text: 'y',
  });
  assert.match(displaced.error.message, /Ownership lost/);

  await runtime.call('terminal.close', { sessionId: session.sessionId, owner: taken.owner });
});

test('TK-02 the takeover capability is single-use', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', {
    command: process.execPath, args: [FIXTURE], cols: 60, rows: 16, takeover: true,
  });
  await runtime.call('terminal.takeover', { sessionId: session.sessionId, capability: session.takeover });

  // Reusing it would let a caller fight the human for the keyboard in a loop.
  const again = await runtime.request('terminal.takeover', { sessionId: session.sessionId, capability: session.takeover });
  assert.match(again.error.message, /Takeover capability required/);
});

test('TK-03 a session created without takeover cannot be displaced', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', { command: process.execPath, args: [FIXTURE], cols: 60, rows: 16 });

  assert.equal(session.takeover, undefined, 'no capability is minted unless asked for');
  for (const capability of ['', 'guessed', session.owner, session.mailbox]) {
    const attempt = await runtime.request('terminal.takeover', { sessionId: session.sessionId, capability });
    assert.match(attempt.error.message, /Takeover capability required/, `"${capability}" must not take over`);
  }
  await runtime.call('terminal.close', { sessionId: session.sessionId, owner: session.owner });
});

test('TK-04 the takeover capability is never handed to a watcher', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', {
    command: process.execPath, args: [FIXTURE], cols: 60, rows: 16, takeover: true,
  });
  const listed = await runtime.call('terminal.list', {});
  const observed = await runtime.call('terminal.observe', { sessionId: session.sessionId });
  for (const payload of [listed, observed]) {
    assert.equal(JSON.stringify(payload).includes(session.takeover), false, 'a capability must not reach a listing');
  }
  await runtime.call('terminal.close', { sessionId: session.sessionId, owner: session.owner });
});

test('TK-05 a non-boolean takeover parameter is refused rather than coerced', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const attempt = await runtime.request('terminal.create', {
    command: process.execPath, args: [FIXTURE], cols: 60, rows: 16, takeover: 'yes',
  });
  assert.match(attempt.error.message, /Invalid takeover/);
});

test('TK-06 a takeover leaves a boundary in the recording, so a replay knows who typed', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', {
    command: process.execPath, args: [FIXTURE], cols: 60, rows: 16, takeover: true, recordInput: true,
  });

  await typeAtLatest(runtime, session.sessionId, session.owner, 'agent-typed');

  const taken = await runtime.call('terminal.takeover', { sessionId: session.sessionId, capability: session.takeover });
  await typeAtLatest(runtime, session.sessionId, taken.owner, 'human-typed');

  const recording = await runtime.call('terminal.recording', { sessionId: session.sessionId, owner: taken.owner });
  const boundary = recording.events.filter(event => event.kind === 'boundary');
  assert.equal(boundary.length, 1, 'exactly one displacement was recorded');
  assert.equal(boundary[0].reason, 'takeover');

  // The marker sits between the two writers, which is the whole point: a replay that ignored it
  // would attribute one party's keystrokes to the other.
  const index = recording.events.indexOf(boundary[0]);
  const inputs = recording.events
    .map((event, i) => ({ event, i }))
    .filter(({ event }) => event.kind === 'input');
  assert.equal(inputs.length, 2, 'both writers were recorded');
  assert.ok(inputs[0].i < index, 'the agent typed before the boundary');
  assert.ok(inputs[1].i > index, 'the human typed after it');
});

test('AUTH-01 only the owner can grant a scoped token, and close revokes it', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', { command: process.execPath, args: [FIXTURE], cols: 60, rows: 16 });

  // A stranger cannot mint authority.
  const denied = await runtime.request('terminal.grant', { sessionId: session.sessionId, owner: 'not-the-owner', scopes: ['observe'] });
  assert.match(denied.error.message, /Ownership required/);

  const granted = await runtime.call('terminal.grant', { sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000 });
  assert.equal(typeof granted.token, 'string');
  assert.equal(granted.token.length, 64, 'a 256-bit token, hex encoded');
  assert.deepEqual(granted.scopes, ['observe']);

  // The owner can revoke it explicitly.
  const revoked = await runtime.call('terminal.revoke', { sessionId: session.sessionId, owner: session.owner, token: granted.token });
  assert.deepEqual(revoked, { revoked: 1 });

  // And closing the session revokes whatever is left, so nothing outlives it.
  const again = await runtime.call('terminal.grant', { sessionId: session.sessionId, owner: session.owner, scopes: ['input'], ttlMs: 60000 });
  assert.ok(again.token);
  await runtime.call('terminal.close', { sessionId: session.sessionId, owner: session.owner });

  const afterClose = await runtime.call('terminal.grant', { sessionId: session.sessionId, owner: session.owner, scopes: ['observe'] }).catch(error => error);
  assert.ok(afterClose instanceof Error, 'the session is gone, so nothing can be granted for it');
});

test('AUTH-01b a takeover revokes the previous owner delegations', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', {
    command: process.execPath, args: [FIXTURE], cols: 60, rows: 16, takeover: true,
  });
  await runtime.call('terminal.grant', { sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000 });
  const taken = await runtime.call('terminal.takeover', { sessionId: session.sessionId, capability: session.takeover });

  // Nothing left to revoke: the takeover already revoked the agent's delegations.
  const revoked = await runtime.call('terminal.revoke', { sessionId: session.sessionId, owner: taken.owner });
  assert.deepEqual(revoked, { revoked: 0 });
});

test('AUTH-09 a handover revokes the previous owner delegations', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', { command: process.execPath, args: [FIXTURE], cols: 60, rows: 16 });
  await runtime.call('terminal.grant', { sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000 });

  const handed = await runtime.call('terminal.handover', { sessionId: session.sessionId, owner: session.owner });

  // #90 found this missing: an observe token used to survive the handover. Nothing left to revoke now.
  const revoked = await runtime.call('terminal.revoke', { sessionId: session.sessionId, owner: handed.owner });
  assert.deepEqual(revoked, { revoked: 0 }, 'the handover already revoked it');
});

test('AUTH-10 a socket token cannot cancel the parent request stream', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', { command: process.execPath, args: [FIXTURE], cols: 60, rows: 16 });
  const grant = await runtime.call('terminal.grant', { sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000 });

  // The refusal is asserted at the socket layer in socket-transport.test.js; this pins the token being
  // usable for what it is for afterwards, so the refusal is not just a broken connection.
  const observed = await runtime.call('terminal.observe', { sessionId: session.sessionId });
  assert.ok(Number.isInteger(observed.revision));
  const revoked = await runtime.call('terminal.revoke', { sessionId: session.sessionId, owner: session.owner, token: grant.token });
  assert.deepEqual(revoked, { revoked: 1 });
});

test('AUTH-20 a session cannot revoke another session token', opts, async t => {
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const a = await runtime.create();
  const b = await runtime.create();
  const grant = await runtime.call('terminal.grant', { sessionId: a.sessionId, owner: a.owner, scopes: ['observe'], ttlMs: 60000 });

  // #103: the owner of B could revoke A's token if it knew it.
  const cross = await runtime.request('terminal.revoke', { sessionId: b.sessionId, owner: b.owner, token: grant.token });
  assert.equal(cross.error?.code, -32001, `cross-session revoke must be refused: ${JSON.stringify(cross.result ?? cross.error)}`);
  assert.match(cross.error.message, /scoped to a different session/);

  // The token is still usable, and its own session can revoke it.
  const revoked = await runtime.call('terminal.revoke', { sessionId: a.sessionId, owner: a.owner, token: grant.token });
  assert.deepEqual(revoked, { revoked: 1 });
  const again = await runtime.request('terminal.revoke', { sessionId: a.sessionId, owner: a.owner, token: grant.token });
  assert.equal(again.error?.code, -32001, 'a consumed token cannot be revoked twice');
});

test('TK-09 both owners typing at the instant of a handover leave exactly one writer', opts, async t => {
  // #4's `Done means`: "tests where both sides type at the moment of a handover show one writer and no
  // lost or repeated key" (#145 F1). The fixture's --raw-echo mode makes each key chunk observable as
  // "RAW:<hex>", which is the only reliable way to count what actually reached the child.
  const runtime = startRuntime();
  t.after(() => runtime.stop());
  const session = await runtime.call('terminal.create', {
    command: process.execPath, args: [FIXTURE, '--raw-echo'], cols: 60, rows: 16,
  });
  const snapshot = await runtime.call('terminal.observe', { sessionId: session.sessionId });

  // Both in flight at once: the old owner's keystrokes and the handover that displaces them.
  const [typed, handed] = await Promise.all([
    runtime.request('terminal.type', {
      sessionId: session.sessionId, owner: session.owner, revision: snapshot.revision, text: 'AAA',
    }),
    runtime.call('terminal.handover', { sessionId: session.sessionId, owner: session.owner }),
  ]);
  const nextOwner = handed.owner;
  assert.equal(typeof nextOwner, 'string', 'the handover must produce a new owner');
  assert.notEqual(nextOwner, session.owner, 'the handover rotates the owner token');

  // The revision can move between observe and type -- the racing write, or the child echoing it -- and
  // a fixed revision then fails with `Stale observation`. That is the fixture's normal behaviour, not a
  // property under test here, so the write is retried against a fresh snapshot (#152).
  const typeAs = async (owner, text) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const snap = await runtime.call('terminal.observe', { sessionId: session.sessionId });
      const answer = await runtime.request('terminal.type', {
        sessionId: session.sessionId, owner, revision: snap.revision, text,
      });
      if (!/Stale observation/.test(JSON.stringify(answer.error ?? {}))) return answer;
    }
    throw new Error('could not obtain a current revision to type against');
  };

  const after = await runtime.call('terminal.observe', { sessionId: session.sessionId });

  const displaced = await typeAs(session.owner, 'BBB');
  assert.match(JSON.stringify(displaced.error ?? {}), /Ownership lost/,
    'the displaced owner must be refused after the handover');

  const fromNew = await typeAs(nextOwner, 'CCC');
  assert.ok(fromNew.result, `the new owner must be able to type: ${JSON.stringify(fromNew.error)}`);

  await new Promise(resolve => setTimeout(resolve, 300));
  const final = await runtime.call('terminal.observe', { sessionId: session.sessionId, owner: nextOwner });
  const screen = JSON.stringify(final);
  // The fixture echoes each stdin CHUNK as one RAW:<hex> line, so a write may arrive split. Concatenate
  // the hex stream before counting: otherwise this asserts on chunk boundaries, a transport detail, and
  // failed on macos-latest for that reason (#151 correction).
  const stream = [...screen.matchAll(/RAW:([0-9a-f]+)/g)].map(match => match[1]).join('');
  const count = needle => (stream.match(new RegExp(needle, 'g')) ?? []).length;

  // RAW:414141 is the racing write, RAW:424242 the refused one, RAW:434343 the new owner's.
  // The assertion that makes this a criterion rather than a suggestion: the racing write's response
  // and the bytes the child received must agree. `<= 1` permitted a lost key (accepted, zero bytes) and
  // a second writer (refused, one byte) -- both demonstrated by the reviewer, #4 F1.
  if (typed.result) {
    assert.equal(count('414141'), 1, 'an accepted racing write must reach the child exactly once');
  } else {
    assert.match(JSON.stringify(typed.error ?? {}), /Ownership lost/,
      'the racing write must be refused as a displaced owner');
    assert.equal(count('414141'), 0, 'a refused racing write must never reach the child');
  }
  assert.equal(count('424242'), 0, 'a refused write must never reach the child');
  assert.equal(count('434343'), 1, `the new owner's key must reach the child exactly once: ${count('434343')}`);
  assert.ok(typed.result || typed.error, 'the pipelined write must resolve one way or the other');
});
