import type {
  RenewDuration,
  RenewMethod,
  RenewOptions,
  RenewPayRequest,
  RenewPlan
} from '@shared/renew'
import { isSameOrigin, normalizeBase, subscriptionToken } from '../support/client'

// ---------------------------------------------------------------------------
// «Продление подписки» — client of the bot's app API:
//   GET  /api/app/v1/renew/options → plans / terms / prices / payment methods
//   POST /api/app/v1/renew/pay     {plan_id, days, method}
//        → {ok, redirect_url} (https payment page) | {ok, paid_with: "free"}
// Auth like the support chat: `X-Subscription-Token: <last path segment of
// the subscription link>` + the device headers of the subscription request.
// Main process only; the token / the link are never logged. fetch is injected
// so the client is unit tested with mocks (client.test.ts).
// ---------------------------------------------------------------------------

const REQUEST_TIMEOUT_MS = 15_000
/** creating a payment talks to the payment provider — give it more time */
const PAY_TIMEOUT_MS = 30_000
const DETAIL_MAX = 300

export type RenewErrorKind =
  'auth' | 'blocked' | 'rate' | 'unavailable' | 'network' | 'server' | 'input' | 'nosub'

export const RENEW_ERRORS = {
  auth: 'Не удалось проверить подписку — обновите её в приложении или переподключите ссылку',
  blocked: 'Подписка заблокирована — напишите в поддержку',
  rate: 'Слишком часто, подождите минуту',
  unavailable: 'Продление временно недоступно, попробуйте позже',
  network: 'Нет связи с сервером CipherWay',
  nosub: 'Сначала добавьте подписку',
  badAnswer: 'Сервер вернул непонятный ответ',
  payFailed: 'Не удалось создать оплату',
  badLink: 'Сервер прислал небезопасную ссылку на оплату'
} as const

export class RenewError extends Error {
  constructor(
    message: string,
    public readonly kind: RenewErrorKind,
    public readonly status?: number
  ) {
    super(message)
    this.name = 'RenewError'
  }
}

export interface RenewContext {
  apiBase: string
  subscriptionUrl: string | null
  deviceHeaders: Record<string, string>
}

type FetchFn = typeof fetch

/** The payment page: https only, no credentials in it. */
export function isSafePaymentUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 4000) return false
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.username && !u.password && !!u.hostname
  } catch {
    return false
  }
}

/** `{"detail": "..."}` → the text (FastAPI's validation lists are not for people). */
export function detailText(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const d = (body as Record<string, unknown>).detail
  if (typeof d !== 'string') return null
  const t = d.trim()
  return t ? t.slice(0, DETAIL_MAX) : null
}

export function statusError(status: number, body: unknown): RenewError {
  if (status === 401) return new RenewError(RENEW_ERRORS.auth, 'auth', status)
  if (status === 403) return new RenewError(RENEW_ERRORS.blocked, 'blocked', status)
  if (status === 429) return new RenewError(RENEW_ERRORS.rate, 'rate', status)
  if (status === 503) return new RenewError(RENEW_ERRORS.unavailable, 'unavailable', status)
  if (status === 422) return new RenewError(RENEW_ERRORS.payFailed, 'input', status)
  if (status === 400 || status === 404 || status === 502) {
    const detail = detailText(body)
    if (detail) return new RenewError(detail, status === 502 ? 'server' : 'input', status)
  }
  return new RenewError(`Сервер CipherWay ответил ошибкой (код ${status})`, 'server', status)
}

// --- response normalization -------------------------------------------------------

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const int = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

function normalizeDuration(raw: unknown): RenewDuration | null {
  const r = obj(raw)
  const days = int(r.days)
  const price = int(r.price_minor)
  if (days === null || days <= 0 || price === null || price < 0) return null
  const months = int(r.months)
  const base = int(r.base_price_minor)
  return {
    days,
    months: months !== null && months > 0 ? months : null,
    priceMinor: price,
    basePriceMinor: base !== null && base >= 0 ? base : null,
    priceStars: int(r.price_stars)
  }
}

function normalizePlan(raw: unknown): RenewPlan | null {
  const r = obj(raw)
  const id = int(r.id)
  const name = str(r.name)
  if (id === null || !name) return null
  const seen = new Set<number>()
  const durations: RenewDuration[] = []
  for (const d of Array.isArray(r.durations) ? r.durations : []) {
    const n = normalizeDuration(d)
    if (n && !seen.has(n.days)) {
      seen.add(n.days)
      durations.push(n)
    }
  }
  return {
    id,
    code: str(r.public_code),
    name,
    description: str(r.description),
    trafficLimitBytes: Math.max(0, int(r.traffic_limit_bytes) ?? 0),
    deviceLimit: int(r.device_limit),
    category: str(r.category),
    isCurrent: r.is_current === true,
    durations
  }
}

export function normalizeOptions(json: unknown): RenewOptions {
  const r = obj(json)
  if (r.ok !== true || !Array.isArray(r.items)) {
    throw new RenewError(RENEW_ERRORS.badAnswer, 'server')
  }
  const plans: RenewPlan[] = []
  for (const p of r.items) {
    const n = normalizePlan(p)
    if (n && !plans.some((x) => x.id === n.id)) plans.push(n)
  }
  const methods: RenewMethod[] = []
  for (const m of Array.isArray(r.payment_methods) ? r.payment_methods : []) {
    const mm = obj(m)
    const id = str(mm.id)
    if (id && id.length <= 100 && !methods.some((x) => x.id === id)) {
      methods.push({ id, label: str(mm.label) ?? id })
    }
  }
  const expire = str(r.expire_at)
  return {
    currency: str(r.currency) ?? 'RUB',
    expireAt: expire && Number.isFinite(Date.parse(expire)) ? expire : null,
    planName: str(r.plan_name),
    currentPlanId: int(r.current_plan_id),
    active: r.active === true,
    plans,
    methods
  }
}

/** The pay answer without opening anything yet (`opened` is filled in by the caller). */
export function normalizePay(json: unknown): { kind: 'redirect'; url: string } | { kind: 'paid' } {
  const r = obj(json)
  if (r.ok !== true) throw new RenewError(RENEW_ERRORS.payFailed, 'server')
  if (r.redirect_url !== undefined && r.redirect_url !== null) {
    if (!isSafePaymentUrl(r.redirect_url)) throw new RenewError(RENEW_ERRORS.badLink, 'server')
    return { kind: 'redirect', url: r.redirect_url }
  }
  if (typeof r.paid_with === 'string' && r.paid_with) return { kind: 'paid' }
  throw new RenewError(RENEW_ERRORS.badAnswer, 'server')
}

export function validatePayRequest(req: RenewPayRequest): RenewPayRequest {
  const ok =
    Number.isInteger(req.planId) &&
    req.planId > 0 &&
    Number.isInteger(req.days) &&
    req.days > 0 &&
    req.days <= 3660 &&
    typeof req.method === 'string' &&
    req.method.length > 0 &&
    req.method.length <= 100
  if (!ok) throw new RenewError('Выберите тариф, срок и способ оплаты', 'input')
  return req
}

// --- client -------------------------------------------------------------------------

export class RenewClient {
  constructor(
    private ctx: () => RenewContext | Promise<RenewContext>,
    private fetchFn: FetchFn = (...a) => fetch(...a)
  ) {}

  private async request(path: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
    const c = await this.ctx()
    const token = subscriptionToken(c.subscriptionUrl)
    if (!token) throw new RenewError(RENEW_ERRORS.nosub, 'nosub')
    let res: Response
    try {
      res = await this.fetchSameOrigin(`${normalizeBase(c.apiBase)}${path}`, c.apiBase, {
        ...init,
        headers: {
          ...c.deviceHeaders,
          Accept: 'application/json',
          'X-Subscription-Token': token,
          ...(init.headers as Record<string, string> | undefined)
        },
        signal: AbortSignal.timeout(timeoutMs)
      })
    } catch (e) {
      if (e instanceof RenewError) throw e
      throw new RenewError(RENEW_ERRORS.network, 'network')
    }
    let body: unknown = null
    let parsed = true
    try {
      body = await res.json()
    } catch {
      parsed = false
    }
    if (!res.ok) throw statusError(res.status, body)
    if (!parsed) throw new RenewError(RENEW_ERRORS.badAnswer, 'server', res.status)
    return body
  }

  /** Redirects only within the bot's origin: the token must not go anywhere else. */
  private async fetchSameOrigin(
    url: string,
    apiBase: string,
    init: RequestInit
  ): Promise<Response> {
    let target = url
    for (let hop = 0; hop < 4; hop++) {
      const res = await this.fetchFn(target, { ...init, redirect: 'manual' })
      const loc = res.headers.get('location')
      if (![301, 302, 303, 307, 308].includes(res.status) || !loc) return res
      const next = new URL(loc, target).toString()
      if (!isSameOrigin(next, apiBase)) {
        throw new RenewError('Сервер перенаправил на чужой адрес', 'server', res.status)
      }
      target = next
    }
    throw new RenewError('Сервер перенаправляет по кругу', 'server')
  }

  async options(): Promise<RenewOptions> {
    return normalizeOptions(await this.request('/api/app/v1/renew/options', {}, REQUEST_TIMEOUT_MS))
  }

  async pay(req: RenewPayRequest): Promise<{ kind: 'redirect'; url: string } | { kind: 'paid' }> {
    const r = validatePayRequest(req)
    return normalizePay(
      await this.request(
        '/api/app/v1/renew/pay',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plan_id: r.planId, days: r.days, method: r.method })
        },
        PAY_TIMEOUT_MS
      )
    )
  }
}
