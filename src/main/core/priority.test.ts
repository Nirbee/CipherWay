import { constants } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { CORE_PRIORITY, raiseCorePriority } from './priority'
import { CORE_PROCESS_PS, brokerScript } from './broker'
import { serviceBrokerScript } from './serviceScripts'

describe('core process priority (a CPU-heavy game must not delay voice)', () => {
  it('«above normal», not «high»', () => {
    expect(CORE_PRIORITY).toBe(constants.priority.PRIORITY_ABOVE_NORMAL)
    expect(CORE_PRIORITY).not.toBe(constants.priority.PRIORITY_HIGH)
  })

  it('sets the priority of the spawned core', () => {
    const set = vi.fn()
    expect(raiseCorePriority(1234, set)).toBe(true)
    expect(set).toHaveBeenCalledWith(1234, CORE_PRIORITY)
  })

  it('no pid (spawn failed) / refused: false, never throws', () => {
    const set = vi.fn()
    expect(raiseCorePriority(undefined, set)).toBe(false)
    expect(set).not.toHaveBeenCalled()
    const refuse = vi.fn(() => {
      throw new Error('EPERM')
    })
    expect(raiseCorePriority(1234, refuse)).toBe(false)
  })

  it('both TUN brokers raise the core right after start, a refusal is not fatal', () => {
    expect(CORE_PROCESS_PS).toMatch(
      /\$c = \[Diagnostics\.Process\]::Start\(\$psi\)\s+try \{ \$c\.PriorityClass = \[Diagnostics\.ProcessPriorityClass\]::AboveNormal \} catch \{\}/
    )
    const legacy = brokerScript({
      exe: 'C:\\bin\\cipherway-core.exe',
      config: 'C:\\run\\config.json',
      workDir: 'C:\\bin',
      stopFile: 'C:\\run\\stop.signal',
      restartFile: 'C:\\run\\restart.signal',
      exitFile: 'C:\\run\\core.exit',
      parentPid: 4242
    })
    const service = serviceBrokerScript({
      sid: 'S-1-5-21-1111111111-2222222222-3333333333-1001',
      userRunDir: 'C:\\run',
      hashes: { 'cipherway-core.exe': 'a'.repeat(64), 'wintun.dll': 'b'.repeat(64) }
    })
    for (const s of [legacy, service]) {
      expect(s).toContain('ProcessPriorityClass]::AboveNormal')
      expect(s).not.toMatch(/ProcessPriorityClass\]::(High|RealTime)/)
    }
  })
})
