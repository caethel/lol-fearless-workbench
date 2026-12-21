import { Fragment, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import ChampionPortrait from './ChampionPortrait'
import InfoTip from './InfoTip'
import { getFightTagPresentation } from './PassBInsights'
import { getFightLeagueAverage, getTeamFightProfile, type TeamProfiles } from '../lib/teamProfiles'
import { objectiveLeagueShare, objectiveSlice, type ObjectivePriorityData, type ObjectivePriorityState } from '../lib/objectivePriority'
import type { GameNumberBucket, Role, Slice3Duo, Slice3Team, SliceData, Team, YearSlice } from '../lib/sliceData'

export type PrepViewProps = {
  data: SliceData | null
  profiles: TeamProfiles | null
  yearSlice: YearSlice
  blueTeam: Team | null
  redTeam: Team | null
  myTeam: Team | null
  enemyTeam: Team | null
  objectivePriority: ObjectivePriorityData | null
  analytics?: ReactNode
  filledRoles?: Set<Role>
  bannedChampionKeys?: Set<string>
  pickedChampionKeys?: Set<string>
  lockedChampions?: Record<string, number>
  className?: string
}

function Tile({ title, lines, children, detail, className = '' }: {
  title: string
  lines: string[]
  children: ReactNode
  detail?: ReactNode
  className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const open = () => { if (!dialog.current?.open) dialog.current?.showModal() }
  const openFromTile = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target as HTMLElement).closest('button, select, input, summary, a')) open()
  }
  return (
    <article className={`prep-card ${className}`}>
      <header className="prep-card-heading">
        <h2>{title}</h2>
        <InfoTip metric={title} lines={lines} />
      </header>
      <div className="prep-card-preview" role="button" tabIndex={0} onClick={openFromTile}
        onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open() } }}>
        {children}
      </div>
      <button className="prep-detail-button" type="button" onClick={open} aria-label={`View ${title} details`}>Details</button>
      <dialog ref={dialog} aria-labelledby={titleId} className="prep-modal">
        <header className="prep-modal-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="prep-modal-close" onClick={() => dialog.current?.close()} aria-label={`Close ${title} details`}>×</button>
        </header>
        {detail ?? children}
      </dialog>
    </article>
  )
}

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const objectiveRows = [
  ['baron', 'Baron'],
  ['drake', 'Drake'],
  ['herald', 'Herald'],
  ['voidgrubs', 'Voidgrubs'],
] as const
const objectiveStates: ObjectivePriorityState[] = ['overall', 'ahead', 'even', 'behind']
const gameFilters: { key: GameNumberBucket; label: string }[] = [
  { key: 'all_games', label: 'All' },
  { key: 'g1_2', label: 'G1–G2' },
  { key: 'g3_plus', label: 'G3+' },
]
const pickKeys = Array.from({ length: 10 }, (_, index) => `P${index + 1}`)

function percent(wins: number, games: number) {
  return games ? `${((wins / games) * 100).toFixed(1)}%` : '—'
}

function signedPoints(value: number | null) {
  if (value === null || !Number.isFinite(value)) return '—'
  return `${value > 0 ? '+' : ''}${value.toFixed(1)} pp`
}

function relativeDelta(value: number | undefined, average: number | undefined) {
  if (typeof value !== 'number' || typeof average !== 'number' || average === 0) return null
  return ((value - average) / average) * 100
}

function fightLabel(profile: ReturnType<typeof getTeamFightProfile>, key: 'ahead' | 'behind') {
  const bucket = profile?.buckets?.[key]
  if (!profile || bucket?.insufficient_sample) return 'Insufficient sample'
  const axis = key === 'ahead' ? 'when_ahead' : 'when_behind'
  const presentation = getFightTagPresentation(profile.tags?.[axis], axis)
  if (presentation.label === '—' || presentation.label.toLowerCase().includes('near league')) return 'Near avg'
  return presentation.label
}

function tagClass(label: string) {
  const normalized = label.toLowerCase()
  if (normalized.includes('throw') || normalized.includes('desperation') || normalized === 'pre-15') return 'is-red'
  if (normalized.includes('closer') || normalized.includes('disciplined') || normalized === 'post-15') return 'is-green'
  if (normalized.includes('selective')) return 'is-amber'
  if (normalized.includes('balanced')) return 'is-blue'
  return 'is-neutral'
}

function combineBans(stats: Slice3Team | undefined, made: boolean) {
  if (!stats) return []
  const first = stats.bans[made ? 'bp1_made' : 'bp1_faced']
  const second = stats.bans[made ? 'bp2_made' : 'bp2_faced']
  const merged = new Map<string, { champion_key: string; champion_name: string; n: number }>()
  ;[...first.champions, ...second.champions].forEach((row) => {
    const current = merged.get(row.champion_key)
    merged.set(row.champion_key, { ...row, n: row.n + (current?.n ?? 0) })
  })
  return [...merged.values()].sort((left, right) => right.n - left.n || left.champion_name.localeCompare(right.champion_name))
}

function duoWinRate(duo: Slice3Duo) {
  return duo.games ? duo.wins / duo.games : 0
}

function verifiedDuos(stats: Slice3Team | undefined) {
  return (['JGL+MID', 'BOT+SUP'] as const).flatMap((category) =>
    (stats?.verified_duos?.[category] ?? []).map((duo) => ({ ...duo, category })))
}

function teamPickStats(team: Team | null, yearSlice: YearSlice, filter: GameNumberBucket) {
  const matrix = team?.draftSlotRoleMatrix?.[yearSlice]
  const selected = filter === 'all_games' ? matrix : matrix?.game_number_buckets?.[filter]
  if (!selected) return null
  const games = selected.blue_games + selected.red_games
  return roles.map((role) => {
    const early = pickKeys.slice(0, 3).reduce((total, key) => total + selected.pick_order[key][role], 0)
    const late = pickKeys.slice(3, 5).reduce((total, key) => total + selected.pick_order[key][role], 0)
    const peak = pickKeys.reduce<{ key: string; count: number }>((best, key) => {
      const count = selected.pick_order[key][role]
      return count > best.count ? { key, count } : best
    }, { key: '—', count: -1 })
    return { role, early, late, games, peak: peak.count > 0 ? peak.key : '—' }
  })
}

function PickOrderRows({ team, yearSlice, filter }: { team: Team | null; yearSlice: YearSlice; filter: GameNumberBucket }) {
  const rows = teamPickStats(team, yearSlice, filter)
  if (!team) return <p className="prep-empty">Select a team to see pick order.</p>
  if (!rows) return <p className="prep-empty">Pick-order data unavailable for this slice.</p>
  return <div className="pick-order-rows">{rows.map(({ role, early, late, games, peak }) => {
    const earlyPct = games ? (early / games) * 100 : 0
    const latePct = games ? (late / games) * 100 : 0
    return (
      <div className="pick-order-row" key={role}>
        <strong>{role}</strong>
        <div className="pick-order-bar" aria-label={`${role}: ${earlyPct.toFixed(0)}% early, ${latePct.toFixed(0)}% late`}>
          <span className="pick-order-early" style={{ width: `${Math.min(100, earlyPct)}%` }} />
          <span className="pick-order-late" style={{ width: `${Math.min(100 - earlyPct, latePct)}%` }} />
        </div>
        <span className="pick-order-share">{earlyPct.toFixed(0)}% early · {latePct.toFixed(0)}% late</span>
        <small>{peak}</small>
      </div>
    )
  })}</div>
}

export default function PrepView({ data, profiles, yearSlice, blueTeam, redTeam, myTeam, enemyTeam,
  objectivePriority, analytics, bannedChampionKeys, pickedChampionKeys, lockedChampions, className = '' }: PrepViewProps) {
  const [showLowDuos, setShowLowDuos] = useState(false)
  const [pickFilter, setPickFilter] = useState<GameNumberBucket>('all_games')
  const teams = [{ side: 'Blue' as const, team: blueTeam }, { side: 'Red' as const, team: redTeam }]
  const leagueFight = getFightLeagueAverage(profiles, yearSlice)
  const yearData = data?.slice3?.[yearSlice]
  const objectiveData = objectiveSlice(objectivePriority, yearSlice)
  const enemyStats = enemyTeam ? yearData?.teams[enemyTeam.id] : undefined
  const blindFloor = yearSlice === 'all' ? 20 : 8
  const blindRows = roles.map((role) => ({
    role,
    best: [...(yearData?.blindability ?? [])]
      .filter((row) => row.role === role && row.games >= blindFloor && (row.q_covered ?? 0) >= 0.5
        && !bannedChampionKeys?.has(row.champion_key) && !pickedChampionKeys?.has(row.champion_key)
        && lockedChampions?.[row.champion_key] === undefined)
      .sort((left, right) => right.blind - left.blind || right.games - left.games)[0],
  }))
  const duoFloor = 6
  const getVisibleDuos = (stats: Slice3Team | undefined, includeLow: boolean, fallbackIfNoFloor = false) => {
    const all = verifiedDuos(stats).filter((duo) => duo.games >= (includeLow ? 2 : duoFloor))
      .sort((left, right) => duoWinRate(right) - duoWinRate(left) || right.games - left.games)
    return includeLow || all.length || !fallbackIfNoFloor ? all : verifiedDuos(stats).filter((duo) => duo.games >= 2)
      .sort((left, right) => duoWinRate(right) - duoWinRate(left) || right.games - left.games)
  }
  const enemyDuos = getVisibleDuos(enemyStats, false, true).slice(0, 3)
  const bansMade = combineBans(enemyStats, true).slice(0, 3)
  const bansFaced = combineBans(enemyStats, false).slice(0, 3)
  const selectedPickTeam = (team: Team | null) => team ? yearData?.teams[team.id] : undefined
  const matchupLeague = (side: 'Blue' | 'Red') => {
    const records = data?.teams.map((team) => team.matchupRecord?.[yearSlice]?.sides[side]).filter((record) => record && record.games > 0) ?? []
    const games = records.reduce((sum, record) => sum + (record?.games ?? 0), 0)
    const wins = records.reduce((sum, record) => sum + (record?.wins ?? 0), 0)
    return { games, wins }
  }
  const objectiveTeam = (team: Team | null, key: string) => team ? objectiveData?.teams[team.id]?.objectives[key] : undefined
  const objectiveCell = (team: Team | null, key: string, state: ObjectivePriorityState) => {
    const stats = objectiveTeam(team, key)?.[state]
    const share = stats && stats.opps ? stats.takes / stats.opps : null
    const baseline = objectiveLeagueShare(objectiveData, key, state)
    const delta = share !== null && baseline !== null ? (share - baseline) * 100 : null
    if (!stats || stats.opps < 5) return <div className="objective-cell is-sparse">&lt;5 opps</div>
    return (
      <div className="objective-cell">
        <div className="objective-cell-values"><strong>{((share ?? 0) * 100).toFixed(0)}%</strong><span>{signedPoints(delta)}</span></div>
        <div className="objective-mini-bar"><span style={{ width: `${Math.min(100, Math.max(0, (share ?? 0) * 100))}%` }} /></div>
      </div>
    )
  }
  const fightDetails = (
    <div className="fight-detail-columns">{teams.map(({ side, team }) => {
      const profile = team ? getTeamFightProfile(profiles, yearSlice, team.id) : undefined
      return (
        <section key={side}>
          <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
          {!team || !profile ? <p className="prep-empty">Fight profile unavailable for this team and slice.</p> : (['pre15', 'post15', 'behind', 'ahead'] as const).map((key) => {
            const bucket = profile.buckets?.[key]
            const average = leagueFight?.[key]?.rate_per_10m
            const label = { pre15: 'Pre-15', post15: 'Post-15', behind: 'Behind', ahead: 'Ahead' }[key]
            return (
              <div className="fight-detail-row" key={key}>
                <strong>{label}</strong>
                <span>{bucket?.insufficient_sample ? '<20m exposure' : typeof bucket?.rate_per_10m === 'number' ? `${bucket.rate_per_10m.toFixed(2)} fights/10m` : 'No sample'}</span>
                {typeof bucket?.kill_share_pct === 'number' && <span>Kill share {bucket.kill_share_pct.toFixed(1)}%</span>}
                <small>League avg: {typeof average === 'number' ? `${average.toFixed(2)}/10m` : '—'}</small>
              </div>
            )
          })}
        </section>
      )
    })}</div>
  )
  const banDetails = (
    <div className="prep-detail-columns">{teams.map(({ side, team }) => {
      const stats = selectedPickTeam(team)
      return (
        <section className="ban-detail-team" key={side}>
          <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
          {!stats ? <p className="prep-empty">Ban data unavailable for this team and slice.</p> : (['bp1_made', 'bp1_faced', 'bp2_made', 'bp2_faced'] as const).map((key) => {
            const bucket = stats.bans[key]
            const rows = [...bucket.champions].sort((left, right) => right.n - left.n)
            return (
              <div className="ban-phase" key={key}>
                <h4>{key.replace('_', ' ').toUpperCase()}</h4>
                {rows.length ? rows.map((row) => <div className="ban-detail-row" key={row.champion_key}>
                  <ChampionPortrait name={row.champion_name} championKey={row.champion_key} className="slice3-ban-portrait" />
                  <span>{row.champion_name}</span><b>{row.n}/{bucket.games} · {bucket.games ? ((row.n / bucket.games) * 100).toFixed(0) : 0}%</b>
                </div>) : <p className="prep-empty">No bans recorded.</p>}
              </div>
            )
          })}
        </section>
      )
    })}</div>
  )
  const duoDetails = (
    <div className="duo-detail-wrap">
      <button className="prep-subtle-toggle" type="button" aria-pressed={showLowDuos} onClick={() => setShowLowDuos((value) => !value)}>
        {showLowDuos ? 'Hide' : 'Show'} below sample floor
      </button>
      <div className="prep-detail-columns">{teams.map(({ side, team }) => {
        const stats = selectedPickTeam(team)
        return (
          <section className="duo-detail-team" key={side}>
            <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
            {(['JGL+MID', 'BOT+SUP'] as const).map((category) => {
              const rows = getVisibleDuos(stats, showLowDuos).filter((duo) => duo.category === category).slice(0, 5)
              return <div className="duo-detail-group" key={category}>
                <h4>{category}</h4>
                {rows.length ? rows.map((duo) => <div className="duo-detail-row" key={`${category}:${duo.champion_a.champion_key}:${duo.champion_b.champion_key}`}>
                  <ChampionPortrait name={duo.champion_a.champion_name} championKey={duo.champion_a.champion_key} className="slice3-duo-portrait" />
                  <ChampionPortrait name={duo.champion_b.champion_name} championKey={duo.champion_b.champion_key} className="slice3-duo-portrait" />
                  <span>{duo.champion_a.champion_name} + {duo.champion_b.champion_name}</span>
                  <b>{(duoWinRate(duo) * 100).toFixed(0)}% · {duo.wins}–{duo.games - duo.wins} · {duo.games}g</b>
                  {duo.games < duoFloor && <small>Low sample</small>}
                </div>) : <p className="prep-empty">No verified pairs at this sample floor.</p>}
              </div>
            })}
          </section>
        )
      })}</div>
    </div>
  )
  const objectiveDetails = (
    <div className="objective-detail-columns">{teams.map(({ side, team }) => (
      <section key={side}>
        <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
        {!team ? <p className="prep-empty">Choose a team to view objective priority.</p> : !objectiveData?.teams[team.id] ? <p className="prep-empty">No objective-priority data for this team in this slice.</p> : (
          <div className="objective-detail-table">
            <div className="objective-detail-head"><span>Objective</span>{objectiveStates.map((state) => <span key={state}>{state}</span>)}</div>
            {objectiveRows.map(([key, label]) => <div className="objective-detail-row" key={key}>
              <strong>{label}</strong>{objectiveStates.map((state) => {
                const stats = objectiveTeam(team, key)?.[state]
                return <span key={state}>{stats ? `${stats.takes}/${stats.opps} · ${stats.opps ? ((stats.takes / stats.opps) * 100).toFixed(1) : '—'}%` : '—'}</span>
              })}
              <small>Takes per game: {objectiveTeam(team, key)?.overall?.takes_per_game?.toFixed(2) ?? '—'}</small>
            </div>)}
          </div>
        )}
      </section>
    ))}</div>
  )
  const pickOrderDetails = (
    <div className="prep-detail-columns">{teams.map(({ side, team }) => (
      <section key={side}>
        <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
        <PickOrderRows team={team} yearSlice={yearSlice} filter={pickFilter} />
      </section>
    ))}</div>
  )

  return (
    <div className={`prep prep-bento ${className}`} data-enemy-of={myTeam?.name ?? undefined}>
      <Tile title="Fight Tendency" className="bento-fight" lines={[
        'Fight windows cluster kills within 15 seconds; each engagement is counted once.',
        'Rates use team-state exposure per 10 minutes and mark cells below 20 exposure minutes as insufficient.',
        'Pace compares (team rate − league rate) / league rate; a difference within 3.0 points is Balanced Pace.',
      ]} detail={fightDetails}>
        <table className="fight-compare-table">
          <thead><tr><th>Team</th><th>More Aggressive In</th><th>When Ahead</th><th>When Behind</th></tr></thead>
          <tbody>{teams.map(({ side, team }) => {
            const profile = team ? getTeamFightProfile(profiles, yearSlice, team.id) : undefined
            const pre = profile?.buckets?.pre15
            const post = profile?.buckets?.post15
            const preDelta = relativeDelta(pre?.rate_per_10m, leagueFight?.pre15?.rate_per_10m)
            const postDelta = relativeDelta(post?.rate_per_10m, leagueFight?.post15?.rate_per_10m)
            const insufficient = pre?.insufficient_sample || post?.insufficient_sample
            const aggressive = insufficient ? 'Insufficient sample'
              : preDelta === null || postDelta === null ? 'No baseline'
                : Math.abs(preDelta - postDelta) <= 3 ? 'Balanced Pace'
                  : preDelta > postDelta ? 'Pre-15' : 'Post-15'
            const ahead = fightLabel(profile, 'ahead')
            const behind = fightLabel(profile, 'behind')
            return (
              <tr key={side}>
                <th scope="row"><span className={`team-dot team-${side.toLowerCase()}`} />{team?.name ?? `Select ${side}`}</th>
                <td><span className={`prep-tag ${tagClass(aggressive)}`}>{aggressive}</span><small>{preDelta === null || postDelta === null ? '— / —' : `${preDelta > 0 ? '+' : ''}${preDelta.toFixed(0)}% / ${postDelta > 0 ? '+' : ''}${postDelta.toFixed(0)}% vs avg`}</small></td>
                <td><span className={`prep-tag ${tagClass(ahead)}`}>{ahead}</span></td>
                <td><span className={`prep-tag ${tagClass(behind)}`}>{behind}</span></td>
              </tr>
            )
          })}</tbody>
        </table>
      </Tile>

      <Tile title="Enemy Bans" className="bento-bans" lines={['Shows the opposing organization’s most frequent combined BP1 and BP2 bans made and faced.', 'Percentages are team games in which the champion was banned divided by team games; the detail view separates all four phase groups.']} detail={banDetails}>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see the enemy bans.</p> : !enemyStats ? <p className="prep-empty">No ban data for {enemyTeam.name} in this slice.</p> : (
          <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            <div className="ban-preview-columns">{[
              { label: '3 Made', rows: bansMade }, { label: '3 Faced', rows: bansFaced },
            ].map(({ label, rows }) => <section key={label}>
              <h3>{label}</h3>
              {rows.length ? rows.map((row) => <div className="ban-preview-row" key={row.champion_key}>
                <ChampionPortrait name={row.champion_name} championKey={row.champion_key} className="slice3-ban-portrait" />
                <span>{row.champion_name}</span><b>{(row.n / Math.max(1, enemyStats.games) * 100).toFixed(0)}%</b>
              </div>) : <p className="prep-empty">No bans.</p>}
            </section>)}</div>
          </>
        )}
      </Tile>

      <Tile title="Matchup Record" className="bento-matchup" lines={['Win rates use the selected year slice; B and R show results when that organization played each map side.']} detail={(
        <div className="matchup-detail-columns">{teams.map(({ side, team }) => {
          const record = team?.matchupRecord?.[yearSlice]
          return <section key={side}><h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
            {!record ? <p className="prep-empty">Matchup record unavailable.</p> : (
              <><p>Overall: {percent(record.overall.wins, record.overall.games)} ({record.overall.wins}–{record.overall.games - record.overall.wins})</p>
                {(['Blue', 'Red'] as const).map((mapSide) => {
                  const league = matchupLeague(mapSide)
                  const sideRecord = record.sides[mapSide]
                  return <p key={mapSide}>{mapSide} side: {percent(sideRecord.wins, sideRecord.games)} · league {percent(league.wins, league.games)}</p>
                })}</>
            )}
          </section>
        })}</div>
      )}>
        <div className="matchup-compact-list">{teams.map(({ side, team }) => {
          const record = team?.matchupRecord?.[yearSlice]
          return <div className={`matchup-compact-row team-${side.toLowerCase()}`} key={side}>
            <strong>{team?.name ?? side}</strong>
            {record ? <span>Overall {percent(record.overall.wins, record.overall.games)} · B {percent(record.sides.Blue.wins, record.sides.Blue.games)} · R {percent(record.sides.Red.wins, record.sides.Red.games)}</span> : <span>—</span>}
          </div>
        })}</div>
      </Tile>

      <Tile title="Enemy Core Duos" className="bento-duos" lines={[
        'Only verified pairs that were played are included; pairs are ranked by observed win rate.',
        `Default floor is ${duoFloor} games; if none qualify, detected pairs at 2+ games are labeled Low sample.`,
      ]} detail={duoDetails}>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see enemy duos.</p> : !enemyStats || enemyStats.games === 0 ? <p className="prep-empty">No enemy duo sample in {yearSlice === 'y2026' ? '2026' : 'this slice'}.</p> : enemyDuos.length ? (
          <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            {enemyDuos.map((duo) => <div className="duo-preview-row" key={`${duo.category}:${duo.champion_a.champion_key}:${duo.champion_b.champion_key}`}>
              <ChampionPortrait name={duo.champion_a.champion_name} championKey={duo.champion_a.champion_key} className="slice3-duo-portrait" />
              <ChampionPortrait name={duo.champion_b.champion_name} championKey={duo.champion_b.champion_key} className="slice3-duo-portrait" />
              <span>{duo.champion_a.champion_name} + {duo.champion_b.champion_name}<small>{duo.category}</small></span>
              <b>{(duoWinRate(duo) * 100).toFixed(0)}%<small>({duo.wins}–{duo.games - duo.wins} · {duo.games}g)</small></b>
              {duo.games < duoFloor && <em>Low sample</em>}
            </div>)}
          </>
        ) : <p className="prep-empty">No verified pairs at 2+ games.</p>}
      </Tile>

      <Tile title="Objective Priority" className="bento-objectives" lines={[
        'Control share is takes divided by objective opportunities; fewer than 5 opportunities is shown as <5 opps.',
        'Ahead, even, and behind league baselines are computed from summed takes / opportunities across teams in this slice.',
        '2026 Baron timing is 20:00; Atakhan is excluded.',
      ]} detail={objectiveDetails}>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see enemy objective priorities.</p> : !objectiveData?.teams[enemyTeam.id] ? <p className="prep-empty">No objective data for {enemyTeam.name} in this slice.</p> : (
          <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            <div className="objective-matrix">
              <div className="objective-matrix-head"><span>Objective</span><span>Overall</span><span>Ahead</span><span>Behind</span></div>
              {objectiveRows.map(([key, label]) => <div className="objective-matrix-row" key={key}>
                <strong>{label}</strong>{(['overall', 'ahead', 'behind'] as const).map((state) => <Fragment key={state}>{objectiveCell(enemyTeam, key, state)}</Fragment>)}
              </div>)}
            </div>
          </>
        )}
      </Tile>

      <Tile title="Blindability" className="bento-blindability" lines={[
        `Shows the strongest available blind pick for each role at ${blindFloor}+ games and at least 50% observed matchup coverage.`,
        'The click-in analytics contain the 2×2 matchup scatter and the underlying sample and coverage details.',
      ]} detail={analytics ?? <p className="prep-empty">Blindability chart unavailable.</p>}>
        <div className="blind-role-list">{blindRows.map(({ role, best }) => {
          const score = best?.blind ?? -1
          const badge = score >= 0.02 ? 'Safe blind' : score >= 0 ? 'Low risk' : score >= -0.02 ? 'Moderate' : 'Risky'
          return <div className="blind-role-row" key={role}>
            <strong>{role}</strong>
            {best ? <><ChampionPortrait name={best.champion_name} championKey={best.champion_key} className="slice3-ranked-portrait" />
              <span className="blind-role-champion">{best.champion_name}<small>{percent(best.wins, best.games)} · {best.games}g</small></span>
              <span className={`blind-risk ${tagClass(badge)}`}>{badge}</span>
            </> : <span className="blind-no-pick">No qualifying pick</span>}
          </div>
        })}</div>
      </Tile>

      <Tile title="Enemy Pick Order Habits" className="bento-pick-order" lines={[
        'Early means picks 1–3; late means picks 4–5. Shares use team games in the selected game-number bucket.',
        'Peak slot is the most frequent individual pick position for each role; missing sparse buckets remain unavailable.',
      ]} detail={pickOrderDetails}>
        <div className="pick-order-toolbar">
          <span className="enemy-card-label">Enemy · {enemyTeam?.name ?? 'Select a team'}</span>
          <div className="prep-segmented" role="group" aria-label="Fearless game filter">
            {gameFilters.map(({ key, label }) => <button type="button" key={key} aria-pressed={pickFilter === key}
              className={pickFilter === key ? 'is-selected' : ''} onClick={() => setPickFilter(key)}>{label}</button>)}
          </div>
        </div>
        <PickOrderRows team={enemyTeam} yearSlice={yearSlice} filter={pickFilter} />
      </Tile>
    </div>
  )
}