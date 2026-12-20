import type { Channel, ChannelInput, ChannelOutput, IpcError, IpcIssue } from '@shared/ipc'
import type { MissingMention } from '@shared/mandatory-mentions'

/** A failed IPC call, carrying the typed error of the main process. */
export class ApiError extends Error {
  readonly code: IpcError['code']
  readonly issues: IpcIssue[]
  readonly mentions: MissingMention[]

  constructor(error: IpcError) {
    super(error.message)
    this.name = 'ApiError'
    this.code = error.code
    this.issues = error.issues ?? []
    this.mentions = error.mentions ?? []
  }
}

/**
 * Call a channel of the contract and return its data, or throw `ApiError`. The only
 * way screens talk to the main process (RULES.md: typed preload API).
 */
export async function call<C extends Channel>(
  channel: C,
  ...args: ChannelInput<C> extends void ? [] : [ChannelInput<C>]
): Promise<ChannelOutput<C>> {
  const invoke = window.api[channel] as (...input: unknown[]) => Promise<
    { ok: true; data: ChannelOutput<C> } | { ok: false; error: IpcError }
  >
  const result = await invoke(...args)
  if (!result.ok) throw new ApiError(result.error)
  return result.data
}

/** Field errors of a VALIDATION failure keyed by dotted path (`lines.0.vatRateBp`). */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION') return {}
  const errors: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.join('.')
    errors[key] ??= issue.message
  }
  return errors
}
