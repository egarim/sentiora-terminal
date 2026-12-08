// T-SEN-13: OSC 133 command blocks.
//
// parseOsc133 groups marked output into command blocks with exit codes and leaves unmarked
// output as classic lines. The snippets in shell-integration/ are what make a shell emit the
// marks; they are checked for the marks and the exit-code source, and bash/zsh ones are run
// for real when the shell is installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseOsc133, splitLines } from '../src/shell-integration.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const A = '\x1b]133;A\x07';
const B = '\x1b]133;B\x07';
const C = '\x1b]133;C\x07';
const D = code => `\x1b]133;D;${code}\x07`;

test('parses OSC 133 A/B/C/D into command block with exit code', () => {
  const input = `${A}printf hi${B}hi${D(0)}`;
  const { blocks, lines } = parseOsc133(input);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].command, 'printf hi');
  assert.equal(blocks[0].exitCode, 0);
  assert.deepEqual(blocks[0].output, ['hi']);
  assert.equal(blocks[0].start, 0);
  assert.equal(blocks[0].end, input.length);
  assert.equal(blocks[0].complete, true);
  assert.deepEqual(lines, []);
});

test('leaves unmarked output as classic lines', () => {
  const { blocks, lines } = parseOsc133('plain\r\noutput\r\n');
  assert.deepEqual(blocks, []);
  assert.deepEqual(lines, ['plain', 'output']);
});

test('groups multiple commands with non-zero exit codes', () => {
  const first = `${A}printf hi${B}hi\r\n${D(0)}`;
  const second = `${A}nosuchcmd${B}bash: nosuchcmd: command not found\r\n${D(127)}`;
  const { blocks, lines } = parseOsc133(first + second);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks.map(block => block.command), ['printf hi', 'nosuchcmd']);
  assert.deepEqual(blocks.map(block => block.exitCode), [0, 127]);
  assert.deepEqual(blocks[1].output, ['bash: nosuchcmd: command not found']);
  assert.deepEqual([blocks[0].start, blocks[0].end], [0, first.length]);
  assert.deepEqual([blocks[1].start, blocks[1].end], [first.length, first.length + second.length]);
  assert.deepEqual(lines, []);
});

test('shell snippets contain OSC 133 markers with exit code', () => {
  for (const [shell, exitVar] of [['bash', '$?'], ['zsh', '$?'], ['pwsh', '$LASTEXITCODE']]) {
    const source = readFileSync(`${root}shell-integration/${shell}`, 'utf8');
    assert.match(source, /133;A/, `${shell}: OSC 133;A marker`);
    assert.match(source, /133;D;/, `${shell}: OSC 133;D; exit-code marker`);
    assert.ok(source.includes(exitVar), `${shell}: exit code taken from ${exitVar}`);
    assert.match(source, /133;B/, `${shell}: OSC 133;B marker`);
    assert.match(source, /133;C/, `${shell}: OSC 133;C marker`);
  }
  // bash and zsh print D from the line that reads $?, before anything else can reset it.
  for (const shell of ['bash', 'zsh']) {
    const source = readFileSync(`${root}shell-integration/${shell}`, 'utf8');
    assert.match(source, /133;D;%s\\007' "\$\?"/, `${shell}: D carries $?`);
  }
  const pwsh = readFileSync(`${root}shell-integration/pwsh`, 'utf8');
  assert.match(pwsh, /\$global:LASTEXITCODE/);
  assert.match(pwsh, /133;D;\$code/);
});

test('with C the command is B..C and the prompt is not part of it', () => {
  const input = `${A}user@host$ ${B}ls\r\n${C}a\r\nb\r\n${D(2)}`;
  const { blocks, lines } = parseOsc133(input);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].command, 'ls');
  assert.deepEqual(blocks[0].output, ['a', 'b']);
  assert.equal(blocks[0].exitCode, 2);
  assert.deepEqual(lines, []);
});

test('a repainted prompt does not leak into the command', () => {
  // Captured from bash 5 with the snippet sourced: readline redrew `$ ` before `exit` was typed.
  const input = `${A}$ ${B}${' '.repeat(20)}\r$ ${B}exit\r\n${C}${D(0)}`;
  const { blocks } = parseOsc133(input);
  assert.equal(blocks[0].command, 'exit');
});

test('ST terminates a mark as well as BEL', () => {
  const st = kind => `\x1b]133;${kind}\x1b\\`;
  const { blocks } = parseOsc133(`${st('A')}true${st('B')}${st('D;0')}`);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].command, 'true');
  assert.equal(blocks[0].exitCode, 0);
});

test('unmarked output around blocks stays classic and in order', () => {
  const input = `before\r\n${A}echo x${B}x\r\n${D(0)}after\r\n`;
  const { blocks, lines } = parseOsc133(input);
  assert.equal(blocks.length, 1);
  assert.deepEqual(lines, ['before', 'after']);
});

test('a block with no D yet is reported as running', () => {
  const { blocks, lines } = parseOsc133(`${A}sleep 9${B}${C}partial`);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].complete, false);
  assert.equal(blocks[0].exitCode, null);
  assert.deepEqual(blocks[0].output, ['partial']);
  assert.deepEqual(lines, []);
});

test('a D with no A, and the first prompt D, make no block', () => {
  const { blocks, lines } = parseOsc133(`${D(0)}${A}$ ${B}`);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].complete, false);
  assert.deepEqual(parseOsc133(`x\n${D(1)}y\n`), { blocks: [], lines: ['x', 'y'] });
});

test('splitLines keeps empty lines in the middle', () => {
  assert.deepEqual(splitLines('a\n\nb\n'), ['a', '', 'b']);
  assert.deepEqual(splitLines(''), []);
});

// Run the real snippets when the shell exists: the marks they print must parse into a block
// carrying the command's actual exit code.
for (const shell of ['bash', 'zsh']) {
  const present = spawnSync(shell, ['-c', 'exit 0']).status === 0;
  test(`${shell} snippet emits marks that parse into a block with the exit code`, { skip: !present && `${shell} not installed` }, () => {
    // Drive the hooks by hand: a non-interactive shell runs no prompt. `-i` would need a tty.
    const script = shell === 'bash'
      ? `PS1='$ '; eval "$(sed -n '/^__sentiora_precmd()/,/^}/p' shell-integration/bash)"
         __sentiora_precmd; printf 'false'; printf '\\033]133;C\\007'; false; __sentiora_precmd`
      : `PS1='$ '; eval "$(sed -n '/^__sentiora_precmd()/,/^}/p;/^__sentiora_preexec()/,/^}/p' shell-integration/zsh)"
         __sentiora_precmd; printf 'false'; __sentiora_preexec; false; __sentiora_precmd`;
    const result = spawnSync(shell, ['-c', script], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const { blocks } = parseOsc133(result.stdout);
    const done = blocks.filter(block => block.complete);
    assert.equal(done.length, 1, JSON.stringify(result.stdout));
    assert.equal(done[0].command, 'false');
    assert.equal(done[0].exitCode, 1);
  });
}
