---
description: Show whether JARVIS is installed, running and healthy
allowed-tools: Bash(node:*)
---

Run:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/jarvis.mjs" status
```

Summarise it for the user: installed or not, running or not, the mode (call out **WRITES ENABLED** plainly if it is on), the face URL and the voice tier. If the face or bridge is NOT RESPONDING, suggest `/jarvis:logs`.
