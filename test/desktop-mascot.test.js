// The mascot's state machine (issue #7): moods come only from what the runtime reported.
import test from 'node:test';
import assert from 'node:assert/strict';
import { eventsBetween, nextMood } from '../apps/desktop/ui/lib/mascot.ts';

const pane = (patch = {}) => ({ connected: true, backendLost: null, exit: null, lastCommand: null, ...patch });
const command = (id, exitCode = null, complete = exitCode !== null) => ({ id, exitCode, complete });
const feel = (mood, previous, next) => eventsBetween(previous, next).reduce(nextMood, mood);

test('a command is watched, then judged by its exit code', () => {
  const working = pane({ lastCommand: command(1) });
  assert.equal(feel('idle', pane(), working), 'working');
  assert.equal(feel('working', working, pane({ lastCommand: command(1, 0) })), 'happy');
  assert.equal(feel('working', working, pane({ lastCommand: command(1, 9) })), 'shocked');
});

test('Ctrl+C and an unreported exit code are not failures', () => {
  const working = pane({ lastCommand: command(1) });
  assert.equal(feel('working', working, pane({ lastCommand: command(1, 130) })), 'idle');
  assert.equal(feel('working', working, pane({ lastCommand: command(1, null, true) })), 'idle');
});

test('a command that started and finished between two frames is still judged', () => {
  assert.equal(feel('idle', pane({ lastCommand: command(1, 0) }), pane({ lastCommand: command(2, 1) })), 'shocked');
});

test('output without a command event changes nothing', () => {
  const same = pane({ lastCommand: command(3, 0) });
  assert.deepEqual(eventsBetween(same, { ...same, lastCommand: { ...same.lastCommand }, revision: 99 }), []);
});

test('opening a pane does not react to what already happened there', () => {
  const past = pane({ lastCommand: command(7, 1) });
  assert.equal(feel('idle', null, past), 'idle');
  assert.equal(feel('lost', pane({ connected: false }), past), 'idle');
  assert.equal(feel('idle', null, pane({ lastCommand: command(8) })), 'working', 'a command still running is news');
});

test('a lost connection and a closed shell win over the command', () => {
  const working = pane({ lastCommand: command(1) });
  assert.equal(feel('working', working, { ...working, connected: false }), 'lost');
  assert.equal(feel('working', working, { ...working, backendLost: 'runtime host lost' }), 'lost');
  assert.equal(feel('working', working, { ...working, exit: { exitCode: 0 } }), 'asleep');
});

test('moods wear off, and an unknown event is ignored (U09)', () => {
  assert.equal(nextMood('happy', { type: 'rested' }), 'idle');
  assert.equal(nextMood('shocked', { type: 'rested' }), 'idle');
  assert.equal(nextMood('idle', { type: 'rested' }), 'asleep');
  assert.equal(nextMood('working', { type: 'rested' }), 'working');
  assert.equal(nextMood('working', { type: 'agent.levitated' }), 'working');
});
