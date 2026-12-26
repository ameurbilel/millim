import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type MillimApi } from '../shared/ipc'

// Only this bridge crosses into the renderer: one function per channel of the
// contract, nothing else, and no Node API. The main process validates every payload.
const api = Object.fromEntries(
  IPC_CHANNELS.map((channel) => [channel, (input?: unknown) => ipcRenderer.invoke(channel, input)])
) as MillimApi

contextBridge.exposeInMainWorld('api', api)
