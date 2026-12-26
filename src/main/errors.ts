/**
 * Errors the main process raises on purpose. The IPC layer turns each into a typed
 * failure the UI can act on (`IpcError` in src/shared/ipc.ts); anything else is an
 * internal error.
 */

import type { MissingMention } from '../shared/mandatory-mentions'

export type AppErrorCode = 'NOT_FOUND' | 'CONFLICT' | 'NO_COMPANY' | 'MISSING_MENTIONS'

export class AppError extends Error {
  readonly code: AppErrorCode

  constructor(code: AppErrorCode, message: string) {
    super(message)
    this.name = 'AppError'
    this.code = code
  }
}

/** `issueInvoice` refused: the draft lacks Article 18 mentions, all listed at once. */
export class MissingMentionsError extends AppError {
  readonly mentions: MissingMention[]

  constructor(mentions: MissingMention[]) {
    super('MISSING_MENTIONS', `the draft is missing ${mentions.length} mandatory mention(s)`)
    this.name = 'MissingMentionsError'
    this.mentions = mentions
  }
}
