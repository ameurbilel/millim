import { describe, expect, it } from 'vitest'
import ar from '../src/renderer/i18n/ar.json'
import fr from '../src/renderer/i18n/fr.json'

type Messages = { [key: string]: string | Messages }

function keys(messages: Messages, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : keys(value, `${prefix}${key}.`)
  )
}

function placeholders(messages: Messages, key: string): string[] {
  const value = key.split('.').reduce<string | Messages | undefined>(
    (node, part) => (typeof node === 'object' ? node[part] : undefined),
    messages
  )
  return typeof value === 'string' ? [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort() : []
}

describe('translations', () => {
  it('has the same keys in French and Arabic', () => {
    expect(keys(ar).sort()).toEqual(keys(fr).sort())
  })

  it('uses the same {placeholders} in both languages', () => {
    for (const key of keys(fr)) {
      expect(placeholders(ar, key), key).toEqual(placeholders(fr, key))
    }
  })

  it('has no blank message', () => {
    for (const messages of [fr, ar] as Messages[]) {
      for (const key of keys(messages)) {
        const value = key.split('.').reduce<string | Messages | undefined>(
          (node, part) => (typeof node === 'object' ? node[part] : undefined),
          messages
        )
        expect(typeof value === 'string' && value.trim() !== '', key).toBe(true)
      }
    }
  })
})
