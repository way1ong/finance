import { useEffect, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useViewMonth } from '../app/viewMonth'
import { Avatar } from '../components/Avatar'
import { Field, Notice, Select, TextInput } from '../components/Fields'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { amountToText } from '../lib/amountInput'
import { dateRange, monthTitle } from '../lib/format'
import { groupMembers } from '../lib/members'
import { decimalsOf, parseSignedAmount } from '../lib/money'
import { MONTH_START_MAX, MONTH_START_MIN, addMonths, budgetMonthRange, setMonthStart, startDayFor } from '../lib/month'
import { chooseMe } from '../services/onboarding'
import { updateHousehold } from '../services/store'

const DAYS = Array.from({ length: MONTH_START_MAX - MONTH_START_MIN + 1 }, (_, i) => String(MONTH_START_MIN + i))
const ALL_HISTORY = ''

/** Повідомлення «Збережено», що зникає саме. */
function useSavedFlag(): [boolean, () => void] {
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(false), 2500)
    return () => clearTimeout(timer)
  }, [saved])
  return [saved, () => setSaved(true)]
}

export function HouseholdScreen() {
  const { t } = useI18n()
  const { members, me } = useData()
  const people = groupMembers(members).people

  return (
    <Page title={t('more.household')} back="more">
      <OpeningSection />
      <MonthStartSection />
      <Section title={t('household.me')} hint={t('household.meHint')}>
        {people.map((member) => (
          <ListRow
            key={member.id}
            leading={<Avatar member={member} />}
            label={member.name}
            selected={member.id === me.id}
            onClick={() => void chooseMe(member.id)}
          />
        ))}
      </Section>
    </Page>
  )
}

function OpeningSection() {
  const { t, locale } = useI18n()
  const { household } = useData()
  const decimals = decimalsOf(household.baseCurrency)
  const [text, setText] = useState(() =>
    household.openingBalance === 0 ? '' : amountToText(household.openingBalance, decimals, locale),
  )
  const [date, setDate] = useState(household.openingDate ?? '')
  const [invalid, setInvalid] = useState(false)
  const [saved, markSaved] = useSavedFlag()

  const balance = text.trim() === '' ? 0 : parseSignedAmount(text, decimals)
  const changed = balance !== household.openingBalance || (date || null) !== household.openingDate

  const save = async () => {
    if (balance === null) return setInvalid(true)
    setInvalid(false)
    await updateHousehold({ openingBalance: balance, openingDate: date || null })
    markSaved()
  }

  return (
    <Section title={t('household.opening')} hint={t('household.openingHint')}>
      <div className="form-fields in-card">
        <Field
          label={`${t('household.openingBalance')}, ${household.baseCurrency}`}
          error={invalid && balance === null ? t('household.invalidAmount') : undefined}
        >
          <span className="input-row">
            <TextInput
              value={text}
              inputMode="decimal"
              placeholder="0"
              enterKeyHint="done"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
            <button
              type="button"
              className="button button-plain sign-button"
              aria-label={t('household.sign')}
              onClick={() => setText((value) => (/^\s*[-−–]/.test(value) ? value.replace(/^\s*[-−–]\s*/, '') : `-${value.trim()}`))}
            >
              ±
            </button>
          </span>
        </Field>
        <Field label={t('household.openingDate')}>
          <span className="input-row">
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <button type="button" className="button button-plain" disabled={!date} onClick={() => setDate('')}>
              {t('household.noDate')}
            </button>
          </span>
        </Field>
        <button type="button" className="button" disabled={!changed} onClick={() => void save()}>
          {t('common.save')}
        </button>
        {saved && <Notice kind="success">{t('household.saved')}</Notice>}
      </div>
    </Section>
  )
}

function MonthStartSection() {
  const { t, locale } = useI18n()
  const { monthStarts } = useData()
  const { current } = useViewMonth()
  const [day, setDay] = useState(() => String(startDayFor(current, monthStarts)))
  const [from, setFrom] = useState(current)
  const [saved, markSaved] = useSavedFlag()

  // Після збереження поточний місяць може стати іншим; вибраний лишається у списку.
  const fromMonths = [...new Set([current, addMonths(current, 1), ...(from === ALL_HISTORY ? [] : [from])])].sort()
  const rules = setMonthStart(monthStarts, from === ALL_HISTORY ? null : from, Number(day))
  const changed = JSON.stringify(rules) !== JSON.stringify(monthStarts)
  const anchor = from === ALL_HISTORY ? current : from
  const preview = [addMonths(anchor, -1), anchor, addMonths(anchor, 1)].map((month) => {
    const range = budgetMonthRange(month, rules)
    return { month, text: `${monthTitle(month, locale)}: ${dateRange(range.from, range.to, locale)}` }
  })

  const save = async () => {
    await updateHousehold({ monthStarts: rules })
    markSaved()
  }

  return (
    <Section title={t('household.monthStart')} hint={t('household.monthStartHint')}>
      <div className="form-fields in-card">
        <Field label={t('household.monthStartDay')}>
          <Select value={day} options={DAYS.map((d) => ({ value: d, label: d }))} onChange={setDay} />
        </Field>
        <Field label={t('household.monthStartFrom')}>
          <Select
            value={from}
            options={[
              ...fromMonths.map((month) => ({ value: month, label: monthTitle(month, locale) })),
              { value: ALL_HISTORY, label: t('household.monthStartAll') },
            ]}
            onChange={setFrom}
          />
        </Field>
        <div className="preview" aria-label={t('household.monthPreview')}>
          <span className="field-label">{t('household.monthPreview')}</span>
          {preview.map((line) => (
            <span key={line.month}>{line.text}</span>
          ))}
        </div>
        <button type="button" className="button" disabled={!changed} onClick={() => void save()}>
          {t('common.save')}
        </button>
        {saved && <Notice kind="success">{t('household.saved')}</Notice>}
      </div>
    </Section>
  )
}
