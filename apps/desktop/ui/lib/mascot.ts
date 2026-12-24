// What the mascot feels, as a pure state machine (issue #7).
//
// It moves only on typed events, and each event comes from something the runtime reported: a shell
// mark, an exit, a lost connection. Nothing is guessed from what a program printed. Agent and
// approval events from #7 are absent because nothing authenticated reports them yet.
import type { ExitInfo, LastCommand } from './types';

export type Mood = 'idle' | 'working' | 'happy' | 'shocked' | 'asleep' | 'lost';

export type MascotEvent =
  | { type: 'command.started' }
  | { type: 'command.finished'; exitCode: number | null }
  | { type: 'session.closed' }
  | { type: 'connection.changed'; connected: boolean; running: boolean }
  /** Time passed in this mood without anything happening. */
  | { type: 'rested' };

/** The parts of a pane's status the mascot looks at. */
export interface PaneSignals {
  connected: boolean;
  backendLost: string | null;
  exit: ExitInfo | null;
  lastCommand: LastCommand | null;
}

/** How long a mood lasts before `rested`, in ms. The others wait for an event. */
export const REST_AFTER: Partial<Record<Mood, number>> = { happy: 1800, shocked: 3500, idle: 60_000 };

/** Ctrl+C: stopping a command is a decision, not a failure. */
const INTERRUPTED = 130;

const online = (pane: PaneSignals) => pane.connected && !pane.backendLost;
const running = (pane: PaneSignals) => pane.lastCommand !== null && !pane.lastCommand.complete;

/**
 * What happened between two statuses. Works on state rather than on a queue of messages, because
 * frames are coalesced: a command that started and finished between two of them is still one
 * `command.finished`, and a burst of output is no event at all.
 */
export function eventsBetween(previous: PaneSignals | null, next: PaneSignals): MascotEvent[] {
  const wasOnline = previous !== null && online(previous);
  if (!online(next)) return wasOnline ? [{ type: 'connection.changed', connected: false, running: false }] : [];
  if (next.exit) return wasOnline && previous.exit ? [] : [{ type: 'session.closed' }];
  // What ran before this pane was on screen is history, not news.
  if (!wasOnline) return [{ type: 'connection.changed', connected: true, running: running(next) }];
  const before = previous.lastCommand, now = next.lastCommand;
  if (!now || (before?.id === now.id && before.complete === now.complete)) return [];
  return [now.complete ? { type: 'command.finished', exitCode: now.exitCode } : { type: 'command.started' }];
}

export function nextMood(mood: Mood, event: MascotEvent): Mood {
  switch (event.type) {
    case 'command.started': return 'working';
    case 'command.finished':
      if (event.exitCode === 0) return 'happy';
      return event.exitCode === null || event.exitCode === INTERRUPTED ? 'idle' : 'shocked';
    case 'session.closed': return 'asleep';
    case 'connection.changed': return !event.connected ? 'lost' : event.running ? 'working' : 'idle';
    case 'rested': return mood === 'happy' || mood === 'shocked' ? 'idle' : mood === 'idle' ? 'asleep' : mood;
    // An event from a newer runtime: carry on as before.
    default: return mood;
  }
}
