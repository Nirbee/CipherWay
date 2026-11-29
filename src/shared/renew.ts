// ---------------------------------------------------------------------------
// «Продление подписки» прямо из приложения (API бота, см. main/renew/client.ts).
// Types shared by main / preload / renderer + pure helpers (default choice,
// prices, «продлилась ли подписка») — unit tested in renew.test.ts.
// ---------------------------------------------------------------------------

export interface RenewDuration {
  days: number
  /** null when the bot does not express the term in months (e.g. 7 days) */
  months: number | null
  /** final price for THIS subscription (discounts / leftover credit), minor units */
  priceMinor: number
  /** price without discounts; shown struck through when higher */
  basePriceMinor: number | null
  priceStars: number | null
}

export interface RenewPlan {
  id: number
  code: string | null
  name: string
  description: string | null
  /** 0 = unlimited */
  trafficLimitBytes: number
  deviceLimit: number | null
  category: string | null
  isCurrent: boolean
  durations: RenewDuration[]
}

export interface RenewMethod {
  id: string
  label: string
}

export interface RenewOptions {
  currency: string
  /** ISO time the subscription ends (bot's own data), null = unknown / none */
  expireAt: string | null
  planName: string | null
  currentPlanId: number | null
  active: boolean
  /** current plan first (as the bot sends them) */
  plans: RenewPlan[]
  /** [] = no online payment: renew in the bot / on the subscription page */
  methods: RenewMethod[]
}

export interface RenewPayRequest {
  planId: number
  days: number
  method: string
}

export type RenewPayResult =
  /** the payment page (https only) — main has already tried to open it */
  | { kind: 'redirect'; url: string; opened: boolean }
  /** nothing to pay: the subscription is already extended */
  | { kind: 'paid' }

// --- choice ------------------------------------------------------------------

/** Plans one can actually pick (a plan without terms is hidden). */
export function selectablePlans(opts: RenewOptions | null): RenewPlan[] {
  return opts ? opts.plans.filter((p) => p.durations.length > 0) : []
}

/** Terms shortest first. */
export function sortedDurations(plan: RenewPlan | null | undefined): RenewDuration[] {
  return plan ? [...plan.durations].sort((a, b) => a.days - b.days) : []
}

export interface RenewSelection {
  planId: number | null
  days: number | null
  method: string | null
}

/**
 * Default: the current plan (else the first one that can be picked), the
 * shortest term, the first payment method.
 */
export function defaultSelection(opts: RenewOptions | null): RenewSelection {
  const plans = selectablePlans(opts)
  const plan =
    plans.find((p) => p.isCurrent) ??
    plans.find((p) => opts?.currentPlanId != null && p.id === opts.currentPlanId) ??
    plans[0] ??
    null
  return {
    planId: plan?.id ?? null,
    days: sortedDurations(plan)[0]?.days ?? null,
    method: opts?.methods[0]?.id ?? null
  }
}

/** Another plan picked: keep the same term if it has one, else its shortest. */
export function daysForPlan(
  plan: RenewPlan | null | undefined,
  prevDays: number | null
): number | null {
  const list = sortedDurations(plan)
  if (prevDays != null && list.some((d) => d.days === prevDays)) return prevDays
  return list[0]?.days ?? null
}

export function findPlan(opts: RenewOptions | null, planId: number | null): RenewPlan | null {
  return selectablePlans(opts).find((p) => p.id === planId) ?? null
}

export function findDuration(plan: RenewPlan | null, days: number | null): RenewDuration | null {
  return plan?.durations.find((d) => d.days === days) ?? null
}

/** A plan other than the current one = a plan change (the price counts what is left). */
export function isPlanChange(opts: RenewOptions | null, plan: RenewPlan | null): boolean {
  if (!opts || !plan) return false
  if (plan.isCurrent) return false
  if (opts.currentPlanId != null) return plan.id !== opts.currentPlanId
  return opts.plans.some((p) => p.isCurrent)
}

// --- formatting ----------------------------------------------------------------

const CURRENCY_SIGN: Record<string, string> = { RUB: '₽', USD: '$', EUR: '€' }
const NBSP = ' '

/** 30000 → «300 ₽», 150050 → «1 500,50 ₽» (minor units → rubles). */
export function formatPrice(minor: number, currency = 'RUB'): string {
  const neg = minor < 0
  const abs = Math.round(Math.abs(minor))
  const whole = Math.floor(abs / 100)
  const cents = abs % 100
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP)
  const num = cents ? `${grouped},${String(cents).padStart(2, '0')}` : grouped
  const sign = CURRENCY_SIGN[currency.toUpperCase()] ?? currency.toUpperCase()
  return `${neg ? '−' : ''}${num}${NBSP}${sign}`
}

/** The struck-through price, only when it really is higher. */
export function basePriceToStrike(d: RenewDuration | null | undefined): number | null {
  if (!d || d.basePriceMinor == null) return null
  return d.basePriceMinor > d.priceMinor ? d.basePriceMinor : null
}

function ruPlural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

/** «1 мес», «3 мес», «1 год», «7 дней». */
export function durationLabel(d: RenewDuration): string {
  if (d.months && d.months > 0) {
    if (d.months % 12 === 0) {
      const y = d.months / 12
      return `${y} ${ruPlural(y, 'год', 'года', 'лет')}`
    }
    return `${d.months} мес`
  }
  return `${d.days} ${ruPlural(d.days, 'день', 'дня', 'дней')}`
}

// --- waiting for the payment -----------------------------------------------------

function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : null
}

/** The subscription now ends later than it did before the payment. */
export function isExtended(before: string | null, after: string | null): boolean {
  const a = parseTime(after)
  if (a === null) return false
  const b = parseTime(before)
  return b === null || a > b
}

/** «9 декабря 2026 г.» */
export function formatExpire(iso: string | null): string {
  const t = parseTime(iso)
  if (t === null) return '—'
  return new Date(t).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  })
}

export const RENEW_POLL_MS = 10_000
export const RENEW_WATCH_MS = 10 * 60_000

export interface RenewWatchOptions {
  /** expire_at right before the payment */
  baseline: string | null
  /** the current expire_at (GET renew/options); errors are ignored, polling goes on */
  check: () => Promise<string | null>
  onExtended: (expireAt: string) => void
  /** gave up after timeoutMs */
  onTimeout: () => void
  intervalMs?: number
  timeoutMs?: number
}

/**
 * Polls `check` every intervalMs until the subscription ends later than
 * `baseline` or timeoutMs is over. One timer at a time; the returned
 * function stops it (no callbacks after that).
 */
export function watchRenewal(o: RenewWatchOptions): () => void {
  const interval = o.intervalMs ?? RENEW_POLL_MS
  const deadline = Date.now() + (o.timeoutMs ?? RENEW_WATCH_MS)
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const stop = (): void => {
    stopped = true
    if (timer) clearTimeout(timer)
    timer = null
  }

  const tick = async (): Promise<void> => {
    timer = null
    if (stopped) return
    let now: string | null = null
    try {
      now = await o.check()
    } catch {
      now = null
    }
    if (stopped) return
    if (now && isExtended(o.baseline, now)) {
      stop()
      o.onExtended(now)
      return
    }
    if (Date.now() + interval > deadline) {
      stop()
      o.onTimeout()
      return
    }
    timer = setTimeout(() => void tick(), interval)
  }

  timer = setTimeout(() => void tick(), interval)
  return stop
}
