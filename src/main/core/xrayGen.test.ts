import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseUri } from '../remnawave/parsers'
import { VLESS_A, VLESS_XHTTP, XHTTP_EXTRA } from './fixtures'
import { XRAY_EXE } from './coreNames'
import { buildXrayOutbound, generateXrayConfig } from './xrayGen'

const xhttp = parseUri(VLESS_XHTTP)!

type Stream = Record<string, unknown> & {
  network: string
  tlsSettings?: Record<string, unknown>
  xhttpSettings?: Record<string, unknown>
}
const streamOf = (o: Record<string, unknown>): Stream => o.streamSettings as Stream

describe('buildXrayOutbound: xhttp', () => {
  it('xhttp + TLS: path / host / mode and the link extra as is; SNI, fingerprint, ALPN', () => {
    const s = streamOf(buildXrayOutbound(xhttp))
    expect(s).toEqual({
      network: 'xhttp',
      security: 'tls',
      tlsSettings: { serverName: 'cdn.example.com', fingerprint: 'firefox', alpn: ['h2'] },
      xhttpSettings: {
        path: '/api/poll',
        host: 'cdn.example.com',
        mode: 'packet-up',
        extra: XHTTP_EXTRA
      }
    })
  })

  it('without extra / mode: plain xhttp, mode auto', () => {
    const s = streamOf(buildXrayOutbound({ ...xhttp, xhttpExtra: undefined, xhttpMode: undefined }))
    expect(s.xhttpSettings).toEqual({ path: '/api/poll', host: 'cdn.example.com', mode: 'auto' })
  })

  it('ALPN list from the link: several values, spaces dropped', () => {
    const s = streamOf(buildXrayOutbound({ ...xhttp, alpn: 'h2, http/1.1' }))
    expect(s.tlsSettings?.alpn).toEqual(['h2', 'http/1.1'])
  })

  it('pinned IPs: sockopt next to the xhttp settings', () => {
    const s = streamOf(buildXrayOutbound(xhttp, true))
    expect(s.sockopt).toEqual({ domainStrategy: 'UseIP' })
    expect(s.xhttpSettings).toBeDefined()
  })

  it('ws / grpc / raw keep their settings (no ALPN without one in the link)', () => {
    const base = { ...xhttp, xhttpExtra: undefined, xhttpMode: undefined, alpn: undefined }
    expect(streamOf(buildXrayOutbound({ ...base, network: 'ws', path: '/ws' }))).toEqual({
      network: 'ws',
      security: 'tls',
      tlsSettings: { serverName: 'cdn.example.com', fingerprint: 'firefox' },
      wsSettings: { path: '/ws', host: 'cdn.example.com' }
    })
    expect(
      streamOf(buildXrayOutbound({ ...base, network: 'grpc', path: 'svc' })).grpcSettings
    ).toEqual({ serviceName: 'svc' })
    const raw = streamOf(buildXrayOutbound(parseUri(VLESS_A)!))
    expect(raw.network).toBe('raw')
    expect(raw.xhttpSettings).toBeUndefined()
  })
})

// The real xray of resources/bin (npm run download:cores) must accept the
// config AND apply the extra: `convert pb -debug` prints what xray built —
// a field it does not know would be dropped silently (uplink back to POST).
const XRAY = resolve(__dirname, '../../../resources/bin', XRAY_EXE)

describe.skipIf(!existsSync(XRAY))('cipherway-xray.exe accepts the xhttp node', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cw-xhttp-'))
  const cfgPath = join(dir, 'xray.json')
  writeFileSync(cfgPath, JSON.stringify(generateXrayConfig([{ outbound: xhttp, port: 20199 }])))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('run -test: Configuration OK', () => {
    const out = execFileSync(XRAY, ['run', '-test', '-c', cfgPath], { encoding: 'utf8' })
    expect(out).toContain('Configuration OK')
  })

  it('the built config carries the GET uplink, placements and padding of extra', () => {
    const out = execFileSync(XRAY, ['convert', 'pb', '-debug', cfgPath], { encoding: 'utf8' })
    // stdout = xray's «Reading config» line + the config as indented JSON
    const pick = (key: string): string | undefined =>
      out.match(new RegExp(`"${key}":\\s*("[^"]*"|true|false|\\d+)`))?.[1]
    expect(pick('uplinkHTTPMethod')).toBe('"GET"')
    expect(pick('uplinkDataPlacement')).toBe('"header"')
    expect(pick('uplinkDataKey')).toBe('"X-Token"')
    expect(pick('seqPlacement')).toBe('"query"')
    expect(pick('seqKey')).toBe('"offset"')
    expect(pick('xPaddingObfsMode')).toBe('true')
    expect(pick('xPaddingMethod')).toBe('"tokenish"')
    expect(pick('xPaddingPlacement')).toBe('"query"')
    expect(pick('mode')).toBe('"packet-up"')
    expect(pick('path')).toBe('"/api/poll"')
  })
})
