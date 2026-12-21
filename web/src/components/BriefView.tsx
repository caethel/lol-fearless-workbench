import { useState } from 'react'
import ChampionPortrait from './ChampionPortrait'
import JunglerHeatmap from './JunglerHeatmap'
import { formatBalanceCaption, formatDirectionalPp, getFightTagPresentation } from './PassBInsights'
import { liveBalanceReadout } from '../lib/liveBalance'
import { damageTypeForChampion, type DamageType } from '../lib/damageType'
import { getBalanceCoefficient, getTeamFightProfile, type TeamProfiles } from '../lib/teamProfiles'
import type { Role, Side, Slice3Duo, SliceData, Team, YearSlice } from '../lib/sliceData'

export type BriefPick = {
  championKey: string
  championName: string
  side: Side
  role?: Role
}

export type BriefLockedPick = BriefPick & {
  teamId: string
  game: number
}

type Handoff = {
  winner: Side
  nextBlueTeam: Side
  firstPickingTeam: Side
}

type BriefViewProps = {
  game: number
  format: 1 | 3 | 5
  winsNeeded: number
  blueTeam?: Team
  redTeam?: Team
  blueTeamIdentity: string
  redTeamIdentity: string
  myTeamId: string
  currentWinner?: Side
  seriesWinsBefore: Record<string, number>
  nextGameHasDraft: boolean
  data: SliceData | null
  profiles: TeamProfiles | null
  yearSlice: YearSlice
  picks: BriefPick[]
  lockedPicks: BriefLockedPick[]
  priorNotes: { game: number; note: string }[]
  note: string
  onNotesChange: (note: string) => void
  onCommit: (handoff: Handoff) => void
  onNavigate: (destination: 'prep' | 'draft') => void
  onStartNewSeries: () => void
}

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const damageTypes: DamageType[] = ['AD', 'AP', 'Hybrid', 'Tank/Utility']
const damageTypeLabels: Record<DamageType, string> = {
  AD: 'AD',
  AP: 'AP',
  Hybrid: 'Hybrid',
  'Tank/Utility': 'Tank / Utility',
}

function damageTypeSlug(type: DamageType) {
  return type.toLowerCase().replace('/', '-')
}

function otherSide(side: Side): Side {
  return side === 'Blue' ? 'Red' : 'Blue'
}

function percent(value: number | null) {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`
}

function compactPaceLabel(label: string) {
  if (label === 'Early Fighter') return 'Pre-15'
  if (label === 'Late Fighter') return 'Post-15'
  if (label === 'Balanced Pace') return 'Balanced'
  return label
}

function damageCounts(picks: BriefPick[]) {
  const counts: Record<DamageType, number> = { AD: 0, AP: 0, Hybrid: 0, 'Tank/Utility': 0 }
  const unclassified: string[] = []
  for (const pick of picks) {
    const type = damageTypeForChampion(pick.championKey)
    if (type) counts[type] += 1
    else unclassified.push(pick.championName)
  }
  return { counts, unclassified }
}

function verifiedPairsForSide(team: Team | undefined, side: Side, picks: BriefPick[], data: SliceData | null, yearSlice: YearSlice) {
  if (!team) return []
  const verified = data?.slice3?.[yearSlice]?.teams[team.id]?.verified_duos
  if (!verified) return []
  return (['JGL+MID', 'BOT+SUP'] as const).flatMap((category) => {
    const duos = verified[category] as Slice3Duo[]
    const [roleA, roleB] = category.split('+') as [Role, Role]
    return duos.flatMap((duo) => {
      const currentSidePicks = picks.filter((pick) => pick.side === side)
      const firstLocked = currentSidePicks.some((pick) => pick.championKey === duo.champion_a.champion_key && pick.role === roleA)
      const secondLocked = currentSidePicks.some((pick) => pick.championKey === duo.champion_b.champion_key && pick.role === roleB)
      return firstLocked && secondLocked ? [{ duo, roleA, roleB }] : []
    })
  })
}

function lostVerifiedPairs(team: Team | undefined, teamLocks: BriefLockedPick[], data: SliceData | null, yearSlice: YearSlice) {
  if (!team) return []
  const verified = data?.slice3?.[yearSlice]?.teams[team.id]?.verified_duos
  if (!verified) return []
  const locked = new Map(teamLocks.map((pick) => [pick.championKey, pick.game]))
  return (['JGL+MID', 'BOT+SUP'] as const).flatMap((category) => {
    const duos = verified[category] as Slice3Duo[]
    const [roleA, roleB] = category.split('+') as [Role, Role]
    return duos.flatMap((duo) => {
      const gameA = locked.get(duo.champion_a.champion_key)
      const gameB = locked.get(duo.champion_b.champion_key)
      return gameA !== undefined || gameB !== undefined
        ? [{ duo, roleA, roleB, gameA, gameB }]
        : []
    })
  })
}

function BalanceDrivers({ picks, profiles, yearSlice, axis }: {
  picks: BriefPick[]
  profiles: TeamProfiles | null
  yearSlice: YearSlice
  axis: 'early' | 'late'
}) {
  const drivers = picks.flatMap((pick) => {
    if (!pick.role) return []
    const coefficient = getBalanceCoefficient(profiles, yearSlice, pick.championName, pick.role)
    const raw = axis === 'early' ? coefficient?.early_pp : coefficient?.late_pp
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return []
    return [{ ...pick, value: raw * (pick.side === 'Blue' ? 1 : -1) }]
  }).sort((left, right) => Math.abs(right.value) - Math.abs(left.value)).slice(0, 3)
  return <div className="brief-balance-drivers" aria-label={`${axis} Ridge drivers`}>
    <span>Top Ridge drivers</span>
    {drivers.length ? drivers.map((driver) => <span key={`${driver.championKey}:${driver.side}`}>
      {driver.championName} · {driver.role} <b className={driver.value > 0 ? 'is-blue' : driver.value < 0 ? 'is-red' : 'is-neutral'}>{formatDirectionalPp(driver.value)}</b> · {driver.side}
    </span>) : <span>Role coefficients unavailable for these picks.</span>}
  </div>
}

function TeamFightRows({ team, profiles, yearSlice }: { team?: Team; profiles: TeamProfiles | null; yearSlice: YearSlice }) {
  const profile = team ? getTeamFightProfile(profiles, yearSlice, team.id) : undefined
  const buckets = profile?.buckets
  const pace = getFightTagPresentation(profile?.tags?.early_late, 'early_late',
    Boolean(buckets?.pre15?.insufficient_sample || buckets?.post15?.insufficient_sample))
  const ahead = getFightTagPresentation(profile?.tags?.when_ahead, 'when_ahead', Boolean(buckets?.ahead?.insufficient_sample))
  const behind = getFightTagPresentation(profile?.tags?.when_behind, 'when_behind', Boolean(buckets?.behind?.insufficient_sample))
  return <div className="brief-fight-rows">
    <div><span>More Aggressive In</span><strong className={`brief-fight-pill is-${pace.tone}`}>{compactPaceLabel(pace.label)}</strong></div>
    <div><span>When Ahead</span><strong className={`brief-fight-pill is-${ahead.tone}`}>{ahead.label}</strong></div>
    <div><span>When Behind</span><strong className={`brief-fight-pill is-${behind.tone}`}>{behind.label}</strong></div>
    <small>{profile ? `League-normalized profile · ${profile.games ?? '—'} games${buckets?.pre15?.insufficient_sample ? ' · limited pace sample' : ''}` : 'Fight profile unavailable in this slice.'}</small>
  </div>
}

export default function BriefView({
  game,
  format,
  winsNeeded,
  blueTeam,
  redTeam,
  blueTeamIdentity,
  redTeamIdentity,
  myTeamId,
  currentWinner,
  seriesWinsBefore,
  nextGameHasDraft,
  data,
  profiles,
  yearSlice,
  picks,
  lockedPicks,
  priorNotes,
  note,
  onNotesChange,
  onCommit,
  onNavigate,
  onStartNewSeries,
}: BriefViewProps) {
  const [winner, setWinner] = useState<Side | ''>(currentWinner ?? '')
  const [holder, setHolder] = useState<Side | ''>(currentWinner ? otherSide(currentWinner) : '')
  const [choiceType, setChoiceType] = useState<'side' | 'order' | ''>('')
  const [holderChoice, setHolderChoice] = useState<Side | 'First' | 'Second' | ''>('')
  const [opponentChoice, setOpponentChoice] = useState<Side | 'First' | 'Second' | ''>('')
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')
  const [savedNote, setSavedNote] = useState(false)
  const balance = liveBalanceReadout(
    picks.filter((pick) => pick.side === 'Blue').map((pick) => ({ champion: pick.championName, role: pick.role })),
    picks.filter((pick) => pick.side === 'Red').map((pick) => ({ champion: pick.championName, role: pick.role })),
    profiles,
    yearSlice,
  )
  const caption = formatBalanceCaption(balance.early, balance.late)
  const bluePicks = picks.filter((pick) => pick.side === 'Blue')
  const redPicks = picks.filter((pick) => pick.side === 'Red')
  const blueDamage = damageCounts(bluePicks)
  const redDamage = damageCounts(redPicks)
  const activePairs = [
    ...verifiedPairsForSide(blueTeam, 'Blue', picks, data, yearSlice).map((pair) => ({ ...pair, team: blueTeam, side: 'Blue' as const })),
    ...verifiedPairsForSide(redTeam, 'Red', picks, data, yearSlice).map((pair) => ({ ...pair, team: redTeam, side: 'Red' as const })),
  ]
  const currentGameLocks: BriefLockedPick[] = picks.map((pick) => ({
    ...pick,
    teamId: pick.side === 'Blue' ? blueTeamIdentity : redTeamIdentity,
    game,
  }))
  const allFearlessLocks = [...lockedPicks, ...currentGameLocks]
  const blueLocks = allFearlessLocks.filter((pick) => pick.teamId === blueTeamIdentity)
  const redLocks = allFearlessLocks.filter((pick) => pick.teamId === redTeamIdentity)
  const blueLostDuos = lostVerifiedPairs(blueTeam, blueLocks, data, yearSlice)
  const redLostDuos = lostVerifiedPairs(redTeam, redLocks, data, yearSlice)
  const blueCommonPicks = lostCommonPicks(blueTeam, blueLocks, yearSlice)
  const redCommonPicks = lostCommonPicks(redTeam, redLocks, yearSlice)
  const winnerIdentity = winner === 'Blue' ? blueTeamIdentity : winner === 'Red' ? redTeamIdentity : ''
  const projectedWins = winnerIdentity ? (seriesWinsBefore[winnerIdentity] ?? 0) + 1 : 0
  const clinched = Boolean(winner && projectedWins >= winsNeeded)
  const opposingIdentity = winner === 'Blue' ? redTeamIdentity : blueTeamIdentity
  const opposingWins = seriesWinsBefore[opposingIdentity] ?? 0
  const opponent = holder ? otherSide(holder) : ''
  const canHandoff = Boolean(winner && holder && choiceType && holderChoice && opponentChoice && !clinched && !nextGameHasDraft && game < format)

  async function copyBrief() {
    const blueTypes = damageSummary(blueDamage.counts)
    const redTypes = damageSummary(redDamage.counts)
    const activeLockedDuos = activePairs.map(({ duo }) => `${duo.champion_a.champion_name} + ${duo.champion_b.champion_name}`)
    const fearlessDuos = [...blueLostDuos, ...redLostDuos].map(({ duo }) => `${duo.champion_a.champion_name} + ${duo.champion_b.champion_name}`)
    const summary = [
      `G${game} · ${blueTeam?.name ?? 'Blue'} vs ${redTeam?.name ?? 'Red'}`,
      `Composition: Blue ${blueTypes}; Red ${redTypes}`,
      `Balance: ${caption}`,
      `Active locked verified duos: ${activeLockedDuos.length ? activeLockedDuos.join('; ') : 'None currently active'}`,
      `Fearless-eliminated verified duos: ${fearlessDuos.length ? fearlessDuos.join('; ') : 'None recorded'}`,
      `G${game} note: ${note.trim() || 'None'}`,
    ].join('\n')
    try {
      await navigator.clipboard.writeText(summary)
      setCopied(true)
      setCopyError('')
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
      setCopyError('Clipboard unavailable in this browser context.')
    }
  }

  function chooseWinner(side: Side) {
    setWinner(side)
    setHolder(otherSide(side))
    setChoiceType('')
    setHolderChoice('')
    setOpponentChoice('')
  }

  function saveHandoff(destination: 'prep' | 'draft') {
    if (!winner || !holder || !choiceType || !holderChoice || !opponentChoice || clinched || nextGameHasDraft || game >= format) return
    onNotesChange(note)
    const otherTeam = otherSide(holder)
    const nextBlueTeam: Side = choiceType === 'side'
      ? holderChoice === 'Blue' ? holder : otherTeam
      : opponentChoice === 'Blue' ? otherTeam : holder
    const firstPickingTeam: Side = choiceType === 'side'
      ? opponentChoice === 'First' ? otherTeam : holder
      : holderChoice === 'First' ? holder : otherTeam
    onCommit({ winner, nextBlueTeam, firstPickingTeam })
    onNavigate(destination)
  }

  const blueName = blueTeam?.name ?? 'Blue'
  const redName = redTeam?.name ?? 'Red'

  return (
    <div className="brief-view">
      <header className="brief-summary-header">
        <div><span className="brief-eyebrow">POST-DRAFT · G{game} / {formatName(format)}</span><h2>Pre-Game Brief</h2></div>
        <div className="brief-matchup">
          <span className="brief-team-name is-blue">{blueName}{blueTeam && blueTeam.id === myTeamId && <b>MY TEAM</b>}</span>
          <strong>VS</strong>
          <span className="brief-team-name is-red">{redName}{redTeam && redTeam.id === myTeamId && <b>MY TEAM</b>}</span>
        </div>
      </header>

      <section className="brief-lineups" aria-label="Picked lineups">
        <BriefLineup side="Blue" name={blueName} isMyTeam={blueTeam?.id === myTeamId} picks={bluePicks} />
        <strong className="brief-lineup-vs">VS</strong>
        <BriefLineup side="Red" name={redName} isMyTeam={redTeam?.id === myTeamId} picks={redPicks} />
      </section>

      <section className="brief-card brief-balance-card" aria-label="Final team balance">
        <div className="brief-card-heading"><h3>Final 0–15m / 15m+ Balance</h3><span>{yearSlice === 'y2026' ? '2026 ONLY' : 'ALL (25–26)'}</span></div>
        <div className="brief-balance-axis-row" aria-hidden="true"><span />
          <div className="brief-balance-axis"><span>← {blueName}</span><strong>0</strong><span>{redName} →</span></div>
          <span />
        </div>
        <BriefBalanceBar label="0–15m Early Lead Built" value={balance.early} />
        <BalanceDrivers picks={picks} profiles={profiles} yearSlice={yearSlice} axis="early" />
        <BriefBalanceBar label="15m+ Late Conversion" value={balance.late} />
        <BalanceDrivers picks={picks} profiles={profiles} yearSlice={yearSlice} axis="late" />
        <p className="brief-split-profile">{caption}</p>
      </section>

      <section className="brief-card brief-damage-card" aria-label="Champion composition split">
        <div className="brief-card-heading"><h3>Champion Composition</h3><span>Primary champion damage and utility profile</span></div>
        <DamageTeam label="Blue" name={blueName} damage={blueDamage} picks={bluePicks} />
        <DamageTeam label="Red" name={redName} damage={redDamage} picks={redPicks} />
      </section>

      <div className="brief-activity-row">
        <div className="brief-activity-left">
          <section className="brief-card brief-fight-card" aria-label="Fight tendency comparison">
            <div className="brief-card-heading"><h3>Fight Tendency</h3><span>League-normalized · same axes as Prep</span></div>
            <div className="brief-fight-comparison">
              <div className="brief-fight-team"><strong className="is-blue">{blueName}</strong><TeamFightRows team={blueTeam} profiles={profiles} yearSlice={yearSlice} /></div>
              <div className="brief-fight-team"><strong className="is-red">{redName}</strong><TeamFightRows team={redTeam} profiles={profiles} yearSlice={yearSlice} /></div>
            </div>
          </section>

          <section className="brief-card brief-active-duos" aria-label="Active verified kit synergies">
            <div className="brief-card-heading"><h3>Active Verified Kit Synergies</h3><span>Verified pairs actually locked this game</span></div>
            {activePairs.length ? activePairs.map(({ duo, roleA, roleB, side, team }) => <div className="brief-active-duo" key={`${team?.id}:${duo.champion_a.champion_key}:${duo.champion_b.champion_key}`}>
              <span className={`brief-side-label is-${side.toLowerCase()}`}>{team?.name ?? side}</span>
              <ChampionPortrait name={duo.champion_a.champion_name} championKey={duo.champion_a.champion_key} className="brief-duo-portrait" />
              <b>{duo.champion_a.champion_name} · {roleA}</b><span>+</span>
              <ChampionPortrait name={duo.champion_b.champion_name} championKey={duo.champion_b.champion_key} className="brief-duo-portrait" />
              <b>{duo.champion_b.champion_name} · {roleB}</b>
            </div>) : <p className="brief-empty">No active verified duo is locked in this draft.</p>}
          </section>
        </div>

        <JunglerHeatmap blueTeamId={blueTeam?.id ?? blueTeamIdentity} redTeamId={redTeam?.id ?? redTeamIdentity}
          myTeamId={myTeamId} blueTeamName={blueName} redTeamName={redName} yearSlice={yearSlice} picks={picks} />
      </div>

      <div className="brief-post-divider"><span aria-hidden="true" /><h3>POST-GAME BRIEF</h3><span aria-hidden="true" /></div>

      <section className="brief-card brief-fearless-card" aria-label="Fearless eliminated">
        <div className="brief-card-heading"><h3>Fearless Eliminated</h3><span>{game === 1 ? 'G1 picks locked heading into G2' : `Cumulative G1–G${game} locks · ${yearSlice === 'all' ? 'all-slice' : '2026'} pools`}</span></div>
        <div className="brief-current-locks" aria-label="Picks locked from this game">
          {(['Blue', 'Red'] as const).map((side) => <div className={`brief-current-locks-team is-${side.toLowerCase()}`} key={side}>
            <strong>{side} 5</strong>
            <div>{picks.filter((pick) => pick.side === side).map((pick) => <span className="brief-current-lock" key={`${pick.championKey}:${side}`}>
              <ChampionPortrait name={pick.championName} championKey={pick.championKey} className="brief-current-lock-portrait"
                title={`${pick.championName} · ${pick.role ?? 'Role unassigned'} · Picked this game — locked for next game`} />
              <small>{pick.championName} · {pick.role ?? '—'}</small>
            </span>)}</div>
          </div>)}
        </div>
        <p className="brief-lock-explanation">{game === 1
          ? 'G1’s 10 picks are the locks that eliminate common comfort picks and verified duos heading into G2.'
          : `Showing prior G1–G${game - 1} locks plus this game’s G${game} picks; together they define the pool for the next game.`}</p>
        <div className="brief-eliminated-grid">
          <LostCommonPicks picks={blueCommonPicks} label={blueName} side="Blue" />
          <LostCommonPicks picks={redCommonPicks} label={redName} side="Red" />
          <LostDuos team={blueTeam} duos={blueLostDuos} side="Blue" />
          <LostDuos team={redTeam} duos={redLostDuos} side="Red" />
        </div>
      </section>

      <section className="brief-card brief-notes-card" aria-label="Series notes and copy brief">
        <div className="brief-card-heading"><h3>Series Notes</h3><button type="button" className="brief-copy-button" onClick={() => void copyBrief()}>{copied ? 'Copied' : 'Copy Brief'}</button></div>
        {priorNotes.length > 0 && <div className="brief-prior-notes">{priorNotes.map(({ game: notedGame, note: priorNote }) => <p key={notedGame}><strong>Game {notedGame}:</strong> “{priorNote}”</p>)}</div>}
        <label className="brief-note-label">Game {game} notes:<textarea value={note} onChange={(event) => { onNotesChange(event.target.value); setSavedNote(false) }}
          placeholder="Plan, bad-case contingency, or next-game adaptation..." /></label>
        {copyError && <p className="brief-copy-error" role="status">{copyError}</p>}
        <button type="button" className="brief-note-save" onClick={() => { onNotesChange(note); setSavedNote(true); window.setTimeout(() => setSavedNote(false), 1600) }}>
          {savedNote ? 'Saved' : 'Save Note'}
        </button>
      </section>

      <section className="brief-card brief-handoff-card" aria-label="Winner and first selection handoff">
        <div className="brief-card-heading"><h3>Winner + 2026 First Selection</h3><span>Step 1 · Record result</span></div>
        <div className="brief-winner-buttons" role="group" aria-label={`Winner of game ${game}`}>
          <button type="button" className={winner === 'Blue' ? 'is-selected team-blue' : ''} aria-pressed={winner === 'Blue'} onClick={() => chooseWinner('Blue')}>{blueName} Won G{game}</button>
          <button type="button" className={winner === 'Red' ? 'is-selected team-red' : ''} aria-pressed={winner === 'Red'} onClick={() => chooseWinner('Red')}>{redName} Won G{game}</button>
        </div>
        {clinched ? <div className="brief-clinch-message" role="status"><strong>Series clinched · {winner === 'Blue' ? blueName : redName} wins {formatName(format)} {projectedWins}–{opposingWins}.</strong>
          <button type="button" onClick={onStartNewSeries}>Start New Series</button></div>
          : <>
            <div className="brief-handoff-step"><strong>Step 2 · First Selection holder</strong><span>Defaulted to the game loser; change if the series rule or organizer requires it.</span>
              <div role="group" aria-label="First Selection holder">{(['Blue', 'Red'] as const).map((side) => <button type="button" key={side} aria-pressed={holder === side}
                className={holder === side ? `is-selected team-${side.toLowerCase()}` : ''} onClick={() => { setHolder(side); setChoiceType(''); setHolderChoice(''); setOpponentChoice('') }}>
                {side} · {side === 'Blue' ? blueName : redName}{winner && side !== winner ? ' · Loser default' : ''}</button>)}</div>
            </div>
            {holder && <div className="brief-handoff-choice">
              <strong>Step 3 · {holder === 'Blue' ? blueName : redName} chooses one right</strong>
              <div role="group" aria-label="First Selection choice type">
                <button type="button" aria-pressed={choiceType === 'side'} className={choiceType === 'side' ? 'is-selected' : ''} onClick={() => { setChoiceType('side'); setHolderChoice(''); setOpponentChoice('') }}>Choose Side</button>
                <button type="button" aria-pressed={choiceType === 'order'} className={choiceType === 'order' ? 'is-selected' : ''} onClick={() => { setChoiceType('order'); setHolderChoice(''); setOpponentChoice('') }}>Choose Order</button>
              </div>
            </div>}
            {choiceType && holder && <div className="brief-right-choices">
              <ChoiceButtons label={`${holder === 'Blue' ? blueName : redName} chooses ${choiceType === 'side' ? 'side' : 'order'}`}
                values={choiceType === 'side' ? ['Blue', 'Red'] : ['First', 'Second']} value={holderChoice}
                onChange={(value) => { setHolderChoice(value as Side | 'First' | 'Second'); setOpponentChoice('') }} />
              <ChoiceButtons label={`${opponent === 'Blue' ? blueName : redName} chooses remaining ${choiceType === 'side' ? 'order' : 'side'}`}
                values={choiceType === 'side' ? ['First', 'Second'] : ['Blue', 'Red']} value={opponentChoice}
                onChange={(value) => setOpponentChoice(value as Side | 'First' | 'Second')} />
            </div>}
            {nextGameHasDraft && <p className="brief-handoff-warning">Reset G{game + 1} before changing its handoff.</p>}
            <div className="brief-handoff-actions">
              <button type="button" disabled={!canHandoff} onClick={() => saveHandoff('prep')}>Save &amp; Go to G{game + 1} Prep →</button>
              <button type="button" disabled={!canHandoff} onClick={() => saveHandoff('draft')}>Jump to G{game + 1} Draft →</button>
            </div>
          </>}
      </section>
    </div>
  )
}

function formatName(format: 1 | 3 | 5) {
  return `Bo${format}`
}

function lostCommonPicks(team: Team | undefined, teamLocks: BriefLockedPick[], yearSlice: YearSlice) {
  if (!team) return { picks: [], unavailable: true }
  const gamesPlayed = yearSlice === 'all' ? team.gamesPlayed : team.gamesPlayedByYear['2026']
  const pools = team.rolePools?.[yearSlice]
  if (!pools) return { picks: [], unavailable: true }
  const picks = teamLocks.map((lock) => {
    const poolRoles = lock.role ? [lock.role] : roles
    const stats = poolRoles.flatMap((role) => {
      const row = pools[role]?.[lock.championKey]
      return row ? [{ role, stats: row }] : []
    }).sort((left, right) => right.stats.games - left.stats.games)[0]
    return { ...lock, role: stats?.role ?? lock.role, stats: stats?.stats, playrate: stats && gamesPlayed > 0 ? stats.stats.games / gamesPlayed : null }
  }).sort((left, right) => (right.stats?.games ?? -1) - (left.stats?.games ?? -1))
  return { picks: picks.slice(0, 6), unavailable: false }
}

function LostCommonPicks({ picks, label, side }: {
  picks: ReturnType<typeof lostCommonPicks>
  label: string
  side: Side
}) {
  return <div className={`brief-lost-picks is-${side.toLowerCase()}`}>
    <strong>{label} · Lost Common Picks</strong>
    {picks.unavailable ? <p className="brief-empty">Role-pool data unavailable for this team.</p> : picks.picks.length ? <ul>{picks.picks.map((pick) => <li key={`${pick.championKey}:${pick.game}`}>
      <ChampionPortrait name={pick.championName} championKey={pick.championKey} className="brief-lost-portrait" />
      <span><b>{pick.championName} · {pick.role ?? 'Role unassigned'}</b><small>{pick.stats ? `${percent(pick.playrate)} playrate · ${percent(pick.stats.games ? pick.stats.wins / pick.stats.games : null)} winrate · ${pick.stats.wins}–${pick.stats.games - pick.stats.wins}` : 'No role-pool sample in this slice'} · Locked G{pick.game}</small></span>
    </li>)}</ul> : <p className="brief-empty">No prior picks with role-pool evidence are locked.</p>}
  </div>
}

function LostDuos({ team, duos, side }: {
  team?: Team
  duos: ReturnType<typeof lostVerifiedPairs>
  side: Side
}) {
  return <div className={`brief-lost-duos is-${side.toLowerCase()}`}>
    <strong>{team?.name ?? side} · Lost Verified Duos</strong>
    {duos.length ? duos.slice(0, 8).map(({ duo, roleA, roleB, gameA, gameB }) => <div className="brief-lost-duo" key={`${duo.champion_a.champion_key}:${duo.champion_b.champion_key}`}>
      <span><ChampionPortrait name={duo.champion_a.champion_name} championKey={duo.champion_a.champion_key} className="brief-lost-portrait" />
        <b>{duo.champion_a.champion_name} · {roleA}</b>{gameA !== undefined && <small>Locked G{gameA}</small>}</span>
      <span aria-hidden="true">+</span>
      <span><ChampionPortrait name={duo.champion_b.champion_name} championKey={duo.champion_b.champion_key} className="brief-lost-portrait" />
        <b>{duo.champion_b.champion_name} · {roleB}</b>{gameB !== undefined && <small>Locked G{gameB}</small>}</span>
    </div>) : <p className="brief-empty">No verified duo is lost to Fearless yet.</p>}
  </div>
}

function BriefLineup({ side, name, isMyTeam, picks }: { side: Side; name: string; isMyTeam: boolean; picks: BriefPick[] }) {
  const used = new Set<BriefPick>()
  const lineup = roles.map((role) => {
    const pick = picks.find((candidate) => candidate.role === role && !used.has(candidate))
      ?? picks.find((candidate) => !used.has(candidate))
    if (pick) used.add(pick)
    return { role, pick }
  })
  return <div className={`brief-lineup-side is-${side.toLowerCase()}`}>
    <div className="brief-lineup-side-heading"><strong>{side} · {name}</strong>{isMyTeam && <b>MY TEAM</b>}</div>
    <div className="brief-lineup-picks">{lineup.map(({ role, pick }) => <div className="brief-lineup-pick" key={role}>
      {pick ? <ChampionPortrait name={pick.championName} championKey={pick.championKey} className="brief-lineup-portrait" title={pick.championName} />
        : <span className="brief-lineup-empty" aria-label={`${role} pick not set`}>—</span>}
      <strong>{pick?.championName ?? 'Open'}</strong>
      <small>{role}</small>
    </div>)}</div>
  </div>
}

function BriefBalanceBar({ label, value }: { label: string; value: number }) {
  const position = Math.max(0, Math.min(100, 50 - (value / 40) * 100))
  const tone = value > 0 ? 'is-blue' : value < 0 ? 'is-red' : 'is-neutral'
  const fillLeft = Math.min(50, position)
  return <div className="brief-balance-row">
    <strong>{label}</strong><div className="brief-balance-track" aria-label={`${label} ${formatDirectionalPp(value)}`}>
      <span className={`brief-balance-fill ${tone}`} style={{ left: `${fillLeft}%`, width: `${Math.abs(position - 50)}%` }} />
      <i /><b style={{ left: `${position}%` }} />
    </div><span className={tone}>{formatDirectionalPp(value)}</span>
  </div>
}

function DamageTeam({ label, name, damage, picks }: {
  label: Side
  name: string
  damage: ReturnType<typeof damageCounts>
  picks: BriefPick[]
}) {
  const [activeType, setActiveType] = useState<DamageType | null>(null)
  const [bubblePosition, setBubblePosition] = useState({ left: 12, top: 100, width: 260 })
  const total = Object.values(damage.counts).reduce((sum, count) => sum + count, 0) || 1

  function showBubble(type: DamageType, target: HTMLButtonElement) {
    const bounds = target.getBoundingClientRect()
    const width = Math.min(260, Math.max(1, window.innerWidth - 24))
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, bounds.left + bounds.width / 2 - width / 2))
    setBubblePosition({ left, top: Math.max(20, bounds.top - 8), width })
    setActiveType(type)
  }

  return <div className={`brief-damage-team is-${label.toLowerCase()}`}>
    <div><strong>{label} · {name}</strong><span>{damageSummary(damage.counts)}</span></div>
    <div className="brief-damage-bar" aria-label={`${label} damage profile`}>
      {damageTypes.map((type) => {
        const typePicks = picks.filter((pick) => damageTypeForChampion(pick.championKey) === type)
        const championNames = typePicks.map((pick) => pick.championName).join(', ')
        const tooltipId = `${label.toLowerCase()}-damage-${damageTypeSlug(type)}-tip`
        const segmentLabel = type === 'Tank/Utility' ? 'Tank/Util' : damageTypeLabels[type]
        return damage.counts[type] > 0 && <button key={type} type="button" className={`brief-damage-segment damage-${damageTypeSlug(type)}`}
          style={{ width: `${damage.counts[type] / total * 100}%` }} aria-label={`${damage.counts[type]} ${type}: ${championNames}`}
          aria-describedby={activeType === type ? tooltipId : undefined}
          onMouseEnter={(event) => showBubble(type, event.currentTarget)} onMouseLeave={() => setActiveType(null)}
          onFocus={(event) => showBubble(type, event.currentTarget)} onBlur={() => setActiveType(null)}>
          {damage.counts[type]} {segmentLabel}
        </button>
      })}
    </div>
    {activeType && <div id={`${label.toLowerCase()}-damage-${damageTypeSlug(activeType)}-tip`} className="brief-damage-bubble" role="tooltip"
      style={{ left: bubblePosition.left, top: bubblePosition.top, width: bubblePosition.width }}>
      <strong>{damageTypeLabels[activeType]}</strong>
      {picks.filter((pick) => damageTypeForChampion(pick.championKey) === activeType).map((pick) => <span key={pick.championKey}>
        <ChampionPortrait name={pick.championName} championKey={pick.championKey} className="brief-damage-portrait" />
        <b>{pick.championName}</b>
      </span>)}
    </div>}
    {damage.unclassified.length > 0 && <small className="brief-unclassified">Unmapped champion damage type: {damage.unclassified.join(', ')}</small>}
  </div>
}

function damageSummary(counts: Record<DamageType, number>) {
  return damageTypes.filter((type) => counts[type] > 0).map((type) => `${counts[type]} ${damageTypeLabels[type]}`).join(' / ') || 'No picks'
}

function ChoiceButtons({ label, values, value, onChange }: {
  label: string
  values: string[]
  value: string
  onChange: (value: string) => void
}) {
  return <div className="brief-choice-group"><strong>{label}</strong><div role="group" aria-label={label}>
    {values.map((choice) => <button type="button" key={choice} aria-pressed={value === choice} className={value === choice ? 'is-selected' : ''}
      onClick={() => onChange(choice)}>{choice}</button>)}
  </div></div>
}