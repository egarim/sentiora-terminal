// T-SEN-12: paths in the output are links.
//
// The link provider marks absolute paths as printed and relative ones only when they exist under
// the session folder; getPathActions decides what a click may offer, and never offers to open
// something that could run. The filesystem is a stub keyed by path, so `/srv/...` needs no root.
//
// Run under `npm test` through test/desktop-ipc.test.js, which imports this file, because the
// desktop suite's file list lives in package.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPathLinkProvider, detectPathLinks, findPathCandidates, getPathActions, actionTarget,
  resolveAgainst, folderOf,
} from '../apps/desktop/ui/lib/links.ts';

// A stat stub: `null` for anything not listed, like the bridge's fs.stat for a missing path.
function fsStub(entries) {
  const calls = [];
  const stat = path => {
    calls.push(path);
    return entries[path] ?? null;
  };
  return { stat, calls };
}

const FILE = { kind: 'file', mode: 0o644 };
const DIR = { kind: 'directory', mode: 0o755 };

test('detects absolute Unix path', async () => {
  const { stat } = fsStub({});
  const links = await detectPathLinks('/tmp/report.txt', { cwd: null, stat });
  assert.equal(links.length, 1);
  assert.equal(links[0].type, 'path');
  assert.equal(links[0].path, '/tmp/report.txt');
  assert.deepEqual(links[0].range, { start: { x: 1, y: 1 }, end: { x: 15, y: 1 } });
});

test('detects absolute Windows path', async () => {
  const { stat } = fsStub({});
  const text = 'C:\\Users\\alice\\file.txt';
  const links = await detectPathLinks(text, { cwd: null, stat });
  assert.equal(links.length, 1);
  assert.equal(links[0].type, 'path');
  assert.equal(links[0].path, text);
  assert.deepEqual(links[0].range, { start: { x: 1, y: 1 }, end: { x: text.length, y: 1 } });
});

test('marks existing relative path only', async () => {
  const present = fsStub({ '/srv/notes/out.txt': FILE });
  const links = await detectPathLinks('notes/out.txt', { cwd: '/srv', stat: present.stat });
  assert.equal(links.length, 1);
  assert.equal(links[0].type, 'path');
  assert.equal(links[0].path, '/srv/notes/out.txt');
  assert.deepEqual(links[0].range, { start: { x: 1, y: 1 }, end: { x: 13, y: 1 } });
  assert.deepEqual(present.calls, ['/srv/notes/out.txt']);

  const absent = fsStub({});
  assert.deepEqual(await detectPathLinks('notes/out.txt', { cwd: '/srv', stat: absent.stat }), []);
  // Without a known session folder a relative path is never marked, and never looked up.
  const unknown = fsStub({ '/srv/notes/out.txt': FILE });
  assert.deepEqual(await detectPathLinks('notes/out.txt', { cwd: null, stat: unknown.stat }), []);
  assert.deepEqual(unknown.calls, []);
});

test('classifies file and folder actions', async () => {
  const { stat } = fsStub({ '/srv/report.txt': FILE, '/srv/notes': DIR });
  const file = await getPathActions('/srv/report.txt', stat);
  // #191: "Open folder, plus Open file for files".
  assert.deepEqual(file, ['open-file', 'open-folder']);
  assert.equal(actionTarget('/srv/report.txt', 'open-folder', FILE), '/srv');
  const folder = await getPathActions('/srv/notes', stat);
  assert.ok(folder.includes('open-folder'));
  assert.ok(!folder.includes('open-file'));
  assert.equal(actionTarget('/srv/notes', 'open-folder', DIR), '/srv/notes');
  assert.deepEqual(await getPathActions('/srv/missing.txt', stat), []);
});

test('classifies executable as folder-only', async () => {
  const { stat } = fsStub({
    '/srv/run.sh': { kind: 'file', mode: 0o755 },
    '/srv/tool': { kind: 'file', mode: 0o700 },
    'C:\\srv\\setup.exe': { kind: 'file', mode: 0o666 },
    '/Applications/Calc.app': { kind: 'directory', mode: 0o755 },
  });
  const run = await getPathActions('/srv/run.sh', stat);
  assert.ok(run.includes('open-folder'));
  assert.ok(!run.includes('open-file'));
  // The folder offered is the one that holds it, not the executable itself.
  assert.equal(actionTarget('/srv/run.sh', 'open-folder', { kind: 'file', mode: 0o755 }), '/srv');
  // Owner-only exec bit, a Windows executable (no mode bits there) and a macOS bundle directory.
  assert.deepEqual(await getPathActions('/srv/tool', stat), ['open-folder']);
  assert.deepEqual(await getPathActions('C:\\srv\\setup.exe', stat), ['open-folder']);
  assert.deepEqual(await getPathActions('/Applications/Calc.app', stat), ['open-folder']);
  assert.equal(actionTarget('/Applications/Calc.app', 'open-folder', { kind: 'directory', mode: 0o755 }), '/Applications');
});

test('tokens are cut from surrounding text, quotes, positions and URLs', () => {
  const line = 'wrote "/tmp/a b" to /var/log/x.log, see src/app.ts:12:3 and https://example.com/a/b';
  const found = findPathCandidates(line).map(c => [c.text, line.slice(c.start, c.end)]);
  assert.deepEqual(found, [
    ['/tmp/a', '/tmp/a'],
    ['/var/log/x.log', '/var/log/x.log'],
    ['src/app.ts', 'src/app.ts'],
  ]);
  assert.deepEqual(findPathCandidates('--out=/tmp/x').map(c => c.text), ['/tmp/x']);
  assert.deepEqual(findPathCandidates('a / b // c'), []);
});

test('ranges are in terminal cells, so wide characters before a path count twice', async () => {
  const { stat } = fsStub({});
  const [link] = await detectPathLinks('日本 /tmp/x', { cwd: null, stat, y: 4 });
  assert.deepEqual(link.range, { start: { x: 6, y: 4 }, end: { x: 11, y: 4 } });
});

test('relative paths resolve against the session folder in its own separator style', () => {
  assert.equal(resolveAgainst('/srv', 'notes/out.txt'), '/srv/notes/out.txt');
  assert.equal(resolveAgainst('/srv/a/', '../b/./c'), '/srv/b/c');
  assert.equal(resolveAgainst('C:\\work', 'notes/out.txt'), 'C:\\work\\notes\\out.txt');
  assert.equal(folderOf('/srv/run.sh'), '/srv');
  assert.equal(folderOf('/run.sh'), '/');
  assert.equal(folderOf('C:\\run.bat'), 'C:\\');
});

test('the xterm provider reads the buffer line and hands back clickable path links', async () => {
  const lines = ['$ ls', 'saved /tmp/report.txt'];
  const terminal = {
    buffer: { active: { getLine: y => (lines[y] === undefined ? undefined : { translateToString: () => lines[y] }) } },
  };
  const clicked = [];
  const provider = createPathLinkProvider(terminal, {
    getCwd: () => '/srv', stat: () => null, activate: link => clicked.push(link.path),
  });
  // xterm calls provideLinks with a 1-based buffer y, as its own OscLinkProvider assumes.
  const provide = y => new Promise(resolveLinks => provider.provideLinks(y, resolveLinks));

  assert.equal(await provide(1), undefined);
  const links = await provide(2);
  assert.equal(links.length, 1);
  assert.deepEqual(links[0].range, { start: { x: 7, y: 2 }, end: { x: 21, y: 2 } });
  links[0].activate({}, links[0].text);
  assert.deepEqual(clicked, ['/tmp/report.txt']);
});

test('a home path is marked without being resolved against the session folder', async () => {
  const { stat, calls } = fsStub({});
  const links = await detectPathLinks('see ~/notes/a.txt', { cwd: '/srv', stat });
  assert.deepEqual(links.map(link => link.path), ['~/notes/a.txt']);
  assert.deepEqual(calls, []);
});
