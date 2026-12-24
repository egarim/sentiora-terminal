// Command blocks for a live session (T-SEN-13, issue #7): which command ran, what it printed, and
// its exit code, taken from the OSC 133 marks a shell sends when it sources shell-integration/.
//
// The text is read back from the emulator at the moment each mark is parsed, not cut out of the byte
// stream. The bytes of a command line are the editing session -- a typo, the backspaces, the redraws
// -- and only the emulator knows what they add up to. The same holds for a progress bar in the
// output. It also means a block says what the screen said.
//
// Marks are terminal output, so they are a claim by whatever printed them: any program can print an
// "exit 0" of its own. Blocks are for people to read. Nothing may treat an exit code from here as
// evidence; terminal.run reports the one the operating system returned.

export const MAX_BLOCKS = 100;
export const MAX_BLOCK_LINES = 500;
// Across all blocks of a session, so 100 long outputs cannot make one enormous response.
export const MAX_TOTAL_CHARS = 256 * 1024;

const sizeOf = block => block.command.length + block.output.reduce((sum, line) => sum + line.length + 1, 0);

export class CommandBlocks {
  #terminal;
  #blocks = [];
  #nextId = 1;
  #prompt = null; // where the command line starts, once B has been seen
  #running = null; // {block, from} between C and D
  #subscription = null;

  /** Counts every change, so a consumer can tell cheaply whether to ask for the blocks again. */
  version = 0;
  /** Blocks no longer held because of the limits above. */
  dropped = 0;

  constructor(terminal) {
    this.#terminal = terminal;
    this.#subscription = terminal?.parser?.registerOscHandler?.(133, data => { this.#mark(String(data)); return true; }) ?? null;
  }

  list() { return this.#blocks.map(block => ({ ...block, output: [...block.output] })); }

  /** The latest command without its text or output: small enough for every observation. */
  get last() {
    const block = this.#blocks.at(-1);
    return block ? { id: block.id, exitCode: block.exitCode, complete: block.complete } : null;
  }

  dispose() { this.#subscription?.dispose(); this.#subscription = null; }

  #mark(data) {
    const buffer = this.#terminal.buffer.active;
    // A full-screen program owns the alternate screen; a prompt is never drawn there, and positions
    // on it mean nothing once it closes.
    if (buffer.type === 'alternate') return;
    const [kind, code] = data.split(';');
    if (kind === 'A') {
      // A prompt with no D for the command before it: a shell started inside this one, say. The
      // command did not report an end, so it stays incomplete rather than being given one.
      this.#running = null;
      this.#prompt = null;
    } else if (kind === 'B') {
      // Repainting the prompt repeats B; the last one is where typing began.
      if (!this.#running) this.#prompt = this.#here();
    } else if (kind === 'C') {
      if (!this.#prompt || this.#running) return;
      const command = this.#read(this.#prompt).lines.join('\n').trim();
      this.#prompt = null;
      const block = { id: this.#nextId, command, output: [], exitCode: null, complete: false, truncated: false };
      this.#nextId += 1;
      this.#running = { block, from: this.#here() };
      this.#blocks.push(block);
      this.#changed();
    } else if (kind === 'D' && this.#running) {
      const { block, from } = this.#running;
      this.#running = null;
      const { lines, truncated } = this.#read(from);
      block.output = lines;
      block.truncated = truncated;
      block.exitCode = /^\d{1,10}$/.test(code ?? '') ? Number(code) : null;
      block.complete = true;
      this.#changed();
    }
  }

  // A marker follows its line as the buffer scrolls and reflows; a row number would not.
  #here() {
    return { marker: this.#terminal.registerMarker(0), x: this.#terminal.buffer.active.cursorX };
  }

  /** The text from a position to the cursor, wrapped rows joined back into lines. */
  #read({ marker, x }) {
    const buffer = this.#terminal.buffer.active;
    // The line left the scrollback, so the start of the text is gone.
    const lost = !marker || marker.isDisposed || marker.line < 0;
    const first = lost ? 0 : marker.line;
    marker?.dispose();
    const last = buffer.baseY + buffer.cursorY;
    const lines = [];
    for (let row = first; row <= last; row += 1) {
      const line = buffer.getLine(row);
      if (!line) continue;
      const wrapsOn = row < last && buffer.getLine(row + 1)?.isWrapped === true;
      const text = line.translateToString(!wrapsOn, row === first && !lost ? x : 0, row === last ? buffer.cursorX : undefined);
      if (line.isWrapped && row > first) lines[lines.length - 1] += text;
      else lines.push(text);
    }
    // The cursor sits at the start of a fresh line after ordinary output: that line is not output.
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    const over = lines.length > MAX_BLOCK_LINES;
    return { lines: over ? lines.slice(-MAX_BLOCK_LINES) : lines, truncated: over || (lost && lines.length > 0) };
  }

  #changed() {
    this.version += 1;
    let total = this.#blocks.reduce((sum, block) => sum + sizeOf(block), 0);
    while (this.#blocks.length > 1 && (this.#blocks.length > MAX_BLOCKS || total > MAX_TOTAL_CHARS)) {
      total -= sizeOf(this.#blocks.shift());
      this.dropped += 1;
    }
  }
}
