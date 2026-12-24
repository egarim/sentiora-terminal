// Every PTY is created through the host seam (src/pty-host.js). The backend itself is imported only
// there, so 0009's process boundary changes one file rather than every call site.
import { createPtyHost } from './pty-host.js';
import { ptyPatched } from './pty-backend.js';
import xterm from '@xterm/headless';
import {createInterface} from 'node:readline';
import {randomBytes} from 'node:crypto';
import {existsSync,realpathSync,statSync} from 'node:fs';
import {isAbsolute,resolve as resolvePath} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Session,dimensions,plainTextOf} from './session.js';
import {sessionEnv,envValidationError} from './env.js';
import {SESSION_SCROLLBACK,startDurableRecording} from './recording.js';
import {TokenStore} from './tokens.js';
import {startSocketServer} from './socket-transport.js';
const {Terminal}=xterm;
export const sessions=new Map();
// One host for the runtime. 0009 replaces its internals with a child process; the call sites do not move.
export const host=createPtyHost();
export const SESSION_LIMIT=16;
// Ceiling on a per-session recording cap. A caller may ask for less; it may not ask
// for more, because an unbounded recording is precisely the unbounded memory growth
// issue #27 requires be impossible.
export const RECORD_BYTES_MAX=16*1024*1024;
// Creates whose response has not been confirmed delivered yet. They count against
// SESSION_LIMIT, because readline emits every complete line of a chunk
// synchronously: a client that pipelines creates runs all of their handlers to the
// first await before any of them registers, so a check that reads only
// sessions.size lets every one through. shutdown() also reaps them, which it cannot
// do from the registry because they are not in it yet.
const inflight=new Set();
let closing=false;
const keys={Enter:'\r',Escape:'\x1b',Tab:'\t',Backspace:'\x7f',Up:'\x1b[A',Down:'\x1b[B',Right:'\x1b[C',Left:'\x1b[D',CtrlC:'\x03'};
// node-pty's bundled-DLL ConPTY path is exposed so both providers can be
// compared, but it is NOT recommended and is not the default: measured over 30
// sessions it leaks one worker thread and ~6MB per session and leaves the host
// process unable to exit. See docs/validation/conpty-provider-comparison.md.
const conptyDllDefault=process.env.SENTIORA_CONPTY_DLL==='1';
// "The slot is free" and "the child is dead" are different claims. close() absorbs
// cleanup failures so that a rejection cannot strand the registry entry, so report
// what it absorbed rather than letting a surviving process pass silently as a clean
// close. stderr is diagnostics; it is never the JSON-RPC channel. Newlines are
// flattened so one failure stays one line.
async function abandon(session){
  // Cascade first: a child asked to die with its parent must not outlive the call that
  // closed the parent, and the recursion is the child's own edges' business.
  const doomed=childCascade.get(session.id);
  childCascade.delete(session.id);
  if(doomed){
    for(const childId of doomed){
      const child=sessions.get(childId);
      if(child)await abandon(child);
    }
  }
  // A child that closed on its own leaves no stale entry behind in its parent's set.
  for(const [parentId,children] of childCascade){
    if(children.delete(session.id)&&children.size===0)childCascade.delete(parentId);
  }
  await session.close();
  mailboxes.delete(session.id);
  // An edge dies with either end: a capability left behind would let the surviving end post
  // into a mailbox that will never be drained again.
  for(const [capability,edge] of edges)if(edge.parent===session.id||edge.child===session.id){edges.delete(capability);retireEdge(capability,edge);}
  // The tree loses this node and every link that named it: a detached child has no parent, and a
  // closed child is gone. Neither is a state a viewer should be told is still true.
  sessionParent.delete(session.id);
  for(const [childId,parentId] of sessionParent)if(parentId===session.id)sessionParent.delete(childId);
  if(session.closeError)process.stderr.write(`sentiora: cleanup failed for session ${session.id}: ${String(session.closeError).replace(/[\r\n]+/g,' ')}\n`);
  // A delegation must not outlive the session it was minted for.
  tokens.revokeSession(session.id);
  sessions.delete(session.id);
}
async function abandonAll(deferred){for(const d of deferred??[])await d.rollback();}
// A create that cannot produce its first observation would sit in `inflight`
// forever: not in the registry, so terminal.close answers Unknown session, but
// still holding a slot. Only teardown could reclaim it. Bounded for the same
// reason close() is -- a failure must not permanently consume capacity.
const CREATE_OBSERVE_GRACE_MS=10000;
// What CreateProcess can run is CreateProcess's decision, not this runtime's. An absolute
// path is allowed through when it names an existing file; a real non-image then fails
// inside connect() with ERROR_BAD_EXE_FORMAT, which scripts/patch-node-pty.mjs now cleans
// up, so refusing it here buys nothing and costs capability.
//
// An allowlist of .exe/.com/.bat/.cmd was tried and was wrong: measured, CreateProcess runs
// a valid PE named tool.bin or tool.scr, so the allowlist refused spawns that worked before
// it existed. The `.exe` fallback stays because CreateProcess appends that extension itself
// when the path has none of its own.
function win32Executable(command){
  try{if(statSync(command).isFile())return true;}catch{}
  try{return statSync(`${command}.exe`).isFile();}catch{return false;}
}
// Cross-session messaging (issue #34): a sequenced entry in a bounded, host-relayed queue --
// never keystrokes in the target's PTY. Keeping it off the PTY is the whole point: a message
// must not be rendered into scrollback or the recording, must not be erased by an ANSI
// repaint, and must never be mistakable for human input.
//
// The capability is minted per session and is deliberately NOT the owner token: holding it
// authorises messages only. There is no path from either method below to s.input(), so a
// session cannot type into another session just because it can send it a message.
const MAILBOX_MAX_BYTES=64*1024;      // one message, measured as its JSON encoding
const MAILBOX_DEPTH=256;              // queued per session; the oldest is dropped past this
const MAILBOX_POSTS_PER_SECOND=100;   // one sender cannot exhaust another's memory
const MAILBOX_MAX_WAIT_MS=30000;
const mailboxes=new Map();
// Scoped authorisations for callers that are not the owner (#4). Revoked by close, takeover and
// handover, and by shutdown, so a scope cannot outlive the session it was minted for.
let remoteServer=null;   // the opt-in socket transport, when --socket was given
const tokenAborts=new Map(); // token id -> Set<AbortController> of requests blocked on it
const tokens=new TokenStore({audit:event=>{try{process.stderr.write('AUDIT '+JSON.stringify(event)+'\n');}catch{}},onRevoke:entry=>{
  // Anything already blocked on this token stops now, rather than at its own timeout.
  for(const controller of tokenAborts.get(entry.id)??[])controller.abort();
  tokenAborts.delete(entry.id);
}});
// Parent/child edges (issue #35). One capability per edge, accepted at either end and
// nowhere else -- which is what makes "no sibling-to-sibling, no broadcast" structural
// rather than a policy someone could forget: a sibling never holds the edge's capability.
const edges=new Map();
// Edges that have been closed, kept briefly so the answer can say so. A caller whose message
// bounces off a dead edge needs to tell a lifecycle event from a bad token -- "Mailbox capability
// required" for both would send them debugging the wrong thing. Bounded: this is a diagnostic
// memory, not a registry, so the oldest entries fall out and are then indistinguishable again
// (which is correct: the edge is long gone).
const retiredEdges=new Map();
const RETIRED_EDGES_MAX=512;
function retireEdge(capability,edge){
  retiredEdges.set(capability,edge);
  while(retiredEdges.size>RETIRED_EDGES_MAX){retiredEdges.delete(retiredEdges.keys().next().value);}
}
// Children asked to die with their parent (issue #35): parent id -> child ids. Absent means the
// default, which is to detach -- a cascade has to be asked for, because killing processes a
// caller did not name is the more surprising behaviour.
const childCascade=new Map();
// child id -> parent id, for the session tree a viewer renders. The edge capability is the
// authority; this is only the shape, and it is cleared wherever the edge is retired.
const sessionParent=new Map();
function edgeCapability(){return randomBytes(24).toString('hex');}
function newMailbox(){return {capability:randomBytes(24).toString('hex'),queue:[],next:1,dropped:0,waiters:new Set(),recent:[]};}
function acceptsCapability(sessionId,capability){
  if(typeof capability!=='string')return false;
  const own=mailboxes.get(sessionId);
  if(own&&capability===own.capability)return true;
  const edge=edges.get(capability);
  return Boolean(edge)&&(edge.parent===sessionId||edge.child===sessionId);
}
function mailboxFor(p){
  const mailbox=mailboxes.get(p?.sessionId);
  if(!mailbox)throw Error('Unknown session');
  if(!acceptsCapability(p.sessionId,p.capability)){
    // A capability that was real until its edge closed is a different answer from one that never
    // was: the first is a lifecycle event, the second is a bug in the caller.
    const retired=retiredEdges.get(p.capability);
    if(retired&&(retired.parent===p.sessionId||retired.child===p.sessionId))throw Error('Edge closed');
    throw Error('Mailbox capability required');
  }
  return mailbox;
}
function mailboxDrain(mailbox,after){
  return {messages:mailbox.queue.filter(m=>m.sequence>after),nextSequence:mailbox.next-1,dropped:mailbox.dropped};
}
// Who sent it, when the runtime can know. A post made with an edge capability comes from the
// other end of that edge by construction -- only that pair holds the capability -- so direction is
// attributable without trusting the caller. A post made with a session's own mailbox capability is
// the host speaking and has no sender.
function senderFor(sessionId,capability){
  const edge=edges.get(capability);
  if(!edge)return null;
  if(edge.child===sessionId)return edge.parent;
  if(edge.parent===sessionId)return edge.child;
  return null;
}
function mailboxPost(mailbox,payload,from=null){
  let encoded;
  try{encoded=JSON.stringify(payload);}catch{throw Error('Invalid message');}
  if(typeof encoded!=='string')throw Error('Invalid message');
  if(encoded.length>MAILBOX_MAX_BYTES)throw Error('Message too large');
  const now=Date.now();
  mailbox.recent=mailbox.recent.filter(at=>now-at<1000);
  if(mailbox.recent.length>=MAILBOX_POSTS_PER_SECOND)throw Error('Too many messages');
  mailbox.recent.push(now);
  const sequence=mailbox.next++;
  mailbox.queue.push({sequence,payload,from});
  // Dropped, never reordered: the gap is reported through `dropped`, the same way a
  // stream reports resync rather than silently losing bytes.
  if(mailbox.queue.length>MAILBOX_DEPTH){mailbox.queue.shift();mailbox.dropped+=1;}
  for(const wake of [...mailbox.waiters])wake();
  return {sequence,dropped:mailbox.dropped};
}
function mailboxWait(mailbox,afterSequence,timeoutMs){
  const after=Number.isSafeInteger(afterSequence)&&afterSequence>0?afterSequence:0;
  if(mailbox.queue.some(m=>m.sequence>after))return Promise.resolve(mailboxDrain(mailbox,after));
  const wait=Math.max(0,Math.min(Number.isSafeInteger(timeoutMs)?timeoutMs:0,MAILBOX_MAX_WAIT_MS));
  return new Promise(resolve=>{
    let timer;
    const finish=()=>{mailbox.waiters.delete(finish);clearTimeout(timer);resolve(mailboxDrain(mailbox,after));};
    timer=setTimeout(finish,wait);
    // Unref'd so a pending long poll can never be the reason the host cannot exit.
    if(typeof timer.unref==='function')timer.unref();
    mailbox.waiters.add(finish);
  });
}
// terminal.create is the only method that registers state, so it is the only one
// that can strand a session: the owner token travels in the create response, and a
// caller that never receives it can never close the session or free its slot. The
// session is therefore spawned and observed first and enters the registry only once
// the transport has confirmed those bytes -- commit() on success, rollback() on
// anything else.
// Creates that have passed the limit check but have not spawned yet. The check and this counter are
// one synchronous step. Without that, a spawn that yields -- a child-process host, 0009 -- lets two
// pipelined creates past the limit before either registers, which ST14-12 catches.
let reserved=0;
async function createSession(p){
if(sessions.size+inflight.size+reserved>=SESSION_LIMIT)throw Error('Session limit');
reserved+=1;
try{return await createSessionInner(p);}finally{reserved-=1;}
}
async function createSessionInner(p){
  const {command,args=[],cwd=process.cwd(),cols=120,rows=40,conptyDll,env,recordInput,recordBytes,recordFile,parent,closeChildren,takeover,styled,blocks}=p;dimensions(cols,rows);
  if(typeof command!=='string'||!command||!Array.isArray(args)||args.some(a=>typeof a!=='string'))throw Error('Invalid command');
  if(conptyDll!==undefined&&typeof conptyDll!=='boolean')throw Error('Invalid conptyDll');
  // Keystrokes can carry secrets, so recording them is opt-in and the default is
  // off. Validated like conptyDll rather than coerced: a caller passing "false" as a
  // string must be told it was wrong, not silently given input recording.
  if(recordInput!==undefined&&typeof recordInput!=='boolean')throw Error('Invalid recordInput');
  // Per-session recording cap. Configurable rather than fixed for two reasons: a
  // caller keeping long sessions as evidence wants more history than a caller
  // watching a short one, and the truncation path -- the one that decides whether a
  // replay is still exact -- cannot be tested end to end through a real PTY at the
  // default 1 MiB without pushing a megabyte of output through ConPTY in CI.
  // Capped so a caller cannot ask the host for unbounded memory, which is the thing
  // issue #27 explicitly requires be impossible.
  if(recordBytes!==undefined){
    if(!Number.isSafeInteger(recordBytes)||recordBytes<1024)throw Error('Invalid recordBytes');
    if(recordBytes>RECORD_BYTES_MAX)throw Error('Invalid recordBytes');
  }
  // A durable recording (T-SEN-07) is kept only where the caller said, and only at an absolute
  // path: a relative one would land wherever the runtime happened to be started.
  if(recordFile!==undefined&&(typeof recordFile!=='string'||!recordFile||!isAbsolute(recordFile)))throw Error('Invalid recordFile');
  // Validated before anything is spawned, and the message names no value: an error
  // that quoted the offending entry would leak the secret it was rejecting into a
  // JSON-RPC response and every log downstream of it.
  const envError=envValidationError(env);if(envError)throw Error(envError);
  // A spawn that fails inside node-pty's Windows connect() leaks its ConPTY worker: the
  // worker is started before CreateProcess runs, and on failure the caller never receives
  // a terminal to kill, so the host can never exit (WIN-21: measured 20s forced shutdown
  // after a bad cwd; WIN-22: the same leak from a command that exists but is not an
  // executable image). Both cases are decidable here, before anything is created, so
  // both are refused here. The message names no value for the same reason as above.
  if(process.platform==='win32'){
    let usableCwd=false;
    try{usableCwd=statSync(cwd).isDirectory();}catch{}
    if(!usableCwd)throw Error('Invalid cwd');
    if(isAbsolute(command)&&!win32Executable(command))throw Error('Invalid command');
  }else{
    // POSIX forkpty defers chdir/exec failures to the forked child, so spawn() returns a
    // pid for a cwd that does not exist and the caller is handed a session whose child is
    // already dead -- AGENT-02 requires an error, not a session with no child. Decidable
    // here, before anything is spawned. Windows keeps its own refusal above unchanged.
    let usableCwd=false;
    try{usableCwd=statSync(cwd).isDirectory();}catch{}
    if(!usableCwd)throw Error('Invalid cwd: working directory does not exist');
  }
  // A parent edge (issue #35) is decided before anything is spawned, like the cwd and the
  // command: an unknown parent must not leave a child process behind. The capability travels
  // to the child through its env allowlist, never through an inherited owner token.
  let edge=null;
  if(closeChildren!==undefined&&typeof closeChildren!=='boolean')throw Error('Invalid closeChildren');
  // Takeover is opt-in at creation, like closeChildren: a session with no supervisor has no way to
  // be displaced, which is the safe default (docs/security/takeover-design.md).
  if(takeover!==undefined&&typeof takeover!=='boolean')throw Error('Invalid takeover');
  if(closeChildren!==undefined&&parent===undefined)throw Error('closeChildren requires a parent');
  if(parent!==undefined){
    if(typeof parent!=='string'||!sessions.has(parent))throw Error('Unknown parent');
    edge={parent,child:null,capability:edgeCapability()};
  }
  // Opened before the spawn, after every other check, so the file exists owner-only before any
  // command runs and a create refused for another reason leaves nothing on disk. A symbolic
  // link at the path is refused here by startDurableRecording, before it is written through.
  // The chunk ring is not this session's ring -- that one is bounded by bytes and reports its own
  // truncation on the stream -- so it is unbounded here: the file keeps every chunk, and an
  // overflow flag would mark a long session's faithful copy as incomplete for no reason.
  const durable=recordFile===undefined?null:startDurableRecording({path:recordFile,ringCapacity:Number.MAX_SAFE_INTEGER,command,args,cwd});
  const terminal=new Terminal({cols,rows,scrollback:SESSION_SCROLLBACK,allowProposedApi:true});
  let child;
  const childEnv=edge?sessionEnv({...env,SENTIORA_MAILBOX_CAPABILITY:edge.capability,SENTIORA_PARENT_SESSION:edge.parent}):sessionEnv(env);
  try{child=host.spawn(command,args,{name:'xterm-256color',cols,rows,cwd,env:childEnv,useConptyDll:conptyDll??conptyDllDefault});}
  catch(e){terminal.dispose();try{durable?.finalize();}catch{}throw e;}
  let s;
  try{s=new Session(child,terminal,{recordInput:recordInput===true,recordBytes,durable});
  // Single-use authority to displace this session's owner. Only when the caller asked for it,
  // and never returned by list/observe: it is a capability (docs/security/takeover-design.md).
  if(takeover===true)s.takeoverCapability=randomBytes(24).toString('hex');}catch(e){try{child.kill();}catch{}try{terminal.dispose();}catch{}try{durable?.finalize();}catch{}throw e;}
  const mailbox=newMailbox();
  const record={
    session:s,settled:false,
    commit(){
      if(this.settled)return null;
      this.settled=true;inflight.delete(this);
      // Teardown can begin while a response is still in flight. Registering then
      // would put the session somewhere nothing will ever drain it, so the
      // delivery guarantee yields to the shutdown guarantee.
      if(closing){void abandon(s);return null;}
      if(edge){edge.child=s.id;edges.set(edge.capability,edge);sessionParent.set(s.id,edge.parent);}
      if(edge&&closeChildren===true){
        const children=childCascade.get(edge.parent)??new Set();
        children.add(s.id);childCascade.set(edge.parent,children);
      }
      sessions.set(s.id,s);mailboxes.set(s.id,mailbox);return s;
    },
    rollback(){if(this.settled)return;this.settled=true;inflight.delete(this);return abandon(s);},
  };
  inflight.add(record);
  let result;
  const observation=(async()=>({...await s.observe({styled:styled===true,blocks:blocks===true}),owner:s.owner,recording:durable?durable.path:null,mailbox:mailbox.capability,...(edge?{childMailbox:edge.capability,parent:edge.parent}:{}),...(s.takeoverCapability?{takeover:s.takeoverCapability}:{})}))();
  // If the race below times out, the observation is still pending; swallow its
  // eventual rejection so it cannot surface as an unhandled one.
  observation.catch(()=>{});
  let timer;
  try{
    result=await Promise.race([
      observation,
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Session observation timed out')),CREATE_OBSERVE_GRACE_MS);}),
    ]);
  }catch(e){await record.rollback();throw e;}finally{clearTimeout(timer);}
  return {result,session:s,commit:()=>record.commit(),rollback:()=>record.rollback()};
}
// terminal.run (T-SEN-08): one command, run to its end in a fresh session, answered with its
// evidence -- exit code, plain text, final screen and, when asked for, the recording file.
// The session is never registered: no owner token leaves the runtime, nothing can type into it,
// and it is gone when the answer is. It still holds a slot while it runs, through the same
// in-flight accounting a create uses, so a caller cannot run past SESSION_LIMIT.
export const RUN_TIMEOUT_DEFAULT_MS=60000;
export const RUN_TIMEOUT_MAX_MS=60*60*1000;
const RUN_TIMED_OUT=-32002;
// A command without args is a command line, and a command line is the shell's to parse. With
// args it is spawned directly, exactly as terminal.create would.
function runCommandLine(command){
  if(process.platform==='win32')return {command:process.env.ComSpec||'cmd.exe',args:['/d','/s','/c',command]};
  return {command:'/bin/sh',args:['-c',command]};
}
async function runToExit(p){
  const {command,args,timeoutMs=RUN_TIMEOUT_DEFAULT_MS,recordFile,cwd=process.cwd()}=p;
  if(typeof command!=='string'||!command)throw Error('Invalid command');
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>RUN_TIMEOUT_MAX_MS)throw Error('Invalid timeoutMs');
  // Relative to the run's own cwd, unlike terminal.create: a run is one command line, and a
  // recording beside it is the natural place to ask for it. The answer names the path as given.
  if(recordFile!==undefined&&(typeof recordFile!=='string'||!recordFile))throw Error('Invalid recordFile');
  if(typeof cwd!=='string')throw Error('Invalid cwd');
  const spawned=args===undefined?runCommandLine(command):{command,args};
  // Only what a run may set is forwarded: no parent edge, no takeover, no input recording --
  // nothing types into a run, so there would be nothing to record.
  const created=await createSession({
    command:spawned.command,args:spawned.args,cwd,cols:p.cols,rows:p.rows,env:p.env,conptyDll:p.conptyDll,
    ...(recordFile===undefined?{}:{recordFile:resolvePath(cwd,recordFile)}),
  });
  const s=created.session;
  try{
    const deadline=Date.now()+timeoutMs;
    while(!s.exit&&!s.closed){
      const remaining=deadline-Date.now();
      if(remaining<=0)throw Object.assign(Error(`terminal.run timed out after ${timeoutMs}ms`),{code:RUN_TIMED_OUT});
      await s.wait(s.revision,remaining);
    }
    if(!s.exit)throw Error('Session closed before the command exited');
    // The write chain carries the last chunks and, after them, the recording's finalize.
    const observation=await s.observe();
    return {
      exitCode:s.exit.exitCode,signal:s.exit.signal??null,
      plainText:plainTextOf(s.terminal),finalScreen:observation.screen,
      recordFile:recordFile??null,
      ...(s.durableError?{recordError:s.durableError}:{}),
    };
  }finally{
    await created.rollback();
  }
}
// deferred is required rather than defaulted: a create pushed into a throwaway
// array is a session no caller can ever commit or roll back, which is precisely the
// leak this file exists to prevent. Checked before anything is spawned.
// What a delegated token may reach. The transport does not decide this: a verified token is an
// authority in its own right, and the dispatcher is the one place that knows what a method needs
// (#92, finding 1 -- the transport used to hold a duplicate table and then the dispatcher asked
// for a different credential, which made every non-observe scope inert).
// A refusal is -32001, the same code the socket transport used to produce, so a client sees one
// answer whichever layer decided it.
const unauthorized=message=>Object.assign(new Error(message),{code:-32001});
const SCOPE_FOR_METHOD=Object.freeze({
  'terminal.observe':'observe','terminal.wait':'observe','terminal.stream':'observe','terminal.list':'observe','terminal.blocks':'observe',
  'terminal.type':'input','terminal.key':'input','terminal.resize':'input','terminal.close':'input',
  'terminal.post':'mailbox','terminal.mailbox':'mailbox',
  'terminal.recording':'record',
});
// The interoperability contract (docs/integrations/telekinesis.md, T-SEN-10). Its version is the
// protocolVersion initialize reports; a request may carry it as params.contractVersion, and one that
// names another version is refused rather than answered under rules it did not ask for. A request
// without it is answered as before.
export const CONTRACT_VERSION=1;
const CONTRACT_VERSION_MISMATCH=-32003;
// JSON-RPC 2.0's own code for a method the server does not have.
const METHOD_NOT_FOUND=-32601;
// Every method dispatch answers. test/telekinesis-contract.test.js holds this equal to the contract's
// method list, so a method added or removed here without the document fails the suite.
export const METHODS=Object.freeze([
  'initialize','terminal.create','terminal.run','terminal.list','terminal.observe','terminal.type',
  'terminal.key','terminal.wait','terminal.stream','terminal.recording','terminal.resize',
  'terminal.close','terminal.post','terminal.mailbox','terminal.grant','terminal.revoke',
  'terminal.takeover','terminal.handover','terminal.blocks',
]);
export async function dispatch(method,p,deferred,auth=null){
  if(!Array.isArray(deferred))throw Error('dispatch requires a deferred sink');
  if(closing)throw Error('Server shutting down');
  // A delegated token may only reach the methods in the table above. This runs before create/list
  // so a token cannot spawn a session or enumerate the host by asking for a method that predates
  // the session lookup.
  if(auth&&!Object.hasOwn(SCOPE_FOR_METHOD,method))throw unauthorized(`Method not available to a delegated token: ${method}`);
  if(!METHODS.includes(method))throw Object.assign(Error('Unknown method'),{code:METHOD_NOT_FOUND});
  if(p!==null&&typeof p==='object'&&Object.hasOwn(p,'contractVersion')&&p.contractVersion!==CONTRACT_VERSION)throw Object.assign(Error('Contract version mismatch'),{code:CONTRACT_VERSION_MISMATCH});
  // `stream` advertises the sequence-numbered read-only subscription added for
  // issue #27, so a client can feature-detect it instead of probing for an Unknown
  // method error. Additive: protocolVersion stays 1 because nothing existing
  // changed shape.
  if(method==='initialize')return {protocolVersion:CONTRACT_VERSION,platform:process.platform,arch:process.arch,conptyDll:conptyDllDefault,ptyPatched,stream:1,recording:1,mailbox:1,run:1,blocks:1};
  if(method==='terminal.create'){const created=await createSession(p);deferred.push(created);return created.result;}
  // Nothing deferred: the run's session is already gone when its answer is written, so a lost
  // answer strands nothing. A run spawns a process, so it is deliberately absent from
  // SCOPE_FOR_METHOD: a delegated token, whatever its scopes, was refused above (AUTH-05b).
  if(method==='terminal.run')return runToExit(p);
  if(method==='terminal.list'){
  // The list is observation: a token without `observe` must not read it. #95 found this returning the
  // session's screen to an `input` token -- a regression against the transport #94 removed, where the
  // list was filtered but also scope-checked.
  if(auth&&!auth.scopes.includes(SCOPE_FOR_METHOD['terminal.list']))throw unauthorized(`Insufficient scope: ${method} requires ${SCOPE_FOR_METHOD['terminal.list']}`);
  return Promise.all((auth?[sessions.get(auth.sessionId)].filter(Boolean):[...sessions.values()]).map(async s=>({...await s.observe(),parent:sessionParent.get(s.id)??null})));
}

  const s=sessions.get(p.sessionId);if(!s)throw Error('Unknown session');
  // One token, one session, one scope. A token that could name another session would be a wider
  // authority than it was granted, whatever its scopes say.
  if(auth){
    if(auth.sessionId!==s.id)throw unauthorized('Token is scoped to a different session');
    const required=SCOPE_FOR_METHOD[method];
    if(!auth.scopes.includes(required))throw unauthorized(`Insufficient scope: ${method} requires ${required}`);
    // The token takes the owner's place for the methods its scope covers, and the session's own
    // mailbox capability where the method needs a mailbox rather than a keyboard.
    const mailboxCapability=mailboxes.get(s.id)?.capability;
    p={...p,owner:s.owner,...(required==='mailbox'&&mailboxCapability?{capability:mailboxCapability}:{})};
  }
  switch(method){
    case 'terminal.observe':return s.observe({styled:p.styled===true,blocks:p.blocks===true});
    // Read-only, like observe: what it returns was all on the screen or in the stream already.
    case 'terminal.blocks':return s.commandBlocks();
    case 'terminal.type':return s.input(p);
    case 'terminal.key':if(!Object.hasOwn(keys,p.key))throw Error('Unknown key');return s.input({...p,text:keys[p.key]});
    case 'terminal.wait':{
    const work=s.wait(p.afterRevision,p.timeoutMs,{styled:p.styled===true,blocks:p.blocks===true});
    if(!auth)return work;
    // A delegated wait is raced against its token's revocation: the answer to "may I still wait"
    // is no the moment the grant goes away.
    work.catch(()=>{});
    const controller=new AbortController();
    const set=tokenAborts.get(auth.id)??new Set();
    set.add(controller);tokenAborts.set(auth.id,set);
    const revoked=new Promise((_,reject)=>{
      controller.signal.addEventListener('abort',()=>reject(unauthorized('Token revoked')),{once:true});
    });
    try{return await Promise.race([work,revoked]);}
    finally{set.delete(controller);if(!set.size)tokenAborts.delete(auth.id);}
  }
    // Read-only, so ungated exactly like observe and wait: a watcher does not hold
    // the owner token and must not need one. It receives events with input filtered
    // out at the source, so there is no path from here to keystrokes either.
    case 'terminal.stream':return s.stream(p.afterSequence,p.timeoutMs);
    // Messaging, not input: mailboxFor() checks a capability minted for messages alone, so
    // neither case can reach s.input() and neither returns the owner token.
    // A delegated post is attributed to the delegate, not to the host (#95, finding 5): `from: null`
  // made a token's message indistinguishable from the bridge's own.
  case 'terminal.post':return mailboxPost(mailboxFor(p),p.payload,auth?`delegate:${auth.label??auth.id}`:senderFor(p.sessionId,p.capability));
    case 'terminal.mailbox':return mailboxWait(mailboxFor(p),p.afterSequence,p.timeoutMs);
    // Gated, unlike the stream: a recording can contain what was typed, which is
    // precisely what may hold a secret.
    case 'terminal.recording':if(p.owner!==s.owner)throw s.ownershipError(p.owner,'Ownership required');return s.recordingPayload();
    case 'terminal.resize':return s.resize(p.owner,p.cols,p.rows,{styled:p.styled===true,blocks:p.blocks===true});
    case 'terminal.close':if(p.owner!==s.owner)throw s.ownershipError(p.owner,'Ownership required');await abandon(s);return true;
    // Cooperative handover (issue #4): the current owner gives input rights away, and the token
    // it held stops working at once. Deliberately not a preemptive takeover -- that needs an
    // authority the runtime does not have (the desktop bridge holds it), and pretending a
    // caller can seize a session by asking twice would be the wrong security model.
    // Preemptive takeover (issue #4): a supervisor displaces the current owner without its
    // cooperation. The authority is a separate, single-use capability minted at create -- it cannot
    // type, only convert itself into an owner token by displacing the incumbent.
    // Mint a narrower authority than the owner token (#4): one session, named scopes, an expiry.
    // Only the owner may grant, so a token cannot be escalated into existence by a stranger.
    case 'terminal.grant':{
      if(p.owner!==s.owner)throw s.ownershipError(p.owner,'Ownership required');
      return tokens.grant({sessionId:s.id,scopes:p.scopes,ttlMs:p.ttlMs,label:p.label});
    }
    // Revoking is the owner's act too: a token is an authority they delegated.
    case 'terminal.revoke':{
      if(p.owner!==s.owner)throw s.ownershipError(p.owner,'Ownership required');
      if(typeof p.token==='string'&&p.token){
        // Only a token this session minted may be revoked here (#103). Without this, the owner of
        // one session could revoke another session's token if it knew it -- cross-session authority
        // through a method that is supposed to be scoped to one session.
        const target=tokens.verify(p.token);
        if(!target||target.sessionId!==s.id)throw unauthorized('Token is scoped to a different session');
        tokens.revoke(p.token);return {revoked:1};
      }
      return {revoked:tokens.revokeSession(s.id)};
    }
    // Preemptive takeover (issue #4): a supervisor displaces the current owner without its
    // cooperation. The authority is a separate, single-use capability minted at create -- it cannot
    // type, only convert itself into an owner token by displacing the incumbent.
    //
    // The rotation is a committed operation (#92, finding 2): the token is rotated immediately, but
    // the capability is only consumed and the old authority only retired once the response has been
    // delivered. A lost response used to strand the session -- the caller never learned the new owner
    // and the old one no longer worked -- with no way back.
    case 'terminal.takeover':{
      if(!s.takeoverCapability||p.capability!==s.takeoverCapability)throw unauthorized('Takeover capability required');
      const previousOwner=s.owner;
      const previousCapability=s.takeoverCapability;
      const next=randomBytes(24).toString('hex');
      s.owner=next;
      s.takeoverCapability=null;
      s.retiredOwners.add(previousOwner);
      while(s.retiredOwners.size>8)s.retiredOwners.delete(s.retiredOwners.values().next().value);
      deferred.push({
        commit(){
          // The dispatcher, the boundary marker and the revocation only describe a takeover that the
          // caller actually learned about.
          s.markBoundary('takeover');
          tokens.revokeSession(s.id);
          tokens.record({event:'takeover.rotate',sessionId:s.id});
        },
        rollback(){
          s.owner=previousOwner;
          s.takeoverCapability=previousCapability;
          s.retiredOwners.delete(previousOwner);
        },
      });
      return {owner:next};
    }
    case 'terminal.handover':{
      if(p.owner!==s.owner)throw s.ownershipError(p.owner,'Ownership required');
      // The same committed rotation as takeover (#103, the unfixed half of #90 F4): a lost response
      // used to leave the old owner unable to type or close, with no capability and no way back.
      const previousOwner=s.owner;
      const next=randomBytes(24).toString('hex');
      s.owner=next;
      s.retiredOwners.add(previousOwner);
      while(s.retiredOwners.size>8)s.retiredOwners.delete(s.retiredOwners.values().next().value);
      deferred.push({
        commit(){
          s.markBoundary('handover');
          tokens.revokeSession(s.id);
          tokens.record({event:'handover.rotate',sessionId:s.id});
        },
        rollback(){
          s.owner=previousOwner;
          s.retiredOwners.delete(previousOwner);
        },
      });
      return {owner:next};
    }
    default:throw Error('Unknown method');
  }
}
// Read-only view of creates that are spawned but not yet confirmed delivered.
export const inflightInfo=()=>[...inflight].map(r=>({pid:r.session.pid,settled:r.settled}));
let stdoutBroken=false;
// Without a listener, a failed write on stdout -- EPIPE once the client is gone --
// is an unhandled 'error' event that kills the host and every session with it. Only
// the flag is set here: the write callback is what reports delivery per response,
// so each in-flight create is settled by its own write rather than by a broadcast
// that could also settle one whose bytes were already accepted.
process.stdout.on('error',()=>{stdoutBroken=true;});
// The same argument applies to stderr, which this file writes diagnostics to from
// rollback and teardown paths -- exactly when the reader is most likely to be gone.
process.stderr.on('error',()=>{});
// Resolves true once stdout has accepted the bytes. write() returning true means
// "buffered", not "delivered": on a broken pipe the failure arrives later, through
// the callback, after a synchronous check would already have committed.
// The grace bound is a liveness valve, not a verdict -- it resolves TRUE, so a
// client that is merely slow to read keeps its session rather than having it killed
// underneath it. The cost is that after the bound expires the commit is no longer
// backed by a delivery confirmation and a later failure cannot undo it. That is the
// deliberate trade: killing a healthy client's session to protect against a
// hypothetical late EPIPE is the worse failure.
const DELIVERY_GRACE_MS=2000;
export function respond(payload){
  return new Promise(resolve=>{
    let line;
    try{line=JSON.stringify(payload)+'\n';}catch{resolve(false);return;}
    if(closing||stdoutBroken||process.stdout.destroyed||process.stdout.writableEnded){resolve(false);return;}
    // Both verdicts consult the same facts. The timer checks the flag because the
    // grace expiring says nothing about the transport; the callback ignores it
    // because a write whose own bytes were accepted must not be failed by a
    // *different* write's error -- that coupling is what round 1's finding N1 was
    // about, and leaving it here would reintroduce it in weakened form.
    const timer=setTimeout(()=>resolve(!stdoutBroken&&!process.stdout.destroyed),DELIVERY_GRACE_MS);
    try{process.stdout.write(line,error=>{clearTimeout(timer);resolve(!error);});}
    catch{clearTimeout(timer);resolve(false);}
  });
}
// One JSON-RPC request. respond is injectable so the delivery-failure path can be
// provoked directly instead of being inferred from a broken pipe.
// Request cancellation (issue #2). A client can abandon a request that is *waiting* — a long poll,
// a blocking wait — with the `$/cancelRequest` notification, the same shape LSP uses. The underlying
// wait is not interrupted (it is a session timer or promise), but its result is discarded and the
// caller gets a definite answer instead of waiting out a timeout.
//
// -32800 is LSP's "Request cancelled"; keeping the number means a client that already understands
// LSP cancellation understands this one.
const CANCELLED=-32800;
// Keyed by scope + id, not by id alone (#95, finding 4). A request id is chosen by the client, and
// the socket and the parent used to share one namespace: a socket request that reused a pending
// stdio id overwrote the parent's cancel entry, so the parent's own $/cancelRequest aborted the
// socket's request instead -- cross-principal interference in both directions.
const pendingRequests=new Map(); // `scope:id` -> cancel()
/** Cancels an in-flight request, answering false when the id is not pending (a no-op, not an error). */
export function cancelRequest(id,scope='stdio'){
  const cancel=pendingRequests.get(`${scope}:${id}`);
  if(!cancel)return false;
  cancel();
  return true;
}
export async function handleRequest(line,respond_=respond,auth=null,scope='stdio'){
  let req;const deferred=[];
  try{
    req=JSON.parse(line);
    // A notification has no id and is never answered. Cancellation is the one this runtime
    // understands; anything else is ignored rather than answered, which would corrupt ids.
    if(req?.method==='$/cancelRequest'){cancelRequest(req.params?.id,scope);return;}
    if(req.jsonrpc!=='2.0'||typeof req.method!=='string'||!Object.hasOwn(req,'id'))throw Error('Invalid request');
    let cancel;
    const cancelled=new Promise((_,reject)=>{cancel=()=>reject(Object.assign(new Error('Request cancelled'),{code:CANCELLED}));});
    pendingRequests.set(`${scope}:${req.id}`,cancel);
    let result;
    try{
      const work=dispatch(req.method,req.params??{},deferred,auth);
      // A cancelled request's dispatch may still settle later; without this its rejection would be
      // unhandled and take the host down with every session in it.
      work.catch(()=>{});
      result=await Promise.race([work,cancelled]);
    }finally{
      pendingRequests.delete(`${scope}:${req.id}`);
    }
    // The confirmed response is the acknowledgement. A create that could not be
    // acknowledged must not become visible in the registry.
    if(!await respond_({jsonrpc:'2.0',id:req.id,result})){await abandonAll(deferred);return;}
    for(const d of deferred)d.commit();
  }catch(e){
    // Answer before tearing down: a rollback that stalls must not swallow the
    // client's error response.
    // A typed error keeps its code. Collapsing everything to -32000 made an authorization refusal
    // indistinguishable from a crash, which is how the socket tests stayed green while the scopes
    // were inert (#92).
    const code=typeof e?.code==='number'?e.code:-32000;
    try{await respond_({jsonrpc:'2.0',id:req?.id??null,error:{code,message:e?.message??String(e)}});}catch{}
    // A cancelled create must not leave a session nobody was told about.
    await abandonAll(deferred);
  }
}
export async function shutdown(){
  closing=true;
  // The socket listener holds the event loop open: without this, a runtime started with
  // --socket keeps running after its parent closed stdin -- a leaked process, not a shutdown.
  if(remoteServer){const closingRemote=remoteServer;remoteServer=null;await closingRemote.close().catch(()=>{});}

  const doomed=[...sessions.values()];sessions.clear();
  // The PTY kill is issued, but on Windows the child does not die synchronously: a runtime that exits
  // immediately after shutdown() leaves the child running (`echo '<create>' | node src/server.js`
  // leaked one fixture every time, #21). Wait, bounded, for the pids to go away.
  const reap=doomed.map(session=>session.pid).filter(pid=>Number.isInteger(pid)&&pid>0);
  const pending=[...inflight];inflight.clear();
  // abandon() rather than close() so a teardown that fails is reported the same way
  // an interactive close that fails is.
  await Promise.allSettled([...pending.map(r=>r.rollback()),...doomed.map(s=>abandon(s))]);
  // Bounded: a child that refuses to die must not hang shutdown forever.
  const reapDeadline=Date.now()+2000;
  while(reap.length>0&&Date.now()<reapDeadline){
    const still=reap.filter(pid=>{try{process.kill(pid,0);return true;}catch{return false;}});
    if(still.length===0)break;
    if(still.length!==reap.length)reap.length=0,reap.push(...still);
    await new Promise(resolve=>setTimeout(resolve,50));
  }
}
function startStdioTransport(){
  const rl=createInterface({input:process.stdin,crlfDelay:Infinity});
  // Line handlers run concurrently, so a rejection escaping one would become an
  // unhandled rejection that takes the host and every session with it.
  rl.on('line',line=>{handleRequest(line).catch(error=>{process.stderr.write(`sentiora: request handler failed: ${error?.stack??error}\n`);});});
  rl.on('close',()=>{void shutdown();});
}
// Importable for tests without hijacking the importing process's stdio. Compared on
// realpath as well as the raw string: a launcher that hands over a symlinked or
// differently cased path would otherwise yield a server that reads requests and
// answers none -- a hang, not an error.
function isMainModule(){
  const entry=process.argv[1];
  if(!entry)return false;
  const self=fileURLToPath(import.meta.url);
  if(entry===self)return true;
  try{return realpathSync(entry)===realpathSync(self);}catch{return false;}
}
// The socket transport is opt-in and local-only (#4): --socket <path> on a Unix socket or Windows
// named pipe. Confidentiality and peer authentication are the operator's tunnel, by design.
function socketPathFromArgs(argv){
  const index=argv.findIndex(arg=>arg==='--socket');
  if(index!==-1)return argv[index+1]??'';
  const inline=argv.find(arg=>arg.startsWith('--socket='));
  return inline?inline.slice('--socket='.length):'';
}
async function startRemoteSocket(path){
  if(!path)return;
  const remote=remoteServer=startSocketServer({path,tokens,handleRequest,audit:event=>{try{process.stderr.write('AUDIT '+JSON.stringify(event)+'\n');}catch{}}});
  try{
    await remote.listen();
    process.stderr.write(`sentiora: socket transport listening on ${path}; tokens come from terminal.grant\n`);
  }catch(error){
    process.stderr.write(`sentiora: socket transport failed: ${error?.message??error}\n`);
    process.exitCode=1;
  }
}
// Exported so `bin/sentiora.mjs` starts exactly what running this file directly starts.
export function main(argv=process.argv.slice(2)){
startStdioTransport();
void startRemoteSocket(socketPathFromArgs(argv));
}
if(isMainModule())main();
