import { useState } from 'react'
import { createPortal } from 'react-dom'
import ChampionPortrait from './ChampionPortrait'
import { formatBalanceCaption, formatDirectionalPp } from './PassBInsights'
import { liveBalanceReadout } from '../lib/liveBalance'
import { damageTypeForChampion, type DamageType } from '../lib/damageType'
import { commitSelectedWinner } from '../lib/briefWinner'
import InfoTip from './InfoTip'
import { getBalanceCoefficient, type TeamProfiles } from '../lib/teamProfiles'
import type { FirstSelectionDraft } from '../lib/seriesWorkflow'
import JunglerHeatmap from './JunglerHeatmap'
import type { Role, Side, Slice3YearSlice, Team, YearSlice } from '../lib/sliceData'

export type BriefPick = {
  championKey: string
  championName: string
  side: Side
  role?: Role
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
  firstSelection?: FirstSelectionDraft
  profiles: TeamProfiles | null
  yearSlice: YearSlice
  slice3?: Slice3YearSlice
  picks: BriefPick[]
  priorNotes: { game: number; note: string }[]
  note: string
  onNotesChange: (note: string) => void
  onCommitWinner: (winner: Side) => void
  onContinueToSeries: (selection: FirstSelectionDraft) => void
}

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const duoCategories = ['JGL+MID', 'BOT+SUP'] as const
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

function sideTeamLabel(side: Side, name: string) {
  return name === side ? name : `${side} · ${name}`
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
    return [{ ...pick, value: raw * (pick.side === 'Blue' ? 1 : -1), pickerValue: raw }]
  }).sort((left, right) => Math.abs(right.value) - Math.abs(left.value)).slice(0, 3)
  return <div className="brief-balance-drivers" aria-label={`${axis} balance contributors`}>
    <span>Largest balance shifts</span>
    {drivers.length ? drivers.map((driver) => {
      const magnitude = Math.abs(driver.pickerValue).toFixed(1)
      const sign = driver.pickerValue > 0 ? '+' : driver.pickerValue < 0 ? '−' : ''
      const signed = `${sign}${magnitude} pp`
      const direction = driver.pickerValue > 0 ? `for ${driver.side} (+${magnitude} pp toward ${driver.side})`
        : driver.pickerValue < 0 ? `against ${driver.side} (+${magnitude} pp toward ${otherSide(driver.side)})` : `for ${driver.side} (no shift)`
      return <span className="brief-balance-driver-chip" key={`${driver.championKey}:${driver.side}`}
        title={`${driver.championName} (${driver.side}) shifts ${axis === 'early' ? '0–15m Early Lead Built' : '15m+ Late Conversion'} by ${signed} ${direction}.`}>
        {driver.championName} · {driver.role} ({driver.side}) <b className={driver.pickerValue > 0 ? 'is-positive' : driver.pickerValue < 0 ? 'is-negative' : 'is-neutral'}>{signed}</b>
      </span>
    }) : <span>Role coefficients unavailable for these picks.</span>}
  </div>
}

function normalizedChampionKey(key: string) {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function ActiveVerifiedKitSynergies({ blueTeam, redTeam, blueTeamIdentity, redTeamIdentity, bluePicks, redPicks, slice3 }: {
  blueTeam?: Team
  redTeam?: Team
  blueTeamIdentity: string
  redTeamIdentity: string
  bluePicks: BriefPick[]
  redPicks: BriefPick[]
  slice3?: Slice3YearSlice
}) {
  const teams = [
    { side: 'Blue' as const, team: blueTeam, identity: blueTeamIdentity, picks: bluePicks },
    { side: 'Red' as const, team: redTeam, identity: redTeamIdentity, picks: redPicks },
  ]
  const activeTeams = teams.map(({ side, team, identity, picks: sidePicks }) => {
    const selectedKeys = new Set(sidePicks.map((pick) => normalizedChampionKey(pick.championKey)))
    const stats = slice3?.teams[team?.id ?? identity]
    const activeDuos = duoCategories.flatMap((category) => (stats?.verified_duos?.[category] ?? [])
      .filter((duo) => selectedKeys.has(normalizedChampionKey(duo.champion_a.champion_key))
        && selectedKeys.has(normalizedChampionKey(duo.champion_b.champion_key)))
      .map((duo) => ({ duo, category })))
    return { side, team, activeDuos }
  })
  const hasActiveSynergies = activeTeams.some(({ activeDuos }) => activeDuos.length > 0)
  return <section className="brief-card brief-verified-synergies-card" aria-label="Active Verified Kit Synergies">
    <div className="brief-card-heading"><h3>Active Verified Kit Synergies</h3><span>Current lineup · verified pairs only</span></div>
    {hasActiveSynergies ? <div className="brief-verified-duo-teams">{activeTeams.map(({ side, team, activeDuos }) => {
      return <section className={`brief-verified-duo-team is-${side.toLowerCase()}`} key={side}>
        <strong>{sideTeamLabel(side, team?.name ?? side)}</strong>
        {activeDuos.length ? activeDuos.map(({ duo, category }) => <article className="brief-verified-duo-row"
          key={`${side}:${category}:${duo.champion_a.champion_key}:${duo.champion_b.champion_key}`}>
          <div className="brief-verified-duo-champions">
            <ChampionPortrait name={duo.champion_a.champion_name} championKey={duo.champion_a.champion_key} className="brief-verified-duo-portrait" />
            <span>{duo.champion_a.champion_name} + {duo.champion_b.champion_name}</span>
            <ChampionPortrait name={duo.champion_b.champion_name} championKey={duo.champion_b.champion_key} className="brief-verified-duo-portrait" />
          </div>
          <small>{category} · {duo.wins}–{duo.games - duo.wins} · {duo.games}g</small>
        </article>) : <p className="brief-empty">No verified pair is active in this lineup.</p>}
      </section>
    })}</div> : <p className="brief-empty brief-no-active-synergies">No active verified kit synergy pairs in this lineup.</p>}
  </section>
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
  firstSelection,
  profiles,
  yearSlice,
  slice3,
  picks,
  priorNotes,
  note,
  onNotesChange,
  onCommitWinner,
  onContinueToSeries,
}: BriefViewProps) {
  const savedSelection = firstSelection ?? { holder: currentWinner ? otherSide(currentWinner) : '', choiceType: '', holderChoice: '', opponentChoice: '' }
  const [winner, setWinner] = useState<Side | ''>(currentWinner ?? '')
  const [holder, setHolder] = useState<Side | ''>(savedSelection.holder)
  const [choiceType, setChoiceType] = useState<'side' | 'order' | ''>(savedSelection.choiceType)
  const [holderChoice, setHolderChoice] = useState<Side | 'First' | 'Second' | ''>(savedSelection.holderChoice)
  const [opponentChoice, setOpponentChoice] = useState<Side | 'First' | 'Second' | ''>(savedSelection.opponentChoice)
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
  const isCompleteDraft = picks.length === 10
  const bluePicks = picks.filter((pick) => pick.side === 'Blue')
  const redPicks = picks.filter((pick) => pick.side === 'Red')
  const blueDamage = damageCounts(bluePicks)
  const redDamage = damageCounts(redPicks)
  const winnerIdentity = winner === 'Blue' ? blueTeamIdentity : winner === 'Red' ? redTeamIdentity : ''
  const projectedWins = winnerIdentity ? (seriesWinsBefore[winnerIdentity] ?? 0) + 1 : 0
  const clinched = Boolean(winner && projectedWins >= winsNeeded)
  const opposingIdentity = winner === 'Blue' ? redTeamIdentity : blueTeamIdentity
  const opposingWins = seriesWinsBefore[opposingIdentity] ?? 0
  const opponent = holder ? otherSide(holder) : ''

  async function copyBrief() {
    const blueTypes = damageSummary(blueDamage.counts)
    const redTypes = damageSummary(redDamage.counts)
    const summary = [
      `G${game} · ${blueTeam?.name ?? 'Blue'} vs ${redTeam?.name ?? 'Red'}`,
      `Picks: Blue ${bluePicks.map((pick) => pick.championName).join(', ') || '—'}; Red ${redPicks.map((pick) => pick.championName).join(', ') || '—'}`,
      `Composition: Blue ${blueTypes}; Red ${redTypes}`,
      `Balance: ${caption}`,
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

  function continueToSeries() {
    onNotesChange(note)
    commitSelectedWinner(winner, onCommitWinner)
    onContinueToSeries({ holder, choiceType, holderChoice, opponentChoice })
  }

  const blueName = blueTeam?.name ?? 'Blue'
  const redName = redTeam?.name ?? 'Red'

  return (
    <div className="brief-view">
      <header className="brief-summary-header">
        <div className="brief-summary-copy"><span className="brief-eyebrow">POST-DRAFT · G{game} / {formatName(format)}</span><h2>60-Second Game Recap</h2></div>
        <div className="brief-matchup">
          <span className="brief-team-name is-blue">{blueName}</span>
          <strong>VS</strong>
          <span className="brief-team-name is-red">{redName}</span>
        </div>
        <button type="button" className="brief-copy-button" onClick={() => void copyBrief()}>{copied ? 'Copied' : 'Copy Brief'}</button>
      </header>

      <section className="brief-lineups" aria-label="Picked lineups">
        <BriefLineup side="Blue" name={blueName} isMyTeam={blueTeam?.id === myTeamId} picks={bluePicks} />
        <strong className="brief-lineup-vs">VS</strong>
        <BriefLineup side="Red" name={redName} isMyTeam={redTeam?.id === myTeamId} picks={redPicks} />
      </section>

      <div className="brief-activity-row" aria-label="Draft activity and verified synergies">
        <JunglerHeatmap blueTeamId={blueTeam?.id ?? blueTeamIdentity} redTeamId={redTeam?.id ?? redTeamIdentity}
          myTeamId={myTeamId} blueTeamName={blueName} redTeamName={redName} yearSlice={yearSlice} picks={picks} />
        <div className="brief-activity-side">
          <ActiveVerifiedKitSynergies blueTeam={blueTeam} redTeam={redTeam} blueTeamIdentity={blueTeamIdentity}
            redTeamIdentity={redTeamIdentity} bluePicks={bluePicks} redPicks={redPicks} slice3={slice3} />
          <section className="brief-card brief-notes-card" aria-label="Series notes and copy brief">
            <div className="brief-card-heading"><h3>Series Notes</h3></div>
            {priorNotes.length > 0 && <div className="brief-prior-notes">{priorNotes.map(({ game: notedGame, note: priorNote }) => <p key={notedGame}><strong>Game {notedGame}:</strong> “{priorNote}”</p>)}</div>}
            <label className="brief-note-label"><span>Game {game} notes:</span><textarea rows={2} value={note} onChange={(event) => { onNotesChange(event.target.value); setSavedNote(false) }}
              placeholder="Plan, bad-case contingency, or next-game adaptation..." /></label>
            <div className="brief-note-footer">
              {copyError ? <p className="brief-copy-error" role="status">{copyError}</p> : <span className="brief-note-hint">{savedNote ? 'Saved for this game.' : 'Updates apply to this brief.'}</span>}
              <button type="button" className="brief-note-save" onClick={() => { onNotesChange(note); setSavedNote(true); window.setTimeout(() => setSavedNote(false), 1600) }}>
                {savedNote ? 'Saved' : 'Save Note'}
              </button>
            </div>
          </section>
        </div>
      </div>

      <section className="brief-card brief-balance-card" aria-label={isCompleteDraft ? 'Final team balance' : 'Current balance (incomplete draft)'}>
        <div className="brief-card-heading"><div className="infotip-heading"><h3>{isCompleteDraft ? 'Final 0–15m / 15m+ Balance' : 'Current balance (incomplete draft)'}</h3>
          <InfoTip metric="Shift" lines={[
            'Shows how modeled champion-role contributions shift the early and late balance readouts for the selected lineup.',
          ]} details={[
            'The contribution estimates use signed Ridge coefficients fitted to historical team outcomes after accounting for the 15-minute game state. They are descriptive estimates, not causal champion effects or a win-probability forecast.',
            'Only picks with a role and a finite coefficient are listed; the rows show the largest absolute contributions for each balance axis.',
          ]} /></div>
          <span>{isCompleteDraft ? '' : `In progress (${picks.length}/10 picks) · `}{yearSlice === 'y2026' ? '2026 ONLY' : 'ALL (25–26)'}</span></div>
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
        <div className="brief-card-heading"><div><div className="infotip-heading"><h3>Champion Composition</h3><InfoTip metric="Champion Composition" lines={[
          'Shows what enemies build against: Armor, magic resistance, mixed damage, or tank and utility picks.',
        ]} details={[
          'Four buckets: AD | AP | Hybrid | Tank / Utility.',
          'Hybrid covers mixed-damage carries: Jax, Kai’Sa, Kog’Maw and Varus.',
          'Tank / Utility picks do not drive Armor or magic resistance itemization.',
        ]} /></div><p className="ui-explanation coaching-caption">Groups drafted champs by the resistance enemies actually build (Armor, MR, mixed, or tank/utility).</p></div></div>
        <DamageTeam label="Blue" name={blueName} damage={blueDamage} picks={bluePicks} />
        <DamageTeam label="Red" name={redName} damage={redDamage} picks={redPicks} />
      </section>

      <section className="brief-card brief-handoff-card" aria-label="Winner and first selection handoff">
        <div className="brief-card-heading"><h3>Winner + 2026 First Selection</h3></div>
        <p className="brief-lock-explanation ui-explanation">Second Pick can grow more valuable later in a Bo5 as Fearless locks away top blind picks.</p>
        <div className="brief-handoff-steps">
          <div className="brief-handoff-result">
            <strong>Step 1 · Record result</strong>
            <div className="brief-winner-buttons" role="group" aria-label={`Winner of game ${game}`}>
              <button type="button" className={winner === 'Blue' ? 'is-selected team-blue' : ''} aria-pressed={winner === 'Blue'} onClick={() => chooseWinner('Blue')}>{blueName} Won G{game}</button>
              <button type="button" className={winner === 'Red' ? 'is-selected team-red' : ''} aria-pressed={winner === 'Red'} onClick={() => chooseWinner('Red')}>{redName} Won G{game}</button>
            </div>
          </div>
          {clinched ? <div className="brief-clinch-message" role="status"><strong>Series clinched · {winner === 'Blue' ? blueName : redName} wins {formatName(format)} {projectedWins}–{opposingWins}.</strong></div>
            : <div className="brief-handoff-step"><strong>Step 2 · First Selection holder</strong><span>Defaulted to the game loser; change if the series rule or organizer requires it.</span>
              <div role="group" aria-label="First Selection holder">{(['Blue', 'Red'] as const).map((side) => <button type="button" key={side} aria-pressed={holder === side}
                className={holder === side ? `is-selected team-${side.toLowerCase()}` : ''} onClick={() => { setHolder(side); setChoiceType(''); setHolderChoice(''); setOpponentChoice('') }}>
                {side}{winner && side !== winner ? ' · Loser default' : ''}</button>)}</div>
            </div>}
        </div>
        {!clinched && <>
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
          </>}
      </section>
      <footer className="prep-footer brief-continue-footer">
        <div className="prep-continue-group">
          <button type="button" onClick={continueToSeries}>Continue to Series Tradeoffs →</button>
        </div>
      </footer>
    </div>
  )
}

function formatName(format: 1 | 3 | 5) {
  return `Bo${format}`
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
    <div className="brief-lineup-side-heading"><strong>{sideTeamLabel(side, name)}</strong>{isMyTeam && <b>MY TEAM</b>}</div>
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
  const [bubblePosition, setBubblePosition] = useState<{ left: number; top: number; width: number; placement: 'above' | 'below' }>(
    { left: 12, top: 100, width: 260, placement: 'above' },
  )
  const total = Object.values(damage.counts).reduce((sum, count) => sum + count, 0) || 1

  function showBubble(type: DamageType, target: HTMLButtonElement) {
    const bounds = target.getBoundingClientRect()
    const width = Math.min(260, Math.max(1, window.innerWidth - 24))
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, bounds.left + bounds.width / 2 - width / 2))
    const bubbleHeight = Math.min(window.innerHeight - 24, 92 + Math.ceil(picks.filter((pick) => damageTypeForChampion(pick.championKey) === type).length / 4) * 56)
    const above = bounds.top - 8 >= bubbleHeight + 12
    const top = above
      ? Math.max(bubbleHeight + 12, Math.min(window.innerHeight - 12, bounds.top - 8))
      : Math.max(12, Math.min(window.innerHeight - bubbleHeight - 12, bounds.bottom + 8))
    setBubblePosition({ left, top, width, placement: above ? 'above' : 'below' })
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
    {activeType && createPortal(<div id={`${label.toLowerCase()}-damage-${damageTypeSlug(activeType)}-tip`} className="brief-damage-bubble" role="tooltip"
      style={{ left: bubblePosition.left, top: bubblePosition.top, width: bubblePosition.width, transform: bubblePosition.placement === 'above' ? 'translateY(-100%)' : 'none' }}>
      <strong>{damageTypeLabels[activeType]}</strong>
      {picks.filter((pick) => damageTypeForChampion(pick.championKey) === activeType).map((pick) => <span key={pick.championKey}>
        <ChampionPortrait name={pick.championName} championKey={pick.championKey} className="brief-damage-portrait" />
        <b>{pick.championName}</b>
      </span>)}
    </div>, document.body)}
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