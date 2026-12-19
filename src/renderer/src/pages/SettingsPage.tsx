import { useEffect, useState } from 'react'
import {
  DEFAULT_API_BASE,
  PING_TIMEOUT_MAX_S,
  PING_TIMEOUT_MIN_S,
  type AppSettings,
  type PingMode,
  type TunServiceInfo
} from '@shared/types'
import { buildDiagnostics } from '@shared/diagnostics'
import { sanitizeNewYearMode, type NewYearMode } from '@shared/seasonal'
import { CHANGELOG } from '@shared/changelog'
import { PageHeader } from '../components/PageHeader'
import { Button, Card, Input, Toggle } from '../components/ui'
import { CopyIcon } from '../components/icons'
import { UpdateButton } from '../components/UpdateButton'
import { ChangelogModal } from '../components/WhatsNew'
import { useSettings } from '../store/settingsStore'
import { useLogs } from '../store/logsStore'
import { useUpdater } from '../store/updaterStore'
import { useConnection } from '../store/connectionStore'
import { useSubscription } from '../store/subscriptionStore'
import { useServers } from '../store/serversStore'
import { useDev } from '../store/devStore'
import {
  DevConsentModal,
  DevDeleteRemoteModal,
  DevDisableModal
} from '../components/DevVersionDialogs'
import { toast } from '../store/toastStore'
import { errorText, formatAgo } from '../lib/format'
import { cn } from '../lib/cn'

export function SettingsPage() {
  const { settings, load, update } = useSettings()
  const logs = useLogs((s) => s.entries)
  const state = useConnection((s) => s.state)
  const servers = useSubscription((s) => s.data?.servers.length ?? 0)
  const [version, setVersion] = useState('')
  const [support, setSupport] = useState('')
  const [apiBase, setApiBase] = useState('')
  const [changelog, setChangelog] = useState(false)

  useEffect(() => {
    void load()
    void window.api.app.getVersion().then(setVersion)
  }, [load])
  useEffect(() => {
    if (settings) setSupport(settings.supportUrl)
  }, [settings?.supportUrl]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (settings) setApiBase(settings.apiBase)
  }, [settings?.apiBase]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!settings) return null

  const save = async (patch: Partial<AppSettings>, ok?: string) => {
    try {
      await update(patch)
      if (ok) toast(ok, 'success')
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  const copyDiagnostics = async () => {
    // log lines arrive already masked by the main process (no node addresses,
    // no subscription link); settings hold nothing secret
    const blob = buildDiagnostics({ version, state, servers, settings, logs })
    await navigator.clipboard.writeText(blob)
    toast('Диагностика скопирована — адреса серверов и ссылка подписки в ней скрыты', 'success')
  }

  const supportDirty = support.trim() !== settings.supportUrl
  const apiDirty = apiBase.trim() !== settings.apiBase

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <PageHeader title="Настройки" />

      <div className="space-y-6 px-7 pb-8">
        <Section
          title="Способ подключения"
          hint={state === 'connected' ? 'Смена способа переподключит VPN.' : undefined}
        >
          <div className="grid grid-cols-2 gap-3">
            <ModeCard
              active={settings.proxyMode === 'system'}
              onClick={() => void save({ proxyMode: 'system' })}
              title="Системный прокси"
              desc="Без прав администратора. Через VPN идут программы, которые используют прокси Windows: браузеры, большинство приложений."
            />
            <ModeCard
              active={settings.proxyMode === 'tun'}
              onClick={() => void save({ proxyMode: 'tun' })}
              title="TUN — весь компьютер"
              desc="Перехватывает трафик всех программ, включая игры. Права администратора Windows спросит один раз — при установке службы TUN."
            />
          </div>
          {settings.proxyMode === 'tun' && <TunServiceControls enabled={settings.tunService} />}
          {settings.proxyMode === 'tun' && (
            <Row
              label="Быстрый DNS (FakeIP)"
              hint="Сайты, которые идут через VPN, открываются быстрее: адрес выдаётся сразу, без запроса через сервер. Если какая-то программа перестала работать в режиме TUN — выключите. Применится при следующем подключении."
            >
              <Toggle
                checked={settings.fastDns !== false}
                onChange={(v) => void save({ fastDns: v })}
              />
            </Row>
          )}
        </Section>

        <PingSection settings={settings} save={save} />

        <Section title="Запуск">
          <Row
            label="Запускать вместе с Windows"
            hint="CipherWay стартует при входе в систему и ждёт в трее"
          >
            <Toggle checked={settings.autoLaunch} onChange={(v) => void save({ autoLaunch: v })} />
          </Row>
          <Row label="Подключаться при запуске" hint="Сразу включать VPN после старта приложения">
            <Toggle
              checked={settings.autoConnect}
              onChange={(v) => void save({ autoConnect: v })}
            />
          </Row>
        </Section>

        <Section
          title="Новогоднее оформление"
          hint="Снег на карточках, колпак на кнопке, гирлянда и падающий снег. В «Авто» — с 1 декабря по 14 января."
        >
          <div className="grid grid-cols-4 gap-3">
            {NEW_YEAR_OPTIONS.map((o) => (
              <ModeCard
                key={o.mode}
                active={sanitizeNewYearMode(settings.newYearDecor) === o.mode}
                onClick={() => void save({ newYearDecor: o.mode })}
                title={o.title}
                desc={o.desc}
              />
            ))}
          </div>
        </Section>

        <Section
          title="Поддержка"
          hint="Чат поддержки — на странице «Поддержка». Ссылка ниже — запасной вариант «Написать в Telegram», если подписка не передаёт свою (https:// или tg://)."
        >
          <div className="flex gap-2">
            <Input
              mono
              placeholder="https://t.me/…"
              value={support}
              onChange={(e) => setSupport(e.target.value)}
            />
            <Button
              className="shrink-0"
              variant="secondary"
              disabled={!supportDirty}
              onClick={() =>
                void save({ supportUrl: support.trim() }, 'Ссылка поддержки сохранена')
              }
            >
              Сохранить
            </Button>
          </div>
          <div>
            <div className="mb-1.5 text-[11px] text-text-muted">Сервер чата поддержки</div>
            <div className="flex gap-2">
              <Input
                mono
                placeholder={DEFAULT_API_BASE}
                value={apiBase}
                onChange={(e) => setApiBase(e.target.value)}
              />
              <Button
                className="shrink-0"
                variant="secondary"
                disabled={!apiDirty}
                onClick={() =>
                  void save(
                    { apiBase: apiBase.trim() || DEFAULT_API_BASE },
                    'Адрес сервера поддержки сохранён'
                  )
                }
              >
                Сохранить
              </Button>
            </div>
          </div>
        </Section>

        <Section title="Обновления">
          <Row
            label="Версия приложения"
            hint="Проверяется сама при запуске и каждые 3 часа; новая версия скачивается в фоне"
          >
            <div className="flex shrink-0 items-center gap-3">
              <button
                className="text-[12px] font-medium text-accent-green hover:underline"
                onClick={() => setChangelog(true)}
              >
                Что нового
              </button>
              <span className="font-mono text-sm text-text-secondary">
                {version ? `v${version}` : '—'}
              </span>
            </div>
          </Row>
          <UpdaterRow />
          <ChangelogModal
            open={changelog}
            entries={CHANGELOG}
            onClose={() => setChangelog(false)}
          />
        </Section>

        <Section title="Диагностика" hint="Пригодится, если пишете в поддержку.">
          <Row
            label="Подробный журнал (для поддержки)"
            hint="Записывать каждое соединение. Включайте только по просьбе поддержки — журнал растёт очень быстро. Применится при следующем подключении."
          >
            <Toggle checked={settings.verboseLog} onChange={(v) => void save({ verboseLog: v })} />
          </Row>
          <Button variant="secondary" size="sm" onClick={() => void copyDiagnostics()}>
            <CopyIcon width={14} height={14} />
            Скопировать диагностику
          </Button>
        </Section>

        <DevVersionSection />
      </div>
    </div>
  )
}

/** «DevVersion»: the switch at the very bottom, consent / off dialogs, server deletion. */
function DevVersionSection() {
  const status = useDev((s) => s.status)
  const setStatus = useDev((s) => s.set)
  const [dialog, setDialog] = useState<'consent' | 'disable' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await fn()
      setDialog(null)
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const enable = (consentVersion: string): Promise<void> =>
    run(async () => {
      setStatus(await window.api.dev.enable({ accepted: true, consentVersion }))
      toast('DevVersion включён — спасибо! Новая вкладка «Статистика» слева', 'success')
    })
  const disable = (deleteRemote: boolean): Promise<void> =>
    run(async () => {
      const res = await window.api.dev.disable(deleteRemote)
      setStatus(res.status)
      if (res.deleteError) toast(`DevVersion выключен. ${res.deleteError}`, 'error')
      else if (deleteRemote) {
        toast(`DevVersion выключен, отправленные отчёты удалены: ${res.deleted ?? 0}`, 'success')
      } else toast('DevVersion выключен, данные на компьютере удалены', 'success')
    })
  const deleteRemote = (): Promise<void> =>
    run(async () => {
      const n = await window.api.dev.deleteRemote()
      toast(`Отправленные отчёты удалены: ${n}`, 'success')
    })

  return (
    <Section
      title="DevVersion"
      hint="Тестовая версия: приложение собирает и отправляет нам технические данные о работе сети, чтобы улучшать правила и качество соединения. Только с вашего согласия."
    >
      <Row
        label="DevVersion"
        hint={
          status.enabled
            ? `Включён${status.acceptedAt ? ` ${new Date(status.acceptedAt).toLocaleDateString('ru-RU')}` : ''}. Сбор и отправка — на вкладке «Статистика».`
            : 'Выключен. При включении покажем, что именно собирается.'
        }
      >
        <Toggle
          checked={status.enabled}
          disabled={busy}
          label="DevVersion"
          onChange={(v) => setDialog(v ? 'consent' : 'disable')}
        />
      </Row>
      {status.enabled && (
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => setDialog('delete')}>
          Удалить отправленные данные
        </Button>
      )}
      <DevConsentModal
        open={dialog === 'consent'}
        busy={busy}
        onCancel={() => setDialog(null)}
        onAccept={(v) => void enable(v)}
      />
      <DevDisableModal
        open={dialog === 'disable'}
        busy={busy}
        onCancel={() => setDialog(null)}
        onConfirm={(r) => void disable(r)}
      />
      <DevDeleteRemoteModal
        open={dialog === 'delete'}
        busy={busy}
        onCancel={() => setDialog(null)}
        onConfirm={() => void deleteRemote()}
      />
    </Section>
  )
}

const PING_OPTIONS: { mode: PingMode; title: string; desc: string }[] = [
  {
    mode: 'keepalive',
    title: 'Задержка',
    desc: 'Два запроса к сайту через сервер по одному соединению, считается второй — чистое время пути через VPN, без установки соединения. Как «Keepalive» в Happ.'
  },
  {
    mode: 'connect',
    title: 'С подключением',
    desc: 'Первый запрос целиком: вместе с установкой защищённого соединения. Цифры больше — так приложение считало до версии 0.5.2.'
  },
  {
    mode: 'tcp',
    title: 'До сервера (TCP)',
    desc: 'Время TCP-соединения с адресом сервера напрямую, без проверки VPN: сервер может отвечать, а VPN через него — нет. Для Hysteria2 (работает по UDP) недоступно.'
  }
]

const NEW_YEAR_OPTIONS: { mode: NewYearMode; title: string; desc: string }[] = [
  {
    mode: 'auto',
    title: 'Авто',
    desc: 'Полное оформление с 1 декабря по 14 января, в остальное время выключено.'
  },
  {
    mode: 'light',
    title: 'Лёгкое',
    desc: 'Снег на карточках, колпак, гирлянда и падающий снег — без картинок фона.'
  },
  {
    mode: 'full',
    title: 'Полное',
    desc: 'Всё из «Лёгкого», плюс зимний ночной фон, ёлка и кот на главной.'
  },
  { mode: 'off', title: 'Выкл', desc: 'Обычный вид приложения.' }
]

/** Settings → «Пинг»: what the server list measures and how long a server gets. */
function PingSection({
  settings,
  save
}: {
  settings: AppSettings
  save: (patch: Partial<AppSettings>) => Promise<void>
}) {
  const [timeout, setTimeoutSec] = useState(settings.pingTimeoutSec)
  useEffect(() => setTimeoutSec(settings.pingTimeoutSec), [settings.pingTimeoutSec])

  // numbers of another mode would mix in the list: they are measured again
  const forget = (): void => useServers.setState({ pings: {}, testedAt: null })
  const pickMode = (mode: PingMode): void => {
    if (mode === settings.pingMode) return
    void save({ pingMode: mode }).then(forget)
  }
  const commitTimeout = (): void => {
    if (timeout !== settings.pingTimeoutSec) void save({ pingTimeoutSec: timeout })
  }

  return (
    <Section
      title="Пинг"
      hint="Как проверяется задержка в списке серверов. Каждый сервер проверяется сам по себе, а не через выбранный."
    >
      <div className="grid grid-cols-3 gap-3">
        {PING_OPTIONS.map((o) => (
          <ModeCard
            key={o.mode}
            active={settings.pingMode === o.mode}
            onClick={() => pickMode(o.mode)}
            title={o.title}
            desc={o.desc}
          />
        ))}
      </div>
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-sm text-text-primary">Время ожидания ответа</span>
          <span className="font-mono text-sm tabular-nums text-text-secondary">{timeout} с</span>
        </div>
        <input
          type="range"
          aria-label="Время ожидания ответа, секунд"
          min={PING_TIMEOUT_MIN_S}
          max={PING_TIMEOUT_MAX_S}
          step={1}
          value={timeout}
          onChange={(e) => setTimeoutSec(Number(e.target.value))}
          onPointerUp={commitTimeout}
          onKeyUp={commitTimeout}
          onBlur={commitTimeout}
          className="w-full accent-accent-green"
        />
        <div className="text-[11px] text-text-faint">
          Не ответил за это время — в списке «нет ответа».
        </div>
      </div>
    </Section>
  )
}

function Section({
  title,
  hint,
  children
}: {
  title: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="mb-2.5 px-1">
        <div className="text-sm font-semibold text-text-primary">{title}</div>
        {hint && <div className="mt-0.5 text-[11px] text-text-muted">{hint}</div>}
      </div>
      <Card className="space-y-4 p-4">{children}</Card>
    </section>
  )
}

function Row({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="text-sm text-text-primary">{label}</div>
        {hint && <div className="text-[11px] text-text-faint">{hint}</div>}
      </div>
      {children}
    </div>
  )
}

/** The same control as at the bottom of the sidebar + when it last looked. */
function UpdaterRow() {
  const checkedAt = useUpdater((s) => s.state.checkedAt)
  return (
    <div className="flex items-center gap-4">
      <div className="w-64 shrink-0">
        <UpdateButton />
      </div>
      <span className="text-[11px] text-text-faint">
        Последняя проверка: {formatAgo(checkedAt)}
      </span>
    </div>
  )
}

const TUN_STATE_LABEL: Record<TunServiceInfo['state'], string> = {
  ok: 'установлена',
  missing: 'не установлена',
  outdated: 'нужно обновить (после обновления приложения)'
}

/** «Служба TUN»: one UAC prompt to install, then TUN connects without one. */
function TunServiceControls({ enabled }: { enabled: boolean }) {
  const state = useConnection((s) => s.state)
  const [info, setInfo] = useState<TunServiceInfo | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.api.tunService.status().then(setInfo)
  }, [])

  const run = async (op: 'install' | 'remove') => {
    setBusy(true)
    try {
      setInfo(await window.api.tunService[op]())
      toast(
        op === 'install'
          ? 'Служба TUN установлена — подключение без запроса прав'
          : 'Служба TUN удалена — права будут запрашиваться при каждом подключении',
        'success'
      )
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const connected = state === 'connected' || state === 'connecting'
  const hint = !enabled
    ? 'Выключена: Windows спрашивает права администратора при каждом подключении TUN.'
    : 'Задача Планировщика Windows запускает ядро (и LAN) с правами администратора без запроса. Файлы хранятся в защищённой папке ProgramData\\CipherWay.'

  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-border-subtle bg-bg-panel-alt px-3.5 py-3">
      <div className="min-w-0">
        <div className="text-sm text-text-primary">
          Служба TUN: {info ? TUN_STATE_LABEL[info.state] : '…'}
        </div>
        <div className="text-[11px] text-text-faint">{hint}</div>
      </div>
      {info?.state === 'ok' ? (
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          disabled={busy || connected}
          title={connected ? 'Сначала отключите VPN' : undefined}
          onClick={() => void run('remove')}
        >
          Удалить службу TUN
        </Button>
      ) : (
        <Button
          size="sm"
          className="shrink-0"
          disabled={busy || connected}
          title={connected ? 'Сначала отключите VPN' : undefined}
          onClick={() => void run('install')}
        >
          {info?.state === 'outdated' ? 'Обновить службу' : 'Установить службу'}
        </Button>
      )}
    </div>
  )
}

function ModeCard({
  active,
  onClick,
  title,
  desc
}: {
  active: boolean
  onClick: () => void
  title: string
  desc: string
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'rounded-2xl border p-4 text-left transition-all duration-200',
        active
          ? 'border-accent-green/50 bg-accent-green/[0.07]'
          : 'border-border-subtle bg-bg-panel-alt hover:border-border-default hover:bg-bg-elevated'
      )}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            'flex h-4 w-4 items-center justify-center rounded-full border-2 transition-colors',
            active ? 'border-accent-green' : 'border-text-faint'
          )}
        >
          {active && <span className="h-1.5 w-1.5 rounded-full bg-accent-green" />}
        </span>
        <span className="text-sm font-semibold text-text-primary">{title}</span>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-text-muted">{desc}</p>
    </button>
  )
}
