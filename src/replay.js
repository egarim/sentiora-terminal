#!/usr/bin/env node
// Prints a durable recording as plain text (T-SEN-09): what was recorded -- command, folder,
// times, exit code -- and the final screen its bytes reconstruct.
//
//   node src/replay.js <recording or recording.meta.json> [--cols N] [--rows N]
//
// The screen is rebuilt through replayFromFile, the same path as every other replay, so what
// this prints is what a consumer replaying the file would see. The metadata does not store the
// terminal size, so it is 80x24 unless given; trailing blank rows are not printed.
//
// Exit codes: 0 printed, 1 the recording could not be read, 2 usage.

import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import xterm from '@xterm/headless';
import { replayFromFile, readDurableRecording } from './recording.js';

const { Terminal } = xterm;

const USAGE = 'usage: node src/replay.js <recording or recording.meta.json> [--cols N] [--rows N]';

export function parseArgs(argv) {
  const options = { path: null, cols: 80, rows: 24 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--cols' || arg === '--rows') {
      const value = Number(argv[i + 1]);
      // The same bounds replayRecording applies to a snapshot's geometry.
      const max = arg === '--cols' ? 300 : 150;
      if (!Number.isInteger(value) || value < 2 || value > max) throw Error(`Invalid ${arg}`);
      options[arg.slice(2)] = value;
      i += 1;
    } else if (!options.path && !arg.startsWith('--')) {
      options.path = arg;
    } else {
      throw Error(`Unexpected argument: ${arg}`);
    }
  }
  if (!options.path) throw Error('A recording path is required');
  return options;
}

const show = value => value === null || value === undefined ? '(unknown)' : String(value);

// The command line exactly as recorded, words joined by spaces: a rendering for people,
// not a string to paste into a shell.
export const commandLine = ({ command, args }) => command === null ? null : [command, ...(args ?? [])].join(' ');

export async function renderRecording(path, { cols = 80, rows = 24 } = {}) {
  const recording = readDurableRecording(path);
  const replay = await replayFromFile(recording.path, { Terminal, cols, rows });
  const lines = replay.screen.screen.split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const status = replay.complete ? 'complete' : replay.overflow ? 'incomplete (overflowed)' : 'incomplete';
  return [
    `Recording: ${recording.path}`,
    `Command:   ${show(commandLine(recording))}`,
    `Folder:    ${show(recording.cwd)}`,
    `Started:   ${show(recording.startedAt)}`,
    `Ended:     ${show(recording.endedAt)}`,
    `Exit code: ${show(recording.exitCode)}`,
    `Status:    ${status}, ${recording.data.length} bytes`,
    `--- final screen (${replay.screen.cols}x${replay.screen.rows}) ---`,
    ...lines,
    '--- end ---',
    '',
  ].join('\n');
}

async function main(argv) {
  let options;
  try { options = parseArgs(argv); } catch (error) {
    process.stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  try {
    process.stdout.write(await renderRecording(options.path, options));
    return 0;
  } catch (error) {
    process.stderr.write(`Cannot replay ${options.path}: ${error.message}\n`);
    return 1;
  }
}

const invokedDirectly = (() => {
  try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();
if (invokedDirectly) process.exitCode = await main(process.argv.slice(2));
