import { useEffect, useMemo, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useFormat, useLedger } from '../app/queries'
import { navigate, withQuery } from '../app/router'
import { useToday } from '../app/today'
import { useViewMonth } from '../app/viewMonth'
import { SHARED_EMOJI } from '../components/Avatar'
import { SelectChip } from '../components/Chip'
import { Fab } from '../components/Fab'
import { Icon } from '../components/Icon'
import { MonthNav } from '../components/MonthNav'
import { Page } from '../components/Page'
import { TxRow } from '../components/TxRow'
import { UNRECORDED_CATEGORY_ID, UNRECORDED_EMOJI } from '../lib/balance'
import { buildTree } from '../lib/categories'
import { clampDate } from '../lib/date'
import { dayLabel } from '../lib/format'
import { sortMembers } from '../lib/members'
import { KINDS, RHYTHMS, type Kind, type Rhythm } from '../lib/model'
import { filterTransactions, groupByDay, inRange, isFilterActive, totals, type Filter } from '../lib/transactions'

const PAGE = 150
const SEARCH_DELAY_MS = 400
const SHARED = 'shared'

type Query = Record<string, string>

/** Фільтри живуть в адресі: після повернення з форми запису список лишається тим самим. */
function readFilter(query: Query): Filter {
  return {
    kind: (KINDS as readonly string[]).includes(query.kind ?? '') ? (query.kind as Kind) : undefined,
    categoryId: query.type || undefined,
    rhythm: (RHYTHMS as readonly string[]).includes(query.rhythm ?? '') ? (query.rhythm as Rhythm) : undefined,
    member: query.member ? { id: query.member === SHARED ? null : query.member } : undefined,
    text: query.q || undefined,
  }
}

export function Records({ query }: { query: Query }) {
  const { t, tn, locale, categoryName } = useI18n()
  const { categories, members, categoryById } = useData()
  const { range } = useViewMonth()
  const fmt = useFormat()
  const today = useToday()
  // Разом із незареєстрованими транзакціями: у списку вони стоять у день своєї звірки.
  const ledger = useLedger()
  const all = ledger?.entries
  const [limit, setLimit] = useState(PAGE)
  // Пошук діє одразу, а в адресу потрапляє із затримкою: браузери обмежують частоту її змін.
  const [search, setSearch] = useState(query.q ?? '')

  const filter = useMemo(() => ({ ...readFilter(query), text: search.trim() || undefined }), [query, search])
  const allTime = query.scope === 'all'
  const setQuery = (patch: Query) => {
    setLimit(PAGE)
    navigate(withQuery('records', { ...query, q: search, ...patch }), { replace: true, keepScroll: true })
  }

  useEffect(() => {
    if ((query.q ?? '') === search) return
    const timer = setTimeout(() => navigate(withQuery('records', { ...query, q: search }), { replace: true, keepScroll: true }), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [search, query])

  const view = useMemo(() => {
    if (!all) return null
    const scoped = allTime ? all : inRange(all, range.from, range.to)
    const filtered = filterTransactions(scoped, filter, categories, (id) =>
      id === UNRECORDED_CATEGORY_ID ? t('unrecorded.type') : categoryName(categoryById.get(id)),
    )
    return { days: groupByDay(filtered), sum: totals(filtered), count: filtered.length, any: scoped.length > 0 }
  }, [all, allTime, range.from, range.to, filter, categories, categoryById, categoryName, t])

  const unrecordedLabel = `${UNRECORDED_EMOJI} ${t('unrecorded.type')}`
  // Умовний тип є у фільтрі, лише коли звірка знайшла різницю або він уже вибраний.
  const hasUnrecorded = ledger ? ledger.unrecorded.some((item) => item.delta !== 0) : false
  const typeOptions = useMemo(() => {
    const options = [{ value: '', label: t('common.all') }]
    for (const kind of filter.kind ? [filter.kind] : KINDS) {
      for (const node of buildTree(categories, kind, { includeArchived: true })) {
        options.push({ value: node.category.id, label: `${node.category.emoji} ${categoryName(node.category)}` })
        for (const child of node.children) options.push({ value: child.id, label: `   ${child.emoji} ${categoryName(child)}` })
      }
    }
    if (hasUnrecorded || filter.categoryId === UNRECORDED_CATEGORY_ID) {
      options.push({ value: UNRECORDED_CATEGORY_ID, label: unrecordedLabel })
    }
    return options
  }, [categories, filter.kind, filter.categoryId, hasUnrecorded, unrecordedLabel, categoryName, t])

  const memberOptions = [
    { value: '', label: t('common.all') },
    { value: SHARED, label: `${SHARED_EMOJI} ${t('common.shared')}` },
    ...sortMembers(members).map((m) => ({ value: m.id, label: `${m.emoji} ${m.name}` })),
  ]
  const selectedType = filter.categoryId ? categoryById.get(filter.categoryId) : undefined
  const active = isFilterActive(filter)

  // Новий запис із відкритого минулого чи майбутнього місяця отримує дату з цього місяця.
  const newDate = clampDate(today, range.from, range.to)

  let shown = 0
  return (
    <Page header={allTime ? <h1>{t('records.allTime')}</h1> : <MonthNav />}>
      <div className="search">
        <Icon name="search" size={18} />
        <input
          type="search"
          value={search}
          placeholder={t('records.search')}
          aria-label={t('records.search')}
          enterKeyHint="search"
          onChange={(e) => {
            setLimit(PAGE)
            setSearch(e.target.value)
          }}
        />
      </div>

      <div className="chips chips-scroll">
        <SelectChip
          label={t('records.scope')}
          value={allTime ? 'all' : ''}
          active={allTime}
          options={[
            { value: '', label: t('records.scopeMonth') },
            { value: 'all', label: t('records.scopeAll') },
          ]}
          onChange={(scope) => setQuery({ scope })}
        />
        <SelectChip
          label={t('records.filterKind')}
          value={filter.kind ?? ''}
          active={Boolean(filter.kind)}
          text={filter.kind ? t(`kinds.${filter.kind}`) : t('records.filterKind')}
          options={[{ value: '', label: t('common.all') }, ...KINDS.map((k) => ({ value: k as string, label: t(`kinds.${k}`) }))]}
          onChange={(kind) => setQuery({ kind, type: '' })}
        />
        <SelectChip
          label={t('records.filterType')}
          value={filter.categoryId ?? ''}
          active={Boolean(filter.categoryId)}
          text={
            filter.categoryId === UNRECORDED_CATEGORY_ID
              ? unrecordedLabel
              : selectedType
                ? `${selectedType.emoji} ${categoryName(selectedType)}`
                : t('records.filterType')
          }
          options={typeOptions}
          onChange={(type) => setQuery({ type })}
        />
        <SelectChip
          label={t('records.filterMember')}
          value={query.member ?? ''}
          active={Boolean(filter.member)}
          text={filter.member ? undefined : t('records.filterMember')}
          options={memberOptions}
          onChange={(member) => setQuery({ member })}
        />
        <SelectChip
          label={t('records.filterRhythm')}
          value={filter.rhythm ?? ''}
          active={Boolean(filter.rhythm)}
          text={filter.rhythm ? t(`rhythmShort.${filter.rhythm}`) : t('records.filterRhythm')}
          options={[{ value: '', label: t('common.all') }, ...RHYTHMS.map((r) => ({ value: r as string, label: t(`rhythm.${r}`) }))]}
          onChange={(rhythm) => setQuery({ rhythm })}
        />
      </div>

      {view && view.count > 0 && (
        <p className="list-summary">
          <span>{tn('records.count', view.count)}</span>
          {view.sum.income > 0 && <span className="pos">{fmt.money(view.sum.income, 'always')}</span>}
          {view.sum.expense > 0 && <span>{fmt.money(-view.sum.expense)}</span>}
        </p>
      )}

      {view && view.count === 0 && (
        <div className="card empty">
          <p>{view.any || active ? t('records.emptyFiltered') : t('records.empty')}</p>
          {active && (
            <button
              type="button"
              className="button button-small"
              onClick={() => {
                setSearch('')
                navigate(withQuery('records', { scope: query.scope }), { replace: true, keepScroll: true })
              }}
            >
              {t('records.reset')}
            </button>
          )}
        </div>
      )}

      {view?.days.map((day) => {
        if (shown >= limit) return null
        const items = day.items.slice(0, limit - shown)
        shown += items.length
        return (
          <section className="section" key={day.date}>
            <div className="section-title-row">
              <h2 className="section-title">
                {dayLabel(day.date, today, locale, { today: t('common.today'), yesterday: t('common.yesterday') })}
              </h2>
              <span className={`day-net${day.net > 0 ? ' pos' : ''}`}>{fmt.money(day.net, 'always')}</span>
            </div>
            <div className="card">
              {items.map((tx) => (
                <TxRow key={tx.id} tx={tx} />
              ))}
            </div>
          </section>
        )
      })}

      {view && view.count > limit && (
        <button type="button" className="button button-plain button-large" onClick={() => setLimit(limit + PAGE)}>
          {t('common.showMore')}
        </button>
      )}

      <Fab
        label={t('overview.add')}
        onClick={() =>
          navigate(
            withQuery('records/new', {
              kind: filter.kind,
              date: allTime || newDate === today ? undefined : newDate,
            }),
          )
        }
      />
    </Page>
  )
}
