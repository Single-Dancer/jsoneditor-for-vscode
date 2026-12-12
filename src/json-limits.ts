// VS Code offsets and JavaScript string lengths both use UTF-16 code units.
export const MAX_DOCUMENT_LENGTH = 2 * 1024 * 1024
export const PREVIEW_LENGTH = 16 * 1024
const MAX_NODES = 50_000
const MAX_OBJECT_FIELDS = 2_000
const MAX_DEPTH = 128
const MAX_PATH_KEY_CHARS = 8 * 1024 * 1024

type Container = {
  isArray: boolean
  fields: number
  keyChars: number
}

function stringEnd(text: string, start: number): number {
  let index = start + 1
  while (index < text.length && text[index] !== '"') {
    index += text[index] === '\\' ? 2 : 1
  }
  return index
}

/** Check the work required to build the tree without parsing or allocating it. */
export function getJsonLimit(text: string): string | undefined {
  if (text.length > MAX_DOCUMENT_LENGTH) {
    return '文档过大'
  }

  // jsoneditor creates even collapsed nodes and linearly searches siblings
  // for each object field. Arrays only need the overall node budget.
  const stack: Container[] = []
  let nodes = 0
  let expectingValue = true
  let keyChars = 0
  let totalKeyChars = 0
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0
  for (let index = start; index < text.length; index++) {
    const token = text[index]
    if (token <= ' ') {
      continue
    }

    if (token === '"') {
      const end = stringEnd(text, index)
      const parent = stack.at(-1)
      if (!expectingValue && parent) {
        if (++parent.fields > MAX_OBJECT_FIELDS) {
          return '单个对象的字段过多'
        }
        keyChars = parent.keyChars + end - index - 1
      }
      index = end
    }

    if (expectingValue && token !== ']') {
      if (++nodes > MAX_NODES) {
        return '节点过多'
      }
      // JSON pointers and Diff repeat every ancestor key for each child.
      totalKeyChars += keyChars
      if (totalKeyChars > MAX_PATH_KEY_CHARS) {
        return '节点路径过长'
      }
      expectingValue = false
    }

    if (token === '{' || token === '[') {
      if (stack.length >= MAX_DEPTH) {
        return '嵌套层级过深'
      }
      expectingValue = token === '['
      stack.push({ isArray: expectingValue, fields: 0, keyChars })
    } else if (token === '}' || token === ']') {
      stack.pop()
      expectingValue = false
    } else if (token === ':') {
      expectingValue = true
    } else if (token === ',') {
      const parent = stack.at(-1)
      expectingValue = parent?.isArray ?? false
      keyChars = parent?.keyChars ?? 0
    }
  }
  // Syntax errors are reported by JSON.parse in the Webview.
  return undefined
}
