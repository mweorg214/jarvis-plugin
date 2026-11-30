#!/usr/bin/env node
/**
 * JARVIS launcher — the one script behind every /jarvis:* command.
 *
 *   node jarvis.mjs install [--force]          clone JARVIS and install its dependencies
 *   node jarvis.mjs start [--writes] [--port N] install if needed, start in the background, wait until ready
 *   node jarvis.mjs stop                        stop the background instance
 *   node jarvis.mjs status                      installed? running? healthy?
 *   node jarvis.mjs logs [--lines N]            tail the background log
 *   node jarvis.mjs open                        open the face in the default browser
 *   node jarvis.mjs update                      git pull + reinstall dependencies
 *   node jarvis.mjs doctor                      preflight checks
 *
 * Plain Node, no dependencies, works on Windows, macOS, Linux and WSL.
 *
 * Environment:
 *   JARVIS_LAUNCHER_HOME  where the launcher keeps everything (default ~/.jarvis)
 *   JARVIS_APP_DIR        use an existing JARVIS checkout instead of <home>/app
 *   JARVIS_REPO           git URL to clone (default the upstream repo)
 *   JARVIS_BRIDGE_PORT    the bridge's port, read by JARVIS itself too (default 8787)
 */

import { spawn, spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const DEFAULT_REPO = 'https://github.com/adewaskar/jarvis.git'
export const DEFAULT_FACE_PORT = 5173
export const DEFAULT_BRIDGE_PORT = 8787
const READY_TIMEOUT_MS = 120_000
const IS_WIN = process.platform === 'win32'

const COMMANDS = ['install', 'start', 'stop', 'status', 'logs', 'open', 'update', 'doctor']

const USAGE = `usage: jarvis.mjs <command> [options]

  install [--force]            clone JARVIS and install its dependencies
  start [--writes] [--port N]  start in the background (installs first if needed)
  stop                         stop the background instance
  status                       show install and run state
  logs [--lines N]             show the last N log lines (default 60)
  open                         open the face in the default browser
  update                       pull the latest JARVIS and reinstall dependencies
  doctor                       run preflight checks`

class UsageError extends Error {}

// ---------------------------------------------------------------- pure helpers

export function paths(env = process.env) {
  const base = env.JARVIS_LAUNCHER_HOME ? resolve(env.JARVIS_LAUNCHER_HOME) : join(homedir(), '.jarvis')
  const launcherDir = join(base, 'launcher')
  return {
    base,
    app: env.JARVIS_APP_DIR ? resolve(env.JARVIS_APP_DIR) : join(base, 'app'),
    launcherDir,
    state: join(launcherDir, 'state.json'),
    log: join(launcherDir, 'jarvis.log'),
  }
}

/** Parse argv into { command, options }. Throws UsageError on anything unexpected. */
export function parseCli(argv) {
  const [command, ...rest] = argv
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    return { command: 'help', options: {} }
  }
  if (!COMMANDS.includes(command)) throw new UsageError(`unknown command "${command}"`)

  const allowed = {
    install: { force: { type: 'boolean' } },
    start: { writes: { type: 'boolean' }, port: { type: 'string' } },
    logs: { lines: { type: 'string' } },
  }[command] ?? {}

  let values
  try {
    ;({ values } = parseArgs({ args: rest, options: allowed, strict: true, allowPositionals: false }))
  } catch (err) {
    throw new UsageError(err.message)
  }

  const options = { ...values }
  if (command === 'start') options.port = validatePort(values.port ?? String(DEFAULT_FACE_PORT))
  if (command === 'logs') options.lines = validateLines(values.lines ?? '60')
  return { command, options }
}

export function validatePort(raw) {
  if (!/^\d{1,5}$/.test(String(raw))) throw new UsageError(`--port must be a number, got "${raw}"`)
  const port = Number(raw)
  if (port < 1024 || port > 65535) throw new UsageError(`--port must be between 1024 and 65535, got ${port}`)
  if (port === bridgePort()) throw new UsageError(`--port ${port} is the bridge's port; pick another`)
  return port
}

function validateLines(raw) {
  if (!/^\d{1,4}$/.test(String(raw))) throw new UsageError(`--lines must be a number, got "${raw}"`)
  return Math.min(Math.max(Number(raw), 1), 2000)
}

export function bridgePort(env = process.env) {
  const n = Number(env.JARVIS_BRIDGE_PORT)
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : DEFAULT_BRIDGE_PORT
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
export function stripAnsi(text) {
  return text.replace(ANSI, '')
}

/**
 * The environment JARVIS runs with: the user's own, minus the markers Claude Code
 * sets for its tool subprocesses. JARVIS spawns its own headless `claude`, and
 * that should behave as if it were started from a normal terminal, not as a
 * child of this session.
 */
export function childEnv(base, extra = {}) {
  const env = { ...base }
  for (const key of Object.keys(env)) {
    if (
      key === 'CLAUDECODE' ||
      key === 'CLAUDE_CODE_ENTRYPOINT' ||
      key === 'CLAUDE_CODE_SSE_PORT' ||
      key === 'CLAUDE_PROJECT_DIR' ||
      key.startsWith('CLAUDE_PLUGIN_')
    ) {
      delete env[key]
    }
  }
  return { ...env, ...extra }
}

export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

// ------------------------------------------------------------------ io helpers

const say = (msg = '') => process.stdout.write(msg + '\n')

function readState(p) {
  try {
    return JSON.parse(readFileSync(p.state, 'utf8'))
  } catch {
    return null
  }
}

function writeState(p, state) {
  mkdirSync(p.launcherDir, { recursive: true })
  writeFileSync(p.state, JSON.stringify(state, null, 2) + '\n')
}

function clearState(p) {
  rmSync(p.state, { force: true })
}

/**
 * npm and claude are .cmd shims on Windows, which only start through a shell.
 * Node deprecates passing an argument array alongside shell: true (DEP0190), so
 * for those we hand the shell one pre-quoted command line instead. Every
 * argument here is ours (fixed flags and our own paths), never user text.
 */
const SHIMS = new Set(['npm', 'claude'])
function invocation(cmd, args) {
  if (!(IS_WIN && SHIMS.has(cmd))) return [cmd, args, { shell: false }]
  const line = [cmd, ...args].map((a) => (/[\s"&|<>^]/.test(a) ? `"${a}"` : a)).join(' ')
  return [line, [], { shell: true }]
}

/** Run a tool and stream its output. */
function run(cmd, args, opts = {}) {
  const [c, a, o] = invocation(cmd, args)
  const res = spawnSync(c, a, { stdio: 'inherit', ...o, ...opts })
  if (res.error) throw new Error(`${cmd} failed to start: ${res.error.message}`)
  return res.status ?? 1
}

function capture(cmd, args, opts = {}) {
  const [c, a, o] = invocation(cmd, args)
  const res = spawnSync(c, a, { encoding: 'utf8', timeout: 15_000, ...o, ...opts })
  if (res.error || res.status !== 0) return null
  return (res.stdout || '').trim()
}

async function probe(url, timeoutMs = 2000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      /* not json */
    }
    return { up: true, status: res.status, json }
  } catch {
    return { up: false }
  }
}

const healthUrl = () => `http://127.0.0.1:${bridgePort()}/health`
const faceUrl = (port) => `http://localhost:${port}/`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function isInstalled(p) {
  return existsSync(join(p.app, 'package.json')) && existsSync(join(p.app, 'node_modules'))
}

function tail(file, lines) {
  try {
    const all = stripAnsi(readFileSync(file, 'utf8')).split(/\r?\n/)
    while (all.length && all[all.length - 1] === '') all.pop()
    return all.slice(-lines).join('\n')
  } catch {
    return ''
  }
}

/** Kill the launcher and everything it spawned (bridge + vite). */
function killTree(pid) {
  if (IS_WIN) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  try {
    process.kill(-pid, 'SIGTERM') // detached: true made it a process-group leader
  } catch {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      /* already gone */
    }
  }
}

// -------------------------------------------------------------------- commands

async function install(p, { force = false } = {}) {
  if (!capture('git', ['--version'])) throw new Error('git is not on your PATH. Install it from https://git-scm.com and try again.')
  if (!capture('npm', ['--version'])) throw new Error('npm is not on your PATH. It ships with Node.js: https://nodejs.org')

  if (!existsSync(p.app)) {
    const repo = process.env.JARVIS_REPO || DEFAULT_REPO
    say(`Cloning ${repo}`)
    say(`   into ${p.app}`)
    mkdirSync(resolve(p.app, '..'), { recursive: true })
    if (run('git', ['clone', '--depth', '1', repo, p.app]) !== 0) throw new Error('git clone failed')
  } else if (!existsSync(join(p.app, 'package.json'))) {
    throw new Error(`${p.app} exists but is not a JARVIS checkout (no package.json). Move it aside or set JARVIS_APP_DIR.`)
  } else {
    say(`Using the existing checkout at ${p.app}`)
  }

  if (isInstalled(p) && !force) {
    say('Dependencies are already installed. (Pass --force to reinstall.)')
    return 0
  }
  installDeps(p)
  say('')
  say('JARVIS is installed. Start it with /jarvis:start')
  return 0
}

function installDeps(p) {
  say('Installing dependencies (a few minutes the first time)…')
  const useCi = existsSync(join(p.app, 'package-lock.json'))
  let code = run('npm', [useCi ? 'ci' : 'install', '--no-audit', '--no-fund'], { cwd: p.app })
  if (code !== 0 && useCi) {
    say('npm ci failed; retrying with npm install')
    code = run('npm', ['install', '--no-audit', '--no-fund'], { cwd: p.app })
  }
  if (code !== 0) throw new Error('npm install failed — see the output above')
}

async function start(p, { writes = false, port }) {
  const state = readState(p)
  if (state && isAlive(state.pid)) {
    say(`JARVIS is already running (pid ${state.pid}, ${state.writes ? 'WRITES ENABLED' : 'read-only'}).`)
    say(`Open ${faceUrl(state.port)} in Chrome or Edge. Use /jarvis:stop first to restart it in another mode.`)
    return 0
  }
  if (state) clearState(p) // stale

  if (!isInstalled(p)) {
    say('JARVIS is not installed yet — installing first.\n')
    await install(p)
    say('')
  }

  const bridge = await probe(healthUrl())
  if (bridge.up) {
    throw new Error(
      `Something is already answering on the bridge port ${bridgePort()} — probably a JARVIS started outside this plugin. ` +
        'Stop it in its own terminal (Ctrl-C), or set JARVIS_BRIDGE_PORT to use another port.',
    )
  }
  if ((await probe(faceUrl(port))).up) {
    throw new Error(`Port ${port} is already in use. Pick another with --port.`)
  }

  mkdirSync(p.launcherDir, { recursive: true })
  const fd = openSync(p.log, 'a')
  writeSync(fd, `\n===== ${new Date().toISOString()} start (port ${port}, ${writes ? 'writes' : 'read-only'}) =====\n`)

  const args = ['scripts/start.mjs']
  if (writes) args.push('--writes')
  const child = spawn(process.execPath, args, {
    cwd: p.app,
    env: childEnv(process.env, { PORT: String(port), FORCE_COLOR: '0' }),
    detached: true,
    stdio: ['ignore', fd, fd],
    windowsHide: true,
  })
  child.unref()
  closeSync(fd)

  writeState(p, {
    pid: child.pid,
    port,
    bridgePort: bridgePort(),
    writes,
    app: p.app,
    log: p.log,
    startedAt: new Date().toISOString(),
  })
  say(`Starting JARVIS (pid ${child.pid}, ${writes ? 'WRITES ENABLED' : 'read-only'})…`)

  const deadline = Date.now() + READY_TIMEOUT_MS
  let health = { up: false }
  let face = { up: false }
  while (Date.now() < deadline) {
    if (!isAlive(child.pid)) {
      clearState(p)
      say('\nJARVIS exited during startup. Last log lines:\n')
      say(tail(p.log, 30))
      return 1
    }
    if (!health.up) health = await probe(healthUrl())
    if (!face.up) face = await probe(faceUrl(port))
    if (health.up && face.up) break
    await sleep(1000)
  }

  if (!(health.up && face.up)) {
    say(`\nStill not ready after ${READY_TIMEOUT_MS / 1000}s (bridge ${health.up ? 'up' : 'down'}, face ${face.up ? 'up' : 'down'}).`)
    say('It is left running; check /jarvis:logs, or /jarvis:stop to give up. Last log lines:\n')
    say(tail(p.log, 20))
    return 1
  }

  const voice = health.json?.tts ? 'ElevenLabs voice + Scribe' : 'browser speech (no ElevenLabs key)'
  say('')
  say('JARVIS is online.')
  say(`  face    ${faceUrl(port)}`)
  say(`  bridge  ws://127.0.0.1:${bridgePort()}`)
  say(`  mode    ${writes ? 'WRITES ENABLED — effectful tools (shell, phone, browser, sending) are allowed' : 'read-only'}`)
  say(`  voice   ${voice}`)
  say(`  log     ${p.log}`)
  say('')
  say('Open the face in a real Chrome or Edge window (not an embedded preview pane — those block the microphone),')
  say('click INITIALISE, allow the microphone, and say "Hey Jarvis".')
  return 0
}

async function stop(p) {
  const state = readState(p)
  if (!state || !isAlive(state.pid)) {
    if (state) clearState(p)
    if ((await probe(healthUrl())).up) {
      say(`No JARVIS started by this plugin is running, but something answers on port ${bridgePort()}.`)
      say('If you started JARVIS yourself, stop it with Ctrl-C in its terminal.')
    } else {
      say('JARVIS is not running.')
    }
    return 0
  }

  killTree(state.pid)
  for (let i = 0; i < 50 && isAlive(state.pid); i++) await sleep(100)
  if (isAlive(state.pid)) {
    if (!IS_WIN) {
      try {
        process.kill(-state.pid, 'SIGKILL')
      } catch {
        /* gone */
      }
    }
    await sleep(300)
  }
  if (isAlive(state.pid)) {
    say(`Could not stop pid ${state.pid}. Stop it manually, then run /jarvis:status.`)
    return 1
  }
  clearState(p)
  say(`JARVIS stopped (pid ${state.pid}).`)
  return 0
}

async function status(p) {
  const installed = isInstalled(p)
  const rev = installed ? capture('git', ['-C', p.app, 'rev-parse', '--short', 'HEAD']) : null
  say(`installed  ${installed ? `yes — ${p.app}${rev ? ` @ ${rev}` : ''}` : existsSync(p.app) ? `cloned but dependencies missing — ${p.app}` : 'no'}`)

  let state = readState(p)
  if (state && !isAlive(state.pid)) {
    clearState(p)
    state = null
  }
  const health = await probe(healthUrl())
  if (!state) {
    say(`running    no${health.up ? ` (but something answers on bridge port ${bridgePort()} — started outside this plugin?)` : ''}`)
    return 0
  }
  const face = await probe(faceUrl(state.port))
  const mins = Math.round((Date.now() - Date.parse(state.startedAt)) / 60000)
  say(`running    yes — pid ${state.pid}, up ${mins} min`)
  say(`mode       ${state.writes ? 'WRITES ENABLED' : 'read-only'}`)
  say(`face       ${faceUrl(state.port)} — ${face.up ? 'up' : 'NOT RESPONDING'}`)
  say(`bridge     ${healthUrl()} — ${health.up ? `up (tts: ${health.json?.tts ? 'elevenlabs' : 'browser'}, stt: ${health.json?.stt ? 'elevenlabs' : 'browser'})` : 'NOT RESPONDING'}`)
  say(`log        ${state.log}`)
  return 0
}

async function logs(p, { lines }) {
  const text = tail(p.log, lines)
  say(text || `No log yet at ${p.log}.`)
  return 0
}

async function open(p) {
  const state = readState(p)
  if (!state || !isAlive(state.pid)) {
    say('JARVIS is not running. Start it with /jarvis:start first.')
    return 1
  }
  const url = faceUrl(state.port)
  const [cmd, args] = IS_WIN
    ? ['explorer.exe', [url]]
    : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]]
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref()
  } catch (err) {
    say(`Could not open a browser (${err.message}). Open ${url} yourself.`)
    return 1
  }
  say(`Opened ${url} in your default browser.`)
  say('JARVIS needs Chrome or Edge — if your default browser is something else, paste the URL into Chrome.')
  return 0
}

async function update(p) {
  const state = readState(p)
  if (state && isAlive(state.pid)) {
    say('JARVIS is running. Stop it with /jarvis:stop before updating.')
    return 1
  }
  if (!existsSync(join(p.app, '.git'))) {
    say(`No git checkout at ${p.app}. Run /jarvis:start (or install) first.`)
    return 1
  }
  const before = capture('git', ['-C', p.app, 'rev-parse', '--short', 'HEAD'])
  if (run('git', ['-C', p.app, 'pull', '--ff-only']) !== 0) {
    throw new Error('git pull failed — local changes in the checkout? Resolve them, or delete the folder and reinstall.')
  }
  const after = capture('git', ['-C', p.app, 'rev-parse', '--short', 'HEAD'])
  if (before === after && isInstalled(p)) {
    say(`Already up to date (${after}).`)
    return 0
  }
  installDeps(p)
  say(`Updated ${before ?? '?'} → ${after ?? '?'}.`)
  return 0
}

async function doctor(p) {
  const ok = (m) => say(`  ok    ${m}`)
  const bad = (m) => say(`  FIX   ${m}`)
  const note = (m) => say(`  note  ${m}`)
  say('Launcher checks')
  const major = Number(process.versions.node.split('.')[0])
  major >= 20 ? ok(`Node.js ${process.versions.node}`) : bad(`Node.js ${process.versions.node} — JARVIS needs 20 or newer`)
  const git = capture('git', ['--version'])
  git ? ok(git) : bad('git not found on PATH')
  const npm = capture('npm', ['--version'])
  npm ? ok(`npm ${npm}`) : bad('npm not found on PATH')
  const claude = capture('claude', ['--version'])
  claude ? ok(`Claude CLI ${claude}`) : note('`claude` is not on PATH. JARVIS bundles its own CLI through the Agent SDK, but it reuses the login from `claude` — run it once in a terminal to log in.')
  isInstalled(p) ? ok(`JARVIS installed at ${p.app}`) : note(`JARVIS not installed yet — /jarvis:start installs it into ${p.app}`)

  const state = readState(p)
  const running = state && isAlive(state.pid)
  if (!running) {
    ;(await probe(healthUrl())).up
      ? bad(`port ${bridgePort()} is taken by something else — set JARVIS_BRIDGE_PORT or stop it`)
      : ok(`bridge port ${bridgePort()} is free`)
  } else {
    ok(`JARVIS is running (pid ${state.pid})`)
  }

  if (isInstalled(p) && existsSync(join(p.app, 'scripts', 'setup.mjs'))) {
    say('\nJARVIS preflight (npm run setup)')
    run(process.execPath, ['scripts/setup.mjs'], { cwd: p.app })
  }
  return 0
}

// ------------------------------------------------------------------------ main

export async function main(argv = process.argv.slice(2)) {
  let parsed
  try {
    parsed = parseCli(argv)
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`jarvis: ${err.message}\n\n${USAGE}\n`)
      return 2
    }
    throw err
  }
  const { command, options } = parsed
  if (command === 'help') {
    say(USAGE)
    return 0
  }
  const p = paths()
  const handlers = { install, start, stop, status, logs, open, update, doctor }
  try {
    return await handlers[command](p, options)
  } catch (err) {
    process.stderr.write(`jarvis: ${err.message}\n`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main()
}
