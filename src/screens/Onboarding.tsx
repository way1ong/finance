import { useRef, useState, type ReactNode } from 'react'
import type { SetupState } from '../app/data'
import { useI18n } from '../app/i18n'
import { useLocal } from '../app/queries'
import { useSettings } from '../app/settings'
import { useToday } from '../app/today'
import { Avatar } from '../components/Avatar'
import { Field, Notice, Select, TextInput } from '../components/Fields'
import { FilePasswordDialog } from '../components/FilePasswordDialog'
import { Icon } from '../components/Icon'
import { ListRow } from '../components/ListRow'
import { MemberFields } from '../components/MemberFields'
import { UpdateBanner } from '../components/UpdateBanner'
import { currencyName } from '../lib/format'
import { LANGUAGES } from '../lib/language'
import { defaultEmoji, groupMembers, nextColor } from '../lib/members'
import type { MemberKind } from '../lib/model'
import { CURRENCY_CATALOG, DEFAULT_BASE_CURRENCY, decimalsOf, parseAmount, parseSignedAmount } from '../lib/money'
import { MONTH_START_MAX, MONTH_START_MIN } from '../lib/month'
import { checkImport, checkImportFile, IMPORT_ACCEPT, restoreFromFile, setExportPassword, type ImportCheck } from '../services/exchange'
import { chooseMe, createMe, startFresh } from '../services/onboarding'
import type { MemberInput } from '../services/store'
import { importErrorKey, type LockedFile } from './Exchange'

const PEOPLE: readonly MemberKind[] = ['adult', 'child']
const DAYS = Array.from({ length: MONTH_START_MAX - MONTH_START_MIN + 1 }, (_, i) => String(MONTH_START_MIN + i))
const STEPS = ['me', 'family', 'settings'] as const
type Step = 'welcome' | (typeof STEPS)[number]

const newMember = (kind: MemberKind, taken: readonly { color: string }[]): MemberInput => ({
  name: '',
  kind,
  emoji: defaultEmoji(kind),
  color: nextColor(taken),
})

/** Перший запуск: нова база або відновлення з файлу; після відновлення — вибір «хто я». */
export function Onboarding({ state }: { state: SetupState }) {
  return (
    <main className="onboarding">
      <UpdateBanner />
      {state.household ? <WhoStep state={state} /> : <FreshFlow />}
    </main>
  )
}

function StepHeader({ title, lead, onBack, step }: { title: string; lead: string; onBack?: () => void; step?: number }) {
  const { t } = useI18n()
  return (
    <header className="onboarding-header">
      <div className="onboarding-bar">
        {onBack ? (
          <button type="button" className="icon-button" onClick={onBack} aria-label={t('common.back')}>
            <Icon name="back" />
          </button>
        ) : (
          <span />
        )}
        {step !== undefined && <span className="onboarding-step">{t('onboarding.step', { n: step, total: STEPS.length })}</span>}
      </div>
      <h1>{title}</h1>
      <p>{lead}</p>
    </header>
  )
}

function FreshFlow() {
  const { t, lang, locale } = useI18n()
  const { setLanguage } = useSettings()
  const today = useToday()
  const fileInput = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>('welcome')
  const [me, setMe] = useState<MemberInput>(() => newMember('adult', []))
  const [others, setOthers] = useState<MemberInput[]>([])
  const [draft, setDraft] = useState<MemberInput | null>(null)
  const [nameMissing, setNameMissing] = useState(false)
  const [baseCurrency, setBaseCurrency] = useState(DEFAULT_BASE_CURRENCY)
  const [monthStartDay, setMonthStartDay] = useState('1')
  const [balanceText, setBalanceText] = useState('')
  const [openingDate, setOpeningDate] = useState(today)
  const [reserveText, setReserveText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState<LockedFile | null>(null)

  const go = (next: Step) => {
    setError(null)
    setNameMissing(false)
    setStep(next)
    window.scrollTo(0, 0)
  }

  const onFile = async (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ''
    if (!file) return
    setError(null)
    setBusy(true)
    try {
      await restore(await checkImportFile(file))
    } catch {
      setError(t('exchange.errorInvalid'))
    } finally {
      setBusy(false)
    }
  }

  /** Відновлює дані з перевіреного файлу; зашифрований файл спершу питає пароль. */
  const restore = async (check: ImportCheck) => {
    if (check.ok) {
      await restoreFromFile(check.file)
      setLocked(null)
    } else if (check.reason === 'password') {
      setLocked({ text: check.text, tried: check.tried })
    } else {
      setLocked(null)
      setError(t(importErrorKey(check)))
    }
  }

  const unlock = async (password: string, remember: boolean) => {
    if (!locked) return
    setBusy(true)
    try {
      const check = await checkImport(locked.text, password)
      if (check.ok && remember) await setExportPassword(password)
      await restore(check)
    } catch {
      setLocked(null)
      setError(t('exchange.errorInvalid'))
    } finally {
      setBusy(false)
    }
  }

  const finish = async () => {
    const decimals = decimalsOf(baseCurrency)
    const hasBalance = balanceText.trim() !== ''
    const balance = hasBalance ? parseSignedAmount(balanceText, decimals) : 0
    const reserveFund = reserveText.trim() === '' ? 0 : parseAmount(reserveText, decimals)
    if (balance === null || reserveFund === null) return setError(t('household.invalidAmount'))
    setError(null)
    setBusy(true)
    try {
      await startFresh({
        me,
        others,
        baseCurrency,
        monthStartDay: Number(monthStartDay),
        openingBalance: balance,
        // Без залишку дата не потрібна: її можна вказати пізніше разом із залишком.
        openingDate: hasBalance ? openingDate || null : null,
        reserveFund,
      })
    } catch {
      setError(t('common.saveFailed'))
      setBusy(false)
    }
  }

  let body: ReactNode
  if (step === 'welcome') {
    body = (
      <>
        <div className="install-langs" role="radiogroup" aria-label={t('language.title')}>
          {LANGUAGES.map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={l === lang}
              className={l === lang ? 'active' : ''}
              onClick={() => void setLanguage(l)}
            >
              {t(`lang.${l}`)}
            </button>
          ))}
        </div>
        <div className="onboarding-hero">
          <img className="install-icon" src="/icons/icon-192.png" width={96} height={96} alt="" />
          <h1>{t('onboarding.welcome')}</h1>
          <p>{t('onboarding.lead')}</p>
        </div>
        <div className="form-actions">
          <button type="button" className="button button-large" disabled={busy} onClick={() => go('me')}>
            {t('onboarding.start')}
          </button>
          <button type="button" className="button button-plain button-large" disabled={busy} onClick={() => fileInput.current?.click()}>
            {t('onboarding.restore')}
          </button>
        </div>
        <p className="section-hint">{t('onboarding.restoreHint')}</p>
        <input
          ref={fileInput}
          type="file"
          accept={IMPORT_ACCEPT}
          hidden
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
        {locked && (
          <FilePasswordDialog
            tried={locked.tried}
            hasOwn={false}
            busy={busy}
            onSubmit={(password, remember) => void unlock(password, remember)}
            onCancel={() => setLocked(null)}
          />
        )}
      </>
    )
  } else if (step === 'me') {
    body = (
      <>
        <StepHeader title={t('onboarding.meTitle')} lead={t('onboarding.meLead')} onBack={() => go('welcome')} step={1} />
        <div className="form-fields">
          <MemberFields value={me} onChange={setMe} kinds={PEOPLE} autoFocus nameMissing={nameMissing} />
        </div>
        <div className="form-actions">
          <button
            type="button"
            className="button button-large"
            onClick={() => (me.name.trim() ? go('family') : setNameMissing(true))}
          >
            {t('common.next')}
          </button>
        </div>
      </>
    )
  } else if (step === 'family') {
    const addDraft = () => {
      if (!draft) return
      if (!draft.name.trim()) return setNameMissing(true)
      setOthers([...others, draft])
      setDraft(null)
      setNameMissing(false)
    }
    body = (
      <>
        <StepHeader title={t('onboarding.familyTitle')} lead={t('onboarding.familyLead')} onBack={() => go('me')} step={2} />
        <div className="card">
          <ListRow leading={<Avatar member={me} />} label={me.name.trim()} detail={`${t(`memberKind.${me.kind}`)} · ${t('members.me')}`} />
          {others.map((member, i) => (
            <ListRow
              key={i}
              leading={<Avatar member={member} />}
              label={member.name.trim()}
              detail={t(`memberKind.${member.kind}`)}
              trailing={
                <button
                  type="button"
                  className="icon-button danger"
                  aria-label={`${t('common.remove')}: ${member.name.trim()}`}
                  onClick={() => setOthers(others.filter((_, j) => j !== i))}
                >
                  <Icon name="close" size={20} />
                </button>
              }
            />
          ))}
        </div>

        {draft ? (
          <>
            <div className="form-fields">
              <MemberFields value={draft} onChange={setDraft} autoFocus nameMissing={nameMissing} />
            </div>
            <div className="form-actions row-actions">
              <button
                type="button"
                className="button button-plain"
                onClick={() => {
                  setDraft(null)
                  setNameMissing(false)
                }}
              >
                {t('common.cancel')}
              </button>
              <button type="button" className="button" onClick={addDraft}>
                {t('common.add')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="form-actions row-actions">
              <button type="button" className="button button-plain" onClick={() => setDraft(newMember('adult', [me, ...others]))}>
                {t('members.addPerson')}
              </button>
              <button type="button" className="button button-plain" onClick={() => setDraft(newMember('pet', [me, ...others]))}>
                {t('members.addPet')}
              </button>
            </div>
            <div className="form-actions">
              <button type="button" className="button button-large" onClick={() => go('settings')}>
                {t('common.next')}
              </button>
            </div>
          </>
        )}
      </>
    )
  } else {
    body = (
      <>
        <StepHeader title={t('onboarding.settingsTitle')} lead={t('onboarding.settingsLead')} onBack={() => go('family')} step={3} />
        <div className="form-fields">
          <Field label={t('onboarding.currency')} hint={t('onboarding.currencyHint')}>
            <Select
              value={baseCurrency}
              options={CURRENCY_CATALOG.map((c) => ({ value: c.code, label: `${c.code} · ${currencyName(c.code, locale)}` }))}
              onChange={setBaseCurrency}
            />
          </Field>
          <Field label={t('household.monthStartDay')} hint={t('onboarding.monthStartHint')}>
            <Select value={monthStartDay} options={DAYS.map((d) => ({ value: d, label: d }))} onChange={setMonthStartDay} />
          </Field>
          <Field label={`${t('household.openingBalance')}, ${baseCurrency}`} hint={t('onboarding.openingHint')}>
            <TextInput
              value={balanceText}
              inputMode="decimal"
              placeholder="0"
              enterKeyHint="done"
              onChange={(e) => setBalanceText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          </Field>
          <Field label={t('household.openingDate')}>
            <input className="input" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
          </Field>
          <Field label={`${t('household.reserve')}, ${baseCurrency}`} hint={t('onboarding.reserveHint')}>
            <TextInput
              value={reserveText}
              inputMode="decimal"
              placeholder="0"
              enterKeyHint="done"
              onChange={(e) => setReserveText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          </Field>
        </div>
        <div className="form-actions">
          <button type="button" className="button button-large" disabled={busy} onClick={() => void finish()}>
            {t('onboarding.finish')}
          </button>
        </div>
      </>
    )
  }

  return (
    <>
      {body}
      {error && <Notice kind="error">{error}</Notice>}
    </>
  )
}

/** Дані вже є (відновлено з файлу), але на цьому телефоні ще не вибрано «хто я». */
function WhoStep({ state }: { state: SetupState }) {
  const { t } = useI18n()
  const people = groupMembers(state.members).people
  // Хто створив файл, з якого відновлено дані: вибрати його — означає, що це власна копія.
  const fileAuthor = useLocal<string>('restoredFrom')
  const [creating, setCreating] = useState(people.length === 0)
  const [value, setValue] = useState<MemberInput>(() => newMember('adult', state.members))
  const [nameMissing, setNameMissing] = useState(false)
  const [failed, setFailed] = useState(false)

  const create = async () => {
    if (!value.name.trim()) return setNameMissing(true)
    try {
      await createMe(value)
    } catch {
      setFailed(true)
    }
  }

  if (creating) {
    return (
      <>
        <StepHeader
          title={t('onboarding.meTitle')}
          lead={t('onboarding.meLead')}
          onBack={people.length > 0 ? () => setCreating(false) : undefined}
        />
        <div className="form-fields">
          <MemberFields value={value} onChange={setValue} kinds={PEOPLE} autoFocus nameMissing={nameMissing} />
        </div>
        {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
        <div className="form-actions">
          <button type="button" className="button button-large" onClick={() => void create()}>
            {t('onboarding.finish')}
          </button>
        </div>
      </>
    )
  }

  return (
    <>
      <StepHeader title={t('onboarding.whoTitle')} lead={t('onboarding.whoLead')} />
      <div className="card">
        {people.map((member) => (
          <ListRow
            key={member.id}
            leading={<Avatar member={member} />}
            label={member.name}
            detail={
              member.id === fileAuthor
                ? `${t(`memberKind.${member.kind}`)} · ${t('onboarding.fileAuthor')}`
                : t(`memberKind.${member.kind}`)
            }
            chevron
            onClick={() => void chooseMe(member.id)}
          />
        ))}
        <ListRow icon="plus" label={t('onboarding.notListed')} onClick={() => setCreating(true)} />
      </div>
      {people.some((member) => member.id === fileAuthor) && <p className="section-hint">{t('onboarding.whoHint')}</p>}
    </>
  )
}
