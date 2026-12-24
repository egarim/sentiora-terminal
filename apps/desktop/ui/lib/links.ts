import { displayWidth } from './paint.ts';

/**
 * Paths in terminal output become links (T-SEN-12).
 *
 * Absolute paths are marked as they are printed; a relative path is marked only when it exists
 * under the session folder, so ordinary words with a slash in them are not underlined. A click
 * offers "Open file" or "Open folder" and nothing else: an executable or script is only ever
 * offered its folder, and the bridge enforces the same rule again in `fs.open`, so the menu is a
 * convenience and never the guard.
 */

export type PathAction = 'open-file' | 'open-folder';

/** What the bridge's `fs.stat` reports about a path; `null` means it does not exist. */
export interface PathInfo {
  kind: 'file' | 'directory' | 'other';
  mode: number;
}

export type StatPath = (absolutePath: string) => Promise<PathInfo | null> | PathInfo | null;

/** A path token found in a line. `start`/`end` are string indices, end exclusive. */
export interface PathCandidate {
  text: string;
  start: number;
  end: number;
  absolute: boolean;
}

/** The shape xterm.js expects from a link provider, plus the resolved path. 1-based, end inclusive. */
export interface PathLink {
  type: 'path';
  text: string;
  path: string;
  range: { start: { x: number; y: number }; end: { x: number; y: number } };
  activate: (event: MouseEvent, text: string) => void;
}

/** The part of an xterm.js Terminal a provider reads. */
export interface BufferSource {
  buffer: { active: { getLine(y: number): { translateToString(trimRight?: boolean): string } | undefined } };
}

// Opening one of these hands it to the platform's default handler, which may run it. Mode bits
// cover Unix; Windows has none, so the extension is the only signal there. `.app` is a macOS
// bundle: a directory that `open` launches.
const RUNNABLE_EXTENSIONS = new Set([
  '.exe', '.com', '.bat', '.cmd', '.msi', '.msp', '.scr', '.pif', '.cpl', '.lnk', '.url', '.reg',
  '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse', '.mjs', '.cjs', '.wsf', '.wsh', '.hta', '.jar',
  '.sh', '.bash', '.zsh', '.fish', '.csh', '.ksh', '.command', '.tool', '.py', '.pyw', '.pl', '.rb',
  '.php', '.desktop', '.appimage', '.run', '.bin', '.app', '.pkg', '.deb', '.rpm', '.workflow',
]);

const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;
const UNC = /^\\\\[^\\/\s]+[\\/]/;
// Characters that end a token: whitespace, quotes, brackets and shell metacharacters.
const TOKEN = /[^\s"'`<>|()[\]{}]+/g;
const TRAILING = /[.,;:!?]+$/;
const LINE_COLUMN = /(?::\d+){1,2}$/;

export function isAbsolutePath(path: string): boolean {
  return (path.startsWith('/') && !path.startsWith('//')) || WINDOWS_ABSOLUTE.test(path) || UNC.test(path);
}

/** `~/...` names one place whatever the session folder is; the bridge expands it. */
const isHomePath = (path: string): boolean => /^~[\\/]./.test(path);

function looksLikePath(token: string): boolean {
  if (token.length < 2 || token.includes('\0')) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(token)) return false; // a URL, not a path
  if (isAbsolutePath(token)) return /[^\\/]/.test(token.replace(/^[A-Za-z]:/, ''));
  // A relative path needs a separator and a name on both sides of the first one, or a ./ ../
  // prefix; "and/or" style words are filtered by the existence check afterwards.
  return /^\.{1,2}[\\/][^\\/]/.test(token) || /^[^\\/]+[\\/][^\\/]/.test(token);
}

/** Finds every token on a line that could be a path. Pure: no filesystem access. */
export function findPathCandidates(line: string): PathCandidate[] {
  const found: PathCandidate[] = [];
  for (const match of line.matchAll(TOKEN)) {
    let text = match[0];
    let start = match.index ?? 0;
    // `--out=/tmp/x` carries the path after the `=`.
    const assigned = /^[^=\\/]*=(.+)$/.exec(text);
    if (assigned) {
      start += text.length - assigned[1]!.length;
      text = assigned[1]!;
    }
    text = text.replace(TRAILING, '');
    // Compiler style `file.ts:12:3`: the link is the file, not the position.
    text = text.replace(LINE_COLUMN, '');
    if (!looksLikePath(text)) continue;
    found.push({ text, start, end: start + text.length, absolute: isAbsolutePath(text) || isHomePath(text) });
  }
  return found;
}

/** Joins a relative path onto a folder, keeping the folder's separator style. */
export function resolveAgainst(folder: string, relative: string): string {
  const windows = WINDOWS_ABSOLUTE.test(folder) || UNC.test(folder);
  const sep = windows ? '\\' : '/';
  const parts = folder.split(/[\\/]/);
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  for (const part of relative.split(/[\\/]/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length > 1) parts.pop();
      continue;
    }
    parts.push(part);
  }
  const joined = parts.join(sep);
  return parts.length === 1 ? joined + sep : joined;
}

/** The folder that holds a path. */
export function folderOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (index < 0) return path;
  const folder = trimmed.slice(0, index);
  if (folder === '') return trimmed[0]!;
  return /^[A-Za-z]:$/.test(folder) ? `${folder}${trimmed[index]}` : folder;
}

function extensionOf(path: string): string {
  const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

/** True when handing the path to the platform's default handler could run something. */
export function isRunnable(path: string, info: PathInfo): boolean {
  if (RUNNABLE_EXTENSIONS.has(extensionOf(path))) return true;
  return info.kind === 'file' && (info.mode & 0o111) !== 0;
}

/**
 * What a click on `path` may offer. A plain file opens itself or its folder; a folder opens itself; anything
 * that could run -- an executable, a script, a bundle -- offers only the folder that holds it.
 * A path that does not exist offers nothing.
 */
export async function getPathActions(path: string, stat: StatPath): Promise<PathAction[]> {
  const info = await stat(path);
  if (!info) return [];
  if (isRunnable(path, info)) return ['open-folder'];
  if (info.kind === 'file') return ['open-file', 'open-folder'];
  return ['open-folder'];
}

/** The path an action hands to `fs.open`. */
export function actionTarget(path: string, action: PathAction, info: PathInfo | null): string {
  if (action === 'open-file') return path;
  return info?.kind === 'directory' && !isRunnable(path, info) ? path : folderOf(path);
}

/** Maps a string index on a line to a 1-based terminal column, counting wide characters as two. */
function columnOf(line: string, index: number): number {
  return displayWidth(line.slice(0, index)) + 1;
}

export interface DetectOptions {
  /** The session folder relative paths are resolved against; without one they are not marked. */
  cwd: string | null;
  stat: StatPath;
  /** Buffer line number (1-based) the links belong to. */
  y?: number;
  activate?: (link: { path: string; text: string; event: MouseEvent }) => void;
}

/** The path links on one line of output. */
export async function detectPathLinks(line: string, options: DetectOptions): Promise<PathLink[]> {
  const { cwd, stat, y = 1, activate } = options;
  const links: PathLink[] = [];
  for (const candidate of findPathCandidates(line)) {
    let path = candidate.text;
    if (!candidate.absolute) {
      if (!cwd) continue;
      path = resolveAgainst(cwd, candidate.text);
      const info = await Promise.resolve().then(() => stat(path)).catch(() => null);
      if (!info) continue;
    }
    links.push({
      type: 'path',
      text: candidate.text,
      path,
      range: {
        start: { x: columnOf(line, candidate.start), y },
        end: { x: columnOf(line, candidate.end) - 1, y },
      },
      activate: event => activate?.({ path, text: candidate.text, event }),
    });
  }
  return links;
}

/**
 * An xterm.js link provider: `terminal.registerLinkProvider(createPathLinkProvider(terminal, ...))`.
 * The cwd is read per call because a session's folder is known only once it has been described.
 */
export function createPathLinkProvider(
  terminal: BufferSource,
  options: { getCwd: () => string | null; stat: StatPath; activate: DetectOptions['activate'] },
) {
  return {
    provideLinks(y: number, callback: (links: PathLink[] | undefined) => void): void {
      // xterm passes a 1-based y (its own OscLinkProvider reads lines.get(y - 1)); getLine is 0-based.
      const line = terminal.buffer.active.getLine(y - 1)?.translateToString(true) ?? '';
      detectPathLinks(line, { cwd: options.getCwd(), stat: options.stat, y, activate: options.activate })
        .then(links => callback(links.length > 0 ? links : undefined))
        .catch(() => callback(undefined));
    },
  };
}
