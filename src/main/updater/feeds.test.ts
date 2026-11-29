import { describe, expect, it } from 'vitest'
import type { UpdateFeed } from '@shared/updateFeeds'
import {
  assertUsableUpdateInfo,
  FeedChain,
  shortError,
  UpdateFeedsError,
  type FeedClient
} from './feeds'

const FEEDS: UpdateFeed[] = [
  { kind: 'generic', name: 'main', url: 'https://main.example/download/win/' },
  { kind: 'generic', name: 'mirror', url: 'https://mirror.example/download/win/' },
  { kind: 'github', name: 'GitHub', owner: 'o', repo: 'r' }
]

type Answer = string | null | Error

/**
 * Stand-in for electron-updater: setFeedURL swaps the source for the next
 * check; a check that finds an update remembers its source, and the download
 * goes there (like updateInfoAndProvider).
 */
function fakeClient(answers: Record<string, Answer>, downloadFails: string[] = []) {
  let current: string | null = null
  let found: string | null = null
  const checked: string[] = []
  const downloadedFrom: string[] = []
  const client: FeedClient = {
    use: (feed) => {
      current = feed.name
    },
    async check() {
      const name = current ?? '?'
      checked.push(name)
      const a = answers[name]
      if (a instanceof Error) throw a
      if (a) found = name
      return a ?? null
    },
    async download() {
      if (!found) throw new Error('Please check update first')
      downloadedFrom.push(found)
      if (downloadFails.includes(found)) throw new Error(`HttpError: 404 ${found}`)
    }
  }
  return { client, checked, downloadedFrom }
}

function make(answers: Record<string, Answer>, downloadFails: string[] = []) {
  const f = fakeClient(answers, downloadFails)
  const logs: string[] = []
  const chain = new FeedChain(f.client, FEEDS, (level, msg) => logs.push(`${level}: ${msg}`))
  return { ...f, chain, logs }
}

describe('FeedChain: check', () => {
  it('the first source answers — the others are not asked, nothing logged', async () => {
    const { chain, checked, logs } = make({ main: '0.8.0', mirror: '0.8.0', GitHub: '0.8.0' })
    expect(await chain.check()).toBe('0.8.0')
    expect(checked).toEqual(['main'])
    expect(chain.source).toBe('main')
    expect(logs).toEqual([])
  })

  it('«no update» is an answer: no fallback', async () => {
    const { chain, checked } = make({ main: null, GitHub: '0.8.0' })
    expect(await chain.check()).toBeNull()
    expect(checked).toEqual(['main'])
  })

  it('the first fails — the second answers in the same check, with a reason in the journal', async () => {
    const { chain, checked, logs } = make({
      main: new Error('net::ERR_CONNECTION_TIMED_OUT'),
      mirror: '0.8.0'
    })
    expect(await chain.check()).toBe('0.8.0')
    expect(checked).toEqual(['main', 'mirror'])
    expect(chain.source).toBe('mirror')
    expect(logs).toEqual([
      'info: Обновления: main не ответил (net::ERR_CONNECTION_TIMED_OUT) — пробую mirror',
      'info: Обновления: проверка через mirror'
    ])
  })

  it('a broken latest.yml on our servers — GitHub answers', async () => {
    const { chain, checked } = make({
      main: new Error('ERR_UPDATER_INVALID_VERSION'),
      mirror: new Error('Cannot find channel "latest.yml" update info: HttpError: 404\nheaders…'),
      GitHub: '0.8.0'
    })
    expect(await chain.check()).toBe('0.8.0')
    expect(checked).toEqual(['main', 'mirror', 'GitHub'])
    expect(chain.source).toBe('GitHub')
  })

  it('all fail — one clear error listing every source', async () => {
    const { chain, logs } = make({
      main: new Error('net::ERR_NAME_NOT_RESOLVED'),
      mirror: new Error('HttpError: 502\nmore'),
      GitHub: new Error('net::ERR_INTERNET_DISCONNECTED')
    })
    const err = await chain.check().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UpdateFeedsError)
    expect((err as Error).message).toBe(
      'ни один источник обновлений не ответил — main: net::ERR_NAME_NOT_RESOLVED; ' +
        'mirror: HttpError: 502; GitHub: net::ERR_INTERNET_DISCONNECTED'
    )
    // the last failure is not logged separately: it is in the error itself
    expect(logs).toHaveLength(2)
  })

  it('every check starts from the first source again; the way back is logged once', async () => {
    const answers: Record<string, Answer> = { main: new Error('down'), mirror: '0.8.0' }
    const { chain, checked, logs } = make(answers)
    await chain.check()
    answers.main = '0.8.0'
    checked.length = 0
    logs.length = 0
    expect(await chain.check()).toBe('0.8.0')
    expect(checked).toEqual(['main'])
    expect(logs).toEqual(['info: Обновления: проверка через main'])
    logs.length = 0
    await chain.check()
    expect(logs).toEqual([])
  })

  it('concurrent checks do not interleave their source switches', async () => {
    const { chain, checked } = make({ main: new Error('down'), mirror: '0.8.0' })
    const [a, b] = await Promise.all([chain.check(), chain.check()])
    expect([a, b]).toEqual(['0.8.0', '0.8.0'])
    expect(checked).toEqual(['main', 'mirror', 'main', 'mirror'])
  })
})

describe('FeedChain: download', () => {
  it('comes from the source that answered the check', async () => {
    const { chain, downloadedFrom } = make({
      main: new Error('down'),
      mirror: '0.8.0',
      GitHub: '0.8.0'
    })
    await chain.check()
    await chain.download()
    expect(downloadedFrom).toEqual(['mirror'])
  })

  it('a failed download re-checks the next sources and downloads from the one that answered', async () => {
    const { chain, checked, downloadedFrom, logs } = make(
      { main: '0.8.0', mirror: new Error('down'), GitHub: '0.8.0' },
      ['main']
    )
    await chain.check()
    await chain.download()
    expect(checked).toEqual(['main', 'mirror', 'GitHub'])
    expect(downloadedFrom).toEqual(['main', 'GitHub'])
    expect(chain.source).toBe('GitHub')
    expect(logs[0]).toBe(
      'warn: Обновления: не удалось скачать с main (HttpError: 404 main) — пробую mirror'
    )
  })

  it('the last source failing to download gives its own error', async () => {
    const { chain, downloadedFrom } = make(
      { main: new Error('down'), mirror: new Error('down'), GitHub: '0.8.0' },
      ['GitHub']
    )
    await chain.check()
    await expect(chain.download()).rejects.toThrow('HttpError: 404 GitHub')
    expect(downloadedFrom).toEqual(['GitHub'])
  })

  it('no other source has it — the original download error stays', async () => {
    const { chain } = make(
      { main: '0.8.0', mirror: new Error('down'), GitHub: new Error('down') },
      ['main']
    )
    await chain.check()
    await expect(chain.download()).rejects.toThrow('HttpError: 404 main')
  })

  it('download before any check: the updater’s own error', async () => {
    const { chain } = make({})
    await expect(chain.download()).rejects.toThrow('Please check update first')
  })
})

describe('assertUsableUpdateInfo', () => {
  const good = {
    version: '0.8.0',
    files: [{ url: 'CipherWay-VPN-0.8.0-setup.exe', sha512: 'abc==', size: 1 }]
  }

  it('accepts a normal latest.yml', () => {
    expect(() => assertUsableUpdateInfo(good)).not.toThrow()
  })

  it.each([
    ['no version', { files: good.files }],
    ['no files', { version: '0.8.0' }],
    ['empty files', { version: '0.8.0', files: [] }],
    ['no sha512', { version: '0.8.0', files: [{ url: 'a.exe' }] }],
    ['no url', { version: '0.8.0', files: [{ sha512: 'abc==' }] }],
    ['an html page', '<!doctype html><html></html>'],
    ['null', null]
  ])('rejects %s', (_name, info) => {
    expect(() => assertUsableUpdateInfo(info)).toThrow(/latest\.yml/)
  })
})

describe('shortError', () => {
  it('first non-empty line, trimmed and capped', () => {
    expect(shortError(new Error('\n  HttpError: 404 \nheaders: {…}'))).toBe('HttpError: 404')
    expect(shortError('x'.repeat(300))).toHaveLength(198)
    expect(shortError(null)).toBe('unknown')
  })
})
