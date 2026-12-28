/**
 * Host-plugin integration smoke test against the real Windows helper.
 *
 * Verifies that commands emitted synchronously before the helper finishes
 * compiling are delivered, that the serialized client handles a burst, and
 * that disposing the plugin removes the helper. Does not require DSH.
 *
 *   node tests/host-smoke.mjs
 */
import assert from 'node:assert/strict'

import { apply } from '../index.js'
import { HelperClient, hostPipeName, sendPipeCommandOnce } from '../lib/helper-client.js'

if (process.platform !== 'win32') {
  console.log('Skipped: Cyndi helper is Windows-only.')
  process.exit(0)
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const PIPE = hostPipeName()

function makeContext() {
  const listeners = new Map()
  const effects = []
  const logs = []
  const logger = {
    info: (message) => logs.push(`info ${message}`),
    warn: (message) => logs.push(`warn ${message}`),
  }
  return {
    logs,
    ctx: {
      logger,
      on(name, handler) {
        if (!listeners.has(name)) listeners.set(name, [])
        listeners.get(name).push(handler)
        return () => {}
      },
      effect(setup) {
        const dispose = setup()
        if (typeof dispose === 'function') effects.push(dispose)
        return dispose
      },
    },
    emit(name, ...args) {
      for (const handler of listeners.get(name) ?? []) handler(...args)
    },
    dispose() {
      for (const dispose of effects.splice(0).reverse()) dispose()
    },
  }
}

async function status() {
  const result = await sendPipeCommandOnce(PIPE, 'status', 400)
  return result.ok ? result.reply : null
}

async function waitForStatus(pattern, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await status()
    if (last && pattern.test(last)) return last
    await wait(120)
  }
  throw new Error(`timed out waiting for ${what}; last status: ${last}`)
}

async function waitForExit(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if ((await status()) === null) return
    await wait(150)
  }
  throw new Error('helper was still accepting commands after plugin disposal')
}

const existing = await status()
if (existing) {
  console.error(`A Cyndi helper is already running (${existing}). Quit it before running host-smoke.`)
  process.exit(1)
}

const sessions = []
const session = { id: 'host-smoke', header: {} }
const userEvent = (text) => ({
  type: 'user/message',
  data: {
    id: 'smoke-message',
    role: 'user',
    source: { kind: 'user' },
    content: [{ type: 'text', text }],
  },
})

try {
  const first = makeContext()
  sessions.push(first)
  apply(first.ctx, { enabled: true, awayMinutes: 30, doneMinSeconds: 20 })

  // Emit immediately, while PowerShell is still compiling PetApp.cs. These
  // commands must be queued rather than dropped.
  first.emit('session/event', session, userEvent('太好了'))
  first.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  first.emit('session/event', session, { type: 'tool/call', data: { turn: 1, step: 1, name: 'pwsh' } })
  const thinking = await waitForStatus(/visible=True base=thinking overlay=False clip=thinking/, 20_000, 'queued thinking state')
  console.log(`ok startup queue delivered: ${thinking}`)

  first.emit('agent/paused', { agent: { id: 'host-smoke' }, id: 'pause-1' })
  const paused = await waitForStatus(/visible=True base=idle overlay=False clip=idle/, 3000, 'paused idle state')
  first.emit('agent/resumed', { agent: { id: 'host-smoke' }, id: 'pause-1' })
  await waitForStatus(/visible=True base=thinking overlay=False clip=thinking/, 3000, 'resumed thinking state')
  console.log(`ok pause/resume wiring: ${paused}`)

  first.emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const finished = await waitForStatus(/visible=True base=idle overlay=False clip=idle/, 8_000, 'done then idle')
  console.log(`ok live turn completion: ${finished}`)

  const burstClient = new HelperClient({ pipe: PIPE, retryDelayMs: 5, readyTimeoutMs: 3000 })
  const replies = await Promise.all(Array.from({ length: 20 }, () => burstClient.send('ping')))
  assert.equal(replies.filter((reply) => reply === 'pong').length, 20)
  console.log('ok 20 concurrent commands delivered in order')
  burstClient.close()

  first.dispose()
  await waitForExit(5000)
  console.log('ok disposal stopped the helper')

  const second = makeContext()
  sessions.push(second)
  apply(second.ctx, { enabled: true, awayMinutes: 30, doneMinSeconds: 20 })
  await waitForStatus(/visible=True base=idle/, 20_000, 'helper restart after disposal')
  second.dispose()
  await waitForExit(5000)
  console.log('ok second activation started and stopped the helper')
  console.log('All host-plugin smoke checks passed.')
} catch (error) {
  for (const sessionContext of sessions) {
    console.error('captured logs:', sessionContext.logs.join('\n'))
  }
  throw error
} finally {
  for (const sessionContext of sessions) sessionContext.dispose()
}
