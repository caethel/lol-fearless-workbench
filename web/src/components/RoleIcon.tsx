import { useState } from 'react'
import type { Role } from '../lib/sliceData'

const roleNames: Record<Role, string> = {
  TOP: 'Top lane',
  JGL: 'Jungle',
  MID: 'Mid lane',
  BOT: 'Bottom lane',
  SUP: 'Support',
}

const roleImages: Record<Role, string> = {
  TOP: 'icon-position-top.png',
  JGL: 'icon-position-jungle.png',
  MID: 'icon-position-middle.png',
  BOT: 'icon-position-bottom.png',
  SUP: 'icon-position-utility.png',
}

const baseUrl = 'https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/'

function RoleIconImage({ role, className }: { role: Role; className: string }) {
  const [failed, setFailed] = useState(false)
  const label = `${roleNames[role]} (${role})`
  if (failed) {
    return <span className={className} role="img" aria-label={label} title={label} style={{ fontSize: 12 }}>{role}</span>
  }
  return (
    <img className={`draft-role-icon ${className}`} src={`${baseUrl}${roleImages[role]}`}
      alt={label} aria-label={label} title={label} style={{ objectFit: 'contain' }} onError={() => setFailed(true)} />
  )
}

export default function RoleIcon({ role, className = '' }: { role: Role; className?: string }) {
  return <RoleIconImage key={role} role={role} className={className} />
}