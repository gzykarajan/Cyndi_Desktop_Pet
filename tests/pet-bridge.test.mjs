import test from 'node:test'
import assert from 'node:assert/strict'

import {
  PetBridge,
  classifySocial,
  extractText,
  isPureGreeting,
} from '../lib/pet-bridge.js'

function userEvent(text, sourceKind = 'user') {
  return {
    type: 'user/message',
    data: {
      id: 'm1',
      role: 'user',
      source: { kind: sourceKind },
      content: [{ type: 'text', text }],
    },
  }
}

const turnStart = (turn) => ({ type: 'turn/start', data: { turn } })
const toolCall = (turn) => ({ type: 'tool/call', data: { turn, step: 1, name: 'pwsh' } })
const turnEnd = (turn, kind = 'completed') => ({
  type: 'turn/end',
  data: { turn, reason: { kind } },
})

const mainSession = (id = 's1') => ({ id, header: {} })
const subagentSession = { id: 'child', header: { origin: 'subagent' } }
const sideSession = { id: 'side', header: { origin: 'side' } }

function makeBridge(options = {}) {
  let now = 1_000_000
  const commands = []
  const bridge = new PetBridge({
    send: (command) => commands.push(command),
    now: () => now,
    ...options,
  })
  return {
    bridge,
    commands,
    advance(ms) {
      now += ms
    },
  }
}

test('extractText joins only text content blocks', () => {
  assert.equal(
    extractText([
      { type: 'text', text: 'hello ' },
      { type: 'image', attachment: {} },
      { type: 'text', text: 'world' },
    ]),
    'hello world',
  )
  assert.equal(extractText('plain'), 'plain')
  assert.equal(extractText(null), '')
})

test('pure greetings are anchored and do not swallow task requests', () => {
  for (const text of ['你好', '您好！', '早上好呀', 'Cyndi，晚上好！', '在吗', 'hello', '晚安', '我回来了。']) {
    assert.equal(isPureGreeting(text), true, text)
    assert.equal(classifySocial(text), 'greeting', text)
  }
  for (const text of ['你好，帮我修一下这个 bug', '早上好，可以开始开发吗', 'Cyndi', '在吗？有个问题']) {
    assert.equal(isPureGreeting(text), false, text)
    assert.equal(classifySocial(text), null, text)
  }
})

test('explicit pet commands map to one action', () => {
  const cases = {
    '给我比个心！': 'heart',
    'Cyndi，比心': 'heart',
    '摸摸头': 'shy',
    '害羞': 'shy',
    '可爱捏': 'shy',
    '加油！': 'cheer',
    '给我打气': 'cheer',
    '笑一个': 'happy',
    '请给我打个招呼': 'greeting',
    '帮我比个心': 'heart',
  }
  for (const [text, action] of Object.entries(cases)) {
    assert.equal(classifySocial(text), action, text)
  }
})

test('social phrases are classified conservatively', () => {
  const cases = {
    '太好了，谢谢你': 'happy',
    '辛苦啦，今天也辛苦了': 'happy',
    '哈哈哈': 'happy',
    '今天真开心': 'happy',
    '你好可爱': 'shy',
    '真乖，摸摸头': 'shy',
    '爱你，贴贴': 'heart',
    '最喜欢你了': 'heart',
    '我爱王心凌': 'heart',
    '我爱心凌姐': 'heart',
    '我爱Cyndi': 'heart',
    '我爱cyndi！': 'heart',
    '爱教主': 'heart',
    '好甜': 'shy',
    '唱得真好': 'shy',
    '为你鼓掌': 'shy',
    '好难啊，这个 bug 又报错了': 'cheer',
    '好累，不想写代码': 'cheer',
    '怎么办呀，压力好大': 'cheer',
    '爱你，谢谢你': 'heart',
  }
  for (const [text, action] of Object.entries(cases)) {
    assert.equal(classifySocial(text), action, text)
  }
})

test('affection phrases emit the heart action command', () => {
  for (const text of ['我爱王心凌', '我爱心凌姐', '我爱Cyndi']) {
    const { bridge, commands } = makeBridge()
    bridge.handleSessionEvent(mainSession(), userEvent(text))
    assert.deepEqual(commands, ['base thinking', 'action heart'], text)
  }
})

test('new praise and affection phrases emit their actions', () => {
  const cases = {
    '爱教主': 'heart',
    '好甜': 'shy',
    '唱得真好': 'shy',
    '为你鼓掌': 'shy',
  }
  for (const [text, action] of Object.entries(cases)) {
    const { bridge, commands } = makeBridge()
    bridge.handleSessionEvent(mainSession(), userEvent(text))
    assert.deepEqual(commands, ['base thinking', `action ${action}`], text)
  }
})

test('development discussion and work requests do not trigger social actions', () => {
  const texts = [
    '开心场景的素材再调整一下',
    '比心这个动作有点慢',
    '害羞场景有点暗',
    '打气这个动作要改一下',
    '帮我看看这个动画',
    '谢谢你，帮我改一下这个 bug',
    '太棒了，能帮我修复这个问题吗',
    '请检查一下表情帧',
    '这个项目的 README 要更新',
    '我爱王心凌，帮我改一下这个 bug',
    '爱教主，帮我改一下这个 bug',
    '好甜，帮我调整一下这个颜色',
    '唱得真好，帮我剪一下这段音频',
    '为你鼓掌，帮我改一下这份文案',
  ]
  for (const text of texts) assert.equal(classifySocial(text), null, text)
})

test('task turn with tool calls moves thinking -> done', () => {
  const { bridge, commands } = makeBridge()
  const s = mainSession()
  bridge.handleSessionEvent(s, userEvent('帮我修复这个 bug'))
  bridge.handleSessionEvent(s, turnStart(1))
  bridge.handleSessionEvent(s, toolCall(1))
  bridge.handleSessionEvent(s, turnEnd(1, 'completed'))

  assert.deepEqual(commands, ['base thinking', 'done'])
  assert.equal(bridge.base, 'idle')
})

test('quick chat turn and failed/aborted turns do not celebrate', () => {
  for (const kind of ['completed', 'error', 'aborted', 'blocked', 'interrupted', 'max-tokens', 'forked']) {
    const { bridge, commands } = makeBridge()
    const s = mainSession()
    bridge.handleSessionEvent(s, userEvent('请解释这个概念'))
    bridge.handleSessionEvent(s, turnStart(1))
    if (kind !== 'completed') bridge.handleSessionEvent(s, toolCall(1))
    bridge.handleSessionEvent(s, turnEnd(1, kind))
    assert.deepEqual(commands, ['base thinking', 'base idle'], kind)
  }
})

test('a long completed turn counts as substantive even without a tool call', () => {
  const { bridge, commands, advance } = makeBridge()
  const s = mainSession()
  bridge.handleSessionEvent(s, userEvent('请解释这个概念'))
  bridge.handleSessionEvent(s, turnStart(1))
  advance(21_000)
  bridge.handleSessionEvent(s, turnEnd(1, 'completed'))
  assert.deepEqual(commands, ['base thinking', 'done'])
})

test('subagent and side sessions are ignored', () => {
  const { bridge, commands } = makeBridge()
  for (const s of [subagentSession, sideSession]) {
    bridge.handleSessionEvent(s, userEvent('太好了'))
    bridge.handleSessionEvent(s, turnStart(1))
    bridge.handleSessionEvent(s, toolCall(1))
    bridge.handleSessionEvent(s, turnEnd(1, 'completed'))
  }
  assert.deepEqual(commands, [])
  assert.equal(bridge.activeSessionId, null)
})

test('non-human user-role messages never trigger or switch the tracked session', () => {
  const { bridge, commands } = makeBridge()
  bridge.handleSessionEvent(mainSession(), userEvent('太好了', 'system-prompt'))
  bridge.handleSessionEvent(mainSession(), userEvent('太好了', 'some-plugin-context'))
  assert.deepEqual(commands, [])
  assert.equal(bridge.activeSessionId, null)
})

test('the last human-message session is followed; other top-level sessions do not interfere', () => {
  const { bridge, commands } = makeBridge()
  const a = mainSession('a')
  const b = mainSession('b')
  bridge.handleSessionEvent(a, userEvent('请帮我修复这个 bug'))
  bridge.handleSessionEvent(b, turnStart(8))
  bridge.handleSessionEvent(b, toolCall(8))
  bridge.handleSessionEvent(b, turnEnd(8, 'completed'))
  assert.deepEqual(commands, ['base thinking'])

  bridge.handleSessionEvent(b, userEvent('请检查这段代码'))
  assert.equal(bridge.activeSessionId, 'b')
  bridge.handleSessionEvent(a, turnEnd(1, 'completed'))
  bridge.handleSessionEvent(b, toolCall(9))
  bridge.handleSessionEvent(b, turnEnd(9, 'completed'))
  assert.deepEqual(commands, ['base thinking', 'done'])
})

test('pause waits quiet the pet and resume restores thinking', () => {
  const { bridge, commands } = makeBridge()
  const s = mainSession('s1')
  const agent = { id: 's1' }
  bridge.handleSessionEvent(s, userEvent('请帮我分析这个项目'))
  bridge.handleSessionEvent(s, turnStart(1))
  bridge.handleSessionEvent(s, toolCall(1))
  bridge.handlePaused({ agent, id: 'p1' })
  bridge.handlePaused({ agent, id: 'p2' })
  bridge.handleResumed({ agent, id: 'p1' })
  bridge.handleResumed({ agent, id: 'p2' })
  bridge.handleSessionEvent(s, turnEnd(1, 'completed'))
  assert.deepEqual(commands, ['base thinking', 'base idle', 'base thinking', 'done'])
})

test('greeting is suppressed for a short time after helper startup', () => {
  const { bridge, commands, advance } = makeBridge()
  const s = mainSession()
  bridge.handleSessionEvent(s, userEvent('你好'))
  assert.deepEqual(commands, ['base thinking'])
  advance(121_000)
  bridge.handleSessionEvent(s, userEvent('你好'))
  assert.deepEqual(commands, ['base thinking', 'action greeting'])
})

test('a non-social message after a long absence gets one away greeting', () => {
  const { bridge, commands, advance } = makeBridge()
  const s = mainSession()
  advance(31 * 60 * 1000)
  bridge.handleSessionEvent(s, userEvent('帮我看看这个项目'))
  assert.deepEqual(commands, ['base thinking', 'action greeting'])
})

test('social reaction cooldown suppresses repeats and allows them later', () => {
  const { bridge, commands, advance } = makeBridge({ cooldowns: { happy: 1000 } })
  const s = mainSession()
  bridge.handleSessionEvent(s, userEvent('太好了'))
  bridge.handleSessionEvent(s, userEvent('太棒了'))
  advance(1001)
  bridge.handleSessionEvent(s, userEvent('好耶'))
  assert.deepEqual(commands, ['base thinking', 'action happy', 'action happy'])
})

test('reload mid-turn catches up from a tool call and still finishes', () => {
  const { bridge, commands } = makeBridge()
  const s = mainSession()
  bridge.handleSessionEvent(s, toolCall(4))
  bridge.handleSessionEvent(s, turnEnd(4, 'completed'))
  assert.deepEqual(commands, ['base thinking', 'done'])
})

test('turn end without a tracked turn never celebrates', () => {
  const { bridge, commands } = makeBridge()
  bridge.handleSessionEvent(mainSession('x'), turnEnd(2, 'completed'))
  assert.deepEqual(commands, [])
})

test('pause events outside the active turn or from other agents are ignored', () => {
  const { bridge, commands } = makeBridge()
  const s = mainSession('s1')
  bridge.handlePaused({ agent: { id: 's1' }, id: 'before-turn' })
  assert.deepEqual(commands, [])

  bridge.handleSessionEvent(s, userEvent('请帮我分析这个项目'))
  bridge.handleSessionEvent(s, turnStart(1))
  bridge.handlePaused({ agent: { id: 'other' }, id: 'other-agent' })
  assert.equal(bridge.base, 'thinking')
  bridge.handleResumed({ agent: { id: 'other' }, id: 'other-agent' })
  assert.equal(bridge.base, 'thinking')
  assert.deepEqual(commands, ['base thinking'])
})

test('a missing turn-end reason goes back to idle without celebrating', () => {
  const { bridge, commands } = makeBridge()
  const s = mainSession()
  bridge.handleSessionEvent(s, userEvent('请帮我分析这个项目'))
  bridge.handleSessionEvent(s, turnStart(1))
  bridge.handleSessionEvent(s, toolCall(1))
  bridge.handleSessionEvent(s, { type: 'turn/end', data: { turn: 1 } })
  assert.deepEqual(commands, ['base thinking', 'base idle'])
})

test('an away greeting is only added once per absence', () => {
  const { bridge, commands, advance } = makeBridge()
  const s = mainSession()
  advance(31 * 60 * 1000)
  bridge.handleSessionEvent(s, userEvent('帮我看看这个项目'))
  bridge.handleSessionEvent(s, userEvent('再检查一下这个文件'))
  assert.deepEqual(commands, ['base thinking', 'action greeting'])
})

test('cooldown allows a reaction exactly at its boundary', () => {
  const { bridge, commands, advance } = makeBridge({ cooldowns: { happy: 1000 } })
  const s = mainSession()
  bridge.handleSessionEvent(s, userEvent('太好了'))
  advance(999)
  bridge.handleSessionEvent(s, userEvent('太好了'))
  advance(1)
  bridge.handleSessionEvent(s, userEvent('太好了'))
  assert.deepEqual(commands, ['base thinking', 'action happy', 'action happy'])
})

test('a tool call after a human message without turn/start still completes', () => {
  const { bridge, commands } = makeBridge()
  const s = mainSession()
  bridge.handleSessionEvent(s, userEvent('请帮我检查这个项目'))
  bridge.handleSessionEvent(s, toolCall(7))
  bridge.handleSessionEvent(s, turnEnd(7, 'completed'))
  assert.deepEqual(commands, ['base thinking', 'done'])
  assert.equal(bridge.base, 'idle')
})
