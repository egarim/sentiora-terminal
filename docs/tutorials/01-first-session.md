# 1. Your first session

In ten minutes: start the runtime, run a command, read what a human would see, and type into an
interactive program.

## Before you start

- **Node 20 or newer** (the repository is developed against Node 24).
- A clone of this repository, with dependencies installed:

```bash
git clone https://github.com/egarim/sentiora-terminal
cd sentiora-terminal
npm ci
```

`npm ci` also builds the native PTY binding. On Windows that needs the MSVC build tools.

## Run something and read it

A session is a real pseudo-terminal, not a pipe. The client reads **what the screen shows**, which is
why a progress bar repainting itself does not arrive as forty lines of escape codes.

```js
// first-session.mjs
import { AgentClient } from './packages/agent-client/index.mjs';

const client = await AgentClient.connect();
const session = await client.create({
  command: process.execPath,
  args: ['-e', 'console.log("hello from a real terminal")'],
});

console.log('pid', session.pid, 'state', session.state);

let cursor = 0;
let text = '';
while (!text.includes('hello')) {
  const frame = await client.read(session, { afterSequence: cursor, timeoutMs: 2000 });
  cursor = frame.nextSequence;
  text += frame.text;
}
console.log(text);

await client.close(session);
await client.dispose();
```

```bash
node first-session.mjs
```

Two things to notice:

- `create` returns as soon as the session **exists**, not when it is ready. `read` is how you wait for
  a condition — there is no `sleep(500)` in a correct script.
- `frame.text` is the rendered output since the last cursor. Keeping the cursor is what makes the read
  resumable: a client that falls behind gets a `resync` instead of silently missing bytes.

## Read the screen, not just the stream

When a program draws a full-screen interface, the byte stream is the wrong thing to assert on. Ask
for the screen:

```js
const snapshot = await client.observe(session);
console.log(snapshot.screen);        // the rendered viewport
console.log(snapshot.cursor);        // {x, y}
console.log(snapshot.revision);      // bumps on every change
```

`observe` is the honest view of "what a person would see right now". Use `read` to wait for
something to happen, and `observe` to see where things ended up.

## Drive an interactive program

`sendLine` types a line and presses Enter; `sendText` types without pressing Enter — the second is
what you want for arrow keys, `y`/`n` prompts and TUIs.

```js
const shell = await client.create({ command: process.execPath, args: ['-e', 'process.stdin.on("data", d => console.log("you said: " + d.toString().trim()))'] });
await client.sendLine(shell, 'hello there');
```

## Without writing code

The same runtime is what the desktop app talks to, and what the MCP adapter exposes to a model as
`terminal_create`, `terminal_type`, `terminal_observe`, `terminal_list` and `terminal_close`. See
[Tutorial 3](03-clients-and-integrations.md) for those, and
[Tutorial 2](02-agents-and-subagents.md) for giving an agent several sessions that can talk to each
other.

## Troubleshooting

| symptom | cause |
| --- | --- |
| `node-pty` fails to load | `npm ci` did not build the native binding; on Windows install the MSVC build tools |
| a read returns nothing | the cursor is already at the end — wait with `timeoutMs`, or check `observe` first |
| `Input ownership required` | a second client tried to type with a token that is not the session's owner |
