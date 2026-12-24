import { useEffect, useReducer, useRef, type CSSProperties } from 'react';
import { eventsBetween, nextMood, REST_AFTER, type Mood, type PaneSignals } from '../lib/mascot';
import type { PaneStatus } from '../lib/useTerminalSession';

const MOUTH: Record<Mood, string> = {
  idle: 'M86 126 h28',
  working: 'M90 127 h20',
  happy: 'M80 119 q20 23 40 0',
  shocked: 'M92 128 a8 7 0 1 0 16 0 a8 7 0 1 0 -16 0',
  asleep: 'M93 128 q7 5 14 0',
  lost: 'M84 128 q8 -9 16 0 t16 0',
};

/**
 * The mascot: a terminal cursor that grew legs.
 *
 * Decoration, so it is hidden from assistive technology and takes no clicks. Everything it reacts to
 * is also in words in the status bar. All motion is CSS, which the animation switch already stops.
 */
export function Mascot({ pane, intensity }: { pane: PaneStatus | null; intensity: number }) {
  const [mood, send] = useReducer(nextMood, 'idle');
  const previous = useRef<PaneSignals | null>(null);

  useEffect(() => {
    if (!pane) return;
    const events = eventsBetween(previous.current, pane);
    previous.current = pane;
    events.forEach(send);
  }, [pane]);

  // Typing and output keep it awake: the wait starts again whenever the screen changes.
  const revision = mood === 'idle' ? pane?.revision : undefined;
  useEffect(() => {
    const delay = REST_AFTER[mood];
    if (delay === undefined) return;
    const timer = window.setTimeout(() => send({ type: 'rested' }), delay);
    return () => window.clearTimeout(timer);
  }, [mood, revision]);

  const eye = mood === 'shocked' ? 17 : 12;
  return (
    <div className="mascot" data-mood={mood} aria-hidden="true" style={{ '--mascot-intensity': intensity } as CSSProperties}>
      <svg viewBox="0 0 200 250">
        <ellipse className="mascot__shadow" cx="100" cy="240" rx="58" ry="7" />
        <g className="mascot__body">
          <path className="mascot__limb" d="M72 200 v28 h-16 M128 200 v28 h16" />
          <rect className="mascot__shell" x="42" y="38" width="116" height="168" rx="13" />
          <rect className="mascot__face" x="56" y="64" width="88" height="80" rx="9" />
          <g className="mascot__eyes">
            {mood === 'asleep'
              ? <path className="mascot__line" d="M74 99 q8 6 16 0 M110 99 q8 6 16 0" />
              : <><ellipse cx="82" cy="96" rx={eye * 0.72} ry={eye} /><ellipse cx="118" cy="96" rx={eye * 0.72} ry={eye} /></>}
          </g>
          <path className="mascot__line" d={MOUTH[mood]} />
          <path className="mascot__limb mascot__arms" d={mood === 'happy' || mood === 'shocked' ? 'M42 150 L18 122 M158 150 L182 122' : 'M42 150 L24 176 M158 150 L176 176'} />
        </g>
        {mood === 'asleep' ? <text className="mascot__z" x="160" y="40">z</text> : null}
      </svg>
    </div>
  );
}
