import { createContext, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import ChampionPortrait from './ChampionPortrait'
import type {
  Champion,
  Role,
  Side,
  Slice3Duo,
  Slice3ResponsePattern,
  Slice3YearSlice,
  Team,
  RolePoolChampion,
  YearSlice,
} from '../lib/sliceData'
import {
  getBalanceCoefficient,
  getPaceCandidateScore,
  normalizeChampionName,
  PACE_MIN_GAMES,
  type TeamProfiles,
} from '../lib/teamProfiles'
import { MIN_FLEX_SHARE, rankBlindCandidates, wilsonLB } from '../lib/blindRanking'
import { verifiedDuoPairs, verifiedDuoPatch } from '../lib/verifiedDuos'
import InfoTip from './InfoTip'
import DraftContextStrip from './DraftContextStrip'

export type LiveDraftAction = {
  championKey: string
  championName: string
  side: Side
  action: 'pick' | 'ban'
  role?: Role | 'TBD'
}

export type LiveDraftSlot = {
  action: 'pick' | 'ban'
  phase: string
  side: Side
  actionNumber: number
}

type ResponseMode = 'this_role_only' | 'all_replies'
type ResponseItem = {
  champion_key: string
  champion_name: string
  role?: Role
  label?: string
  n: number
  N?: number
  rate?: number
  lift?: number
}

type DraftSuggestion = {
  champion_key: string
  champion_name: string
  role?: Role
  basis: string
  metric?: string
  badges?: string[]
  detail?: string
  tooltip?: string
  flexRoles?: Role[]
}

type DuoCue = {
  label: 'Observed' | 'Known pair' | 'Steal' | 'Duo open'
  title: string
}

type MatchBanPair = {
  championKeys: [string, string]
  championNames: [string, string]
  role: Role
  minN: number
}

type PaceSuggestionData = {
  items: DraftSuggestion[]
  note?: string
}

type LiveContextStripProps = {
  champions: Champion[]
  blueTeam?: Team
  redTeam?: Team
  slice3: { all: Slice3YearSlice; y2026: Slice3YearSlice } | null
  teamProfiles: TeamProfiles | null
  yearSlice: YearSlice
  currentDraft: LiveDraftAction[]
  nextSlot?: LiveDraftSlot
  pickSide?: Side
  turnIndex: number
  gameNumber: number
  lockedChampionKeys: Set<string>
  myTeamId: string
  responseMode: ResponseMode
  onResponseModeChange: (mode: ResponseMode) => void
  onChampionAction: (championKey: string, role?: Role) => void
  onChampionHover: (champion: { key: string; name: string } | null) => void
  onContinueToBrief: () => void
}

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const META_WILSON_WEIGHT = 0.7
const META_VOLUME_WEIGHT = 0.3
const bp1BanInfoLines = [
  'Leave 1 top pick open when picking first, or 2–3+ when picking second.',
  'Match bans trade value. Blinds are safe openers, Comfort are team staples, and Pace shows early or late picks.',
]
const bp1BanInfoDetails = [
  'First pick (odd — leave 1): aim to leave one top-priority threat open so you can lock it on P1 uncontested.',
  'Second pick (even — leave 2 or 3+): leave at least two high-priority threats open; after their P1, secure 1–2 equal/answer picks back-to-back on P2–P3.',
  'Match bans: banning one half of a 50/50 lane handshake can invite the enemy to ban the other, shrinking effective bans for both sides and deleting that lane style.',
  'Match bans use symmetric this_role_only pro response pairs, not observed co-ban pairs. Duo chips show verified pairs only.',
  'Each direction needs at least 8 games in All or 4 in 2026 Only.',
]
const viableBlindsInfoLines = [
  'A shortlist of available champions in open roles, not a guarantee of blind-pick safety.',
  'Win rates and game counts cover all league games in the role, not games actually blind picked or team-specific win rates.',
]
const viableBlindsInfoDetails = [
  'Ranking combines a 95% Wilson lower bound, role-game volume and open-role flex; team-pool membership and recent play affect priority.',
  'Candidates need 20 role games in All or 8 in 2026 Only. Banned, picked and Fearless-locked champions are excluded.',
  'Score = 0.6 × Wilson lower bound + 0.3 × normalized role-game volume + 0.1 × flex bonus.',
]
const paceInfoLines = [
  'Early and Late suggestions compare modeled early-lead and late-conversion coefficients for the selected role.',
  'These additive tendencies are not matchup predictions.',
]
const paceInfoDetails = [
  `Candidates need ${PACE_MIN_GAMES.all} role games in All or ${PACE_MIN_GAMES.y2026} in 2026 Only, and the role must be at least 10% of that champion’s role games.`,
  'Eligible champions rank by Wilson lower-bound win rate, then role-game count; Early/Late coefficient size only determines the category.',
  'The role is inferred from draft habits unless changed manually.',
]

function suggestionKey(championKey: string, role?: Role) {
  return `${championKey}:${role ?? ''}`
}

function duoPairSignature(first: { key: string; role: Role }, second: { key: string; role: Role }) {
  return [first, second].sort((left, right) => roles.indexOf(left.role) - roles.indexOf(right.role)
    || left.key.localeCompare(right.key)).map(({ key, role }) => `${role}:${key}`).join('|')
}

function getSymmetricMatchBanPairs(yearData: Slice3YearSlice | null, yearSlice: YearSlice): MatchBanPair[] {
  const sampleFloor = yearSlice === 'all' ? 8 : 4
  const directed = new Map<string, { role: Role; sourceKey: string; sourceName: string; targetKey: string; targetName: string; n: number }>()
  for (const pattern of yearData?.response_modes?.this_role_only ?? []) {
    if (!pattern.role) continue
    for (const reply of pattern.replies) {
      const role: Role = reply.role ?? pattern.role
      if (role !== pattern.role || reply.n < sampleFloor || reply.champion_key === pattern.champion_key) continue
      const key = `${role}:${pattern.champion_key}:${reply.champion_key}`
      const previous = directed.get(key)
      if (!previous || reply.n > previous.n) directed.set(key, {
        role,
        sourceKey: pattern.champion_key,
        sourceName: pattern.champion_name,
        targetKey: reply.champion_key,
        targetName: reply.champion_name,
        n: reply.n,
      })
    }
  }

  const pairs = new Map<string, MatchBanPair>()
  for (const edge of directed.values()) {
    const reverse = directed.get(`${edge.role}:${edge.targetKey}:${edge.sourceKey}`)
    if (!reverse) continue
    const sides = [
      { key: edge.sourceKey, name: edge.sourceName },
      { key: edge.targetKey, name: edge.targetName },
    ].sort((left, right) => left.key.localeCompare(right.key))
    pairs.set(`${edge.role}:${sides[0].key}:${sides[1].key}`, {
      championKeys: [sides[0].key, sides[1].key],
      championNames: [sides[0].name, sides[1].name],
      role: edge.role,
      minN: Math.min(edge.n, reverse.n),
    })
  }
  return Array.from(pairs.values()).sort((left, right) => right.minN - left.minN
    || roles.indexOf(left.role) - roles.indexOf(right.role)
    || left.championNames[0].localeCompare(right.championNames[0]))
}

function annotateMatchBanSuggestions(
  items: DraftSuggestion[],
  partners: Map<string, { championKey: string; championName: string }>,
  banned: Set<string>,
): DraftSuggestion[] {
  return items.map((item) => {
    const partner = item.role ? partners.get(suggestionKey(item.champion_key, item.role)) : undefined
    if (!partner) return item
    const pairedWithBanned = banned.has(partner.championKey)
    const tooltip = pairedWithBanned
      ? `Paired with banned ${partner.championName} — leaving ${item.champion_name} open removes its main answer`
      : `Paired matchup with ${partner.championName} — banning one often prompts the other.`
    return {
      ...item,
      badges: pairedWithBanned ? [...(item.badges ?? []), 'Match ban'] : item.badges,
      tooltip,
    }
  })
}

function pct(value: number) {
  return `${(value * 100).toFixed(1)}%`
}

function signedPp(value: number | undefined) {
  if (typeof value !== 'number') return '—'
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${Math.abs(value).toFixed(1)} pp`
}

function liftLabel(value: number | undefined) {
  if (value === undefined) return 'lift —'
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${(Math.abs(value) * 100).toFixed(1)} pp lift`
}


function ResponseModeToggle({ mode, onChange }: {
  mode: ResponseMode
  onChange: (mode: ResponseMode) => void
}) {
  return (
    <div className="slice3-toggle live-response-toggle" role="group" aria-label="Response mode">
      {([
        ['this_role_only', 'This Role'],
        ['all_replies', 'All'],
      ] as const).map(([nextMode, label]) => (
        <button
          className={mode === nextMode ? 'is-selected' : ''}
          type="button"
          key={nextMode}
          aria-pressed={mode === nextMode}
          onClick={() => onChange(nextMode)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function pickRotation(pickNumber: number) {
  if (pickNumber === 1) return 'P1'
  if (pickNumber <= 3) return 'P2-P3'
  if (pickNumber <= 5) return 'P4-P5'
  if (pickNumber === 6) return ''
  if (pickNumber === 7) return 'P7'
  if (pickNumber <= 9) return 'P8-P9'
  return ''
}

function championRoles(champion: Champion | undefined, yearSlice: YearSlice): Role[] {
  if (!champion) return []
  const splits = champion.roleSplits?.[yearSlice]
  if (splits) return roles.filter((role) => splits[role].games > 0)
  return roles.filter((role) => champion.allowedRoles.includes(role))
}

function primaryChampionRole(champion: Champion | undefined, yearSlice: YearSlice): Role | undefined {
  if (!champion) return undefined
  const splits = champion.roleSplits?.[yearSlice]
  if (splits) {
    const primary = roles.map((role) => ({ role, ...splits[role] }))
      .filter((entry) => entry.games > 0)
      .sort((left, right) => right.role_share - left.role_share || roles.indexOf(left.role) - roles.indexOf(right.role))[0]
    if (primary) return primary.role
  }
  return roles.find((role) => champion.allowedRoles.includes(role))
}

function viableBanRoles(champion: Champion | undefined, yearSlice: YearSlice): Role[] {
  const splits = champion?.roleSplits?.[yearSlice]
  if (!splits) return []
  const rankedRoles = roles.map((role) => ({ role, games: splits[role].games }))
    .filter((entry) => entry.games > 0)
    .sort((left, right) => right.games - left.games || roles.indexOf(left.role) - roles.indexOf(right.role))
  const primaryRole = rankedRoles[0]?.role
  if (!primaryRole) return []
  const totalRoleGames = rankedRoles.reduce((total, entry) => total + entry.games, 0)
  const secondaryGamesFloor = yearSlice === 'all' ? 5 : 2
  return rankedRoles.filter((entry) => entry.role === primaryRole
    || (entry.games >= secondaryGamesFloor && totalRoleGames > 0
      && entry.games / totalRoleGames >= MIN_FLEX_SHARE))
    .map((entry) => entry.role)
}

function getResponsePatterns(data: Slice3YearSlice | null, mode: ResponseMode): Slice3ResponsePattern[] {
  if (!data) return []
  if (mode === 'this_role_only') return data.response_modes?.this_role_only ?? []
  return data.response_modes?.all_replies ?? data.response_patterns
}

function getReplies(
  yearData: Slice3YearSlice | null,
  mode: ResponseMode,
  championKey: string,
  rotation: string,
  role: Role | 'TBD' | undefined,
  championsByKey: Map<string, Champion>,
  yearSlice: YearSlice,
): ResponseItem[] {
  if (!yearData) return []
  const responseRole = mode === 'this_role_only'
    ? role && role !== 'TBD' ? role : primaryChampionRole(championsByKey.get(championKey), yearSlice)
    : undefined
  if (mode === 'this_role_only' && !responseRole) return []
  const patterns = getResponsePatterns(yearData, mode)
    .filter((pattern) => pattern.champion_key === championKey
      && (mode === 'this_role_only'
        ? pattern.role === responseRole
        : pattern.rotation === rotation))
  const sampleFloor = yearSlice === 'all' ? 5 : 3
  return patterns.flatMap((pattern) => pattern.replies
    .map((reply) => ({ ...reply, role: reply.role ?? pattern.role, N: pattern.N })))
    .sort((left, right) => (left.N ?? 0) < sampleFloor
      ? right.n - left.n
      : (right.lift ?? 0) - (left.lift ?? 0) || right.n - left.n)
}

type DraftTooltip = {
  anchor: HTMLElement
  text: string
  triggerId: string
}

type DraftTooltipContextValue = {
  active: DraftTooltip | null
  tooltipId: string
  show: (anchor: HTMLElement, text: string, triggerId: string) => void
  dismiss: (triggerId: string) => void
  hideSoon: () => void
  cancelHide: () => void
}

const DraftTooltipContext = createContext<DraftTooltipContextValue | null>(null)

function DraftTooltipProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<DraftTooltip | null>(null)
  const [position, setPosition] = useState<{ anchor: HTMLElement; text: string; left: number; top: number; placement: 'above' | 'below' } | null>(null)
  const tooltipId = useId()
  const popupRef = useRef<HTMLSpanElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancelHide = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = null
  }, [])
  const hideSoon = useCallback(() => {
    cancelHide()
    closeTimer.current = setTimeout(() => setActive(null), 160)
  }, [cancelHide])
  const show = useCallback((anchor: HTMLElement, text: string, triggerId: string) => {
    cancelHide()
    setActive({ anchor, text, triggerId })
  }, [cancelHide])
  const dismiss = useCallback((triggerId: string) => {
    setActive((current) => current?.triggerId === triggerId ? null : current)
  }, [])

  useEffect(() => () => cancelHide(), [cancelHide])
  useLayoutEffect(() => {
    if (!active) return
    const anchor = active.anchor
    const popup = popupRef.current
    if (!anchor.isConnected || !popup) return

    const updatePosition = () => {
      if (!anchor.isConnected) return
      const anchorBounds = anchor.getBoundingClientRect()
      const popupBounds = popup.getBoundingClientRect()
      const margin = 8
      const gap = 6
      const maxLeft = Math.max(margin, window.innerWidth - popupBounds.width - margin)
      const preferredLeft = anchorBounds.right + popupBounds.width > window.innerWidth - margin
        ? anchorBounds.right - popupBounds.width
        : anchorBounds.left
      const left = Math.min(Math.max(preferredLeft, margin), maxLeft)
      const fitsBelow = anchorBounds.bottom + gap + popupBounds.height <= window.innerHeight - margin
      const fitsAbove = anchorBounds.top - gap - popupBounds.height >= margin
      const placement = !fitsBelow && fitsAbove ? 'above' : 'below'
      const preferredTop = placement === 'above'
        ? anchorBounds.top - gap - popupBounds.height
        : anchorBounds.bottom + gap
      const maxTop = Math.max(margin, window.innerHeight - popupBounds.height - margin)
      const top = Math.min(Math.max(preferredTop, margin), maxTop)
      setPosition({ anchor, text: active.text, left, top, placement })
    }

    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [active])

  const positioned = Boolean(active && position?.anchor === active.anchor && position.text === active.text)
  const contextValue = useMemo(() => ({ active, tooltipId, show, dismiss, hideSoon, cancelHide }), [active, tooltipId, show, dismiss, hideSoon, cancelHide])

  return <DraftTooltipContext.Provider value={contextValue}>
    {children}
    {active && createPortal(
      <span ref={popupRef} id={tooltipId} role="tooltip" className="safe-opener-tooltip"
        data-placement={position?.placement}
        style={{ position: 'fixed', left: position?.left ?? 0, top: position?.top ?? 0, visibility: positioned ? 'visible' : 'hidden' }}
        onPointerEnter={cancelHide} onPointerLeave={hideSoon}>
        {active.text}
      </span>,
      document.body,
    )}
  </DraftTooltipContext.Provider>
}

function useDraftTooltipAnchor<T extends HTMLElement>(text: string) {
  const tooltip = useContext(DraftTooltipContext)
  const triggerId = useId()
  const ref = useRef<T>(null)
  const dismiss = tooltip?.dismiss
  useEffect(() => () => dismiss?.(triggerId), [dismiss, triggerId])
  const onPointerEnter = (event: PointerEvent<T>) => {
    const relatedTarget = event.relatedTarget
    if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) return
    event.stopPropagation()
    if (ref.current) tooltip?.show(ref.current, text, triggerId)
  }
  const onPointerLeave = (event: PointerEvent<T>) => {
    const relatedTarget = event.relatedTarget
    if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) return
    const parentAnchor = event.currentTarget.parentElement?.closest<HTMLElement>('[data-tooltip]')
    if (relatedTarget instanceof Node && parentAnchor?.contains(relatedTarget)) {
      const parentText = parentAnchor.dataset.tooltip
      if (parentText) tooltip?.show(parentAnchor, parentText, parentAnchor.dataset.tooltipId ?? '')
      return
    }
    tooltip?.hideSoon()
  }
  const onFocus = (event: FocusEvent<T>) => {
    if (event.target !== event.currentTarget) return
    if (ref.current) tooltip?.show(ref.current, text, triggerId)
  }
  const onBlur = (event: FocusEvent<T>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    tooltip?.hideSoon()
  }

  return {
    ref,
    'data-tooltip': text,
    'data-tooltip-id': triggerId,
    'aria-describedby': tooltip?.active?.triggerId === triggerId ? tooltip.tooltipId : undefined,
    onPointerEnter,
    onPointerLeave,
    onFocus,
    onBlur,
  }
}

function DraftTooltipTrigger({ tooltip, label, className = '', tabIndex, children }: {
  tooltip: string
  label: string
  className?: string
  tabIndex?: number
  children: ReactNode
}) {
  const triggerProps = useDraftTooltipAnchor<HTMLSpanElement>(tooltip)
  return <span {...triggerProps} className={`safe-opener-tooltip-trigger ${className}`} aria-label={label} tabIndex={tabIndex}>{children}</span>
}

function DraftSuggestionColumn({
  title,
  headerAction,
  items,
  duoCues,
  emptyMessage,
  note,
  coachingCaption,
  action,
  onChampionAction,
  onChampionHover,
}: {
  title: string
  headerAction?: ReactNode
  items: DraftSuggestion[]
  duoCues?: ReadonlyMap<string, DuoCue>
  emptyMessage: string
  note?: string
  coachingCaption?: string
  action: 'pick' | 'ban'
  onChampionAction: (championKey: string, role?: Role) => void
  onChampionHover: (champion: { key: string; name: string } | null) => void
}) {
  return (
    <DraftTooltipProvider>
      <section className="draft-suggestion-column" aria-label={title}>
        <header>
          <h3>{title}</h3>
          {headerAction}
        </header>
        {coachingCaption && <p className="ui-explanation coaching-caption draft-suggestion-coach-caption">{coachingCaption}</p>}
        {items.length ? (
          <ol>
            {items.map((item, index) => <DraftSuggestionRow key={`${item.champion_key}:${item.role ?? ''}:${index}`}
              item={item} action={action} duoCue={action === 'pick' ? duoCues?.get(suggestionKey(item.champion_key, item.role)) : undefined}
              onChampionAction={onChampionAction} onChampionHover={onChampionHover} />)}
          </ol>
        ) : <p className="draft-suggestion-empty">{emptyMessage}</p>}
        {items.length > 0 && note && <p className="draft-suggestion-note">{note}</p>}
      </section>
    </DraftTooltipProvider>
  )
}

const DraftSuggestionRow = memo(function DraftSuggestionRow({
  item,
  action,
  duoCue,
  onChampionAction,
  onChampionHover,
}: {
  item: DraftSuggestion
  action: 'pick' | 'ban'
  duoCue?: DuoCue
  onChampionAction: (championKey: string, role?: Role) => void
  onChampionHover: (champion: { key: string; name: string } | null) => void
}) {
  const tooltipText = item.tooltip ?? `${item.basis}${item.metric ? ` · ${item.metric}` : ''}`
  const tooltipTrigger = useDraftTooltipAnchor<HTMLButtonElement>(tooltipText)
  return (
    <li>
      <button
        {...tooltipTrigger}
        type="button"
        className="draft-suggestion-card"
        onClick={() => onChampionAction(item.champion_key, action === 'pick' ? item.role : undefined)}
        onMouseEnter={() => onChampionHover({ key: item.champion_key, name: item.champion_name })}
        onMouseLeave={() => onChampionHover(null)}
        onPointerEnter={tooltipTrigger.onPointerEnter}
        onPointerLeave={tooltipTrigger.onPointerLeave}
        onFocus={(event) => { tooltipTrigger.onFocus(event); onChampionHover({ key: item.champion_key, name: item.champion_name }) }}
        onBlur={(event) => { tooltipTrigger.onBlur(event); onChampionHover(null) }}
        aria-label={`${action === 'pick' ? 'Pick' : 'Ban'} ${item.champion_name}${item.role ? ` · ${item.role}` : ''} · ${item.badges?.join(' · ') ?? item.basis}${item.metric ? ` · ${item.metric}` : ''}${duoCue ? ` · ${duoCue.label}: ${duoCue.title}` : ''}`}
      >
        <ChampionPortrait name={item.champion_name} championKey={item.champion_key} className="live-context-portrait" />
        <span className="draft-suggestion-card-copy">
          <span className="draft-suggestion-card-heading">
            <strong>{item.champion_name}</strong>
            {item.role && <b>{item.role}</b>}
            {item.metric && !item.badges && <span>{item.metric}</span>}
          </span>
          <span className="draft-suggestion-card-meta">
            <small>{item.detail ?? (item.badges?.length ? item.metric : item.basis)}</small>
            {item.badges?.map((badge) => <span className={`draft-suggestion-badge is-${badge.toLowerCase()}`} key={badge}>{badge}</span>)}
            {duoCue && <DraftTooltipTrigger tooltip={duoCue.title} label={`${duoCue.label}: ${duoCue.title}`} className="draft-duo-cue">{duoCue.label}</DraftTooltipTrigger>}
          </span>
        </span>
      </button>
    </li>
  )
})

function PaceSuggestionColumn({
  initialRole,
  openRoles,
  suggestionsByRole,
  duoCues,
  onChampionAction,
  onChampionHover,
}: {
  initialRole?: Role
  openRoles: Set<Role>
  suggestionsByRole: Map<Role, PaceSuggestionData>
  duoCues: ReadonlyMap<string, DuoCue>
  onChampionAction: (championKey: string, role?: Role) => void
  onChampionHover: (champion: { key: string; name: string } | null) => void
}) {
  const [selectedRole, setSelectedRole] = useState<Role | undefined>(initialRole)
  const role = selectedRole && openRoles.has(selectedRole) ? selectedRole : initialRole
  const suggestions = role ? suggestionsByRole.get(role) : undefined
  return (
    <DraftSuggestionColumn
      title="Pace"
      headerAction={<div className="draft-header-cues">
        <InfoTip metric="Pace suggestions" lines={paceInfoLines} details={paceInfoDetails} />
        <label className="draft-pace-role">{role && role !== initialRole ? 'Manual:' : 'Inferred:'}
          <select aria-label="Pace role" value={role ?? ''} disabled={!openRoles.size}
            onChange={(event) => setSelectedRole(event.target.value as Role)}>
            {Array.from(openRoles).map((openRole) => <option value={openRole} key={openRole}>{openRole}</option>)}
          </select>
        </label>
      </div>}
      items={suggestions?.items ?? []}
      duoCues={duoCues}
      emptyMessage={suggestions?.note ? `${suggestions.note} · ${role ?? 'role'}.` : role ? `No modeled Early or Late champion for ${role} in this slice.` : 'No open roles.'}
      note={suggestions?.note}
      action="pick"
      onChampionAction={onChampionAction}
      onChampionHover={onChampionHover}
    />
  )
}

function ComfortSuggestionColumn({
  title,
  coachingCaption,
  initialRole,
  openRoles,
  suggestionsByRole,
  duoCues,
  onChampionAction,
  onChampionHover,
}: {
  title: string
  coachingCaption?: string
  initialRole?: Role
  openRoles: Set<Role>
  suggestionsByRole: Map<Role, DraftSuggestion[]>
  duoCues: ReadonlyMap<string, DuoCue>
  onChampionAction: (championKey: string, role?: Role) => void
  onChampionHover: (champion: { key: string; name: string } | null) => void
}) {
  const [selectedRole, setSelectedRole] = useState<Role | undefined>(initialRole)
  const role = selectedRole && openRoles.has(selectedRole) ? selectedRole : initialRole
  const items = role ? suggestionsByRole.get(role) ?? [] : []
  return (
    <DraftSuggestionColumn
      title={title}
      coachingCaption={coachingCaption}
      headerAction={<label className="draft-pace-role">{role && role !== initialRole ? 'Manual:' : 'Inferred:'}
        <select aria-label={`${title} role`} value={role ?? ''} disabled={!openRoles.size}
          onChange={(event) => setSelectedRole(event.target.value as Role)}>
          {Array.from(openRoles).map((openRole) => <option value={openRole} key={openRole}>{openRole}</option>)}
        </select>
      </label>}
      items={items}
      duoCues={duoCues}
      emptyMessage={role ? `No comfort pool entries for ${role}.` : 'No open roles.'}
      action="pick"
      onChampionAction={onChampionAction}
      onChampionHover={onChampionHover}
    />
  )
}

function BlindComfortColumn({
  defaultMode,
  comfortTitle,
  initialRole,
  openRoles,
  blindItems,
  comfortSuggestions,
  duoCues,
  onChampionAction,
  onChampionHover,
}: {
  defaultMode: 'blinds' | 'comfort'
  comfortTitle: string
  initialRole?: Role
  openRoles: Set<Role>
  blindItems: DraftSuggestion[]
  comfortSuggestions: Map<Role, DraftSuggestion[]>
  duoCues: ReadonlyMap<string, DuoCue>
  onChampionAction: (championKey: string, role?: Role) => void
  onChampionHover: (champion: { key: string; name: string } | null) => void
}) {
  const [mode, setMode] = useState(defaultMode)
  const [selectedRole, setSelectedRole] = useState<Role | undefined>(initialRole)
  const role = selectedRole && openRoles.has(selectedRole) ? selectedRole : initialRole
  const comfortItems = role ? comfortSuggestions.get(role) ?? [] : []
  const title = mode === 'blinds' ? 'Viable Blinds' : comfortTitle

  return (
    <DraftSuggestionColumn
      title={title}
      headerAction={<div className="live-blind-comfort-actions">
        {mode === 'blinds' && <InfoTip metric="Viable Blinds" lines={viableBlindsInfoLines} details={viableBlindsInfoDetails} />}
        <div className="live-blind-comfort-toggle" role="group" aria-label="Blinds or comfort">
          {(['blinds', 'comfort'] as const).map((nextMode) => (
            <button type="button" key={nextMode} className={mode === nextMode ? 'is-selected' : ''}
              aria-pressed={mode === nextMode} onClick={() => setMode(nextMode)}>
              {nextMode === 'blinds' ? 'Blinds' : 'Comfort'}
            </button>
          ))}
        </div>
        {mode === 'comfort' && <select className="live-blind-comfort-role" aria-label="Comfort role"
          value={role ?? ''} disabled={!openRoles.size}
          onChange={(event) => setSelectedRole(event.target.value as Role)}>
          {Array.from(openRoles).map((openRole) => <option value={openRole} key={openRole}>{openRole}</option>)}
        </select>}
      </div>}
      items={mode === 'blinds' ? blindItems : comfortItems}
      duoCues={duoCues}
      emptyMessage={mode === 'blinds' ? 'No open-role candidates meet the role-game floor.'
        : role ? `No comfort pool entries for ${role}.` : 'No open roles.'}
      action="pick"
      onChampionAction={onChampionAction}
      onChampionHover={onChampionHover}
    />
  )
}

function replyMatchesOpenRole(
  reply: ResponseItem,
  openRoles: Set<Role>,
  championByKey: Map<string, Champion>,
  yearSlice: YearSlice,
) {
  if (reply.role) return openRoles.has(reply.role)
  return championRoles(championByKey.get(reply.champion_key), yearSlice).some((role) => openRoles.has(role))
}

function unavailableReason(
  key: string,
  banned: Set<string>,
  locked: Set<string>,
  picked: Set<string>,
) {
  if (banned.has(key)) return 'BANNED'
  if (locked.has(key)) return 'FEARLESS LOCKED'
  if (picked.has(key)) return 'ALREADY PICKED'
  return ''
}

type RolePoolIndex = Record<Role, Record<string, RolePoolChampion>>

function indexRolePools(team: Team | undefined, yearSlice: YearSlice, canonicalKey: (key: string) => string): RolePoolIndex {
  return Object.fromEntries(roles.map((role) => [role,
    Object.fromEntries(Object.entries(team?.rolePools?.[yearSlice]?.[role] ?? {}).map(([key, stats]) => [canonicalKey(key), stats])),
  ])) as RolePoolIndex
}

function roleComfortRows(
  openRoles: Set<Role>,
  rolePools: RolePoolIndex,
  championByKey: Map<string, Champion>,
  unavailable: (key: string) => string | boolean,
): Map<Role, DraftSuggestion[]> {
  return new Map(Array.from(openRoles, (role) => {
    const items = Object.entries(rolePools[role])
      .filter(([key, stats]) => stats.games > 0 && !unavailable(key) && championByKey.has(key))
      .sort((left, right) => right[1].games - left[1].games || right[1].wins - left[1].wins
        || (championByKey.get(left[0])?.name ?? left[0]).localeCompare(championByKey.get(right[0])?.name ?? right[0]))
      .slice(0, 3)
      .flatMap(([key, stats]) => {
        const champion = championByKey.get(key)
        return champion ? [{
          champion_key: key,
          champion_name: champion.name,
          role,
          basis: `Comfort · ${role}`,
          metric: `${stats.games}g · ${stats.wins}–${stats.games - stats.wins} · ${pct(stats.wins / stats.games)}`,
        }] : []
      })
    return [role, items]
  }))
}

function LegacyLiveContextStrip({
  champions,
  blueTeam,
  redTeam,
  slice3,
  teamProfiles,
  yearSlice,
  currentDraft: draftActions,
  nextSlot,
  turnIndex,
  gameNumber,
  lockedChampionKeys,
  myTeamId,
  responseMode,
  onResponseModeChange,
  onChampionAction,
  onChampionHover,
  onContinueToBrief,
}: LiveContextStripProps) {
  const yearData = slice3?.[yearSlice] ?? null
  const draftTurnKey = `${gameNumber}:${turnIndex}:${nextSlot?.side ?? 'done'}:${nextSlot?.action ?? 'done'}`
  const activeTeam = nextSlot?.side === 'Blue' ? blueTeam : nextSlot?.side === 'Red' ? redTeam : undefined
  const enemySide: Side | undefined = nextSlot?.side === 'Blue' ? 'Red' : nextSlot?.side === 'Red' ? 'Blue' : undefined
  const enemyTeam = enemySide === 'Blue' ? blueTeam : enemySide === 'Red' ? redTeam : undefined
  const enemyTeamStats = enemyTeam && yearData ? yearData.teams[enemyTeam.id] : undefined
  const championByKey = useMemo(() => new Map(champions.map((champion) => [champion.key, champion])), [champions])
  const championByNormalizedName = useMemo(() => new Map<string, Champion>(champions.flatMap((champion): [string, Champion][] => [
    [normalizeChampionName(champion.key), champion],
    [normalizeChampionName(champion.name), champion],
  ])), [champions])
  const canonicalChampionKey = useCallback((key: string) =>
    championByNormalizedName.get(normalizeChampionName(key))?.key ?? key, [championByNormalizedName])
  const currentDraft = useMemo(() => draftActions.map((action) => ({
    ...action,
    championKey: canonicalChampionKey(action.championKey),
  })), [canonicalChampionKey, draftActions])
  const currentGamePicks = useMemo(() => currentDraft.filter((action) => action.action === 'pick'), [currentDraft])
  const enemyPicks = useMemo(() => currentGamePicks.filter((action) => action.side === enemySide), [currentGamePicks, enemySide])
  const banned = useMemo(() => new Set(currentDraft.filter((action) => action.action === 'ban').map((action) => action.championKey)), [currentDraft])
  const picked = useMemo(() => new Set(currentGamePicks.map((action) => action.championKey)), [currentGamePicks])
  const locked = useMemo(() => new Set(Array.from(lockedChampionKeys, canonicalChampionKey)), [canonicalChampionKey, lockedChampionKeys])
  const viableBanRolesByChampion = useMemo(() => new Map(champions.map((champion): [string, Role[]] =>
    [champion.key, viableBanRoles(champion, yearSlice)])), [champions, yearSlice])
  const assignedRoleForAction = useCallback((action: LiveDraftAction) => action.role && action.role !== 'TBD'
    ? action.role
    : primaryChampionRole(championByKey.get(canonicalChampionKey(action.championKey)), yearSlice), [canonicalChampionKey, championByKey, yearSlice])
  const activeOpenRoles = useMemo(() => new Set(roles.filter((role) => !currentDraft.some((action) =>
    action.action === 'pick' && action.side === nextSlot?.side && assignedRoleForAction(action) === role))),
  [currentDraft, nextSlot?.side, assignedRoleForAction])
  const enemyOpenRoles = useMemo(() => new Set(roles.filter((role) => !currentDraft.some((action) =>
    action.action === 'pick' && action.side === enemySide && assignedRoleForAction(action) === role))),
  [currentDraft, enemySide, assignedRoleForAction])
  const ownPicks = useMemo(() => currentGamePicks.filter((action) => action.side === nextSlot?.side), [currentGamePicks, nextSlot?.side])
  const unavailable = useCallback((key: string) => unavailableReason(canonicalChampionKey(key), banned, locked, picked),
    [banned, canonicalChampionKey, locked, picked])
  const activeTeamStats = activeTeam && yearData ? yearData.teams[activeTeam.id] : undefined
  const activeDuoStatsBySignature = useMemo(() => {
    const statsBySignature = new Map<string, Slice3Duo>()
    const verifiedDuos = activeTeamStats?.verified_duos
    for (const category of ['JGL+MID', 'BOT+SUP'] as const) {
      const duoRoles: [Role, Role] = category === 'JGL+MID' ? ['JGL', 'MID'] : ['BOT', 'SUP']
      for (const duo of verifiedDuos?.[category] ?? []) {
        statsBySignature.set(duoPairSignature(
          { key: duo.champion_a.champion_key, role: duoRoles[0] },
          { key: duo.champion_b.champion_key, role: duoRoles[1] },
        ), duo)
      }
    }
    return statsBySignature
  }, [activeTeamStats])
  const verifiedDuoCandidates = useMemo(() => verifiedDuoPairs.flatMap((duo) => {
    const first = championByNormalizedName.get(normalizeChampionName(duo.champs[0]))
    const second = championByNormalizedName.get(normalizeChampionName(duo.champs[1]))
    if (!first || !second) return []
    return [{
      first: { key: first.key, name: first.name, role: duo.roles[0] },
      second: { key: second.key, name: second.name, role: duo.roles[1] },
      signature: duoPairSignature({ key: first.key, role: duo.roles[0] }, { key: second.key, role: duo.roles[1] }),
    }]
  }), [championByNormalizedName])
  const duoCueByCandidate = useMemo(() => {
    const cues = new Map<string, DuoCue>()
    const rank = { 'Duo open': 1, Steal: 2, 'Known pair': 3, Observed: 4 }
    const setCue = (key: string, role: Role, cue: DuoCue) => {
      const candidateKey = suggestionKey(key, role)
      if ((rank[cue.label] ?? 0) > (rank[cues.get(candidateKey)?.label ?? 'Duo open'] ?? 0)
        || !cues.has(candidateKey)) cues.set(candidateKey, cue)
    }
    for (const pair of verifiedDuoCandidates) {
      for (const [candidate, partner] of [[pair.first, pair.second], [pair.second, pair.first]] as const) {
        if (!activeOpenRoles.has(candidate.role) || unavailable(candidate.key)) continue
        const completes = ownPicks.some((pick) => pick.championKey === partner.key
          && assignedRoleForAction(pick) === partner.role)
        if (completes) {
          const stats = activeDuoStatsBySignature.get(pair.signature)
          const observed = (stats?.games ?? 0) > 0
          const evidence = observed
            ? `Observed team co-play · ${stats?.games} games · ${pct((stats?.wins ?? 0) / (stats?.games ?? 1))}`
            : stats ? 'Known pair · 0 team games' : `Known pair · no recorded team sample · verified patch ${verifiedDuoPatch}`
          setCue(candidate.key, candidate.role, {
            label: observed ? 'Observed' : 'Known pair',
            title: `Completes known pair with ${partner.name} · ${evidence}`,
          })
          continue
        }
        const enemyPartner = enemyPicks.some((pick) => pick.championKey === partner.key
          && assignedRoleForAction(pick) === partner.role)
        if (enemyPartner) {
          setCue(candidate.key, candidate.role, {
            label: 'Steal',
            title: `Breaks enemy's verified duo with ${partner.name}`,
          })
          continue
        }
        if (!unavailable(partner.key) && activeOpenRoles.has(partner.role)) {
          setCue(candidate.key, candidate.role, {
            label: 'Duo open',
            title: `Pairs with ${partner.name} (${partner.role}) — open; watch steal risk if staggered`,
          })
        }
      }
    }
    return cues
  }, [activeDuoStatsBySignature, activeOpenRoles, assignedRoleForAction, enemyPicks, ownPicks, unavailable, verifiedDuoCandidates])
  const draftComplete = currentGamePicks.length === 10 && banned.size === 10
  const blindRanking = useMemo(() => rankBlindCandidates({
    champions,
    team: activeTeam,
    yearSlice,
    openRoles: activeOpenRoles,
    banned,
    picked,
    locked,
  }), [activeOpenRoles, activeTeam, banned, champions, locked, picked, yearSlice])
  const viableBlindSuggestions = useMemo(() => blindRanking.rows.map((row): DraftSuggestion => ({
    champion_key: row.championKey,
    champion_name: row.champ,
    role: row.role,
    basis: `${row.tierBadge} · ${row.role}`,
    metric: `${pct(row.rawWr)} · ${row.games}g`,
    badges: [row.tierBadge, ...(row.flexRoles.length ? ['Flex'] : [])],
    detail: `${pct(row.rawWr)} · ${row.games}g`,
    flexRoles: row.flexRoles,
    tooltip: `${row.tierBadge} · WR ${pct(row.rawWr)} (${row.wins}/${row.games}) · Wilson LB ${row.wilsonLbPct.toFixed(1)}%`,
  })), [blindRanking])
  const noOpenBlindsMessage = `No available picks in open roles meet n ≥ ${yearSlice === 'all' ? 20 : 8}.`

  const latestEnemyPick = useMemo(() => nextSlot
    ? [...currentDraft].reverse().find((action) => action.action === 'pick' && action.side !== nextSlot.side)
    : undefined, [currentDraft, nextSlot])
  const isOpeningPick = enemyPicks.length === 0
  const latestEnemyPosition = useMemo(() => latestEnemyPick ? currentGamePicks.indexOf(latestEnemyPick) + 1 : 0, [currentGamePicks, latestEnemyPick])
  const latestEnemyRotation = latestEnemyPosition ? pickRotation(latestEnemyPosition) : ''
  const isLatePickPhase = currentGamePicks.length >= 6
  const pickPhaseKey = isLatePickPhase ? 'P7-P10' : isOpeningPick ? 'P1' : 'P2-P6'
  const answerReplies = useMemo(() => latestEnemyPick
    ? getReplies(yearData, responseMode, latestEnemyPick.championKey, latestEnemyRotation,
      latestEnemyPick.role, championByKey, yearSlice)
      .filter((reply) => replyMatchesOpenRole(reply, activeOpenRoles, championByKey, yearSlice))
      .filter((reply) => !unavailable(reply.champion_key))
    : [], [activeOpenRoles, championByKey, latestEnemyPick, latestEnemyRotation, responseMode, unavailable, yearData, yearSlice])
  const toOpenRoleSuggestions = useCallback((
    items: ResponseItem[],
    openRoles: Set<Role>,
    basisFor: (item: ResponseItem, role: Role) => string,
  ): DraftSuggestion[] =>
    items.flatMap((item) => {
      const role = item.role && openRoles.has(item.role)
        ? item.role
        : championRoles(championByKey.get(item.champion_key), yearSlice).find((candidate) => openRoles.has(candidate))
      if (!role) return []
      return [{
        champion_key: item.champion_key,
        champion_name: item.champion_name,
        role,
        basis: basisFor(item, role),
        metric: pct(item.rate ?? (item.N ? item.n / item.N : 0)),
      }]
    }), [championByKey, yearSlice])
  const toOpenBanRoleSuggestions = useCallback((
    items: ResponseItem[],
    openRoles: Set<Role>,
    basisFor: (item: ResponseItem, role: Role) => string,
  ): DraftSuggestion[] =>
    items.flatMap((item) => {
      const viableOpenRoles = (viableBanRolesByChampion.get(item.champion_key) ?? [])
        .filter((role) => openRoles.has(role))
      const role = item.role
        ? viableOpenRoles.includes(item.role) ? item.role : undefined
        : viableOpenRoles[0]
      if (!role) return []
      return [{
        champion_key: item.champion_key,
        champion_name: item.champion_name,
        role,
        basis: basisFor(item, role),
        metric: pct(item.rate ?? (item.N ? item.n / item.N : 0)),
      }]
    }), [viableBanRolesByChampion])

  const commonResponseSuggestions = useMemo(() => latestEnemyPick
    ? toOpenRoleSuggestions(answerReplies, activeOpenRoles, (item, role) =>
      `vs. ${latestEnemyPick.championName} · ${role} · ${item.n}/${item.N ?? 0} · ${liftLabel(item.lift)}`)
      .filter((item, index, list) => list.findIndex((candidate) => candidate.champion_key === item.champion_key) === index)
      .slice(0, 3)
    : [], [activeOpenRoles, answerReplies, latestEnemyPick, toOpenRoleSuggestions])
  const allReplySuggestions = useMemo(() => latestEnemyPick
    ? toOpenRoleSuggestions(getReplies(yearData, 'all_replies', latestEnemyPick.championKey, latestEnemyRotation,
      latestEnemyPick.role, championByKey, yearSlice)
      .filter((reply) => replyMatchesOpenRole(reply, activeOpenRoles, championByKey, yearSlice))
      .filter((reply) => !unavailable(reply.champion_key)), activeOpenRoles, (item, role) =>
      `vs. ${latestEnemyPick.championName} · ${role} · ${item.n}/${item.N ?? 0} · ${liftLabel(item.lift)}`)
      .filter((item, index, list) => list.findIndex((candidate) => candidate.champion_key === item.champion_key) === index)
      .slice(0, 3)
    : [], [activeOpenRoles, championByKey, latestEnemyPick, latestEnemyRotation, toOpenRoleSuggestions, unavailable, yearData, yearSlice])
  const shouldFallbackToAllReplies = responseMode === 'this_role_only'
    && commonResponseSuggestions.length === 0 && allReplySuggestions.length > 0
  const displayedResponseSuggestions = shouldFallbackToAllReplies ? allReplySuggestions : commonResponseSuggestions
  const responseFallbackNote = useMemo(() => {
    if (!shouldFallbackToAllReplies || !latestEnemyPick) return undefined
    const role = assignedRoleForAction(latestEnemyPick)
    return role && !activeOpenRoles.has(role)
      ? `${role} filled · showing All Replies`
      : `No ${role ?? 'role'} reply · showing All Replies`
  }, [activeOpenRoles, assignedRoleForAction, latestEnemyPick, shouldFallbackToAllReplies])

  const pickOrderMatrix = activeTeam?.draftSlotRoleMatrix?.[yearSlice]
  const inferredPaceRole = useMemo(() => {
    const orderKeys = Object.keys(pickOrderMatrix?.pick_order ?? {})
      .sort((left, right) => Number(left.replace(/\D/g, '')) - Number(right.replace(/\D/g, '')))
    const habits = Array.from(activeOpenRoles).flatMap((role) => {
      const counts = orderKeys.map((key) => pickOrderMatrix?.pick_order[key]?.[role] ?? 0)
      const total = counts.reduce((sum, count) => sum + count, 0)
      if (!total) return []
      const peak = Math.max(...counts)
      const peakIndex = counts.findIndex((count) => count === peak)
      const earlyShare = counts.slice(0, 3).reduce((sum, count) => sum + count, 0) / total
      return [{ role, peakIndex, earlyShare }]
    }).sort((left, right) => left.peakIndex - right.peakIndex
      || right.earlyShare - left.earlyShare || roles.indexOf(left.role) - roles.indexOf(right.role))
    return habits[0]?.role ?? roles.find((role) => activeOpenRoles.has(role))
  }, [activeOpenRoles, pickOrderMatrix])
  const rolePoolIndex = useMemo(() => ({
    active: indexRolePools(activeTeam, yearSlice, canonicalChampionKey),
    enemy: indexRolePools(enemyTeam, yearSlice, canonicalChampionKey),
  }), [activeTeam, canonicalChampionKey, enemyTeam, yearSlice])
  const paceSuggestionsByRole = useMemo(() => new Map<Role, PaceSuggestionData>(Array.from(activeOpenRoles, (paceRole) => {
    const items: DraftSuggestion[] = (['Early', 'Late'] as const).flatMap((phase) => {
      const candidates = champions.flatMap((champion) => {
        if (unavailable(champion.key)) return []
        const split = champion.roleSplits?.[yearSlice]?.[paceRole]
        const roleSplits = champion.roleSplits?.[yearSlice]
        const totalRoleGames = roleSplits ? roles.reduce((total, role) => total + roleSplits[role].games, 0) : 0
        const coefficient = getBalanceCoefficient(teamProfiles, yearSlice, champion.name, paceRole)
        const score = split && getPaceCandidateScore(split, totalRoleGames, yearSlice)
        if (score === undefined || !split || !coefficient) return []
        const isQualified = phase === 'Early'
          ? (coefficient.early_pp ?? 0) > (coefficient.late_pp ?? 0)
          : (coefficient.late_pp ?? 0) > (coefficient.early_pp ?? 0)
        return isQualified ? [{ champion, split, coefficient, score, roleShare: split.games / totalRoleGames }] : []
      }).sort((left, right) => right.score - left.score
        || right.split.games - left.split.games || left.champion.name.localeCompare(right.champion.name))
      const best = candidates[0]
      if (!best) return []
      return [{
        champion_key: best.champion.key,
        champion_name: best.champion.name,
        role: paceRole,
        basis: `${phase} · E ${signedPp(best.coefficient.early_pp)} / L ${signedPp(best.coefficient.late_pp)}`,
        metric: `${pct(best.split.wins / best.split.games)} · ${best.split.wins}–${best.split.games - best.split.wins}`,
        tooltip: `Wilson LB ${(best.score * 100).toFixed(1)}% · ${best.split.games} role games · ${(best.roleShare * 100).toFixed(1)}% role share; requires n ≥ ${PACE_MIN_GAMES[yearSlice]} and ≥10% role share.`,
      }]
    })
    const missingPhases = (['Early', 'Late'] as const).filter((phase) =>
      !items.some((suggestion) => suggestion.basis.startsWith(phase)))
    const note = missingPhases.length
      ? `No qualifying ${missingPhases.join(' or ')} baseline in ${yearSlice === 'y2026' ? '2026' : 'this slice'}.`
      : undefined
    return [paceRole, { items, note }]
  })), [activeOpenRoles, champions, teamProfiles, unavailable, yearSlice])

  const ownComfortByRole = useMemo(() => roleComfortRows(activeOpenRoles, rolePoolIndex.active, championByKey, unavailable),
    [activeOpenRoles, championByKey, rolePoolIndex.active, unavailable])
  const enemyComfortSuggestions = useMemo(() => Array.from(enemyOpenRoles).flatMap((role) =>
    Object.entries(rolePoolIndex.enemy[role]).map(([key, stats]) => ({ key, role, stats })))
    .filter(({ key, role, stats }) => stats.games > 0 && !unavailable(key) && championByKey.has(key)
      && (viableBanRolesByChampion.get(key) ?? []).includes(role))
    .sort((left, right) => right.stats.games - left.stats.games || right.stats.wins - left.stats.wins
      || roles.indexOf(left.role) - roles.indexOf(right.role)
      || (championByKey.get(left.key)?.name ?? left.key).localeCompare(championByKey.get(right.key)?.name ?? right.key))
    .filter((item, index, list) => list.findIndex((candidate) => candidate.key === item.key) === index)
    .slice(0, 3)
    .flatMap(({ key, role, stats }) => {
      const champion = championByKey.get(key)
      return champion ? [{
        champion_key: key,
        champion_name: champion.name,
        role,
        basis: `Comfort · ${role}`,
        metric: `${stats.games}g · ${stats.wins}–${stats.games - stats.wins} · ${pct(stats.wins / stats.games)}`,
      }] : []
    }), [championByKey, enemyOpenRoles, rolePoolIndex.enemy, unavailable, viableBanRolesByChampion])
  const leagueVolumeBanSuggestions = useMemo(() => Array.from(enemyOpenRoles).flatMap((role) =>
    champions.flatMap((champion) => {
      if (unavailable(champion.key)) return []
      const stats = champion.roleSplits?.[yearSlice]?.[role]
      if (!stats?.games || !(viableBanRolesByChampion.get(champion.key) ?? []).includes(role)) return []
      return [{ champion, role, stats }]
    }))
    .sort((left, right) => right.stats.games - left.stats.games || right.stats.wins - left.stats.wins
      || roles.indexOf(left.role) - roles.indexOf(right.role) || left.champion.name.localeCompare(right.champion.name))
    .filter((item, index, list) => list.findIndex((candidate) => candidate.champion.key === item.champion.key) === index)
    .slice(0, 3)
    .map(({ champion, role, stats }): DraftSuggestion => ({
      champion_key: champion.key,
      champion_name: champion.name,
      role,
      basis: `League meta · ${role} · ${stats.games} role games`,
      metric: `${stats.games}g · ${pct(stats.wins / stats.games)}`,
    })), [champions, enemyOpenRoles, unavailable, viableBanRolesByChampion, yearSlice])
  const banPhase = turnIndex < 6 ? 'BP1' : 'BP2'
  const draftPhaseCaption = !draftComplete && nextSlot
    ? nextSlot.action === 'pick'
      ? 'Picks: safe openers, comfort staples, and early/late pace.'
      : nextSlot.action === 'ban'
        ? banPhase === 'BP1'
          ? 'BP1: leave 1 OP if picking first, or 2–3+ if picking second; compare match bans for trade value.'
          : 'BP2: protect your picks and target open enemy roles.'
        : undefined
    : undefined
  const hasNoEnemySliceData = (enemyTeamStats?.games ?? 0) <= 0
  const useLeagueBp1Fallback = banPhase === 'BP1' && hasNoEnemySliceData
  const lateRoleCue = useMemo(() => {
    const isBp2 = nextSlot?.action === 'ban' && banPhase === 'BP2'
    if (enemyPicks.length < 3 && !isBp2 && currentGamePicks.length < 6) return undefined
    const matrix = enemyTeam?.draftSlotRoleMatrix?.[yearSlice]
    const games = (matrix?.blue_games ?? 0) + (matrix?.red_games ?? 0)
    if (games < (yearSlice === 'all' ? 10 : 5)) return undefined
    const earlyCounts = ['P1', 'P2', 'P3'].reduce<Record<Role, number>>((totals, slot) => {
      for (const role of roles) totals[role] += matrix?.pick_order?.[slot]?.[role] ?? 0
      return totals
    }, { TOP: 0, JGL: 0, MID: 0, BOT: 0, SUP: 0 })
    return Array.from(enemyOpenRoles)
      .map((role) => ({ role, earlyShare: earlyCounts[role] / games, games }))
      .filter((entry) => entry.earlyShare >= 0.65)
      .sort((left, right) => right.earlyShare - left.earlyShare || roles.indexOf(left.role) - roles.indexOf(right.role))[0]
  }, [banPhase, currentGamePicks.length, enemyOpenRoles, enemyPicks.length, enemyTeam, nextSlot?.action, yearSlice])
  const symmetricMatchBanPairs = useMemo(() => getSymmetricMatchBanPairs(yearData, yearSlice), [yearData, yearSlice])
  const matchBanPartners = useMemo(() => {
    const partners = new Map<string, { championKey: string; championName: string }>()
    for (const pair of symmetricMatchBanPairs) {
      for (const index of [0, 1] as const) {
        const key = suggestionKey(pair.championKeys[index], pair.role)
        if (!partners.has(key)) partners.set(key, {
          championKey: pair.championKeys[1 - index],
          championName: pair.championNames[1 - index],
        })
      }
    }
    return partners
  }, [symmetricMatchBanPairs])
  const denyResponseSuggestions = useMemo(() => toOpenBanRoleSuggestions(ownPicks.flatMap((action) => {
    const position = currentGamePicks.indexOf(action) + 1
    const sourceRole = assignedRoleForAction(action)
    return getReplies(yearData, responseMode, action.championKey, pickRotation(position), sourceRole,
      championByKey, yearSlice)
      .filter((reply) => replyMatchesOpenRole(reply, enemyOpenRoles, championByKey, yearSlice))
      .filter((reply) => !unavailable(reply.champion_key))
      .map((reply) => ({ ...reply, label: `Counter vs. ${action.championName}` }))
  }).sort((left, right) => (right.lift ?? 0) - (left.lift ?? 0) || right.n - left.n), enemyOpenRoles,
  (item, role) => `${item.label} · ${role} · ${item.n}/${item.N ?? 0} · ${liftLabel(item.lift)}`)
    .filter((item, index, list) => list.findIndex((candidate) => candidate.champion_key === item.champion_key) === index)
    .slice(0, 3), [assignedRoleForAction, championByKey, currentGamePicks, enemyOpenRoles, ownPicks, responseMode, toOpenBanRoleSuggestions, unavailable, yearData, yearSlice])
  const bp1OwnProtectionSuggestions = useMemo(() => banPhase === 'BP1'
    ? annotateMatchBanSuggestions(denyResponseSuggestions, matchBanPartners, banned)
    : denyResponseSuggestions, [banPhase, banned, denyResponseSuggestions, matchBanPartners])

  const facedBanBucket = enemyTeamStats?.bans[banPhase === 'BP1' ? 'bp1_faced' : 'bp2_faced']
  const facedBanSuggestions = useMemo(() => (facedBanBucket?.champions ?? []).flatMap((ban): DraftSuggestion[] => {
    if (unavailable(ban.champion_key)) return []
    const champion = championByKey.get(ban.champion_key)
    const role = (viableBanRolesByChampion.get(ban.champion_key) ?? [])
      .filter((candidate) => enemyOpenRoles.has(candidate))
      .sort((left, right) => (champion?.roleSplits?.[yearSlice][right].games ?? 0)
        - (champion?.roleSplits?.[yearSlice][left].games ?? 0)
        || roles.indexOf(left) - roles.indexOf(right))[0]
    if (!role) return []
    const games = facedBanBucket?.games ?? 0
    const rate = games ? ban.n / games : 0
    return [{
      champion_key: ban.champion_key,
      champion_name: champion?.name ?? ban.champion_name,
      role,
      basis: `${banPhase} faced ${ban.n}/${games} (${Math.round(rate * 100)}%)`,
      metric: pct(rate),
      tooltip: `${banPhase} faced counts are champion-level, not split by lane. ${banPhase} faced ${ban.n}/${games} (${Math.round(rate * 100)}%).`,
    }]
  }).sort((left, right) => Number.parseFloat(right.metric ?? '0') - Number.parseFloat(left.metric ?? '0')).slice(0, 3),
  [banPhase, championByKey, enemyOpenRoles, facedBanBucket, unavailable, viableBanRolesByChampion, yearSlice])
  const bp1MatchBanSuggestions = useMemo(() => banPhase === 'BP1' ? symmetricMatchBanPairs.flatMap((pair): DraftSuggestion[] => {
    const bannedIndex = pair.championKeys.findIndex((key) => banned.has(key))
    if (bannedIndex < 0 || !enemyOpenRoles.has(pair.role)) return []
    const openIndex = 1 - bannedIndex
    const openKey = pair.championKeys[openIndex]
    const bannedName = championByKey.get(pair.championKeys[bannedIndex])?.name ?? pair.championNames[bannedIndex]
    const champion = championByKey.get(openKey)
    if (!champion || unavailable(openKey)
      || !(viableBanRolesByChampion.get(openKey) ?? []).includes(pair.role)) return []
    return [{
      champion_key: openKey,
      champion_name: champion.name,
      role: pair.role,
      basis: `Match ban · ${pair.role}`,
      badges: ['Match ban'],
      detail: `Paired with banned ${bannedName}`,
      tooltip: `Paired with banned ${bannedName} — leaving ${champion.name} open removes its main answer`,
    }]
  }).filter((item, index, list) => list.findIndex((candidate) => candidate.champion_key === item.champion_key
    && candidate.role === item.role) === index).slice(0, 3) : [],
  [banPhase, banned, championByKey, enemyOpenRoles, symmetricMatchBanPairs, unavailable, viableBanRolesByChampion])
  const bp1CommonBanSuggestions = useMemo(() => {
    const combined = [...bp1MatchBanSuggestions, ...annotateMatchBanSuggestions(facedBanSuggestions, matchBanPartners, banned)]
    return combined.filter((item, index, list) => list.findIndex((candidate) => candidate.champion_key === item.champion_key
      && candidate.role === item.role) === index).slice(0, 3)
  }, [banned, bp1MatchBanSuggestions, facedBanSuggestions, matchBanPartners])
  const bp1ThirdBanSuggestions = useMemo(() => annotateMatchBanSuggestions(
    useLeagueBp1Fallback ? leagueVolumeBanSuggestions : enemyComfortSuggestions, matchBanPartners, banned,
  ), [banned, enemyComfortSuggestions, leagueVolumeBanSuggestions, matchBanPartners, useLeagueBp1Fallback])

  const metaGamesFloor = yearSlice === 'all' ? 20 : 8
  const metaThreatSuggestions = useMemo(() => {
    if (!enemyOpenRoles.size) return []
    const candidates = champions.flatMap((champion) => {
      if (unavailable(champion.key)) return []
      return Array.from(enemyOpenRoles).flatMap((role) => {
        const stats = champion.roleSplits?.[yearSlice]?.[role]
        if (!stats || stats.games < metaGamesFloor
          || !(viableBanRolesByChampion.get(champion.key) ?? []).includes(role)) return []
        const lowerBound = wilsonLB(stats.wins, stats.games)
        return [{
          champion_key: champion.key,
          champion_name: champion.name,
          role,
          basis: `Meta · ${pct(stats.wins / stats.games)} (${stats.games}g) · ${role}`,
          metric: pct(stats.wins / stats.games),
          tooltip: `Meta ${role} · ${stats.games} role games · raw WR ${pct(stats.wins / stats.games)} · Wilson 95% lower bound ${pct(lowerBound)}. Ranked by Wilson confidence and role-game volume.`,
          wins: stats.wins,
          games: stats.games,
          lowerBound,
        }]
      })
    })
    const maxGames = Math.max(1, ...candidates.map((item) => item.games))
    const score = (item: typeof candidates[number]) => META_WILSON_WEIGHT * item.lowerBound
      + META_VOLUME_WEIGHT * Math.log1p(item.games) / Math.log1p(maxGames)
    return candidates.sort((left, right) => score(right) - score(left)
      || right.lowerBound - left.lowerBound || right.games - left.games
      || left.champion_name.localeCompare(right.champion_name))
      .filter((item, index, list) => list.findIndex((candidate) => candidate.champion_key === item.champion_key) === index)
      .slice(0, 3)
  }, [champions, enemyOpenRoles, metaGamesFloor, unavailable, viableBanRolesByChampion, yearSlice])

  const verifiedSynergyBanSuggestions = useMemo(() => currentGamePicks.filter((action) => action.side === enemySide).flatMap((action): DraftSuggestion[] => {
    const enemyRole = assignedRoleForAction(action)
    if (!enemyRole) return []
    return verifiedDuoPairs.flatMap((duo) => {
      const index = duo.roles.findIndex((role, duoIndex) => role === enemyRole
        && normalizeChampionName(duo.champs[duoIndex]) === normalizeChampionName(action.championName))
      if (index < 0) return []
      const partnerIndex = index === 0 ? 1 : 0
      const role = duo.roles[partnerIndex]
      const champion = championByNormalizedName.get(normalizeChampionName(duo.champs[partnerIndex]))
      if (!enemyOpenRoles.has(role) || !champion || unavailable(champion.key)
        || !(viableBanRolesByChampion.get(champion.key) ?? []).includes(role)) return []
      return [{
        champion_key: champion.key,
        champion_name: champion.name,
        role,
        basis: `Pairs w/ ${action.championName} · ${role}`,
        metric: `Patch ${verifiedDuoPatch}`,
      }]
    })
  }).filter((item, index, list) => list.findIndex((candidate) => candidate.champion_key === item.champion_key) === index).slice(0, 3),
  [championByNormalizedName, enemyOpenRoles, enemySide, currentGamePicks, assignedRoleForAction, unavailable, viableBanRolesByChampion])
  const thirdBanColumn = banPhase === 'BP2' && verifiedSynergyBanSuggestions.length
    ? verifiedSynergyBanSuggestions
    : metaThreatSuggestions




  return (
    <section className="draft-suggestion-strip" aria-label="Draft suggestions">
      {draftComplete ? (
        <div className="draft-suggestion-complete">
          <button type="button" onClick={onContinueToBrief}>Continue to Pre-Game Brief →</button>
        </div>
      ) : nextSlot?.action === 'pick' ? (
        <div className="draft-suggestion-columns">
          {isOpeningPick ? <ComfortSuggestionColumn
            key={`col-comfort:${draftTurnKey}`}
            title={activeTeam?.id === myTeamId ? 'Our Comfort Picks' : `${activeTeam?.name ?? 'Picking Team'} Comfort`}
            coachingCaption={draftPhaseCaption}
            initialRole={inferredPaceRole}
            openRoles={activeOpenRoles}
            suggestionsByRole={ownComfortByRole}
            duoCues={duoCueByCandidate}
            onChampionAction={onChampionAction}
            onChampionHover={onChampionHover}
          /> : <DraftSuggestionColumn
            key={`col-responses:${draftTurnKey}`}
            title="Common Responses"
            coachingCaption={draftPhaseCaption}
            headerAction={<div className="draft-header-cues">
              <ResponseModeToggle mode={responseMode} onChange={onResponseModeChange} />
              {lateRoleCue && enemyTeam && <DraftTooltipTrigger className="draft-late-role-cue" tabIndex={0}
                tooltip={`${enemyTeam.name} normally picks ${lateRoleCue.role} early (${Math.round(lateRoleCue.earlyShare * 100)}% in P1–P3, ${lateRoleCue.games}g) — expect late pocket/counter risk`}
                label={`Holding ${lateRoleCue.role}: ${enemyTeam.name} normally picks ${lateRoleCue.role} early (${Math.round(lateRoleCue.earlyShare * 100)}% in P1–P3, ${lateRoleCue.games}g) — expect late pocket/counter risk`}>
                Holding {lateRoleCue.role}
              </DraftTooltipTrigger>}
            </div>}
            items={displayedResponseSuggestions}
            duoCues={duoCueByCandidate}
            emptyMessage="No qualifying open-role replies for this slice."
            note={responseFallbackNote}
            action="pick"
            onChampionAction={onChampionAction}
            onChampionHover={onChampionHover}
          />}
          {isOpeningPick ? <DraftSuggestionColumn
            key={`col-blinds:${draftTurnKey}`}
            title="Viable Blinds"
            headerAction={<InfoTip metric="Viable Blinds" lines={viableBlindsInfoLines} details={viableBlindsInfoDetails} />}
            items={viableBlindSuggestions}
            duoCues={duoCueByCandidate}
            emptyMessage={noOpenBlindsMessage}
            action="pick"
            onChampionAction={onChampionAction}
            onChampionHover={onChampionHover}
          /> : <BlindComfortColumn
            key={`col-blinds-comfort:${gameNumber}:${pickPhaseKey}`}
            defaultMode={isLatePickPhase ? 'comfort' : 'blinds'}
            comfortTitle={activeTeam?.id === myTeamId ? 'Our Comfort' : `${activeTeam?.name ?? 'Picking Team'} Comfort`}
            initialRole={inferredPaceRole}
            openRoles={activeOpenRoles}
            blindItems={viableBlindSuggestions}
            comfortSuggestions={ownComfortByRole}
            duoCues={duoCueByCandidate}
            onChampionAction={onChampionAction}
            onChampionHover={onChampionHover}
          />}
          <PaceSuggestionColumn
            key={`col-pace:${draftTurnKey}`}
            initialRole={inferredPaceRole}
            openRoles={activeOpenRoles}
            suggestionsByRole={paceSuggestionsByRole}
            duoCues={duoCueByCandidate}
            onChampionAction={onChampionAction}
            onChampionHover={onChampionHover}
          />
        </div>
      ) : nextSlot?.action === 'ban' ? (
        <div className="draft-suggestion-columns">
          <DraftSuggestionColumn
            key={`col-bp-protect:${draftTurnKey}`}
            title="Own Pick Protection"
            coachingCaption={draftPhaseCaption}
            items={banPhase === 'BP1' ? bp1OwnProtectionSuggestions : denyResponseSuggestions}
            emptyMessage={ownPicks.length ? 'No qualifying replies target the enemy’s open roles.' : 'No own picks yet — populates once picks start'}
            action="ban"
            onChampionAction={onChampionAction}
            onChampionHover={onChampionHover}
          />
          <DraftSuggestionColumn
            key={`col-bp-common:${draftTurnKey}`}
            title={`Common Bans vs. ${enemyTeam?.name ?? 'Enemy'}`}
            headerAction={<div className="draft-header-cues">
              {lateRoleCue && enemyTeam && <DraftTooltipTrigger className="draft-late-role-cue" tabIndex={0}
                tooltip={`${enemyTeam.name} normally picks ${lateRoleCue.role} early (${Math.round(lateRoleCue.earlyShare * 100)}% in P1–P3, ${lateRoleCue.games}g) — expect late pocket/counter risk`}
                label={`Holding ${lateRoleCue.role}: ${enemyTeam.name} normally picks ${lateRoleCue.role} early (${Math.round(lateRoleCue.earlyShare * 100)}% in P1–P3, ${lateRoleCue.games}g) — expect late pocket/counter risk`}>
                Holding {lateRoleCue.role}
              </DraftTooltipTrigger>}
              {banPhase === 'BP1' && <InfoTip metric="BP1 Ban Math" lines={bp1BanInfoLines} details={bp1BanInfoDetails} />}
            </div>}
            items={banPhase === 'BP1' ? bp1CommonBanSuggestions : facedBanSuggestions}
            emptyMessage={`No ${banPhase} faced-ban entries match the enemy’s open roles.`}
            action="ban"
            onChampionAction={onChampionAction}
            onChampionHover={onChampionHover}
          />
          <DraftSuggestionColumn
            key={`col-bp-meta:${draftTurnKey}`}
            title={useLeagueBp1Fallback
              ? `Meta bans (no ${yearSlice === 'y2026' ? '2026' : '2025–26'} team data)`
              : banPhase === 'BP1' ? 'Enemy Comfort Picks' : 'Synergy / Meta Bans'}
            items={banPhase === 'BP1' ? bp1ThirdBanSuggestions : thirdBanColumn}
            emptyMessage={banPhase === 'BP1'
              ? useLeagueBp1Fallback ? 'No available league meta bans in this slice.' : 'No open-role comfort pool entries for this slice.'
              : `No open-role meta threats meet the ${metaGamesFloor}-game floor.`}
            note={useLeagueBp1Fallback && leagueVolumeBanSuggestions.length
              ? 'League-wide role-game volume · not team-specific.'
              : undefined}
            action="ban"
            onChampionAction={onChampionAction}
            onChampionHover={onChampionHover}
          />
        </div>
      ) : (
        <div className="draft-suggestion-columns">
          <p className="draft-suggestion-empty">Draft suggestions are unavailable until a turn is active.</p>
        </div>
      )}
    </section>
  )
}

export default function LiveContextStrip(props: LiveContextStripProps) {
  const isComplete = props.currentDraft.filter((action) => action.action === 'pick').length === 10
    && props.currentDraft.filter((action) => action.action === 'ban').length === 10
  if (isComplete) return <LegacyLiveContextStrip {...props} />
  const phaseLabel = props.nextSlot?.phase === 'BAN PHASE 1' ? 'BP1'
    : props.nextSlot?.phase === 'BAN PHASE 2' ? 'BP2' : 'PICK'
  const currentTurn = props.nextSlot
    ? `${props.nextSlot.side} ${props.nextSlot.action === 'ban' ? `Ban ${props.nextSlot.actionNumber}` : `Pick ${props.nextSlot.actionNumber}`} · ${phaseLabel}`
    : 'current turn'
  return <DraftContextStrip
    champions={props.champions}
    blueTeam={props.blueTeam}
    redTeam={props.redTeam}
    slice3={props.slice3}
    yearSlice={props.yearSlice}
    currentDraft={props.currentDraft}
    nextSlot={props.nextSlot}
    currentTurn={currentTurn}
    pickSide={props.pickSide ?? props.nextSlot?.side}
    lockedChampionKeys={props.lockedChampionKeys}
    onChampionAction={props.onChampionAction}
    onChampionHover={props.onChampionHover}
  />
}