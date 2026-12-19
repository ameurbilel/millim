import { contextBridge } from 'electron'

// Typed IPC API is added in task 1.x (documents, invoices, settings).
// Nothing here may expose Node APIs: contextIsolation stays on.
const api = {}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
