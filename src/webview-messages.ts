/** Messages from the extension. Only a complete document may enter the editor. */
export type WebviewMessage =
  | { type: 'render'; uri: string; fileName: string; text: string }
  | {
      type: 'limited'
      uri: string
      fileName: string
      text: string
      reason: string
      truncated: boolean
    }
  | { type: 'empty'; message: string }
  | { type: 'saved' }
