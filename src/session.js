import { randomUUID } from 'node:crypto';
import { CommandBlocks } from './command-blocks.js';
import { Recording } from './recording.js';
// Upper bound on how long close() waits for the emulator write chain to settle.
// Normally the chain is already resolved and this timer is cleared immediately;
// it only elapses when a write callback never fires.
const CLOSE_GRACE_MS = 2000;
export function dimensions(cols,rows) {
  if (!Number.isInteger(cols)||!Number.isInteger(rows)||cols<2||cols>300||rows<2||rows>150) throw Error('Invalid dimensions');
}
// The whole buffer -- scrollback and screen -- as the emulator rendered it, so escapes are
// interpreted rather than stripped by pattern and an overwrite by a bare `\r` leaves only what
// was left on the line. A soft-wrapped row continues its line; every real line ends `\r\n`.
// Bounded by SESSION_SCROLLBACK: output that scrolled past it is in the recording, not here.
export function plainTextOf(terminal){
  const b=terminal.buffer.active,lines=[];
  for(let i=0;i<b.length;i++){
    const line=b.getLine(i);if(!line)continue;
    const text=line.translateToString(true);
    if(line.isWrapped&&lines.length)lines[lines.length-1]+=text;else lines.push(text);
  }
  while(lines.length&&lines[lines.length-1]==='')lines.pop();
  return lines.length?lines.join('\r\n')+'\r\n':'';
}
// SGR colour parameters for one cell side: a 16-colour palette entry is its plain SGR code
// (30-37/90-97, or 40-47/100-107 for background), anything richer is the parameter string
// xterm would accept back ("38;5;196", "48;2;1;2;3"). null means the terminal default.
function sgrColour(cell,background){
  const base=background?40:30,ext=background?48:38;
  const palette=background?cell.isBgPalette():cell.isFgPalette();
  const rgb=background?cell.isBgRGB():cell.isFgRGB();
  const colour=background?cell.getBgColor():cell.getFgColor();
  if(palette){
    if(colour<8)return base+colour;
    if(colour<16)return base+60+colour-8;
    return `${ext};5;${colour}`;
  }
  if(rgb)return `${ext};2;${(colour>>16)&255};${(colour>>8)&255};${colour&255}`;
  return null;
}
const sameStyle=(a,b)=>a.fg===b.fg&&a.bg===b.bg&&a.bold===b.bold&&a.underline===b.underline&&a.inverse===b.inverse;
// One viewport row as styled runs: consecutive cells with identical attributes merged into
// {text,fg,bg,bold,underline,inverse}. The trailing continuation cell of a wide character
// (width 0) carries no text and is skipped; trailing blank cells with default attributes are
// dropped, as translateToString(true) drops them from the plain line.
export function styledRowOf(line,cols){
  const runs=[];
  if(!line)return runs;
  const cell=line.getCell(0);
  let end=0;
  const cells=[];
  for(let x=0;x<cols;x++){
    const c=line.getCell(x,cell);if(!c)break;
    const width=c.getWidth();if(width===0)continue;
    const style={fg:sgrColour(c,false),bg:sgrColour(c,true),bold:!!c.isBold(),underline:!!c.isUnderline(),inverse:!!c.isInverse()};
    const chars=c.getChars()||' ';
    cells.push({chars,style});
    if(chars!==' '||style.fg!==null||style.bg!==null||style.underline||style.inverse)end=cells.length;
  }
  for(const {chars,style} of cells.slice(0,end)){
    const last=runs[runs.length-1];
    if(last&&sameStyle(last,style))last.text+=chars;
    else runs.push({text:chars,...style});
  }
  return runs;
}
// The viewport as a desktop frame: the plain lines every consumer already reads (recording,
// MCP and terminal.observe keep using these and only these) plus, alongside them, one array of
// styled runs per row for a client that can paint attributes. Added to an observation only when
// the request asks with `styled: true`, so no existing response changes shape.
export function styledFrameOf(terminal){
  const b=terminal.buffer.active,lines=[],styledRows=[];
  for(let i=0;i<terminal.rows;i++){
    const line=b.getLine(b.baseY+i);
    lines.push(line?.translateToString(true)??'');
    styledRows.push(styledRowOf(line,terminal.cols));
  }
  return {lines,styledRows};
}
// A blocked wait holds a timer and a closure for as long as it lives. A connection that is destroyed
// leaves its waits running (#109: 1,280 waiters with 0 connections), so the set is bounded here as
// well as in the transport -- the session is the thing that actually accumulates them.
const MAX_WAITERS = Number(process.env.SENTIORA_MAX_WAITERS ?? 512);

export class Session {
  // Lifecycle states, in order: 'spawned' (child exists, nothing rendered yet)
  // -> 'operational' (the emulator has rendered at least one chunk) -> 'exited'
  // (child is gone, resources still held) -> 'released' (close() done).
  // There is deliberately no 'ready' state: whether the application is ready to
  // accept input is only knowable from an observable condition the caller
  // defines, such as a prompt appearing on screen. 'spawned' is not readiness.
  constructor(pty, terminal, options = {}) {
    this.id=randomUUID(); this.owner=randomUUID(); this.pty=pty; this.terminal=terminal;
    // Tokens that used to own this session. Kept so a displaced owner can be told it was
    // displaced, instead of getting the same answer a stranger gets (see takeover-design.md).
    this.retiredOwners=new Set();
    this.state='spawned';
    this.revision=0; this.pending=Promise.resolve(); this.exit=null; this.closed=false;
    this.lastActivity=Date.now(); this.waiters=new Set();
    this.writeErrors=0; this.lastWriteError=null;
    this.renderErrors=0; this.lastRenderError=null; this.closeError=null;
    // The recording's snapshot provider must be synchronous: it is called from
    // inside the write chain when the ring truncates, and awaiting this.pending
    // there would wait on the very chain that is running, deadlocking close() and
    // every observer with it.
    this.recording=new Recording({
      inputRecorded: options.recordInput === true,
      limit: options.recordBytes,
      cols: terminal?.cols, rows: terminal?.rows,
      snapshotProvider: ()=>this.screenSnapshot(),
    });
    // Seed the ring with the initial screen. An empty ring would make an attach hand
    // back cursor 0, so the consumer's next poll would attach again immediately
    // instead of long-polling -- a busy loop for as long as the child stays quiet.
    // It also gives a recording a defined starting state to replay from.
    this.recording.recordSnapshot(this.screenSnapshot());
    // The on-disk copy (T-SEN-07), opened by the caller before the child was spawned so the
    // file exists, owner-only, before any command runs. Null when the caller asked for none.
    this.durable=options.durable??null;
    this.durableError=null;
    this.blocks=new CommandBlocks(terminal);
    this.subscriptions=[
      this.blocks,
      // A rejected emulator write must not poison `pending`: observe(), input(),
      // wait(), resize() and close() all await it, so one bad chunk would make the
      // session permanently unobservable and -- because close() awaits it too --
      // unclosable, stranding its registry slot (issue #14). The failure is counted
      // rather than swallowed so a caller can see that output was dropped.
      pty.onData(data=>{this.writeDurable(data);if(!this.closed) this.pending=this.pending
        .then(()=>new Promise(resolve=>terminal.write(data,resolve)))
        // Recorded only once the emulator has accepted the chunk, and not on the
        // error path. That ordering is what keeps the acceptance criterion true: a
        // truncation snapshot is taken from the screen as it stands, so it must not
        // be taken ahead of the chunk being recorded, and a chunk the emulator
        // dropped is not on the screen either -- replaying it would diverge from
        // observe(). renderErrors already reports what was dropped.
        .then(()=>{if(this.state==='spawned')this.state='operational';this.recording.recordOutput(data);},error=>{this.renderErrors++;this.lastRenderError={code:error?.code??null,message:error?.message??String(error)};})
        .then(()=>this.changed())}),
      // Finalized only once the write chain has drained, so the chunks the child printed just
      // before exiting are already on disk when the recording is declared complete.
      pty.onExit(exit=>{this.exit=exit;if(this.state!=='released')this.state='exited';this.recording.recordExit(exit);this.pending=this.pending.then(()=>this.finalizeDurable());this.changed();}),
      terminal.onData(data=>{if(!this.closed&&!this.exit)pty.write(data);})
    ];
    const guard=this.guardInputSocket();
    if(guard)this.subscriptions.push(guard);
  }
  // Read live rather than cached. node-pty 1.1.0 reports the child pid
  // synchronously from spawn, but 1.2.0-beta defers the pty connection until its
  // conout worker is ready and reports 0 until then, so caching in the
  // constructor would freeze that 0 for the life of the session. 0 maps to null
  // so a caller can distinguish "not known yet" from a real pid; the value is
  // stable once the child is producing output.
  get pid(){return this.pty?.pid||null;}
  // node-pty guards its ConPTY output socket but attaches no 'error' listener to
  // the input socket, so an asynchronous write failure -- EAGAIN once the input
  // pipe is full, EINVAL once the child is gone -- surfaces as an unhandled
  // 'error' event that kills the host process and every other session with it.
  // A single failed terminal.type must not be able to do that. Reached
  // defensively: if node-pty renames these internals the guard no-ops instead of
  // throwing. Tracked as writeErrors so a caller can see that input was lost.
  guardInputSocket(){
    const socket=this.pty?._agent?.inSocket;
    if(!socket||typeof socket.on!=='function')return null;
    const onError=error=>{this.writeErrors++;this.lastWriteError={code:error?.code??null,message:error?.message??String(error)};this.changed();};
    socket.on('error',onError);
    return {dispose:()=>{socket.removeListener('error',onError);}};
  }
  // Written straight from the PTY, before the emulator sees the chunk: a synchronous write is
  // what makes the bytes survive a SIGKILL of the host, and a chunk the emulator rejects is
  // still output the child produced. A failed write (disk full, say) is recorded rather than
  // thrown -- it must not take the session, or the host, down with it -- and the recording is
  // abandoned unfinalized, so it can never be read back as complete.
  writeDurable(data){
    const durable=this.durable;
    if(!durable||durable.finalized||this.durableError)return;
    try{durable.write(data);}catch(error){this.durableError=error?.message??String(error);}
  }
  // The exit code goes into the metadata (T-SEN-09); a child ended by a signal, or a session
  // closed before its child exited, records null rather than a code it never returned.
  finalizeDurable(){
    if(!this.durable||this.durable.finalized||this.durableError)return;
    const exit=this.exit;
    const exitCode=exit&&!exit.signal&&Number.isInteger(exit.exitCode)?exit.exitCode:null;
    try{this.durable.finalize({exitCode});}catch(error){this.durableError=error?.message??String(error);}
  }
  changed(){this.revision++;this.lastActivity=Date.now();for(const wake of this.waiters)wake();}
  // Synchronous screen read. observe() is this plus a wait for the write chain, and
  // the recording's truncation path needs it without that wait -- see the note on
  // snapshotProvider in the constructor.
  screenSnapshot(){
    const t=this.terminal,b=t.buffer.active;
    return {cols:t.cols,rows:t.rows,cursor:{x:b.cursorX,y:b.cursorY},screen:Array.from({length:t.rows},(_,i)=>b.getLine(b.baseY+i)?.translateToString(true)??'').join('\n')};
  }
  // Plain lines plus styled rows of the current viewport (T-SEN-11). Deliberately separate
  // from observationSync so an observation keeps its exact shape unless styled rows are asked for.
  styledFrame(){return styledFrameOf(this.terminal);}
  // The full observation, synchronously. observe() is this after awaiting the write
  // chain; stream() needs it WITHOUT a second await, because every await is a point
  // where another request's continuation can run and change what gets reported.
  observationSync(){
    const snap=this.screenSnapshot();
    // Field order is deliberately identical to the pre-#27 response. Nothing in tree
    // depends on it, but "no existing method changed shape" ought to hold at the
    // serialised-byte level and not only in the field-set sense, so a client
    // comparing responses sees no difference at all.
    return {sessionId:this.id,pid:this.pid,state:this.state,revision:this.revision,running:!this.exit&&!this.closed,exit:this.exit,cols:snap.cols,rows:snap.rows,writeErrors:this.writeErrors,renderErrors:this.renderErrors,cursor:snap.cursor,screen:snap.screen,idleMilliseconds:Date.now()-this.lastActivity};
  }
  // `styled` adds the styled rows, read in the same synchronous block as the screen: an await
  // between the two could pair one revision's text with another's colours.
  // `blocks` adds their version and the last command's result: the blocks come from commandBlocks().
  async observe({styled=false,blocks=false}={}){
    await this.pending;
    const observation=this.observationSync();
    return {...observation,...(styled?{styledRows:this.styledFrame().styledRows}:{}),...(blocks?{blocksVersion:this.blocks.version,lastCommand:this.blocks.last}:{})};
  }
  async commandBlocks(){
    await this.pending;
    return {sessionId:this.id,version:this.blocks.version,dropped:this.blocks.dropped,blocks:this.blocks.list()};
  }
  /**
   * The error for a token that is not this session's owner.
   *
   * A displaced owner and a stranger need different answers: the first is a lifecycle event the
   * holder can react to, the second is a caller bug. Returning one string for both (as this did)
   * makes an agent that lost the keyboard indistinguishable from one that never had it.
   */
  ownershipError(candidate,message='Input ownership required'){
    return this.retiredOwners?.has(candidate)?Error('Ownership lost'):Error(message);
  }

  /** Records that something about the writer changed, without recording what was written. */
  markBoundary(reason){try{this.recording.recordBoundary(reason);}catch{/* a boundary is not worth a failure */}}

  async input({owner,revision,text}){
    await this.pending;
    if(this.closed||this.exit)throw Error('Session not running');
    if(owner!==this.owner)throw this.ownershipError(owner);
    if(revision!==this.revision)throw Error('Stale observation');
    if(typeof text!=='string'||text.length>65536)throw Error('Invalid input');
    // Recorded only after every rejection above, so a refused keystroke is not
    // recorded as though it had been typed. recordInput is a no-op unless the
    // caller asked for input recording at create time.
    this.pty.write(text);this.recording.recordInput(text);this.changed();return {revision:this.revision};
  }
  async wait(after,timeout=1000,options){
    if(!Number.isSafeInteger(after)||after<0||!Number.isFinite(timeout)||timeout<0)throw Error('Invalid wait');
    await this.pending;
    if(this.revision===after&&!this.exit&&!this.closed)await new Promise(resolve=>{
      const wake=()=>{clearTimeout(timer);this.waiters.delete(wake);resolve();};
      if(this.waiters.size>=MAX_WAITERS)throw Error('Too many waiters');
      const timer=setTimeout(wake,Math.min(timeout,30000));this.waiters.add(wake);
    });
    return this.observe(options);
  }
  async resize(owner,cols,rows,options){
    await this.pending;
    if(owner!==this.owner||this.closed||this.exit)throw owner!==this.owner
      ? this.ownershipError(owner,'Resize denied')
      : Error('Resize denied');
    dimensions(cols,rows);this.pty.resize(cols,rows);this.terminal.resize(cols,rows);this.recording.recordResize(cols,rows);this.changed();return this.observe(options);
  }
  // Read-only live stream (issue #27). A watcher polls with the cursor it was last
  // given; it never needs the owner token and never receives one, and there is no
  // path from here to input().
  //
  // Deliberately a poll rather than a server-initiated notification: pushing
  // unsolicited lines on stdout would break the framing invariant WIN-15 pins (a
  // child must never be able to put a line on the RPC channel), and every existing
  // client parses stdout as responses. docs/desktop/living-terminal.md §9.1 already
  // flags the push variant as needing "a deliberate framing decision, not a
  // drive-by change", so it stays a proposal.
  async stream(afterSequence,timeout=1000){
    const cursor=afterSequence===undefined||afterSequence===null?0:afterSequence;
    if(!Number.isSafeInteger(cursor)||cursor<0)throw Error('Invalid sequence');
    if(!Number.isFinite(timeout)||timeout<0)throw Error('Invalid stream');
    await this.pending;
    // Falling behind the ring is reported rather than papered over: a gap-free
    // replay from a stale cursor is impossible.
    const resync=this.recording.missedEvents(cursor);
    // A snapshot response carries NO events, and nextSequence is the ring position the
    // snapshot was taken at. Returning both would be self-contradictory: the snapshot
    // already accounts for those bytes, so a consumer that rendered it and then
    // applied the events would paint that output twice. One snapshot, one cursor, no
    // overlap. It also means an attach or a resync answers immediately instead of
    // waiting out timeoutMs for events the caller has no use for.
    if(cursor===0||resync){
      // The screen, the ring position and the lifecycle fields are all read in ONE
      // synchronous block, with no await between them. That is load-bearing rather
      // than tidy: resize() records outside the emulator write chain, so when its
      // continuation is queued on the same `pending` it can run between an awaited
      // screen read and a later cursor read. The consumer would then get a
      // pre-resize snapshot with a cursor PAST the resize event it is never given --
      // permanent geometry divergence, silently. The first version of this did
      // `await this.observe()` and then read latestSequence, which is exactly that.
      const snapshot=this.observationSync();
      const at=this.recording.latestSequence;
      return {
        sessionId:this.id,state:snapshot.state,running:snapshot.running,exit:snapshot.exit,
        oldestSequence:this.recording.oldestSequence,
        truncated:this.recording.truncated,droppedEvents:this.recording.droppedEvents,
        inputRecorded:this.recording.inputRecorded,
        resync,revision:snapshot.revision,snapshot,events:[],nextSequence:at,latestSequence:at,
      };
    }
    let selected=this.recording.eventsAfter(cursor,{includeInput:false});
    // Waiting reuses the same waiter set as wait(), so a stream poll is woken by the
    // next change instead of spinning. It is capped by the SAME guard -- the comment here used to
    // claim "capped identically" while no guard existed, which made the cap bypassable via
    // terminal.stream (#124, M1: cap 4, eight streams accepted, and the owner's own wait refused).
    if(!selected.events.length&&!this.exit&&!this.closed){
      await new Promise(resolve=>{
        const wake=()=>{clearTimeout(timer);this.waiters.delete(wake);resolve();};
        if(this.waiters.size>=MAX_WAITERS)throw Error('Too many waiters');
        const timer=setTimeout(wake,Math.min(timeout,30000));this.waiters.add(wake);
      });
      await this.pending;
      selected=this.recording.eventsAfter(cursor,{includeInput:false});
    }
    const events=selected.events;
    // Never the owner token: a watcher must not be able to type. Pinned by test.
    return {
      sessionId:this.id,state:this.state,running:!this.exit&&!this.closed,exit:this.exit,
      oldestSequence:this.recording.oldestSequence,
      truncated:this.recording.truncated,droppedEvents:this.recording.droppedEvents,
      inputRecorded:this.recording.inputRecorded,
      resync:false,revision:this.revision,snapshot:null,events,
      nextSequence:events.length?events[events.length-1].seq:cursor,
      latestSequence:this.recording.latestSequence};
  }
  // Owner-gated: unlike the stream this can contain keystrokes, which is exactly
  // what may hold a secret. The ownership check lives in dispatch next to the other
  // gated methods.
  recordingPayload(){
    const {events}=this.recording.eventsAfter(0,{byteCap:Infinity,includeInput:true});
    return {...this.recording.toJSON(),sessionId:this.id,revision:this.revision,events};
  }
  // kill() is required even after a natural exit: on Windows node-pty only
  // disposes its ConPTY conout worker thread from kill(), and a live worker
  // keeps the host event loop alive forever.
  // close() neither throws nor hangs. Its callers deregister on the assumption
  // that cleanup completed, so a rejection here -- a poisoned write chain, a
  // disposed handle -- would abort that deregistration and strand the slot
  // (issue #14). A write chain that never settles strands it just as thoroughly
  // by never returning, so the wait is bounded: an emulator that does not invoke
  // its write callback must not be able to hang terminal.close forever. The first
  // failure is recorded rather than thrown so the caller can report it.

  /**
   * Releases the conout worker when node-pty only *queued* the kill (#63).
   *
   * `WindowsTerminal.kill()` runs at once only if the terminal is ready; otherwise its callback waits
   * in `_deferreds` for a readiness that a session being torn down never reaches. That callback is the
   * only caller of `ConoutConnection.dispose()`, whose timer is the only caller of
   * `worker.terminate()` — so for a child that dies before readiness nothing releases the worker, and
   * its MessagePort keeps the event loop alive after shutdown.
   *
   * `unref()` rather than `terminate()`: it makes the loop able to drain without disturbing the exit
   * path, which terminate() was measured to break (five teardown tests in ST14-* timed out and the
   * native suite hung). The worker is then reaped with the process.
   *
   * Deliberately synchronous and fully guarded: a close must not wait on the very resource it is
   * releasing, and these fields are private to node-pty.
   */
  releaseDeferredKill(){
    if(process.platform!=='win32')return;
    // Only the deferred case: a ready terminal's kill() already ran and released its own worker.
    if(this.pty?._isReady!==false)return;
    const worker=this.pty?._agent?._conoutSocketWorker?._worker;
    if(!worker||typeof worker.unref!=='function')return;
    try{worker.unref();}catch(error){this.noteCloseError(error);}
  }
  async close(){
    if(this.closed)return;
    this.closed=true;
  const closingPid=this.pid; // captured before kill: node-pty may clear it on exit
try{this.pty.kill();}catch(error){this.noteCloseError(error);}
    this.releaseDeferredKill();
    this.state='released';this.changed();
    let timer;
    try{
      await Promise.race([this.pending,new Promise(resolve=>{timer=setTimeout(resolve,CLOSE_GRACE_MS);})]);
  // pty.kill() issues the kill; on Windows the child is not dead when it returns. A caller that treats
  // close() as "the PTY is gone" leaks it when the runtime is in-process (#21: TK-07 left one fixture
  // running per isolated run, traced to a registered session). Wait, bounded, and only then return.
  if(Number.isInteger(closingPid)&&closingPid>0){
    const killDeadline=Date.now()+2000;
    while(Date.now()<killDeadline){
      try{process.kill(closingPid,0);}catch{break;}
      await new Promise(resolve=>setTimeout(resolve,25));
    }
  }
    }catch(error){this.noteCloseError(error);}finally{clearTimeout(timer);}
    for(const s of this.subscriptions){try{s.dispose();}catch(error){this.noteCloseError(error);}}
    // A session closed before its child exited still ends its recording here: every byte the
    // child produced up to the close is on disk, and nothing more can arrive.
    this.finalizeDurable();
    // The emulator is disposed but its buffer stays readable, and observing a
    // released session is a supported contract: a caller can still inspect the
    // last screen without keeping the session open. Do not add a `closed` guard to
    // observe() -- test/windows-native.test.js pins that behaviour.
    try{this.terminal.dispose();}catch(error){this.noteCloseError(error);}
  }
  noteCloseError(error){if(!this.closeError)this.closeError=error?.message??String(error);}
}
