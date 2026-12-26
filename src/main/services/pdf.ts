/**
 * HTML to PDF (task 6.2) with Electron's `webContents.printToPDF`. The HTML is written
 * to a temporary file and loaded in a hidden, sandboxed window with JavaScript off, so
 * a large inline logo never hits a URL length limit and the template cannot run code.
 */

import { BrowserWindow } from 'electron'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function printHtmlToPdf(html: string): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'millim-print-'))
  const file = join(dir, 'document.html')
  const window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false }
  })
  try {
    await writeFile(file, html, 'utf8')
    await window.loadFile(file)
    return await window.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    })
  } finally {
    window.destroy()
    await rm(dir, { recursive: true, force: true })
  }
}
