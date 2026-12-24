import type { ReactNode } from 'react';
import { AbsoluteFill, Series, useCurrentFrame } from 'remotion';
import { C, ease, Footage, Mascot, Output, Slide, Stage, useTall } from './kit';

// The code is copied from the repository: `main` at f1e23e5 before the fix, 8a568aa after it. Long
// lines are wrapped and unrelated ones left out. Output is copied from the runs in episodes/001/day.md.
const SCENES: [number, () => ReactNode][] = [
  [110, Title], [250, Bug], [280, Culprit], [290, Tests], [360, Fix], [260, Links], [290, Proof], [130, Next],
];
export const EPISODE_001_FRAMES = SCENES.reduce((sum, [frames]) => sum + frames, 0);
export const Episode001 = () => (
  <Series>{SCENES.map(([frames, Scene]) => <Series.Sequence key={Scene.name} durationInFrames={frames}><Scene /></Series.Sequence>)}</Series>
);

function Title() {
  const tall = useTall();
  return (
    <Stage style={{ justifyContent: 'center', padding: tall ? 70 : 140 }}>
      <div style={{ fontSize: 40, color: C.grey, marginBottom: 24 }}>Building Sentiora, day 1</div>
      <div style={{ fontSize: tall ? 112 : 124, fontWeight: 750, lineHeight: 1.04, letterSpacing: -4 }}>The terminal<br />discovers color</div>
      <div style={{ fontSize: 44, color: C.grey, marginTop: 36, lineHeight: 1.35 }}>Merged, tested, and still grey.</div>
      <div style={{ position: 'absolute', right: tall ? 90 : 170, bottom: tall ? 220 : 130 }}><Mascot mood="flat" size={tall ? 230 : 250} /></div>
    </Stage>
  );
}

const shot = (tall: boolean) => ({ zoom: tall ? 1.08 : 1.3 });

function Bug() {
  return <Slide page="1 / 6" title="The program asks for color" file="demo program output" resultTitle="Sentiora, before"
    steps={[[70, 1, 2], [115, 3, 3]]}
    lines={[
      '  ${e}1mPIZZA ROCKET PREFLIGHT${e}0m',
      '  ${e}32m  PASS ${e}0m oven temperature',
      '  ${e}32m  PASS ${e}0m cheese integrity',
      '  ${e}31m  FAIL ${e}0m pineapple approval',
      '  ${e}33m  WARN ${e}0m pilot is a cat',
      '  ${e}7m 3 of 4 systems edible ${e}0m',
    ]}
    result={(width, height, tall) => <Footage clip="before.mp4" from={2.5} hold={5.4} width={width} height={height} {...shot(tall)} />}
    noteAt={135} note={<>32 is green and 31 is red. On screen, everything is grey.</>} />;
}

function Culprit() {
  return <Slide page="2 / 6" title="The function nobody called" file="src/session.js" resultTitle="Who uses it?"
    steps={[[40, 0, 4], [130, 6, 9]]}
    lines={[
      '  // Plain lines plus styled rows of the',
      '  // current viewport (T-SEN-11).',
      '  styledFrame(){',
      '    return styledFrameOf(this.terminal);',
      '  }',
      '',
      '  async observe(){',
      '    await this.pending;',
      '    return this.observationSync();',
      '  }',
    ]}
    result={(_, __, tall) => <Output size={tall ? 34 : 29} delay={60} command={'git grep -n "styledFrame()" -- src apps'} lines={[<><span style={{ color: C.purple }}>src/session.js</span>:<span style={{ color: C.green }}>193</span>:{'  '}<span style={{ color: C.red }}>styledFrame()</span>{'{return styledFrameOf(this.terminal);}'}</>]} />}
    noteAt={150} note="One result: the function itself. The app asks observe(), which only returns plain text." />;
}

function Tests() {
  return <Slide page="3 / 6" title="Why the tests were green" file="test/desktop-bridge.test.js" resultTitle="Full test run, before the fix"
    steps={[[50, 3, 6], [150, 9, 12]]}
    lines={[
      "  test('styled rows survive bridge', async () => {",
      "    const styledRow = { text: 'Hi', fg: 31, … };",
      '',
      '    const pool = stubPool([{',
      "      screen: 'Hi\\n',",
      '      styledRows: [[styledRow], []],',
      '    }]);',
      '    const bridge = new SessionBridge({ pool });',
      '    …',
      '    assert.deepEqual(',
      '      frame.styledRows,',
      '      [[styledRow], []],',
      '    );',
    ]}
    result={(_, __, tall) => <Output size={tall ? 34 : 29} delay={20} command="npm run verify" lines={['397 passed, 0 failed, 37 skipped on linux/x64', <span style={{ color: C.green }}>All checks passed (1 check)</span>]} />}
    mood="smug" noteAt={110} note="The test used a stand-in runtime that brought its own colors. The real one never sent any." />;
}

function Fix() {
  const frame = useCurrentFrame(); const wipe = ease(frame, 215, 255, 0, 100); const lit = frame > 238;
  return <Slide page="4 / 6" title="The fix: three connections" file="the fix, 3 files" resultTitle="Sentiora"
    steps={[[25, 0, 3], [90, 5, 7], [150, 9, 12], [215, 0, 12]]}
    lines={[
      '// Runtime: src/server.js',
      "- case 'terminal.observe':return s.observe();",
      "+ case 'terminal.observe':",
      '+   return s.observe({styled:p.styled===true});',
      '',
      '// Bridge: session-bridge.js',
      '- timeoutMs: WAIT_POLL_MS,',
      '+ timeoutMs: WAIT_POLL_MS, styled: true,',
      '',
      '// Screen: useTerminalSession.ts',
      '  const repaint = buildRepaint({',
      '    lines,',
      '+   styledRows,',
    ]}
    result={(width, height, tall) => (
      <>
        <Footage clip="before.mp4" from={5.3} hold={5.4} width={width} height={height} {...shot(tall)} label="before" />
        <AbsoluteFill style={{ clipPath: `inset(0 ${100 - wipe}% 0 0)` }}><Footage clip="after.mp4" from={5.3} hold={5.4} width={width} height={height} {...shot(tall)} label="after" /></AbsoluteFill>
        {wipe > 0 && wipe < 100 ? <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${wipe}%`, width: 5, background: C.text }} /> : null}
      </>
    )}
    mood={lit ? 'happy' : 'flat'} color={lit ? C.purple : undefined} noteAt={30}
    note={lit ? 'Same program, same app. Now in color.' : 'The screen asks for colors, the runtime sends them, and the painter gets them.'} />;
}

function Links() {
  const frame = useCurrentFrame();
  return <Slide page="5 / 6" title="Clickable paths, same problem" file="useTerminalSession.ts" resultTitle="Sentiora, after"
    steps={[[40, 0, 2], [110, 4, 8]]}
    lines={[
      '+ const links = term.registerLinkProvider(',
      '+   createPathLinkProvider(term, {',
      '+     getCwd: () => cwdRef.current,',
      '+     stat: api.statPath,',
      '+     activate: ({ path, event }) =>',
      '+       onPathLinkRef.current?.({',
      '+         path, x: event.clientX,',
      '+         y: event.clientY,',
      '+       }),',
      '+   }));',
    ]}
    result={(width, height, tall) => <Footage clip="after.mp4" from={6.4} hold={11.5} rate={0.75} width={width} height={height} zoom={(tall ? 1.13 : 1.3) * ease(frame, 60, 95, 1, 1.12)} focusY={ease(frame, 30, 70, 0, tall ? 215 : 195)} />}
    mood="smug" color={C.purple} noteAt={120} note="Files can be opened. Anything that could run only offers its folder." />;
}

function Proof() {
  const tick = <span style={{ color: C.green }}>✓ </span>;
  return <Slide page="6 / 6" title="A test with no stand-ins" file="formatting-links.spec.mjs" resultTitle="Browser tests"
    steps={[[40, 0, 2], [110, 5, 8]]}
    lines={[
      '  const app = await startApp({',
      '    real: true, settingsPatch: ONBOARDED,',
      '  });',
      '  …',
      '',
      "  const red = page.locator(",
      "    '.xterm-rows .xterm-fg-1',",
      "    { hasText: 'CRIMSON' });",
      '  await expect(red).toBeVisible({ timeout: 30000 });',
    ]}
    result={(_, __, tall) => <Output size={tall ? 34 : 29} delay={20} command="npm run test:e2e" lines={[
      <>{tick}E2E-18 colour printed by a real process is painted, and cleared when the text stays</>,
      <>{tick}E2E-19 a printed relative path opens a menu with both actions</>,
      <>{tick}E2E-20 a printed script offers its folder and never itself</>,
      <span style={{ color: C.green }}>20 passed</span>,
    ]} />}
    mood="happy" color={C.purple} noteAt={120} note="It starts at a real program and ends at the painted page. If the wire comes loose again, this fails." />;
}

function Next() {
  const tall = useTall(); const frame = useCurrentFrame();
  return (
    <Stage style={{ justifyContent: 'center', padding: tall ? 70 : 140 }}>
      <div style={{ fontSize: 40, color: C.grey, marginBottom: 24 }}>Next episode</div>
      <div style={{ fontSize: tall ? 104 : 116, fontWeight: 750, letterSpacing: -3, lineHeight: 1.05 }}>Command blocks</div>
      <div style={{ fontSize: 48, marginTop: 36, lineHeight: 1.35, opacity: ease(frame, 40, 55) }}>Written, merged, and <span style={{ color: C.red }}>not connected yet.</span></div>
      <div style={{ position: 'absolute', right: tall ? 90 : 170, bottom: tall ? 220 : 130 }}><Mascot mood="shock" color={C.purple} size={tall ? 230 : 250} /></div>
    </Stage>
  );
}
