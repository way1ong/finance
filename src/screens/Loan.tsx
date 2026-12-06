import { useEffect, useMemo, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlan } from '../app/plan'
import { usePlanText } from '../app/planText'
import { useFormat } from '../app/queries'
import { goUp, navigate, withQuery } from '../app/router'
import { useSettled } from '../app/settled'
import { useToday } from '../app/today'
import { Notice } from '../components/Fields'
import { Icon } from '../components/Icon'
import { Page } from '../components/Page'
import { formatRate, longDate, shortDate } from '../lib/format'
import { loanPlan, type LoanPlanRow } from '../lib/loanPlan'
import { NO_DATA } from '../lib/percent'
import { setPlanItemEnd } from '../services/store'

const BACK = 'plan/items'
/** Скільки останніх сплачених платежів видно одразу. */
const DONE_SHOWN = 3
/** Скільки майбутніх платежів видно одразу й скільки додає «Показати ще». */
const AHEAD_SHOWN = 12
const AHEAD_STEP = 24

/**
 * Графік погашення кредиту: борг на сьогодні, скільки ще сплатити й коли останній платіж,
 * а нижче — кожен платіж із відсотками, зменшенням боргу й боргом після нього.
 * Усі числа рахує `lib/loanPlan.ts`.
 */
export function LoanScreen({ id }: { id: string }) {
  const { t, tn, locale } = useI18n()
  const plan = usePlan()
  const { categoryById } = useData()
  const fmt = useFormat()
  const today = useToday()
  const text = usePlanText()
  const [allDone, setAllDone] = useState(false)
  const [aheadShown, setAheadShown] = useState(AHEAD_SHOWN)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const settled = useSettled()

  const item = plan?.index.itemById.get(id)
  const result = useMemo(() => (plan && item ? loanPlan(item, plan.index, plan.ctx, today) : null), [plan, item, today])

  // Призупинений кредит графіка не має, але поверне його разом із платежем: про це екран і каже.
  const paused = Boolean(item?.loan && !item.active)
  // Графіка немає й не буде: платіж прибрали, він перестав бути кредитом або адреса застаріла. Такий екран веде назад.
  // Щойно створений кредит з'являється в плані на мить пізніше, ніж цей екран: цю мить екран чекає порожнім.
  const gone = Boolean(plan) && settled && !result && !paused
  useEffect(() => {
    if (gone) goUp(BACK)
  }, [gone])

  if (!plan || !item || !result) {
    return (
      <Page
        title={paused && item ? item.name : ''}
        back={BACK}
        actions={
          paused &&
          item && (
            <button type="button" className="icon-button" onClick={() => navigate(`plan/item/${item.id}`)} aria-label={t('loan.edit')}>
              <Icon name="edit" />
            </button>
          )
        }
      >
        {paused && <Notice kind="info">{t('loan.paused')}</Notice>}
      </Page>
    )
  }

  const { loan } = result
  const money = (amount: number) => fmt.moneyIn(amount, item.currency)
  const repaid = Math.max(0, loan.balance - result.debt)
  const progress = Math.min(1, repaid / loan.balance)
  const done = result.rows.slice(0, result.doneCount)
  const ahead = result.rows.slice(result.doneCount)
  const doneRows = allDone ? done : done.slice(-DONE_SHOWN)
  const aheadRows = ahead.slice(0, aheadShown)
  const payoff = result.payoffDate
  const endDate = result.payoffDueDate
  // Останню дату пропонують поставити, коли план триває довше за графік або не має кінця.
  const canSetEnd = endDate !== null && endDate !== item.endDate && (result.unneeded > 0 || item.endDate === null)

  const setEnd = async () => {
    if (!endDate) return
    setBusy(true)
    setFailed(false)
    try {
      await setPlanItemEnd(item.id, endDate)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const endButton = canSetEnd && payoff && (
    <button type="button" className="button button-small" disabled={busy} onClick={() => void setEnd()}>
      {t('loan.setEnd', { date: shortDate(payoff, locale, today) })}
    </button>
  )

  const row = (entry: LoanPlanRow) => {
    const { occurrence } = entry
    const status = text.describe(occurrence)
    const skipped = occurrence.status === 'skipped'
    return (
      <div key={occurrence.key} className="change-row">
        <span className="change-head">
          <span className="change-name">
            {shortDate(occurrence.date, locale, today)}
            {/* Сплачений рядок статусу не потребує: він стоїть у розділі «Сплачено». */}
            {(skipped || !entry.done) && status.status && status.tone !== 'plain' && (
              <span className={`loan-status tone-text tone-${status.tone}`}> · {status.status}</span>
            )}
          </span>
          <strong className="change-amount">{money(entry.payment)}</strong>
        </span>
        {skipped && <span className="change-note">{t('loan.row.skipped', { interest: money(entry.interest) })}</span>}
        <span className="change-cells">
          {!skipped && (
            <>
              <span className="change-cell">
                <small>{t('loan.cell.interest')}</small>
                <b>{money(entry.interest)}</b>
              </span>
              <span className="change-cell">
                <small>{t('loan.cell.principal')}</small>
                <b className={entry.principal < 0 ? 'neg' : undefined}>{money(entry.principal)}</b>
              </span>
            </>
          )}
          <span className="change-cell">
            <small>{t('loan.cell.balance')}</small>
            <b>{money(entry.balance)}</b>
          </span>
        </span>
      </div>
    )
  }

  return (
    <Page
      title={item.name}
      back={BACK}
      actions={
        <button
          type="button"
          className="icon-button"
          onClick={() => navigate(withQuery(`plan/item/${item.id}`, { from: 'loan' }))}
          aria-label={t('loan.edit')}
        >
          <Icon name="edit" />
        </button>
      }
    >
      <div className="card goal-head">
        <span className="goal-emoji">{categoryById.get(item.categoryId)?.emoji || '•'}</span>
        <div className="goal-head-main">
          <div className="bar-head">
            <span>{t('loan.repaidOf', { done: money(repaid), total: money(loan.balance) })}</span>
            <span className="bar-values">
              <strong>{fmt.percent(progress)}</strong>
            </span>
          </div>
          <span className="bar">
            <span style={{ width: `${Math.max(progress > 0 ? 2 : 0, progress * 100)}%` }} />
          </span>
          <span className="row-detail">
            {t('loan.terms', { amount: money(loan.balance), date: longDate(loan.date, locale), rate: formatRate(loan.rate, locale) })}
          </span>
        </div>
      </div>

      <div className="summary">
        <div className="card metric">
          <span className="metric-label">{t('loan.metric.debt')}</span>
          <strong className="metric-value">{money(result.debt)}</strong>
        </div>
        <div className="card metric">
          <span className="metric-label">{t('loan.metric.payoff')}</span>
          <strong className="metric-value">{payoff ? shortDate(payoff, locale, today) : NO_DATA}</strong>
          {!result.closed && (
            <span className={`metric-note${payoff ? '' : ' neg'}`}>
              {payoff ? tn('loan.paymentsLeft', result.leftCount) : t('loan.notEnough')}
            </span>
          )}
        </div>
        {/* Погашений кредит уже нічого не просить сплатити: лишається тільки підсумок сплаченого. */}
        {!result.closed && (
          <div className={`card metric${result.doneCount > 0 ? '' : ' metric-wide'}`}>
            <span className="metric-label">{t('loan.metric.left')}</span>
            <strong className="metric-value">{money(result.left)}</strong>
            {result.remaining > 0 ? (
              <span className="metric-note neg">{t('loan.leftDebt', { amount: money(result.remaining) })}</span>
            ) : (
              <span className="metric-note">{t('loan.ofWhichInterest', { amount: money(result.leftInterest) })}</span>
            )}
          </div>
        )}
        {result.doneCount > 0 && (
          <div className={`card metric${result.closed ? ' metric-wide' : ''}`}>
            <span className="metric-label">{t('loan.metric.paid')}</span>
            <strong className="metric-value">{money(result.paid)}</strong>
            <span className="metric-note">{t('loan.ofWhichInterest', { amount: money(result.paidInterest) })}</span>
          </div>
        )}
      </div>

      {result.closed && payoff && (
        <div className="card callout callout-long" role="status">
          <span className="callout-icon ok">
            <Icon name="check" />
          </span>
          <div className="callout-main">
            <strong>{t('loan.closedTitle')}</strong>
            <p>
              {t('loan.closedText', { date: longDate(payoff, locale) })}
              {result.unneeded > 0 && ` ${tn('loan.closedMore', result.unneeded)}`}
            </p>
            {endButton}
          </div>
        </div>
      )}

      {result.growing && (
        <div className="card callout callout-danger callout-long" role="status">
          <span className="callout-icon">
            <Icon name="warning" />
          </span>
          <div className="callout-main">
            <strong>{t('loan.growingTitle')}</strong>
            <p>{t('loan.growing')}</p>
          </div>
        </div>
      )}

      {!result.growing && result.shortfall !== 'none' && (
        <div className={`card callout callout-long${result.shortfall === 'large' ? ' callout-danger' : ''}`} role="status">
          <span className="callout-icon">
            <Icon name="warning" />
          </span>
          <div className="callout-main">
            <strong>{t('loan.shortfallTitle')}</strong>
            <p>{t(`loan.shortfall.${result.shortfall}`, { amount: money(result.remaining) })}</p>
          </div>
        </div>
      )}

      {!result.closed && payoff && result.unneeded > 0 && (
        <div className="card callout callout-long" role="status">
          <span className="callout-icon">
            <Icon name="info" />
          </span>
          <div className="callout-main">
            <strong>{t('loan.earlyTitle')}</strong>
            <p>{tn('loan.earlyText', result.unneeded, { date: longDate(payoff, locale) })}</p>
            {endButton}
          </div>
        </div>
      )}

      {!result.closed && payoff && item.endDate === null && (
        <div className="card callout callout-long" role="status">
          <span className="callout-icon">
            <Icon name="info" />
          </span>
          <div className="callout-main">
            <strong>{t('loan.noEndTitle')}</strong>
            <p>{t('loan.noEndText', { date: longDate(payoff, locale) })}</p>
            {endButton}
          </div>
        </div>
      )}

      {result.sameDay > 0 && (
        <div className="card callout callout-long" role="status">
          <span className="callout-icon">
            <Icon name="info" />
          </span>
          <div className="callout-main">
            <strong>{t('loan.sameDayTitle')}</strong>
            <p>{t('loan.sameDayText', { date: longDate(loan.date, locale) })}</p>
          </div>
        </div>
      )}

      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      {done.length > 0 && (
        <section className="section">
          <div className="section-title-row">
            <h2 className="section-title">{t('loan.section.done')}</h2>
          </div>
          {done.length > doneRows.length && (
            <button type="button" className="button button-plain button-large loan-earlier" onClick={() => setAllDone(true)}>
              {t('loan.earlier')}
            </button>
          )}
          <div className="card loan-rows">{doneRows.map(row)}</div>
        </section>
      )}

      {ahead.length > 0 && (
        <section className="section">
          <div className="section-title-row">
            <h2 className="section-title">{t('loan.section.ahead')}</h2>
          </div>
          <div className="card loan-rows">{aheadRows.map(row)}</div>
          {ahead.length > aheadRows.length && (
            <button type="button" className="button button-plain button-large merge-more" onClick={() => setAheadShown(aheadShown + AHEAD_STEP)}>
              {t('common.showMore')}
            </button>
          )}
        </section>
      )}

      <p className="section-hint loan-note">{t('loan.note')}</p>
    </Page>
  )
}
