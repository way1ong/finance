import { useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { goUp, navigate } from '../app/router'
import { useToday } from '../app/today'
import { ConfirmDialog } from '../components/Dialog'
import { Field, Notice, Select, TextInput } from '../components/Fields'
import { Icon } from '../components/Icon'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { isIsoDate } from '../lib/date'
import { currencyName, formatRate, longDate, shortDate } from '../lib/format'
import type { Rate } from '../lib/model'
import { CURRENCY_CATALOG, normalizeRate } from '../lib/money'
import { rateHistory, rateOn } from '../lib/rates'
import { addRate, deleteRate, updateHousehold } from '../services/store'

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

export function CurrenciesScreen() {
  const { t, locale } = useI18n()
  const { household, rates } = useData()
  const today = useToday()
  const base = household.baseCurrency
  const others = household.currencies.filter((c) => c !== base)
  const addable = CURRENCY_CATALOG.map((c) => c.code).filter((c) => !household.currencies.includes(c))

  const add = async (code: string) => {
    if (!code) return
    await updateHousehold({ currencies: [...household.currencies, code] })
    navigate(`more/currencies/${code}`)
  }

  return (
    <Page title={t('more.currencies')} back="more">
      <Section title={t('currencies.base')} hint={t('currencies.baseHint')}>
        <ListRow label={base} detail={capitalize(currencyName(base, locale))} />
      </Section>

      <Section title={t('currencies.list')} hint={t('currencies.listHint', { base })}>
        {others.map((code) => {
          const rate = rateOn(rates, code, today)
          return (
            <ListRow
              key={code}
              label={code}
              detail={capitalize(currencyName(code, locale))}
              value={
                rate ? (
                  t('currencies.rateLine', { currency: code, rate: `${formatRate(rate.rate, locale)} ${base}` })
                ) : (
                  <span className="warn">{t('currencies.noRate')}</span>
                )
              }
              chevron
              onClick={() => navigate(`more/currencies/${code}`)}
            />
          )
        })}
        {others.length === 0 && <ListRow label={t('currencies.none')} disabled />}
      </Section>

      {addable.length > 0 && (
        <section className="section">
          <Field label={t('currencies.add')}>
            <Select
              value=""
              options={[
                { value: '', label: '—' },
                ...addable.map((code) => ({ value: code, label: `${code} · ${currencyName(code, locale)}` })),
              ]}
              onChange={(code) => void add(code)}
            />
          </Field>
        </section>
      )}
    </Page>
  )
}

export function CurrencyScreen({ code }: { code: string }) {
  const { t, locale } = useI18n()
  const { household, rates } = useData()
  const today = useToday()
  const base = household.baseCurrency
  const [rateText, setRateText] = useState('')
  const [fromDate, setFromDate] = useState(today)
  const [invalid, setInvalid] = useState(false)
  const [toDelete, setToDelete] = useState<Rate | null>(null)

  if (!/^[A-Z]{3}$/.test(code) || code === base) {
    return (
      <Page title={t('more.currencies')} back="more/currencies">
        <Notice kind="error">{t('common.notFound')}</Notice>
      </Page>
    )
  }

  const history = rateHistory(rates, code)
  const listed = household.currencies.includes(code)

  const add = async () => {
    if (!normalizeRate(rateText) || !isIsoDate(fromDate)) return setInvalid(true)
    setInvalid(false)
    await addRate(code, fromDate, rateText)
    // Валюта, для якої вводять курс, має бути в списку форми запису.
    if (!listed) await updateHousehold({ currencies: [...household.currencies, code] })
    setRateText('')
  }

  const remove = async () => {
    await updateHousehold({ currencies: household.currencies.filter((c) => c !== code) })
    goUp('more/currencies')
  }

  return (
    <Page title={`${code} · ${currencyName(code, locale)}`} back="more/currencies">
      <Section title={t('currencies.addRate')}>
        <div className="form-fields in-card">
          <Field
            label={t('currencies.rate')}
            hint={t('currencies.rateHint', { base, currency: code })}
            error={invalid ? t('currencies.invalidRate') : undefined}
          >
            <TextInput
              value={rateText}
              inputMode="decimal"
              placeholder="0"
              enterKeyHint="done"
              onChange={(e) => setRateText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          </Field>
          <Field label={t('currencies.from')}>
            <input
              className="input"
              type="date"
              value={fromDate}
              onChange={(e) => {
                if (e.target.value) setFromDate(e.target.value)
              }}
            />
          </Field>
          <button type="button" className="button" onClick={() => void add()}>
            {t('currencies.addRate')}
          </button>
        </div>
      </Section>

      <Section title={t('currencies.history')} hint={t('currencies.historyHint')}>
        {history.map((rate) => (
          <ListRow
            key={rate.id}
            label={t('currencies.rateLine', { currency: code, rate: `${formatRate(rate.rate, locale)} ${base}` })}
            detail={t('currencies.since', { date: longDate(rate.fromDate, locale) })}
            trailing={
              <button
                type="button"
                className="icon-button danger"
                aria-label={`${t('common.delete')}: ${shortDate(rate.fromDate, locale, today)}`}
                onClick={() => setToDelete(rate)}
              >
                <Icon name="trash" size={20} />
              </button>
            }
          />
        ))}
        {history.length === 0 && <ListRow label={t('currencies.noHistory')} disabled />}
      </Section>

      {listed && (
        <Section hint={t('currencies.removeHint')}>
          <ListRow label={<span className="danger-text">{t('currencies.remove')}</span>} onClick={() => void remove()} />
        </Section>
      )}

      {toDelete && (
        <ConfirmDialog
          title={t('currencies.deleteRateTitle')}
          confirmLabel={t('common.delete')}
          danger
          onCancel={() => setToDelete(null)}
          onConfirm={() => {
            void deleteRate(toDelete.id)
            setToDelete(null)
          }}
        >
          {t('currencies.deleteRateText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
