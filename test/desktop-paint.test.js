// T-SEN-11: desktop output keeps its formatting.
//
// The runtime side (src/session.js) reads styled runs out of the emulator's cells; the paint
// side (apps/desktop/ui/lib/paint.ts) turns them back into SGR and cuts rows by display cell
// width. Plain lines are untouched: recordings, MCP and terminal.observe keep reading them.
//
// Run under `npm test` through test/desktop-bridge.test.js, which imports this file, because the
// desktop suite's file list lives in package.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import xtermHeadless from '@xterm/headless';
import { Session, styledFrameOf } from '../src/session.js';
import {
  renderStyledRow, truncateToWidth, displayWidth, buildRepaint, sgrParams,
} from '../apps/desktop/ui/lib/paint.ts';

const { Terminal } = xtermHeadless;
const ESC = '\u001b';
const COLORED = `${ESC}[1;4;7;31;44mHi${ESC}[0m`;
const HI = { text: 'Hi', fg: 31, bg: 44, bold: true, underline: true, inverse: true };

// A real headless emulator behind a Session, with only the PTY faked: the styled runs come
// from xterm's own cell attributes, not from a stand-in that could agree with any answer.
function sessionWith({ cols = 20, rows = 3 } = {}) {
  let output;
  const disposable = { dispose() {} };
  const pty = {
    pid: 4242, onData: f => (output = f, disposable), onExit: () => disposable,
    write() {}, kill() {}, resize() {},
  };
  const terminal = new Terminal({ cols, rows, allowProposedApi: true });
  const session = new Session(pty, terminal);
  return { session, terminal, feed: async data => { output(data); await session.pending; } };
}

test('colored ls row', async () => {
  const { session, feed } = sessionWith();
  try {
    await feed(COLORED);
    const frame = session.styledFrame();
    assert.equal(frame.lines[0], 'Hi', 'the plain line carries the text only');
    assert.ok(!frame.lines[0].includes(ESC), 'no SGR in the plain line');
    assert.deepEqual(frame.styledRows[0], [HI], 'one run with every attribute');
    assert.deepEqual(frame.styledRows.slice(1), [[], []], 'blank rows have no runs');

    // The JSON-RPC observation keeps its shape: no styled field leaks into it, and its
    // screen stays the plain text.
    const observation = await session.observe();
    assert.equal(Object.hasOwn(observation, 'styledRows'), false);
    assert.equal(observation.screen.split('\n')[0], 'Hi');

    // ...and the paint path renders that run back to exactly the bytes that produced it.
    assert.equal(renderStyledRow(frame.styledRows[0]), COLORED);
    assert.equal(renderStyledRow(frame.styledRows[0], 80), COLORED);
  } finally {
    await session.close();
  }
});

test('runs split where attributes change; richer colours become SGR parameter strings', async () => {
  const terminal = new Terminal({ cols: 20, rows: 2, allowProposedApi: true });
  await new Promise(resolve => terminal.write(
    `a${ESC}[92mb${ESC}[38;5;196mc${ESC}[48;2;1;2;3md${ESC}[0m e`, resolve,
  ));
  const { lines, styledRows } = styledFrameOf(terminal);
  assert.equal(lines[0], 'abcd e');
  const plain = { fg: null, bg: null, bold: false, underline: false, inverse: false };
  assert.deepEqual(styledRows[0], [
    { text: 'a', ...plain },
    { text: 'b', ...plain, fg: 92 },
    { text: 'c', ...plain, fg: '38;5;196' },
    { text: 'd', ...plain, fg: '38;5;196', bg: '48;2;1;2;3' },
    { text: ' e', ...plain },
  ]);
  assert.equal(
    renderStyledRow(styledRows[0]),
    `a${ESC}[92mb${ESC}[0m${ESC}[38;5;196mc${ESC}[0m${ESC}[38;5;196;48;2;1;2;3md${ESC}[0m e`,
  );
  terminal.dispose();
});

test('CJK row aligned', async () => {
  // The cut is by display cells: 界 is two cells, 😀 is two cells and a surrogate pair.
  const cut = truncateToWidth('界😀', 3);
  assert.equal(cut, '界');
  assert.equal(displayWidth(cut), 2);
  assert.equal(displayWidth('界😀'), 4);
  for (let i = 0; i < cut.length; i += 1) {
    const unit = cut.charCodeAt(i);
    assert.ok(unit < 0xd800 || unit > 0xdfff, `no surrogate half at ${i}`);
  }
  // Never half a pair, at any width, and a whole pair once it fits.
  assert.equal(truncateToWidth('😀', 1), '');
  assert.equal(truncateToWidth('a😀', 2), 'a');
  assert.equal(truncateToWidth('a😀', 3), 'a😀');
  assert.equal(truncateToWidth('界😀', 4), '界😀');
  assert.equal(truncateToWidth('abc', 0), '');

  // The same cut applies to styled rows and to plain rows in a repaint.
  const run = { text: '界😀', fg: 31, bg: null, bold: false, underline: false, inverse: false };
  assert.equal(renderStyledRow([run], 3), `${ESC}[31m界${ESC}[0m`);
  const repaint = buildRepaint({ lines: ['界😀x'], rows: 1, cols: 3, previous: null });
  assert.equal(repaint, `${ESC}[1;1H界${ESC}[K`);

  // A wide character from the emulator is one piece of text, not text plus an empty
  // continuation cell, so the run text is what the row shows.
  const terminal = new Terminal({ cols: 10, rows: 1, allowProposedApi: true });
  await new Promise(resolve => terminal.write(`${ESC}[31m界${ESC}[0mx`, resolve));
  const { styledRows } = styledFrameOf(terminal);
  assert.deepEqual(styledRows[0].map(r => r.text), ['界', 'x']);
  terminal.dispose();
});

test('buildRepaint paints a styled row and falls back to the plain line without one', () => {
  const out = buildRepaint({
    lines: ['Hi', 'plain'], styledRows: [[HI]], rows: 2, cols: 80, previous: null,
  });
  assert.equal(out, `${ESC}[1;1H${COLORED}${ESC}[K${ESC}[2;1Hplain${ESC}[K`);
  // Without styled rows the repaint is exactly what it was before this change.
  assert.equal(
    buildRepaint({ lines: ['Hi'], rows: 1, cols: 80, previous: null }),
    `${ESC}[1;1HHi${ESC}[K`,
  );
});

test('a styled run cannot smuggle escape sequences into the paint', () => {
  const hostile = {
    text: `x${ESC}]0;pwned\u0007y`, fg: `31m${ESC}[2J`, bg: '44;9999999', bold: false, underline: false, inverse: false,
  };
  assert.deepEqual(sgrParams(hostile), [], 'malformed colour parameters are dropped');
  const out = renderStyledRow([hostile]);
  assert.equal(out, 'x]0;pwnedy');
  assert.ok(!out.includes(ESC));
  assert.deepEqual(sgrParams({ ...hostile, fg: 300, bg: 1.5 }), [], 'out-of-range numbers are dropped');
});
