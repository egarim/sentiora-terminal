// OSC 133 shell-integration marks (T-SEN-13, issue #7).
//
// A shell that sources one of the snippets in shell-integration/ brackets every command with
// FinalTerm / OSC 133 marks:
//
//   ESC ] 133 ; A BEL   prompt starts
//   ESC ] 133 ; B BEL   prompt ends, the command line starts
//   ESC ] 133 ; C BEL   the command was accepted and its output starts
//   ESC ] 133 ; D ; n BEL   the command finished with exit code n
//
// parseOsc133 turns a stretch of output into command blocks and leaves everything outside a
// block as classic lines, untouched. Both BEL and ST (ESC \) terminate a mark.
//
// When C is present the command is the text between B and C and the output is C..D. Without
// C the command is the text between A and B and the output is B..D: that is the minimal form
// `A command B output D;n` a producer can emit when it has no prompt to mark.

const MARK = /\x1b\]133;([ABCD])(?:;([^\x07\x1b]*))?(?:\x07|\x1b\\)/g;
// CSI and OSC sequences inside a command line: readline redraws, titles, colours.
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

/** Split text into lines on CRLF or LF; a trailing newline does not make an empty last line. */
export function splitLines(text) {
  if (text === '') return [];
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function cleanCommand(text) {
  return text.replace(ESCAPES, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim();
}

function parseExitCode(params) {
  if (params === undefined || params === '') return null;
  const code = Number.parseInt(params.split(';')[0], 10);
  return Number.isInteger(code) ? code : null;
}

/**
 * Group OSC 133-marked output into command blocks.
 *
 * @param {string} input raw terminal output
 * @returns {{
 *   blocks: Array<{ command: string, output: string[], exitCode: number | null,
 *                   start: number, end: number, complete: boolean }>,
 *   lines: string[],
 * }}
 *   `start` is the offset of the A mark, `end` the offset just past the D mark (or the end of
 *   the input for a block still running, which has `complete: false` and `exitCode: null`).
 *   `lines` is the unmarked output, line by line, exactly as it arrived.
 */
export function parseOsc133(input) {
  const text = String(input ?? '');
  const blocks = [];
  const lines = [];
  let classicFrom = 0;
  let open = null;

  const finish = (end, exitCode, complete) => {
    const marks = open;
    const cut = (from, to) => text.slice(from, to);
    let command;
    let output;
    if (marks.c !== null) {
      command = cut(marks.b !== null ? marks.b.end : marks.a.end, marks.c.start);
      output = cut(marks.c.end, marks.dStart);
    } else if (marks.b !== null) {
      command = cut(marks.a.end, marks.b.start);
      output = cut(marks.b.end, marks.dStart);
    } else {
      command = '';
      output = cut(marks.a.end, marks.dStart);
    }
    blocks.push({
      command: cleanCommand(command),
      output: splitLines(output),
      exitCode,
      start: marks.a.start,
      end,
      complete,
    });
    open = null;
  };

  for (const match of text.matchAll(MARK)) {
    const kind = match[1];
    const start = match.index;
    const end = start + match[0].length;
    if (kind === 'A') {
      // A prompt that starts again before D (Ctrl-C at the prompt, a redraw) abandons the
      // unfinished block: nothing ran, so there is nothing to report.
      if (open === null) lines.push(...splitLines(text.slice(classicFrom, start)));
      open = { a: { start, end }, b: null, c: null, dStart: null };
    } else if (open === null) {
      // B, C or D with no A in front of it: not ours to group. The mark itself is dropped.
      lines.push(...splitLines(text.slice(classicFrom, start)));
      classicFrom = end;
    } else if (kind === 'B') {
      // Readline repaints the prompt (and its B) on a redraw; the last B is where typing began.
      if (open.c === null) open.b = { start, end };
    } else if (kind === 'C') {
      if (open.c === null) open.c = { start, end };
    } else {
      open.dStart = start;
      finish(end, parseExitCode(match[2]), true);
      classicFrom = end;
    }
  }

  if (open !== null) {
    open.dStart = text.length;
    finish(text.length, null, false);
  } else {
    lines.push(...splitLines(text.slice(classicFrom)));
  }
  return { blocks, lines };
}
