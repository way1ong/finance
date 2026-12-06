import { useCallback, useState } from 'react'
import { useI18n } from '../app/i18n'
import { useLocal } from '../app/queries'
import { Notice } from '../components/Fields'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { PIN_SLOTS, PinCheck, PinPad } from '../components/PinEntry'
import { PIN_MAX, PIN_MIN, RELOCK_SECONDS, isValidPin } from '../lib/pin'
import { isStoredPin, removePin, setPin, toAttempts } from '../services/lock'

type Step =
  | { name: 'menu' }
  /** Перед зміною чи вимкненням треба ввести чинний PIN. */
  | { name: 'current'; then: 'change' | 'remove' }
  | { name: 'new' }
  | { name: 'repeat'; pin: string }

type Done = 'set' | 'changed' | 'removed'

/** «Ще → PIN»: увімкнути, змінити чи вимкнути PIN на цьому телефоні. */
export function PinScreen() {
  const { t } = useI18n()
  const stored = useLocal<unknown>('pin')
  const attempts = useLocal<unknown>('pinAttempts')
  const [step, setStep] = useState<Step>({ name: 'menu' })
  const [done, setDone] = useState<Done | null>(null)
  const [draft, setDraft] = useState('')
  const [mismatch, setMismatch] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // Чи PIN уже був, коли почали вводити новий: від цього залежить, «увімкнено» чи «змінено».
  const [replacing, setReplacing] = useState(false)

  const go = (next: Step) => {
    setDraft('')
    setFailed(false)
    setStep(next)
  }
  const onDigit = useCallback((digit: string) => setDraft((value) => (value.length < PIN_MAX ? value + digit : value)), [])
  const onBack = useCallback(() => setDraft((value) => value.slice(0, -1)), [])

  if (stored === undefined || attempts === undefined) {
    return (
      <Page title={t('more.pin')} back="more">
        {null}
      </Page>
    )
  }
  const pin = isStoredPin(stored) ? stored : null

  const run = async (action: () => Promise<void>, result: Done) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      setDone(result)
      go({ name: 'menu' })
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const start = (next: Step) => {
    setDone(null)
    setMismatch(false)
    setReplacing(pin !== null)
    go(next)
  }

  const confirmRepeat = (first: string) => {
    if (draft !== first) {
      setMismatch(true)
      go({ name: 'new' })
      return
    }
    void run(() => setPin(first), replacing ? 'changed' : 'set')
  }

  if (step.name === 'menu') {
    return (
      <Page title={t('more.pin')} back="more">
        {done && <Notice kind="success">{t(`pin.done.${done}`)}</Notice>}
        <Section hint={t('pin.about', { seconds: RELOCK_SECONDS })}>
          {pin ? (
            <>
              <ListRow icon="lock" label={t('pin.on')} detail={t('pin.onDetail', { n: pin.length })} />
              <ListRow icon="edit" label={t('pin.change')} chevron onClick={() => start({ name: 'current', then: 'change' })} />
              <ListRow icon="trash" label={t('pin.remove')} chevron onClick={() => start({ name: 'current', then: 'remove' })} />
            </>
          ) : (
            <ListRow icon="lock" label={t('pin.enable')} chevron onClick={() => start({ name: 'new' })} />
          )}
        </Section>
        <Notice>{t('pin.warning')}</Notice>
      </Page>
    )
  }

  const cancel = () => go({ name: 'menu' })

  if (step.name === 'current') {
    return (
      <Page title={t('more.pin')} back="more">
        <div className="card pin-card">
          <h2>{t('pin.enterCurrent')}</h2>
          {pin && (
            <PinCheck
              pin={pin}
              attempts={toAttempts(attempts)}
              onPass={() => (step.then === 'remove' ? void run(removePin, 'removed') : go({ name: 'new' }))}
            />
          )}
          {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
          <button type="button" className="button button-plain" disabled={busy} onClick={cancel}>
            {t('common.cancel')}
          </button>
        </div>
      </Page>
    )
  }

  const repeating = step.name === 'repeat'
  const ready = isValidPin(draft)
  return (
    <Page title={t('more.pin')} back="more">
      <div className="card pin-card">
        <h2>{t(repeating ? 'pin.repeat' : 'pin.enterNew')}</h2>
        <PinPad filled={draft.length} slots={repeating ? step.pin.length : PIN_SLOTS} disabled={busy} onDigit={onDigit} onBack={onBack} />
        <p className={`pin-message${mismatch && !repeating && draft === '' ? ' error' : ''}`} role="alert">
          {repeating ? '' : mismatch && draft === '' ? t('pin.mismatch') : t('pin.lengthHint', { min: PIN_MIN, max: PIN_MAX })}
        </p>
        {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
        <div className="pin-actions">
          <button type="button" className="button button-plain" disabled={busy} onClick={cancel}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="button"
            disabled={busy || (repeating ? draft.length !== step.pin.length : !ready)}
            onClick={() => {
              if (repeating) confirmRepeat(step.pin)
              else {
                setMismatch(false)
                go({ name: 'repeat', pin: draft })
              }
            }}
          >
            {t(repeating ? 'common.save' : 'common.next')}
          </button>
        </div>
      </div>
    </Page>
  )
}
