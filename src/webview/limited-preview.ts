import type { WebviewMessage } from '../webview-messages'

/** Keep partial JSON outside jsoneditor so it cannot be saved as the document. */
export function renderLimitedPreview(
  container: HTMLElement,
  message: Extract<WebviewMessage, { type: 'limited' }>
): void {
  const preview = document.createElement('section')
  preview.className = 'limited-preview'
  const header = document.createElement('header')
  const fileName = document.createElement('h1')
  fileName.id = 'preview-name'
  fileName.textContent = message.fileName
  const badge = document.createElement('span')
  badge.textContent = '只读预览'
  header.append(fileName, badge)

  const description = document.createElement('p')
  description.id = 'preview-description'
  description.setAttribute('role', 'status')
  const scope = message.truncated ? '仅显示文档开头' : '已暂停树形视图'
  description.textContent = `${message.reason}，${scope}。请在 VS Code 源文件中编辑。`

  const content = document.createElement('textarea')
  content.readOnly = true
  content.spellcheck = false
  content.setAttribute('aria-labelledby', fileName.id)
  content.setAttribute('aria-describedby', description.id)
  content.value = message.text
  preview.append(header, description, content)
  container.replaceChildren(preview)
}
