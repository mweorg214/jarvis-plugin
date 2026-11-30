---
description: Start the JARVIS voice assistant in the background (installs it on first run)
argument-hint: "[--writes] [--port <1024-65535>]"
allowed-tools: Bash(node:*)
---

Start JARVIS for the user. Arguments they passed: `$ARGUMENTS`

1. **Writes mode needs a clear yes.** JARVIS starts read-only. If the arguments include `--writes`, stop before running anything and tell the user what it enables: the agent gets a shell plus Write/Edit, and every effectful MCP tool (driving the phone and the browser, sending mail, installing, paying) runs **by voice, with no confirmation dialog**. Ask them to confirm. Continue with `--writes` only if they say yes; otherwise drop it and start read-only. Never add `--writes` yourself.

2. Run the launcher with the arguments (minus `--writes` if they declined). The first run clones JARVIS and runs `npm ci`, which can take several minutes, so give the command a 10-minute timeout:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/jarvis.mjs" start <arguments>
   ```

3. Report the result in a few lines:
   - On success: the face URL, the mode (read-only or writes) and which voice tier is active. Remind them to open the URL in a **real Chrome or Edge window**, not an embedded preview pane, because preview panes block the microphone. Then they click **INITIALISE**, allow the microphone and say **"Hey Jarvis"**. Offer `/jarvis:open` to open it for them.
   - On failure: quote the error and the relevant log lines. Suggest the fix the output points to (port in use → `--port`; a JARVIS already running outside the plugin → stop it in its terminal; missing git/npm/Node → install it). For anything unclear, suggest `/jarvis:doctor`.
