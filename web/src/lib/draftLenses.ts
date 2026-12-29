import type { Champion, Role, Side, Slice3Data, Slice3ResponsePattern, Team, YearSlice } from './sliceData'
import { getDraftDuoSuggestions, isViableRole, MIN_REPLY_LIFT, MIN_REPLY_N_ALL, MIN_REPLY_N_2026, opponentOf, type DraftDuoCategory } from './draftContext'
import { COMFORT_LOW_N_FLOORS, COMFORT_REGULAR_FLOORS, hasTeamRoleGames, isAvailableForDraft, meetsRoleFloor } from './eligibility'
import { buildChampionPresence, type ChampionPresence, type PresenceBySlice } from './presence'
import { seriesRoles } from './seriesTradeoffs'
import { normalizeChampionName } from './teamProfiles'

export type DraftLensId = 'our_comfort' | 'enemy_comfort' | 'synergy' | 'replies' | 'meta_pb'
export type DraftLensPhase = 'BP1' | 'BP2' | 'PICK'

export type DraftLensAction = {
  championKey: string
  championName: string
  side: Side
  action: 'pick' | 'ban'
  role?: Role | 'TBD'
}

export type DraftLensItem = {
  id: string
  championKey: string
  championName: string
  role: Role
  games: number
  wins: number
  wr: number
  label?: string
  partnerKey?: string
  partnerName?: string
  anchorKey?: string
  anchorName?: string
  anchorRole?: Role
  source?: 'team' | 'league' | 'reply'
  category?: DraftDuoCategory
  tier?: number
  score?: number
  teamName?: string
  lift?: number
  liftUnit?: 'ratio' | 'pp'
  share?: number
  denominator?: number
  synergy?: number
  lowN?: boolean
  sharedWithEnemy?: boolean
  banLiftPp?: number
  presence?: ChampionPresence
  title: string
}

export type DraftLensResult = {
  lensId: DraftLensId
  items: DraftLensItem[]
  emptyReason?: string
  count: number
  hasUrgentSignal: boolean
  thinRoles: Role[]
}

export type DraftLensPairCard = {
  id: string
  kind: 'breakup' | 'match_ban' | 'pairs' | 'steal' | 'open_duo'
  target?: { key: string; name: string; role: Role }
  anchor?: { key: string; name: string; role?: Role }
  pair?: { key: string; name: string; role: Role }[]
  category?: DraftDuoCategory
  source: 'team' | 'league' | 'reply'
  sourceName?: string
  games: number
  wins: number
  lift?: number
  liftUnit?: 'ratio' | 'pp'
  share?: number
  synergy?: number
  tier: number
  score: number
  title: string
}

export type DraftLensInput = {
  lensId: DraftLensId
  champions: readonly Champion[]
  teams: Partial<Record<Side, Team | undefined>>
  slice3?: Slice3Data | null
  presence?: PresenceBySlice
  yearSlice: YearSlice
  actingSide: Side
  action: 'pick' | 'ban'
  phase: DraftLensPhase
  draft: readonly DraftLensAction[]
  lockedChampionKeys?: ReadonlySet<string>
}

export function matchesDraftLensFilter(items: readonly DraftLensItem[], champion: { key: string; name: string },
  role: Role | 'ALL', search: string, lensActive: boolean) {
  const query = search.trim().toLowerCase()
  if (query && !champion.name.toLowerCase().includes(query)) return false
  if (query && champion.name.toLowerCase() === query) return true
  if (!lensActive) return true
  return items.some((item) => normalizeChampionName(item.championKey) === normalizeChampionName(champion.key)
    && (role === 'ALL' || item.role === role))
}


function uniqueCount(items: DraftLensItem[]) {
  return new Set(items.map((item) => normalizeChampionName(item.championKey))).size
}

function mostViableRole(champion: Champion, yearSlice: YearSlice, openRoles: ReadonlySet<Role>) {
  return seriesRoles.filter((role) => openRoles.has(role) && isViableRole(champion, role, yearSlice))
    .sort((left, right) => (champion.roleSplits?.[yearSlice]?.[right].games ?? 0)
      - (champion.roleSplits?.[yearSlice]?.[left].games ?? 0)
      || seriesRoles.indexOf(left) - seriesRoles.indexOf(right))[0]
}

function roleOpen(draft: readonly DraftLensAction[], side: Side, role: Role) {
  return !draft.some((action) => action.action === 'pick' && action.side === side && action.role === role)
}

function availability(input: DraftLensInput, key: string) {
  return isAvailableForDraft({ key, turnKind: input.action,
    bannedKeys: new Set(input.draft.filter((action) => action.action === 'ban').map((action) => action.championKey)),
    pickedKeys: new Set(input.draft.filter((action) => action.action === 'pick').map((action) => action.championKey)),
    fearlessLockedKeys: input.lockedChampionKeys })
}

function isBoardTriggeredDuo(item: DraftLensItem) {
  return item.label === 'Breakup' || item.label === 'Match' || item.label === 'Pairs' || item.label === 'Steal'
}

export function findLiveDuoTrigger(items: readonly DraftLensItem[], championKey: string) {
  const normalizedKey = normalizeChampionName(championKey)
  return items.find((item) => isBoardTriggeredDuo(item)
    && normalizeChampionName(item.championKey) === normalizedKey)
}

function baseResult(input: DraftLensInput, items: DraftLensItem[], thinRoles: Role[], emptyReason?: string): DraftLensResult {
  return {
    lensId: input.lensId,
    items,
    emptyReason,
    count: input.lensId === 'synergy' ? items.filter(isBoardTriggeredDuo).length : uniqueCount(items),
    hasUrgentSignal: input.lensId === 'enemy_comfort' ? thinRoles.length > 0
      : input.lensId === 'synergy' && items.some(isBoardTriggeredDuo),
    thinRoles,
  }
}

function comfortItems(input: DraftLensInput, side: Side, phase: DraftLensPhase, enemySide: Side) {
  const team = input.teams[side]
  const teamData = team && input.slice3?.[input.yearSlice].teams[team.id]
  const openRoles = new Set(seriesRoles.filter((role) => roleOpen(input.draft, side, role)))
  const byChampion = new Map<string, DraftLensItem[]>()
  const thinRoles: Role[] = []

  for (const role of seriesRoles.filter((candidateRole) => openRoles.has(candidateRole))) {
    const pool = team?.rolePools?.[input.yearSlice]?.[role] ?? {}
    const poolTotal = Object.values(pool).reduce((total, stats) => total + stats.games, 0)
    const candidates = Object.entries(pool).flatMap(([key, stats]) => {
      const champion = input.champions.find((entry) => normalizeChampionName(entry.key) === normalizeChampionName(key)
        || normalizeChampionName(entry.name) === normalizeChampionName(key))
      if (!champion || !availability(input, champion.key) || !isViableRole(champion, role, input.yearSlice)) return []
      return [{ champion, stats, share: poolTotal > 0 ? stats.games / poolTotal : 0 }]
    }).sort((left, right) => right.stats.games - left.stats.games
      || right.stats.wins / Math.max(1, right.stats.games) - left.stats.wins / Math.max(1, left.stats.games)
      || left.champion.name.localeCompare(right.champion.name))
    const regular = candidates.filter(({ stats }) => meetsRoleFloor(stats.games, input.yearSlice, COMFORT_REGULAR_FLOORS))
    const selected: (typeof candidates[number] & { lowN: boolean })[] = regular.length
      ? regular.map((candidate) => ({ ...candidate, lowN: false })) : candidates
      .filter(({ stats }) => meetsRoleFloor(stats.games, input.yearSlice, COMFORT_LOW_N_FLOORS))
      .map((candidate) => ({ ...candidate, lowN: true }))

    if (side === enemySide && selected.length <= 2) thinRoles.push(role)
    const banLift = (key: string) => {
      if (input.action !== 'ban' || !teamData) return undefined
      const phasePrefix = phase === 'BP2' ? 'bp2' : 'bp1'
      const faced = teamData.bans[`${phasePrefix}_faced`]
      const slotsPerGame = phase === 'BP2' ? 2 : 3
      const count = faced.champions.find((row) => normalizeChampionName(row.champion_key) === normalizeChampionName(key))?.n ?? 0
      const facedRate = faced.games > 0 ? count / (faced.games * slotsPerGame) : 0
      const allTeams = Object.values(input.slice3?.[input.yearSlice].teams ?? {})
      const madeKey = `${phasePrefix}_made` as const
      const leagueCount = allTeams.reduce((sum, entry) => sum
        + (entry.bans[madeKey].champions.find((row) => normalizeChampionName(row.champion_key) === normalizeChampionName(key))?.n ?? 0), 0)
      const leagueGames = allTeams.reduce((sum, entry) => sum + entry.bans[madeKey].games, 0)
      const leagueRate = leagueGames > 0 ? leagueCount / (leagueGames * slotsPerGame) : 0
      const lift = (facedRate - leagueRate) * 100
      return lift > 0 ? lift : undefined
    }

    for (const candidate of selected) {
      const { champion, stats, share } = candidate
      const enemyPoolGames = Object.entries(input.teams[enemySide]?.rolePools?.[input.yearSlice]?.[role] ?? {})
        .find(([key]) => normalizeChampionName(key) === normalizeChampionName(champion.key))?.[1].games ?? 0
      const sharedWithEnemy = input.action === 'pick' && hasTeamRoleGames(enemyPoolGames)
      const liftPp = banLift(champion.key)
      const item: DraftLensItem = {
        id: `comfort:${side}:${champion.key}:${role}`,
        championKey: champion.key,
        championName: champion.name,
        role,
        games: stats.games,
        wins: stats.wins,
        wr: stats.games ? stats.wins / stats.games : 0,
        source: 'team',
        teamName: team?.name,
        lowN: Boolean(candidate.lowN),
        sharedWithEnemy,
        banLiftPp: liftPp,
        share,
        title: `${team?.name ?? 'Team'} ${role} · ${stats.games} games · ${stats.wins}–${stats.games - stats.wins}`
          + ` · ${(share * 100).toFixed(1)}% of role pool${candidate.lowN ? ' · Low n fallback' : ''}`
          + (liftPp ? ` · +${liftPp.toFixed(1)} pp ${phase} ban lift` : ''),
      }
      const key = normalizeChampionName(champion.key)
      byChampion.set(key, [...(byChampion.get(key) ?? []), item])
    }
  }

  return {
    items: [...byChampion.values()].flat().sort((left, right) => right.games - left.games || right.wr - left.wr
      || left.championName.localeCompare(right.championName) || seriesRoles.indexOf(left.role) - seriesRoles.indexOf(right.role)),
    thinRoles,
  }
}

function responseItems(input: DraftLensInput, anchors: DraftLensAction[], patterns: Slice3ResponsePattern[],
  side: Side, mode: 'this_role_only' | 'all_replies', label: string) {
  const floor = input.yearSlice === 'all' ? MIN_REPLY_N_ALL : MIN_REPLY_N_2026
  const openRoles = new Set(seriesRoles.filter((role) => roleOpen(input.draft, side, role)))
  const items = anchors.flatMap((anchor) => patterns.flatMap((pattern) => {
    if (normalizeChampionName(pattern.champion_key) !== normalizeChampionName(anchor.championKey)) return []
    if (mode === 'this_role_only' && anchor.role && pattern.role !== anchor.role) return []
    return pattern.replies.flatMap((reply) => {
      const champion = input.champions.find((entry) => normalizeChampionName(entry.key) === normalizeChampionName(reply.champion_key))
      if (!champion || reply.n < floor || (reply.lift ?? -1) < MIN_REPLY_LIFT || !availability(input, champion.key)) return []
      const role = reply.role ?? pattern.role ?? mostViableRole(champion, input.yearSlice, openRoles)
      if (!role || !openRoles.has(role) || !isViableRole(champion, role, input.yearSlice)) return []
      return [{
        id: `${label}:${anchor.championKey}:${champion.key}:${role}`,
        championKey: champion.key,
        championName: champion.name,
        role,
        games: reply.n,
        wins: champion.roleSplits?.[input.yearSlice]?.[role]?.wins ?? 0,
        wr: champion.roleSplits?.[input.yearSlice]?.[role]?.games
          ? champion.roleSplits[input.yearSlice][role].wins / champion.roleSplits[input.yearSlice][role].games : 0,
        label,
        anchorKey: anchor.championKey,
        anchorName: anchor.championName,
        anchorRole: anchor.role && anchor.role !== 'TBD' ? anchor.role : undefined,
        source: 'reply' as const,
        lift: reply.lift,
        liftUnit: 'pp' as const,
        denominator: reply.N,
        title: `${anchor.championName} → ${champion.name} · ${reply.n}/${reply.N}`
          + ` · +${((reply.lift ?? 0) * 100).toFixed(1)} pp · ${mode === 'all_replies' ? 'All Replies' : 'Same-role reply'}`,
      }]
    })
  })).sort((left, right) => (right.lift ?? 0) - (left.lift ?? 0) || right.games - left.games
    || left.championName.localeCompare(right.championName))
  return items.filter((item, index, rows) => rows.findIndex((other) =>
    normalizeChampionName(other.championKey) === normalizeChampionName(item.championKey) && other.role === item.role) === index)
}

function matchItems(input: DraftLensInput, enemySide: Side, patterns: Slice3ResponsePattern[]) {
  const bans = input.draft.filter((action) => action.action === 'ban' && action.side === input.actingSide)
  const direct: DraftLensItem[] = responseItems(input, bans, patterns, enemySide, 'this_role_only', 'Match')
  const reverse: DraftLensItem[] = patterns.flatMap((pattern) => pattern.replies.flatMap((reply) => {
    const ban = bans.find((action) => normalizeChampionName(action.championKey) === normalizeChampionName(reply.champion_key))
    const champion = input.champions.find((entry) => normalizeChampionName(entry.key) === normalizeChampionName(pattern.champion_key))
    if (!ban || !champion || reply.n < (input.yearSlice === 'all' ? MIN_REPLY_N_ALL : MIN_REPLY_N_2026)
      || (reply.lift ?? -1) < MIN_REPLY_LIFT || !availability(input, champion.key)) return []
    const role = pattern.role ?? reply.role
    if (!role || !roleOpen(input.draft, enemySide, role) || !isViableRole(champion, role, input.yearSlice)) return []
    return [{
      id: `Match:reverse:${ban.championKey}:${champion.key}:${role}`,
      championKey: champion.key, championName: champion.name, role, games: reply.n,
      wins: champion.roleSplits?.[input.yearSlice]?.[role]?.wins ?? 0,
      wr: champion.roleSplits?.[input.yearSlice]?.[role]?.games
        ? champion.roleSplits[input.yearSlice][role].wins / champion.roleSplits[input.yearSlice][role].games : 0,
      label: 'Match', anchorKey: ban.championKey, anchorName: ban.championName, anchorRole: undefined,
      source: 'reply' as const, lift: reply.lift, liftUnit: 'pp' as const, denominator: reply.N,
      title: `${ban.championName} ↔ ${champion.name} · ${reply.n}/${reply.N}`
        + ` · +${((reply.lift ?? 0) * 100).toFixed(1)} pp · Symmetric match ban`,
    }]
  }))
  return [...direct, ...reverse].sort((left, right) => (right.lift ?? 0) - (left.lift ?? 0)
    || right.games - left.games || left.championName.localeCompare(right.championName))
    .filter((item, index, rows) => rows.findIndex((other) =>
      normalizeChampionName(other.championKey) === normalizeChampionName(item.championKey) && other.role === item.role) === index)
}

function synergyItems(input: DraftLensInput, enemySide: Side) {
  const yearData = input.slice3?.[input.yearSlice]
  const targetSide = input.action === 'ban' ? enemySide : input.actingSide
  const team = input.teams[targetSide]
  if (!yearData || !team) return []
  const keyIndex = new Map(input.champions.flatMap((champion) => [
    [normalizeChampionName(champion.key), champion],
    [normalizeChampionName(champion.name), champion],
  ]))
  const canonicalKey = (key: string) => keyIndex.get(normalizeChampionName(key))?.key ?? key
  const unavailableKeys = new Set(input.champions.filter((champion) => !availability(input, champion.key))
    .map((champion) => canonicalKey(champion.key)))
  const picks = input.draft.filter((entry) => entry.action === 'pick' && entry.role && entry.role !== 'TBD')
    .map((entry) => ({ key: canonicalKey(entry.championKey), role: entry.role as Role, side: entry.side }))
  const openRoles = new Set(seriesRoles.filter((role) => roleOpen(input.draft, targetSide, role)))
  const suggestions = getDraftDuoSuggestions({
    pairStats: yearData.pair_stats,
    roleTotals: yearData.role_totals,
    teamStats: yearData.teams[team.id],
    teamName: team.name,
    team,
    yearSlice: input.yearSlice,
    phase: input.phase,
    action: input.action,
    actingSide: input.actingSide,
    picks,
    openRoles,
    unavailableKeys,
    canonicalKey,
    canPlay: (key, role) => {
      const champion = keyIndex.get(normalizeChampionName(key))
      return Boolean(champion && isViableRole(champion, role, input.yearSlice))
    },
  }).sort((left, right) => Number(right.source === 'team') - Number(left.source === 'team')
    || left.tier - right.tier || right.score - left.score || right.games - left.games
    || right.wins / Math.max(1, right.games) - left.wins / Math.max(1, left.games))

  const items: DraftLensItem[] = []
  const seen = new Set<string>()
  const addItem = (key: string, name: string, role: Role, partnerKey: string, partnerName: string,
    partnerRole: Role, entry: (typeof suggestions)[number]) => {
    const normalized = normalizeChampionName(key)
    const identity = `${normalized}:${role}`
    if (seen.has(identity)) return
    seen.add(identity)
    const champion = keyIndex.get(normalized)
    if (!champion) return
    const leagueShare = entry.leagueShare ?? entry.share
    const lift = entry.leagueLift ?? entry.lift
    const record = `${entry.wins}–${entry.games - entry.wins}`
    const title = `${name} (${role}) + ${partnerName} (${partnerRole}) · ${entry.sourceName}`
      + (entry.source === 'team' ? ` · Team record ${record} · Team anchor share ${entry.share === undefined ? 'n/a' : `${(entry.share * 100).toFixed(1)}%`}`
        : ` · League record ${record}`)
      + ` · League lift ${lift?.toFixed(2) ?? 'n/a'}× · League anchor share ${leagueShare === undefined ? 'n/a' : `${(leagueShare * 100).toFixed(1)}%`}`
      + ` · S(A,B) ${entry.synergy?.toFixed(3) ?? 'n/a'} · n=${entry.games}`
      + (entry.staggered ? ' · Staggered — enemy can steal half' : '')
    items.push({
      id: `${entry.key}:${normalized}`,
      championKey: champion.key,
      championName: champion.name,
      role,
      games: entry.games,
      wins: entry.wins,
      wr: entry.games ? entry.wins / entry.games : 0,
      label: entry.label,
      partnerKey,
      partnerName,
      anchorKey: partnerKey,
      anchorName: partnerName,
      anchorRole: partnerRole,
      source: entry.source,
      category: entry.category,
      tier: entry.tier,
      score: entry.score,
      teamName: entry.sourceName,
      lift,
      liftUnit: 'ratio',
      share: leagueShare,
      synergy: entry.synergy,
      title,
    })
  }

  for (const entry of suggestions) {
    addItem(entry.championKey, entry.championName, entry.role, entry.anchorKey, entry.anchorName,
      entry.anchorRole, entry)
    if (entry.label === 'Open duo') {
      addItem(entry.anchorKey, entry.anchorName, entry.anchorRole, entry.championKey, entry.championName,
        entry.role, entry)
    }
  }
  return items
}

export function buildDraftLensPairCards(items: readonly DraftLensItem[], role: Role | 'ALL', search: string) {
  const query = search.trim().toLowerCase()
  const cards: DraftLensPairCard[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const kind = item.label === 'Breakup' ? 'breakup'
      : item.label === 'Match' ? 'match_ban'
        : item.label === 'Pairs' ? 'pairs'
          : item.label === 'Steal' ? 'steal'
            : item.label === 'Open duo' ? 'open_duo' : undefined
    if (!kind || !item.anchorKey || !item.anchorName) continue
    const target = { key: item.championKey, name: item.championName, role: item.role }
    const anchor = { key: item.anchorKey, name: item.anchorName, role: item.anchorRole }
    const pair = kind === 'open_duo'
      ? [target, { key: anchor.key, name: anchor.name, role: anchor.role ?? target.role }]
        .sort((left, right) => {
          const order = item.category === 'BOT+SUP' ? ['BOT', 'SUP'] : ['JGL', 'MID']
          return order.indexOf(left.role) - order.indexOf(right.role)
        })
      : undefined
    if (role !== 'ALL' && (kind === 'open_duo'
      ? !pair?.some((champion) => champion.role === role)
      : target.role !== role)) continue
    if (query && !(kind === 'open_duo'
      ? pair?.some((champion) => champion.name.toLowerCase().includes(query))
      : target.name.toLowerCase().includes(query) || anchor.name.toLowerCase().includes(query))) continue
    const pairIdentity = pair?.map((champion) => `${normalizeChampionName(champion.key)}:${champion.role}`).join(':')
    const identity = kind === 'open_duo' ? `open_duo:${pairIdentity}`
      : `${kind}:${normalizeChampionName(anchor.key)}:${anchor.role ?? ''}:${normalizeChampionName(target.key)}:${target.role}`
    if (seen.has(identity)) continue
    seen.add(identity)
    cards.push({
      id: identity,
      kind,
      target: kind === 'open_duo' ? undefined : target,
      anchor: kind === 'open_duo' ? undefined : anchor,
      pair,
      category: item.category,
      source: item.source ?? 'league',
      sourceName: item.teamName,
      games: item.games,
      wins: item.wins,
      lift: item.lift,
      liftUnit: item.liftUnit,
      share: item.share,
      synergy: item.synergy,
      tier: item.tier ?? (kind === 'match_ban' ? 0 : 4),
      score: item.score ?? (item.lift ?? 0) * Math.log1p(item.games),
      title: item.title,
    })
  }
  return cards
}

function metaItems(input: DraftLensInput, side: Side) {
  const openRoles = new Set(seriesRoles.filter((role) => roleOpen(input.draft, side, role)))
  const presenceBySlice = input.presence ?? (input.slice3 ? buildChampionPresence(input.champions, input.slice3) : undefined)
  const map = presenceBySlice?.[input.yearSlice]
  if (!map) return { items: [] as DraftLensItem[], emptyReason: 'Pick+Ban Presence data is unavailable for this slice.' }
  const items = input.champions.flatMap((champion) => {
    if (!availability(input, champion.key)) return []
    const possibleRoles = seriesRoles.filter((role) => openRoles.has(role) && isViableRole(champion, role, input.yearSlice))
    const stats = map.get(normalizeChampionName(champion.key))
    if (!possibleRoles.length || !stats) return []
    return possibleRoles.map((role) => ({
      id: `meta:${champion.key}:${role}`,
      championKey: champion.key,
      championName: champion.name,
      role,
      games: stats.picks + stats.bans,
      wins: 0,
      wr: 0,
      source: 'league' as const,
      presence: stats,
      title: `${champion.name} · ${stats.presencePct.toFixed(2)}% champion-level Pick+Ban Presence`
        + ` · ${stats.picks} picks / ${stats.bans} bans in ${stats.games} games`
        + ` · bans are not role-tagged · ${stats.incompleteBanGames} games with incomplete bans`,
    }))
  }).sort((left, right) => (right.presence?.presencePct ?? 0) - (left.presence?.presencePct ?? 0)
    || right.games - left.games || left.championName.localeCompare(right.championName)
    || seriesRoles.indexOf(left.role) - seriesRoles.indexOf(right.role))
  return { items, emptyReason: undefined }
}

export function evaluateDraftLens(input: DraftLensInput): DraftLensResult {
  const enemySide = opponentOf(input.actingSide)
  if (input.lensId === 'our_comfort' || input.lensId === 'enemy_comfort') {
    const side = input.lensId === 'enemy_comfort' ? enemySide : input.actingSide
    const comfort = comfortItems(input, side, input.phase, enemySide)
    const emptyReason = comfort.items.length ? undefined : `${input.teams[side]?.name ?? 'Team'} has no qualifying open-role comfort picks.`
    return baseResult(input, comfort.items, input.lensId === 'enemy_comfort' ? comfort.thinRoles : [], emptyReason)
  }

  const yearData = input.slice3?.[input.yearSlice]
  if (input.lensId === 'synergy') {
    if (!yearData) return baseResult(input, [], [], 'Affinity data is unavailable for this slice.')
    const items = [...(input.phase === 'BP1'
      ? matchItems(input, enemySide, yearData.response_modes?.this_role_only ?? []) : []),
      ...synergyItems(input, enemySide)]
      .sort((left, right) => Number(right.source === 'team') - Number(left.source === 'team')
        || (left.tier ?? (left.label === 'Match' ? 0 : 4)) - (right.tier ?? (right.label === 'Match' ? 0 : 4))
        || (right.score ?? (right.lift ?? 0) * Math.log1p(right.games))
          - (left.score ?? (left.lift ?? 0) * Math.log1p(left.games))
        || right.games - left.games)
    let emptyReason: string | undefined
    if (input.phase === 'BP2') {
      const anchor = input.draft.find((action) => action.action === 'pick' && action.side === enemySide
        && (action.role === 'BOT' || action.role === 'SUP'))
      const hasBotBreakup = items.some((item) => item.label === 'Breakup'
        && item.anchorRole && (item.anchorRole === 'BOT' || item.anchorRole === 'SUP'))
      if (anchor && !hasBotBreakup) emptyReason = `No high-lift ${anchor.championName} partner open`
    }
    if (!emptyReason && !items.length) emptyReason = 'No qualifying high-affinity pair is open for this turn.'
    return baseResult(input, items, [], emptyReason)
  }

  if (input.lensId === 'replies') {
    if (input.action !== 'pick') return baseResult(input, [], [], 'Replies are available on pick turns only.')
    if (input.phase === 'PICK' && input.draft.filter((action) => action.action === 'pick').length === 0) {
      return baseResult(input, [], [], 'Pro replies become available after the opening pick.')
    }
    const anchors = input.draft.filter((action) => action.action === 'pick' && action.side === enemySide)
      .slice().reverse()
    const thisRole = yearData?.response_modes?.this_role_only ?? []
    const allReplies = yearData?.response_modes?.all_replies ?? []
    const items = [...responseItems(input, anchors, thisRole, input.actingSide, 'this_role_only', 'Reply'),
      ...responseItems(input, anchors, allReplies, input.actingSide, 'all_replies', 'All Replies')]
      .sort((left, right) => (right.lift ?? 0) - (left.lift ?? 0) || right.games - left.games)
      .filter((item, index, rows) => rows.findIndex((other) =>
        normalizeChampionName(other.championKey) === normalizeChampionName(item.championKey) && other.role === item.role) === index)
    return baseResult(input, items, [], items.length ? undefined : anchors.length
      ? 'No qualifying replies to the enemy picks.' : 'No enemy pick is available to answer yet.')
  }

  const targetSide = input.action === 'ban' ? enemySide : input.actingSide
  const meta = metaItems(input, targetSide)
  return baseResult(input, meta.items, [], meta.emptyReason)
}

export function getDraftLensResetKey(game: number, draftLength: number,
  slot?: { phase?: string; action?: 'pick' | 'ban'; side?: Side; actionNumber?: number }) {
  return `${game}:${draftLength}:${slot?.phase ?? 'complete'}:${slot?.action ?? 'none'}:${slot?.side ?? 'none'}:${slot?.actionNumber ?? 0}`
}

export function resolveDraftLens(selection: { lens: DraftLensId; resetKey: string } | null, resetKey: string): DraftLensId {
  return selection?.resetKey === resetKey ? selection.lens : 'meta_pb'
}