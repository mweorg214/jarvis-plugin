---
description: Stop the JARVIS instance started by this plugin
allowed-tools: Bash(node:*)
---

Run:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/jarvis.mjs" stop
```

Tell the user the outcome in one line. If the output says something else is still answering on the bridge port, explain that it was started outside the plugin and has to be stopped with Ctrl-C in its own terminal.
