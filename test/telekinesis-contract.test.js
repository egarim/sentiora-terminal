// T-SEN-10: the interoperability contract with the Telekinesis console tier.
//
// docs/integrations/telekinesis.md is the contract; this suite reads it rather than restating it, so
// the document and the runtime cannot drift apart silently. A method added to or removed from the
// server without the document, a result field the document promises and the server does not send,
// or an error code the document names and the server does not use -- each fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { METHODS, CONTRACT_VERSION } from '../src/server.js';
import { startRuntime } from './helpers/runtime.mjs';

const ROOT = new URL('..', import.meta.url);
const DOC = readFileSync(new URL('docs/integrations/telekinesis.md', ROOT), 'utf8');
const FIXTURE = fileURLToPath(new URL('fixtures/interactive.mjs', import.meta.url));
const RUN_SUCCESS = fileURLToPath(new URL('fixtures/run-success.mjs', import.meta.url));
const opts = { timeout: 120000 };

const ticked = text => [...text.matchAll(/`([^`]+)`/g)].map(match => match[1]);

// The body of one `## <n>. <title>` section, up to the next one.
function section(title) {
  const start = DOC.search(new RegExp(`^## \\d+\\. ${title}\\s*$`, 'm'));
  assert.notEqual(start, -1, `the contract has no "${title}" section`);
  const rest = DOC.slice(start).split('\n').slice(1).join('\n');
  const end = rest.search(/^## /m);
  return end === -1 ? rest : rest.slice(0, end);
}

// Table rows whose first cell is a ticked name; the header and the separator are not.
function rows(body) {
  return body.split('\n')
    .filter(line => /^\|\s*`/.test(line))
    .map(line => line.split('|').slice(1, -1).map(cell => cell.trim()));
}

function parseContract() {
  const version = DOC.match(/\*\*Contract version:\s*(\d+)\*\*/);
  assert.ok(version, 'the contract states no version');
  // The method table has four columns; the console-tool mapping beneath it has two.
  const methods = rows(section('Methods')).filter(cells => cells.length === 4).map(([method, request, result, errors]) => ({
    method: ticked(method)[0],
    request: ticked(request),
    result: ticked(result),
    errors: ticked(errors).map(Number),
  }));
  const errorCodes = new Map(rows(section('Error codes')).map(([code, , messages]) => [Number(ticked(code)[0]), ticked(messages)]));
  return { version: Number(version[1]), methods, errorCodes };
}

const contract = parseContract();
const documented = contract.methods.map(m => m.method);
const codeFor = message => {
  for (const [code, messages] of contract.errorCodes) if (messages.includes(message)) return code;
  assert.fail(`the contract names no error code for "${message}"`);
};

// Base-branch values (main at b846fe8). A runtime dependency needs a decision in docs/decisions/
// (R-PKG1); this contract adds none, so any difference here is a change the task did not make.
const BASE_ROOT_DEPENDENCIES = { 'node-pty': '^1.1.0', '@xterm/headless': '^5.5.0' };
const BASE_DESKTOP_DEPENDENCIES = {
  '@xterm/addon-fit': '^0.10.0',
  '@xterm/xterm': '^5.5.0',
  react: '^19.2.0',
  'react-dom': '^19.2.0',
};

// One documented request per contract method, in an order where each can use what the earlier ones
// returned. Its keys must equal the contract's method list: a method documented without a request
// here, or exercised here without being documented, fails the suite rather than going unchecked.
const STEPS = [
  ['initialize', () => ({ contractVersion: CONTRACT_VERSION })],
  ['terminal.create', () => ({ command: process.execPath, args: [FIXTURE], cols: 80, rows: 24, takeover: true }),
    (r, ctx) => { Object.assign(ctx, { sessionId: r.sessionId, owner: r.owner, mailbox: r.mailbox, takeover: r.takeover }); }],
  ['terminal.list', () => ({})],
  ['terminal.observe', ctx => ({ sessionId: ctx.sessionId }), (r, ctx) => { ctx.revision = r.revision; }],
  ['terminal.type', ctx => ({ sessionId: ctx.sessionId, owner: ctx.owner, revision: ctx.revision, text: 'echo contract' }),
    (r, ctx) => { ctx.revision = r.revision; }],
  ['terminal.key', ctx => ({ sessionId: ctx.sessionId, owner: ctx.owner, revision: ctx.revision, key: 'Enter' }),
    (r, ctx) => { ctx.revision = r.revision; }],
  ['terminal.wait', ctx => ({ sessionId: ctx.sessionId, afterRevision: ctx.revision, timeoutMs: 250 })],
  ['terminal.stream', ctx => ({ sessionId: ctx.sessionId, afterSequence: 0, timeoutMs: 0 })],
  ['terminal.blocks', ctx => ({ sessionId: ctx.sessionId })],
  ['terminal.recording', ctx => ({ sessionId: ctx.sessionId, owner: ctx.owner })],
  ['terminal.resize', ctx => ({ sessionId: ctx.sessionId, owner: ctx.owner, cols: 100, rows: 30 })],
  ['terminal.post', ctx => ({ sessionId: ctx.sessionId, capability: ctx.mailbox, payload: { from: 'contract' } })],
  ['terminal.mailbox', ctx => ({ sessionId: ctx.sessionId, capability: ctx.mailbox, afterSequence: 0, timeoutMs: 0 })],
  ['terminal.grant', ctx => ({ sessionId: ctx.sessionId, owner: ctx.owner, scopes: ['observe'], ttlMs: 60000, label: 'contract' }),
    (r, ctx) => { ctx.token = r.token; }],
  ['terminal.revoke', ctx => ({ sessionId: ctx.sessionId, owner: ctx.owner, token: ctx.token })],
  ['terminal.handover', ctx => ({ sessionId: ctx.sessionId, owner: ctx.owner }), (r, ctx) => { ctx.owner = r.owner; }],
  ['terminal.takeover', ctx => ({ sessionId: ctx.sessionId, capability: ctx.takeover }), (r, ctx) => { ctx.owner = r.owner; }],
  ['terminal.close', ctx => ({ sessionId: ctx.sessionId, owner: ctx.owner })],
  ['terminal.run', () => ({ command: process.execPath, args: [RUN_SUCCESS], timeoutMs: 60000 })],
];

function assertDocumentedResult(method, fields, result) {
  if (fields.length === 1 && fields[0] === 'true') {
    assert.equal(result, true, `${method} must answer true`);
    return;
  }
  // terminal.list documents the fields of each entry; the session created above makes it non-empty.
  const entries = Array.isArray(result) ? result : [result];
  assert.ok(entries.length > 0, `${method} answered an empty list`);
  for (const entry of entries) {
    assert.equal(typeof entry, 'object', `${method} answered ${JSON.stringify(result)}`);
    for (const field of fields) assert.ok(Object.hasOwn(entry, field), `${method} result lacks documented field ${field}`);
  }
}

test('the contract states its version, its transport and a method table', () => {
  assert.equal(contract.version, CONTRACT_VERSION, 'the documented version is the one the runtime enforces');
  assert.match(section('Transport'), /JSON-RPC 2\.0/);
  assert.match(section('Transport'), /\*\*stdio\*\*/);
  assert.match(section('Transport'), /\*\*socket\*\*/);
  assert.ok(contract.methods.length > 0, 'the contract lists no methods');
  for (const { method, result, errors } of contract.methods) {
    assert.ok(result.length > 0, `${method} documents no result fields`);
    assert.ok(errors.length > 0, `${method} documents no error codes`);
    for (const code of errors) assert.ok(contract.errorCodes.has(code), `${method} names error ${code}, which §5 does not define`);
  }
});

test("the contract's method list equals the server's registered methods", () => {
  assert.equal(new Set(documented).size, documented.length, 'the contract lists a method twice');
  assert.deepEqual([...documented].sort(), [...METHODS].sort());
  assert.deepEqual(STEPS.map(([method]) => method).sort(), [...documented].sort(),
    'every documented method must have a request in this suite');
});

test('every contract method is registered and answers its documented request with the documented fields', opts, async () => {
  const server = startRuntime();
  const ctx = {};
  try {
    for (const [method, params, after] of STEPS) {
      const spec = contract.methods.find(m => m.method === method);
      assert.ok(METHODS.includes(method), `${method} is not registered by the server`);
      const request = params(ctx);
      for (const field of Object.keys(request)) {
        assert.ok(spec.request.includes(field), `${method} was sent ${field}, which the contract does not document`);
      }
      const { result } = await server.call(method, request);
      assertDocumentedResult(method, spec.result, result);
      after?.(result, ctx);
      if (method === 'terminal.create') await server.waitScreen(ctx.sessionId, 'FIXTURE READY');
    }
    assert.deepEqual(server.corrupted, []);
  } finally {
    await server.stop();
  }
});

test('a method absent from the contract is answered with method not found (-32601)', opts, async () => {
  const absent = 'telekinesis.absent';
  assert.ok(!documented.includes(absent));
  assert.equal(codeFor('Unknown method'), -32601, 'the contract names -32601 for an unknown method');
  const server = startRuntime();
  try {
    const { response } = await server.request(absent, {});
    assert.equal(response.error?.code, -32601, JSON.stringify(response));
    // Also when the request names a session, which used to reach the session lookup first.
    const { response: withSession } = await server.request(absent, { sessionId: 'no-such-session' });
    assert.equal(withSession.error?.code, -32601, JSON.stringify(withSession));
  } finally {
    await server.stop();
  }
});

test('a request carrying another contract version is answered with the documented mismatch code', opts, async () => {
  const mismatch = codeFor('Contract version mismatch');
  assert.ok(contract.methods.every(m => m.errors.includes(mismatch)), 'every method documents the mismatch code');
  const server = startRuntime();
  try {
    for (const other of [contract.version + 1, contract.version - 1, String(contract.version), null]) {
      const { response } = await server.request('initialize', { contractVersion: other });
      assert.equal(response.error?.code, mismatch, `contractVersion ${JSON.stringify(other)}: ${JSON.stringify(response)}`);
    }
    const { response: list } = await server.request('terminal.list', { contractVersion: contract.version + 1 });
    assert.equal(list.error?.code, mismatch, JSON.stringify(list));
    // The documented version, and no version at all, are both answered.
    const { result } = await server.call('initialize', { contractVersion: contract.version });
    assert.equal(result.protocolVersion, contract.version);
    assert.equal((await server.call('initialize', {})).result.protocolVersion, contract.version);
  } finally {
    await server.stop();
  }
});

test('the root and desktop package dependencies are unchanged from the base branch', () => {
  const root = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8'));
  const desktop = JSON.parse(readFileSync(new URL('apps/desktop/package.json', ROOT), 'utf8'));
  assert.deepEqual(root.dependencies, BASE_ROOT_DEPENDENCIES);
  assert.deepEqual(desktop.dependencies, BASE_DESKTOP_DEPENDENCIES);
});

test('the contract claims no platform, and names one only with a recorded run or as unverified', () => {
  assert.doesNotMatch(DOC, /\b(is|are) supported\b/i);
  for (const paragraph of DOC.split(/\n\s*\n/)) {
    if (!/\b(Windows|Linux|macOS|Darwin|Ubuntu|Debian)\b/.test(paragraph)) continue;
    assert.match(paragraph, /VERIFICATION-MATRIX\.md|\*\*unverified\*\*/, `names a platform without evidence:\n${paragraph}`);
  }
});
