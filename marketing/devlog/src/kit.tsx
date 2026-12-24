// The reusable parts of an episode: palette, mascot, terminal window, captions.
import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Easing, Freeze, interpolate, OffthreadVideo, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';

export const C = {
  bg: '#101216', panel: '#191c23', line: '#363b47', text: '#eceef2', grey: '#8b909c', dim: '#5b606c',
  purple: '#c9a7ff', green: '#a8e06e', red: '#ff6b70', amber: '#f2b25c', blue: '#8fb0ff', paper: '#ecdcb4', ink: '#33261a',
};
export const SANS = 'Inter, "Noto Sans", sans-serif';
export const MONO = '"Ubuntu Sans Mono", "DejaVu Sans Mono", monospace';
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

export const useTall = () => { const { width, height } = useVideoConfig(); return height > width; };

export const usePop = (delay = 0) => {
  const frame = useCurrentFrame(); const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping: 15, stiffness: 170 } });
};

export const Stage = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => (
  <AbsoluteFill style={{ background: C.bg, color: C.text, fontFamily: SANS, ...style }}>{children}</AbsoluteFill>
);

export type Mood = 'flat' | 'shock' | 'smug' | 'happy';

/** The mascot is a terminal cursor that grew legs. Grey until colour works. */
export const Mascot = ({ mood, color = C.grey, size }: { mood: Mood; color?: string; size: number }) => {
  const frame = useCurrentFrame();
  const hop = mood === 'happy' ? Math.abs(Math.sin(frame / 5)) * 18 : Math.sin(frame / 14) * 3;
  const blink = frame % 95 < 4 ? 0.1 : 1;
  const eye = mood === 'shock' ? 17 : 12;
  const look = mood === 'smug' ? 5 : 0;
  const step = mood === 'happy' ? Math.sin(frame / 5) * 6 : 0;
  return (
    <svg viewBox="0 0 200 250" width={size} height={size * 1.25} style={{ overflow: 'visible' }}>
      <ellipse cx="100" cy="240" rx={62 - hop} ry="7" fill="#000" opacity="0.4" />
      <g transform={`translate(0 ${-hop})`}>
        <path d={`M72 200 v${28 + step} h-16 M128 200 v${28 - step} h16`} stroke={color} strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <rect x="42" y="38" width="116" height="168" rx="13" fill={color} />
        <rect x="56" y="64" width="88" height="80" rx="9" fill={C.bg} />
        <g fill={C.text}>
          <ellipse cx={82 + look} cy="96" rx={eye * 0.72} ry={eye * blink} />
          <ellipse cx={118 + look} cy="96" rx={eye * 0.72} ry={eye * blink} />
        </g>
        {mood === 'smug' ? <path d="M68 81 h26 M106 81 h26" stroke={C.bg} strokeWidth="13" /> : null}
        <path
          d={{ flat: 'M86 126 h28', shock: 'M92 128 a8 7 0 1 0 16 0 a8 7 0 1 0 -16 0', smug: 'M86 127 q18 6 28 -5', happy: 'M80 119 q20 23 40 0' }[mood]}
          stroke={C.text} strokeWidth="6" strokeLinecap="round" fill="none"
        />
        <path d={mood === 'happy' ? 'M42 150 L18 122 M158 150 L182 122' : 'M42 150 L24 176 M158 150 L176 176'} stroke={color} strokeWidth="11" strokeLinecap="round" />
      </g>
    </svg>
  );
};

/** Real footage: the top left of the app's terminal pane, cropped so the text is readable on a phone. */
const CROP = { x: 261, y: 99, w: 800, videoW: 1600 };
/** `hold` is the second of the clip to freeze on, so a finished screen can stay up while it is explained. */
export const Footage = ({ clip, from, hold, rate = 1, width, height, zoom = 1, focusY = 0, label }: { clip: string; from: number; hold?: number; rate?: number; width: number; height: number; zoom?: number; focusY?: number; label?: string }) => {
  const { fps } = useVideoConfig(); const s = (width / CROP.w) * zoom;
  const stop = hold === undefined ? Infinity : Math.round(((hold - from) / rate) * fps);
  return (
    <div style={{ width, height, position: 'relative', overflow: 'hidden', background: C.bg }}>
      <Freeze frame={Number.isFinite(stop) ? stop : 0} active={frame => frame >= stop}>
        <OffthreadVideo muted src={staticFile(clip)} startFrom={Math.round(from * fps)} playbackRate={rate} style={{ position: 'absolute', width: CROP.videoW * s, left: -CROP.x * s, top: -(CROP.y + focusY) * s, maxWidth: 'none' }} />
      </Freeze>
      {label ? <div style={{ position: 'absolute', right: 18, bottom: 16, fontFamily: MONO, fontSize: 28, background: C.panel, border: `2px solid ${C.line}`, borderRadius: 8, padding: '5px 14px' }}>{label}</div> : null}
    </div>
  );
};

export const Panel = ({ title, width, height, children }: { title: string; width: number; height: number; children: ReactNode }) => (
  <div style={{ width, borderRadius: 12, overflow: 'hidden', border: `2px solid ${C.line}`, background: '#14161b', boxSizing: 'content-box' }}>
    <div style={{ height: 50, display: 'flex', alignItems: 'center', padding: '0 22px', fontSize: 24, fontFamily: MONO, color: C.grey, background: C.panel }}>{title}</div>
    <div style={{ height, position: 'relative', overflow: 'hidden' }}>{children}</div>
  </div>
);

const TOKEN = /(\/\/.*$)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(\$\{e\}\d+m)|\b(const|return|async|await|case|test|expect|new|true|false|null|this)\b|([A-Za-z_]\w*)(?=\()/g;
const paint = (text: string): ReactNode[] => {
  const out: ReactNode[] = []; let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    out.push(text.slice(at, m.index));
    const color = m[1] ? C.grey : m[2] ? C.green : m[3] ? C.amber : m[4] ? C.purple : C.blue;
    out.push(<span key={m.index} style={{ color }}>{m[0]}</span>);
    at = m.index + m[0].length;
  }
  return [...out, text.slice(at)];
};

/**
 * Real code. A line starting with `+` or `-` is a diff line. `steps` lists which lines are being
 * talked about from which frame on; the others dim.
 */
export const Code = ({ lines, steps, size }: { lines: string[]; steps: [frame: number, first: number, last: number][]; size: number }) => {
  const frame = useCurrentFrame(); const step = [...steps].reverse().find(([from]) => frame >= from);
  const mix = step ? ease(frame, step[0], step[0] + 10) : 0;
  return (
    <div style={{ padding: '20px 0', fontFamily: MONO, fontSize: size, lineHeight: 1.52, whiteSpace: 'pre' }}>
      {lines.map((line, i) => {
        const sign = /^[+-] /.test(line) ? line[0] : ' '; const on = step && i >= step[1] && i <= step[2];
        const tint = sign === '+' ? 'rgba(168,224,110,0.15)' : sign === '-' ? 'rgba(255,107,112,0.15)' : on ? 'rgba(143,176,255,0.13)' : 'transparent';
        return (
          <div key={i} style={{ minHeight: '1.52em', padding: '0 22px', background: tint, opacity: !step || on ? 1 : 1 - 0.62 * mix }}>
            <span style={{ color: sign === '+' ? C.green : sign === '-' ? C.red : 'transparent' }}>{sign} </span>{paint(/^[+-] /.test(line) || line.startsWith('  ') ? line.slice(2) : line)}
          </div>
        );
      })}
    </div>
  );
};

/** Text output copied from a real run: the command types itself, then the output appears. */
export const Output = ({ command, lines, size, delay = 10 }: { command: string; lines: ReactNode[]; size: number; delay?: number }) => {
  const frame = useCurrentFrame(); const typed = Math.max(0, Math.floor((frame - delay) * 1.2)); const done = delay + command.length / 1.2 + 14;
  return (
    <div style={{ padding: '20px 24px', fontFamily: MONO, fontSize: size, lineHeight: 1.52, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      <div><span style={{ color: C.purple }}>$ </span>{command.slice(0, typed)}</div>
      {frame > done ? lines.map((line, i) => <div key={i} style={{ marginTop: 10 }}>{line}</div>) : null}
    </div>
  );
};

/** One slide: title, code beside the result, and one sentence. Stacked when vertical. */
export const Slide = ({ title, file, lines, steps, result, resultTitle, note, noteAt = 60, mood = 'flat', color, page }: {
  title: string; file: string; lines: string[]; steps: [frame: number, first: number, last: number][]; result: (width: number, height: number, tall: boolean) => ReactNode; resultTitle: string;
  note: ReactNode; noteAt?: number; mood?: Mood; color?: string; page: string;
}) => {
  const tall = useTall(); const pop = ease(useCurrentFrame(), noteAt, noteAt + 14);
  const box = tall ? { code: [976, 580], out: [976, 620] } : { code: [980, 590], out: [736, 590] };
  // As large as fits: the font's advance is 0.55 em, and every line has a two character gutter.
  const longest = Math.max(...lines.map(line => line.length)) + 1;
  const size = Math.floor(Math.min(36, (box.code[0]! - 44) / (0.55 * longest), (box.code[1]! - 40) / (1.52 * lines.length)));
  return (
    <Stage style={{ padding: tall ? '120px 50px 0' : '58px 80px 0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div style={{ fontSize: tall ? 66 : 62, fontWeight: 750, letterSpacing: -1.5 }}>{title}</div>
        <div style={{ fontSize: 28, color: C.grey, flexShrink: 0 }}>{page}</div>
      </div>
      <div style={{ display: 'flex', flexDirection: tall ? 'column' : 'row', gap: tall ? 28 : 36, marginTop: tall ? 40 : 38 }}>
        <Panel title={file} width={box.code[0]!} height={box.code[1]!}><Code lines={lines} steps={steps} size={size} /></Panel>
        <Panel title={resultTitle} width={box.out[0]!} height={box.out[1]!}>{result(box.out[0]!, box.out[1]!, tall)}</Panel>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 34, marginTop: tall ? 40 : 34 }}>
        <Mascot mood={mood} color={color} size={tall ? 130 : 112} />
        <div style={{ opacity: pop, fontSize: tall ? 42 : 40, fontWeight: 550, lineHeight: 1.3, maxWidth: tall ? 800 : 1560, textWrap: 'balance' }}>{note}</div>
      </div>
    </Stage>
  );
};

export const ease = (frame: number, a: number, b: number, from = 0, to = 1) => interpolate(frame, [a, b], [from, to], { ...clamp, easing: Easing.inOut(Easing.cubic) });
