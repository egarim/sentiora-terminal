// Command blocks from a live emulator (T-SEN-13). The marks are written the way a shell writes
// them; the last tests run real shells through a real PTY with the shipped snippets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import xterm from '@xterm/headless';
import { CommandBlocks, MAX_BLOCKS, MAX_BLOCK_LINES, MAX_TOTAL_CHARS } from '../src/command-blocks.js';
import { createRealBackend } from './helpers/desktop.mjs';

const mark = kind => `\x1b]133;${kind}\x07`;
const prompt = `${mark('A')}$ ${mark('B')}`;
/** What a shell prints for one command; `typed` is the raw echo of the editing session. */
const run = (typed, output, code) => `${prompt}${typed}\r\n${mark('C')}${output}${mark(`D;${code}`)}`;

function emulator({ cols = 40, rows = 6, scrollback = 100 } = {}) {
  const terminal = new xterm.Terminal({ cols, rows, scrollback, allowProposedApi: true });
  const blocks = new CommandBlocks(terminal);
  return { terminal, blocks, write: data => new Promise(resolve => terminal.write(data, resolve)) };
}

test('a command becomes a block with its output and exit code', async () => {
  const { blocks, write } = emulator();
  await write(run('ls missing', 'no such file\r\n', 2));
  assert.deepEqual(blocks.list(), [
    { id: 1, command: 'ls missing', output: ['no such file'], exitCode: 2, complete: true, truncated: false },
  ]);
});

test('the command is what was on the line, not the keys that got it there', async () => {
  const { blocks, write } = emulator();
  await write(run('echoo\b\x1b[K hi', 'hi\r\n', 0));
  assert.equal(blocks.list()[0].command, 'echo hi');
});

test('output is what the screen kept: progress redraws and colours do not leak in', async () => {
  const { blocks, write } = emulator();
  await write(run('get', '10%\r50%\r\x1b[32m100%\x1b[0m\r\ndone', 0));
  assert.deepEqual(blocks.list()[0].output, ['100%', 'done']);
});

test('wrapped rows are joined back into one line', async () => {
  const { blocks, write } = emulator({ cols: 10 });
  await write(run('echo abcdefghij', 'abcdefghijklmnopqrstuvwxyz\r\n', 0));
  const [block] = blocks.list();
  assert.equal(block.command, 'echo abcdefghij');
  assert.deepEqual(block.output, ['abcdefghijklmnopqrstuvwxyz']);
});

test('a running command is reported as running, and the version changes at both ends', async () => {
  const { blocks, write } = emulator();
  assert.equal(blocks.version, 0);
  await write(`${prompt}sleep 9\r\n${mark('C')}`);
  assert.equal(blocks.version, 1);
  assert.deepEqual(blocks.last, { id: 1, exitCode: null, complete: false });
  assert.deepEqual([blocks.list()[0].complete, blocks.list()[0].exitCode], [false, null]);
  await write(mark('D;130'));
  assert.equal(blocks.version, 2);
  assert.deepEqual(blocks.last, { id: 1, exitCode: 130, complete: true });
  assert.deepEqual([blocks.list()[0].complete, blocks.list()[0].exitCode], [true, 130]);
});

test('an empty line or Ctrl+C at the prompt is not a command', async () => {
  const { blocks, write } = emulator();
  await write(`${mark('D;0')}${prompt}\r\n${mark('D;0')}${prompt}half typed^C\r\n${mark('D;130')}${prompt}`);
  assert.deepEqual(blocks.list(), []);
});

test('a full-screen program leaves no screen contents in its block', async () => {
  const { blocks, write } = emulator();
  await write(run('vim', `\x1b[?1049h\x1b[2J\x1b[Hfile contents${mark('A')}\x1b[?1049l`, 0));
  assert.deepEqual(blocks.list().map(b => [b.command, b.output, b.exitCode]), [['vim', [], 0]]);
});

test('clearing the screen does not invent output', async () => {
  const { blocks, write } = emulator();
  await write(`${'x\r\n'.repeat(4)}${run('clear', '\x1b[H\x1b[2J\x1b[3J', 0)}`);
  assert.deepEqual(blocks.list().map(b => [b.command, b.output, b.truncated]), [['clear', [], false]]);
});

test('output longer than the scrollback says that its start is missing', async () => {
  const { blocks, write } = emulator({ rows: 5, scrollback: 10 });
  await write(run('seq', Array.from({ length: 60 }, (_, i) => `${i}\r\n`).join(''), 0));
  const [block] = blocks.list();
  assert.equal(block.truncated, true);
  assert.equal(block.output.at(-1), '59');
  assert.ok(block.output.length < 60);
});

test('blocks are bounded in number, lines and total size', async () => {
  const many = emulator();
  for (let i = 0; i < MAX_BLOCKS + 5; i += 1) await many.write(run(`c${i}`, '', 0));
  assert.equal(many.blocks.list().length, MAX_BLOCKS);
  assert.equal(many.blocks.dropped, 5);
  assert.equal(many.blocks.list().at(-1).command, `c${MAX_BLOCKS + 4}`);

  const long = emulator({ cols: 200, scrollback: 2000 });
  const line = `${'y'.repeat(190)}\r\n`;
  for (let i = 0; i < 6; i += 1) await long.write(run('big', line.repeat(MAX_BLOCK_LINES + 50), 0));
  const kept = long.blocks.list();
  assert.ok(kept.every(b => b.output.length === MAX_BLOCK_LINES && b.truncated));
  assert.ok(kept.reduce((sum, b) => sum + b.output.join('\n').length, 0) <= MAX_TOTAL_CHARS);
  assert.ok(long.blocks.dropped > 0);
});

const snippet = name => fileURLToPath(new URL(`../shell-integration/${name}`, import.meta.url));
const bash = ['/bin/bash', '/usr/bin/bash'].find(path => existsSync(path));

test('real bash, real PTY: commands reach the desktop with their exit codes', { timeout: 60000, skip: (process.platform === 'win32' || !bash) && 'needs a POSIX bash' }, async () => {
  const backend = await createRealBackend();
  try {
    const { bridge } = backend;
    const session = await bridge.create({
      command: bash, args: ['--noprofile', '--rcfile', snippet('bash'), '-i'], cols: 80, rows: 10,
      shell: { id: 'bash', family: 'bash', promptPattern: null },
    });
    const id = session.sessionId;
    // Waits on the frame's version, which is the signal the UI uses, then fetches as the UI does.
    const until = async (count) => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const { snapshot } = bridge.attach(id);
        if (snapshot.blocksVersion > 0) {
          const list = await bridge.blocks(id);
          if (list.blocks.filter(b => b.complete).length >= count) return list;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw Error(`never saw ${count} finished commands`);
    };
    await bridge.waitUntil(id, observation => observation.screen.includes('$') || observation.screen.includes('#'), { timeoutMs: 20000 });
    // The typo is typed and corrected on purpose.
    await bridge.type(id, 'echoo\x7f one\r');
    await until(1);
    await bridge.type(id, 'false\r');
    const { blocks, setup } = await until(2);
    assert.deepEqual(blocks.map(b => [b.command, b.output, b.exitCode]), [['echo one', ['one'], 0], ['false', [], 1]]);
    assert.equal(setup.profile, '~/.bashrc');
    assert.ok(setup.line.includes('shell-integration'));
  } finally {
    await backend.shutdown();
  }
});

const zsh = ['/bin/zsh', '/usr/bin/zsh'].find(path => existsSync(path));

test('real zsh, real PTY: commands reach the desktop with their exit codes', { timeout: 60000, skip: (process.platform === 'win32' || !zsh) && 'needs zsh' }, async () => {
  const backend = await createRealBackend();
  try {
    const { bridge } = backend;
    // -f skips the machine's own startup files; the snippet is sourced by hand, as from ~/.zshrc.
    const { sessionId: id } = await bridge.create({ command: zsh, args: ['-f', '-i'], cols: 80, rows: 12, shell: { id: 'zsh', family: 'zsh', promptPattern: null } });
    const until = async count => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const list = await bridge.blocks(id);
        if (list.blocks.filter(b => b.complete).length >= count) return list;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw Error(`never saw ${count} finished commands: ${(await bridge.observe(id)).screen}`);
    };
    await bridge.waitUntil(id, observation => /[%#]/.test(observation.screen), { timeoutMs: 20000 });
    await bridge.type(id, `. '${snippet('zsh')}'\r`);
    await bridge.type(id, 'echoo\x7f one\r');
    await until(1);
    await bridge.type(id, 'false\r');
    const { blocks, setup } = await until(2);
    assert.deepEqual(blocks.map(b => [b.command, b.output, b.exitCode]), [['echo one', ['one'], 0], ['false', [], 1]]);
    assert.equal(setup.profile, '~/.zshrc');
  } finally {
    await backend.shutdown();
  }
});
