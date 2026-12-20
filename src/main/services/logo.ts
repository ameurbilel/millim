/** The company logo as a data URL, for the settings preview and the printed invoice. */

import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'

const MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp'
}

/** A logo larger than this would bloat every PDF; the settings screen says so. */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024

/**
 * `data:<mime>;base64,...` for the image at `path`, or `null` when the file is missing,
 * unreadable, too large or not one of the supported image types. A missing logo never
 * blocks printing: the invoice is valid without it.
 */
export function readLogoDataUrl(path: string): string | null {
  const mime = MIME_BY_EXTENSION[extname(path).toLowerCase()]
  if (mime === undefined) return null
  try {
    if (statSync(path).size > MAX_LOGO_BYTES) return null
    return `data:${mime};base64,${readFileSync(path).toString('base64')}`
  } catch {
    return null
  }
}
