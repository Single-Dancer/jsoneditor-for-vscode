// VS Code 1.90 embeds Chromium 122. The webview (not the Node extension host)
// has JSON.parse's source context and JSON.rawJSON since Chromium 114.
const { rawJSON } = JSON as JSON & { rawJSON(source: string): unknown }
const numberPattern = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/

// Keep a scalar, not a string or a path lookup: it must survive moving a
// node, renaming its key, undo/redo, and jsoneditor's own JSON.stringify.
export class ExactNumber extends Number {
  constructor(readonly source: string) {
    super(source)
  }

  override toString(): string {
    return this.source
  }

  toJSON(): unknown {
    return rawJSON(this.source)
  }
}

function preserveNumber(value: number, source?: string): number | ExactNumber {
  if (!source || !rawJSON) {
    throw new Error('当前环境不支持无损数字，请在 VS Code 源文件中编辑。')
  }
  return String(value) === source ? value : new ExactNumber(source)
}

export function parseJson(text: string) {
  return JSON.parse(text.replace(/^\uFEFF/, ''), (
    _key, value, context?: { source?: string }
  ) => typeof value === 'number' ? preserveNumber(value, context?.source) : value)
}

// Auto-typed tree input is not a complete JSON document. Leave non-numbers
// (including leading-zero strings) to jsoneditor's existing type inference.
export function parseTreeNumber(text: string): number | ExactNumber | undefined {
  const token = text.trim()
  return numberPattern.test(token) ? preserveNumber(Number(token), token) : undefined
}

// Re-reading an unchanged contenteditable field must not add an undo step.
export function sameLiteral(left: unknown, right: unknown): boolean {
  return left === right || (
    left instanceof ExactNumber &&
    right instanceof ExactNumber &&
    left.source === right.source
  )
}

// Diff compares values, not formatting: 10e-1 and 1.0 both normalize to 1e0.
// Never expand an exponent into a potentially unbounded number of zeroes.
function decimalKey(value: number | ExactNumber): string {
  const [, sign, whole, fraction = '', exponent = '0'] = numberPattern.exec(String(value))!
  const digits = (whole + fraction).replace(/^0+/, '')
  if (!digits) return '0'
  let end = digits.length
  while (digits[end - 1] === '0') end--
  const power = BigInt(exponent) + BigInt(digits.length - end - fraction.length)
  return sign + digits.slice(0, end) + 'e' + power
}

export function sameNumber(left: unknown, right: unknown): boolean {
  return (typeof left === 'number' || left instanceof ExactNumber) &&
    (typeof right === 'number' || right instanceof ExactNumber) &&
    (String(left) === String(right) || decimalKey(left) === decimalKey(right))
}
