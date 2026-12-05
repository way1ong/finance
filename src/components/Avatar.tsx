import type { Member } from '../lib/model'

export const SHARED_EMOJI = '👥'

/** Емодзі персонажа в кружку його кольору; без персонажа — «Спільне». */
export function Avatar({ member, size = 32 }: { member: Pick<Member, 'emoji' | 'color'> | null | undefined; size?: number }) {
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: size * 0.56, background: member ? `${member.color}33` : undefined }}
    >
      {member ? member.emoji || '🙂' : SHARED_EMOJI}
    </span>
  )
}
