# JARVIS for Claude Code

A Claude Code plugin marketplace with one plugin, **jarvis**. It installs, starts, stops and troubleshoots the [J.A.R.V.I.S.](https://github.com/adewaskar/jarvis) voice assistant from inside Claude Code.

## Install

```
/plugin install jarvis --marketplace mweorg214/jarvis-plugin
```

On Claude Code older than 2.1.275, do it in two steps:

```
/plugin marketplace add mweorg214/jarvis-plugin
/plugin install jarvis@jarvis-plugins
```

Then run `/jarvis:start`.

To try it from a local checkout, without pushing it anywhere first:

```
/plugin marketplace add ./path/to/this/folder
/plugin install jarvis@jarvis-plugins
```

## Layout

```
.claude-plugin/marketplace.json      the marketplace (lists the plugin)
plugins/jarvis/
  .claude-plugin/plugin.json         plugin manifest
  commands/*.md                      /jarvis:start, stop, status, logs, open, update, doctor
  skills/jarvis/SKILL.md             configuration + troubleshooting knowledge
  scripts/jarvis.mjs                 the launcher every command calls (plain Node, no deps)
test/                                node --test
```

See [plugins/jarvis/README.md](plugins/jarvis/README.md) for what the plugin does.

## Develop

```
node --test
```

The tests cover the launcher's argument handling and the manifests. They also start and stop a fake JARVIS end to end, so the background-process handling is exercised on whatever OS runs them.

## Credits

JARVIS itself is by its upstream authors under the MIT licence. This plugin doesn't redistribute it. It clones it on first run.
