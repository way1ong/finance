import { useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useBalanceCheck, useFormat, useLedger, type Ledger } from '../app/queries'
import { goUp, navigate } from '../app/router'
import { useToday } from '../app/today'
import { ConfirmDialog } from '../components/Dialog'
import { Field, Notice, TextInput } from '../components/Fields'
import { Icon } from '../components/Icon'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { amountToText } from '../lib/amountInput'
import { UNRECORDED_EMOJI, balanceOn } from '../lib/balance'
import { LIMITS } from '../lib/exchange'
import { dateTime, longDate, shortDate } from '../lib/format'
import type { BalanceCheck } from '../lib/model'
import { decimalsOf, parseSignedAmount } from '../lib/money'
import { deleteBalanceCheck, saveBalanceCheck } from '../services/store'

const HOUSEHOLD = 'more/household'
const CHECKS = 'more/household/check'

/**
 * Звірка залишку: скільки грошей є насправді. Без `id` — нова звірка про «зараз» і список
 * попередніх; з `id` — правка суми й примітки наявної або її видалення.
 */
export function BalanceCheckScreen({ id }: { id?: string }) {
  const { t } = useI18n()
  const existing = useBalanceCheck(id)
  const ledger = useLedger()
  const title = id ? t('check.edit') : t('check.title')
  const back = id ? CHECKS : HOUSEHOLD

  if (existing === undefined || !ledger) {
    return (
      <Page title={title} back={back}>
        {null}
      </Page>
    )
  }
  if (id && (!existing || existing.deleted)) {
    return (
      <Page title={title} back={back}>
        <Notice kind="error">{t('check.notFound')}</Notice>
      </Page>
    )
  }
  return <CheckForm key={id ?? 'new'} existing={existing} ledger={ledger} />
}

function CheckForm({ existing, ledger }: { existing: BalanceCheck | null; ledger: Ledger }) {
  const { t, locale } = useI18n()
  const { household, memberById } = useData()
  const fmt = useFormat()
  const today = useToday()
  const decimals = decimalsOf(household.baseCurrency)
  const [text, setText] = useState(() => (existing ? amountToText(existing.amount, decimals, locale) || '0' : ''))
  const [note, setNote] = useState(existing?.note ?? '')
  const [invalid, setInvalid] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const deltaOf = new Map(ledger.unrecorded.map((item) => [item.check.id, item]))
  // Залишок за записами на мить звірки: для нової — зараз, для наявної — яким він був тоді.
  const expected = existing
    ? (deltaOf.get(existing.id)?.expected ?? null)
    : balanceOn(household, ledger.transactions, ledger.checks, today)
  const notStarted = !existing && household.openingDate !== null && household.openingDate > today
  const actual = text.trim() === '' ? null : parseSignedAmount(text, decimals)
  const delta = actual !== null && expected !== null ? actual - expected : null
  const changed = !existing || actual !== existing.amount || note.trim() !== existing.note
  const canSave = text.trim() !== '' && changed && !saving && !notStarted

  const save = async () => {
    if (actual === null) return setInvalid(true)
    setInvalid(false)
    setFailed(false)
    setSaving(true)
    try {
      await saveBalanceCheck({ amount: actual, note }, existing?.id)
      goUp(existing ? CHECKS : HOUSEHOLD)
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }

  const deltaText = (value: number) => (value === 0 ? t('check.matched') : t('check.diff', { amount: fmt.money(value, 'always') }))
  const author = (memberId: string | null) => (memberId && memberById.get(memberId)?.name) || t('common.unknown')
  // Найновіші зверху; звірка до початку обліку не діє, але лишається в списку, щоб її можна було прибрати.
  const history = [...ledger.checks].sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
  )

  return (
    <Page
      title={existing ? t('check.edit') : t('check.title')}
      back={existing ? CHECKS : HOUSEHOLD}
      actions={
        existing && (
          <button type="button" className="icon-button danger" onClick={() => setConfirmDelete(true)} aria-label={t('common.delete')}>
            <Icon name="trash" />
          </button>
        )
      }
    >
      {!existing && <p className="page-lead">{t('check.lead')}</p>}

      <Section hint={existing ? undefined : t('check.hint')}>
        {existing && <ListRow label={t('check.when')} value={dateTime(existing.createdAt, locale)} />}
        {expected !== null && <ListRow label={t('check.expected')} value={fmt.money(expected)} />}
        <div className="form-fields in-card">
          {notStarted && <Notice>{t('check.notStarted', { date: longDate(household.openingDate!, locale) })}</Notice>}
          {existing && expected === null && <Notice>{t('check.inactive')}</Notice>}
          <Field
            label={`${t('check.actual')}, ${household.baseCurrency}`}
            error={invalid && actual === null ? t('household.invalidAmount') : undefined}
          >
            <span className="input-row">
              <TextInput
                value={text}
                inputMode="decimal"
                placeholder="0"
                enterKeyHint="done"
                disabled={notStarted}
                onChange={(e) => {
                  setInvalid(false)
                  setText(e.target.value)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
              />
              <button
                type="button"
                className="button button-plain sign-button"
                aria-label={t('household.sign')}
                disabled={notStarted}
                onClick={() => setText((value) => (/^\s*[-−–]/.test(value) ? value.replace(/^\s*[-−–]\s*/, '') : `-${value.trim()}`))}
              >
                ±
              </button>
            </span>
          </Field>
          {delta !== null && (
            <p className={`check-diff${delta < 0 ? ' neg' : delta > 0 ? ' pos' : ''}`} role="status">
              {delta === 0
                ? t('check.match')
                : delta < 0
                  ? t('check.less', { amount: fmt.money(-delta) })
                  : t('check.more', { amount: fmt.money(delta) })}
            </p>
          )}
          {!existing && expected !== null && text.trim() === '' && !notStarted && (
            <button type="button" className="link check-same" onClick={() => setText(amountToText(expected, decimals, locale) || '0')}>
              {t('check.same')}
            </button>
          )}
          <Field label={t('form.note')}>
            <TextInput
              value={note}
              maxLength={LIMITS.note}
              enterKeyHint="done"
              disabled={notStarted}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          </Field>
          <button type="button" className="button" disabled={!canSave} onClick={() => void save()}>
            {existing ? t('common.save') : t('check.save')}
          </button>
          {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
        </div>
      </Section>

      {existing && (
        <p className="form-meta">
          {t('check.madeBy', { name: author(existing.createdBy), time: dateTime(existing.createdAt, locale) })}
          {existing.updatedAt !== existing.createdAt && (
            <>
              <br />
              {t('form.updatedBy', { name: author(existing.updatedBy), time: dateTime(existing.updatedAt, locale) })}
            </>
          )}
        </p>
      )}

      {!existing && history.length > 0 && (
        <Section title={t('check.history')}>
          {history.map((check) => {
            const item = deltaOf.get(check.id)
            return (
              <ListRow
                key={check.id}
                leading={<span className="tx-emoji">{UNRECORDED_EMOJI}</span>}
                label={shortDate(check.date, locale, today)}
                detail={[item ? deltaText(item.delta) : t('check.inactive'), check.note].filter(Boolean).join(' · ')}
                value={fmt.money(check.amount)}
                chevron
                onClick={() => navigate(`${CHECKS}/${check.id}`)}
              />
            )
          })}
        </Section>
      )}

      {confirmDelete && existing && (
        <ConfirmDialog
          title={t('check.deleteTitle')}
          confirmLabel={t('common.delete')}
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            void deleteBalanceCheck(existing.id).then(() => goUp(CHECKS))
          }}
        >
          {t('check.deleteText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
