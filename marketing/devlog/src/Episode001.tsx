import type { ReactNode } from 'react';
import { AbsoluteFill, Series, useCurrentFrame } from 'remotion';
import { C, ease, Footage, Mascot, MONO, Narrator, Split, Stage, usePop, useTall } from './kit';

// Every number and file name here is from the real run on 2026-12-24; see episodes/001/day.md.
const SCENES: [number, () => ReactNode][] = [
  [130, ColdOpen], [95, Title], [140, Facts], [195, Wiring], [160, Wanted], [235, Reveal], [165, Click], [150, Score], [130, Cliffhanger],
];
export const EPISODE_001_FRAMES = SCENES.reduce((sum, [frames]) => sum + frames, 0);
export const Episode001 = () => (
  <Series>{SCENES.map(([frames, Scene]) => <Series.Sequence key={Scene.name} durationInFrames={frames}><Scene /></Series.Sequence>)}</Series>
);

function ColdOpen() {
  return <Split headline="Our terminal now supports color."
    window={w => <Footage clip="before.mp4" from={2.5} width={w} />}
    narrator={<Narrator mood="flat" delay={62}>Breathtaking.</Narrator>} />;
}

function Title() {
  const tall = useTall(); const pop = usePop(4);
  return (
    <Stage style={{ justifyContent: 'center', padding: tall ? 70 : 140 }}>
      <div style={{ display: 'flex', flexDirection: tall ? 'column' : 'row', alignItems: tall ? 'flex-start' : 'center', gap: tall ? 60 : 110 }}>
        <div style={{ transform: `scale(${pop})` }}><Mascot mood="smug" size={tall ? 330 : 360} /></div>
        <div>
          <div style={{ fontFamily: MONO, fontSize: tall ? 40 : 38, color: C.grey, marginBottom: 22 }}>A terminal builds itself. Day 1</div>
          <div style={{ fontSize: tall ? 116 : 122, fontWeight: 800, lineHeight: 1, letterSpacing: -4 }}>The terminal<br />discovers color</div>
        </div>
      </div>
    </Stage>
  );
}

function Row({ delay, ok, children }: { delay: number; ok: boolean; children: ReactNode }) {
  const pop = usePop(delay); const tall = useTall();
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 34, opacity: pop, transform: `translateX(${(1 - pop) * -40}px)`, fontSize: tall ? 60 : 72, fontWeight: 700, lineHeight: 1.25 }}>
      <span style={{ fontFamily: MONO, width: tall ? 130 : 160, flexShrink: 0, color: ok ? C.text : C.bg, background: ok ? 'transparent' : C.text, textAlign: 'center', borderRadius: 8 }}>{ok ? 'yes' : 'no'}</span>
      <span>{children}</span>
    </div>
  );
}

function Facts() {
  const tall = useTall();
  return (
    <Stage style={{ justifyContent: 'center', padding: tall ? 60 : 140 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: tall ? 52 : 40 }}>
        <Row delay={4} ok>Code written?</Row>
        <Row delay={26} ok>Code merged?</Row>
        <Row delay={48} ok>397 tests passing?</Row>
        <Row delay={82} ok={false}>Any actual color?</Row>
      </div>
      <div style={{ position: 'absolute', right: tall ? 90 : 160, bottom: tall ? 200 : 110 }}><Mascot mood="flat" size={tall ? 260 : 280} /></div>
    </Stage>
  );
}

const PARTS = [['Runtime', 'makes the colors'], ['Bridge', 'carries the colors'], ['Screen', 'paints the colors']] as const;

function Wiring() {
  const tall = useTall(); const frame = useCurrentFrame(); const swing = Math.sin(frame / 9) * 10; const gaps = usePop(80);
  return (
    <Stage>
      <div style={{ position: 'absolute', left: tall ? 60 : 110, right: 60, top: tall ? 170 : 90, fontSize: tall ? 74 : 72, fontWeight: 800, letterSpacing: -2, lineHeight: 1.08 }}>Three parts. Each one tested. Each one perfect.</div>
      <div style={{ position: 'absolute', left: tall ? 110 : 110, right: tall ? 110 : 110, top: tall ? 460 : 340, display: 'flex', flexDirection: tall ? 'column' : 'row', alignItems: 'stretch' }}>
        {PARTS.map(([name, job], i) => (
          <div key={name} style={{ display: 'contents' }}>
            {i ? (
              <svg viewBox="0 0 200 170" style={{ width: tall ? '100%' : 210, height: tall ? 150 : 230, flexShrink: 0, opacity: gaps, overflow: 'visible' }}>
                <g transform={tall ? 'rotate(90 100 85)' : undefined} stroke={C.grey} strokeWidth="9" strokeLinecap="round" fill="none">
                  <path d={`M0 85 C30 85 45 90 ${58} ${118 + swing}`} /><path d={`M200 85 C170 85 155 90 142 ${118 - swing}`} />
                  <path d={`M46 ${120 + swing} h26 M50 ${120 + swing} v20 M67 ${120 + swing} v20`} /><path d={`M128 ${120 - swing} h28 v18 h-28 z`} />
                </g>
              </svg>
            ) : null}
            <Part name={name} job={job} delay={6 + i * 18} />
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', ...(tall ? { left: 70, bottom: 150 } : { left: 620, bottom: 70 }) }}>
        <Narrator mood="shock" delay={95} row>Nobody plugged them in.</Narrator>
      </div>
    </Stage>
  );
}

function Part({ name, job, delay }: { name: string; job: string; delay: number }) {
  const pop = usePop(delay);
  return (
    <div style={{ flex: 1, background: C.panel, border: `3px solid ${C.line}`, borderRadius: 16, padding: '30px 34px', transform: `scale(${pop})` }}>
      <div style={{ fontSize: 52, fontWeight: 800 }}>{name}</div>
      <div style={{ fontSize: 34, color: C.grey, margin: '6px 0 22px' }}>{job}</div>
      <div style={{ fontFamily: MONO, fontSize: 34 }}>PASS</div>
    </div>
  );
}

function Wanted() {
  const tall = useTall(); const pop = usePop(2); const stamp = usePop(70);
  const poster = (
    <div style={{ width: 800, background: C.paper, color: C.ink, padding: '40px 54px 48px', transform: `rotate(-2.2deg) scale(${pop})`, textAlign: 'center', position: 'relative', fontFamily: '"DejaVu Serif", "Noto Serif", serif' }}>
      <div style={{ fontSize: 122, fontWeight: 900, letterSpacing: 4, marginRight: -4, lineHeight: 1 }}>WANTED</div>
      <div style={{ fontSize: 34, margin: '12px 0 24px' }}>for impersonating a working feature</div>
      <div style={{ border: `6px solid ${C.ink}`, padding: '58px 0', fontFamily: MONO, fontSize: 76, fontWeight: 700 }}>styledFrame()</div>
      <div style={{ fontSize: 40, fontWeight: 700, margin: '28px 0 12px' }}>Written. Tested. Never called.</div>
      <div style={{ fontSize: 32, marginBottom: 128 }}>Last seen hiding in <span style={{ fontFamily: MONO }}>src/session.js:193</span></div>
      <div style={{ position: 'absolute', right: 26, bottom: 24, transform: `rotate(-9deg) scale(${2 - stamp})`, opacity: stamp, color: '#b3261e', border: '8px solid #b3261e', borderRadius: 10, padding: '8px 26px', fontFamily: SANS_HEAVY, fontWeight: 900, fontSize: 70, background: C.paper }}>CAUGHT</div>
    </div>
  );
  return (
    <Stage style={{ justifyContent: 'center', alignItems: 'center', flexDirection: tall ? 'column' : 'row', gap: tall ? 90 : 120 }}>
      {poster}
      <Narrator mood="smug" delay={88}>The tests used a stunt double.</Narrator>
    </Stage>
  );
}
const SANS_HEAVY = 'Inter, sans-serif';

function Reveal() {
  const frame = useCurrentFrame(); const wipe = ease(frame, 95, 135, 0, 100); const lit = frame > 118;
  return <Split
    headline={<>So we <span style={{ color: lit ? C.purple : C.text }}>plugged it in.</span></>}
    window={w => (
      <div style={{ position: 'relative' }}>
        <Footage clip="before.mp4" from={2.5} width={w} label="before" />
        <AbsoluteFill style={{ clipPath: `inset(0 ${100 - wipe}% 0 0)` }}><Footage clip="after.mp4" from={2.5} width={w} label="after" /></AbsoluteFill>
        {wipe > 0 && wipe < 100 ? <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${wipe}%`, width: 6, background: C.text }} /> : null}
      </div>
    )}
    narrator={lit ? <Narrator key="lit" mood="happy" color={C.purple} delay={120}>I have a favorite color! It is all of them!</Narrator> : <Narrator key="grey" mood="flat" delay={8}>I'll believe it when I see it.</Narrator>} />;
}

function Click() {
  const frame = useCurrentFrame();
  return <Split headline={<>Files are <span style={{ color: C.blue }}>clickable</span> now, too.</>}
    window={w => <Footage clip="after.mp4" from={7.6} rate={0.85} width={w} zoom={ease(frame, 12, 45, 1, 1.75)} focusY={ease(frame, 12, 45, 0, 262)} />}
    narrator={<Narrator mood="smug" color={C.purple} delay={85}>Scripts only offer their folder. I've seen things.</Narrator>} />;
}

function Score() {
  const tall = useTall();
  const items: [string, string, string][] = [['401', 'tests passing, 0 failing', C.green], ['2', 'features finally plugged in', C.purple], ['3', 'new browser tests, no stunt doubles', C.blue]];
  return (
    <Stage style={{ justifyContent: 'center', padding: tall ? 70 : 140 }}>
      <div style={{ fontSize: tall ? 66 : 60, fontWeight: 800, marginBottom: tall ? 70 : 44 }}>Day 1 scoreboard</div>
      {items.map(([n, label, color], i) => <ScoreRow key={label} n={n} label={label} color={color} delay={8 + i * 22} />)}
      <div style={{ fontSize: 30, color: C.grey, marginTop: 40 }}>Full suite on Linux x64. 37 tests skipped on this machine.</div>
    </Stage>
  );
}
function ScoreRow({ n, label, color, delay }: { n: string; label: string; color: string; delay: number }) {
  const pop = usePop(delay); const tall = useTall();
  return (
    <div style={{ display: 'flex', flexDirection: tall ? 'column' : 'row', alignItems: tall ? 'flex-start' : 'baseline', gap: tall ? 4 : 50, opacity: pop, marginBottom: tall ? 46 : 8 }}>
      <span style={{ fontSize: tall ? 190 : 170, fontWeight: 800, lineHeight: 1.1, color, width: tall ? undefined : 340, letterSpacing: -6 }}>{n}</span>
      <span style={{ fontSize: tall ? 52 : 56, fontWeight: 600 }}>{label}</span>
    </div>
  );
}

function Cliffhanger() {
  const tall = useTall(); const second = usePop(48);
  return (
    <Stage style={{ justifyContent: 'center', padding: tall ? 70 : 140 }}>
      <div style={{ fontFamily: MONO, fontSize: 40, color: C.grey, marginBottom: 24 }}>Next time</div>
      <div style={{ fontSize: tall ? 104 : 116, fontWeight: 800, letterSpacing: -3, lineHeight: 1.05 }}>Command blocks.</div>
      <div style={{ fontSize: tall ? 60 : 64, fontWeight: 600, marginTop: 34, opacity: second, lineHeight: 1.25 }}>Also written. Also merged.<br /><span style={{ color: C.red }}>Also not plugged in.</span></div>
      <div style={{ position: 'absolute', right: tall ? 90 : 170, bottom: tall ? 210 : 130 }}><Mascot mood="shock" color={C.purple} size={tall ? 300 : 330} /></div>
    </Stage>
  );
}
