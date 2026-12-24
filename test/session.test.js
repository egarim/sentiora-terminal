import test from 'node:test';import assert from 'node:assert/strict';import {Session,dimensions} from '../src/session.js';
function fixture(){let output,exit;const writes=[];const disposable={dispose(){}};const p={pid:4242,onData:f=>(output=f,disposable),onExit:f=>(exit=f,disposable),write:t=>writes.push(t),kill(){},resize(){}};let screen='';const t={cols:80,rows:2,buffer:{active:{baseY:0,cursorX:0,cursorY:0,getLine:i=>({translateToString:()=>i?'':screen})}},onData:()=>disposable,write:(data,cb)=>queueMicrotask(()=>{screen+=data;cb();}),dispose(){},resize(){}};return {s:new Session(p,t),output,exit,writes};}
test('observation waits for emulator writes',async()=>{const {s,output}=fixture();output('hello');assert.equal((await s.observe()).screen,'hello\n');await s.close();});
test('ownership and stale revision',async()=>{const {s,writes}=fixture();await assert.rejects(s.input({owner:'bad',revision:0,text:'x'}));await s.input({owner:s.owner,revision:0,text:'x'});await assert.rejects(s.input({owner:s.owner,revision:0,text:'x'}));assert.deepEqual(writes,['x']);await s.close();});
test('wait wakes on output and exit',async()=>{const {s,output,exit}=fixture();const wait=s.wait(0,1000);output('ready');assert.match((await wait).screen,/ready/);exit({exitCode:0});assert.equal((await s.observe()).running,false);await s.close();});
test('dimensions bounded',()=>{assert.throws(()=>dimensions(0,80));dimensions(120,40);});
test('lifecycle states advance spawned -> operational -> exited -> released',async()=>{const {s,output,exit}=fixture();assert.equal((await s.observe()).state,'spawned');output('x');assert.equal((await s.observe()).state,'operational');exit({exitCode:0});assert.equal((await s.observe()).state,'exited');await s.close();assert.equal(s.state,'released');});
test('a child that exits before any output never reports operational',async()=>{const {s,exit}=fixture();assert.equal((await s.observe()).state,'spawned');exit({exitCode:1});const o=await s.observe();assert.equal(o.state,'exited');assert.equal(o.running,false);await s.close();assert.equal(s.state,'released');});
test('child pid is exposed on every observation',async()=>{const {s,output}=fixture();assert.equal((await s.observe()).pid,4242);output('y');assert.equal((await s.observe()).pid,4242);await s.close();});
// The guard reaches for node-pty's Windows internals; on Unix and on any future
// layout that does not expose them it must no-op rather than throw.
test('the input-socket guard no-ops when node-pty internals are absent',async()=>{const {s,output}=fixture();output('z');const o=await s.observe();assert.equal(o.writeErrors,0);assert.equal(o.state,'operational');await s.close();});
// Every Session method awaits `pending`, close() included. A single rejected
// emulator write therefore used to poison the whole session: unobservable, and
// because close() also awaits the chain, unclosable -- which strands the registry
// slot and the capacity with it (issue #14).
function hostileFixture(){let output;const disposable={dispose(){}};const p={pid:4242,onData:f=>(output=f,disposable),onExit:()=>disposable,write(){},kill(){throw Error('kill failed')},resize(){}};const t={cols:80,rows:2,buffer:{active:{baseY:0,cursorX:0,cursorY:0,getLine:()=>({translateToString:()=>''})}},onData:()=>disposable,write(){throw Error('emulator write failed')},dispose(){throw Error('dispose failed')},resize(){}};return {s:new Session(p,t),output};}
test('a rejected emulator write does not poison the session',async()=>{const {s,output}=hostileFixture();output('boom');const o=await s.observe();assert.equal(o.renderErrors,1);assert.equal(o.state,'spawned','a chunk that never rendered must not be reported as operational');output('boom again');const o2=await s.observe();assert.equal(o2.renderErrors,2);assert.ok(o2.revision>o.revision,'a dropped chunk must still advance the revision so waiters wake');assert.match(s.lastRenderError.message,/emulator write failed/);await s.close();assert.equal(s.state,'released');});
test('close resolves even when kill, the write chain and dispose all throw',async()=>{const {s,output}=hostileFixture();output('boom');await s.observe();await s.close();assert.equal(s.state,'released');await s.close();assert.equal(s.state,'released');});
// close() awaits the write chain, so an emulator that accepts a write and never
// invokes its callback hangs close() just as thoroughly as one that rejects -- and
// with it every caller's terminal.close and the registry slot behind it. Nothing
// throws here, so hardening close() against rejection alone is not enough.
function silentFixture(){let output;const disposable={dispose(){}};const p={pid:4242,onData:f=>(output=f,disposable),onExit:()=>disposable,write(){},kill(){},resize(){}};const t={cols:80,rows:2,buffer:{active:{baseY:0,cursorX:0,cursorY:0,getLine:()=>({translateToString:()=>''})}},onData:()=>disposable,write(){},dispose(){},resize(){}};return {s:new Session(p,t),output};}
test('close settles when an emulator write never invokes its callback',async()=>{const {s,output}=silentFixture();output('hangs');const started=Date.now();await s.close();const elapsed=Date.now()-started;assert.equal(s.state,'released');assert.ok(elapsed<6000,`close hung for ${elapsed}ms instead of being bounded`);});
// A brand-new session has produced no output, so an unseeded recording ring is empty
// and `latestSequence` is 0. terminal.stream answers an attach with a snapshot and
// `nextSequence = latestSequence`, so a consumer would be handed cursor 0 and its
// next poll would attach again immediately, forever -- a busy loop that never reaches
// the long-poll, for as long as the child stays quiet. Seeding one snapshot at
// construction is what makes the cursor advance.
test('a new session seeds its recording so a watcher cannot spin on an empty ring',()=>{const {s}=fixture();assert.ok(s.recording.latestSequence>0,'the ring must not start empty');assert.equal(s.recording.events.length,1);assert.equal(s.recording.events[0].kind,'snapshot');assert.equal(s.recording.truncated,false,'seeding is not truncation');});
// T-SEN-07: a session given a durable recording streams its raw output to disk, and only a
// finished session -- exited and drained, or closed -- finalizes it. These use a fake PTY so the
// wiring is proven without one; test/server.test.js T-SEN-07-* prove it end to end through a PTY.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {startDurableRecording,readDurableRecording} from '../src/recording.js';
function durableFixture(options){let output,exit;const disposable={dispose(){}};const p={pid:4242,onData:f=>(output=f,disposable),onExit:f=>(exit=f,disposable),write(){},kill(){},resize(){}};const t={cols:80,rows:2,buffer:{active:{baseY:0,cursorX:0,cursorY:0,getLine:()=>({translateToString:()=>''})}},onData:()=>disposable,write:(data,cb)=>queueMicrotask(cb),dispose(){},resize(){}};return {s:new Session(p,t,options),output,exit};}
const durableFile=()=>path.join(fs.mkdtempSync(path.join(os.tmpdir(),'session-durable-')),'s.rec');
test('T-SEN-07 a durable session writes output to disk at once and is incomplete while running',async()=>{const file=durableFile();const {s,output}=durableFixture({durable:startDurableRecording({path:file})});output('hello\n');const r=readDurableRecording(file);assert.equal(r.data.toString(),'hello\n','the bytes must be on disk before the emulator chain has run');assert.equal(r.metadata.complete,false);await s.close();});
test('T-SEN-07 exit finalizes the durable recording as complete, with every byte',async()=>{const file=durableFile();const {s,output,exit}=durableFixture({durable:startDurableRecording({path:file})});output('hello\n');output(Buffer.from('world\n'));exit({exitCode:0});await s.observe();const r=readDurableRecording(file);assert.equal(r.data.toString(),'hello\nworld\n');assert.equal(r.metadata.complete,true);assert.equal(r.hashMatches,true);await s.close();});
test('T-SEN-07 close of a running session finalizes its durable recording',async()=>{const file=durableFile();const {s,output}=durableFixture({durable:startDurableRecording({path:file})});output('partial');await s.close();const r=readDurableRecording(file);assert.equal(r.data.toString(),'partial');assert.equal(r.metadata.complete,true);});
test('T-SEN-07 a failed disk write is recorded, not thrown, and the recording never reads complete',async()=>{const file=durableFile();const durable=startDurableRecording({path:file});const {s,output,exit}=durableFixture({durable});durable.write=()=>{throw Error('ENOSPC: no space left on device');};output('lost');assert.match(s.durableError,/ENOSPC/);exit({exitCode:0});await s.observe();await s.close();assert.equal(readDurableRecording(file).metadata.complete,false);});
test('T-SEN-07 a session without a durable recording has none',async()=>{const {s,output,exit}=durableFixture();assert.equal(s.durable,null);output('x');exit({exitCode:0});await s.observe();await s.close();});
// T-SEN-09: the session's exit code is written into the recording's metadata; a signal is not an exit code.
test('T-SEN-09 a session records its exit code in the durable metadata',async()=>{const file=durableFile();const {s,exit}=durableFixture({durable:startDurableRecording({path:file,command:'sh',args:['-c','exit 3'],cwd:'/tmp'})});exit({exitCode:3});await s.observe();await s.close();const r=readDurableRecording(file);assert.equal(r.exitCode,3);assert.equal(r.command,'sh');assert.deepEqual(r.args,['-c','exit 3']);assert.equal(r.cwd,'/tmp');assert.equal(typeof r.endedAt,'string');});
test('T-SEN-09 a session ended by a signal, or closed while running, records exitCode null',async()=>{for(const end of [({exit})=>exit({exitCode:0,signal:9}),()=>{}]){const file=durableFile();const f=durableFixture({durable:startDurableRecording({path:file})});end(f);await f.s.observe();await f.s.close();const r=readDurableRecording(file);assert.equal(r.metadata.complete,true);assert.ok(Object.hasOwn(r,'exitCode'));assert.equal(r.exitCode,null);}});

// T-SEN-08: terminal.run's plainText is read from the emulator, not stripped by pattern. Driven
// with the same bytes test/fixtures/run-escapes.mjs prints, as a PTY delivers them (`\n` -> `\r\n`),
// so the rendering is proven without needing a PTY.
test('T-SEN-08-U1 plainTextOf interprets escapes, resolves carriage returns and ends every line with \\r\\n', async () => {
  const { Terminal } = (await import('@xterm/headless')).default;
  const { plainTextOf } = await import('../src/session.js');
  const terminal = new Terminal({ cols: 20, rows: 6, scrollback: 100, allowProposedApi: true });
  const bytes = '\x1b[31mred\x1b[0m \x1b[1;32mgreen\x1b[0m\r\nprogress 10%\rprogress 100%\r\n'
    + 'a line long enough to wrap past twenty columns\r\n' + Array.from({ length: 8 }, (_, i) => `row${i}\r\n`).join('');
  await new Promise(resolve => terminal.write(bytes, resolve));
  const text = plainTextOf(terminal);
  terminal.dispose();
  assert.equal(text.includes('\x1b'), false);
  assert.equal(/\r(?!\n)/.test(text), false);
  assert.equal(/(?<!\r)\n/.test(text), false);
  // Scrolled-off lines are kept, a soft wrap is not a line break, and trailing blank rows are dropped.
  assert.equal(text, 'red green\r\nprogress 100%\r\na line long enough to wrap past twenty columns\r\n'
    + Array.from({ length: 8 }, (_, i) => `row${i}\r\n`).join(''));
});
test('styled rows are added only when asked for, so every other response keeps its shape',async()=>{
  // A real emulator: the shared fixture's stand-in has no cells to read a style from.
  const {default:{Terminal}}=await import('@xterm/headless');
  let output;const disposable={dispose(){}};
  const s=new Session({pid:1,onData:f=>(output=f,disposable),onExit:()=>disposable,write(){},kill(){},resize(){}},new Terminal({cols:20,rows:2,allowProposedApi:true}));
  output('\x1b[31mhi\x1b[0m');
  const plain=await s.observe();
  assert.equal('styledRows' in plain,false);
  const styled=await s.observe({styled:true});
  assert.equal(styled.styledRows[0][0].fg,31);
  assert.deepEqual(Object.keys(styled).filter(k=>!(k in plain)),['styledRows']);
  assert.equal('styledRows' in await s.wait(0,0),false);
  assert.equal((await s.wait(0,0,{styled:true})).styledRows[0][0].text,'hi');
  await s.close();
});
