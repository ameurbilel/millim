import { contextBridge, ipcRenderer } from 'electron'
import type { MillimApi, Pong } from '../shared/types'

// Only this bridge crosses into the renderer; no Node API is ever exposed.
// Additional channels are added in task 1.x and must be listed here.
const api: MillimApi = {
  ping: (): Promise<Pong> => ipcRenderer.invoke('ping')
}

contextBridge.exposeInMainWorld('api', api)
