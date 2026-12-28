/**
 * Host half of the Cyndi desktop pet bundle.
 *
 * Starts the standalone Cyndi helper (Windows PowerShell + WinForms/GDI+)
 * when DSH boots, delivers normalized collaboration events to it over a named
 * pipe, and stops the helper again when this plugin is unloaded.
 */
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { PetBridge } from './lib/pet-bridge.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PIPE = '\\\\.\\pipe\\dsh-cyndi-desktop-pet-v1'

function powershellPath() {
  const systemRoot = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows'
  const full = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return existsSync(full) ? full : 'powershell.exe'
}

/** Sends one command line to a running helper; resolves null when it is not listening. */
function sendCommand(command, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false
    let socket
    const finish = (value) => {
      if (settled) return
      settled = true
      try {
        socket?.destroy()
      } catch {}
      resolve(value)
    }
    socket = net.connect(PIPE)
    socket.setEncoding('utf8')
    socket.setTimeout(timeoutMs)
    socket.on('connect', () => socket.write(`${command}\n`))
    socket.on('data', (chunk) => {
      if (chunk.includes('\n')) finish(chunk.trim())
    })
    socket.on('timeout', () => finish(null))
    socket.on('error', () => finish(null))
    socket.on('close', () => finish(null))
  })
}

function minutesToMs(value, fallback) {
  const minutes = Number(value)
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60 * 1000 : fallback
}

function secondsToMs(value, fallback) {
  const seconds = Number(value)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : fallback
}

export function apply(ctx, config = {}) {
  if (process.platform !== 'win32') {
    ctx.logger?.info?.('[cyndi-desktop-pet] Windows only; helper not started')
    return
  }
  if (config?.enabled === false) return

  const script = path.join(HERE, 'helper', 'start.ps1')
  const petJson = path.join(HERE, 'assets', 'pet.json')
  if (!existsSync(script) || !existsSync(petJson)) {
    ctx.logger?.warn?.(`[cyndi-desktop-pet] helper files missing under ${HERE}`)
    return
  }

  let disposed = false
  let helperSeen = false
  let helperFailureLogged = false
  const logDir = path.join(HERE, 'logs')
  let helperLog = null
  try {
    mkdirSync(logDir, { recursive: true })
    helperLog = createWriteStream(path.join(logDir, 'helper.log'), { flags: 'a' })
    helperLog.on('error', () => {})
    helperLog.write(`\n[${new Date().toISOString()}] plugin activating\n`)
  } catch {}
  const writeHelperLog = (line) => {
    try {
      if (!helperLog || helperLog.writableEnded || helperLog.destroyed) return
      helperLog?.write(`${new Date().toISOString()} ${line}\n`)
    } catch {}
  }

  const sendToHelper = (command) => {
    if (disposed) return
    if (command === 'done' || command.startsWith('action ')) writeHelperLog(`send ${command}`)
    void sendCommand(command).then((reply) => {
      if (disposed) return
      if (reply !== null) {
        helperSeen = true
        helperFailureLogged = false
      } else if (!helperSeen && !helperFailureLogged) {
        helperFailureLogged = true
        ctx.logger?.info?.('[cyndi-desktop-pet] helper is still starting; command deferred')
      }
    })
  }

  const bridge = new PetBridge({
    send: sendToHelper,
    awayMs: minutesToMs(config?.awayMinutes, undefined),
    minSubstantiveMs: secondsToMs(config?.doneMinSeconds, undefined),
  })

  // Durable session events drive both base state and social triggers.
  ctx.on('session/event', (session, event) => {
    try {
      bridge.handleSessionEvent(session, event)
    } catch (error) {
      ctx.logger?.warn?.(`[cyndi-desktop-pet] session event ignored: ${error?.message ?? error}`)
    }
  })

  // A blocking wait (approval, user question) means DSH is waiting for the
  // human, not thinking, so quiet down until the wait settles.
  ctx.on('agent/paused', (payload) => {
    try {
      bridge.handlePaused(payload)
    } catch (error) {
      ctx.logger?.warn?.(`[cyndi-desktop-pet] pause event ignored: ${error?.message ?? error}`)
    }
  })
  ctx.on('agent/resumed', (payload) => {
    try {
      bridge.handleResumed(payload)
    } catch (error) {
      ctx.logger?.warn?.(`[cyndi-desktop-pet] resume event ignored: ${error?.message ?? error}`)
    }
  })

  const shell = powershellPath()
  const helperArgs = [
    '-NoProfile',
    '-STA',
    '-ExecutionPolicy',
    'Bypass',
    '-WindowStyle',
    'Hidden',
    '-File',
    script,
    '-PetJson',
    petJson,
    '-ParentPid',
    String(process.pid),
  ]
  writeHelperLog(`spawn pid=${process.pid} shell=${shell}`)
  const child = spawn(shell, helperArgs, {
    windowsHide: true,
    detached: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  child.on('error', (error) => {
    writeHelperLog(`spawn error: ${error.message}`)
    ctx.logger?.warn?.(`[cyndi-desktop-pet] failed to start helper: ${error.message}`)
  })
  child.stdout?.on('data', (chunk) => writeHelperLog(`stdout ${String(chunk).trimEnd()}`))
  child.stderr?.on('data', (chunk) => writeHelperLog(`stderr ${String(chunk).trimEnd()}`))
  child.on('exit', (code) => {
    writeHelperLog(`helper exit code=${code}`)
    if (!disposed && code !== 0) {
      ctx.logger?.warn?.(`[cyndi-desktop-pet] helper exited with code ${code}`)
    }
  })

  ctx.effect(() => () => {
    disposed = true
    writeHelperLog('plugin disposing')
    // Remove the tray icon gracefully first, then make sure the helper is gone.
    void sendCommand('quit').finally(() => {
      setTimeout(() => {
        try {
          child.kill()
        } catch {}
      }, 600)
      setTimeout(() => {
        try {
          helperLog?.end()
        } catch {}
      }, 800)
    })
  })

  ctx.logger?.info?.('[cyndi-desktop-pet] helper started')
}
