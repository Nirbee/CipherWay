import { describe, expect, it, vi } from 'vitest'
import {
  detailText,
  isSafePaymentUrl,
  normalizeOptions,
  normalizePay,
  RENEW_ERRORS,
  RenewClient,
  RenewError,
  type RenewContext
} from './client'

// Contract of the bot's app API (/api/app/v1/renew/*) — every request goes
// to a mocked fetch, nothing leaves the machine.
const BASE = 'https://cabinet.example.com'
const SUB = 'https://sub.example.com/api/sub/AbCdEf123456'
const DEVICE = { 'User-Agent': 'CipherWay/0.7.6 (Windows)', 'x-hwid': 'hwid0123' }
const ctx = (over: Partial<RenewContext> = {}): RenewContext => ({
  apiBase: BASE,
  subscriptionUrl: SUB,
  deviceHeaders: DEVICE,
  ...over
})

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers }
  })
}

function mockFetch(...responses: (Response | Error)[]) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const next = responses.shift()
    if (!next) throw new Error('unexpected request')
    if (next instanceof Error) throw next
    return next
  })
}

const client = (fetchFn: ReturnType<typeof mockFetch>, over: Partial<RenewContext> = {}) =>
  new RenewClient(() => ctx(over), fetchFn as unknown as typeof fetch)
const headersOf = (init?: RequestInit) => (init?.headers ?? {}) as Record<string, string>

const OPTIONS = {
  ok: true,
  currency: 'RUB',
  expire_at: '2026-12-09T12:00:00+00:00',
  plan_name: 'Стандартный',
  current_plan_id: 3,
  active: true,
  items: [
    {
      id: 3,
      public_code: 'std',
      name: 'Стандартный',
      description: null,
      traffic_limit_bytes: 0,
      device_limit: 3,
      category: 'standard',
      is_current: true,
      durations: [
        { days: 90, months: 3, price_minor: 80000, base_price_minor: 90000, price_stars: 400 },
        { days: 30, months: 1, price_minor: 30000, base_price_minor: 30000, price_stars: 150 }
      ]
    },
    {
      id: 5,
      public_code: 'pro',
      name: 'Про',
      description: 'Больше устройств',
      traffic_limit_bytes: 107374182400,
      device_limit: 5,
      category: 'pro',
      is_current: false,
      durations: []
    },
    { id: 'x', name: 'битый' }
  ],
  payment_methods: [
    { id: 'yookassa', label: 'ЮKassa' },
    { id: 'platega@sbp', label: 'Platega · СБП' },
    { label: 'без id' }
  ]
}

async function failure(p: Promise<unknown>): Promise<RenewError> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(RenewError)
    return e as RenewError
  }
  throw new Error('no error')
}

describe('GET /api/app/v1/renew/options', () => {
  it('token + device headers, parses plans / terms / methods', async () => {
    const fetchFn = mockFetch(json(OPTIONS))
    const o = await client(fetchFn).options()

    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${BASE}/api/app/v1/renew/options`)
    const h = headersOf(init)
    expect(h['X-Subscription-Token']).toBe('AbCdEf123456')
    expect(h['x-hwid']).toBe('hwid0123')
    expect(h['User-Agent']).toBe('CipherWay/0.7.6 (Windows)')
    expect(init?.redirect).toBe('manual')
    expect(init?.method).toBeUndefined()

    expect(o.currency).toBe('RUB')
    expect(o.expireAt).toBe('2026-12-09T12:00:00+00:00')
    expect(o.planName).toBe('Стандартный')
    expect(o.currentPlanId).toBe(3)
    expect(o.active).toBe(true)
    expect(o.plans.map((p) => p.id)).toEqual([3, 5])
    expect(o.plans[0]).toMatchObject({
      code: 'std',
      isCurrent: true,
      deviceLimit: 3,
      trafficLimitBytes: 0
    })
    expect(o.plans[0].durations[0]).toEqual({
      days: 90,
      months: 3,
      priceMinor: 80000,
      basePriceMinor: 90000,
      priceStars: 400
    })
    expect(o.plans[1].durations).toEqual([])
    expect(o.methods).toEqual([
      { id: 'yookassa', label: 'ЮKassa' },
      { id: 'platega@sbp', label: 'Platega · СБП' }
    ])
  })

  it('no expiry / no plan / no payment methods', () => {
    const o = normalizeOptions({
      ok: true,
      expire_at: null,
      plan_name: null,
      items: [],
      payment_methods: []
    })
    expect(o).toMatchObject({
      expireAt: null,
      planName: null,
      currentPlanId: null,
      plans: [],
      methods: []
    })
    expect(o.currency).toBe('RUB')
  })

  it('a not-an-answer body is an error', () => {
    expect(() => normalizeOptions({ ok: false })).toThrow(RENEW_ERRORS.badAnswer)
    expect(() => normalizeOptions(null)).toThrow(RenewError)
  })

  it('bad terms are dropped (no price, zero days, duplicates)', () => {
    const o = normalizeOptions({
      ok: true,
      items: [
        {
          id: 1,
          name: 'A',
          durations: [
            { days: 30, price_minor: 100 },
            { days: 30, price_minor: 50 },
            { days: 0, price_minor: 10 },
            { days: 7, price_minor: null }
          ]
        }
      ]
    })
    expect(o.plans[0].durations).toEqual([
      { days: 30, months: null, priceMinor: 100, basePriceMinor: null, priceStars: null }
    ])
  })

  it('no subscription → no request at all', async () => {
    const fetchFn = mockFetch()
    const e = await failure(client(fetchFn, { subscriptionUrl: null }).options())
    expect(e.kind).toBe('nosub')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('redirect to another host is refused (the token stays home)', async () => {
    const fetchFn = mockFetch(
      new Response(null, { status: 302, headers: { location: 'https://evil.example.net/' } })
    )
    const e = await failure(client(fetchFn).options())
    expect(e.kind).toBe('server')
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })
})

describe('errors', () => {
  const run = (...r: (Response | Error)[]) => failure(client(mockFetch(...r)).options())

  it('401 / 403 / 429 / 503 → our own texts', async () => {
    expect((await run(json({ detail: 'unauthorized' }, 401))).message).toBe(RENEW_ERRORS.auth)
    expect((await run(json({ detail: 'blocked' }, 403))).kind).toBe('blocked')
    expect((await run(json({ detail: 'blocked' }, 403))).message).toBe(RENEW_ERRORS.blocked)
    expect((await run(json({}, 429))).message).toBe('Слишком часто, подождите минуту')
    expect((await run(json({ detail: 'temporarily unavailable' }, 503))).message).toBe(
      RENEW_ERRORS.unavailable
    )
  })

  it('network failure → «Нет связи»', async () => {
    const e = await run(new TypeError('fetch failed'))
    expect([e.kind, e.message]).toEqual(['network', RENEW_ERRORS.network])
  })

  it('500 / non-JSON → readable server error', async () => {
    expect((await run(json({}, 500))).message).toBe('Сервер CipherWay ответил ошибкой (код 500)')
    expect((await run(new Response('<html>', { status: 200 }))).message).toBe(
      RENEW_ERRORS.badAnswer
    )
  })

  it('detailText: only a string detail', () => {
    expect(detailText({ detail: '  Тариф недоступен ' })).toBe('Тариф недоступен')
    expect(detailText({ detail: [{ loc: ['body'], msg: 'x' }] })).toBeNull()
    expect(detailText('x')).toBeNull()
    expect(detailText({ detail: 'x'.repeat(1000) })?.length).toBe(300)
  })
})

describe('POST /api/app/v1/renew/pay', () => {
  it('JSON {plan_id, days, method}; https redirect', async () => {
    const fetchFn = mockFetch(json({ ok: true, redirect_url: 'https://pay.example.org/c/123' }))
    const res = await client(fetchFn).pay({ planId: 3, days: 30, method: 'platega@sbp' })
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${BASE}/api/app/v1/renew/pay`)
    expect(init?.method).toBe('POST')
    expect(headersOf(init)['Content-Type']).toBe('application/json')
    expect(headersOf(init)['X-Subscription-Token']).toBe('AbCdEf123456')
    expect(JSON.parse(String(init?.body))).toEqual({ plan_id: 3, days: 30, method: 'platega@sbp' })
    expect(res).toEqual({ kind: 'redirect', url: 'https://pay.example.org/c/123' })
  })

  it('paid_with: free → already extended', async () => {
    const res = await client(mockFetch(json({ ok: true, paid_with: 'free' }))).pay({
      planId: 3,
      days: 30,
      method: 'yookassa'
    })
    expect(res).toEqual({ kind: 'paid' })
  })

  it('a non-https payment link is never handed out', () => {
    for (const bad of [
      'http://pay.example.org/',
      'javascript:alert(1)',
      'file:///C:/x',
      'tg://x',
      ''
    ]) {
      expect(() => normalizePay({ ok: true, redirect_url: bad })).toThrow(RENEW_ERRORS.badLink)
    }
    expect(() => normalizePay({ ok: true })).toThrow(RenewError)
    expect(() => normalizePay({ ok: false, redirect_url: 'https://x.example/' })).toThrow(
      RENEW_ERRORS.payFailed
    )
  })

  it('isSafePaymentUrl', () => {
    expect(isSafePaymentUrl('https://yoomoney.ru/checkout/payments/v2/contract?orderId=1')).toBe(
      true
    )
    expect(isSafePaymentUrl('https://user:pw@pay.example.org/')).toBe(false)
    expect(isSafePaymentUrl('http://pay.example.org/')).toBe(false)
    expect(isSafePaymentUrl(42)).toBe(false)
  })

  it('400 / 404 / 502: the bot’s Russian detail as is; 422: our text', async () => {
    const pay = (r: Response) =>
      failure(client(mockFetch(r)).pay({ planId: 3, days: 30, method: 'yookassa' }))
    expect((await pay(json({ detail: 'Этот срок недоступен' }, 400))).message).toBe(
      'Этот срок недоступен'
    )
    expect((await pay(json({ detail: 'Тариф не найден' }, 404))).message).toBe('Тариф не найден')
    expect((await pay(json({ detail: 'Платёжная система не ответила' }, 502))).message).toBe(
      'Платёжная система не ответила'
    )
    expect((await pay(json({ detail: [{ msg: 'field required' }] }, 422))).message).toBe(
      'Не удалось создать оплату'
    )
    expect((await pay(json({}, 400))).message).toBe('Сервер CipherWay ответил ошибкой (код 400)')
    expect((await pay(json({ detail: 'unauthorized' }, 401))).message).toBe(RENEW_ERRORS.auth)
  })

  it('validates the choice before sending', async () => {
    const fetchFn = mockFetch()
    const c = client(fetchFn)
    await expect(c.pay({ planId: 0, days: 30, method: 'yookassa' })).rejects.toMatchObject({
      kind: 'input'
    })
    await expect(c.pay({ planId: 3, days: 0, method: 'yookassa' })).rejects.toMatchObject({
      kind: 'input'
    })
    await expect(c.pay({ planId: 3, days: 30, method: '' })).rejects.toMatchObject({
      kind: 'input'
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
