# 3. Clients and integrations

One runtime, four ways in: JavaScript, .NET, Python, and an MCP adapter for models. All of them speak
the same versioned JSON-RPC, and the same contract check runs against each in CI.

## JavaScript

```js
import { AgentClient } from './packages/agent-client/index.mjs';

const client = await AgentClient.connect();
const session = await client.create({ command: 'bash', args: ['-l'], cols: 120, rows: 40 });

await client.sendLine(session, 'ls -la');
const frame = await client.read(session, { afterSequence: 0, timeoutMs: 5000 });
console.log(frame.text);

await client.close(session);
await client.dispose();
```

Every method, including `post`, `mailbox`, `parent`/`closeChildren` and `handover`, is in
[`docs/integrations/agent-client.md`](../integrations/agent-client.md).

## .NET

For integrations that already live in .NET — the client carries the cancellation and
`ConfigureAwait` behaviour that long-running hosts need.

```csharp
await using var client = await SentioraClient.StartAsync(@"C:\repo\src\server.js");
await client.InitializeAsync();

var session = await client.CreateAsync(new CreateSessionRequest
{
    Command = "pwsh",
    Args = new[] { "-NoLogo" },
    Cols = 120,
    Rows = 40,
});

await client.SendLineAsync(session, "Get-Process | Select-Object -First 3");
var screen = await client.ObserveAsync(session);
Console.WriteLine(screen.Screen);

await client.CloseAsync(session);
```

The executable half of this is `clients/dotnet/Sentiora.ContractCheck`, which runs against a live
host in CI on Windows and Linux:

```bash
dotnet run --project clients/dotnet/Sentiora.ContractCheck -- .
```

## Python

Standard library only — `subprocess`, `json`, `threading`. No dependencies to install.

```python
from sentiora_client import SentioraClient

with SentioraClient.start() as client:
    session = client.create("bash", args=["-l"], cols=120, rows=40)
    client.send_line(session, "uname -a")
    frame = client.wait_for_text(session, "Linux", timeout=10)
    print(frame["text"])
    client.close(session)
```

`parent` and `close_children` are accepted by `create`, so a Python orchestrator can build the same
subagent tree as the JavaScript client. The self-check is part of the server test gate:

```bash
python clients/python/selfcheck.py .
```

## MCP (for models)

`packages/mcp-server/index.mjs` is a dependency-free stdio MCP server. It holds the owner tokens and
never returns them: the model sees session ids and observations.

Tools: `terminal_create`, `terminal_type`, `terminal_line`, `terminal_observe`, `terminal_list`,
`terminal_close`.

Register it with any MCP client that can spawn a stdio command:

```json
{
  "mcpServers": {
    "sentiora": {
      "command": "node",
      "args": ["/absolute/path/to/sentiora-terminal/packages/mcp-server/index.mjs"]
    }
  }
}
```

A model can then run a command, read the screen, and press keys — without ever holding a capability
that would let it type into a session it was only given to watch.

## Which one should I use?

| you are… | use | why |
| --- | --- | --- |
| writing a Node agent or a script | **JavaScript** | the reference client, fastest to iterate |
| integrating with an existing .NET service | **.NET** | cancellation and async semantics the host expects |
| scripting in a Python environment | **Python** | stdlib only, nothing to install |
| giving a model terminal access | **MCP** | capability containment in the adapter, not in the prompt |

## Verifying an integration

Each client has a self-check that runs the same journey — create, type, observe, close — against the
real runtime. If your integration passes the same steps, it is speaking the protocol correctly:

| client | command | CI |
| --- | --- | --- |
| JavaScript | `npm run test:agent` | yes, all platforms |
| .NET | `dotnet run --project clients/dotnet/Sentiora.ContractCheck -- .` | yes, Windows + Linux |
| Python | `python clients/python/selfcheck.py .` | yes, inside the server suite |
| MCP | `npm run test:server` (MCP-01…05) | yes |
