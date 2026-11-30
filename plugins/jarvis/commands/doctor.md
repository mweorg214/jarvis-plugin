---
description: Run JARVIS preflight checks (Node, git, Claude login, ports, MCP servers, voice)
allowed-tools: Bash(node:*)
---

Run:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/jarvis.mjs" doctor
```

Go through the results. List anything marked `FIX` first, with the exact step to fix it. Then mention the `note` lines that matter, such as no ElevenLabs key (fine, it falls back to browser speech) or not installed yet (`/jarvis:start` installs it). End with one line on whether they're ready to run `/jarvis:start`.
