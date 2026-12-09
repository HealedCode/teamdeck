import { describe, expect, it } from 'vitest'
import { isSafeExternal } from '../src/main/safeLinks'
import { safeHref } from '../src/renderer/src/safeUrl'

// Links from chat text must never open local or network files (review 2, items 1–2).
const unsafe = [
  'file:///C:/Windows/System32/calc.exe',
  'file://server/share/x.exe',
  '//server/share/run.lnk',
  String.raw`\\server\share\run.exe`,
  'C:/Windows/System32/calc.exe',
  '/C:/Users/me/a.bat',
  'javascript:alert(1)',
  'ms-settings:privacy',
  'vbscript:x',
  'relative/path.html',
  ''
]

describe('isSafeExternal (main process)', () => {
  it('lets web and mail links through', () => {
    for (const u of ['https://example.com/a?b=1', 'http://localhost:3000', 'mailto:a@b.c'])
      expect(isSafeExternal(u)).toBe(true)
  })
  it('refuses files, network paths and other schemes', () => {
    for (const u of unsafe) expect(isSafeExternal(u)).toBe(false)
  })
})

describe('safeHref (window)', () => {
  it('keeps web, mail and in-page links', () => {
    expect(safeHref('https://example.com')).toBe('https://example.com')
    expect(safeHref('MAILTO:a@b.c')).toBe('MAILTO:a@b.c')
    expect(safeHref('#section')).toBe('#section')
  })
  it('drops everything else', () => {
    for (const u of unsafe) expect(safeHref(u)).toBeUndefined()
    expect(safeHref(undefined)).toBeUndefined()
  })
})
