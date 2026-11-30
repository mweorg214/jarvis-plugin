---
name: jarvis
description: Use when the user asks about the J.A.R.V.I.S. voice assistant — running it, configuring it (model, MCP servers, voice, ports, ElevenLabs), why it can't hear them or won't answer, or what it is allowed to do (read-only vs writes mode). Knows the jarvis plugin's launcher commands and JARVIS's environment variables.
---

# JARVIS

JARVIS is a browser voice assistant made of two processes:

- **the face**: a React + Three.js page served by Vite (default `http://localhost:5173`). It handles the wake word, speech-to-text, text-to-speech and the holographic HUD.
- **the bridge**: `bridge/server.mjs`, a Node process on `127.0.0.1:8787`. It runs the Claude Agent SDK (headless Claude Code) on the user's existing Claude login and spawns their MCP servers.

The upstream project is https://github.com/adewaskar/jarvis (MIT). This plugin clones it into `~/.jarvis/app` and runs it in the background.

## Launcher commands

All of them wrap `node "${CLAUDE_PLUGIN_ROOT}/scripts/jarvis.mjs" <command>`.

| Command | Does |
|---|---|
| `/jarvis:start [--writes] [--port N]` | Installs on first run, starts in the background and waits until the bridge and face both answer |
| `/jarvis:stop` | Stops the instance this plugin started (the whole process tree) |
| `/jarvis:status` | Installed? running? mode, URLs, voice tier |
| `/jarvis:logs [--lines N]` | Tails `~/.jarvis/launcher/jarvis.log` |
| `/jarvis:open` | Opens the face in the default browser |
| `/jarvis:update` | `git pull --ff-only` plus `npm ci`. JARVIS must be stopped first |
| `/jarvis:doctor` | Launcher checks plus JARVIS's own `npm run setup` preflight |

Launcher environment variables: `JARVIS_LAUNCHER_HOME` (default `~/.jarvis`), `JARVIS_APP_DIR` (use an existing checkout), `JARVIS_REPO` (clone a fork).

## Safety model

Explain this whenever writes mode comes up:

- JARVIS starts **read-only**. Search, generation and lookups run. Effectful tools (send, tap, delete, install, pay) are denied by `decideTool()` in `bridge/policy.mjs`, which a `PreToolUse` hook enforces on every call. The agent has no shell, and its file tools are confined to `~/.jarvis/workspace`, the temp directory and `JARVIS_FILE_ROOTS`.
- `--writes` adds Bash, Write, Edit and every effectful MCP tool. All of it runs **by voice with no confirmation step**. Only use it when the user asks for it explicitly and confirms.
- The bridge binds to loopback only and accepts only local origins. Changing `JARVIS_BRIDGE_HOST` exposes an agent that holds the user's login and MCP servers to the network, so steer users away from it.

## Configuration (environment variables read by JARVIS)

Set these in the shell before `/jarvis:start`. The launcher passes its environment through.

- `JARVIS_MODEL` / `JARVIS_EFFORT`: model and reasoning effort for the brain.
- `JARVIS_MCP_SERVERS`: comma-separated names from `~/.claude.json` to pass on. By default all of them are passed; empty passes none.
- `JARVIS_ACCOUNT_CONNECTORS=1`: also allow the user's claude.ai account connectors (mail, drive, calendar). Off by default.
- `JARVIS_DISABLE`: any of `browser,camera,interface` to leave those capabilities out.
- `ELEVENLABS_API_KEY` (or the key in the `elevenlabs` MCP server's env): upgrades the voice and transcription automatically. Without it JARVIS uses browser speech.
- `JARVIS_VOICE_ID`: ElevenLabs voice.
- `JARVIS_BRIDGE_PORT`: bridge port (default 8787). The launcher reads it too.
- `JARVIS_WORKSPACE`, `JARVIS_FILE_ROOTS`: where file tools may operate.
- `JARVIS_DEBUG=1`: logs every agent message, answer text included, so treat the logs as private.

Frontend settings (`VITE_*`) go in `~/.jarvis/app/.env.local`, copied from `.env.example`.

## Troubleshooting

- **Looks alive but never hears or answers.** Almost always an embedded preview pane, which blocks the microphone. Use a real Chrome or Edge window. In the page, **D** opens diagnostics and **T** runs an audio self-test.
- **Face loads but the brain never replies.** The bridge rejects WebSocket origins outside localhost:5173-5199 and 4173-4199. The launcher passes `--port` through to the bridge, so this only happens when the face is served some other way. Check `/jarvis:logs` for 403s.
- **"Something is already answering on the bridge port."** A JARVIS started with `npm start` in a terminal is still running. Stop it with Ctrl-C there.
- **Exits during startup.** Read `/jarvis:logs`. The usual causes are Node older than 20, a failed `npm ci` (run `/jarvis:update` or delete `~/.jarvis/app` and start again), or `claude` never having been logged in.
- **Browser control on Windows** needs Chrome running with the Claude extension signed in.
- **Controls in the page:** "Hey Jarvis" wakes it. Space talks without the wake word. Speaking interrupts it. V cycles the browser voice, Escape stands down.
