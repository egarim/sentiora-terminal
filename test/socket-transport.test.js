// The socket transport (#4): the only door in the runtime. These tests drive a real server process over
// a real socket, because the properties under test are the ones a unit test would quietly assume:
// that a handshake is required, that scopes are enforced per request, that a token cannot name a
// session it was not minted for, and that revocation reaches an already-open connection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));

/** A Unix socket is a file to remove; a Windows named pipe is not, and unlinking it is EBUSY. */
async function cleanupEndpoint(endpoint) {
  if (process.platform === 'win32') return;
  await rm(endpoint, { force: true }).catch(() => {});
}
const NODE = process.execPath;

function endpointPath() {
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\sentiora-test-${randomUUID()}`
    : join(tmpdir(), `sentiora-test-${randomUUID()}.sock`);
}

async function startRuntime({ socket } = {}) {
  const args = [SERVER];
  if (socket) args.push('--socket', socket);
  const child = spawn(NODE, args, { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
  let stdout = '';
  let stderr = '';
  const responses = [];
  const idle = [];
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdout.on('data', chunk => {
    stdout += chunk;
    let index;
    while ((index = stdout.indexOf('\n')) !== -1) {
      const line = stdout.slice(0, index);
      stdout = stdout.slice(index + 1);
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

  // A request that does not block the caller: the cancellation test needs to hold an id while
  // something else tries to cancel it.
  function start(method, params) {
    const id = ++nextId;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const done = (async () => {
      const deadline = Date.now() + 60000;
      for (;;) {
        const found = responses.find(response => response.id === id);
        if (found) return found;
        if (Date.now() > deadline) throw new Error(`no response for ${method}`);
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    })();
    return { id, done };
  }

  // Raw line, for notifications the harness does not model ($/cancelRequest).
  function send(line) { child.stdin.write(line + '\n'); }

  return {
    request,
    start,
    send,
    stderr: () => stderr,
    async call(method, params, timeoutMs) {
      const response = await request(method, params, timeoutMs);
      assert.ok(response.result !== undefined, `${method} failed: ${JSON.stringify(response.error)}`);
      return response.result;
    },
    async create() {
      return this.call('terminal.create', { command: NODE, args: ['-e', 'setInterval(() => {}, 1000)'], cols: 60, rows: 16 });
    },
    async stop() {
      child.stdin.end();
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 15000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
      if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    },
  };
}

/** A tiny line-oriented client: enough to prove the wire behaviour, no more. */
function connect(endpoint) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(endpoint);
    const queue = [];
    let buffer = '';
    let closed = false;
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) queue.push(JSON.parse(line));
      }
    });
    socket.on('close', () => { closed = true; });
    socket.on('error', error => { if (!closed) reject(error); });
    socket.on('connect', () => resolve({
      send(payload) { socket.write(`${JSON.stringify(payload)}\n`); },
      async next(timeoutMs = 20000) {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          if (queue.length) return queue.shift();
          if (closed) throw new Error('connection closed');
          if (Date.now() > deadline) throw new Error('no socket response');
          await new Promise(r => setTimeout(r, 20));
        }
      },
      get closed() { return closed; },
      end() { socket.destroy(); },
    }));
  });
}

// A session emits its first output shortly after create, which wakes a wait. Read the revision
// twice, one interval apart, and only trust it once it stops moving.
async function settledRevision(runtime, sessionId) {
  let last = -1;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const snapshot = await runtime.call('terminal.observe', { sessionId });
    if (snapshot.revision === last) return last;
    last = snapshot.revision;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return last;
}

async function waitForEndpoint(endpoint, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (Date.now() > deadline) throw new Error(`socket never appeared: ${endpoint}`);
    const client = await connect(endpoint).catch(() => null);
    if (client) { client.end(); return; }
    await new Promise(r => setTimeout(r, 100));
  }
}

test('AUTH-07 with no --socket there is nothing to connect to', async t => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  await runtime.call('initialize', {});
  const endpoint = endpointPath();
  await assert.rejects(connect(endpoint), 'a runtime started without --socket must not listen');
});

test('AUTH-08 a socket without a valid token is refused, and the connection closes', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);

  const client = await connect(endpoint);
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: 'not-a-token' } });
  const response = await client.next();
  assert.equal(response.error.code, -32001);
  assert.match(response.error.message, /Unauthorized/);
  // The door closes: leaving it open would be a slot an attacker can hold.
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(client.closed, true);
});

test('AUTH-02 a token can do what its scopes say and nothing else', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  const hello = await client.next();
  assert.deepEqual(hello.result.auth.scopes, ['observe']);
  assert.equal(hello.result.auth.sessionId, session.sessionId);

  client.send({ jsonrpc: '2.0', id: 2, method: 'terminal.observe', params: { sessionId: session.sessionId } });
  const observed = await client.next();
  assert.ok(observed.result, `observe must work: ${JSON.stringify(observed.error)}`);

  // The whole point of a scope: this token cannot type.
  client.send({ jsonrpc: '2.0', id: 3, method: 'terminal.type', params: { sessionId: session.sessionId, revision: observed.result.revision, text: 'x' } });
  const refused = await client.next();
  assert.equal(refused.error.code, -32001);
  assert.match(refused.error.message, /Insufficient scope: terminal\.type requires input/);
});

test('AUTH-01b a token scoped to one session cannot name another', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const mine = await runtime.create();
  const other = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: mine.sessionId, owner: mine.owner, scopes: ['observe'], ttlMs: 60000,
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  client.send({ jsonrpc: '2.0', id: 2, method: 'terminal.observe', params: { sessionId: other.sessionId } });
  const response = await client.next();
  assert.equal(response.error.code, -32001);
  assert.match(response.error.message, /scoped to a different session/);
});

test('AUTH-04 revocation reaches a connection that is already open', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  client.send({ jsonrpc: '2.0', id: 2, method: 'terminal.observe', params: { sessionId: session.sessionId } });
  assert.ok((await client.next()).result, 'works before revocation');

  // Revoked from the trusted side, while the socket stays open.
  await runtime.call('terminal.revoke', { sessionId: session.sessionId, owner: session.owner, token: grant.token });

  client.send({ jsonrpc: '2.0', id: 3, method: 'terminal.observe', params: { sessionId: session.sessionId } });
  const after = await client.next();
  assert.equal(after.error.code, -32001);
  assert.match(after.error.message, /Unauthorized/);
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(client.closed, true, 'and the connection is dropped');
});

test('AUTH-05 the socket cannot create sessions or move authority', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  // Admin is the widest scope the store has; even so, these methods are not available remotely.
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['admin'], ttlMs: 60000,
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  for (const [id, method, params] of [
    [2, 'terminal.create', { command: NODE, args: ['-e', '1'] }],
    [3, 'terminal.grant', { sessionId: session.sessionId, owner: session.owner, scopes: ['observe'] }],
    [4, 'terminal.takeover', { sessionId: session.sessionId, capability: 'x' }],
  ]) {
    client.send({ jsonrpc: '2.0', id, method, params });
    const response = await client.next();
    assert.equal(response.error.code, -32001);
    assert.match(response.error.message, /not available to a delegated token/);
  }
});

test('AUTH-05b a delegated token cannot run a command, whatever its scopes (T-SEN-08)', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  const marker = join(tmpdir(), `sentiora-run-marker-${randomUUID()}`);
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); await rm(marker, { force: true }); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner,
    scopes: ['admin', 'observe', 'input', 'mailbox', 'record'], ttlMs: 60000,
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  // Spawned directly, so the refusal is the only thing between this request and the marker file.
  client.send({ jsonrpc: '2.0', id: 2, method: 'terminal.run', params: {
    command: NODE, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`],
  } });
  const response = await client.next();
  assert.equal(response.result, undefined, 'a delegated run must not answer a result');
  assert.equal(response.error.code, -32001);
  assert.match(response.error.message, /not available to a delegated token: terminal\.run/);
  await new Promise(resolve => setTimeout(resolve, 500));
  await assert.rejects(import('node:fs/promises').then(fs => fs.access(marker)), 'the command must never have run');
});

test('AUTH-10b a socket token cannot cancel another client request', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  // The id space is global and client-chosen, so a socket token could otherwise cancel the parent's
  // in-flight wait (#90, probe 7b). The assertion that matters is the parent's: if the guard is
  // removed, the parent receives -32800 and this test fails. A test that only checks "no answer" on
  // the socket passes with the guard reverted (#95, finding 3).
  const wait = runtime.start('terminal.wait', {
    sessionId: session.sessionId, afterRevision: 0, timeoutMs: 3000,
  });
  client.send({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id: wait.id } });
  const refusedCancel = await client.next();
  assert.equal(refusedCancel.error.code, -32001);
  assert.match(refusedCancel.error.message, /not available over the socket transport/);

  const parent = await wait.done;
  assert.ok(parent.result, `the parent wait must not be cancelled by a socket token: ${JSON.stringify(parent.error)}`);
});

test('AUTH-11 a scoped token is an authority, not a suggestion', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();

  // Before #92 an input token was issued, scope-checked, and then refused by the dispatcher for
  // lacking the owner token -- the scope was decoration. Each of these is now the authority.
  const input = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['input'], ttlMs: 60000,
  });
  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: input.token } });
  await client.next();

  client.send({ jsonrpc: '2.0', id: 2, method: 'terminal.observe', params: { sessionId: session.sessionId } });
  const observeRefused = await client.next();
  assert.equal(observeRefused.error.code, -32001, 'an input token cannot observe');

  client.send({ jsonrpc: '2.0', id: 3, method: 'terminal.type', params: { sessionId: session.sessionId, revision: 0, text: 'x' } });
  const typed = await client.next();
  // The owner token is not in the request: the token itself is the authority. A stale revision is a
  // legitimate answer (output arrived); "Input ownership required" would mean the scope is still inert.
  assert.ok(typed.result || /Stale observation/.test(typed.error?.message ?? ''), `input token must be able to type: ${JSON.stringify(typed.error)}`);

  // A record token reads the recording, and cannot type.
  const record = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['record'], ttlMs: 60000,
  });
  const recorder = await connect(endpoint);
  t.after(() => recorder.end());
  recorder.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: record.token } });
  await recorder.next();
  recorder.send({ jsonrpc: '2.0', id: 2, method: 'terminal.recording', params: { sessionId: session.sessionId } });
  const recording = await recorder.next();
  assert.ok(recording.result, `record token must read the recording: ${JSON.stringify(recording.error)}`);
  recorder.send({ jsonrpc: '2.0', id: 3, method: 'terminal.type', params: { sessionId: session.sessionId, revision: 0, text: 'x' } });
  const recordTyped = await recorder.next();
  assert.equal(recordTyped.error.code, -32001, 'a record token cannot type');

  await runtime.call('terminal.close', { sessionId: session.sessionId, owner: session.owner });
});

test('AUTH-12 the session list is observation, and needs observe', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();

  // #95 found the list returning the session's screen to an `input` token: the dispatch returned
  // before the authorization block, undoing the check the deleted transport used to make.
  const input = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['input'], ttlMs: 60000,
  });
  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: input.token } });
  await client.next();
  client.send({ jsonrpc: '2.0', id: 2, method: 'terminal.list', params: {} });
  const refused = await client.next();
  assert.equal(refused.error.code, -32001);
  assert.match(refused.error.message, /Insufficient scope: terminal\.list requires observe/);

  // The same for command blocks, which carry output that may have left the screen (T-SEN-13).
  client.send({ jsonrpc: '2.0', id: 3, method: 'terminal.blocks', params: { sessionId: session.sessionId } });
  const blocks = await client.next();
  assert.equal(blocks.error?.code, -32001);
  assert.match(blocks.error.message, /Insufficient scope: terminal\.blocks requires observe/);

  // The positive control: an observe token still gets its own session, and only its own.
  const observe = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });
  const viewer = await connect(endpoint);
  t.after(() => viewer.end());
  viewer.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: observe.token } });
  await viewer.next();
  viewer.send({ jsonrpc: '2.0', id: 2, method: 'terminal.list', params: {} });
  const listed = await viewer.next();
  assert.ok(Array.isArray(listed.result), `observe must be able to list: ${JSON.stringify(listed.error)}`);
  assert.deepEqual(listed.result.map(entry => entry.sessionId), [session.sessionId]);

  await runtime.call('terminal.close', { sessionId: session.sessionId, owner: session.owner });
});

test('AUTH-13 two connections can use the same request id without interfering', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });

  // `terminal.wait` blocks when the given revision is the current one, so both sides use it.
  const revision = await settledRevision(runtime, session.sessionId);

  // Both connections pick the same id: the space is client-chosen, so this is legitimate.
  const parentWait = runtime.start('terminal.wait', {
    sessionId: session.sessionId, afterRevision: revision, timeoutMs: 4000,
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();
  client.send({
    jsonrpc: '2.0', id: parentWait.id, method: 'terminal.wait',
    params: { sessionId: session.sessionId, afterRevision: revision, timeoutMs: 4000 },
  });

  // The parent cancels its own id. Before the namespace fix this aborted the socket's request instead,
  // and the parent's own wait ran to its full timeout (#95, finding 4).
  runtime.send(JSON.stringify({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id: parentWait.id } }));

  const parent = await parentWait.done;
  assert.equal(parent.error?.code, -32800, `the parent's own request must be the one cancelled: ${JSON.stringify(parent.result ?? parent.error)}`);

  const socketAnswer = await client.next();
  assert.ok(socketAnswer.result, `the socket's request must not be affected by the parent's cancel: ${JSON.stringify(socketAnswer.error)}`);
  await runtime.call('terminal.close', { sessionId: session.sessionId, owner: session.owner });
});

test('AUTH-14 the audit records the outcome a request had, and records a rotation', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  // An observe token asking to type is refused inside the dispatcher. Before the fix the audit said
  // "ok" because it was written before dispatch ran (#90, finding 3).
  client.send({ jsonrpc: '2.0', id: 2, method: 'terminal.type', params: { sessionId: session.sessionId, revision: 0, text: 'x' } });
  const refused = await client.next();
  assert.equal(refused.error.code, -32001);

  await new Promise(resolve => setTimeout(resolve, 200));
  const audit = runtime.stderr();
  const useLine = audit.split('\n').find(line => line.includes('"event":"token.use"') && line.includes('terminal.type'));
  assert.ok(useLine, `expected a token.use line for terminal.type in:\n${audit}`);
  assert.match(useLine, /"outcome":"error"/, `a refused request must not be audited as ok: ${useLine}`);

  // Rotations are audited too.
  const capable = await runtime.call('terminal.create', {
    command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], cols: 60, rows: 16, takeover: true,
  });
  await runtime.call('terminal.takeover', { sessionId: capable.sessionId, capability: capable.takeover });
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.match(runtime.stderr(), /takeover\.rotate/, 'a takeover must leave an audit line');
});

test('AUTH-15 an oversized line closes the connection', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send('x'.repeat(2 * 1024 * 1024));

  // This test asserts the CLOSE, which is deterministic to observe by polling. The refusal frame, the
  // audit and the barrier -- the parts that raced a real socket -- are asserted in AUTH-26 against a
  // driven connection, where they are synchronous. Together the two are strictly stronger than the
  // single live test that used to flake on macos-latest (#92).
  let closed = false;
  for (let attempt = 0; attempt < 100 && !closed; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 100));
    closed = client.closed;
  }
  assert.equal(closed, true, 'an oversized line must not keep the connection open');
});

test('AUTH-16 the connection count is bounded', async t => {
  // This test holds 64 connections open without authenticating them, then expects the 65th to be
  // refused. Against the default 10 s handshake deadline, a CI runner slow enough to spend more
  // than that opening 64 sockets would have the earliest ones destroyed -- freeing a slot and
  // letting the 65th in. That is what windows-latest saw. My earlier refutation of this (setting
  // the deadline to 200 ms and still passing) was invalid: it only showed that *local* setup is
  // far faster than 200 ms per connection, not that CI is faster than 10 s. Raised here so the
  // test measures the connection cap and not the deadline.
  const previous = process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS;
  process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS = '120000';
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(() => {
    if (previous === undefined) delete process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS;
    else process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS = previous;
  });
  const opened = [];
  t.after(async () => {
    for (const client of opened) client.end();
    await runtime.stop();
    await cleanupEndpoint(endpoint);
  });
  await waitForEndpoint(endpoint);

  // Hold the maximum open, then ask for one more. The refusal happens before the handshake, so
  // every one of these is unauthenticated.
  for (let i = 0; i < 64; i += 1) opened.push(await connect(endpoint));
  const refused = await connect(endpoint);
  // 64 outstanding handshakes on a loaded runner can exceed 20 s; the cap, not the clock, is under test here.
  const answer = await refused.next(60000);
  assert.equal(answer.error.code, -32001);
  assert.match(answer.error.message, /Too many connections/);
  refused.end();
});

test('AUTH-17 a delegated post is attributed to the delegate, not the host', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();

  // A label is a description, not a secret: it lets the mailbox and the audit name who posted.
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['mailbox'], ttlMs: 60000, label: 'reviewer',
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();
  client.send({ jsonrpc: '2.0', id: 2, method: 'terminal.post', params: { sessionId: session.sessionId, payload: { note: 'hello' } } });
  const posted = await client.next();
  assert.ok(posted.result, `a mailbox token must be able to post: ${JSON.stringify(posted.error)}`);

  const drained = await runtime.call('terminal.mailbox', {
    sessionId: session.sessionId, capability: session.mailbox, afterSequence: 0, timeoutMs: 1000,
  });
  // Before the fix this was `from: null` -- indistinguishable from the bridge's own post.
  assert.match(JSON.stringify(drained), /delegate:reviewer/, `the post must be attributed: ${JSON.stringify(drained)}`);
  await runtime.call('terminal.close', { sessionId: session.sessionId, owner: session.owner });
});

test('AUTH-18 revoking a token aborts a wait that is already blocked', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });
  const revision = await settledRevision(runtime, session.sessionId);

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  client.send({
    jsonrpc: '2.0', id: 2, method: 'terminal.wait',
    params: { sessionId: session.sessionId, afterRevision: revision, timeoutMs: 10000 },
  });
  await new Promise(resolve => setTimeout(resolve, 300));

  const started = Date.now();
  await runtime.call('terminal.revoke', { sessionId: session.sessionId, owner: session.owner, token: grant.token });
  const answer = await client.next(15000);
  const elapsed = Date.now() - started;

  // #90 finding 7: the wait used to ignore the revocation and run to its own timeout.
  assert.equal(answer.error?.code, -32001, `expected a revocation refusal, got ${JSON.stringify(answer.result ?? answer.error)}`);
  assert.match(answer.error.message, /revoked/i);
  assert.ok(elapsed < 5000, `a revoked wait must not run out its timeout (took ${elapsed}ms)`);
  await runtime.call('terminal.close', { sessionId: session.sessionId, owner: session.owner });
});

test('AUTH-19 the in-flight bound refuses a pipeline of blocked waits', async t => {
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });
  const revision = await settledRevision(runtime, session.sessionId);

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  // 100 blocked waits: the first 64 are accepted, the rest must be refused. The review found this
  // bound had no test at all (#103).
  for (let i = 0; i < 100; i += 1) {
    client.send({
      jsonrpc: '2.0', id: 100 + i, method: 'terminal.wait',
      params: { sessionId: session.sessionId, afterRevision: revision, timeoutMs: 5000 },
    });
  }

  let refused = null;
  for (let i = 0; i < 100 && refused === null; i += 1) {
    const answer = await client.next(20000).catch(() => null);
    if (!answer) break;
    if (answer.error?.message === 'Too many in-flight requests') refused = answer;
    if (answer.result) break; // a wait answered first; the bound did not hold
  }

  assert.ok(refused, 'the 65th blocked wait must be refused');
  assert.equal(refused.error.code, -32001);
  client.end();
});

test('AUTH-21 the handshake deadline closes an unauthenticated connection', async t => {
  const endpoint = endpointPath();
  const previous = process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS;
  process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS = '250';
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => {
    if (previous === undefined) delete process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS;
    else process.env.SENTIORA_HANDSHAKE_TIMEOUT_MS = previous;
    await runtime.stop();
    await cleanupEndpoint(endpoint);
  });
  await waitForEndpoint(endpoint);

  const client = await connect(endpoint);
  t.after(() => client.end());
  // No initialize: the slot must be released, not held until the process ends.
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(client.closed, true, 'an unauthenticated connection must be closed by the deadline');
  assert.match(runtime.stderr(), /handshake timeout/);
});

test('AUTH-23 a session bounds its blocked waiters', async t => {
  const endpoint = endpointPath();
  const previous = process.env.SENTIORA_MAX_WAITERS;
  process.env.SENTIORA_MAX_WAITERS = '4';
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => {
    if (previous === undefined) delete process.env.SENTIORA_MAX_WAITERS;
    else process.env.SENTIORA_MAX_WAITERS = previous;
    await runtime.stop();
    await cleanupEndpoint(endpoint);
  });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });
  const revision = await settledRevision(runtime, session.sessionId);

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  // More waits than the cap: the extra ones must be refused rather than accumulating (#109).
  for (let i = 0; i < 8; i += 1) {
    client.send({
      jsonrpc: '2.0', id: 200 + i, method: 'terminal.wait',
      params: { sessionId: session.sessionId, afterRevision: revision, timeoutMs: 5000 },
    });
  }

  let refused = null;
  for (let i = 0; i < 8 && refused === null; i += 1) {
    const answer = await client.next(20000).catch(() => null);
    if (!answer) break;
    if (/Too many waiters/.test(answer.error?.message ?? '')) refused = answer;
  }
  assert.ok(refused, 'a session must refuse waits beyond its cap');
  client.end();
});

test('AUTH-25 a stream poll shares the waiter cap and cannot exhaust it', async t => {
  const endpoint = endpointPath();
  const previous = process.env.SENTIORA_MAX_WAITERS;
  process.env.SENTIORA_MAX_WAITERS = '4';
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => {
    if (previous === undefined) delete process.env.SENTIORA_MAX_WAITERS;
    else process.env.SENTIORA_MAX_WAITERS = previous;
    await runtime.stop();
    await cleanupEndpoint(endpoint);
  });
  await waitForEndpoint(endpoint);
  const session = await runtime.create();
  const grant = await runtime.call('terminal.grant', {
    sessionId: session.sessionId, owner: session.owner, scopes: ['observe'], ttlMs: 60000,
  });

  const client = await connect(endpoint);
  t.after(() => client.end());
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: grant.token } });
  await client.next();

  // A stream at the current head blocks, like a wait. Before #125 this bypassed the cap entirely
  // (#124 M1): cap 4, eight streams accepted, and the owner's own wait then refused.
  client.send({ jsonrpc: '2.0', id: 2, method: 'terminal.stream', params: { sessionId: session.sessionId, afterSequence: null } });
  const head = await client.next(20000);
  const cursor = head.result?.nextSequence ?? head.result?.sequence ?? 0;

  for (let i = 0; i < 8; i += 1) {
    client.send({ jsonrpc: '2.0', id: 100 + i, method: 'terminal.stream', params: { sessionId: session.sessionId, afterSequence: cursor, timeoutMs: 5000 } });
  }

  let refused = false;
  for (let i = 0; i < 8; i += 1) {
    const answer = await client.next(20000).catch(() => null);
    if (!answer) break;
    if (/Too many waiters/.test(answer.error?.message ?? '')) { refused = true; break; }
  }
  assert.ok(refused, 'stream polls must be bounded by the same waiter cap');
  client.end();
});

test('AUTH-26 an oversized line closes the connection as a barrier, not a suggestion', async t => {
  // Driven, not watched: no real socket, no close event to race, no live stderr buffer (#92).
  const { startSocketServer } = await import('../src/socket-transport.js');
  const { EventEmitter } = await import('node:events');

  const audits = [];
  const handled = [];
  const remote = startSocketServer({
    path: join(tmpdir(), `sentiora-fake-${Date.now()}.sock`),
    tokens: {
      // A token that authenticates, so the connection reaches the dispatcher -- without this the test
      // passes even with the barrier removed, because an unauthenticated line never gets that far.
      verify: token => (token === 'fake-token' ? { id: 't1', sessionId: 's1', scopes: ['observe'], expiresAt: Date.now() + 60000 } : null),
      noteUse: () => {},
    },
    handleRequest: async line => { handled.push(line); },
    audit: event => audits.push(event),
  });
  t.after(() => remote.close().catch(() => {}));

  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.writes = [];
  socket.setEncoding = () => {};
  socket.write = frame => { socket.writes.push(String(frame)); return true; };
  socket.ended = false;
  socket.end = callback => { socket.ended = true; if (callback) callback(); };
  socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
  socket.pause = () => {};
  socket.resume = () => {};

  remote.handleConnection(socket);

  // Authenticate, so subsequent lines would reach the dispatcher.
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: 'fake-token' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 10));

  // Prove the handshake works, or the barrier assertion below is vacuous (verifier, #92).
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'terminal.observe', params: { sessionId: 's1' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(handled.length, 1, 'an authorised request must reach the dispatcher before the barrier is tested');
  // The acceptance record had no test either (#92): a connection that authenticates must leave one.
  assert.ok(audits.some(event => event.event === 'socket.accepted'), `an accepted connection must be recorded, saw ${JSON.stringify(audits)}`);

  socket.emit('data', 'x'.repeat(1024 * 1024 + 16));
  assert.ok(socket.writes.some(frame => /Request line too long/.test(frame)), 'the refusal must be written');
  assert.ok(audits.some(event => event.reason === 'line too long'), 'the refusal must be audited');
  assert.equal(socket.ended, true, 'the refusal must be flushed with end() before the close');
  assert.equal(socket.destroyed, true, 'the connection must be closed');

  // #124 M2: on an authenticated connection a later line WOULD reach the dispatcher without the barrier.
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'terminal.observe', params: { sessionId: 's1' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(handled.length, 1, 'a line sent after the refusal must not reach the dispatcher');
});

test('AUTH-27 a malformed line is audited, asserted from the call', async t => {
  // #110 claimed this audit; the fifth review found it mutation-invisible because a real socket plus a
  // live stderr buffer cannot observe it reliably (#92). Here the audit is an injected function.
  const { startSocketServer } = await import('../src/socket-transport.js');
  const { EventEmitter } = await import('node:events');

  const audits = [];
  const remote = startSocketServer({
    path: join(tmpdir(), `sentiora-fake-${Date.now()}-b.sock`),
    tokens: { verify: () => null, noteUse: () => {} },
    handleRequest: async () => {},
    audit: event => audits.push(event),
  });
  t.after(() => remote.close().catch(() => {}));

  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.writes = [];
  socket.setEncoding = () => {};
  socket.write = frame => { socket.writes.push(String(frame)); return true; };
  socket.end = callback => { if (callback) callback(); };
  socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
  socket.pause = () => {};
  socket.resume = () => {};

  remote.handleConnection(socket);
  socket.emit('data', '{ not json\n');

  assert.ok(socket.writes.some(frame => /Invalid request/.test(frame)), 'the refusal must be written');
  assert.ok(audits.some(event => event.reason === 'invalid json'), `the refusal must be audited, saw ${JSON.stringify(audits)}`);
});

test('AUTH-28 a client that will not read is cut off by a byte budget', async t => {
  // 0008 on the #127 seam: the fake controls write() (always refusing), so crossing the budget is a
  // known event rather than something to wait for. The earlier live-socket attempt was flaky for
  // exactly that reason and was reverted.
  const { startSocketServer } = await import('../src/socket-transport.js');
  const { EventEmitter } = await import('node:events');

  const previous = process.env.SENTIORA_MAX_BUFFERED_BYTES;
  process.env.SENTIORA_MAX_BUFFERED_BYTES = '1000';
  t.after(() => {
    if (previous === undefined) delete process.env.SENTIORA_MAX_BUFFERED_BYTES;
    else process.env.SENTIORA_MAX_BUFFERED_BYTES = previous;
  });

  const audits = [];
  const remote = startSocketServer({
    path: join(tmpdir(), `sentiora-fake-${Date.now()}-c.sock`),
    tokens: { verify: () => ({ id: 't1', sessionId: 's1', scopes: ['observe'], expiresAt: Date.now() + 60000 }), noteUse: () => {} },
    // A response bigger than the budget, so one write crosses it.
    handleRequest: async (line, respond) => { await respond({ jsonrpc: '2.0', id: 1, result: { pad: 'x'.repeat(5000) } }); },
    audit: event => audits.push(event),
  });
  t.after(() => remote.close().catch(() => {}));

  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.setEncoding = () => {};
  socket.write = () => false;           // nothing is ever accepted
  socket.end = callback => { if (callback) callback(); };
  socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
  socket.pause = () => {};
  socket.resume = () => {};

  remote.handleConnection(socket);
  // The first line is the handshake; only then does a request reach the dispatcher.
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { token: 'x' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 10));
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.observe', params: { sessionId: 's1' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 100));

  assert.ok(audits.some(event => event.reason === 'not reading'), `expected a not-reading audit, saw ${JSON.stringify(audits)}`);
  assert.equal(socket.destroyed, true, 'a client that takes nothing must not keep the connection');
});

test('AUTH-28b a drain resets the budget instead of accumulating forever', async t => {
  const { startSocketServer } = await import('../src/socket-transport.js');
  const { EventEmitter } = await import('node:events');
  const previous = process.env.SENTIORA_MAX_BUFFERED_BYTES;
  process.env.SENTIORA_MAX_BUFFERED_BYTES = '1000';
  t.after(() => {
    if (previous === undefined) delete process.env.SENTIORA_MAX_BUFFERED_BYTES;
    else process.env.SENTIORA_MAX_BUFFERED_BYTES = previous;
  });
  const audits = [];
  const remote = startSocketServer({
    path: join(tmpdir(), `sentiora-fake-${Date.now()}-d.sock`),
    tokens: { verify: () => ({ id: 't1', sessionId: 's1', scopes: ['observe'], expiresAt: Date.now() + 60000 }), noteUse: () => {} },
    handleRequest: async (line, respond) => { await respond({ jsonrpc: '2.0', id: 1, result: { pad: 'x'.repeat(600) } }); },
    audit: event => audits.push(event),
  });
  t.after(() => remote.close().catch(() => {}));
  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.setEncoding = () => {};
  socket.write = () => false;
  socket.end = callback => { if (callback) callback(); };
  socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
  socket.pause = () => {};
  socket.resume = () => {};
  remote.handleConnection(socket);
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { token: 'x' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 10));
  // Three frames of ~600 bytes against a 1000-byte budget: only the drain keeps it alive.
  for (let i = 0; i < 3; i += 1) {
    socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 10 + i, method: 'terminal.observe', params: { sessionId: 's1' } }) + '\n');
    await new Promise(resolve => setTimeout(resolve, 10));
    socket.emit('drain');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(socket.destroyed, false, 'a client that drains must not be cut off');
  assert.equal(audits.filter(event => event.reason === 'not reading').length, 0);
});

test('AUTH-29 the refusal frame reaches the client before the close', async t => {
  // The property #121 fixed and #131 stopped watching: `destroy()` discards queued writes, so a client
  // can be closed on without being told why. Awaiting a frame mid-stream raced the close (four times on
  // macos-latest); accumulating everything until close does not race anything (#92).
  const endpoint = endpointPath();
  const runtime = await startRuntime({ socket: endpoint });
  t.after(async () => { await runtime.stop(); await cleanupEndpoint(endpoint); });
  await waitForEndpoint(endpoint);

  const received = [];
  const socket = await new Promise((resolve, reject) => {
    const s = net.connect(endpoint);
    s.setEncoding('utf8');
    s.on('data', chunk => received.push(chunk));
    s.on('connect', () => resolve(s));
    s.on('error', reject);
  });
  const closed = new Promise(resolve => socket.on('close', resolve));

  // Just over the 1 MiB cap, not double it: an RST on close can discard the queued frame when a large
  // tail is left unread, which made this fail on macos-latest (verifier, #92). The cap is what is
  // being exercised, and 4 KiB over it is enough.
  socket.write('x'.repeat(1024 * 1024 + 4096));
  await closed;

  const delivered = received.join('');
  assert.match(delivered, /Request line too long/,
    `the client must be told why it was closed; received ${delivered.length} bytes: ${JSON.stringify(delivered.slice(0, 120))}`);
});

test('AUTH-28c the budget counts wire bytes, not UTF-16 units', async t => {
  // Buffer.byteLength vs frame.length is invisible to every ASCII test in this file: 400 emoji are 845
  // UTF-16 units and 1645 UTF-8 bytes, so only a non-ASCII payload can tell them apart (#92).
  const { startSocketServer } = await import('../src/socket-transport.js');
  const { EventEmitter } = await import('node:events');
  const previous = process.env.SENTIORA_MAX_BUFFERED_BYTES;
  process.env.SENTIORA_MAX_BUFFERED_BYTES = '1000';
  t.after(() => {
    if (previous === undefined) delete process.env.SENTIORA_MAX_BUFFERED_BYTES;
    else process.env.SENTIORA_MAX_BUFFERED_BYTES = previous;
  });
  const audits = [];
  const remote = startSocketServer({
    path: join(tmpdir(), `sentiora-fake-${Date.now()}-e.sock`),
    tokens: { verify: () => ({ id: 't1', sessionId: 's1', scopes: ['observe'], expiresAt: Date.now() + 60000 }), noteUse: () => {} },
    handleRequest: async (line, respond) => { await respond({ jsonrpc: '2.0', id: 1, result: { pad: '\u{1F600}'.repeat(400) } }); },
    audit: event => audits.push(event),
  });
  t.after(() => remote.close().catch(() => {}));
  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.setEncoding = () => {};
  socket.write = () => false;
  socket.end = callback => { if (callback) callback(); };
  socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
  socket.pause = () => {};
  socket.resume = () => {};
  remote.handleConnection(socket);
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { token: 'x' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 10));
  // Drain after the handshake so only the emoji frame counts: 845 units vs 1645 wire bytes.
  socket.emit('drain');
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.observe', params: { sessionId: 's1' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 50));

  const audited = audits.find(event => event.reason === 'not reading');
  assert.ok(audited, `a 1645-byte frame must exceed a 1000-byte budget, saw ${JSON.stringify(audits)}`);
  assert.ok(audited.bytes > 1000, 'the audit must report wire bytes');
  assert.equal(socket.destroyed, true);
});

test('AUTH-30 the in-flight limit is audited, not only refused', async t => {
  // The last round-5 finding without a mutation-sensitive test: deleting
  // audit({ event: 'socket.rejected', reason: 'in-flight limit' }) left AUTH-19 green because that test
  // asserts the refusal frame and never the record (#92).
  const { startSocketServer } = await import('../src/socket-transport.js');
  const { EventEmitter } = await import('node:events');
  const audits = [];
  const remote = startSocketServer({
    path: join(tmpdir(), `sentiora-fake-${Date.now()}-f.sock`),
    tokens: { verify: () => ({ id: 't1', sessionId: 's1', scopes: ['observe'], expiresAt: Date.now() + 60000 }), noteUse: () => {} },
    // Never answers, so every request stays in flight.
    handleRequest: () => new Promise(() => {}),
    audit: event => audits.push(event),
  });
  t.after(() => remote.close().catch(() => {}));

  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.writes = [];
  socket.setEncoding = () => {};
  socket.write = frame => { socket.writes.push(String(frame)); return true; };
  socket.end = callback => { if (callback) callback(); };
  socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
  socket.pause = () => {};
  socket.resume = () => {};

  remote.handleConnection(socket);
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { token: 'x' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 10));

  // MAX_INFLIGHT is 64; 66 outstanding requests must produce exactly one refusal record.
  for (let i = 0; i < 66; i += 1) {
    socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 100 + i, method: 'terminal.observe', params: { sessionId: 's1' } }) + '\n');
  }
  await new Promise(resolve => setTimeout(resolve, 100));

  // 66 requests against a limit of 64 produce exactly two refusals -- which does pin MAX_INFLIGHT = 64.
  // Stated as what it is rather than as "not a hard-coded count": it is one, deliberately, for a
  // security constant.
  const refusals = audits.filter(event => event.reason === 'in-flight limit');
  assert.equal(refusals.length, 2, `expected two in-flight refusals, saw ${JSON.stringify(audits.map(e => e.reason))}`);
  assert.ok(socket.writes.some(frame => /Too many in-flight requests/.test(frame)), 'the refusal frame must still be written');
});

test('AUTH-31 the connection cap refuses the 65th, deterministically', async t => {
  // AUTH-16 proves this over real sockets and is not stable on a Windows runner: 64 real connections
  // need a handshake deadline, a backlog and a 20 s client timeout to cooperate (#92). The cap itself is
  // four lines inside handleConnection, so here it is driven directly: no sockets, no timers.
  const { startSocketServer } = await import('../src/socket-transport.js');
  const { EventEmitter } = await import('node:events');
  const audits = [];
  const remote = startSocketServer({
    path: join(tmpdir(), `sentiora-fake-${Date.now()}-g.sock`),
    tokens: { verify: () => null, noteUse: () => {} },
    handleRequest: async () => {},
    audit: event => audits.push(event),
  });
  t.after(() => remote.close().catch(() => {}));

  const makeSocket = () => {
    const socket = new EventEmitter();
    socket.destroyed = false;
    socket.writes = [];
    socket.setEncoding = () => {};
    socket.write = frame => { socket.writes.push(String(frame)); return true; };
    socket.ended = false;
    // The refusal path calls end(payload), not end(callback): a fake that assumes a callback throws
    // inside handleConnection (this cost one failed run).
    socket.end = (payload, callback) => {
      socket.ended = true;
      if (typeof payload === 'string') socket.writes.push(payload);
      if (typeof callback === 'function') callback();
    };
    socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
    socket.pause = () => {};
    socket.resume = () => {};
    return socket;
  };

  // 64 connections fill the cap; each is registered by handleConnection.
  const held = [];
  for (let i = 0; i < 64; i += 1) {
    const socket = makeSocket();
    held.push(socket);
    remote.handleConnection(socket);
  }
  assert.equal(remote.connections, 64, 'the first 64 must be accepted');

  const refused = makeSocket();
  remote.handleConnection(refused);

  assert.equal(remote.connections, 64, 'the 65th must not be registered');
  assert.ok(refused.writes.some(frame => /Too many connections/.test(frame)), 'the 65th must be told why');
  assert.ok(audits.some(event => event.reason === 'connection limit'), `the refusal must be audited, saw ${JSON.stringify(audits)}`);
});

test('AUTH-32 an unknown token is audited', async t => {
  // One of the audit lines the verifier listed as carrying no test (#92). Asserted from the injected
  // sink, so it is a call that either happened or did not.
  const { startSocketServer } = await import('../src/socket-transport.js');
  const { EventEmitter } = await import('node:events');
  const audits = [];
  const remote = startSocketServer({
    path: join(tmpdir(), `sentiora-fake-${Date.now()}-h.sock`),
    tokens: { verify: () => null, noteUse: () => {} },
    handleRequest: async () => {},
    audit: event => audits.push(event),
  });
  t.after(() => remote.close().catch(() => {}));

  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.writes = [];
  socket.setEncoding = () => {};
  socket.write = frame => { socket.writes.push(String(frame)); return true; };
  socket.end = (payload, callback) => {
    if (typeof payload === 'string') socket.writes.push(payload);
    if (typeof callback === 'function') callback();
  };
  socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
  socket.pause = () => {};
  socket.resume = () => {};

  remote.handleConnection(socket);
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { token: 'not-a-token' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 50));

  assert.ok(socket.writes.some(frame => /Invalid token|-32001/.test(frame)), 'the client must be told the token is bad');
  assert.ok(audits.some(event => event.reason === 'unknown token'), `the refusal must be audited, saw ${JSON.stringify(audits)}`);
});

test('AUTH-33 a token revoked mid-connection is audited', async t => {
  // The last audit line with no test (#92). Its trigger is the per-request re-verification: the same
  // token verifies at the handshake and does not afterwards, so the audit fires on a request.
  const { startSocketServer } = await import('../src/socket-transport.js');
  const { EventEmitter } = await import('node:events');
  const audits = [];
  const grant = { id: 't1', sessionId: 's1', scopes: ['observe'], expiresAt: Date.now() + 60000 };
  let calls = 0;
  const remote = startSocketServer({
    path: join(tmpdir(), `sentiora-fake-${Date.now()}-i.sock`),
    tokens: {
      // First call is the handshake; everything after behaves as if it had been revoked.
      verify: () => { calls += 1; return calls === 1 ? grant : null; },
      noteUse: () => {},
    },
    handleRequest: async () => {},
    audit: event => audits.push(event),
  });
  t.after(() => remote.close().catch(() => {}));

  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.writes = [];
  socket.setEncoding = () => {};
  socket.write = frame => { socket.writes.push(String(frame)); return true; };
  socket.end = (payload, callback) => {
    if (typeof payload === 'string') socket.writes.push(payload);
    if (typeof callback === 'function') callback();
  };
  socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
  socket.pause = () => {};
  socket.resume = () => {};

  remote.handleConnection(socket);
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { token: 'x' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 10));
  socket.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.observe', params: { sessionId: 's1' } }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 50));

  assert.ok(socket.writes.some(frame => /Unauthorized/.test(frame)), 'the revoked request must be refused');
  assert.ok(audits.some(event => event.event === 'socket.revoked'), `the revocation must be recorded, saw ${JSON.stringify(audits)}`);
});
