import type { ReactNode } from 'react';
import { Series, useCurrentFrame } from 'remotion';
import { C, Card, type Crop, ease, Footage, Output, Slide } from './kit';

// Code is copied from the repository: df92f12 before, 767c266 after. Long lines are wrapped and
// unrelated ones left out. Output is copied from the saved runs listed in episodes/002/day.md.
const SCENES: [number, () => ReactNode][] = [
  [120, Title], [270, Question], [280, Unfed], [290, Marks], [300, Screen], [330, Connected], [320, Forgotten], [270, Proof], [130, Next],
];
export const EPISODE_002_FRAMES = SCENES.reduce((sum, [frames]) => sum + frames, 0);
export const Episode002 = () => (
  <Series>{SCENES.map(([frames, Scene]) => <Series.Sequence key={Scene.name} durationInFrames={frames}><Scene /></Series.Sequence>)}</Series>
);

const TERMINAL: Crop = { x: 522, y: 200, w: 720, videoW: 2200 };
const LIST: Crop = { x: 1446, y: 200, w: 754, videoW: 2200 };
const text = (tall: boolean) => (tall ? 30 : 25);

function Title() {
  return <Card small="Building Sentiora, day 2" title={<>Which command<br />failed?</>} mood="flat"><span style={{ color: C.grey }}>The shell knew. We never showed it.</span></Card>;
}

function Question() {
  return <Slide page="1 / 7" title="Every command leaves a grade" file="launch (demo script)" resultTitle="Sentiora, before"
    steps={[[60, 1, 3], [130, 4, 4]]}
    lines={['  #!/bin/bash', '  echo "fuel: tomato sauce"', '  sleep 0.4', '  printf "\\e[31mabort: pilot is a cat\\e[0m\\n"', '  exit 9']}
    result={(width, height, tall) => <Footage clip="before.mp4" from={4.6} hold={10.8} width={width} height={height} crop={TERMINAL} zoom={tall ? 0.7 : 1} />}
    noteAt={140} note="Zero means it worked. This one ends with 9, and nothing on screen tells you." />;
}

function Unfed() {
  return <Slide page="2 / 7" title="A view nobody fed" file="TerminalView.tsx, before" resultTitle="Who passes a session?"
    steps={[[40, 0, 0], [110, 2, 5], [185, 7, 10]]}
    lines={[
      '  const NO_BLOCKS = { blocks: [] };',
      '',
      '  {session.blocks.length > 0',
      '    ? <CommandBlocks',
      '        blocks={session.blocks} label={label} />',
      '    : null}',
      '',
      '  <div',
      '    className="pane__terminal"',
      '    hidden={session.blocks.length > 0}',
      '  />',
    ]}
    result={(_, __, tall) => <Output size={text(tall)} delay={50} command="git grep -n 'session={' -- apps/desktop/ui" lines={[<span style={{ color: C.grey }}>(no results)</span>]} />}
    mood="shock" noteAt={185} note="The list was always empty. And if it ever filled up, it would have hidden the terminal." />;
}

function Marks() {
  return <Slide page="3 / 7" title="The shell leaves invisible marks" file="shell-integration/bash" resultTitle="Marks from a real bash, running false"
    steps={[[40, 1, 2], [110, 4, 5], [170, 0, 5]]}
    lines={[
      '  # D: finished, with the exit code',
      "  builtin printf '\\033]133;D;%s\\007' \"$?\"",
      "  builtin printf '\\033]133;A\\007'",
      '',
      '  # C: the command starts its output',
      "  PS0=\"${PS0:-}\"'\\033]133;C\\007'",
    ]}
    result={(_, __, tall) => <Output size={text(tall)} delay={20} command="false" lines={[
      <><span style={{ color: C.amber }}>C</span>{'    '}output starts</>,
      <><span style={{ color: C.amber }}>D;<span style={{ color: C.red }}>1</span></span>{'  '}finished, exit 1</>,
      <><span style={{ color: C.amber }}>A</span>{'    '}new prompt</>,
      <><span style={{ color: C.amber }}>B</span>{'    '}you can type</>,
    ]} />}
    noteAt={120} note="You never see them, but the terminal does. That's how it learns where each command starts and ends." />;
}

function Screen() {
  return <Slide page="4 / 7" title="Read the screen, not the keys" file="src/command-blocks.js" resultTitle="I type bakke, then fix it"
    steps={[[40, 0, 3], [150, 5, 9]]}
    lines={[
      "+ } else if (kind === 'C') {",
      '+   const command = this.#read(this.#prompt)',
      "+     .lines.join('\\n').trim();",
      '    …',
      '',
      "+ } else if (kind === 'D' && this.#running) {",
      '+   const { lines, truncated } = this.#read(from);',
      '+   block.output = lines;',
      '    …',
      '+   block.complete = true;',
    ]}
    result={(width, height) => (
      <>
        <Footage clip="after.mp4" from={1.9} hold={6} rate={0.7} width={width} height={Math.round(height * 0.42)} crop={{ ...TERMINAL, w: 620 }} />
        <div style={{ height: 2, background: C.line }} />
        <Footage clip="after.mp4" from={1.9} hold={6} rate={0.7} width={width} height={Math.round(height * 0.58)} crop={{ ...LIST, y: 268 }} />
      </>
    )}
    mood="smug" noteAt={110} note="The keys were b, a, k, k, e and two backspaces. The list says bake, because that's what the line said." />;
}

function Connected() {
  const frame = useCurrentFrame(); const lit = frame > 215;
  return <Slide page="5 / 7" title="Connected, end to end" file="the connection, 3 files" resultTitle="Sentiora, after"
    steps={[[25, 0, 2], [85, 4, 6], [145, 8, 12]]}
    lines={[
      '// Runtime: src/server.js',
      "+ case 'terminal.blocks':",
      '+   return s.commandBlocks();',
      '',
      '// Bridge: session-bridge.js',
      '+ await record.host.client.call(',
      "+   'terminal.blocks', { sessionId: … });",
      '',
      '// Screen: TerminalView.tsx',
      '+ <CommandBlocks',
      '+   sessionId={sessionId}',
      '+   version={status.blocksVersion}',
      '+   label={label} … />',
    ]}
    result={(width, height, tall) => <Footage clip="after.mp4" from={5.8} hold={12} width={width} height={height} crop={LIST} zoom={tall ? 0.65 : 1} />}
    mood={lit ? 'happy' : 'flat'} color={lit ? C.purple : undefined} noteAt={30}
    note={lit ? 'Exit 9, in red, next to the command that did it.' : 'The list opens beside the terminal, so the terminal is never hidden.'} />;
}

function Forgotten() {
  return <Slide page="6 / 7" title="The test nobody ran" file="test/verify.test.js, shortened" resultTitle="Running it by hand"
    steps={[[60, 0, 2], [150, 4, 8]]}
    lines={[
      "+ const files = readdirSync(new URL('test/', root))",
      "+   .filter(name => name.endsWith('.test.js'));",
      '  …',
      '',
      '+ assert.deepEqual(',
      '+   files.filter(name =>',
      '+     ![...named, ...imported, ...elsewhere]',
      '+       .includes(name)),',
      '+   []);',
    ]}
    result={(_, __, tall) => <Output size={text(tall)} delay={20} command="node --test test/telekinesis-contract.test.js" lines={[
      <><span style={{ color: C.red }}>✖ </span>the contract's method list equals the server's registered methods</>,
      <span style={{ color: C.red }}>-   'terminal.blocks',</span>,
      <>pass 6{'  '}<span style={{ color: C.red }}>fail 1</span></>,
    ]} />}
    mood="shock" color={C.purple} noteAt={110} note="The full run was green, but this file was never in it. Now a test fails if any test file is left out." />;
}

function Proof() {
  const tick = <span style={{ color: C.green }}>✓ </span>;
  return <Slide page="7 / 7" title="Real shell, real screen" file="commands.spec.mjs" resultTitle="Test runs"
    steps={[[40, 0, 5], [120, 7, 10]]}
    lines={[
      "  await type(page, 'false');",
      '  await expect(',
      "    list.getByRole('article', {",
      "      name: 'false, exit 1',",
      '    })',
      '  ).toBeVisible({ timeout: 20000 });',
      '',
      '  await expect(',
      "    page.locator('.pane__terminal')",
      '  ).toBeVisible();',
    ]}
    result={(_, __, tall) => <Output size={text(tall)} delay={20} command="npm run verify" lines={[
      '420 passed, 0 failed, 38 skipped',
      <><span style={{ color: C.purple }}>$ </span>npm run test:e2e</>,
      <>{tick}E2E-21 commands are listed with exit codes while the terminal stays usable</>,
      <span style={{ color: C.green }}>22 passed</span>,
    ]} />}
    mood="happy" color={C.purple} noteAt={120} note="It runs a failing command in a real bash, and checks that you can read the failure and still see the terminal." />;
}

function Next() {
  const frame = useCurrentFrame();
  return (
    <Card small="Next episode" title={<>It gets<br />a face</>} mood="smug" color={C.purple}>
      <div style={{ opacity: ease(frame, 40, 55) }}>The mascot moves into the app.</div>
    </Card>
  );
}
