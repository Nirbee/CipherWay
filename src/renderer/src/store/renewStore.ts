import { create } from 'zustand'
import {
  daysForPlan,
  defaultSelection,
  findPlan,
  formatExpire,
  isExtended,
  watchRenewal,
  type RenewOptions,
  type RenewSelection
} from '@shared/renew'
import { errorText } from '../lib/format'
import { toast } from './toastStore'
import { useSubscription } from './subscriptionStore'

// «Продление подписки»: the dialog state + waiting for the payment.
// One watcher at a time (module-level); it outlives the dialog for at most
// RENEW_WATCH_MS so a payment finished after «Закрыть» is still noticed.

interface Waiting {
  /** the payment page (https, checked in main) */
  url: string
  /** the browser could not be opened by main */
  opened: boolean
  /** expire_at right before the payment */
  baseline: string | null
}

interface RenewStore {
  open: boolean
  loading: boolean
  options: RenewOptions | null
  /** options could not be loaded */
  error: string | null
  selection: RenewSelection
  paying: boolean
  payError: string | null
  waiting: Waiting | null
  /** the watcher gave up (10 min) — the payment may still arrive later */
  timedOut: boolean
  checking: boolean
  /** success: the new end of the subscription ('' = extended, date unknown) */
  doneExpireAt: string | null

  openDialog: () => void
  close: () => void
  reload: () => Promise<void>
  selectPlan: (planId: number) => void
  selectDays: (days: number) => void
  selectMethod: (method: string) => void
  pay: () => Promise<void>
  /** after a timeout: ask the bot once more */
  checkNow: () => Promise<void>
}

let stopWatch: (() => void) | null = null

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * The card on «Главная» / «Подписка» comes from the Remnawave subscription:
 * refresh it (a couple of tries — the panel may lag the bot by a moment).
 */
async function syncSubscription(expireAt: string | null): Promise<void> {
  const want = expireAt ? Date.parse(expireAt) / 1000 : NaN
  for (let i = 0; i < 3; i++) {
    const view = await useSubscription.getState().refreshQuiet()
    const got = view?.userInfo?.expire
    // a day of slack: the panel and the bot may round the time differently
    if (!Number.isFinite(want) || (got && got >= want - 86_400)) return
    await sleep(5000)
  }
}

export const useRenew = create<RenewStore>((set, get) => {
  const succeeded = (expireAt: string | null): void => {
    stopWatch?.()
    stopWatch = null
    set({ waiting: null, timedOut: false, doneExpireAt: expireAt ?? '', payError: null })
    if (!get().open) {
      toast(
        expireAt ? `Подписка продлена до ${formatExpire(expireAt)}` : 'Подписка продлена',
        'success'
      )
    }
    void syncSubscription(expireAt)
  }

  const startWatch = (baseline: string | null): void => {
    stopWatch?.()
    stopWatch = watchRenewal({
      baseline,
      check: async () => (await window.api.renew.options()).expireAt,
      onExtended: (exp) => succeeded(exp),
      onTimeout: () => {
        stopWatch = null
        set({ timedOut: true })
        if (!get().open) {
          toast(
            'Оплата пока не подтвердилась. Если вы оплатили — подписка обновится чуть позже',
            'info'
          )
        }
      }
    })
  }

  return {
    open: false,
    loading: false,
    options: null,
    error: null,
    selection: { planId: null, days: null, method: null },
    paying: false,
    payError: null,
    waiting: null,
    timedOut: false,
    checking: false,
    doneExpireAt: null,

    openDialog: () => {
      const s = get()
      set({ open: true })
      // a payment is being waited for: show that, not a new choice
      if (s.waiting && !s.timedOut) return
      set({ waiting: null, timedOut: false, doneExpireAt: null, payError: null })
      void get().reload()
    },

    // the watcher keeps running in the background (until success / 10 min)
    close: () => set({ open: false }),

    reload: async () => {
      if (get().loading) return
      set({ loading: true, error: null })
      try {
        const options = await window.api.renew.options()
        set({ options, loading: false, selection: defaultSelection(options) })
      } catch (e) {
        set({ loading: false, error: errorText(e) })
      }
    },

    selectPlan: (planId) => {
      const { options, selection } = get()
      const plan = findPlan(options, planId)
      if (!plan) return
      set({
        selection: { ...selection, planId, days: daysForPlan(plan, selection.days) },
        payError: null
      })
    },
    selectDays: (days) => set({ selection: { ...get().selection, days }, payError: null }),
    selectMethod: (method) => set({ selection: { ...get().selection, method }, payError: null }),

    pay: async () => {
      const { paying, waiting, options, selection } = get()
      // double clicks / a payment already being waited for
      if (paying || (waiting && !get().timedOut)) return
      const { planId, days, method } = selection
      if (!options || planId == null || days == null || !method) return
      set({ paying: true, payError: null, timedOut: false })
      const baseline = options.expireAt
      try {
        const res = await window.api.renew.pay({ planId, days, method })
        if (res.kind === 'paid') {
          const fresh = await window.api.renew.options().catch(() => null)
          set({ paying: false })
          if (fresh) set({ options: fresh })
          succeeded(fresh?.expireAt ?? null)
          return
        }
        set({ paying: false, waiting: { url: res.url, opened: res.opened, baseline } })
        startWatch(baseline)
      } catch (e) {
        set({ paying: false, payError: errorText(e) })
      }
    },

    checkNow: async () => {
      const { waiting, checking } = get()
      if (!waiting || checking) return
      set({ checking: true })
      try {
        const fresh = await window.api.renew.options()
        if (isExtended(waiting.baseline, fresh.expireAt)) {
          set({ checking: false })
          succeeded(fresh.expireAt)
          return
        }
        set({ checking: false })
        toast('Оплата ещё не поступила', 'info')
      } catch (e) {
        set({ checking: false })
        toast(`Не удалось проверить: ${errorText(e)}`, 'error')
      }
    }
  }
})
