import { useMemo, type ReactNode } from 'react'
import ChampionPortrait from './ChampionPortrait'
import InfoTip from './InfoTip'
import RoleIcon from './RoleIcon'
import { getDraftDuoSuggestions, isHoldingRolePhase, isPickableInRole, isViableRole, likelyPickRoles, rolePoolPresence } from '../lib/draftContext'
import { hasTeamRoleGames, isAvailableForDraft, meetsRoleFloor } from '../lib/eligibility'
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
const MIN_REPLY_N_ALL = 8
const MIN_REPLY_N_2026 = 4
const MIN_REPLY_LIFT = 0.05
const priorityTipLines = [
  'Protect the enemy roles with the fewest viable choices, or prioritize your next open role.',
  'Comfort uses team role share; thin pools are surfaced before broad role options.',
]
const priorityTipDetails = [
  'BP2 ranks the enemy’s unfilled roles by remaining viable comfort pool (THIN = 2 or fewer), then their next pick-order share.',
  'Role priorities use the next global P1–P10 slot (shown with the team-local slot), not the number of picks that team has made.',
  'Pick-order shares are percentages of all games at that global slot (for example, 31% of all P8); the tooltip keeps the raw count and denominator.',
  'Missing pick-order or role-pool denominators are unavailable, never inferred as zero.',
]
const synergyTipLines = [
  'Highlights available pro pairings that fit the roles still open in this draft.',
  'Use the pair as a draft option, then weigh it against the live matchup and team plan.',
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

function ContextChampionButton({ champion, role, currentTurn, selectable, onChampionAction, onChampionHover, className, contentClassName = 'draft-context-pick-content', titleOverride, dataContextLabel, dataContextAnchorKey, dataContextAnchorRole, dataContextN, dataContextDenominator, dataContextLift, dataContextLiftUnit, staggered, children }: {
  champion: Champion
  role: Role
  currentTurn: string
  selectable: boolean
  onChampionAction: (championKey: string, role?: Role) => void
  onChampionHover: (champion: { key: string; name: string } | null) => void
  className: string
  contentClassName?: string
  titleOverride?: string
  dataContextLabel?: string
  dataContextAnchorKey?: string
  dataContextAnchorRole?: Role
  dataContextN?: number
  dataContextDenominator?: number
  dataContextLift?: number
  dataContextLiftUnit?: 'ratio' | 'pp'
  staggered?: boolean
  children: ReactNode
}) {
  const defaultTitle = selectable
    ? `Click to select ${champion.name} for ${currentTurn}`
    : `${champion.name} is unavailable for ${currentTurn}`
  const title = `${titleOverride ?? defaultTitle}${staggered ? ' · Staggered — enemy can steal half' : ''}`
  return (
    <button type="button" className={className} disabled={!selectable} title={title} aria-label={title}
      data-context-key={champion.key} data-context-role={role} data-context-label={dataContextLabel}
      data-context-anchor-key={dataContextAnchorKey} data-context-anchor-role={dataContextAnchorRole}
      data-context-n={dataContextN} data-context-denominator={dataContextDenominator}
      data-context-lift={dataContextLift} data-context-lift-unit={dataContextLiftUnit}
      data-context-staggered={staggered ? 'true' : undefined}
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
  anchorKey?: string
  anchorRole?: Role
  source: string
  games: number
  denominator?: number
  statLabel?: 'games' | 'replies' | 'bans'
  wins?: number
  lift?: number
  liftUnit?: 'ratio' | 'pp'
  matchBanReverse?: boolean
  rate?: number
  lowN?: boolean
  staggered?: boolean
  duoPartner?: { champion: Champion; role: Role }
  duoPairKey?: string
  leagueWins?: number
  leagueGames?: number
  leagueShare?: number
  leagueLift?: number
  title: string
}

export default function DraftContextStrip({ champions, blueTeam, redTeam, slice3, yearSlice, currentDraft, nextSlot, currentTurn, pickSide, lockedChampionKeys, onChampionAction, onChampionHover }: DraftContextStripProps) {
  const yearData = slice3?.[yearSlice]
  const currentPicks = currentDraft.filter((entry) => entry.action === 'pick')
  const actingSide = nextSlot?.side ?? pickSide ?? currentDraft.at(-1)?.side
  const firstPickSide = currentPicks[0]?.side ?? pickSide ?? actingSide
  const globalPickOrder: Side[] = firstPickSide
    ? (['Blue', 'Red', 'Red', 'Blue', 'Blue', 'Red', 'Red', 'Blue', 'Blue', 'Red'] as Side[])
      .map((side) => firstPickSide === 'Blue' ? side : side === 'Blue' ? 'Red' : 'Blue')
    : []
  const globalPickNumberFor = (side: Side | undefined) => {
    if (!side) return undefined
    for (let index = currentPicks.length; index < globalPickOrder.length; index += 1) {
      if (globalPickOrder[index] === side) return index + 1
    }
    return undefined
  }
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
  const locked = new Set(Array.from(lockedChampionKeys, canonicalKey))
  const banned = new Set(currentDraft.filter((entry) => entry.action === 'ban').map((entry) => canonicalKey(entry.championKey)))
  const picked = new Set(currentPicks.map((entry) => canonicalKey(entry.championKey)))
  const isAvailable = (key: string) => isAvailableForDraft({ key, turnKind: action, bannedKeys: banned,
    pickedKeys: picked, fearlessLockedKeys: locked })
  const isUnavailable = (key: string) => !isAvailable(key)
  const unavailableKeys = new Set(champions.filter((champion) => !isAvailable(champion.key)).map((champion) => canonicalKey(champion.key)))
  const isSelectable = (key: string) => Boolean(nextSlot) && isAvailable(key)
  const openRolesFor = (side: Side | undefined) => new Set(roles.filter((role) => side && !currentPicks.some((entry) =>
    entry.side === side && entry.role === role)))
  const actingOpenRoles = openRolesFor(actingSide)
  const enemyOpenRoles = openRolesFor(actingEnemySide)
  const canPlay = (key: string, role: Role) => {
    const champion = championByKey.get(canonicalKey(key))
    return Boolean(champion && isViableRole(champion, role, yearSlice))
  }
  const canSuggestInRole = (key: string, role: Role, side: Side | undefined) =>
    isPickableInRole(canonicalKey(key), role, openRolesFor(side), unavailableKeys, canPlay, action)
  const actingPools = indexRolePools(actingTeam, yearSlice, canonicalKey)
  const enemyPools = indexRolePools(actingEnemyTeam, yearSlice, canonicalKey)
  const rolePoolGames = (team: Team | undefined, role: Role, key: string) => {
    const games = Object.entries(team?.rolePools?.[yearSlice]?.[role] ?? {})
      .find(([poolKey]) => canonicalKey(poolKey) === canonicalKey(key))?.[1].games
    return hasTeamRoleGames(games) ? games : 0
  }
  const activePickNumber = currentPicks.filter((entry) => entry.side === actingSide).length + 1
  const staggeredPick = phase === 'PICK' && ((actingSide === 'Red' && activePickNumber === 2)
    || (actingSide === 'Blue' && (activePickNumber === 3 || activePickNumber === 5)))
  const pairTeam = phase === 'BP1' || phase === 'BP2' ? actingEnemyTeam : actingTeam
  const pairTeamStats = pairTeam ? yearData?.teams[pairTeam.id] : undefined
  const activeDraftPicks = currentPicks.flatMap((entry) => {
    const role = entry.role && entry.role !== 'TBD' ? entry.role : undefined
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
    unavailableKeys,
    staggered: staggeredPick,
    canonicalKey,
    canPlay,
  }) : []
  const pairAdvice: ContextAdvice[] = pairSuggestions.flatMap((entry) => {
    const champion = championByKey.get(canonicalKey(entry.championKey))
    if (!champion) return []
    const record = entry.wins === undefined ? `${entry.games} games` : `${entry.wins}–${entry.games - entry.wins}`
    const share = entry.share === undefined ? 'n/a' : `${(entry.share * 100).toFixed(1)}%`
    const leagueShare = entry.leagueShare === undefined ? 'n/a' : `${(entry.leagueShare * 100).toFixed(1)}%`
    const leagueRecord = entry.leagueWins === undefined || entry.leagueGames === undefined
      ? 'n/a' : `${entry.leagueWins}–${entry.leagueGames - entry.leagueWins}`
    const pairLabel = `${entry.championName} (${entry.role}) + ${entry.anchorName} (${entry.anchorRole})`
    const title = entry.source === 'team'
      ? `${pairLabel} · ${entry.sourceName} · Team record ${record} · Team anchor share ${share} · League record ${leagueRecord}`
        + ` · League lift ${entry.leagueLift?.toFixed(2) ?? 'n/a'}× · League anchor share ${leagueShare}`
        + ` · S(A,B) ${entry.synergy?.toFixed(3) ?? 'n/a'}`
      : `${pairLabel} · League record ${record} · League lift ${entry.lift?.toFixed(2) ?? 'n/a'}×`
        + ` · League anchor share ${share} · S(A,B) ${entry.synergy?.toFixed(3) ?? 'n/a'} · n=${entry.games}`
    const duoPartner = entry.label === 'Open duo' ? championByKey.get(canonicalKey(entry.anchorKey)) : undefined
    return [{
      key: entry.key, champion, role: entry.role, label: entry.label, anchorName: entry.anchorName,
      anchorKey: entry.anchorKey, anchorRole: entry.anchorRole,
      source: entry.source === 'team' ? 'Team' : 'League', games: entry.games, wins: entry.wins,
      lift: entry.source === 'team' ? entry.leagueLift : entry.lift, liftUnit: 'ratio' as const,
      rate: entry.share, staggered: entry.staggered,
      duoPartner: duoPartner ? { champion: duoPartner, role: entry.anchorRole } : undefined,
      duoPairKey: entry.label === 'Open duo' ? `${entry.category}:${[canonicalKey(entry.championKey), canonicalKey(entry.anchorKey)].sort().join(':')}` : undefined,
      leagueWins: entry.leagueWins, leagueGames: entry.leagueGames,
      leagueShare: entry.leagueShare, leagueLift: entry.leagueLift,
      title,
    }]
  })

  const responseFloor = yearSlice === 'all' ? MIN_REPLY_N_ALL : MIN_REPLY_N_2026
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
        if (!champion || !role || !targetOpen.has(role) || reply.n < responseFloor || (reply.lift ?? -1) < MIN_REPLY_LIFT
          || !canSuggestInRole(champion.key, role, targetSide)) return []
        return [{
          key: `${label}:${canonicalKey(anchor.key)}:${champion.key}:${role}`,
          champion, role, label, anchorName: anchor.name, anchorKey: canonicalKey(anchor.key), anchorRole: anchor.role,
          source: 'Pro reply', games: reply.n, denominator: reply.N, liftUnit: 'pp' as const,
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
        if (!champion || !role || !targetOpen.has(role) || reply.n < responseFloor || (reply.lift ?? -1) < MIN_REPLY_LIFT
          || !canSuggestInRole(champion.key, role, targetSide)) return []
        return [{
          key: `${label}:reverse:${canonicalKey(anchor.key)}:${champion.key}:${role}`,
          champion, role, label, anchorName: anchor.name, anchorKey: canonicalKey(anchor.key), anchorRole: anchor.role,
          source: 'Pro reply', games: reply.n, denominator: reply.N, liftUnit: 'pp' as const,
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
  const enemyPickAnchors = activeDraftPicks.filter((entry) => entry.side === actingEnemySide).reverse()
    .map((entry) => ({ key: entry.key, name: championByKey.get(entry.key)?.name ?? entry.key, role: entry.role }))
  const lateReplies = phase === 'PICK' && activePickNumber > 1 && enemyPickAnchors[0]
    ? getResponseAdvice(thisRolePatterns, [enemyPickAnchors[0]], actingSide, 'Answer') : []
  const earlierReplies = phase === 'PICK' && activePickNumber > 1 && !lateReplies.length
    ? enemyPickAnchors.slice(1).flatMap((anchor) => getResponseAdvice(thisRolePatterns, [anchor], actingSide, 'Answer')) : []
  const fallbackReplies = phase === 'PICK' && activePickNumber > 1 && !lateReplies.length && !earlierReplies.length
    ? enemyPickAnchors.flatMap((anchor) => getResponseAdvice(allReplyPatterns,
      [{ key: anchor.key, name: anchor.name }], actingSide, 'Answer')) : []
  const turnReplies = lateReplies.length ? lateReplies : earlierReplies.length ? earlierReplies : fallbackReplies
  const primaryCol2Candidates = phase === 'BP1'
    ? [...matchBanAdvice, ...pairAdvice]
    : phase === 'BP2'
      ? [...pairAdvice, ...(pairAdvice.length < 2 ? answerAdvice : [])]
      : pairAdvice
  const blindPoolCandidates = (team: Team | undefined, side: Side | undefined, openRoles: ReadonlySet<Role>, label: string): ContextAdvice[] => team
    ? Object.values(rankSafeOpenersByRole({ champions, team, yearSlice, banned, picked, locked })).flatMap((result) => result.rows)
      .filter((entry) => openRoles.has(entry.role) && canSuggestInRole(entry.championKey, entry.role, side))
      .sort((left, right) => right.blindScore - left.blindScore)
      .filter((entry, index, rows) => rows.findIndex((other) => canonicalKey(other.championKey) === canonicalKey(entry.championKey)) === index)
      .slice(0, 3).flatMap((entry) => {
        const champion = championByKey.get(canonicalKey(entry.championKey))
        const teamGames = rolePoolGames(team, entry.role, entry.championKey)
        return champion ? [{
          key: `${label}:${canonicalKey(entry.championKey)}:${entry.role}`, champion, role: entry.role,
          label, source: 'League', games: entry.games, wins: entry.wins,
          title: `${label} · In team pool: ${teamGames} games · League role record: ${entry.wins}–${entry.games - entry.wins}`
            + ` · ${(entry.rawWr * 100).toFixed(1)}% WR · blind score ${entry.blindScore.toFixed(2)}`,
        }] : []
      })
    : []
  const banCountCandidates = (): ContextAdvice[] => {
    const sideStats = actingEnemyTeam ? yearData?.teams[actingEnemyTeam.id] : undefined
    if (!sideStats) return []
    const enemyTeamName = actingEnemyTeam?.name ?? 'Enemy'
    const prefix = phase === 'BP1' ? 'bp1' : 'bp2'
    const rolesFor = (champion: Champion) => Array.from(enemyOpenRoles).filter((role) => canSuggestInRole(champion.key, role, actingEnemySide))
      .sort((left, right) => (champion.roleSplits?.[yearSlice]?.[right].games ?? 0)
        - (champion.roleSplits?.[yearSlice]?.[left].games ?? 0) || roles.indexOf(left) - roles.indexOf(right))
    for (const suffix of ['faced', 'made'] as const) {
      const bucket = sideStats.bans[`${prefix}_${suffix}`]
      const rows = bucket.champions.flatMap((entry) => {
        const champion = championByKey.get(canonicalKey(entry.champion_key))
        const role = champion && rolesFor(champion)[0]
        return champion && role ? [{
          key: `ban-count:${prefix}:${canonicalKey(champion.key)}:${role}`, champion, role,
          label: `${prefix.toUpperCase()} ban`, source: `Enemy ${prefix.toUpperCase()} bans`,
          games: entry.n, statLabel: 'bans' as const,
          title: `${enemyTeamName} ${prefix.toUpperCase()} ${suffix} · ${entry.n}/${bucket.games} bans`,
        }] : []
      }).sort((left, right) => right.games - left.games)
      if (rows.length) return rows.slice(0, 3)
    }
    return []
  }
  let col2Caption = 'High-affinity pro pairings'
  let col2Candidates = primaryCol2Candidates
  if (!col2Candidates.length && (phase === 'BP1' || phase === 'BP2')) {
    col2Candidates = banCountCandidates()
    if (col2Candidates.length) col2Caption = `Enemy ${phase} bans`
    else {
      col2Candidates = blindPoolCandidates(actingEnemyTeam, actingEnemySide, enemyOpenRoles, 'Open meta staple')
      if (col2Candidates.length) col2Caption = 'Open meta staples'
    }
  } else if (!col2Candidates.length && phase === 'PICK') {
    col2Candidates = blindPoolCandidates(actingTeam, actingSide, actingOpenRoles, 'Open pool')
    if (col2Candidates.length) col2Caption = 'Open pool fallback'
  }
  const col2Rows: ContextAdvice[] = []
  const col2Champions = new Set<string>()
  const col2Pairs = new Set<string>()
  for (const entry of col2Candidates) {
    const championKey = canonicalKey(entry.champion.key)
    const partnerKey = entry.duoPartner ? canonicalKey(entry.duoPartner.champion.key) : undefined
    if ((entry.duoPairKey && col2Pairs.has(entry.duoPairKey)) || col2Champions.has(championKey)
      || (partnerKey && col2Champions.has(partnerKey))) continue
    if (entry.duoPairKey) col2Pairs.add(entry.duoPairKey)
    col2Champions.add(championKey)
    if (partnerKey) col2Champions.add(partnerKey)
    col2Rows.push(entry)
    if (col2Rows.length === 3) break
  }
  const claimed = new Set(col2Champions)

  const rolePoolTotal = (pool: Record<string, RolePoolChampion>) => Object.values(pool).reduce((sum, stats) => sum + stats.games, 0)
  const rolePickGroups = (team: Team | undefined, side: Side | undefined, openRoles: ReadonlySet<Role>, pools: Record<Role, Record<string, RolePoolChampion>>, pickNumber: number, isBp2: boolean) => {
    if (!team) return []
    const matrix = team.draftSlotRoleMatrix?.[yearSlice]
    const likely = likelyPickRoles(matrix, pickNumber, openRoles, roles.length) ?? []
    const presenceByRole = new Map(likely.map((row) => [row.role, row]))
    const roleClaimed = new Set(claimed)
    const viableCount = (role: Role) => Object.entries(pools[role]).filter(([key]) => {
      const champion = championByKey.get(key)
      return champion && canSuggestInRole(key, role, side)
    }).length
    let order = [...openRoles]
    if (isBp2) {
      order.sort((left, right) => viableCount(left) - viableCount(right)
        || (presenceByRole.get(right)?.rate ?? 0) - (presenceByRole.get(left)?.rate ?? 0)
        || roles.indexOf(left) - roles.indexOf(right))
    } else if (likely.length) {
      order.sort((left, right) => (presenceByRole.get(right)?.rate ?? 0) - (presenceByRole.get(left)?.rate ?? 0)
        || (presenceByRole.get(right)?.count ?? 0) - (presenceByRole.get(left)?.count ?? 0)
        || rolePoolTotal(pools[right]) - rolePoolTotal(pools[left]) || roles.indexOf(left) - roles.indexOf(right))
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
        if (!champion || rate === undefined || isUnavailable(key) || roleClaimed.has(canonicalKey(key))
          || !canSuggestInRole(key, role, side)) return []
        return [{ champion, role, rate, games: stats.games, denominator: rolePoolTotal(pool) }]
      }).sort((left, right) => right.rate - left.rate || right.games - left.games).slice(0, 1)
      if (pick[0]) roleClaimed.add(canonicalKey(pick[0].champion.key))
      const presence = presenceByRole.get(role)
      return { role, rate: presence?.rate ?? 0, count: presence?.count ?? 0, games: presence?.games ?? 0,
        candidates: pick, thin: isBp2 && viableCount(role) <= 2 }
    })
  }
  const priorityTeam = phase === 'BP1' || phase === 'BP2' ? actingEnemyTeam : actingTeam
  const prioritySide = phase === 'BP1' || phase === 'BP2' ? actingEnemySide : actingSide
  const priorityOpen = phase === 'BP1' || phase === 'BP2' ? enemyOpenRoles : actingOpenRoles
  const priorityPools = phase === 'BP1' || phase === 'BP2' ? enemyPools : actingPools
  const priorityGlobalPickNumber = globalPickNumberFor(prioritySide)
  const priorityLocalPickNumber = currentPicks.filter((entry) => entry.side === prioritySide).length + 1
  const priorityGroups = rolePickGroups(priorityTeam, prioritySide, priorityOpen, priorityPools,
    priorityGlobalPickNumber ?? priorityLocalPickNumber, phase === 'BP2')
  for (const group of priorityGroups) for (const entry of group.candidates) claimed.add(canonicalKey(entry.champion.key))

  const comfortFloors = { all: 6, y2026: 3 }
  const comfortLowFloors = { all: 3, y2026: 2 }
  const enemyComfort = phase === 'PICK' ? [] : Array.from(enemyOpenRoles).flatMap((role) => {
    const pool = enemyPools[role]
    const denominator = rolePoolTotal(pool)
    const entries = Object.entries(pool).flatMap(([key, stats]) => {
      const champion = championByKey.get(key)
      const rate = rolePoolPresence(stats, pool)
      if (!champion || rate === undefined || rate < 0.1 || isUnavailable(key) || claimed.has(canonicalKey(key))
        || !canSuggestInRole(key, role, actingEnemySide)) return []
      return [{ champion, role, rate, games: stats.games, denominator }]
    }).sort((left, right) => right.rate - left.rate || right.games - left.games)
    const regular = entries.filter((entry) => meetsRoleFloor(entry.games, yearSlice, comfortFloors))
    const selected = regular.length ? regular : entries.filter((entry) => meetsRoleFloor(entry.games, yearSlice, comfortLowFloors))
      .map((entry) => ({ ...entry, lowN: true }))
    return selected
  }).sort((left, right) => right.rate - left.rate || right.games - left.games || roles.indexOf(left.role) - roles.indexOf(right.role))
    .filter((entry, index, rows) => rows.findIndex((other) => other.champion.key === entry.champion.key) === index)
    .filter((entry) => !claimed.has(canonicalKey(entry.champion.key))).slice(0, 3)

  const rankedBlinds = phase === 'PICK' && actingTeam
    ? Object.values(rankSafeOpenersByRole({ champions, team: actingTeam, yearSlice,
      banned, picked, locked })).flatMap((result) => result.rows).filter((entry) => actingOpenRoles.has(entry.role)
      && canSuggestInRole(entry.championKey, entry.role, actingSide)
      && !claimed.has(canonicalKey(entry.championKey))).sort((left, right) => right.blindScore - left.blindScore)
      .filter((entry, index, rows) => rows.findIndex((other) => other.championKey === entry.championKey) === index).slice(0, 3)
    : []
  const safeOpeners = activePickNumber === 1 ? rankedBlinds : []
  const viableBlindFallbacks = activePickNumber > 1 ? rankedBlinds : []

  const heldRole = (() => {
    if (!isHoldingRolePhase(phase, globalPickNumberFor(actingSide)) || !actingEnemyTeam || !actingEnemySide) return undefined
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
    titleOverride={entry.title} dataContextLabel={entry.label} dataContextAnchorKey={entry.anchorKey}
    dataContextAnchorRole={entry.anchorRole} dataContextN={entry.source === 'Pro reply' ? entry.games : undefined}
    dataContextDenominator={entry.source === 'Pro reply' ? entry.denominator : undefined}
    dataContextLift={entry.lift} dataContextLiftUnit={entry.liftUnit} staggered={entry.staggered}>
    <ChampionPortrait name={entry.champion.name} championKey={entry.champion.key} className="draft-context-portrait" />
    <span className="draft-context-advice-name"><RoleIcon role={entry.role} /><strong>{entry.champion.name}</strong></span>
    {entry.anchorName && <span>{entry.label === 'Pairs' || entry.label === 'Open duo' ? `w/ ${entry.anchorName}` : `vs ${entry.anchorName}`}</span>}
    <em>{entry.lowN ? 'Low n' : entry.staggered ? `${entry.label} · Staggered` : entry.label}</em>
    <small>{adviceStatLine(entry)}</small>
  </ContextChampionButton>

  function adviceStatLine(entry: ContextAdvice) {
    if (entry.source === 'Pro reply') return `${entry.games}/${entry.denominator ?? '—'}${entry.lift !== undefined ? ` · +${(entry.lift * 100).toFixed(0)} pp` : ''}`
    if (entry.wins === undefined) return `${entry.source} · ${entry.games} ${entry.statLabel ?? 'replies'}`
    const record = `${entry.wins}–${entry.games - entry.wins}`
    if (entry.source === 'Team') return `Team ${record}${entry.lift !== undefined ? ` · Lg ${entry.lift.toFixed(1)}×` : ''}`
    return `${entry.source} ${record}${entry.lift !== undefined ? ` · ${entry.lift.toFixed(1)}×` : ''}`
  }

  const renderOpenDuo = (entry: ContextAdvice) => {
    if (!entry.duoPartner) return renderAdvice(entry)
    const pairTargets = [
      { champion: entry.champion, role: entry.role }, entry.duoPartner,
    ]
    return <div key={entry.key} className="draft-context-duo-row" title={entry.title}>
      <div className="draft-context-duo-targets">
        {pairTargets.map((target) => <ContextChampionButton key={`${target.champion.key}:${target.role}`}
          champion={target.champion} role={target.role} currentTurn={currentTurn}
          selectable={isSelectable(target.champion.key)} onChampionAction={onChampionAction} onChampionHover={onChampionHover}
          className="draft-context-advice" contentClassName="draft-context-duo-target-content"
          titleOverride={`${target.champion.name} ${target.role} · ${entry.title}`} dataContextLabel="Open duo" dataContextAnchorKey={entry.anchorKey}
          dataContextAnchorRole={entry.anchorRole} dataContextLift={entry.lift} dataContextLiftUnit="ratio"
          staggered={entry.staggered}>
          <ChampionPortrait name={target.champion.name} championKey={target.champion.key} className="draft-context-portrait" />
          <RoleIcon role={target.role} /><strong>{target.champion.name}</strong>
        </ContextChampionButton>)}
        <em>Open duo</em>
      </div>
      <small>{adviceStatLine(entry)}</small>
    </div>
  }

  const col3ProReplies = turnReplies.filter((entry) => !claimed.has(canonicalKey(entry.champion.key)))
    .filter((entry, index, rows) => rows.findIndex((other) => other.champion.key === entry.champion.key) === index)
  const useBlindFallback = phase === 'PICK' && activePickNumber > 1 && !col3ProReplies.length && viableBlindFallbacks.length > 0
  const comfortTitle = phase === 'PICK' ? activePickNumber === 1 ? 'Safe Openers' : useBlindFallback ? 'Viable Blinds' : 'Replies' : 'Enemy Comfort'
  const blindAdvice = (rows: typeof rankedBlinds, fallback: boolean): ContextAdvice[] => rows.flatMap((entry) => {
      const champion = championByKey.get(canonicalKey(entry.championKey))
      const label = entry.tierBadge === 'Team' ? 'Team pool' : 'Meta'
      const teamGames = rolePoolGames(actingTeam, entry.role, entry.championKey)
      const record = `${entry.wins}–${entry.games - entry.wins}`
      return champion ? [{ key: `blind:${entry.championKey}:${entry.role}`, champion, role: entry.role, label,
        source: 'League', games: entry.games, wins: entry.wins,
        title: `${fallback ? 'Viable blind fallback' : 'Safe opener'} · ${entry.tierBadge === 'Team' ? `In team pool: ${teamGames} games` : `Not in team pool · Team role games: ${teamGames}`}`
          + ` · League role record: ${record} · ${(entry.rawWr * 100).toFixed(1)}% WR · blind score ${entry.blindScore.toFixed(2)}` }] : []
    })
  const comfortAdvice: ContextAdvice[] = phase === 'PICK' && activePickNumber === 1
    ? blindAdvice(safeOpeners, false)
    : phase === 'PICK' && activePickNumber > 1
      ? col3ProReplies.length ? col3ProReplies : blindAdvice(viableBlindFallbacks, true)
      : phase === 'PICK' ? [] : enemyComfort.map((entry) => ({
      key: `comfort:${entry.champion.key}:${entry.role}`, champion: entry.champion, role: entry.role, label: 'Comfort',
      source: `${(entry.rate * 100).toFixed(0)}% role share`, games: entry.games, statLabel: 'games', rate: entry.rate, lowN: 'lowN' in entry,
      title: `${actingEnemyTeam?.name ?? 'Enemy'} ${entry.role} comfort · ${entry.games} games · ${(entry.rate * 100).toFixed(1)}% share`,
    }))
  const col3Rows = comfortAdvice.filter((entry) => !claimed.has(canonicalKey(entry.champion.key)))
    .filter((entry, index, rows) => rows.findIndex((other) => other.champion.key === entry.champion.key) === index).slice(0, 3)
  for (const entry of col3Rows) claimed.add(canonicalKey(entry.champion.key))
  const replyFallbackNote = phase === 'PICK' && activePickNumber > 1 && col3ProReplies.length > 0 && !lateReplies.length
    ? earlierReplies.length ? 'Last enemy pick has no open-role reply; showing a reply to an earlier enemy pick.'
      : fallbackReplies.length ? 'No same-role reply cleared the sample and +5 pp lift gate; showing qualifying all-role replies.' : undefined
    : undefined
  const col2Empty = phase === 'BP2' && noHighLift
    ? `No high-lift ${championByKey.get(noHighLift.key)?.name ?? noHighLift.key} partner open`
    : phase === 'BP1' ? 'No match-ban or fully-open high-lift pair clears the gates.'
      : phase === 'PICK' && activePickNumber > 1 ? 'No qualifying duo or pro reply is available.'
        : 'No qualifying open pair is available for this turn.'

  return (
    <section className="draft-suggestion-strip draft-context-strip" aria-label="Live draft context">
      <div className="draft-context-columns">
        <ContextColumn title={phase === 'BP1' || phase === 'BP2' ? 'Role Pinch' : 'Priority Role'}
          caption={heldRole ? `Holding ${heldRole}` : `${priorityTeam?.name ?? 'Next side'} · P${priorityGlobalPickNumber ?? '—'} (${prioritySide?.[0] ?? '?'}${priorityLocalPickNumber})`}
          tipLines={priorityTipLines} tipDetails={priorityTipDetails}>
          {priorityGroups.length ? priorityGroups.map((group) => <section className="draft-priority-role" key={group.role}>
            <header><RoleIcon role={group.role} /><strong>{group.role}</strong>{group.thin && <b className="draft-context-thin">THIN</b>}
              <span title={group.games ? `${group.count}/${group.games} picks at P${priorityGlobalPickNumber ?? priorityLocalPickNumber}` : undefined}>
                {group.rate ? `${(group.rate * 100).toFixed(0)}% of all P${priorityGlobalPickNumber ?? priorityLocalPickNumber}` : 'role pool'}
              </span></header>
            {group.candidates.length ? group.candidates.map((entry) => <ContextChampionButton
              key={`${entry.champion.key}:${entry.role}`} champion={entry.champion} role={entry.role} currentTurn={currentTurn}
              selectable={isSelectable(entry.champion.key)} onChampionAction={onChampionAction} onChampionHover={onChampionHover}
              className="draft-context-pick is-priority-pick">
              <ChampionPortrait name={entry.champion.name} championKey={entry.champion.key} className="draft-context-portrait" />
              <strong>{entry.champion.name}</strong><span>{(entry.rate * 100).toFixed(0)}% · {entry.games}/{entry.denominator}</span>
            </ContextChampionButton>) : <p className="draft-context-empty">No open viable comfort pick.</p>}
          </section>) : <p className="draft-context-empty">{emptyPriorityText}</p>}
        </ContextColumn>

        <ContextColumn title="Live Enablers" caption={col2Caption} tipLines={synergyTipLines} tipDetails={synergyTipDetails}>
          {noHighLift && <p className="draft-context-silence">{col2Empty}</p>}
          {col2Rows.length ? col2Rows.map((entry) => entry.duoPartner ? renderOpenDuo(entry) : renderAdvice(entry)) : !noHighLift && <p className="draft-context-empty">{col2Empty}</p>}
        </ContextColumn>

        <ContextColumn title={comfortTitle} caption={phase === 'PICK'
          ? activePickNumber === 1 && enemyPickAnchors.length ? `No qualifying ${enemyPickAnchors[0].name} reply · Safe Openers`
            : useBlindFallback && enemyPickAnchors.length ? `No qualifying ${enemyPickAnchors[0].name} reply · Viable Blinds`
              : activePickNumber === 1 || useBlindFallback ? actingTeam?.name : `vs ${actingEnemyTeam?.name ?? 'Enemy'}`
          : actingEnemyTeam?.name}
          tipLines={comfortTipLines} tipDetails={[
            'Ban turns: enemy open viable roles, 6+ games (All) / 3+ (2026), ≥10% role share; if a role has no regular entry, fallback to 3/2 games tagged Low n.',
            'P1 openers are ranked by blindRanking.ts; P2–P10 replies require this_role_only sample 8/4 and lift +5 pp, then all_replies fallback.',
            `Slice is ${yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'}; off-role picks and already used champions are excluded.`,
          ]}>
          {replyFallbackNote && <p className="draft-context-silence">{replyFallbackNote}</p>}
          {col3Rows.length ? col3Rows.map(renderAdvice) : <p className="draft-context-empty">{phase === 'PICK'
            ? activePickNumber === 1 ? 'No safe opener is available.' : 'No qualifying reply or viable blind is available.'
            : 'No open enemy comfort entry clears the role and sample checks.'}</p>}
        </ContextColumn>
      </div>
    </section>
  )
}