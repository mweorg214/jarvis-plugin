---
description: Show recent JARVIS bridge and face logs
argument-hint: "[--lines <n>]"
allowed-tools: Bash(node:*)
---

Run:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/jarvis.mjs" logs $ARGUMENTS
```

Lines tagged `bridge` come from the brain (Claude Agent SDK, MCP servers, tool policy). Lines tagged `face` come from the Vite dev server. If there are errors, explain what they mean and the likely fix. Don't paste the whole log back. If the logs show answer text or tool calls (the user set `JARVIS_DEBUG=1`), treat them as private.
