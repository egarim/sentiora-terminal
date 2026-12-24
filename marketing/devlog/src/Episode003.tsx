import type { ReactNode } from 'react';
import { Series, useCurrentFrame } from 'remotion';
import { C, Card, type Crop, ease, Footage, Output, Slide } from './kit';

// Code is copied from the repository: 33fb93a before, 5ffb10e after. Long lines are wrapped and
// unrelated ones left out. Output is copied from the saved runs listed in episodes/003/day.md.
const SCENES: [number, () => ReactNode][] = [
  [120, Title], [270, Promise_], [310, Facts], [320, Judge], [250, Mercy], [300, Trap], [270, Proof], [130, Next],
];
export const EPISODE_003_FRAMES = SCENES.reduce((sum, [frames]) => sum + frames, 0);
export const Episode003 = () => (
  <Series>{SCENES.map(([frames, Scene]) => <Series.Sequence key={Scene.name} durationInFrames={frames}><Scene /></Series.Sequence>)}</Series>
);

const text = (tall: boolean) => (tall ? 30 : 25);
/** Two crops of one clip: something on top, the mascot and the status bar below. */
const Stack = ({ clip, from, hold, rate, width, height, top, share = 0.44 }: { clip: string; from: number; hold: number; rate?: number; width: number; height: number; top: Crop; share?: number }) => {
  const upper = Math.round(height * share), lower = height - upper;
  // Sized by height so the whole creature and the status bar always fit.
  const mascot: Crop = { x: 0, y: 796, w: width * (310 / lower), videoW: 2200 };
  const time = { clip, from, hold, rate, width };
  return (
    <>
      <Footage {...time} height={upper} crop={top} />
      <div style={{ height: 2, background: C.line }} />
      <Footage {...time} height={lower} crop={mascot} />
    </>
  );
};

/** The settings panel from Preset down to the Mascot box. */
const panel = (tall: boolean) => ({ top: { x: tall ? 1200 : 1515, y: tall ? 235 : 225, w: tall ? 1000 : 685, videoW: 2200 }, share: tall ? 0.63 : 0.58 });

function Title() {
  return <Card small="Building Sentiora, day 3" title={<>It gets<br />a face</>} mood="smug" color={C.purple}><span style={{ color: C.grey }}>And it has opinions about your commands.</span></Card>;
}

function Promise_() {
  return <Slide page="1 / 6" title="We promised a mascot" file="SettingsPanel.tsx and App.tsx, before" resultTitle="Sentiora, before"
    steps={[[40, 0, 5], [130, 7, 11]]}
    lines={[
      '  <option value="professional">',
      '    Professional — minimal',
      '  </option>',
      '  <option value="living">',
      '    Living — reactive mascot',
      '  </option>',
      '',
      '  // PR2: this is where the typed animation',
      '  // events … will drive the mascot state',
      '  // machine. PR1 resolves and exposes the',
      '  // settings only; nothing animates.',
    ]}
    result={(width, height, tall) => <Stack clip="settings-before.mp4" from={0.4} hold={4.4} rate={0.7} width={width} height={height} {...panel(tall)} />}
    noteAt={140} note="You could select a reactive mascot. What you got was an empty corner." />;
}

function Facts() {
  return <Slide page="2 / 6" title="It only believes facts" file="ui/lib/mascot.ts" resultTitle="Sentiora, after"
    steps={[[40, 0, 4], [130, 5, 6], [190, 7, 9]]}
    lines={[
      '+ export type MascotEvent =',
      "+   | { type: 'command.started' }",
      "+   | {",
      "+       type: 'command.finished';",
      '+       exitCode: number | null }',
      "+   | { type: 'session.closed' }",
      "+   | { type: 'connection.changed'; … }",
      '    /** Time passed in this mood without',
      '     *  anything happening. */',
      "+   | { type: 'rested' };",
    ]}
    result={(width, height, tall) => <Stack clip="after.mp4" from={1.4} hold={5.2} rate={0.72} width={width} height={height} top={{ x: 522, y: 200, w: tall ? 900 : 620, videoW: 2200 }} />}
    color={C.blue} noteAt={120} note="It never guesses from the text on screen. The shell says a command started, so it watches." />;
}

function Judge() {
  const frame = useCurrentFrame(); const hit = frame > 135;
  return <Slide page="3 / 6" title="Then it judges you" file="ui/lib/mascot.ts" resultTitle="Sentiora, after"
    steps={[[30, 1, 2], [70, 3, 5], [135, 6, 8]]}
    lines={[
      '  switch (event.type) {',
      "+   case 'command.started':",
      "+     return 'working';",
      "+   case 'command.finished':",
      '+     if (event.exitCode === 0)',
      "+       return 'happy';",
      '+     return event.exitCode === null',
      '+       || event.exitCode === INTERRUPTED',
      "+       ? 'idle' : 'shocked';",
    ]}
    result={(width, height, tall) => <Stack clip="after.mp4" from={7} hold={11.6} rate={0.7} width={width} height={height} top={{ x: 522, y: 336, w: tall ? 900 : 620, videoW: 2200 }} />}
    mood={hit ? 'shock' : 'flat'} color={hit ? C.red : C.blue} noteAt={145} note="Exit 0 and it dances. Exit 9 and it's horrified. The status bar says the same in words." />;
}

function Mercy() {
  const tick = <span style={{ color: C.green }}>✔ </span>;
  return <Slide page="4 / 6" title="Ctrl+C is not a failure" file="ui/lib/mascot.ts" resultTitle="Mascot tests"
    steps={[[30, 0, 2], [110, 4, 7]]}
    lines={[
      '+ /** Ctrl+C: stopping a command is a',
      '+  *  decision, not a failure. */',
      '+ const INTERRUPTED = 130;',
      '',
      '  // What ran before this pane was on',
      '  // screen is history, not news.',
      '+ if (!wasOnline)',
      "+   return [{ type: 'connection.changed', … }];",
    ]}
    result={(_, __, tall) => <Output size={tall ? 28 : 24} delay={15} command="node --test test/desktop-mascot.test.js" lines={[
      <>{tick}Ctrl+C and an unreported exit code are not failures</>,
      <>{tick}opening a pane does not react to what already happened there</>,
      <span style={{ color: C.green }}>pass 7</span>,
    ]} />}
    mood="smug" color={C.purple} noteAt={110} note="It also doesn't bring up old mistakes. We have people for that." />;
}

function Trap() {
  return <Slide page="5 / 6" title="The second checkbox" file="SettingsPanel.tsx, shortened" resultTitle="Sentiora, after"
    steps={[[30, 0, 1], [100, 3, 8]]}
    lines={[
      '- onChange={event => patchAnimation({',
      '-   preset: event.target.value })}',
      '',
      '+ patchAnimation(preset === \'professional\'',
      '+   ? { preset }',
      '+   : { preset, layers: {',
      '+       ...settings.animation.layers,',
      '+       mascot: true,',
      '+     } });',
    ]}
    result={(width, height, tall) => <Stack clip="settings-after.mp4" from={0.2} hold={4.5} rate={0.55} width={width} height={height} {...panel(tall)} />}
    mood="shock" color={C.purple} noteAt={120} note="Choosing “reactive mascot” still showed nothing: a second box was off. Now choosing it ticks the box." />;
}

function Proof() {
  const tick = <span style={{ color: C.green }}>✓ </span>;
  return <Slide page="6 / 6" title="Tested with a real failure" file="mascot.spec.mjs, shortened" resultTitle="Test runs"
    steps={[[40, 0, 1], [90, 2, 4], [150, 6, 7]]}
    lines={[
      "  await run(page, 'sleep 2; … exit_with 9');",
      '',
      "  await expect(mascot).toHaveAttribute(",
      "    'data-mood', 'shocked',",
      '    { timeout: 10000 });',
      '',
      '  await expect(status).toContainText(',
      "    'last command: exit 9');",
    ]}
    result={(_, __, tall) => <Output size={tall ? 28 : 24} delay={20} command="npm run verify" lines={[
      '428 passed, 0 failed, 38 skipped',
      <><span style={{ color: C.purple }}>$ </span>npm run test:e2e</>,
      <>{tick}E2E-23 the mascot reacts to real exit codes, and the status bar says it in words</>,
      <span style={{ color: C.green }}>24 passed</span>,
    ]} />}
    mood="happy" color={C.purple} noteAt={120} note="A real shell fails, and the test checks the face. That is now our job." />;
}

function Next() {
  const frame = useCurrentFrame();
  return (
    <Card small="Next episode" title={<>Does it work<br />on Linux?</>} mood="shock" color={C.purple}>
      <div style={{ opacity: ease(frame, 40, 55) }}>A horror story.</div>
    </Card>
  );
}
