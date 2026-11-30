import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { childEnv, paths, parseCli, stripAnsi, validatePort } from '../plugins/jarvis/scripts/jarvis.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(root, 'plugins', 'jarvis', 'scripts', 'jarvis.mjs')

describe('parseCli', () => {
  test('defaults', () => {
    assert.deepEqual(parseCli(['start']), { command: 'start', options: { port: 5173 } })
    assert.deepEqual(parseCli(['logs']), { command: 'logs', options: { lines: 60 } })
    assert.equal(parseCli([]).command, 'help')
  })

  test('start options', () => {
    assert.deepEqual(parseCli(['start', '--writes', '--port', '5190']).options, { writes: true, port: 5190 })
  })

  test('rejects unknown commands, flags and bad values', () => {
    assert.throws(() => parseCli(['explode']))
    assert.throws(() => parseCli(['stop', '--writes']))
    assert.throws(() => parseCli(['start', '--port', '80']))
    assert.throws(() => parseCli(['start', '--port', '5173; rm -rf /']))
    assert.throws(() => parseCli(['start', 'extra']))
    assert.throws(() => parseCli(['logs', '--lines', '-5']))
  })
})

test('validatePort refuses the bridge port', () => {
  assert.throws(() => validatePort('8787'))
  assert.equal(validatePort('5199'), 5199)
})

test('stripAnsi', () => {
  assert.equal(stripAnsi('\x1b[36mbridge\x1b[0m ready'), 'bridge ready')
})

test('childEnv drops Claude Code session markers but keeps user config', () => {
  const env = childEnv(
    { PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_PLUGIN_ROOT: '/x', JARVIS_MODEL: 'm', ELEVENLABS_API_KEY: 'k' },
    { PORT: '5173' },
  )
  assert.deepEqual(env, { PATH: '/bin', JARVIS_MODEL: 'm', ELEVENLABS_API_KEY: 'k', PORT: '5173' })
})

test('paths honour overrides', () => {
  const p = paths({ JARVIS_LAUNCHER_HOME: join(tmpdir(), 'jh'), JARVIS_APP_DIR: join(tmpdir(), 'app') })
  assert.equal(p.app, join(tmpdir(), 'app'))
  assert.equal(p.state, join(tmpdir(), 'jh', 'launcher', 'state.json'))
})

// ------------------------------------------------------------------ manifests

function frontmatter(file) {
  const text = readFileSync(file, 'utf8')
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  assert.ok(m, `${file} has frontmatter`)
  return Object.fromEntries(
    m[1].split(/\r?\n/).filter(Boolean).map((l) => {
      const i = l.indexOf(':')
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()]
    }),
  )
}

describe('manifests', () => {
  const market = JSON.parse(readFileSync(join(root, '.claude-plugin', 'marketplace.json'), 'utf8'))

  test('marketplace lists a plugin whose manifest matches', () => {
    assert.ok(market.name && market.owner?.name)
    for (const entry of market.plugins) {
      const manifest = JSON.parse(readFileSync(join(root, entry.source, '.claude-plugin', 'plugin.json'), 'utf8'))
      assert.equal(manifest.name, entry.name)
      assert.equal(manifest.version, entry.version)
      assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/)
    }
  })

  test('every command and skill has a description', () => {
    const dir = join(root, 'plugins', 'jarvis')
    for (const c of ['start', 'stop', 'status', 'logs', 'open', 'update', 'doctor']) {
      const fm = frontmatter(join(dir, 'commands', `${c}.md`))
      assert.ok(fm.description, `${c} has a description`)
      assert.equal(fm['allowed-tools'], 'Bash(node:*)')
    }
    const skill = frontmatter(join(dir, 'skills', 'jarvis', 'SKILL.md'))
    assert.equal(skill.name, 'jarvis')
    assert.ok(skill.description.length > 40)
  })
})

// ------------------------------------------- end to end against a fake JARVIS

function freePort() {
  return new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })
}

// A stand-in for JARVIS's scripts/start.mjs: a bridge with /health and a face,
// each in its own child process, like the real one.
const FAKE_START = `
import { spawn } from 'node:child_process'
const serve = (port, host, body) => \`require('http').createServer((q,s)=>{s.setHeader('content-type','application/json');s.end(\${JSON.stringify(body)})}).listen(\${port}, \${JSON.stringify(host)})\`
spawn(process.execPath, ['-e', serve(process.env.JARVIS_BRIDGE_PORT, '127.0.0.1', '{"ok":true,"tts":false,"stt":false}')], { stdio: 'inherit' })
spawn(process.execPath, ['-e', serve(process.env.PORT, 'localhost', '<html>face</html>')], { stdio: 'inherit' })
console.log('fake jarvis up', process.argv.includes('--writes') ? 'writes' : 'read-only')
setInterval(() => {}, 1 << 30)
`

describe('end to end with a fake JARVIS', async () => {
  const home = mkdtempSync(join(tmpdir(), 'jarvis-launcher-'))
  const app = join(home, 'app')
  mkdirSync(join(app, 'scripts'), { recursive: true })
  mkdirSync(join(app, 'node_modules'))
  writeFileSync(join(app, 'package.json'), '{"name":"fake-jarvis","type":"module"}')
  writeFileSync(join(app, 'scripts', 'start.mjs'), FAKE_START)

  const bridgePort = await freePort()
  const facePort = await freePort()
  const env = { ...process.env, JARVIS_LAUNCHER_HOME: home, JARVIS_BRIDGE_PORT: String(bridgePort) }
  const cli = (...args) => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', timeout: 60_000 })

  after(() => {
    cli('stop')
    rmSync(home, { recursive: true, force: true })
  })

  test('status before start', () => {
    const r = cli('status')
    assert.equal(r.status, 0)
    assert.match(r.stdout, /running\s+no/)
  })

  test('start waits for readiness and records state', () => {
    const r = cli('start', '--port', String(facePort))
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.match(r.stdout, /JARVIS is online/)
    assert.match(r.stdout, /read-only/)
    const state = JSON.parse(readFileSync(join(home, 'launcher', 'state.json'), 'utf8'))
    assert.equal(state.port, facePort)
    assert.equal(state.writes, false)
  })

  test('second start is a no-op', () => {
    const r = cli('start', '--port', String(facePort))
    assert.equal(r.status, 0)
    assert.match(r.stdout, /already running/)
  })

  test('status and logs while running', () => {
    assert.match(cli('status').stdout, /running\s+yes[\s\S]*face.*up[\s\S]*bridge.*up/)
    assert.match(cli('logs').stdout, /fake jarvis up read-only/)
  })

  test('stop kills the whole tree', async () => {
    const r = cli('stop')
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.match(r.stdout, /JARVIS stopped/)
    await new Promise((res) => setTimeout(res, 500))
    const health = await fetch(`http://127.0.0.1:${bridgePort}/health`).then(() => true, () => false)
    assert.equal(health, false, 'bridge child is gone')
    assert.match(cli('status').stdout, /running\s+no/)
  })
})
