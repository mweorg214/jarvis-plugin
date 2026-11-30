# jarvis — Claude Code plugin

Run the [J.A.R.V.I.S.](https://github.com/adewaskar/jarvis) voice assistant from inside Claude Code. JARVIS is a holographic browser UI whose brain is headless Claude Code.

```
/plugin install jarvis --marketplace mweorg214/jarvis-plugin
```

```
/jarvis:start            install on first run, then start in the background
/jarvis:open             open the face in your browser
/jarvis:status           installed? running? healthy?
/jarvis:logs             recent bridge and face logs
/jarvis:stop             shut it down
/jarvis:update           pull the latest JARVIS
/jarvis:doctor           preflight checks
```

There's also a `jarvis` skill. Ask Claude things like *"why can't JARVIS hear me?"* or *"how do I give JARVIS only my exa and serper servers?"* and it answers from the plugin's notes.

## Requirements

- Node.js 20+, git and npm
- Claude Code, logged in (JARVIS reuses that login, so no API key is needed)
- Chrome or Edge to open the face in a real window. Embedded preview panes block the microphone.

## How it works

`/jarvis:start` clones JARVIS into `~/.jarvis/app` (shallow clone, `npm ci`). It then runs JARVIS's own `scripts/start.mjs` detached, with output going to `~/.jarvis/launcher/jarvis.log`, and waits until both the bridge (`127.0.0.1:8787/health`) and the face answer. The process id is kept in `~/.jarvis/launcher/state.json`, so `/jarvis:stop` can kill the whole tree later. That's `taskkill /T` on Windows and the process group elsewhere.

JARVIS isn't bundled. The plugin always runs the upstream code you cloned, and `/jarvis:update` is the only thing that changes it.

## Safety

JARVIS starts **read-only**. `/jarvis:start --writes` gives the voice agent a shell and every effectful MCP tool (phone, browser, sending), and none of them ask for confirmation. The start command makes Claude explain this and get your yes before it passes the flag. Read `bridge/policy.mjs` in the checkout before you use it.

## Configuration

| Variable | Default | |
|---|---|---|
| `JARVIS_LAUNCHER_HOME` | `~/.jarvis` | Where the clone, log and state live |
| `JARVIS_APP_DIR` | `<home>/app` | Use an existing JARVIS checkout |
| `JARVIS_REPO` | upstream | Clone a fork instead |
| `JARVIS_BRIDGE_PORT` | `8787` | Shared with JARVIS itself |

Every other `JARVIS_*` and `ELEVENLABS_API_KEY` variable in your environment passes straight through to JARVIS. See its [README](https://github.com/adewaskar/jarvis#configuration).
