import type { ReactNode } from 'react'
import {
  basePriceToStrike,
  durationLabel,
  findDuration,
  findPlan,
  formatExpire,
  formatPrice,
  isPlanChange,
  selectablePlans,
  sortedDurations,
  type RenewPlan
} from '@shared/renew'
import { Button, Modal } from './ui'
import { AlertIcon, CheckIcon, ExternalIcon, InfoIcon, RefreshIcon, SpinnerIcon } from './icons'
import { useRenew } from '../store/renewStore'
import { openLink, useLinks } from '../hooks/useLinks'
import { formatBytes, plural } from '../lib/format'
import { cn } from '../lib/cn'

/**
 * «Продление подписки»: plan → term → payment method → «Оплатить».
 * The payment page opens in the system browser; the dialog then waits for
 * the bot to extend the subscription (store/renewStore.ts).
 */
export function RenewDialog() {
  const r = useRenew()
  const { renewUrl } = useLinks()

  const body = (): { content: ReactNode; footer?: ReactNode } => {
    if (r.doneExpireAt !== null) return done(r.doneExpireAt, r.close)
    if (r.waiting) return waiting(r)
    if (r.loading && !r.options) {
      return {
        content: (
          <div className="flex items-center justify-center gap-2.5 py-10 text-sm text-text-muted">
            <SpinnerIcon width={16} height={16} />
            Загружаем тарифы…
          </div>
        )
      }
    }
    if (r.error || !r.options) return loadError(r.error, r.reload, renewUrl)
    return choose(r, renewUrl)
  }

  const { content, footer } = body()
  return (
    <Modal
      open={r.open}
      onClose={r.close}
      title="Продление подписки"
      footer={footer}
      width="max-w-xl"
    >
      {content}
    </Modal>
  )
}

// --- states ----------------------------------------------------------------------

function done(expireAt: string, close: () => void) {
  return {
    content: (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-status-ok/15 text-status-ok">
          <CheckIcon width={22} height={22} />
        </div>
        <div className="text-base font-semibold text-text-primary">
          {expireAt ? `Подписка продлена до ${formatExpire(expireAt)}` : 'Подписка продлена'}
        </div>
        <div className="text-xs text-text-muted">
          Спасибо! Данные подписки в приложении обновлены.
        </div>
      </div>
    ),
    footer: <Button onClick={close}>Готово</Button>
  }
}

function waiting(r: ReturnType<typeof useRenew.getState>) {
  const w = r.waiting!
  return {
    content: r.timedOut ? (
      <div className="space-y-3 py-2">
        <Notice tone="amber">
          Оплата пока не подтвердилась. Если вы уже оплатили — подписка продлится чуть позже, это
          видно в карточке подписки. Если деньги списались, а срок не изменился в течение часа —
          напишите в поддержку.
        </Notice>
      </div>
    ) : (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <SpinnerIcon width={26} height={26} className="text-accent-green" />
        <div className="text-base font-semibold text-text-primary">Ожидаем оплату…</div>
        <div className="max-w-sm text-xs leading-relaxed text-text-muted">
          {w.opened
            ? 'Страница оплаты открыта в браузере. Когда оплата пройдёт, приложение само заметит продление — окно можно закрыть.'
            : 'Не удалось открыть браузер — нажмите «Открыть страницу оплаты ещё раз».'}
        </div>
      </div>
    ),
    footer: (
      <>
        {r.timedOut && (
          <Button variant="secondary" onClick={() => void r.checkNow()} disabled={r.checking}>
            <RefreshIcon width={14} height={14} className={cn(r.checking && 'animate-spin')} />
            Проверить ещё раз
          </Button>
        )}
        <Button variant="secondary" onClick={() => openLink(w.url)}>
          Открыть страницу оплаты ещё раз
          <ExternalIcon width={13} height={13} />
        </Button>
        <Button variant="ghost" onClick={r.close}>
          Закрыть
        </Button>
      </>
    )
  }
}

function loadError(
  error: string | null,
  reload: () => Promise<void>,
  renewUrl: string | undefined
) {
  return {
    content: (
      <div className="space-y-3 py-2">
        <Notice tone="red">{error || 'Не удалось загрузить тарифы'}</Notice>
        {renewUrl && (
          <p className="text-xs text-text-muted">
            Продлить можно и на странице подписки — она откроется в браузере.
          </p>
        )}
      </div>
    ),
    footer: (
      <>
        {renewUrl && (
          <Button variant="secondary" onClick={() => openLink(renewUrl)}>
            Страница подписки
            <ExternalIcon width={13} height={13} />
          </Button>
        )}
        <Button onClick={() => void reload()}>
          <RefreshIcon width={14} height={14} />
          Повторить
        </Button>
      </>
    )
  }
}

function choose(r: ReturnType<typeof useRenew.getState>, renewUrl: string | undefined) {
  const opts = r.options!
  const plans = selectablePlans(opts)
  const plan = findPlan(opts, r.selection.planId)
  const duration = findDuration(plan, r.selection.days)
  const methods = opts.methods
  const method = methods.find((m) => m.id === r.selection.method) ?? null
  const strike = basePriceToStrike(duration)
  const change = isPlanChange(opts, plan)
  const noPayments = methods.length === 0
  const canPay = !!plan && !!duration && !!method && !r.paying

  const current = (
    <div className="flex items-center gap-3 rounded-xl border border-border-subtle bg-bg-panel-alt px-3.5 py-2.5 text-xs">
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-text-muted">Текущий тариф</div>
        <div className="mt-0.5 truncate text-sm font-medium text-text-primary">
          {opts.planName || '—'}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="text-[11px] text-text-muted">
          {opts.active ? 'Действует до' : 'Закончилась'}
        </div>
        <div
          className={cn(
            'mt-0.5 text-sm font-medium',
            opts.active ? 'text-text-primary' : 'text-accent-red'
          )}
        >
          {opts.expireAt ? formatExpire(opts.expireAt) : '—'}
        </div>
      </div>
    </div>
  )

  if (noPayments || plans.length === 0) {
    return {
      content: (
        <div className="space-y-3">
          {current}
          <Notice tone="info">
            {plans.length === 0
              ? 'Сейчас нет тарифов, которые можно оплатить из приложения.'
              : 'Онлайн-оплата в приложении сейчас недоступна.'}{' '}
            Продлите подписку в боте CipherWay{renewUrl ? ' или на странице подписки' : ''}.
          </Notice>
        </div>
      ),
      footer: (
        <>
          <Button variant="ghost" onClick={r.close}>
            Закрыть
          </Button>
          {renewUrl && (
            <Button onClick={() => openLink(renewUrl)}>
              Продлить в боте / на странице подписки
              <ExternalIcon width={13} height={13} />
            </Button>
          )}
        </>
      )
    }
  }

  return {
    content: (
      <div className="space-y-4">
        {current}

        <Section title="Тариф">
          <div className="grid grid-cols-1 gap-2" role="radiogroup" aria-label="Тариф">
            {plans.map((p) => (
              <PlanOption
                key={p.id}
                plan={p}
                currency={opts.currency}
                active={p.id === plan?.id}
                onPick={() => r.selectPlan(p.id)}
              />
            ))}
          </div>
          {change && (
            <div className="mt-2 flex items-start gap-2 rounded-xl border border-accent-amber/30 bg-accent-amber/10 px-3 py-2 text-[12px] text-accent-amber">
              <InfoIcon width={14} height={14} className="mt-px shrink-0" />
              <span>
                Это смена тарифа: после оплаты будет действовать «{plan?.name}». Цена уже учитывает
                остаток текущей подписки.
              </span>
            </div>
          )}
        </Section>

        <Section title="Срок">
          <div
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
            role="radiogroup"
            aria-label="Срок"
          >
            {sortedDurations(plan).map((d) => {
              const active = d.days === duration?.days
              const base = basePriceToStrike(d)
              return (
                <button
                  key={d.days}
                  role="radio"
                  aria-checked={active}
                  onClick={() => r.selectDays(d.days)}
                  className={cn(optionClass(active), 'flex flex-col items-start px-3 py-2')}
                >
                  <span className="text-[13px] font-semibold">{durationLabel(d)}</span>
                  <span className="mt-0.5 text-xs text-text-secondary">
                    {formatPrice(d.priceMinor, opts.currency)}
                    {base !== null && (
                      <span className="ml-1.5 text-text-faint line-through">
                        {formatPrice(base, opts.currency)}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        </Section>

        {methods.length > 1 ? (
          <Section title="Способ оплаты">
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Способ оплаты">
              {methods.map((m) => {
                const active = m.id === method?.id
                return (
                  <button
                    key={m.id}
                    role="radio"
                    aria-checked={active}
                    onClick={() => r.selectMethod(m.id)}
                    className={cn(
                      optionClass(active),
                      'truncate px-3 py-2 text-left text-[13px] font-medium'
                    )}
                  >
                    {m.label}
                  </button>
                )
              })}
            </div>
          </Section>
        ) : (
          <div className="text-xs text-text-muted">
            Способ оплаты: <span className="text-text-secondary">{methods[0]?.label}</span>
          </div>
        )}

        {r.payError && <Notice tone="red">{r.payError}</Notice>}
      </div>
    ),
    footer: (
      <>
        <div className="mr-auto flex items-baseline gap-2 self-center text-sm text-text-muted">
          К оплате:
          <span className="text-base font-semibold text-text-primary">
            {duration ? formatPrice(duration.priceMinor, opts.currency) : '—'}
          </span>
          {strike !== null && (
            <span className="text-xs text-text-faint line-through">
              {formatPrice(strike, opts.currency)}
            </span>
          )}
        </div>
        <Button variant="ghost" onClick={r.close}>
          Отмена
        </Button>
        <Button onClick={() => void r.pay()} disabled={!canPay}>
          {r.paying ? (
            <>
              <SpinnerIcon width={14} height={14} />
              Создаём оплату…
            </>
          ) : (
            'Оплатить'
          )}
        </Button>
      </>
    )
  }
}

// --- bits ----------------------------------------------------------------------------

function optionClass(active: boolean): string {
  return cn(
    'rounded-xl border transition-colors duration-150',
    active
      ? 'border-accent-green/60 bg-accent-green/10 text-accent-green ring-1 ring-inset ring-accent-green/30'
      : 'border-border-subtle bg-bg-panel-alt text-text-primary hover:border-border-default hover:bg-bg-elevated'
  )
}

function PlanOption({
  plan,
  currency,
  active,
  onPick
}: {
  plan: RenewPlan
  currency: string
  active: boolean
  onPick: () => void
}) {
  const cheapest = sortedDurations(plan)[0]
  const facts = [
    plan.trafficLimitBytes > 0
      ? `${formatBytes(plan.trafficLimitBytes)} трафика`
      : 'безлимитный трафик',
    plan.deviceLimit && plan.deviceLimit > 0
      ? `до ${plan.deviceLimit} ${plural(plan.deviceLimit, 'устройства', 'устройств', 'устройств')}`
      : null
  ].filter(Boolean)
  return (
    <button
      role="radio"
      aria-checked={active}
      onClick={onPick}
      className={cn(optionClass(active), 'flex items-center gap-3 px-3.5 py-2.5 text-left')}
    >
      <span
        aria-hidden
        className={cn(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
          active ? 'border-accent-green' : 'border-border-default'
        )}
      >
        {active && <span className="h-2 w-2 rounded-full bg-accent-green" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[13px] font-semibold">{plan.name}</span>
          {plan.isCurrent && (
            <span className="shrink-0 rounded-pill bg-status-ok/15 px-2 py-px text-[10px] font-medium text-status-ok">
              текущий
            </span>
          )}
        </span>
        <span className="mt-0.5 block truncate text-[11.5px] text-text-muted">
          {[...facts, plan.description].filter(Boolean).join(' · ')}
        </span>
      </span>
      {cheapest && (
        <span className="shrink-0 text-xs text-text-secondary">
          от {formatPrice(cheapest.priceMinor, currency)}
        </span>
      )}
    </button>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-faint">
        {title}
      </div>
      {children}
    </div>
  )
}

function Notice({ tone, children }: { tone: 'red' | 'amber' | 'info'; children: ReactNode }) {
  const cls = {
    red: 'border-accent-red/30 bg-accent-red/10 text-accent-red',
    amber: 'border-accent-amber/30 bg-accent-amber/10 text-accent-amber',
    info: 'border-border-subtle bg-bg-panel-alt text-text-secondary'
  }[tone]
  const Icon = tone === 'info' ? InfoIcon : AlertIcon
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-xl border px-3 py-2 text-[12.5px] leading-relaxed',
        cls
      )}
    >
      <Icon width={15} height={15} className="mt-px shrink-0" />
      <span>{children}</span>
    </div>
  )
}
