import { useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { goUp, navigate, withQuery } from '../app/router'
import { Avatar } from '../components/Avatar'
import { ConfirmDialog } from '../components/Dialog'
import { Notice } from '../components/Fields'
import { ListRow } from '../components/ListRow'
import { MemberFields } from '../components/MemberFields'
import { Page, Section } from '../components/Page'
import { defaultEmoji, groupMembers, nextColor } from '../lib/members'
import { MEMBER_KINDS, type Member, type MemberKind } from '../lib/model'
import { removeMember, restoreMember, saveMember, type MemberInput } from '../services/store'

const PEOPLE: readonly MemberKind[] = ['adult', 'child']

export function MembersScreen() {
  const { t } = useI18n()
  const { members, me } = useData()
  const groups = groupMembers(members)

  const row = (member: Member) => (
    <ListRow
      key={member.id}
      leading={<Avatar member={member} />}
      label={member.name}
      detail={`${t(`memberKind.${member.kind}`)}${member.id === me.id ? ` · ${t('members.me')}` : ''}`}
      chevron
      onClick={() => navigate(`more/members/${member.id}`)}
    />
  )

  return (
    <Page title={t('more.members')} back="more">
      <Section title={t('members.people')}>
        {groups.people.map(row)}
        <ListRow icon="plus" label={t('members.addPerson')} onClick={() => navigate(withQuery('more/members/new', { kind: 'adult' }))} />
      </Section>

      <Section title={t('members.pets')} hint={t('members.hint')}>
        {groups.pets.map(row)}
        <ListRow icon="plus" label={t('members.addPet')} onClick={() => navigate(withQuery('more/members/new', { kind: 'pet' }))} />
      </Section>

      {groups.archived.length > 0 && <Section title={t('members.archive')}>{groups.archived.map(row)}</Section>}
    </Page>
  )
}

export function MemberFormScreen({ id, query }: { id?: string; query: Record<string, string> }) {
  const { t } = useI18n()
  const { members, me } = useData()
  const existing = id ? members.find((m) => m.id === id) : undefined

  const [value, setValue] = useState<MemberInput>(() => {
    if (existing) return { name: existing.name, kind: existing.kind, emoji: existing.emoji, color: existing.color }
    const kind = (MEMBER_KINDS as readonly string[]).includes(query.kind ?? '') ? (query.kind as MemberKind) : 'adult'
    return { name: '', kind, emoji: defaultEmoji(kind), color: nextColor(members) }
  })
  const [nameMissing, setNameMissing] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  if (id && !existing) {
    return (
      <Page title={t('members.edit')} back="more/members">
        <Notice kind="error">{t('common.notFound')}</Notice>
      </Page>
    )
  }

  const isMe = existing?.id === me.id

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      goUp('more/members')
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const save = () => {
    if (!value.name.trim()) return setNameMissing(true)
    void run(() => saveMember(value, existing?.id))
  }

  return (
    <Page title={existing ? t('members.edit') : t('members.new')} back="more/members">
      {existing?.archived && <Notice>{t('members.archivedHint')}</Notice>}

      <div className="form-fields">
        <MemberFields
          value={value}
          onChange={setValue}
          kinds={isMe ? PEOPLE : MEMBER_KINDS}
          autoFocus={!existing}
          nameMissing={nameMissing}
        />
      </div>

      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      <div className="form-actions">
        <button type="button" className="button button-large" disabled={busy} onClick={save}>
          {t('common.save')}
        </button>
        {existing?.archived && (
          <button type="button" className="button button-plain button-large" disabled={busy} onClick={() => void run(() => restoreMember(existing.id))}>
            {t('common.restore')}
          </button>
        )}
        {existing && !existing.archived && !isMe && (
          <button type="button" className="button button-plain button-danger button-large" disabled={busy} onClick={() => setConfirmRemove(true)}>
            {t('common.remove')}
          </button>
        )}
      </div>
      {isMe && <p className="section-hint">{t('members.cantRemoveMe')}</p>}

      {confirmRemove && existing && (
        <ConfirmDialog
          title={t('members.removeTitle')}
          confirmLabel={t('common.remove')}
          danger
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => {
            setConfirmRemove(false)
            void run(() => removeMember(existing.id))
          }}
        >
          {t('members.removeText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
