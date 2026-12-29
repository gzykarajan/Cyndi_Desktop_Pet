/**
 * Reliable client for the Cyndi helper's one-connection-at-a-time named pipe.
 *
 * The helper recreates its pipe server after every command, and the PowerShell
 * process needs a few seconds to compile on startup. Commands are therefore
 * serialized, and connection failures are retried until the helper is ready.
 */
import net from 'node:net'

export const PIPE_NAME = '\\\\.\\pipe\\dsh-cyndi-desktop-pet-v1'
const PIPE_PREFIX = '\\\\.\\pipe\\'

/** Each DSH Host process owns its helper pipe; standalone runs use PIPE_NAME. */
export function hostPipeName(pid = process.pid) {
  return `${PIPE_NAME}-${pid}`
}

/** NamedPipeServerStream/.NET clients expect the bare name, without \\\\.\\pipe\\. */
export function pipeBareName(pipePath) {
  return pipePath.startsWith(PIPE_PREFIX) ? pipePath.slice(PIPE_PREFIX.length) : pipePath
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function errorReason(error) {
  return typeof error === 'string' ? error : error?.code ?? error?.message ?? 'error'
}

function failed(error, connected = false) {
  return { ok: false, connected, reply: null, error: errorReason(error) }
}

function call(fn, ...args) {
  try {
    fn(...args)
  } catch {}
}

/** Sends one line and returns its reply, or why the exchange failed. */
export function sendPipeCommandOnce(pipe, command, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false
    let connected = false
    let socket
    const finish = (result) => {
      if (settled) return
      settled = true
      try {
        socket?.destroy()
      } catch {}
      resolve({ connected, ...result })
    }
    const fail = (error) => finish({ ok: false, reply: null, error: errorReason(error) })

    socket = net.connect(pipe)
    socket.setEncoding('utf8')
    socket.setTimeout(timeoutMs)
    socket.on('connect', () => {
      connected = true
      socket.write(`${command}\n`)
    })
    socket.on('data', (chunk) => {
      if (chunk.includes('\n')) finish({ ok: true, reply: chunk.trim() })
    })
    socket.on('timeout', () => fail('timeout'))
    socket.on('error', fail)
    socket.on('close', () => fail('closed'))
  })
}

/**
 * Sends a command, retrying only failures that happened before a connection
 * was established. Once connected, a command may already have been delivered,
 * so retrying it could duplicate a one-shot action.
 */
export async function sendPipeCommand(pipe, command, options = {}) {
  const timeoutMs = options.timeoutMs ?? 1500
  const retryForMs = options.retryForMs ?? 0
  const retryDelayMs = Math.max(1, options.retryDelayMs ?? 50)
  const sendOnce = options.sendOnce ?? sendPipeCommandOnce
  const shouldStop = options.shouldStop ?? (() => false)
  const deadline = Date.now() + retryForMs
  let delay = retryDelayMs

  for (;;) {
    if (shouldStop()) return failed('stopped')
    let result
    try {
      result = await sendOnce(pipe, command, timeoutMs)
    } catch (error) {
      result = failed(error)
    }
    if (result?.ok || result?.connected || Date.now() >= deadline || shouldStop()) return result
    const remaining = Math.max(1, deadline - Date.now())
    await wait(Math.min(delay, remaining))
    delay = Math.min(250, Math.floor(delay * 1.5) + 1)
  }
}

/**
 * FIFO command queue. Each command resolves to the helper's reply, or null
 * when it could not be delivered within the startup/retry window.
 */
export class HelperClient {
  constructor(options = {}) {
    this.pipe = options.pipe ?? PIPE_NAME
    this.timeoutMs = options.timeoutMs ?? 1500
    this.readyTimeoutMs = options.readyTimeoutMs ?? 30_000
    this.retryDelayMs = options.retryDelayMs ?? 50
    this.maxPending = options.maxPending ?? 64
    this.sendOnce = options.sendOnce ?? sendPipeCommandOnce
    this.onReply = typeof options.onReply === 'function' ? options.onReply : () => {}
    this.onError = typeof options.onError === 'function' ? options.onError : () => {}
    this.onDrop = typeof options.onDrop === 'function' ? options.onDrop : () => {}
    this.pending = []
    this.running = false
    this.closed = false
  }

  send(command) {
    if (this.closed) return Promise.resolve(null)
    return new Promise((resolve) => {
      if (this.pending.length >= this.maxPending) {
        const dropped = this.pending.shift()
        call(this.onDrop, dropped.command)
        dropped.resolve(null)
      }
      this.pending.push({ command, resolve })
      if (!this.running) void this._drain()
    })
  }

  async _drain() {
    this.running = true
    try {
      while (!this.closed && this.pending.length > 0) {
        const entry = this.pending.shift()
        const result = await sendPipeCommand(this.pipe, entry.command, {
          timeoutMs: this.timeoutMs,
          retryForMs: this.readyTimeoutMs,
          retryDelayMs: this.retryDelayMs,
          sendOnce: this.sendOnce,
          shouldStop: () => this.closed,
        })
        if (this.closed) {
          entry.resolve(null)
          break
        }
        if (result?.ok) {
          call(this.onReply, result.reply, entry.command)
          entry.resolve(result.reply)
        } else {
          call(this.onError, result?.error ?? 'no-reply', entry.command)
          entry.resolve(null)
        }
      }
    } finally {
      this.running = false
      if (!this.closed && this.pending.length > 0) void this._drain()
    }
  }

  /** Stop the queue and fail all queued commands; retries exit promptly. */
  close() {
    if (this.closed) return
    this.closed = true
    const pending = this.pending.splice(0)
    for (const entry of pending) entry.resolve(null)
  }
}
