import electronUpdater from 'electron-updater'
import { UPDATE_FEEDS, type UpdateFeed } from '@shared/updateFeeds'
import type { UpdaterBackend } from './AppUpdater'
import { assertUsableUpdateInfo, FeedChain, type FeedClient, type FeedLog } from './feeds'

const { autoUpdater } = electronUpdater

type FeedOptions = Parameters<typeof autoUpdater.setFeedURL>[0]

function feedOptions(feed: UpdateFeed): FeedOptions {
  if (feed.kind === 'github') {
    return { provider: 'github', owner: feed.owner, repo: feed.repo, releaseType: 'release' }
  }
  if (!feed.url.startsWith('https://')) throw new Error(`${feed.name}: нужен адрес https://`)
  return { provider: 'generic', url: feed.url }
}

/**
 * electron-updater pointed at one source at a time. setFeedURL only swaps the
 * provider used by the *next* check: a found update is kept by electron-updater
 * together with the provider it came from (updateInfoAndProvider), so
 * downloadUpdate() — the installer, its blockmaps for the differential
 * download, the sha512 check against latest.yml — goes to that same source.
 * app-update.yml (built from electron-builder.yml → publish) is still read for
 * the cache folder name; quitAndInstall runs the file already on disk.
 */
function electronFeedClient(): FeedClient {
  return {
    use: (feed) => autoUpdater.setFeedURL(feedOptions(feed)),
    async check() {
      const r = await autoUpdater.checkForUpdates()
      if (!r?.isUpdateAvailable) return null
      assertUsableUpdateInfo(r.updateInfo)
      return r.updateInfo.version
    },
    async download() {
      await autoUpdater.downloadUpdate()
    }
  }
}

/** The real feed: our server first, GitHub Releases of Nirbee/CipherWay last (@shared/updateFeeds). */
export function electronUpdaterBackend(log: FeedLog): UpdaterBackend {
  // the download is started by AppUpdater itself (it knows manual vs background)
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = null
  const chain = new FeedChain(electronFeedClient(), UPDATE_FEEDS, log)
  return {
    check: () => chain.check(),
    download: () => chain.download(),
    // isSilent=false: the installer window shows its progress (pages are skipped
    // on update); isForceRunAfter=true: the new version starts afterwards
    quitAndInstall: () => autoUpdater.quitAndInstall(false, true),
    setInstallOnQuit: (on) => {
      autoUpdater.autoInstallOnAppQuit = on
    },
    onProgress: (cb) => {
      autoUpdater.on('download-progress', (p) => cb(p.percent))
    },
    onDownloaded: (cb) => {
      autoUpdater.on('update-downloaded', (info) => cb(info.version))
    },
    // an 'error' without a listener would throw inside electron-updater
    onError: (cb) => {
      autoUpdater.on('error', (err) => cb(err))
    }
  }
}
