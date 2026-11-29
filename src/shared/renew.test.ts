import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  basePriceToStrike,
  daysForPlan,
  defaultSelection,
  durationLabel,
  formatPrice,
  isExtended,
  isPlanChange,
  selectablePlans,
  watchRenewal,
  type RenewDuration,
  type RenewOptions,
  type RenewPlan
} from './renew'

const d = (
  days: number,
  months: number | null,
  price: number,
  base: number | null = null
): RenewDuration => ({
  days,
  months,
  priceMinor: price,
  basePriceMinor: base,
  priceStars: null
})

const plan = (id: number, durations: RenewDuration[], isCurrent = false): RenewPlan => ({
  id,
  code: null,
  name: `План ${id}`,
  description: null,
  trafficLimitBytes: 0,
  deviceLimit: 3,
  category: null,
  isCurrent,
  durations
})

const opts = (over: Partial<RenewOptions> = {}): RenewOptions => ({
  currency: 'RUB',
  expireAt: '2026-12-09T12:00:00+00:00',
  planName: 'План 3',
  currentPlanId: 3,
  active: true,
  plans: [
    plan(3, [d(90, 3, 80000, 90000), d(30, 1, 30000, 30000)], true),
    plan(5, [d(30, 1, 50000), d(180, 6, 250000)]),
    plan(7, [])
  ],
  methods: [
    { id: 'yookassa', label: 'ЮKassa' },
    { id: 'platega@sbp', label: 'Platega · СБП' }
  ],
  ...over
})

describe('default choice', () => {
  it('current plan, shortest term, first method', () => {
    expect(defaultSelection(opts())).toEqual({ planId: 3, days: 30, method: 'yookassa' })
  })

  it('plans without terms cannot be picked', () => {
    expect(selectablePlans(opts()).map((p) => p.id)).toEqual([3, 5])
  })

  it('current plan has no terms → the first one that has', () => {
    const o = opts({ plans: [plan(3, [], true), plan(5, [d(60, 2, 1000)])] })
    expect(defaultSelection(o)).toEqual({ planId: 5, days: 60, method: 'yookassa' })
  })

  it('no methods / no plans / nothing loaded', () => {
    expect(defaultSelection(opts({ methods: [] })).method).toBeNull()
    expect(defaultSelection(opts({ plans: [] }))).toEqual({
      planId: null,
      days: null,
      method: 'yookassa'
    })
    expect(defaultSelection(null)).toEqual({ planId: null, days: null, method: null })
  })

  it('switching plans keeps the term when the new plan has it', () => {
    const [, p5] = opts().plans
    expect(daysForPlan(p5, 30)).toBe(30)
    expect(daysForPlan(p5, 90)).toBe(30)
    expect(daysForPlan(p5, null)).toBe(30)
    expect(daysForPlan(null, 30)).toBeNull()
  })

  it('plan change = not the current plan', () => {
    const o = opts()
    expect(isPlanChange(o, o.plans[0])).toBe(false)
    expect(isPlanChange(o, o.plans[1])).toBe(true)
    expect(
      isPlanChange(opts({ currentPlanId: null, plans: [plan(5, [d(30, 1, 1)])] }), plan(5, []))
    ).toBe(false)
  })
})

describe('prices', () => {
  it('rubles from kopecks', () => {
    expect(formatPrice(30000)).toBe('300 ₽')
    expect(formatPrice(150000)).toBe('1 500 ₽')
    expect(formatPrice(29950)).toBe('299,50 ₽')
    expect(formatPrice(5)).toBe('0,05 ₽')
    expect(formatPrice(0)).toBe('0 ₽')
    expect(formatPrice(123456789)).toBe('1 234 567,89 ₽')
    expect(formatPrice(1000, 'USD')).toBe('10 $')
    expect(formatPrice(1000, 'KZT')).toBe('10 KZT')
  })

  it('struck-through price only when it is higher', () => {
    expect(basePriceToStrike(d(90, 3, 80000, 90000))).toBe(90000)
    expect(basePriceToStrike(d(30, 1, 30000, 30000))).toBeNull()
    expect(basePriceToStrike(d(30, 1, 30000, 20000))).toBeNull()
    expect(basePriceToStrike(d(30, 1, 30000, null))).toBeNull()
    expect(basePriceToStrike(null)).toBeNull()
  })

  it('term labels', () => {
    expect(durationLabel(d(30, 1, 0))).toBe('1 мес')
    expect(durationLabel(d(90, 3, 0))).toBe('3 мес')
    expect(durationLabel(d(365, 12, 0))).toBe('1 год')
    expect(durationLabel(d(730, 24, 0))).toBe('2 года')
    expect(durationLabel(d(7, null, 0))).toBe('7 дней')
    expect(durationLabel(d(1, null, 0))).toBe('1 день')
  })
})

describe('waiting for the payment', () => {
  it('isExtended compares expire_at', () => {
    const before = '2026-12-09T12:00:00+00:00'
    expect(isExtended(before, '2027-01-08T12:00:00+00:00')).toBe(true)
    expect(isExtended(before, before)).toBe(false)
    expect(isExtended(before, '2026-12-09T15:00:00+03:00')).toBe(false) // same moment
    expect(isExtended(before, '2026-11-01T00:00:00Z')).toBe(false)
    expect(isExtended(before, null)).toBe(false)
    expect(isExtended(null, '2027-01-08T12:00:00Z')).toBe(true) // had no end date (expired / none)
    expect(isExtended(null, null)).toBe(false)
    expect(isExtended(before, 'garbage')).toBe(false)
  })

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('polls until the date moves, then stops', async () => {
    const answers = ['2026-12-09T12:00:00Z', '2026-12-09T12:00:00Z', '2027-01-08T12:00:00Z']
    const check = vi.fn(async () => answers.shift() ?? null)
    const onExtended = vi.fn()
    const onTimeout = vi.fn()
    watchRenewal({
      baseline: '2026-12-09T12:00:00Z',
      check,
      onExtended,
      onTimeout,
      intervalMs: 10_000
    })

    await vi.advanceTimersByTimeAsync(9_999)
    expect(check).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20_001)
    expect(check).toHaveBeenCalledTimes(3)
    expect(onExtended).toHaveBeenCalledWith('2027-01-08T12:00:00Z')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(check).toHaveBeenCalledTimes(3)
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('errors are ignored; gives up after the timeout', async () => {
    const check = vi.fn(async (): Promise<string | null> => {
      throw new Error('offline')
    })
    const onExtended = vi.fn()
    const onTimeout = vi.fn()
    watchRenewal({
      baseline: null,
      check,
      onExtended,
      onTimeout,
      intervalMs: 10_000,
      timeoutMs: 60_000
    })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(check).toHaveBeenCalledTimes(6)
    expect(onTimeout).toHaveBeenCalledTimes(1)
    expect(onExtended).not.toHaveBeenCalled()
  })

  it('stop(): no more requests, no callbacks', async () => {
    const check = vi.fn(async () => '2027-01-08T12:00:00Z')
    const onExtended = vi.fn()
    const stop = watchRenewal({
      baseline: '2026-12-09T12:00:00Z',
      check,
      onExtended,
      onTimeout: vi.fn()
    })
    stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(check).not.toHaveBeenCalled()
    expect(onExtended).not.toHaveBeenCalled()
  })

  it('stop() while a check is in flight drops its answer', async () => {
    let release: (v: string) => void = () => undefined
    const check = vi.fn(() => new Promise<string>((r) => (release = r)))
    const onExtended = vi.fn()
    const stop = watchRenewal({
      baseline: null,
      check,
      onExtended,
      onTimeout: vi.fn(),
      intervalMs: 1000
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(check).toHaveBeenCalledTimes(1)
    stop()
    release('2027-01-08T12:00:00Z')
    await vi.advanceTimersByTimeAsync(5000)
    expect(onExtended).not.toHaveBeenCalled()
    expect(check).toHaveBeenCalledTimes(1)
  })
})
