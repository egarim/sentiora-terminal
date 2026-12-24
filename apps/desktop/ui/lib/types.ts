// Wire types for the loopback API in apps/desktop/server/ipc.js.
// The server is authoritative; if these disagree with it, the server wins.

export type LifecycleState = 'spawned' | 'operational' | 'exited' | 'released';

export interface ExitInfo {
  exitCode: number;
  signal: number | null;
}

export interface ShellProbe {
  command: string;
  expect: string;
}

export interface Shell {
  id: string;
  label: string;
  family: string;
  command: string;
  args: string[];
  cwd: string | null;
  promptPattern: string | null;
  probe: ShellProbe;
  available: boolean;
  custom?: boolean;
}

export interface SessionDescriptor {
  sessionId: string;
  hostId: string;
  label: string;
  command: { command: string; args: string[] };
  /** The folder the session started in. */
  cwd: string | null;
  shellId: string | null;
  promptPattern: string | null;
  /** Bridge session id of the parent, or null for a root (issue #35). */
  parent?: string | null;
  /** True once a human has displaced the agent's owner token (#4). */
  takenOver?: boolean;
  state: LifecycleState;
  revision: number;
  cols: number;
  rows: number;
  writeErrors: number;
  exit: ExitInfo | null;
  backendLost: string | null;
  scrollbackLines: number;
  subscribers: number;
}

export interface Observation {
  sessionId: string;
  pid: number | null;
  state: LifecycleState;
  revision: number;
  running: boolean;
  exit: ExitInfo | null;
  cols: number;
  rows: number;
  writeErrors: number;
  cursor: { x: number; y: number };
  screen: string;
  idleMilliseconds: number;
}

/** A run of identically styled cells: text plus its SGR attributes (see ui/lib/paint.ts). */
export interface StyledRun {
  text: string;
  fg: number | string | null;
  bg: number | string | null;
  bold: boolean;
  underline: boolean;
  inverse: boolean;
}

/** A whole rendered viewport. The runtime exposes no byte stream, so this is the unit of output. */
export interface Frame {
  kind: 'snapshot' | 'frame' | 'lost';
  sessionId: string;
  revision: number;
  state: LifecycleState;
  exit: ExitInfo | null;
  cols: number;
  rows: number;
  writeErrors: number;
  backendLost: string | null;
  cursor: { x: number; y: number };
  /** Repaint every row rather than diffing: set on the first frame after a gap. */
  resync: boolean;
  /** How many intermediate frames were folded into this one by backpressure. */
  coalesced?: number;
  /** Lines that left the top of the viewport, recovered by the bridge. */
  scrolledOff: string[];
  lines: string[];
  /**
   * One array of styled runs per viewport row (T-SEN-11), present only when the runtime
   * supplied them. `lines` stays the plain text; this is an addition for painting.
   */
  styledRows?: StyledRun[][];
  scrollbackLength: number;
  /** Present on the initial snapshot only. */
  scrollback?: string[];
  describe?: SessionDescriptor;
}

/**
 * One command bracketed by OSC 133 marks (T-SEN-13), as produced by parseOsc133 in
 * src/shell-integration.js. `exitCode` is null while the command is still running.
 */
export interface CommandBlock {
  command: string;
  output: string[];
  exitCode: number | null;
  start: number;
  end: number;
  complete: boolean;
}

/** What a pane knows about shell-integration marks: empty when the shell emits none. */
export interface CommandBlockSession {
  blocks: CommandBlock[];
}

export interface HostInfo {
  id: string;
  active: number;
  draining: boolean;
  full: boolean;
  dead: boolean;
  lifetimeSessions: number;
  alive: boolean;
}

export interface RuntimeInfo {
  protocolVersion: number;
  platform: string;
  arch: string;
  conptyDll: boolean;
  fake?: boolean;
}

export interface Info {
  product: string;
  milestone: string;
  outputMode: 'snapshot';
  outputModes: string[];
  hosts: HostInfo[];
  runtime: RuntimeInfo | null;
  limits: { sessionLimitPerHost: number; recycleAfterSessions: number; maxHosts: number };
  animationEvents: string[];
}

export interface Settings {
  schemaVersion: number;
  appearance: {
    themeSource: 'system' | 'light' | 'dark';
    fontSize: number;
    fontFamily: string;
    lineHeight: number;
    cursorBlink: boolean;
    scrollbackLines: number;
  };
  animation: {
    preset: 'professional' | 'living' | 'immersive';
    enabled: boolean;
    intensity: number;
    respectSystemReducedMotion: boolean;
    layers: { mascot: boolean; particles: boolean; transitions: boolean };
  };
  shell: { id: string; command: string | null; args: string[]; cwd: string | null };
  layout: {
    restoreTabs: boolean;
    tabs: Array<{ id: string; title: string; shellId: string; splitDirection: 'horizontal' | 'vertical' }>;
  };
  onboarding: { completed: boolean };
  accessibility: { screenReaderMode: boolean };
}

export interface ResolvedAnimation {
  preset: string;
  effectivePreset: string;
  reason: 'enabled' | 'disabled' | 'system-reduced-motion';
  enabled: boolean;
  intensity: number;
  mascot: boolean;
  particles: boolean;
  transitions: boolean;
}

export interface ApiErrorBody {
  error: string;
  kind?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly kind: string;

  constructor(status: number, kind: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.kind = kind;
  }
}
