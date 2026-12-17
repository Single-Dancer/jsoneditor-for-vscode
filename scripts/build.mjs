import { readFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const production = process.argv.includes('--production')

// jsoneditor 10 has no parser hook. Adapt only its unminified bundle, not
// global JSON or node_modules. If the upstream code changes, fail the build
// rather than silently falling back to lossy parsing on mode switches.
const exactNumbers = {
  name: 'jsoneditor-exact-numbers',
  setup(build) {
    build.onResolve({ filter: /^jsoneditor$/ }, () => ({
      path: fileURLToPath(import.meta.resolve('jsoneditor/dist/jsoneditor.js')),
      namespace: 'jsoneditor'
    }))
    build.onLoad({ filter: /.*/, namespace: 'jsoneditor' }, async ({ path }) => {
      let source = await readFile(path, 'utf8')
      const hooks = [
        ['return JSON.parse(jsonString);', 'return numbers.parseJson(jsonString);'],
        [
          'if (value instanceof Object) {',
          'if (value instanceof Object && !(value instanceof numbers.ExactNumber)) {'
        ],
        [
          'function parseString(str) {',
          `function parseString(str) {
            const n = numbers.parseTreeNumber(str);
            if (n !== undefined) return n;`
        ],
        ['if (value !== this.value) {', 'if (!numbers.sameLiteral(value, this.value)) {'],
        // A "__proto__" key must not make the parent inherit a number's toJSON.
        [
          'obj[child.getField()] = child.getValue();',
          `Object.defineProperty(obj, child.getField(), {
            value: child.getValue(), enumerable: true, writable: true, configurable: true
          });`
        ]
      ]
      for (const [from, to] of hooks) {
        if (source.split(from).length !== 2) {
          throw new Error('Review jsoneditor number handling: ' + from)
        }
        source = source.replace(from, to)
      }
      return {
        contents: `/*! Modified for lossless JSON numbers. */
          const numbers = require('./src/webview/json-numbers');
          ${source}`,
        resolveDir: process.cwd()
      }
    })
  }
}

await rm('dist', { recursive: true, force: true })

await Promise.all([
  esbuild.build({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    external: ['vscode'],
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: 'dist/extension.js',
    sourcemap: production ? false : 'inline',
    minify: production,
    logLevel: 'info'
  }),
  esbuild.build({
    entryPoints: ['src/webview/main.ts'],
    bundle: true,
    platform: 'browser',
    plugins: [exactNumbers],
    format: 'iife',
    target: 'es2022',
    outfile: 'dist/webview.js',
    sourcemap: production ? false : 'inline',
    minify: production,
    loader: {
      '.svg': 'file',
      '.woff': 'file',
      '.woff2': 'file',
      '.ttf': 'file'
    },
    logOverride: {
      'invalid-source-mappings': 'silent'
    },
    logLevel: 'info'
  })
])
