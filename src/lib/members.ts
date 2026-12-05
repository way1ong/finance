import type { Member, MemberKind } from './model'

/** Персонажі: члени сім'ї й тварини. */

export const MEMBER_COLORS: readonly string[] = [
  '#0f766e',
  '#2563eb',
  '#7c3aed',
  '#db2777',
  '#dc2626',
  '#ea580c',
  '#ca8a04',
  '#16a34a',
  '#0891b2',
  '#64748b',
]

export const MEMBER_EMOJI: Record<MemberKind, readonly string[]> = {
  adult: ['🧑', '👨', '👩', '🧔', '👱‍♀️', '👨‍🦱', '👩‍🦰', '🧓', '👴', '👵'],
  child: ['🧒', '👦', '👧', '👶', '🧑‍🎓', '🎒'],
  pet: ['🐶', '🐱', '🐹', '🐰', '🐦', '🦜', '🐠', '🐢', '🐴', '🐾'],
}

export const defaultEmoji = (kind: MemberKind): string => MEMBER_EMOJI[kind][0]!

/** Люди — ті, хто може бути «мною» на телефоні. */
export const isPerson = (member: Pick<Member, 'kind'>): boolean => member.kind !== 'pet'

const KIND_ORDER: Record<MemberKind, number> = { adult: 0, child: 1, pet: 2 }

/** Порядок показу: дорослі, діти, тварини; усередині — за часом створення. */
export function sortMembers(members: readonly Member[]): Member[] {
  return [...members].sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1),
  )
}

export interface MemberGroups {
  people: Member[]
  pets: Member[]
  archived: Member[]
}

/** Групи для екрана персонажів: люди, тварини й архів. Видалені пропускаються. */
export function groupMembers(members: readonly Member[]): MemberGroups {
  const sorted = sortMembers(members.filter((m) => !m.deleted))
  return {
    people: sorted.filter((m) => !m.archived && isPerson(m)),
    pets: sorted.filter((m) => !m.archived && !isPerson(m)),
    archived: sorted.filter((m) => m.archived),
  }
}

/** Персонажі для форми запису: без архівних і видалених, але з тим, що вже вибраний у записі. */
export function selectableMembers(members: readonly Member[], keepId?: string | null): Member[] {
  return sortMembers(members.filter((m) => !m.deleted && (!m.archived || m.id === keepId)))
}

/** Перший колір палітри, який ще ніхто не взяв; далі — по колу. */
export function nextColor(members: readonly { color: string; deleted?: boolean }[]): string {
  const taken = new Set(members.filter((m) => !m.deleted).map((m) => m.color))
  return MEMBER_COLORS.find((c) => !taken.has(c)) ?? MEMBER_COLORS[members.length % MEMBER_COLORS.length]!
}

/** Персонаж без записів видаляється, із записами — архівується й лишається в історії. */
export function memberRemoval(used: boolean): 'archive' | 'remove' {
  return used ? 'archive' : 'remove'
}
