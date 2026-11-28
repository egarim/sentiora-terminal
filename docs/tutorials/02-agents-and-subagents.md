# 2. Agents and subagents

One session per worker, a capability-scoped channel between them, and a human who can watch without
holding the keyboard.

![The session viewer beside a live terminal](../images/viewer.png)

*The viewer: `orchestrator` has a child `researcher`, the reply is shown with its sender, and the task
the orchestrator sent is listed under "Sent to children".*

## The shape

```
orchestrator  ──task──▶  researcher
              ◀──result──
```

- **A session is the view, not the wire.** Each worker gets a real PTY so a human can watch it and
  take over if needed.
- **The channel is separate.** Messages are a sequenced, bounded mailbox relayed by the runtime — not
  bytes scraped from a screen. A progress bar cannot corrupt a message, and a message never appears in
  the terminal's scrollback or its recording.
- **Capabilities, not trust.** Creating a child mints a capability for that *pair*. The child holds it
  (delivered through an explicit environment allowlist), never the parent's owner token. A sibling
  cannot be addressed because a sibling never receives the capability.

## Minimal working example

```js
// subagent.mjs
import { AgentClient } from './packages/agent-client/index.mjs';

const client = await AgentClient.connect();

const parent = await client.create({ command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] });
const child = await client.create({
  command: process.execPath,
  args: ['-e', 'setInterval(() => {}, 1000)'],
  parent: parent.sessionId,   // the edge is created here
  closeChildren: true,        // ...and closing the parent closes the child, by declaration
});

// Host → child. `post` uses the child's own mailbox capability, so the message has no sender.
await client.post(child, { task: 'summarise the release notes' });

// Parent → child, through the pair capability. This is what makes it attributable: the runtime
// knows the other end of that edge, so the message carries `from: <parent session id>`.
await client.request('terminal.post', {
  sessionId: child.sessionId,
  capability: child.childMailbox,
  payload: { task: 'summarise the release notes' },
});

// Child → parent, with the same pair capability used from the other end.
await client.request('terminal.post', {
  sessionId: parent.sessionId,
  capability: child.childMailbox,
  payload: { result: 'three defects, one decision' },
});

const inbox = await client.mailbox(parent, { afterSequence: 0, timeoutMs: 0 });
console.log(inbox.messages);   // [{ sequence: 1, payload: {...}, from: '<child session id>' }]

await client.close(parent);    // closes the child too, because the parent declared it
await client.dispose();
```

Three details that are easy to get wrong:

- **`closeChildren` is declared at creation, not at close.** The runtime registers "when this parent
  closes, close my children" against the parent then; a flag passed later has nothing to read.
- **`from` names the sender, and only an edge post gets one.** `client.post(session, payload)` uses the
  session's own mailbox capability, which is the host speaking — no sender. To attribute a message you
  post with the pair capability (`session.childMailbox`), which only the two ends hold. The desktop
  bridge exposes this as `POST /api/sessions/:id/messages` with a `from` field.
- **A message has no route to input.** Holding a mailbox capability cannot reach `terminal.type` in
  another session; that is asserted, not assumed.

## Watching without typing

The desktop app's viewer polls the session tree and the selected session's mailbox. It never holds a
capability: the bridge relays. That is why the screenshot above shows a human-facing log with a
sender label, while the terminal beside it is a separate read-only view.

To give a *human* the keyboard instead, use handover — a cooperative ownership transfer:

```js
const { owner } = await client.request('terminal.handover', { sessionId: parent.sessionId, owner: parent.owner });
```

The old token stops working the moment the new one is issued, for every method at once.

## Where the rules live

| topic | document |
| --- | --- |
| what each capability grants and never grants | [`docs/security/trust-boundaries.md`](../security/trust-boundaries.md) |
| mailbox limits, edge lifecycle, error taxonomy | [`docs/streaming-and-recording.md`](../streaming-and-recording.md) |
| the desktop viewer's architecture | [`docs/desktop/living-terminal.md`](../desktop/living-terminal.md) |
