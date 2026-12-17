const assert = require('node:assert/strict')
const { test } = require('node:test')
const { compileFunction, createContext } = require('node:vm')
const { buildSync } = require('esbuild')

// Run with Node 22+ for the same JSON APIs as the VS Code webview.
const bundle = buildSync({
  entryPoints: ['src/webview/json-numbers.ts'],
  bundle: true,
  platform: 'node',
  write: false
}).outputFiles[0].text

function load(globals) {
  const mod = { exports: {} }
  const options = globals ? { parsingContext: createContext(globals) } : {}
  compileFunction(bundle, ['module'], options)(mod)
  return mod.exports
}

const { parseJson, parseTreeNumber, sameLiteral, sameNumber } = load()

test('editing an unrelated property preserves numeric tokens, strings and nested IDs', () => {
  const input = '{"label":"before","ids":[9007199254740992,9007199254740993,' +
    '-9223372036854775809,18446744073709551615,"9007199254740993"],' +
    '"a/b":{"~":1.234567890123456789,"__proto__":9007199254740993},"n":[1e400,1e-400,1.20,-0]}'
  const data = parseJson('\uFEFF' + input)
  data.label = 'after'
  assert.equal(JSON.stringify(data), input.replace('before', 'after'))
  assert.equal(String(data.ids[1]), '9007199254740993')
  assert.equal(typeof data.ids[4], 'string')
})

test('tree input, reordering and renaming do not rely on old paths or placeholders', () => {
  const doc = parseJson('{"id":9007199254740993,"name":"9007199254740993"}')
  const edited = [parseTreeNumber('-9223372036854775809'), { next: doc.id }, doc.name]
  assert.equal(JSON.stringify(edited), '[-9223372036854775809,{"next":9007199254740993},"9007199254740993"]')
  assert.ok(sameLiteral(doc.id, parseTreeNumber('9007199254740993')))
  assert.ok(sameLiteral(doc.id, parseTreeNumber(' 9007199254740993 ')))
  assert.ok(!sameLiteral(doc.id, doc.name))
  assert.ok(!sameLiteral(doc.id, parseTreeNumber('9007199254740995')))
  for (const value of ['', '001', '0xF', '1e', 'true', 'null', 'id123']) {
    assert.equal(parseTreeNumber(value), undefined)
  }
})

test('Diff distinguishes adjacent integers and numeric strings, not equivalent spellings', () => {
  for (const [a, b, expected] of [
    ['9007199254740992', '9007199254740993', false],
    ['9007199254740993', '"9007199254740993"', false],
    ['-9223372036854775808', '-9223372036854775809', false],
    ['9007199254740993', '9.007199254740993e15', true],
    ['9007199254740993.0', '9007199254740993', true],
    ['9.007199254740992e15', '9.007199254740993e15', false],
    ['1e400', '2e400', false],
    ['1e-400', '0', false],
    ['-0', '0', true],
    ['0.0100', '1e-2', true],
    ['1.0', '{"source":"1.0"}', false]
  ]) {
    assert.equal(sameNumber(parseJson(a), parseJson(b)), expected, a + ' vs ' + b)
  }
})

test('invalid JSON and missing lossless APIs fail instead of emitting rounded values', () => {
  assert.throws(() => parseJson('{"id":01}'), SyntaxError)
  const noSource = { rawJSON: JSON.rawJSON, parse: (text, fn) =>
    JSON.parse(text, (key, value) => fn(key, value)) }
  for (const implementation of [noSource, { parse: JSON.parse }]) {
    assert.throws(() => load({ JSON: implementation }).parseJson('9007199254740993'), /无损数字/)
  }
})
