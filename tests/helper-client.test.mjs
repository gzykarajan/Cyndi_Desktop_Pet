import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'

import {
  HelperClient,
  hostPipeName,
  pipeBareName,
  sendPipeCommandOnce,
} from '../lib/helper-client.js'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('host pipe paths convert to the bare name expected by .NET', () => {
  assert.equal(pipeBareName(hostPipeName(1234)), 'dsh-cyndi-desktop-pet-v1-1234')
  assert.equal(pipeBareName('already-bare'), 'already-bare')
})

test('HelperClient serializes commands and preserves FIFO order', async () => {
  let active = 0
  let maxActive = 0
  const seen = []
  const client = new HelperClient({
    sendOnce: async (pipe, command) => {
      active++
      maxActive = Math.max(maxActive, active)
      seen.push(command)
      await wait(3)
      active--
      return { ok: true, connected: true, reply: `ok ${command}` }
    },
    retryDelayMs: 2,
    readyTimeoutMs: 100,
  })

  const replies = await Promise.all(['base thinking', 'action happy', 'done'].map((command) => client.send(command)))
  assert.deepEqual(seen, ['base thinking', 'action happy', 'done'])
  assert.deepEqual(replies, ['ok base thinking', 'ok action happy', 'ok done'])
  assert.equal(maxActive, 1)
})

test('HelperClient retries connection failures until the helper is ready', async () => {
  let calls = 0
  const errors = []
  const client = new HelperClient({
    sendOnce: async () => {
      calls++
      if (calls < 3) return { ok: false, connected: false, reply: null, error: 'ENOENT' }
      return { ok: true, connected: true, reply: 'pong' }
    },
    onError: (error) => errors.push(error),
    retryDelayMs: 2,
    readyTimeoutMs: 200,
  })

  assert.equal(await client.send('ping'), 'pong')
  assert.equal(calls, 3)
  assert.deepEqual(errors, [])
})

test('a thrown connection error is retried as an unavailable helper', async () => {
  let calls = 0
  const client = new HelperClient({
    sendOnce: async () => {
      calls++
      if (calls === 1) {
        const error = new Error('connection refused')
        error.code = 'EACCES'
        throw error
      }
      return { ok: true, connected: true, reply: 'pong' }
    },
    retryDelayMs: 2,
    readyTimeoutMs: 200,
  })

  assert.equal(await client.send('ping'), 'pong')
  assert.equal(calls, 2)
})

test('a connected command is never retried because it may already have run', async () => {
  let calls = 0
  const errors = []
  const client = new HelperClient({
    sendOnce: async () => {
      calls++
      return { ok: false, connected: true, reply: null, error: 'timeout' }
    },
    onError: (error) => errors.push(error),
    retryDelayMs: 2,
    readyTimeoutMs: 200,
  })

  assert.equal(await client.send('action heart'), null)
  assert.equal(calls, 1)
  assert.deepEqual(errors, ['timeout'])
})

test('an unavailable helper times out without hanging the queue', async () => {
  let calls = 0
  let errors = 0
  const client = new HelperClient({
    sendOnce: async () => {
      calls++
      return { ok: false, connected: false, reply: null, error: 'ENOENT' }
    },
    onError: () => errors++,
    retryDelayMs: 2,
    readyTimeoutMs: 25,
  })

  assert.equal(await client.send('base thinking'), null)
  assert.ok(calls > 1)
  assert.equal(errors, 1)
})

test('close cancels queued commands and the active retry loop', async () => {
  let calls = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const client = new HelperClient({
    sendOnce: async () => {
      calls++
      await gate
      return { ok: false, connected: false, reply: null, error: 'ENOENT' }
    },
    retryDelayMs: 2,
    readyTimeoutMs: 1000,
  })

  const first = client.send('action happy')
  const second = client.send('done')
  await wait(5)
  client.close()
  release()
  assert.equal(await first, null)
  assert.equal(await second, null)
  await wait(10)
  assert.equal(calls, 1)
  assert.equal(await client.send('ping'), null)
})

test('queue overflow drops the oldest waiting command, not the active one', async () => {
  let releaseFirst
  const gate = new Promise((resolve) => { releaseFirst = resolve })
  const seen = []
  const client = new HelperClient({
    sendOnce: async (pipe, command) => {
      seen.push(command)
      if (command === 'first') await gate
      return { ok: true, connected: true, reply: `ok ${command}` }
    },
    maxPending: 2,
    retryDelayMs: 2,
    readyTimeoutMs: 100,
  })

  const first = client.send('first')
  await wait(5)
  const dropped = client.send('second')
  const third = client.send('third')
  const fourth = client.send('fourth')
  assert.equal(await dropped, null)
  releaseFirst()
  assert.deepEqual(await Promise.all([first, third, fourth]), ['ok first', 'ok third', 'ok fourth'])
  assert.deepEqual(seen, ['first', 'third', 'fourth'])
})

test('sendPipeCommandOnce exchanges one line over a Windows named pipe', { skip: process.platform !== 'win32' }, async () => {
  const pipe = `\\\\.\\pipe\\cyndi-helper-client-test-${process.pid}-${Date.now()}`
  const server = net.createServer((socket) => {
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      buffer += chunk
      if (buffer.includes('\n')) socket.end('pong\n')
    })
    socket.on('error', () => {})
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(pipe, resolve)
  })

  try {
    const result = await sendPipeCommandOnce(pipe, 'ping', 1000)
    assert.equal(result.ok, true)
    assert.equal(result.connected, true)
    assert.equal(result.reply, 'pong')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
