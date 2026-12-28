import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readText = (relative) => readFileSync(path.join(ROOT, relative), 'utf8')
const readJson = (relative) => JSON.parse(readText(relative))

function pngSize(buffer) {
  assert.ok(buffer.length >= 24, 'PNG is too short')
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature')
  assert.equal(buffer.subarray(12, 16).toString('ascii'), 'IHDR', 'PNG IHDR')
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bitDepth: buffer[24],
    colorType: buffer[25],
  }
}

function assertRiffWave(buffer, label) {
  assert.ok(buffer.length > 44, `${label} is too short`)
  assert.equal(buffer.subarray(0, 4).toString('ascii'), 'RIFF', `${label} RIFF`)
  assert.equal(buffer.subarray(8, 12).toString('ascii'), 'WAVE', `${label} WAVE`)
  assert.equal(buffer.subarray(12, 16).toString('ascii'), 'fmt ', `${label} fmt chunk`)
  assert.equal(buffer.readUInt16LE(20), 1, `${label} should be PCM`)
  assert.ok(buffer.readUInt32LE(24) > 0, `${label} sample rate`)
}

test('runtime asset manifest is complete and internally consistent', () => {
  const pet = readJson('assets/pet.json')
  const clipSource = readJson('tools/clips.json')

  assert.equal(pet.version, 2)
  assert.ok(pet.character?.name && typeof pet.character.name === 'string', 'character name')
  assert.ok(Number.isInteger(pet.canvas?.width) && pet.canvas.width > 0, 'canvas width')
  assert.ok(Number.isInteger(pet.canvas?.height) && pet.canvas.height > 0, 'canvas height')
  assert.ok(Number.isInteger(pet.bubbleHeight) && pet.bubbleHeight >= 0, 'bubble height')
  assert.equal(typeof pet.showOnStart, 'boolean')
  assert.equal(typeof pet.soundEnabled, 'boolean')
  for (const key of ['trayTooltip', 'menuShow', 'menuHide', 'menuActions', 'menuSound', 'menuQuit']) {
    assert.ok(typeof pet.ui?.[key] === 'string' && pet.ui[key].length > 0, `ui.${key}`)
  }
  for (const key of ['greet', 'click']) {
    assert.ok(Array.isArray(pet.lines?.[key]) && pet.lines[key].length > 0, `lines.${key}`)
    assert.ok(pet.lines[key].every((line) => typeof line === 'string' && line.length > 0), `lines.${key} items`)
  }

  assert.deepEqual(
    pet.clips.map((clip) => clip.id),
    clipSource.map((clip) => clip.id),
  )
  assert.ok(pet.clips.length > 0, 'at least one clip')
  const clipIds = new Set(pet.clips.map((clip) => clip.id))
  assert.ok(clipIds.has(pet.base.idle), 'base.idle references a clip')
  assert.ok(clipIds.has(pet.base.thinking), 'base.thinking references a clip')
  const actionIds = pet.clips.filter((clip) => clip.group === 'action').map((clip) => clip.id)
  assert.deepEqual(pet.groups.actions, actionIds)
  assert.deepEqual(pet.groups.greeting, ['greeting'])
  assert.deepEqual(pet.groups.done, ['done'])
  assert.deepEqual(pet.groups.click, ['shy'])

  let totalFrames = 0
  for (let index = 0; index < pet.clips.length; index++) {
    const clip = pet.clips[index]
    const source = clipSource[index]
    assert.equal(clip.label, source.label, clip.id)
    assert.equal(clip.fps, source.fps, clip.id)
    assert.equal(clip.loop, source.loop, clip.id)
    assert.equal(clip.group, source.group, clip.id)
    assert.ok(Number.isInteger(clip.frames) && clip.frames > 0, `${clip.id} frame count`)
    assert.equal(pet.groups[clip.group].includes(clip.id), true, `${clip.id} group registration`)

    const frameRelative = `assets/${clip.dir}`
    const frameDir = path.join(ROOT, frameRelative)
    assert.equal(existsSync(frameDir), true, `missing frame directory ${frameRelative}`)
    const pngFiles = readdirSync(frameDir).filter((name) => name.toLowerCase().endsWith('.png')).sort()
    const expectedFiles = Array.from({ length: clip.frames }, (_, index) => `${String(index + 1).padStart(4, '0')}.png`)
    assert.deepEqual(pngFiles, expectedFiles, `${clip.id} frame files`)

    for (const name of pngFiles) {
      const relative = `${frameRelative}/${name}`
      const info = pngSize(readFileSync(path.join(frameDir, name)))
      assert.equal(info.width, pet.canvas.width, `${relative} width`)
      assert.equal(info.height, pet.canvas.height, `${relative} height`)
      assert.equal(info.bitDepth, 8, `${relative} bit depth`)
      assert.equal(info.colorType, 6, `${relative} should have an alpha channel`)
    }
    totalFrames += pngFiles.length
  }
  assert.ok(totalFrames > 0, 'at least one runtime frame')

  for (const [name, relative] of Object.entries(pet.sounds)) {
    const file = path.join(ROOT, 'assets', relative)
    assert.equal(existsSync(file), true, `missing sound ${name}`)
    assertRiffWave(readFileSync(file), name)
  }
})

test('desktop integration resources and metadata are valid', () => {
  const pkg = readJson('package.json')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.engines.dsh, '^0.4.0-rc.1')
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./icon'], './icon.png')
  assert.equal(pkg.exports['./package.json'], './package.json')
  for (const required of ['index.js', 'lib', 'helper', 'assets/pet.json', 'assets/frames', 'assets/sounds', 'cordis.patch.yml', 'locale/*.json', 'icon.png', 'README.md', 'NOTICE.md', 'LICENSE', 'image', 'tests/helper-smoke.ps1', 'tests/helper-lifecycle.ps1', 'tests/host-smoke.mjs']) {
    assert.equal(pkg.files.includes(required), true, `package files should include ${required}`)
  }
  assert.equal(pkg.files.includes('tests/artifacts'), false, 'generated test artifacts must not be published')

  const patch = readText('cordis.patch.yml')
  assert.match(patch, /id:\s*cyndi-desktop-pet/)
  assert.match(patch, /name:\s*'@local\/cyndi-desktop-pet'/)
  assert.match(patch, /enabled:\s*true/)

  for (const locale of ['zh', 'en']) {
    const meta = readJson(`locale/${locale}.json`).meta
    assert.ok(meta.title && meta.title.trim().length > 0, `${locale} title`)
    assert.ok(meta.description && meta.description.length > 30, `${locale} description`)
    assert.equal(/<[^>]+>/.test(meta.description), false, `${locale} description should be plain text`)
  }

  for (const file of ['README.md', 'NOTICE.md', 'LICENSE', 'helper/start.ps1', 'helper/PetApp.cs', 'tools/clips.json', 'tools/pet.template.json']) {
    assert.equal(existsSync(path.join(ROOT, file)), true, `missing ${file}`)
  }

  const iconPath = path.join(ROOT, 'icon.png')
  const icon = pngSize(readFileSync(iconPath))
  assert.ok(icon.width >= 128 && icon.height >= 128, 'plugin icon should be large enough')
  assert.ok(icon.width === icon.height, 'plugin icon should be square')
  assert.ok(statSync(iconPath).size <= 256 * 1024, 'plugin icon must be <= 256 KiB')

  const ico = readFileSync(path.join(ROOT, 'assets/tray.ico'))
  assert.ok(ico.length > 22)
  assert.equal(ico.readUInt16LE(0), 0, 'ICO reserved field')
  assert.equal(ico.readUInt16LE(2), 1, 'ICO type')
  assert.ok(ico.readUInt16LE(4) > 0, 'ICO should contain at least one image')
})
