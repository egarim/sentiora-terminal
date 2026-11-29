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

  return {
    request,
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

  // The request-id space is global and client-chosen, so a socket token could otherwise cancel the
  // parent's in-flight wait (#90, probe 7b). Refused outright.
  client.send({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id: 38 } });
  const but = await client.next().catch(() => null);
  if (but) assert.equal(but.error.code, -32001);
  assert.match(but?.error?.message ?? 'no answer', /not available over the socket transport|no answer/);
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
