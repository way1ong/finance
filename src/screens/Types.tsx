import { useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { goUp, navigate, withQuery } from '../app/router'
import { SHARED_EMOJI } from '../components/Avatar'
import { ConfirmDialog } from '../components/Dialog'
import { EmojiPicker } from '../components/EmojiPicker'
import { Field, FieldGroup, Notice, Select, TextInput } from '../components/Fields'
import { Icon } from '../components/Icon'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { Segmented } from '../components/Segmented'
import { CATEGORY_EMOJI, buildTree, canBecomeChild, parentOptions } from '../lib/categories'
import { LIMITS } from '../lib/exchange'
import { selectableMembers } from '../lib/members'
import { KINDS, RHYTHMS, type Category, type Kind, type Rhythm } from '../lib/model'
import { moveCategory, removeCategory, restoreCategory, saveCategory } from '../services/store'

const kindOf = (value: string | undefined): Kind => (value === 'income' ? 'income' : 'expense')

export function TypesScreen({ query }: { query: Record<string, string> }) {
  const { t, categoryName } = useI18n()
  const { categories, categoryById, memberById } = useData()
  const kind = kindOf(query.kind)
  const tree = buildTree(categories, kind)
  const archived = categories
    .filter((c) => c.archived && c.kind === kind)
    .map((c) => ({ category: c, parent: c.parentId ? categoryById.get(c.parentId) : undefined }))

  const detail = (category: Category) => {
    const member = memberById.get(category.defaultMemberId ?? '')
    return [t(`rhythmShort.${category.defaultRhythm}`), member ? `${member.emoji} ${member.name}` : null].filter(Boolean).join(' · ')
  }

  const row = (category: Category, index: number, count: number, child: boolean) => (
    <ListRow
      key={category.id}
      leading={
        <>
          {child && <span className="row-indent" />}
          <span className="tx-emoji">{category.emoji || '•'}</span>
        </>
      }
      label={categoryName(category)}
      detail={detail(category)}
      onClick={() => navigate(`more/types/${category.id}`)}
      trailing={
        <>
          <button
            type="button"
            className="icon-button"
            disabled={index === 0}
            aria-label={`${t('types.up')}: ${categoryName(category)}`}
            onClick={() => void moveCategory(category.id, -1)}
          >
            <Icon name="up" size={20} />
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={index === count - 1}
            aria-label={`${t('types.down')}: ${categoryName(category)}`}
            onClick={() => void moveCategory(category.id, 1)}
          >
            <Icon name="down" size={20} />
          </button>
        </>
      }
    />
  )

  return (
    <Page
      title={t('more.types')}
      back="more"
      actions={
        <button
          type="button"
          className="icon-button"
          aria-label={t('types.add')}
          onClick={() => navigate(withQuery('more/types/new', { kind }))}
        >
          <Icon name="plus" />
        </button>
      }
    >
      <section className="section">
        <Segmented<Kind>
          label={t('records.filterKind')}
          value={kind}
          onChange={(next) => navigate(withQuery('more/types', { kind: next }), { replace: true, keepScroll: true })}
          options={KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
        />
      </section>

      <Section hint={t('types.hint')}>
        {tree.flatMap((node, i) => [
          row(node.category, i, tree.length, false),
          ...node.children.map((child, j) => row(child, j, node.children.length, true)),
        ])}
        <ListRow icon="plus" label={t('types.add')} onClick={() => navigate(withQuery('more/types/new', { kind }))} />
      </Section>

      {archived.length > 0 && (
        <Section title={t('types.archive')}>
          {archived.map(({ category, parent }) => (
            <ListRow
              key={category.id}
              leading={<span className="tx-emoji">{category.emoji || '•'}</span>}
              label={`${parent ? `${categoryName(parent)} · ` : ''}${categoryName(category)}`}
              onClick={() => navigate(`more/types/${category.id}`)}
              trailing={
                <button type="button" className="button button-small button-plain" onClick={() => void restoreCategory(category.id)}>
                  {t('common.restore')}
                </button>
              }
            />
          ))}
        </Section>
      )}
    </Page>
  )
}

export function TypeFormScreen({ id, query }: { id?: string; query: Record<string, string> }) {
  const { t, categoryName } = useI18n()
  const { categories, categoryById, members } = useData()
  const existing = id ? categoryById.get(id) : undefined
  const queryParent = existing ? undefined : categoryById.get(query.parent ?? '')
  const fromParent = queryParent && !queryParent.parentId ? queryParent : undefined

  const [kind, setKind] = useState<Kind>(existing?.kind ?? fromParent?.kind ?? kindOf(query.kind))
  const [name, setName] = useState(existing?.name ?? '')
  const [emoji, setEmoji] = useState(existing?.emoji ?? fromParent?.emoji ?? CATEGORY_EMOJI[0]!)
  const [parentId, setParentId] = useState<string | null>(existing ? existing.parentId : (fromParent?.id ?? null))
  const [rhythm, setRhythm] = useState<Rhythm>(existing?.defaultRhythm ?? fromParent?.defaultRhythm ?? 'variable')
  const [memberId, setMemberId] = useState<string | null>(existing?.defaultMemberId ?? null)
  const [nameMissing, setNameMissing] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  const back = withQuery('more/types', { kind: kind === 'income' ? 'income' : undefined })

  if (id && !existing) {
    return (
      <Page title={t('types.edit')} back="more/types">
        <Notice kind="error">{t('common.notFound')}</Notice>
      </Page>
    )
  }

  // Початковий тип без власної назви показує переклад; власна назва його замінює.
  const presetName = existing?.presetKey ? categoryName({ ...existing, name: null }) : null
  const children = existing ? (buildTree(categories, existing.kind).find((n) => n.category.id === existing.id)?.children ?? []) : []
  const canHaveParent = !existing || canBecomeChild(categories, existing.id)
  const parents = parentOptions(categories, kind, existing?.id ?? null)
  const currentParent = parentId ? categoryById.get(parentId) : undefined
  const parentChoices = [
    { value: '', label: t('types.topLevel') },
    ...(currentParent && !parents.includes(currentParent) ? [currentParent] : []).concat(parents).map((c) => ({
      value: c.id,
      label: `${c.emoji} ${categoryName(c)}`,
    })),
  ]
  const memberChoices = [
    { value: '', label: `${SHARED_EMOJI} ${t('common.shared')}` },
    ...selectableMembers(members, memberId).map((m) => ({ value: m.id, label: `${m.emoji} ${m.name}` })),
  ]

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      goUp(back)
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const save = () => {
    if (!name.trim() && !presetName) return setNameMissing(true)
    void run(() =>
      saveCategory({ name: name.trim() || null, emoji, kind, parentId, defaultRhythm: rhythm, defaultMemberId: memberId }, existing?.id),
    )
  }

  const title = existing ? t('types.edit') : parentId ? t('types.newSub') : t('types.new')

  return (
    <Page title={title} back={back}>
      {existing?.archived && <Notice>{t('types.archivedHint')}</Notice>}

      <div className="form-fields">
        {!existing && !fromParent && (
          <FieldGroup label={t('records.filterKind')}>
            <Segmented<Kind>
              label={t('records.filterKind')}
              value={kind}
              onChange={(next) => {
                setKind(next)
                setParentId(null)
              }}
              options={KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
            />
          </FieldGroup>
        )}

        <Field
          label={t('types.name')}
          hint={presetName ? t('types.presetHint', { name: presetName }) : undefined}
          error={nameMissing && !name.trim() ? t('types.nameRequired') : undefined}
        >
          <TextInput
            value={name}
            maxLength={LIMITS.name}
            placeholder={presetName ?? ''}
            autoFocus={!existing}
            autoCapitalize="sentences"
            enterKeyHint="done"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        </Field>

        <FieldGroup label={t('types.emoji')}>
          <EmojiPicker value={emoji} options={CATEGORY_EMOJI} onChange={setEmoji} />
        </FieldGroup>

        {canHaveParent && (
          <Field label={t('types.parent')}>
            <Select value={parentId ?? ''} options={parentChoices} onChange={(next) => setParentId(next || null)} />
          </Field>
        )}

        <Field label={t('types.rhythm')}>
          <Select<Rhythm> value={rhythm} options={RHYTHMS.map((r) => ({ value: r, label: t(`rhythm.${r}`) }))} onChange={setRhythm} />
        </Field>

        <Field label={t('types.member')}>
          <Select value={memberId ?? ''} options={memberChoices} onChange={(next) => setMemberId(next || null)} />
        </Field>
      </div>

      {existing && !existing.parentId && !existing.archived && (
        <Section title={t('types.subtypes')}>
          {children.map((child) => (
            <ListRow
              key={child.id}
              leading={<span className="tx-emoji">{child.emoji || '•'}</span>}
              label={categoryName(child)}
              chevron
              onClick={() => navigate(`more/types/${child.id}`)}
            />
          ))}
          <ListRow
            icon="plus"
            label={t('types.addSub')}
            onClick={() => navigate(withQuery('more/types/new', { parent: existing.id }))}
          />
        </Section>
      )}

      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      <div className="form-actions">
        <button type="button" className="button button-large" disabled={busy} onClick={save}>
          {t('common.save')}
        </button>
        {existing?.archived && (
          <button type="button" className="button button-plain button-large" disabled={busy} onClick={() => void run(() => restoreCategory(existing.id))}>
            {t('common.restore')}
          </button>
        )}
        {existing && !existing.archived && (
          <button type="button" className="button button-plain button-danger button-large" disabled={busy} onClick={() => setConfirmRemove(true)}>
            {t('common.remove')}
          </button>
        )}
      </div>

      {confirmRemove && existing && (
        <ConfirmDialog
          title={t('types.removeTitle')}
          confirmLabel={t('common.remove')}
          danger
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => {
            setConfirmRemove(false)
            void run(() => removeCategory(existing.id))
          }}
        >
          {t('types.removeText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
