// The reusable parts of an episode: palette, mascot, terminal window, captions.
import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Easing, interpolate, OffthreadVideo, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';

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

/** The mascot plus what it says. */
export const Narrator = ({ mood, color, children, delay = 10, row = false }: { mood: Mood; color?: string; children: ReactNode; delay?: number; row?: boolean }) => {
  const tall = useTall() || row; const pop = usePop(delay);
  return (
    <div style={{ display: 'flex', flexDirection: tall ? 'row' : 'column', alignItems: 'center', gap: tall ? 36 : 28 }}>
      <div style={{
        order: tall ? 2 : 0, position: 'relative', background: C.text, color: C.bg, borderRadius: 18, padding: tall ? '30px 36px' : '26px 32px',
        fontSize: tall ? 46 : 42, fontWeight: 700, lineHeight: 1.2, maxWidth: tall ? 620 : 480, transform: `scale(${pop})`, transformOrigin: tall ? 'left center' : 'center bottom',
      }}>
        {children}
        <div style={{ position: 'absolute', width: 26, height: 26, background: C.text, transform: 'rotate(45deg)', ...(tall ? { left: -11, top: '45%' } : { bottom: -11, left: '46%' }) }} />
      </div>
      <Mascot mood={mood} color={color} size={tall ? 240 : 250} />
    </div>
  );
};

/** Real footage: the top left of the app's terminal pane, cropped so the text is readable on a phone. */
const CROP = { x: 261, y: 99, w: 800, videoW: 1600 };
export const Footage = ({ clip, from, rate = 1, width, label, zoom = 1, focusY = 0, style }: { clip: string; from: number; rate?: number; width: number; label?: string; zoom?: number; focusY?: number; style?: CSSProperties }) => {
  const { fps } = useVideoConfig(); const s = (width / CROP.w) * zoom;
  return (
    <div style={{ width, height: width * 0.75, position: 'relative', overflow: 'hidden', background: C.bg, ...style }}>
      <OffthreadVideo muted src={staticFile(clip)} startFrom={Math.round(from * fps)} playbackRate={rate} style={{ position: 'absolute', width: CROP.videoW * s, left: -CROP.x * s, top: -(CROP.y + focusY) * s, maxWidth: 'none' }} />
      {label ? <div style={{ position: 'absolute', right: 20, bottom: 18, fontFamily: MONO, fontSize: 30, background: C.panel, border: `2px solid ${C.line}`, borderRadius: 8, padding: '6px 14px' }}>{label}</div> : null}
    </div>
  );
};

export const Window = ({ children, title = 'Sentiora' }: { children: ReactNode; title?: string }) => (
  <div style={{ borderRadius: 14, overflow: 'hidden', border: `2px solid ${C.line}`, background: C.panel }}>
    <div style={{ height: 52, display: 'flex', alignItems: 'center', padding: '0 20px', fontSize: 24, fontWeight: 600, color: C.grey }}>{title}</div>
    {children}
  </div>
);

/** Terminal on one side, narrator on the other; stacked when vertical. */
export const Split = ({ headline, window, narrator }: { headline: ReactNode; window: (width: number) => ReactNode; narrator: ReactNode }) => {
  const tall = useTall();
  return (
    <Stage>
      <div style={{ position: 'absolute', left: tall ? 50 : 80, right: tall ? 50 : 80, top: tall ? 170 : 54, fontSize: tall ? 76 : 64, fontWeight: 800, lineHeight: 1.08, letterSpacing: -1.5 }}>{headline}</div>
      <div style={{ position: 'absolute', left: tall ? 50 : 80, top: tall ? 420 : 160 }}><Window>{window(tall ? 976 : 1080)}</Window></div>
      <div style={{ position: 'absolute', ...(tall ? { left: 70, bottom: 190 } : { left: 1240, width: 600, bottom: 90, display: 'flex', justifyContent: 'center' }) }}>{narrator}</div>
    </Stage>
  );
};

export const ease = (frame: number, a: number, b: number, from = 0, to = 1) => interpolate(frame, [a, b], [from, to], { ...clamp, easing: Easing.inOut(Easing.cubic) });
