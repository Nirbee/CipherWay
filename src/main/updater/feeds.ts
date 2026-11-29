import type { UpdateFeed } from '@shared/updateFeeds'

// ---------------------------------------------------------------------------
// Several update sources, tried in order (list: @shared/updateFeeds).
//  * check: from the first source on; a failure (network, HTTP status, a
//    latest.yml that doesn't parse or lacks a version / files / sha512) moves
//    on to the next source in the same check. «No update» is an answer, not a
//    failure — it stops the search.
//  * download: from the source whose check found the update (electron-updater
//    keeps that provider together with the update info). If that download
//    fails, the following sources are checked and the update is downloaded
//    from the first one that has it — again check and download from one place.
// No electron imports here: the electron-updater side is electronBackend.ts.
// ---------------------------------------------------------------------------

/** One updater pointed at one source at a time. */
export interface FeedClient {
  /** switch the source (autoUpdater.setFeedURL) */
  use(feed: UpdateFeed): void
  /** checks the current source: the newer version or null; throws on any failure */
  check(): Promise<string | null>
  /** downloads what the last successful check found, from that check's source */
  download(): Promise<void>
}

export type FeedLog = (level: 'info' | 'warn' | 'error', msg: string) => void

/** first line of an error, not too long (electron-updater adds headers / stacks) */
export function shortError(err: unknown): string {
  const raw = err instanceof Error ? err.message : err == null ? 'unknown' : String(err)
  const line =
    raw
      .split('\n')
      .map((s) => s.trim())
      .find((s) => s.length > 0) ?? 'unknown'
  return line.length > 200 ? `${line.slice(0, 197)}…` : line
}

/** Every source failed; the message lists each one's reason. */
export class UpdateFeedsError extends Error {
  constructor(readonly failures: readonly { feed: string; error: string }[]) {
    super(
      `ни один источник обновлений не ответил — ${failures
        .map((f) => `${f.feed}: ${f.error}`)
        .join('; ')}`
    )
    this.name = 'UpdateFeedsError'
  }
}

/**
 * The parts of latest.yml the download relies on. electron-updater itself only
 * insists on a semver version; a mirror that serves a truncated file would
 * then fail only at the download, past the point where another source is tried.
 */
export function assertUsableUpdateInfo(info: unknown): void {
  const i = info as { version?: unknown; files?: unknown } | null
  if (!i || typeof i.version !== 'string' || !i.version) {
    throw new Error('latest.yml без версии')
  }
  const files = i.files
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('latest.yml без списка файлов')
  }
  for (const f of files as { url?: unknown; sha512?: unknown }[]) {
    if (typeof f?.url !== 'string' || !f.url || typeof f.sha512 !== 'string' || !f.sha512) {
      throw new Error('latest.yml: у файла нет url или sha512')
    }
  }
}

export class FeedChain {
  /** the source that answered the last check (for «switched» log lines) */
  private lastOk: number | null = null
  /** the source whose check found the update the download will come from */
  private found: number | null = null
  /** use()+check() pairs never interleave */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly client: FeedClient,
    private readonly feeds: readonly UpdateFeed[],
    private readonly log: FeedLog
  ) {
    if (feeds.length === 0) throw new Error('no update feeds')
  }

  /** name of the source the pending update comes from (null — none) */
  get source(): string | null {
    return this.found === null ? null : this.feeds[this.found].name
  }

  async check(): Promise<string | null> {
    return (await this.checkFrom(0)).version
  }

  async download(): Promise<void> {
    let at = this.found
    for (;;) {
      try {
        await this.client.download()
        return
      } catch (err) {
        if (at === null || at + 1 >= this.feeds.length) throw err
        const next = at + 1
        this.log(
          'warn',
          `Обновления: не удалось скачать с ${this.feeds[at].name} (${shortError(err)}) — пробую ${this.feeds[next].name}`
        )
        let r: { version: string | null; index: number }
        try {
          r = await this.checkFrom(next)
        } catch {
          throw err
        }
        if (!r.version) throw err
        at = r.index
      }
    }
  }

  private checkFrom(start: number): Promise<{ version: string | null; index: number }> {
    const run = async (): Promise<{ version: string | null; index: number }> => {
      const failures: { feed: string; error: string }[] = []
      for (let i = start; i < this.feeds.length; i++) {
        const feed = this.feeds[i]
        try {
          this.client.use(feed)
          const version = await this.client.check()
          if (i > start || (this.lastOk !== null && this.lastOk !== i)) {
            this.log('info', `Обновления: проверка через ${feed.name}`)
          }
          this.lastOk = i
          if (version) this.found = i
          return { version, index: i }
        } catch (err) {
          const error = shortError(err)
          failures.push({ feed: feed.name, error })
          const nextFeed = this.feeds[i + 1]
          if (nextFeed) {
            this.log(
              'info',
              `Обновления: ${feed.name} не ответил (${error}) — пробую ${nextFeed.name}`
            )
          }
        }
      }
      throw new UpdateFeedsError(failures)
    }
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => undefined)
    return p
  }
}
