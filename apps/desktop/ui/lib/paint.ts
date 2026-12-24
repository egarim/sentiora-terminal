/**
 * Turns a rendered viewport from the bridge into a single xterm.js write.
 *
 * The bridge delivers whole screens, not bytes, so the terminal is repainted by
 * absolute cursor addressing rather than by appending. Only rows that changed are
 * rewritten, which keeps a busy session cheap; a `resync` frame rewrites all of
 * them, because after a gap the previous content cannot be trusted as a diff base.
 */
import type { StyledRun } from './types';

/**
 * Screen content is untrusted data (a program can print anything), and this text
 * is handed to a terminal emulator that will execute whatever escape sequences it
 * finds. The rendered cells should never contain control bytes, so stripping them
 * is defence in depth rather than a functional transformation.
 */
// Matches C0 and C1 control bytes, ESC (0x1b) included.
const CONTROL_BYTES = /[\u0000-\u001f\u007f-\u009f]/g;

export function sanitizeLine(line: string): string {
  return line.replace(CONTROL_BYTES, '');
}

/**
 * Display cells a code point occupies: 0 for combining marks and zero-width joiners, 2 for
 * East Asian wide/fullwidth characters and emoji, 1 otherwise. A compact table rather than a
 * dependency: it covers the ranges a terminal row actually meets (CJK, Hangul, kana, fullwidth
 * forms, emoji), which is what keeps a cut row aligned with the grid.
 */
export function codePointWidth(cp: number): number {
  if (cp === 0) return 0;
  if (
    (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x1ab0 && cp <= 0x1aff) || (cp >= 0x1dc0 && cp <= 0x1dff)
    || (cp >= 0x20d0 && cp <= 0x20ff) || (cp >= 0xfe20 && cp <= 0xfe2f) || (cp >= 0xfe00 && cp <= 0xfe0f)
    || cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0x2060
  ) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0x303e) || (cp >= 0x3041 && cp <= 0x33ff)
    || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0xa000 && cp <= 0xa4cf)
    || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f)
    || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6)
    || (cp >= 0x1f300 && cp <= 0x1f64f) || (cp >= 0x1f900 && cp <= 0x1f9ff) || (cp >= 0x1f680 && cp <= 0x1f6ff)
    || (cp >= 0x1fa70 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)
  ) return 2;
  return 1;
}

/** Display width of a string in terminal cells, iterating whole code points. */
export function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += codePointWidth(ch.codePointAt(0) ?? 0);
  return width;
}

/**
 * The longest prefix of `text` that fits in `cells` display cells. Iterates by code point, so a
 * surrogate pair is kept or dropped whole and never split, and a wide character that would only
 * half fit is dropped rather than overflowing the row.
 */
export function truncateToWidth(text: string, cells: number): string {
  if (!(cells > 0)) return '';
  let width = 0;
  let out = '';
  for (const ch of text) {
    const w = codePointWidth(ch.codePointAt(0) ?? 0);
    if (width + w > cells) break;
    width += w;
    out += ch;
  }
  return out;
}

// One run of identically styled cells, as src/session.js produces it. A colour is a
// 16-colour SGR code (30-37/90-97, 40-47/100-107), an SGR parameter string for 256-colour or
// truecolour ("38;5;196"), or null for the terminal default.
export type { StyledRun };

// A colour parameter that came over the wire is only ever digits separated by `;`: anything
// else is refused, so a run can never smuggle another escape sequence into the SGR it opens.
const SGR_PARAMS = /^\d{1,3}(;\d{1,3}){0,4}$/;

function colourParam(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 && value <= 255 ? String(value) : null;
  return typeof value === 'string' && SGR_PARAMS.test(value) ? value : null;
}

/** The SGR parameters for a run's attributes, in the order bold, underline, inverse, fg, bg. */
export function sgrParams(run: StyledRun): string[] {
  const params: string[] = [];
  if (run.bold) params.push('1');
  if (run.underline) params.push('4');
  if (run.inverse) params.push('7');
  const fg = colourParam(run.fg);
  if (fg !== null) params.push(fg);
  const bg = colourParam(run.bg);
  if (bg !== null) params.push(bg);
  return params;
}

/**
 * Renders a row of styled runs as text with SGR, cut to `cols` display cells. Each styled run
 * opens its attributes and closes with a reset, so nothing bleeds into the next run or the
 * next row; an unstyled run is written bare. Run text is sanitised like a plain line.
 */
export function renderStyledRow(runs: StyledRun[], cols: number = Number.POSITIVE_INFINITY): string {
  const parts: string[] = [];
  let remaining = cols;
  for (const run of runs) {
    if (remaining <= 0) break;
    const text = truncateToWidth(sanitizeLine(String(run?.text ?? '')), remaining);
    if (text === '') continue;
    remaining -= displayWidth(text);
    const params = sgrParams(run);
    parts.push(params.length ? `\u001b[${params.join(';')}m${text}\u001b[0m` : text);
  }
  return parts.join('');
}

export interface PaintInput {
  lines: string[];
  /**
   * Styled runs per row, when the frame carried them. A row that has them is painted with its
   * attributes; a row without falls back to its plain line.
   */
  styledRows?: StyledRun[][] | null;
  rows: number;
  cols: number;
  cursor?: { x: number; y: number } | null;
  /** Previously painted rows, as renderRows returned them, or null to force a full repaint. */
  previous?: string[] | null;
  resync?: boolean;
}

/**
 * The rows exactly as they are written to the terminal. This, not the plain text, is what a caller
 * keeps as `previous`: compared by plain text, a row that only lost its colour would look unchanged
 * and keep the old one.
 */
export function renderRows({ lines, styledRows, rows, cols }: Pick<PaintInput, 'lines' | 'styledRows' | 'rows' | 'cols'>): string[] {
  return Array.from({ length: Math.max(0, Math.min(rows, 4096)) }, (_, row) => {
    // Cut by display cells, not UTF-16 units: a wide character counts two and a surrogate
    // pair is never split.
    const styled = styledRows?.[row];
    return Array.isArray(styled) ? renderStyledRow(styled, cols) : truncateToWidth(sanitizeLine(lines[row] ?? ''), cols);
  });
}

export function buildRepaint({ lines, styledRows, rows, cols, cursor, previous, resync }: PaintInput): string {
  const full = resync === true || !previous;
  const parts: string[] = [];
  const rowCount = Math.max(0, Math.min(rows, 4096));
  const rendered = renderRows({ lines, styledRows, rows, cols });
  for (let row = 0; row < rowCount; row += 1) {
    const line = rendered[row]!;
    if (!full && previous?.[row] === line) continue;
    // Move to the row, write it, then clear to end of line so shrinking content
    // does not leave the previous row's tail behind.
    parts.push(`\u001b[${row + 1};1H${line}\u001b[K`);
  }
  if (cursor) {
    const x = Math.max(1, Math.min(cols, cursor.x + 1));
    const y = Math.max(1, Math.min(rowCount || 1, cursor.y + 1));
    parts.push(`\u001b[${y};${x}H`);
  }
  return parts.join('');
}

/** Normalises a frame's lines to exactly `rows` entries so painting never drifts. */
export function normalizeLines(lines: string[], rows: number): string[] {
  const out = lines.slice(0, rows);
  while (out.length < rows) out.push('');
  return out;
}
