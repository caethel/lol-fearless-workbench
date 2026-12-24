import { useMemo, type ReactNode } from 'react'
import ChampionPortrait from './ChampionPortrait'
import InfoTip from './InfoTip'
import RoleIcon from './RoleIcon'
import { getDraftDuoSuggestions, isViableRole, likelyPickRoles, rolePoolPresence } from '../lib/draftContext'
import { normalizeChampionName } from '../lib/teamProfiles'
import { rankSafeOpenersByRole } from '../lib/blindRanking'
import type { Champion, Role, RolePoolChampion, Side, Slice3ResponsePattern, Slice3YearSlice, Team, YearSlice } from '../lib/sliceData'

type DraftContextAction = {
  championKey: string
  championName: string
  side: Side
  action: 'pick' | 'ban'
  role?: Role | 'TBD'
}

type DraftContextStripProps = {
  champions: Champion[]
  blueTeam?: Team
  redTeam?: Team
  slice3: { all: Slice3YearSlice; y2026: Slice3YearSlice } | null
  yearSlice: YearSlice
  currentDraft: DraftContextAction[]
  nextSlot?: Pick<DraftContextAction, 'action' | 'side'> & { phase?: string; actionNumber?: number }
  currentTurn: string
  pickSide?: Side
  lockedChampionKeys: Set<string>
  onChampionAction: (championKey: string, role?: Role) => void
  onChampionHover: (champion: { key: string; name: string } | null) => void
}

type ContextPick = { champion: Champion; role: Role; rate: number; games: number; denominator: number }

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const priorityTipLines = [
  'Protect the enemy roles with the fewest viable choices, or prioritize your next open role.',
  'Comfort uses team role share; thin pools are surfaced before broad role options.',
]
const priorityTipDetails = [
  'BP2 ranks the enemy’s unfilled roles by remaining viable comfort pool (THIN = 2 or fewer), then their next pick-order share.',
  'Pick turns promote an open BOT+SUP completion when a qualifying ally half is locked; otherwise roles follow pick_order for the acting side.',
  'Missing pick-order or role-pool denominators are unavailable, never inferred as zero.',
]
const synergyTipLines = [
  'Prioritizes available lane partners that are unusually common with the locked champion.',
  'W–L is shown honestly; pair lift does not require a 50% win rate or positive synergy.',
]
const synergyTipDetails = [
  'Directional affinity lift = (pair games / locked-anchor games) / (partner games / all role games). The share is always conditional on the locked anchor.',
  'League gate: 10 games (All) / 5 (2026), anchor share ≥15%, lift ≥2.0×. Team signature: 6/4 pair games and ≥35% of the team’s anchor-role games; WR and synergy are ungated.',
  'Team rows win source ties and show their full team name plus league share/lift in the title. League rows use uncapped slice3.pair_stats.',
  'Cache provenance: slice3_drafts.pkl; role assignments are unverified against current build_slice2.py guardrails.',
]
const comfortTipLines = [
  'Ban turns show enemy comfort only in open, viable roles; picks show safe openers or observed replies.',
  'Low-n comfort is used only when an open role has no regular-sample entry.',
]

function indexRolePools(team: Team | undefined, yearSlice: YearSlice, canonicalKey: (key: string) => string) {
  return Object.fromEntries(roles.map((role) => {
    const pool: Record<string, RolePoolChampion> = {}
    for (const [key, stats] of Object.entries(team?.rolePools?.[yearSlice]?.[role] ?? {})) {
      const normalizedKey = canonicalKey(key)
      const previous = pool[normalizedKey]
      pool[normalizedKey] = previous ? {
        games: previous.games + stats.games,
        wins: previous.wins + stats.wins,
        blue_games: previous.blue_games + stats.blue_games,
        red_games: previous.red_games + stats.red_games,
      } : stats
    }
    return [role, pool]
  })) as Record<Role, Record<string, RolePoolChampion>>
}

function ContextColumn({ title, caption, tipLines, tipDetails, children }: {
  title: string
  caption?: string
  tipLines: string[]
  tipDetails: string[]
  children: ReactNode
}) {
  return (
    <section className="draft-context-column" aria-label={title}>
      <header>
        <div><h3>{title}</h3>{caption && <span className={caption.startsWith('Holding ') ? 'draft-context-holding' : undefined}>{caption}</span>}</div>
        <InfoTip metric={title} lines={tipLines} details={tipDetails} />
      </header>
      <div className="draft-context-items" data-context-column={title}>{children}</div>
    </section>
  )
}

function ContextChampionButton({ champion, role, currentTurn, selectable, onChampionAction, onChampionHover, className, contentClassName = 'draft-context-pick-content', titleOverride, children }: {
  champion: Champion
  role: Role
  currentTurn: string
  selectable: boolean
  onChampionAction: (championKey: string, role?: Role) => void
  onChampionHover: (champion: { key: string; name: string } | null) => void
  className: string
  contentClassName?: string
  titleOverride?: string
  children: ReactNode
}) {
  const title = titleOverride ?? (selectable
    ? `Click to select ${champion.name} for ${currentTurn}`
    : `${champion.name} is unavailable for ${currentTurn}`)
  return (
    <button type="button" className={className} disabled={!selectable} title={title} aria-label={title}
      onClick={() => onChampionAction(champion.key, role)}
      onMouseEnter={() => selectable && onChampionHover({ key: champion.key, name: champion.name })}
      onMouseLeave={() => onChampionHover(null)}
      onFocus={() => selectable && onChampionHover({ key: champion.key, name: champion.name })}
      onBlur={() => onChampionHover(null)}>
      <span className={contentClassName}>{children}</span>
    </button>
  )
}

type ContextAdvice = {
  key: string
  champion: Champion
  role: Role
  label: string
  anchorName?: string
  source: string
  games: number
  statLabel?: 'games' | 'replies'
  wins?: number
  lift?: number
  liftUnit?: 'ratio' | 'pp'
  matchBanReverse?: boolean
  rate?: number
  lowN?: boolean
  title: string
}

export default function DraftContextStrip({ champions, blueTeam, redTeam, slice3, yearSlice, currentDraft, nextSlot, currentTurn, pickSide, lockedChampionKeys, onChampionAction, onChampionHover }: DraftContextStripProps) {
  const yearData = slice3?.[yearSlice]
  const currentPicks = currentDraft.filter((entry) => entry.action === 'pick')
  const actingSide = nextSlot?.side ?? pickSide ?? currentDraft.at(-1)?.side
  const actingEnemySide: Side | undefined = actingSide === 'Blue' ? 'Red' : actingSide === 'Red' ? 'Blue' : undefined
  const actingTeam = actingSide === 'Blue' ? blueTeam : actingSide === 'Red' ? redTeam : undefined
  const actingEnemyTeam = actingEnemySide === 'Blue' ? blueTeam : actingEnemySide === 'Red' ? redTeam : undefined
  const phase = nextSlot?.phase?.includes('BAN PHASE 1') || currentTurn.includes('BP1') ? 'BP1'
    : nextSlot?.phase?.includes('BAN PHASE 2') || currentTurn.includes('BP2') ? 'BP2' : 'PICK'
  const action = nextSlot?.action ?? (phase === 'PICK' ? 'pick' : 'ban')
  const championByKey = useMemo(() => new Map(champions.map((champion) => [champion.key, champion])), [champions])
  const championByNormalizedName = useMemo(() => new Map<string, Champion>(champions.flatMap((champion): [string, Champion][] => [
    [normalizeChampionName(champion.key), champion],
    [normalizeChampionName(champion.name), champion],
  ])), [champions])
  const canonicalKey = (key: string) => championByNormalizedName.get(normalizeChampionName(key))?.key ?? key
  const championRole = (entry: DraftContextAction): Role | undefined => {
    if (entry.role && entry.role !== 'TBD') return entry.role
    const champion = championByKey.get(canonicalKey(entry.championKey))
    const splits = champion?.roleSplits?.[yearSlice]
    return splits ? roles.slice().sort((left, right) => splits[right].games - splits[left].games
      || roles.indexOf(left) - roles.indexOf(right))[0] : undefined
  }
  const locked = new Set(Array.from(lockedChampionKeys, canonicalKey))
  const banned = new Set(currentDraft.filter((entry) => entry.action === 'ban').map((entry) => canonicalKey(entry.championKey)))
  const picked = new Set(currentPicks.map((entry) => canonicalKey(entry.championKey)))
  const usedThisDraft = new Set(currentDraft.map((entry) => canonicalKey(entry.championKey)))
  const isUnavailable = (key: string) => banned.has(canonicalKey(key)) || picked.has(canonicalKey(key)) || locked.has(canonicalKey(key))
  const isSelectable = (key: string) => Boolean(nextSlot) && !usedThisDraft.has(canonicalKey(key))
    && (action !== 'pick' || (!locked.has(canonicalKey(key)) && !banned.has(canonicalKey(key))))
  const openRolesFor = (side: Side | undefined) => new Set(roles.filter((role) => side && !currentPicks.some((entry) =>
    entry.side === side && championRole(entry) === role)))
  const actingOpenRoles = openRolesFor(actingSide)
  const enemyOpenRoles = openRolesFor(actingEnemySide)
  const actingPools = indexRolePools(actingTeam, yearSlice, canonicalKey)
  const enemyPools = indexRolePools(actingEnemyTeam, yearSlice, canonicalKey)
  const activePickNumber = currentPicks.filter((entry) => entry.side === actingSide).length + 1
  const enemyPickNumber = currentPicks.filter((entry) => entry.side === actingEnemySide).length + 1
  const pairTeam = phase === 'BP1' || phase === 'BP2' ? actingEnemyTeam : actingTeam
  const pairTeamStats = pairTeam ? yearData?.teams[pairTeam.id] : undefined
  const activeDraftPicks = currentPicks.flatMap((entry) => {
    const role = championRole(entry)
    return role ? [{ key: canonicalKey(entry.championKey), role, side: entry.side }] : []
  })
  const pairSuggestions = yearData ? getDraftDuoSuggestions({
    pairStats: yearData.pair_stats,
    roleTotals: yearData.role_totals,
    teamStats: pairTeamStats,
    teamName: pairTeam?.name,
    team: pairTeam,
    yearSlice,
    phase,
    action,
    actingSide,
    picks: activeDraftPicks,
    openRoles: phase === 'BP1' || phase === 'BP2' ? enemyOpenRoles : actingOpenRoles,
    unavailableKeys: new Set([...usedThisDraft, ...locked]),
    canonicalKey,
    canPlay: (key, role) => {
      const champion = championByKey.get(canonicalKey(key))
      return Boolean(champion && isViableRole(champion, role, yearSlice))
    },
  }) : []
  const pairAdvice: ContextAdvice[] = pairSuggestions.flatMap((entry) => {
    const champion = championByKey.get(canonicalKey(entry.championKey))
    if (!champion) return []
    const record = entry.wins === undefined ? `${entry.games} games` : `${entry.wins}–${entry.games - entry.wins}`
    const share = entry.share === undefined ? 'n/a' : `${(entry.share * 100).toFixed(1)}%`
    const title = `${entry.sourceName} · anchor share ${share} · S(A,B) ${entry.synergy?.toFixed(3) ?? 'n/a'} · n=${entry.games}`
      + (entry.source === 'team' && entry.leagueGames ? ` · league n=${entry.leagueGames}, share ${entry.leagueShare === undefined ? 'n/a' : `${(entry.leagueShare * 100).toFixed(1)}%`}, lift ${entry.leagueLift?.toFixed(2) ?? 'n/a'}×` : '')
    return [{
      key: entry.key, champion, role: entry.role, label: entry.label, anchorName: entry.anchorName,
      source: entry.source === 'team' ? 'Team' : 'League', games: entry.games, wins: entry.wins,
      lift: entry.lift, liftUnit: 'ratio' as const, rate: entry.share, title: `${title} · ${record}`,
    }]
  })

  const responseFloor = yearSlice === 'all' ? 8 : 4
  const liftFloor = 0.05
  const getResponseAdvice = (patterns: Slice3ResponsePattern[],
    anchors: { key: string; name: string; role?: Role }[], targetSide: Side | undefined, label: string,
    symmetric = false): ContextAdvice[] => {
    const targetOpen = openRolesFor(targetSide)
    const direct = anchors.flatMap((anchor) => patterns.flatMap((pattern) => {
      if (canonicalKey(pattern.champion_key) !== canonicalKey(anchor.key)
        || (anchor.role && pattern.role && anchor.role !== pattern.role)) return []
      return pattern.replies.flatMap((reply) => {
        const champion = championByKey.get(canonicalKey(reply.champion_key))
        const role = reply.role ?? pattern.role ?? (champion?.roleSplits?.[yearSlice]
          ? roles.slice().sort((left, right) => champion.roleSplits![yearSlice][right].games - champion.roleSplits![yearSlice][left].games)[0]
          : undefined)
        if (!champion || !role || !targetOpen.has(role) || reply.n < responseFloor || (reply.lift ?? -1) < liftFloor
          || isUnavailable(champion.key) || !isViableRole(champion, role, yearSlice)) return []
        return [{
          key: `${label}:${canonicalKey(anchor.key)}:${champion.key}:${role}`,
          champion, role, label, anchorName: anchor.name, source: 'Pro reply', games: reply.n, liftUnit: 'pp' as const,
          lift: reply.lift, title: `${anchor.name} → ${champion.name} · n=${reply.n}/${reply.N} · lift +${((reply.lift ?? 0) * 100).toFixed(1)} pp`,
        }]
      })
    }))
    const reverse = symmetric ? anchors.flatMap((anchor) => patterns.flatMap((pattern) => {
      if (anchor.role && pattern.role && anchor.role !== pattern.role) return []
      return pattern.replies.flatMap((reply) => {
        if (canonicalKey(reply.champion_key) !== canonicalKey(anchor.key)) return []
        const champion = championByKey.get(canonicalKey(pattern.champion_key))
        const role = pattern.role ?? reply.role
        if (!champion || !role || !targetOpen.has(role) || reply.n < responseFloor || (reply.lift ?? -1) < liftFloor
          || isUnavailable(champion.key) || !isViableRole(champion, role, yearSlice)) return []
        return [{
          key: `${label}:reverse:${canonicalKey(anchor.key)}:${champion.key}:${role}`,
          champion, role, label, anchorName: anchor.name, source: 'Pro reply', games: reply.n, liftUnit: 'pp' as const,
          matchBanReverse: true,
          lift: reply.lift, title: `${anchor.name} ↔ ${champion.name} · n=${reply.n}/${reply.N} · lift +${((reply.lift ?? 0) * 100).toFixed(1)} pp`,
        }]
      })
    })) : []
    return [...direct, ...reverse].sort((left, right) => right.games - left.games || (right.lift ?? 0) - (left.lift ?? 0))
  }
  const thisRolePatterns = yearData?.response_modes?.this_role_only ?? []
  const allReplyPatterns = yearData?.response_modes?.all_replies ?? []
  const bannedAnchors = currentDraft.filter((entry) => entry.action === 'ban').map((entry) => ({
    key: canonicalKey(entry.championKey), name: entry.championName,
  }))
  const rawMatchBanAdvice = phase === 'BP1' ? getResponseAdvice(thisRolePatterns, bannedAnchors, actingEnemySide, 'Match ban', true) : []
  const matchBanByTarget = new Map<string, ContextAdvice>()
  for (const candidate of rawMatchBanAdvice) {
    const previous = matchBanByTarget.get(candidate.champion.key)
    if (!previous || (candidate.lift ?? 0) > (previous.lift ?? 0)
      || (candidate.lift === previous.lift && candidate.games > previous.games)) {
      matchBanByTarget.set(candidate.champion.key, candidate)
    }
  }
  const matchBanAdvice = [...matchBanByTarget.values()].sort((left, right) => Number(right.matchBanReverse === true) - Number(left.matchBanReverse === true)
    || (right.lift ?? 0) - (left.lift ?? 0) || right.games - left.games)
  const ownAnchors = activeDraftPicks.filter((entry) => entry.side === actingSide).map((entry) => ({
    key: entry.key, name: championByKey.get(entry.key)?.name ?? entry.key, role: entry.role,
  }))
  const answerAdvice = phase === 'BP2' ? getResponseAdvice(thisRolePatterns, ownAnchors, actingEnemySide, 'Answer') : []
  const lastEnemyPick = [...activeDraftPicks].reverse().find((entry) => entry.side === actingEnemySide)
  const lateReplies = phase === 'PICK' && activePickNumber > 1 && lastEnemyPick
    ? getResponseAdvice(thisRolePatterns, [{ key: lastEnemyPick.key, name: championByKey.get(lastEnemyPick.key)?.name ?? lastEnemyPick.key, role: lastEnemyPick.role }], actingSide, 'Answer')
    : []
  const fallbackReplies = phase === 'PICK' && activePickNumber > 1 && lastEnemyPick && !lateReplies.length
    ? getResponseAdvice(allReplyPatterns, [{ key: lastEnemyPick.key, name: championByKey.get(lastEnemyPick.key)?.name ?? lastEnemyPick.key }], actingSide, 'Answer')
    : []
  const col2Candidates = phase === 'BP1'
    ? [...matchBanAdvice, ...pairAdvice]
    : phase === 'BP2'
      ? [...pairAdvice, ...(pairAdvice.length < 2 ? answerAdvice : [])]
      : pairAdvice.length ? pairAdvice : activePickNumber > 1 ? lateReplies.length ? lateReplies : fallbackReplies : pairAdvice
  const col2Rows = col2Candidates.filter((entry, index, rows) => rows.findIndex((other) => other.champion.key === entry.champion.key) === index).slice(0, 3)
  const claimed = new Set(col2Rows.map((entry) => canonicalKey(entry.champion.key)))

  const rolePoolTotal = (pool: Record<string, RolePoolChampion>) => Object.values(pool).reduce((sum, stats) => sum + stats.games, 0)
  const rolePickGroups = (team: Team | undefined, side: Side | undefined, openRoles: ReadonlySet<Role>, pools: Record<Role, Record<string, RolePoolChampion>>, isBp2: boolean) => {
    if (!team) return []
    const matrix = team.draftSlotRoleMatrix?.[yearSlice]
    const pickNumber = currentPicks.filter((entry) => entry.side === side).length + 1
    const likely = likelyPickRoles(matrix, pickNumber, openRoles, roles.length) ?? []
    const presenceByRole = new Map(likely.map((row) => [row.role, row]))
    const viableCount = (role: Role) => Object.entries(pools[role]).filter(([key]) => {
      const champion = championByKey.get(key)
      return champion && !isUnavailable(key) && isViableRole(champion, role, yearSlice)
    }).length
    let order = [...openRoles]
    if (isBp2) {
      order.sort((left, right) => viableCount(left) - viableCount(right)
        || (presenceByRole.get(right)?.rate ?? 0) - (presenceByRole.get(left)?.rate ?? 0)
        || roles.indexOf(left) - roles.indexOf(right))
    } else if (likely.length) {
      order = likely.map((row) => row.role)
    } else {
      order.sort((left, right) => rolePoolTotal(pools[right]) - rolePoolTotal(pools[left]) || roles.indexOf(left) - roles.indexOf(right))
    }
    if (phase === 'PICK' && side === actingSide) {
      const botSupPair = pairSuggestions.find((entry) => entry.label === 'Pairs' && entry.category === 'BOT+SUP')
      if (botSupPair && order.includes(botSupPair.role)) order = [botSupPair.role, ...order.filter((role) => role !== botSupPair.role)]
    }
    return order.slice(0, 2).map((role) => {
      const pool = pools[role]
      const pick = Object.entries(pool).flatMap(([key, stats]): ContextPick[] => {
        const champion = championByKey.get(key)
        const rate = rolePoolPresence(stats, pool)
        if (!champion || rate === undefined || isUnavailable(key) || claimed.has(canonicalKey(key))
          || !isViableRole(champion, role, yearSlice)) return []
        return [{ champion, role, rate, games: stats.games, denominator: rolePoolTotal(pool) }]
      }).sort((left, right) => right.rate - left.rate || right.games - left.games).slice(0, 1)
      const presence = presenceByRole.get(role)
      return { role, rate: presence?.rate ?? 0, count: presence?.count ?? 0, games: presence?.games ?? 0,
        candidates: pick, thin: isBp2 && viableCount(role) <= 2 }
    })
  }
  const priorityTeam = phase === 'BP1' || phase === 'BP2' ? actingEnemyTeam : actingTeam
  const prioritySide = phase === 'BP1' || phase === 'BP2' ? actingEnemySide : actingSide
  const priorityOpen = phase === 'BP1' || phase === 'BP2' ? enemyOpenRoles : actingOpenRoles
  const priorityPools = phase === 'BP1' || phase === 'BP2' ? enemyPools : actingPools
  const priorityGroups = rolePickGroups(priorityTeam, prioritySide, priorityOpen, priorityPools, phase === 'BP2')
  for (const group of priorityGroups) for (const entry of group.candidates) claimed.add(canonicalKey(entry.champion.key))

  const comfortHighFloor = yearSlice === 'all' ? 6 : 3
  const comfortLowFloor = yearSlice === 'all' ? 3 : 2
  const enemyComfort = phase === 'PICK' ? [] : Array.from(enemyOpenRoles).flatMap((role) => {
    const pool = enemyPools[role]
    const denominator = rolePoolTotal(pool)
    const entries = Object.entries(pool).flatMap(([key, stats]) => {
      const champion = championByKey.get(key)
      const rate = rolePoolPresence(stats, pool)
      if (!champion || rate === undefined || rate < 0.1 || isUnavailable(key) || claimed.has(canonicalKey(key))
        || !isViableRole(champion, role, yearSlice)) return []
      return [{ champion, role, rate, games: stats.games, denominator }]
    }).sort((left, right) => right.rate - left.rate || right.games - left.games)
    const regular = entries.filter((entry) => entry.games >= comfortHighFloor)
    const selected = regular.length ? regular : entries.filter((entry) => entry.games >= comfortLowFloor).map((entry) => ({ ...entry, lowN: true }))
    return selected
  }).sort((left, right) => right.rate - left.rate || right.games - left.games || roles.indexOf(left.role) - roles.indexOf(right.role))
    .filter((entry, index, rows) => rows.findIndex((other) => other.champion.key === entry.champion.key) === index)
    .filter((entry) => !claimed.has(canonicalKey(entry.champion.key))).slice(0, 3)

  const safeOpeners = phase === 'PICK' && activePickNumber === 1 && actingTeam
    ? Object.values(rankSafeOpenersByRole({ champions, team: actingTeam, yearSlice,
      banned, picked, locked })).flatMap((result) => result.rows).filter((entry) => actingOpenRoles.has(entry.role)
      && !claimed.has(canonicalKey(entry.championKey))).sort((left, right) => right.blindScore - left.blindScore)
      .filter((entry, index, rows) => rows.findIndex((other) => other.championKey === entry.championKey) === index).slice(0, 3)
    : []

  const heldRole = (() => {
    if ((phase !== 'BP2' && !(phase === 'PICK' && activePickNumber >= 7)) || !actingEnemyTeam || !actingEnemySide) return undefined
    const matrix = actingEnemyTeam.draftSlotRoleMatrix?.[yearSlice]
    const counts = matrix?.early_hold?.[actingEnemySide]
    const games = actingEnemySide === 'Blue' ? matrix?.blue_games ?? 0 : matrix?.red_games ?? 0
    const floor = yearSlice === 'all' ? 10 : 5
    return roles.find((role) => games >= floor && (counts?.[role] ?? 0) / games >= 0.65)
  })()
  const noHighLift = phase === 'BP2' && !pairSuggestions.some((entry) => entry.label === 'Breakup' && entry.category === 'BOT+SUP')
    ? activeDraftPicks.find((entry) => entry.side === actingEnemySide && (entry.role === 'BOT' || entry.role === 'SUP'))
    : undefined
  const emptyPriorityText = phase === 'BP2' ? 'No open enemy role has a viable comfort entry.' : 'No role-priority data is available for this side.'

  const renderAdvice = (entry: ContextAdvice) => <ContextChampionButton key={entry.key} champion={entry.champion} role={entry.role}
    currentTurn={currentTurn} selectable={isSelectable(entry.champion.key)} onChampionAction={onChampionAction}
    onChampionHover={onChampionHover} className="draft-context-advice" contentClassName="draft-context-advice-content"
    titleOverride={entry.title}>
    <ChampionPortrait name={entry.champion.name} championKey={entry.champion.key} className="draft-context-portrait" />
    <strong>{entry.champion.name}</strong>
    {entry.anchorName && <span>{entry.label === 'Pairs' || entry.label === 'Open duo' ? `w/ ${entry.anchorName}` : `vs ${entry.anchorName}`}</span>}
    <em>{entry.lowN ? 'Low n' : entry.label}</em>
    <small>{entry.source} · {entry.wins === undefined ? `${entry.games} ${entry.statLabel ?? 'replies'}` : `${entry.wins}–${entry.games - entry.wins}`}
      {entry.lift !== undefined && ` · ${entry.liftUnit === 'pp' ? `+${(entry.lift * 100).toFixed(0)} pp` : `${entry.lift.toFixed(1)}×`}`}</small>
  </ContextChampionButton>

  const comfortTitle = phase === 'PICK' ? activePickNumber === 1 ? 'Safe Openers' : 'Replies' : 'Enemy Comfort'
  const comfortAdvice: ContextAdvice[] = phase === 'PICK' && activePickNumber === 1
    ? safeOpeners.flatMap((entry) => {
      const champion = championByKey.get(canonicalKey(entry.championKey))
      return champion ? [{ key: `blind:${entry.championKey}:${entry.role}`, champion, role: entry.role, label: entry.tierBadge,
        source: entry.tierBadge, games: entry.games, wins: entry.wins,
        title: `${entry.tierBadge} safe opener · ${entry.games} games · ${(entry.rawWr * 100).toFixed(1)}% WR · blind score ${entry.blindScore.toFixed(2)}` }] : []
    })
    : phase === 'PICK' ? [...lateReplies.length ? lateReplies : fallbackReplies] : enemyComfort.map((entry) => ({
      key: `comfort:${entry.champion.key}:${entry.role}`, champion: entry.champion, role: entry.role, label: 'Comfort',
      source: `${(entry.rate * 100).toFixed(0)}% role share`, games: entry.games, statLabel: 'games', rate: entry.rate, lowN: 'lowN' in entry,
      title: `${actingEnemyTeam?.name ?? 'Enemy'} ${entry.role} comfort · ${entry.games} games · ${(entry.rate * 100).toFixed(1)}% share`,
    }))
  const col3Rows = comfortAdvice.filter((entry) => !claimed.has(canonicalKey(entry.champion.key)))
    .filter((entry, index, rows) => rows.findIndex((other) => other.champion.key === entry.champion.key) === index).slice(0, 3)
  for (const entry of col3Rows) claimed.add(canonicalKey(entry.champion.key))
  const replyFallbackNote = phase === 'PICK' && activePickNumber > 1 && !lateReplies.length && fallbackReplies.length
    ? 'No same-role reply cleared the sample and +5 pp lift gate; showing qualifying all-role replies.' : undefined
  const col2Empty = phase === 'BP2' && noHighLift
    ? `No high-lift ${championByKey.get(noHighLift.key)?.name ?? noHighLift.key} partner open`
    : phase === 'BP1' ? 'No match-ban or fully-open high-lift pair clears the gates.'
      : phase === 'PICK' && activePickNumber > 1 ? 'No observed pro reply clears the sample and +5 pp lift gates.'
        : 'No qualifying open pair is available for this turn.'

  return (
    <section className="draft-suggestion-strip draft-context-strip" aria-label="Live draft context">
      <div className="draft-context-columns">
        <ContextColumn title={phase === 'BP1' || phase === 'BP2' ? 'Role Pinch' : 'Priority Role'}
          caption={heldRole ? `Holding ${heldRole}` : `${priorityTeam?.name ?? 'Next side'} · P${phase === 'BP1' || phase === 'BP2' ? enemyPickNumber : activePickNumber}`}
          tipLines={priorityTipLines} tipDetails={priorityTipDetails}>
          {priorityGroups.length ? priorityGroups.map((group) => <section className="draft-priority-role" key={group.role}>
            <header><RoleIcon role={group.role} /><strong>{group.role}</strong>{group.thin && <b className="draft-context-thin">THIN</b>}
              <span>{group.rate ? `${(group.rate * 100).toFixed(0)}% pick order` : 'role pool'}</span></header>
            {group.candidates.length ? group.candidates.map((entry) => <ContextChampionButton
              key={`${entry.champion.key}:${entry.role}`} champion={entry.champion} role={entry.role} currentTurn={currentTurn}
              selectable={isSelectable(entry.champion.key)} onChampionAction={onChampionAction} onChampionHover={onChampionHover}
              className="draft-context-pick is-priority-pick">
              <ChampionPortrait name={entry.champion.name} championKey={entry.champion.key} className="draft-context-portrait" />
              <strong>{entry.champion.name}</strong><span>{(entry.rate * 100).toFixed(0)}% · {entry.games}/{entry.denominator}</span>
            </ContextChampionButton>) : <p className="draft-context-empty">No open viable comfort pick.</p>}
          </section>) : <p className="draft-context-empty">{emptyPriorityText}</p>}
        </ContextColumn>

        <ContextColumn title="Live Enablers" caption="Directional affinity · WR ungated" tipLines={synergyTipLines} tipDetails={synergyTipDetails}>
          {noHighLift && <p className="draft-context-silence">{col2Empty}</p>}
          {col2Rows.length ? col2Rows.map(renderAdvice) : !noHighLift && <p className="draft-context-empty">{col2Empty}</p>}
        </ContextColumn>

        <ContextColumn title={comfortTitle} caption={phase === 'PICK' ? activePickNumber === 1 ? actingTeam?.name : `vs ${actingEnemyTeam?.name ?? 'Enemy'}` : actingEnemyTeam?.name}
          tipLines={comfortTipLines} tipDetails={[
            'Ban turns: enemy open viable roles, 6+ games (All) / 3+ (2026), ≥10% role share; if a role has no regular entry, fallback to 3/2 games tagged Low n.',
            'P1 openers are ranked by blindRanking.ts; P2–P10 replies require this_role_only sample 8/4 and lift +5 pp, then all_replies fallback.',
            `Slice is ${yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'}; off-role picks and already used champions are excluded.`,
          ]}>
          {replyFallbackNote && <p className="draft-context-silence">{replyFallbackNote}</p>}
          {col3Rows.length ? col3Rows.map(renderAdvice) : <p className="draft-context-empty">{phase === 'PICK' ? 'No safe opener or qualifying reply is available.' : 'No open enemy comfort entry clears the role and sample checks.'}</p>}
        </ContextColumn>
      </div>
    </section>
  )
}