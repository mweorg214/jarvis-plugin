---
description: Pull the latest JARVIS and reinstall its dependencies
allowed-tools: Bash(node:*)
---

This pulls new upstream code into the user's JARVIS checkout. JARVIS runs that code with their Claude Code login and their MCP servers, so confirm with the user before running it unless they already asked to update in this conversation.

Then run, with a 10-minute timeout:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/jarvis.mjs" update
```

If it refuses because JARVIS is running, offer to run `/jarvis:stop` first. Report the old and new revisions. If something changed, suggest skimming the upstream commits, especially any change to `bridge/policy.mjs`, which decides what the agent may do.
