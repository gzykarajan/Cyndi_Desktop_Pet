/**
 * DSH session-event -> Cyndi action bridge.
 *
 * The bridge is transport-agnostic: the Host plugin supplies a `send(command)`
 * function that writes to the helper's named pipe. Everything here is pure ESM
 * so the trigger logic can be unit-tested without DSH.
 */

export const DEFAULT_COOLDOWNS = Object.freeze({
  greeting: 2 * 60 * 1000,
  happy: 45 * 1000,
  cheer: 5 * 60 * 1000,
  shy: 45 * 1000,
  heart: 60 * 1000,
})

export const DEFAULT_AWAY_MS = 30 * 60 * 1000
export const DEFAULT_MIN_SUBSTANTIVE_MS = 20 * 1000

const PET_NAME_RE = /cyndi|心凌|王心凌|辛迪|小辛迪/gi
const PUNCTUATION_RE = /[\s,，。.!！?？~～、;；:：…—\-_"'“”‘’（）()[\]【】]+/g
const REQUEST_MARKERS = /(?:帮我|帮忙|请帮|帮帮|麻烦你|请你|给我(?:写|做|改|修|生成|实现|查|找|分析|加|删|安装|设置)|实现|修复|重构|生成一|写一(?:个|段|份)|做一(?:个|段|份)|改一(?:下|个)|修一(?:下|个)|查一(?:下)|找一(?:下)|分析一(?:下)|优化一(?:下)|测试一(?:下)|运行一(?:下)|看看这(?:个|段)|看下这(?:个|段))/i

// A pure greeting is the whole message (aside from punctuation, particles and
// optionally addressing the pet by name). A greeting followed by a real
// request is deliberately not a greeting so it cannot delay "thinking".
const PURE_GREETING_RE = /^(?:你好|您好|嗨|哈喽|hi|hello|hey|早安|早上好|上午好|中午好|下午好|晚上好|早|午安|晚安|在吗|在不在|我来了|我回来了|回来啦|morning|evening)(?:呀|啊|哦|啦|嘛|呢|哇|喔|喽)*$/i

// Explicit, short commands addressed to the pet. These are checked before the
// general social patterns so "给我比个心" still works even though it contains a
// command-looking prefix.
const PET_COMMANDS = [
  {
    action: 'cheer',
    re: /^(?:请|麻烦)?(?:给我|帮我)?(?:打个?气|加个?油|充个?电)(?:一下|一个|吧|呀|啊|啦|嘛|呗)*$/,
  },
  {
    action: 'heart',
    re: /^(?:请|麻烦)?(?:给我|帮我)?(?:比个?心|比心|爱你|么么哒?|贴贴|抱抱|亲亲|小心心)(?:一下|一个|吧|呀|啊|啦|嘛|呗)*$/,
  },
  {
    action: 'shy',
    re: /^(?:请|麻烦)?(?:给我|帮我)?(?:摸摸头?|摸头|害羞|别害羞|可爱)(?:一下|一个|吧|呀|啊|啦|嘛|呗)*$/,
  },
  {
    action: 'happy',
    re: /^(?:请|麻烦)?(?:给我|帮我)?(?:笑一个|开心一下|开心开心)(?:一下|一个|吧|呀|啊|啦|嘛|呗)*$/,
  },
  {
    action: 'greeting',
    re: /^(?:请|麻烦)?(?:给我|帮我)?(?:打个?招呼|招个?手)(?:一下|一个|吧|呀|啊|啦|嘛|呗)*$/,
  },
]

// General social patterns are intentionally conservative: they favor clear
// praise/affection/exclamations and avoid matching words such as "开心场景" or
// "比心动作" that appear in normal development discussions.
const GENERAL_PATTERNS = [
  ['heart', /爱你|么么(?:哒)?|贴贴|最喜欢你|最爱你|想你了|亲亲|love\s*you/i],
  ['shy', /(?:好|真|太|超|很|那么|这么)可爱|可爱死|可爱捏|好乖|真乖|乖啦|摸(?:摸)?头|摸摸你|摸摸我|别害羞|害羞了/i],
  ['cheer', /加油|冲鸭|冲呀|拜托了|靠你了|好难|太难了|好累|累死了?|不想(?:做|写|干)|好烦|烦死了?|崩溃|又报错|报错了|怎么办|压力好大|没信心|撑不住|不想动/i],
  ['happy', /太好了|太棒了|好棒|真棒|真厉害|太厉害|好厉害|真不错|很不错|谢谢(?:你|啦|了)?|辛苦(?:了|啦|你)|好开心|真开心|很开心|太开心|哈哈{2,}|好耶|通过测试|测试通过|成功了|终于(?:好了|成功|通过|搞定)/i],
]

export function extractText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
}

function normalize(text) {
  return String(text ?? '').normalize('NFKC').trim()
}

function compactForCommand(text) {
  return normalize(text).toLowerCase().replace(PET_NAME_RE, '').replace(PUNCTUATION_RE, '')
}

export function isPureGreeting(text) {
  const compact = compactForCommand(text)
  return compact.length > 0 && PURE_GREETING_RE.test(compact)
}

/**
 * Classify a user-authored message into at most one social action.
 * Returns null when the message is a normal task/discussion message.
 */
export function classifySocial(text) {
  const raw = normalize(text)
  if (!raw) return null
  if (isPureGreeting(raw)) return 'greeting'

  const compact = compactForCommand(raw)
  if (compact) {
    for (const command of PET_COMMANDS) {
      if (command.re.test(compact)) return command.action
    }
  }

  // Long messages and messages that clearly ask for work should not be
  // hijacked by an incidental keyword (for example "谢谢你，帮我改一下").
  if (raw.length > 80) return null
  if (REQUEST_MARKERS.test(raw)) return null

  for (const [action, pattern] of GENERAL_PATTERNS) {
    if (pattern.test(raw)) return action
  }
  return null
}

function isUserFacingSession(session) {
  const origin = session && session.header ? session.header.origin : undefined
  return origin !== 'subagent' && origin !== 'side'
}

/**
 * Tracks DSH's live session events and emits high-level helper commands.
 *
 * Base state: idle <-> thinking.
 * One-shot actions: greeting, happy, cheer, shy, heart, done.
 * Session selection: the top-level session that most recently received a human
 * message is followed; background side/subagent sessions never drive the pet.
 */
export class PetBridge {
  constructor(options = {}) {
    this.send = typeof options.send === 'function' ? options.send : () => {}
    this.now = typeof options.now === 'function' ? options.now : () => Date.now()
    this.awayMs = Number.isFinite(options.awayMs) ? options.awayMs : DEFAULT_AWAY_MS
    this.minSubstantiveMs = Number.isFinite(options.minSubstantiveMs)
      ? options.minSubstantiveMs
      : DEFAULT_MIN_SUBSTANTIVE_MS
    this.cooldowns = { ...DEFAULT_COOLDOWNS, ...(options.cooldowns || {}) }

    this.base = 'idle'
    this.activeSessionId = null
    this.turn = null
    this.pauseIds = new Set()
    // Measure away time from helper start too; the first message after a long
    // idle period can then welcome the user back without needing a prior message.
    this.lastHumanMessageAt = this.now()
    this.lastReactionAt = new Map()

    // The helper greets and plays the greeting sound when it starts, so avoid
    // immediately repeating that greeting for a short message like "你好".
    this.lastReactionAt.set('greeting', this.now())
  }

  _send(command) {
    try {
      this.send(command)
    } catch {
      // A helper that is still compiling/starting must not break DSH event delivery.
    }
  }

  _track(sessionId) {
    if (this.activeSessionId === sessionId) return
    this.activeSessionId = sessionId
    this.turn = null
    this.pauseIds.clear()
  }

  _setBase(group) {
    const next = group === 'thinking' ? 'thinking' : 'idle'
    if (this.base === next) return false
    this.base = next
    this._send(`base ${next}`)
    return true
  }

  _markBase(group) {
    this.base = group === 'thinking' ? 'thinking' : 'idle'
  }

  _react(action, now) {
    if (!action) return false
    const wait = this.cooldowns[action] ?? 0
    const last = this.lastReactionAt.get(action)
    if (last !== undefined && now - last < wait) return false
    this.lastReactionAt.set(action, now)
    this._send(`action ${action}`)
    return true
  }

  handleSessionEvent(session, event) {
    if (!session || !event || !isUserFacingSession(session)) return
    const sessionId = session.id
    const now = this.now()

    switch (event.type) {
      case 'user/message': {
        const message = event.data
        // user/message is also used for synthetic injections/goal
        // continuations. Only a human-authored message is a social trigger.
        if (!message || !message.source || message.source.kind !== 'user') return
        this._track(sessionId)
        const away = now - this.lastHumanMessageAt >= this.awayMs
        this.lastHumanMessageAt = now
        if (!this.turn || this.turn.sessionId !== sessionId) {
          this.turn = { sessionId, number: null, startedAt: now, substantive: false }
        }
        this.pauseIds.clear()
        this._setBase('thinking')
        let action = classifySocial(extractText(message.content))
        if (!action && away) action = 'greeting'
        if (action) this._react(action, now)
        return
      }

      case 'turn/start': {
        if (this.activeSessionId === null) this._track(sessionId)
        if (this.activeSessionId !== sessionId) return
        this.turn = {
          sessionId,
          number: event.data ? event.data.turn : null,
          startedAt: now,
          substantive: false,
        }
        this.pauseIds.clear()
        this._setBase('thinking')
        return
      }

      case 'tool/call': {
        if (this.activeSessionId === null) this._track(sessionId)
        if (this.activeSessionId !== sessionId) return
        const turnNo = event.data ? event.data.turn : null
        if (!this.turn || this.turn.sessionId !== sessionId) {
          this.turn = { sessionId, number: turnNo, startedAt: now, substantive: false }
        } else if (
          (this.turn.number !== null && turnNo !== null && this.turn.number !== turnNo) ||
          this.turn.number === null
        ) {
          this.turn = {
            sessionId,
            number: turnNo,
            startedAt: this.turn.number === null ? this.turn.startedAt : now,
            substantive: this.turn.number === null ? this.turn.substantive : false,
          }
        }
        this.turn.substantive = true
        if (this.pauseIds.size === 0) this._setBase('thinking')
        return
      }

      case 'turn/end': {
        if (this.activeSessionId !== sessionId) return
        const turnNo = event.data ? event.data.turn : null
        const current = this.turn && this.turn.sessionId === sessionId ? this.turn : null
        const matching =
          current && (current.number === null || turnNo === null || current.number === turnNo)
        if (!matching) {
          // A reload during an already-running turn can leave us without a
          // current turn object. Never celebrate an outcome we did not observe.
          this.turn = null
          this.pauseIds.clear()
          this._setBase('idle')
          return
        }
        const substantive =
          current.substantive || now - current.startedAt >= this.minSubstantiveMs
        const reason = event.data && event.data.reason ? event.data.reason.kind : undefined
        this.turn = null
        this.pauseIds.clear()
        if (reason === 'completed' && substantive) {
          // The helper's "done" handler switches its base to idle before
          // playing the overlay, so only one helper command is needed.
          this._markBase('idle')
          this._send('done')
        } else {
          this._setBase('idle')
        }
        return
      }

      default:
        return
    }
  }

  handlePaused(payload) {
    const agentId = payload && payload.agent ? payload.agent.id : undefined
    if (!agentId || agentId !== this.activeSessionId || !this.turn) return
    this.pauseIds.add(payload.id ?? 'pause')
    this._setBase('idle')
  }

  handleResumed(payload) {
    const agentId = payload && payload.agent ? payload.agent.id : undefined
    if (!agentId || agentId !== this.activeSessionId) return
    this.pauseIds.delete(payload.id ?? 'pause')
    if (this.turn && this.pauseIds.size === 0) this._setBase('thinking')
  }
}
