import { useEffect, useRef, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlanText } from '../app/planText'
import { useFormat } from '../app/queries'
import { navigate, withQuery } from '../app/router'
import { useToday } from '../app/today'
import { amountToText } from '../lib/amountInput'
import { shortDate } from '../lib/format'
import { decimalsOf, parseAmount } from '../lib/money'
import { isOpen, type PlanOccurrence } from '../lib/plan'
import { shiftWeekend } from '../lib/schedule'
import { saveOccurrence, type OccurrencePatch } from '../services/store'
import { TextInput } from './Fields'
import { Icon } from './Icon'

/**
 * Рази планових платежів списком. Дотик до рядка відкриває дії з цим разом:
 * сплачено, перенести, інша сума, пропустити. Статус і підпис рахує `lib/plan.ts` і `usePlanText`.
 */
export function OccurrenceList({ occurrences }: { occurrences: readonly PlanOccurrence[] }) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  // Раз, що зник зі списку (його перенесли в інший місяць), закриває й своє вікно.
  const active = occurrences.find((occurrence) => occurrence.key === openKey)
  return (
    <>
      {occurrences.map((occurrence) => (
        <OccurrenceRow key={occurrence.key} occurrence={occurrence} onClick={() => setOpenKey(occurrence.key)} />
      ))}
      {active && <OccurrenceDialog occurrence={active} onClose={() => setOpenKey(null)} />}
    </>
  )
}

/** Сума разу зі знаком: у базовій валюті, а для валюти без курсу — у валюті платежу. */
function useOccurrenceAmount() {
  const fmt = useFormat()
  const { household } = useData()
  return (occurrence: PlanOccurrence) => {
    const { item, amount, baseAmount } = occurrence
    const income = item.kind === 'income'
    const sign = income ? 'always' : 'auto'
    const signed = (value: number) => (income ? value : -value)
    return {
      main: baseAmount === null ? fmt.moneyIn(signed(amount), item.currency, sign) : fmt.money(signed(baseAmount), sign),
      // Поруч із перерахованою сумою видно й ту, що стоїть у плані у своїй валюті.
      original:
        baseAmount !== null && item.currency !== household.baseCurrency && occurrence.status !== 'paid'
          ? fmt.moneyIn(amount, item.currency)
          : null,
    }
  }
}

function OccurrenceRow({ occurrence, onClick }: { occurrence: PlanOccurrence; onClick: () => void }) {
  const { categoryById } = useData()
  const text = usePlanText()
  const amountOf = useOccurrenceAmount()
  const { item } = occurrence
  const info = text.describe(occurrence)
  const amount = amountOf(occurrence)
  return (
    <button type="button" className={`tx-row plan-row tone-${info.tone}`} onClick={onClick}>
      <span className="tx-emoji">{categoryById.get(item.categoryId)?.emoji || '•'}</span>
      <span className="tx-main">
        <span className="tx-title">{item.name}</span>
        <span className="tx-sub">{info.sub}</span>
      </span>
      <span className={`tx-amount ${item.kind}`}>
        <span>{amount.main}</span>
        {amount.original && <small>{amount.original}</small>}
      </span>
    </button>
  )
}

function OccurrenceDialog({ occurrence, onClose }: { occurrence: PlanOccurrence; onClose: () => void }) {
  const { t, locale } = useI18n()
  const fmt = useFormat()
  const today = useToday()
  const text = usePlanText()
  const amountOf = useOccurrenceAmount()
  const { item, dueDate } = occurrence
  const income = item.kind === 'income'
  const decimals = decimalsOf(item.currency)
  const [amountOpen, setAmountOpen] = useState(false)
  const [amountText, setAmountText] = useState(() => amountToText(occurrence.amount, decimals, locale))
  const [amountInvalid, setAmountInvalid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const change = async (patch: OccurrencePatch) => {
    setBusy(true)
    setFailed(false)
    try {
      await saveOccurrence(item.id, dueDate, patch)
      onClose()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const saveAmount = () => {
    const amount = parseAmount(amountText, decimals)
    if (amount === null || amount <= 0) return setAmountInvalid(true)
    void change({ amount })
  }

  const info = text.describe(occurrence)
  const amount = amountOf(occurrence)
  const open = isOpen(occurrence)
  const scheduled = shiftWeekend(dueDate, item.schedule.weekendShift)
  const changed = occurrence.moved || occurrence.customAmount

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={item.name} onClick={(e) => e.stopPropagation()}>
        <h2>{item.name}</h2>
        <div className="dialog-text">
          <p>
            <strong className={`dialog-amount ${item.kind}`}>{amount.main}</strong>
            {amount.original && ` · ${amount.original}`}
          </p>
          <p className={`tone-text tone-${info.tone}`}>{info.sub}</p>
          {changed && open && <p>{t('plan.action.bySchedule', { date: shortDate(scheduled, locale, today) })}</p>}
        </div>

        {open && (
          <button
            type="button"
            className="button button-large"
            disabled={busy}
            onClick={() => navigate(withQuery('records/new', { plan: item.id, due: dueDate }))}
          >
            {t(income ? 'plan.action.receive' : 'plan.action.pay')}
          </button>
        )}

        <div className="dialog-list">
          {open && (
            <>
              <label className="dialog-action cover">
                <span>{t('plan.action.move')}</span>
                <Icon name="chevron" size={18} />
                <input
                  type="date"
                  aria-label={t('plan.action.move')}
                  value={occurrence.date}
                  disabled={busy}
                  onClick={(e) => {
                    // На комп'ютері прозоре поле саме календар не відкриває.
                    try {
                      e.currentTarget.showPicker?.()
                    } catch {
                      // Системний календар відкриється звичним способом.
                    }
                  }}
                  onChange={(e) => {
                    if (e.target.value && e.target.value !== occurrence.date) void change({ date: e.target.value })
                  }}
                />
              </label>
              <button type="button" className="dialog-action" disabled={busy} aria-expanded={amountOpen} onClick={() => setAmountOpen(!amountOpen)}>
                <span>{t('plan.action.amount')}</span>
                <Icon name={amountOpen ? 'up' : 'down'} size={18} />
              </button>
              {amountOpen && (
                <div className="dialog-inline">
                  <div className="input-row">
                    <TextInput
                      value={amountText}
                      inputMode="decimal"
                      aria-label={t('plan.action.amountLabel', { currency: item.currency })}
                      autoFocus
                      enterKeyHint="done"
                      onChange={(e) => {
                        setAmountInvalid(false)
                        setAmountText(e.target.value)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveAmount()
                      }}
                    />
                    <button type="button" className="button" disabled={busy} onClick={saveAmount}>
                      {t('common.save')}
                    </button>
                  </div>
                  <span className="field-hint">{t('plan.action.amountLabel', { currency: item.currency })}</span>
                  {amountInvalid && (
                    <span className="field-error" role="alert">
                      {t('plan.form.amountInvalid')}
                    </span>
                  )}
                </div>
              )}
              <button type="button" className="dialog-action" disabled={busy} onClick={() => void change({ skipped: true })}>
                <span>{t('plan.action.skip')}</span>
              </button>
              {changed && (
                <button type="button" className="dialog-action" disabled={busy} onClick={() => void change({ date: null, amount: null })}>
                  <span>{t('plan.action.reset')}</span>
                  <Icon name="undo" size={18} />
                </button>
              )}
            </>
          )}
          {occurrence.status === 'skipped' && (
            <button type="button" className="dialog-action" disabled={busy} onClick={() => void change({ skipped: false })}>
              <span>{t('plan.action.unskip')}</span>
              <Icon name="undo" size={18} />
            </button>
          )}
          {occurrence.paid.map((record) => (
            <button key={record.id} type="button" className="dialog-action" onClick={() => navigate(`records/${record.id}`)}>
              <span>
                {t('plan.action.openRecord')}
                {occurrence.paid.length > 1 && `: ${shortDate(record.date, locale, today)}, ${fmt.money(record.baseAmount)}`}
              </span>
              <Icon name="chevron" size={18} />
            </button>
          ))}
          <button type="button" className="dialog-action" onClick={() => navigate(`plan/item/${item.id}`)}>
            <span>{t('plan.action.openItem')}</span>
            <Icon name="chevron" size={18} />
          </button>
        </div>

        {failed && (
          <p className="field-error" role="alert">
            {t('common.saveFailed')}
          </p>
        )}
        <div className="dialog-actions">
          <button ref={closeRef} type="button" className="button button-plain" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
