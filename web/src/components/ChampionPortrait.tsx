import { useEffect, useState } from 'react'
import { getChampionPortraitUrl } from '../lib/championIcons'

type PortraitState = {
  identity: string
  url?: string
  failed: boolean
}

export default function ChampionPortrait({
  name,
  championKey,
  className = '',
  title,
}: {
  name: string
  championKey: string
  className?: string
  title?: string
}) {
  const identity = `${championKey}:${name}`
  const [portraitState, setPortraitState] = useState<PortraitState>()

  useEffect(() => {
    let active = true
    void getChampionPortraitUrl(name, championKey).then((url) => {
      if (active) setPortraitState({ identity, url, failed: false })
    })
    return () => { active = false }
  }, [championKey, identity, name])

  const portraitUrl = portraitState?.identity === identity ? portraitState.url : undefined
  const imageFailed = portraitState?.identity === identity && portraitState.failed

  const initials = name.trim().split(/\s+/).length > 1
    ? name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('')
    : name.replace(/[^a-z0-9]/gi, '').slice(0, 2)

  return (
    <span className={`champion-portrait ${className}`} title={title ?? name} role="img" aria-label={name}>
      {portraitUrl && !imageFailed
        ? <img src={portraitUrl} alt="" onError={() => setPortraitState({ identity, url: portraitUrl, failed: true })} />
        : <span className="champion-monogram" aria-hidden="true">{initials.toUpperCase()}</span>}
    </span>
  )
}