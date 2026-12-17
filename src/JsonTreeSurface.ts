import * as path from 'node:path'
import * as vscode from 'vscode'
import { parse as parseSourceMap, type Pointers } from 'json-source-map'
import { getJsonLimit, MAX_DOCUMENT_LENGTH, PREVIEW_LENGTH } from './json-limits'
import type { WebviewMessage } from './webview-messages'

type IncomingMessage =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'change'; uri: string; text: string }
  | { type: 'save'; uri: string; text?: string }
  | {
      type: 'reveal'
      uri: string
      path: Array<string | number>
    }

/**
 * One webview (editor panel or Activity Bar view) connected to one document.
 * The document is the source of truth; changes from the webview are applied
 * with a WorkspaceEdit so VS Code's dirty state and save flow keep working.
 */
export class JsonTreeSurface {
  private currentUri: string | undefined
  private emptyMessage = '请先打开一个 JSON 文件。'
  private ready = false
  private lastVersion: number | undefined
  private lastSentText: string | undefined
  private postTimer: ReturnType<typeof setTimeout> | undefined
  private sourceMap:
    | {
        uri: string
        version: number
        bomOffset: number
        pointers: Pointers
      }
    | undefined
  private readonly pendingEdits = new Map<string, Promise<vscode.TextDocument | undefined>>()
  private disposed = false

  constructor(private readonly webview: vscode.Webview) {}

  showDocument(document: vscode.TextDocument): void {
    const uri = document.uri.toString()
    if (uri !== this.currentUri) {
      this.resetDocument()
      this.currentUri = uri
    }
    this.emptyMessage = '请先打开一个 JSON 文件。'
    this.postDocument(document)
  }

  showEmpty(message: string): void {
    this.resetDocument()
    this.emptyMessage = message
    if (this.ready) {
      void this.post({ type: 'empty', message })
    }
  }

  syncFromDocument(document: vscode.TextDocument): void {
    if (this.disposed || document.uri.toString() !== this.currentUri) {
      return
    }

    if (document.version === this.lastVersion || !this.ready) {
      return
    }

    this.sourceMap = undefined
    if (this.postTimer) {
      clearTimeout(this.postTimer)
    }

    this.postTimer = setTimeout(() => {
      this.postTimer = undefined
      if (!this.disposed && document.uri.toString() === this.currentUri) {
        this.postDocument(document)
      }
    }, 80)
  }

  documentClosed(uri: vscode.Uri): void {
    if (uri.toString() === this.currentUri) {
      this.showEmpty('文件已关闭，请重新打开一个 JSON 文件。')
    }
  }

  handleMessage(message: unknown): void {
    if (this.disposed || !message || typeof message !== 'object') {
      return
    }

    const data = message as Partial<IncomingMessage>
    switch (data.type) {
      case 'ready':
        this.ready = true
        this.postCurrentDocument()
        break
      case 'refresh':
        this.postCurrentDocument()
        break
      case 'change':
        if (typeof data.text === 'string' && typeof data.uri === 'string') {
          void this.queueEdit(data.uri, data.text)
        }
        break
      case 'save':
        if (typeof data.uri === 'string') {
          void this.applyAndSave(
            data.uri,
            typeof data.text === 'string' ? data.text : undefined
          )
        }
        break
      case 'reveal':
        if (typeof data.uri === 'string' && Array.isArray(data.path)) {
          void this.revealPath(data.uri, data.path)
        }
        break
    }
  }

  dispose(): void {
    this.disposed = true
    this.resetDocument()
  }

  private resetDocument(): void {
    this.currentUri = undefined
    this.lastSentText = undefined
    this.lastVersion = undefined
    this.sourceMap = undefined
    if (this.postTimer) {
      clearTimeout(this.postTimer)
      this.postTimer = undefined
    }
  }

  private postCurrentDocument(): void {
    const document = this.findDocument()
    if (document) {
      this.postDocument(document, true)
    } else {
      void this.post({ type: 'empty', message: this.emptyMessage })
    }
  }

  private postDocument(document: vscode.TextDocument, force = false): void {
    if (
      !this.ready || this.disposed ||
      (!force && this.lastVersion === document.version)
    ) {
      return
    }

    const uri = document.uri.toString()
    const fileName = getFileName(document)
    const length = documentLength(document)
    const oversized = length > MAX_DOCUMENT_LENGTH
    const text = oversized
      ? document.getText(new vscode.Range(
          document.positionAt(0),
          document.positionAt(PREVIEW_LENGTH)
        ))
      : document.getText()
    const reason = oversized ? '文档过大' : getJsonLimit(text)
    this.lastVersion = document.version

    if (reason) {
      this.lastSentText = undefined
      this.sourceMap = undefined
      void this.post({
        type: 'limited',
        uri,
        fileName,
        reason,
        text: text.slice(0, PREVIEW_LENGTH).replace(/[\uD800-\uDBFF]$/, ''),
        truncated: length > PREVIEW_LENGTH
      })
      return
    }

    if (!force && text === this.lastSentText) {
      return
    }
    this.lastSentText = text
    void this.post({ type: 'render', uri, text, fileName })
  }

  private findDocument(
    uri: string | undefined = this.currentUri
  ): vscode.TextDocument | undefined {
    if (!uri) {
      return undefined
    }

    return vscode.workspace.textDocuments.find(
      (document) => document.uri.toString() === uri
    )
  }

  // The webview can flush a debounced change immediately before Cmd+S.
  // Don't let save() race the WorkspaceEdit or persist a rejected change.
  private async queueEdit(uri: string, text: string): Promise<void> {
    const prior = this.pendingEdits.get(uri)
    const edit = prior
      ? prior.then(document => document && this.applyText(uri, text))
      : this.applyText(uri, text)
    this.pendingEdits.set(uri, edit)
    try {
      await edit
    } finally {
      if (this.pendingEdits.get(uri) === edit) {
        this.pendingEdits.delete(uri)
      }
    }
  }

  private async applyText(
    uri: string,
    text: string
  ): Promise<vscode.TextDocument | undefined> {
    const document = this.findDocument(uri)
    if (!document) {
      void vscode.window.showWarningMessage(
        '文件已关闭，无法应用这次修改。'
      )
      return undefined
    }

    const length = documentLength(document)
    const isCurrentDocument = uri === this.currentUri
    // A pending edit can arrive after an external change, before the debounce
    // timer has switched the Webview to the read-only preview.
    const needsCheck = !isCurrentDocument || this.lastVersion !== document.version
    if (
      length > MAX_DOCUMENT_LENGTH ||
      (isCurrentDocument && this.lastSentText === undefined) ||
      (needsCheck && getJsonLimit(document.getText()))
    ) {
      void vscode.window.showWarningMessage('只读预览无法写回，请在源文件中编辑。')
      return undefined
    }

    if (length === text.length && document.getText() === text) {
      if (isCurrentDocument) {
        this.lastSentText = text
      }
      return document
    }

    // Set this before applying: the document change event fires while the edit
    // is being applied, and we do not want to echo it back into this webview.
    if (isCurrentDocument) {
      this.lastVersion = undefined
      this.lastSentText = text
    }

    const edit = new vscode.WorkspaceEdit()
    edit.replace(
      document.uri,
      new vscode.Range(
        document.positionAt(0),
        document.positionAt(length)
      ),
      text
    )

    if (!(await vscode.workspace.applyEdit(edit))) {
      if (uri === this.currentUri) {
        this.postDocument(document, true)
      }
      void vscode.window.showWarningMessage(
        `无法修改文件“${getFileName(document)}”，它可能是只读的。`
      )
      return undefined
    }

    return document
  }

  private async revealPath(
    uri: string,
    path: Array<string | number>
  ): Promise<void> {
    const document = this.findDocument(uri)
    if (
      !document || uri !== this.currentUri ||
      this.lastVersion !== document.version ||
      this.lastSentText === undefined
    ) {
      return
    }

    let sourceMap = this.sourceMap
    if (
      !sourceMap ||
      sourceMap.uri !== uri ||
      sourceMap.version !== document.version
    ) {
      const raw = this.lastSentText
      const bomOffset = raw.charCodeAt(0) === 0xfeff ? 1 : 0

      try {
        const parsed = parseSourceMap(
          bomOffset ? raw.slice(bomOffset) : raw
        )
        sourceMap = {
          uri,
          version: document.version,
          bomOffset,
          pointers: parsed.pointers
        }
        this.sourceMap = sourceMap
      } catch {
        return
      }
    }

    const pointer =
      sourceMap.pointers[toJsonPointer(path)]
    if (!pointer) {
      return
    }

    const offset = (pointer.key ?? pointer.value).pos + sourceMap.bomOffset
    const position = document.positionAt(offset)
    const line = document.lineAt(position.line)
    const selection = new vscode.Selection(line.range.start, line.range.end)

    const editor = await vscode.window.showTextDocument(document, {
      preview: false,
      preserveFocus: true,
      selection
    })
    editor.revealRange(
      line.range,
      vscode.TextEditorRevealType.InCenterIfOutsideViewport
    )
  }

  private async applyAndSave(
    uri: string,
    text: string | undefined
  ): Promise<void> {
    const pending = this.pendingEdits.get(uri)
    if (pending && !(await pending)) {
      return
    }

    const document = text === undefined
      ? this.findDocument(uri)
      : await this.applyText(uri, text)
    if (!document) {
      return
    }

    if (!(await document.save())) {
      void vscode.window.showWarningMessage(
        `保存文件“${getFileName(document)}”失败。`
      )
      return
    }

    void this.post({ type: 'saved' })
  }

  private post(message: WebviewMessage): Thenable<boolean> {
    return this.webview.postMessage(message)
  }
}

function documentLength(document: vscode.TextDocument): number {
  // offsetAt clamps a position beyond the last line to the document end.
  return document.offsetAt(new vscode.Position(document.lineCount, 0))
}

export function isJsonDocument(document: vscode.TextDocument): boolean {
  return (
    document.languageId === 'json' ||
    path.extname(document.uri.path).toLowerCase() === '.json'
  )
}

export function getFileName(document: vscode.TextDocument): string {
  return path.basename(document.fileName || document.uri.path) || 'Untitled'
}

function toJsonPointer(path: Array<string | number>): string {
  return path
    .map(
      (segment) =>
        `/${String(segment).replace(/~/g, '~0').replace(/\//g, '~1')}`
    )
    .join('')
}
