import { describe, expect, it } from 'vitest'
import { UPDATE_FEEDS } from './updateFeeds'

describe('UPDATE_FEEDS', () => {
  it('our server first (both domains), GitHub Releases last', () => {
    expect(UPDATE_FEEDS.map((f) => f.name)).toEqual([
      'cipherway.ru',
      'cabinet.cipherway.net.ru',
      'GitHub'
    ])
    expect(UPDATE_FEEDS.at(-1)).toMatchObject({
      kind: 'github',
      owner: 'Nirbee',
      repo: 'CipherWay'
    })
  })

  it('own sources: https only, a folder (trailing slash), no query', () => {
    for (const f of UPDATE_FEEDS) {
      if (f.kind !== 'generic') continue
      const u = new URL(f.url)
      expect(u.protocol).toBe('https:')
      expect(u.pathname.endsWith('/')).toBe(true)
      expect(u.search).toBe('')
      expect(u.hostname).toBe(f.name)
    }
  })
})
