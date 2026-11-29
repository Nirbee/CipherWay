// ---------------------------------------------------------------------------
// Where the app looks for its updates, in this order. Every check starts from
// the first one; a source that fails (network, HTTP, a broken latest.yml) is
// skipped for the next one within the same check, and the update is then
// downloaded from the source that answered (src/main/updater/feeds.ts).
//
// Our server mirrors the GitHub release files as they are (latest.yml,
// CipherWay-VPN-<ver>-setup.exe and its .blockmap), so the sha512 in latest.yml
// is the same everywhere. Releases are still published to GitHub
// (`npm run release`); versions up to 0.7.6 only know GitHub.
// Only https:// — the files are checked by sha512 from latest.yml, but the
// latest.yml itself must come over TLS.
// ---------------------------------------------------------------------------

export type UpdateFeed =
  /** a plain folder with latest.yml (electron-updater «generic» provider) */
  | { kind: 'generic'; name: string; url: string }
  /** GitHub Releases (electron-updater «github» provider) */
  | { kind: 'github'; name: string; owner: string; repo: string }

export const UPDATE_FEEDS: readonly UpdateFeed[] = [
  { kind: 'generic', name: 'cipherway.ru', url: 'https://cipherway.ru/download/win/' },
  {
    kind: 'generic',
    name: 'cabinet.cipherway.net.ru',
    url: 'https://cabinet.cipherway.net.ru/download/win/'
  },
  { kind: 'github', name: 'GitHub', owner: 'Nirbee', repo: 'CipherWay' }
]
