const assert = require('node:assert/strict')
const { test } = require('node:test')
const { compileFunction } = require('node:vm')
const { buildSync } = require('esbuild')

// Exercise the extension's actual message handlers without starting VS Code.
const bundle = buildSync({
  entryPoints: ['src/JsonTreeSurface.ts'],
  bundle: true,
  platform: 'node',
  external: ['vscode'],
  write: false
}).outputFiles[0].text
const load = compileFunction(bundle, ['module', 'require'])

function setup(text, applyEdit = async () => true) {
  const messages = []
  const reads = []
  const edits = []
  let saves = 0
  const uri = 'file:///sample.json'
  const document = {
    uri: { path: '/sample.json', toString: () => uri },
    async save() {
      saves++
      return true
    },
    version: 1,
    lineCount: 1,
    positionAt: offset => ({ line: 0, character: Math.min(offset, text.length) }),
    offsetAt: position => position.line > 0 ? text.length : position.character,
    lineAt: () => ({
      range: { start: document.positionAt(0), end: document.positionAt(text.length) }
    }),
    getText(range) {
      reads.push(range ? range.end.character - range.start.character : text.length)
      return range ? text.slice(range.start.character, range.end.character) : text
    }
  }
  const vscode = {
    Position: class {
      constructor(line, character) {
        this.line = line
        this.character = character
      }
    },
    Range: class {
      constructor(start, end) {
        this.start = start
        this.end = end
      }
    },
    Selection: class {},
    WorkspaceEdit: class { replace(uri, range, text) { edits.push(text) } },
    TextEditorRevealType: {},
    workspace: { textDocuments: [document], applyEdit },
    window: {
      showTextDocument: async () => ({ revealRange() {} }),
      showWarningMessage() {}
    }
  }
  const extension = { exports: {} }
  load(extension, name => name === 'vscode' ? vscode : require(name))
  const surface = new extension.exports.JsonTreeSurface({
    postMessage(message) {
      messages.push(message)
      return Promise.resolve(true)
    }
  })
  surface.showDocument(document)
  surface.handleMessage({ type: 'ready' })
  function change(next) {
    text = next
    document.version++
    surface.syncFromDocument(document)
  }
  return { surface, document, messages, reads, change, uri, edits, saves: () => saves }
}

test('open and ready send one text payload, including escapes and BOM', () => {
  const text = '\uFEFF' + JSON.stringify({ value: '"\\' + '[{,:}]'.repeat(10000) })
  const { messages, reads } = setup(text)
  assert.deepEqual(reads, [text.length])
  assert.equal(messages.length, 1)
  assert.equal(messages[0].type, 'render')
  assert.equal(messages[0].text, text)
  assert.ok(!('json' in messages[0]))
})

test('a large single line is range-read, never parsed or indexed', () => {
  const text = '["' + 'x'.repeat(5_000_000) + '"]'
  const { messages, reads, surface, uri } = setup(text)
  surface.handleMessage({ type: 'reveal', uri, path: [0] })
  assert.equal(messages[0].type, 'limited')
  assert.equal(messages[0].text, text.slice(0, 16_384))
  assert.deepEqual(reads, [16_384])
})

test('the size limit includes both ends and preview never splits an emoji', () => {
  const maximum = 2 * 1024 * 1024
  const atLimit = '"' + 'x'.repeat(maximum - 2) + '"'
  assert.equal(setup(atLimit).messages[0].type, 'render')
  const prefix = '"' + 'x'.repeat(16_382)
  const text = prefix + '😀' + 'x'.repeat(maximum - prefix.length - 2) + '"'
  const [preview] = setup(text).messages
  assert.equal(preview.type, 'limited')
  assert.equal(preview.text, prefix)
  assert.equal(preview.truncated, true)
})

test('dense arrays, wide objects and deep nesting have independent limits', () => {
  const array = length => '[' + '0,'.repeat(length - 1) + '0]'
  const object = width => JSON.stringify(Object.fromEntries(
    Array.from({ length: width }, (_, index) => ['key' + index, index])
  ))
  const nested = depth => '['.repeat(depth) + '0' + ']'.repeat(depth)
  for (const [generate, maximum] of [[array, 49_999], [object, 2000], [nested, 128]]) {
    assert.equal(setup(generate(maximum)).messages[0].type, 'render')
    const [preview] = setup(generate(maximum + 1)).messages
    assert.equal(preview.type, 'limited')
    assert.ok(preview.text.length <= 16_384)
  }
})

test('long ancestor keys are counted for each descendant, not for sibling values', () => {
  const key = 'a'.repeat(32_768)
  const items = Array(1000).fill(0)
  const nested = JSON.stringify({ [key]: items })
  const siblings = JSON.stringify({ [key]: 1, items, value: key })
  assert.equal(setup(nested).messages[0].type, 'limited')
  assert.equal(setup(siblings).messages[0].type, 'render')
})

test('a late change or save cannot overwrite a preview, even before debounce', async () => {
  const { surface, uri, edits, saves, change } = setup('[1]')
  change('[' + '1,'.repeat(60_000) + '0]')
  surface.handleMessage({ type: 'change', uri, text: '[2]' })
  surface.handleMessage({ type: 'refresh' })
  surface.handleMessage({ type: 'save', uri, text: '[3]' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(edits, [])
  assert.equal(saves(), 0)
  surface.handleMessage({ type: 'save', uri })
  assert.equal(saves(), 1)
  surface.dispose()
})

test('document changes invalidate the index and recover from limited mode', async () => {
  const { surface, document, messages, reads, change, uri } = setup('[1]')
  surface.handleMessage({ type: 'reveal', uri, path: [0] })
  assert.ok(surface.sourceMap)
  reads.length = 0
  change('[2]')
  change('[' + '0,'.repeat(100000) + '0]')
  surface.handleMessage({ type: 'reveal', uri, path: [0] })
  assert.deepEqual(reads, [])
  assert.equal(surface.sourceMap, undefined)
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(messages.at(-1).type, 'limited')
  change('[3]')
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(messages.at(-1).type, 'render')
  surface.handleMessage({ type: 'reveal', uri, path: [0] })
  assert.ok(surface.sourceMap)
  surface.documentClosed(document.uri)
  assert.equal(surface.sourceMap, undefined)
  assert.equal(surface.lastSentText, undefined)
  assert.equal(messages.at(-1).type, 'empty')
})

test('Cmd+S waits for a flushed tree edit and never saves a failed one', async () => {
  for (const success of [true, false]) {
    let finish
    const applied = new Promise(resolve => { finish = resolve })
    const initial = '{"id":9007199254740993,"label":"before"}'
    const { surface, uri, edits, saves, messages } = setup(initial, () => applied)
    const text = initial.replace('before', 'after')
    surface.handleMessage({ type: 'change', uri, text })
    surface.handleMessage({ type: 'save', uri })
    assert.deepEqual(edits, [text])
    assert.equal(saves(), 0)
    finish(success)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(saves(), success ? 1 : 0)
    assert.equal(messages.at(-1).type, success ? 'saved' : 'render')
    surface.dispose()
  }
})
