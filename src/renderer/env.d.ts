import type { MillimApi } from '@shared/ipc'

declare global {
  interface Window {
    api: MillimApi
  }
}
