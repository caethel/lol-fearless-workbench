import InfoTip from './InfoTip'
import type { Champion, Role, Side, Team, YearSlice } from '../lib/sliceData'
import {
  BALANCE_MIN_GAMES,
  getBalanceCoefficient,
  getFightLeagueAverage,
  getTeamFightProfile,
  type FightBucket,
  type FightBucketName,
  type TeamProfiles,
} from '../lib/teamProfiles'

type FightTendencyPanelProps = {
  profiles: TeamProfiles | null
  yearSlice: YearSlice
  teams: { side: Side; team?: Team }[]
}

export type FightTagAxis = 'early_late' | 'when_behind' | 'when_ahead'

type FightTagTone = 'red' | 'blue' | 'green' | 'amber' | 'neutral'

export type FightTagPresentation = {
  label: string
  description: string
  tone: FightTagTone
}

// eslint-disable-next-line react-refresh/only-export-components
export function getFightTagPresentation(
  tag: string | null | undefined,
  axis: FightTagAxis,
  insufficientSample = false,
): FightTagPresentation {
  if (insufficientSample) {
    return { label: 'Insufficient exposure', description: 'Below sample floor', tone: 'neutral' }
  }

  const label = tag?.trim() ?? ''
  const normalized = label.toLowerCase()
  if (!normalized) return { label: '—', description: 'No tag available', tone: 'neutral' }

  if (axis === 'early_late') {
    if (normalized.includes('early fighter')) return { label: 'Early Fighter', description: 'Active pre-15', tone: 'red' }
    if (normalized.includes('balanced pace')) return { label: 'Balanced Pace', description: 'Avg both phases', tone: 'blue' }
    if (normalized.includes('late fighter')) return { label: 'Late Fighter', description: 'Active post-15', tone: 'green' }
  }

  if (axis === 'when_behind') {
    if (normalized.includes('selective') && normalized.includes('flipper')) {
      return { label: 'Selective Flipper', description: 'Rare fights, wins them', tone: 'amber' }
    }
    if (normalized.includes('disciplined') || normalized.includes('staller')) {
      return { label: 'Disciplined Staller', description: 'Avoids fights behind', tone: 'green' }
    }
    if (normalized.includes('desperation') || normalized.includes('flipper')) {
      return { label: 'Desperation Flipper', description: 'Forces fights, loses them', tone: 'red' }
    }
  }

  if (axis === 'when_ahead') {
    if (normalized.includes('clean closer')) return { label: 'Clean Closer', description: 'Presses lead cleanly', tone: 'green' }
    if (['thrower', 'over-forcer', 'throw-prone'].some((term) => normalized.includes(term))) {
      return { label: 'Thrower', description: 'Over-forces, drops fights', tone: 'red' }
    }
  }

  const description = normalized.startsWith('less active')
    ? 'Below league avg'
    : normalized.startsWith('more active')
      ? 'Above league avg'
      : normalized.startsWith('near league average') || normalized === 'near league avg'
        ? 'Near league avg'
        : normalized === '<20m exposure' || normalized === 'insufficient exposure'
          ? 'Insufficient sample'
          : 'Observed tendency'
  return { label, description, tone: 'neutral' }
}

function fightRateText(bucket: FightBucket | undefined, leagueRate: number | undefined) {
  if (bucket?.insufficient_sample) return '<20m exposure'
  if (typeof bucket?.rate_per_10m !== 'number') return 'No sample'
  return `${bucket.rate_per_10m.toFixed(2)}/10m · avg ${typeof leagueRate === 'number' ? leagueRate.toFixed(2) : '—'}`
}

function FightTendencyCard({
  side,
  team,
  profile,
  leagueAverage,
  yearSlice,
}: {
  side: Side
  team?: Team
  profile: ReturnType<typeof getTeamFightProfile>
  leagueAverage: ReturnType<typeof getFightLeagueAverage>
  yearSlice: YearSlice
}) {
  if (!team) {
    return (
      <article className={`passb-fight-team team-${side.toLowerCase()}`}>
        <header><span>{side.toUpperCase()}</span><strong>Select a team</strong></header>
        <p>Choose a team to see its fight profile.</p>
      </article>
    )
  }
  if (!profile) {
    return (
      <article className={`passb-fight-team team-${side.toLowerCase()}`}>
        <header><span>{side.toUpperCase()}</span><strong>{team.name}</strong></header>
        <p>Fight profile unavailable for {yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'}.</p>
      </article>
    )
  }

  const buckets = profile.buckets ?? {}
  const earlyLateSample = buckets.pre15?.insufficient_sample || buckets.post15?.insufficient_sample
  const scope = yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'
  const metrics: { label: string; key: FightBucketName; axis: FightTagAxis; tag?: string | null; killShare?: boolean }[] = [
    { label: 'Pre-15', key: 'pre15', axis: 'early_late', tag: profile.tags?.early_late },
    { label: 'Post-15', key: 'post15', axis: 'early_late', tag: profile.tags?.early_late },
    { label: 'Behind (< −1,000g)', key: 'behind', axis: 'when_behind', tag: profile.tags?.when_behind, killShare: true },
    { label: 'Ahead (> +1,000g)', key: 'ahead', axis: 'when_ahead', tag: profile.tags?.when_ahead, killShare: true },
  ]

  return (
    <article className={`passb-fight-team team-${side.toLowerCase()}`}>
      <header>
        <span>{side.toUpperCase()}</span>
        <strong>{team.name}</strong>
        <small>{scope} · {profile.games ?? '—'} games</small>
      </header>
      <div className="passb-fight-metrics">
        {metrics.map((metric, index) => {
          const bucket = buckets[metric.key]
          const leagueRate = leagueAverage?.[metric.key]?.rate_per_10m
          const insufficientSample = index < 2 ? Boolean(earlyLateSample) : Boolean(bucket?.insufficient_sample)
          const presentation = getFightTagPresentation(metric.tag, metric.axis, insufficientSample)
          const killShare = bucket?.kill_share_pct
          return (
            <div className="passb-fight-metric" key={metric.key}>
              <div className="passb-fight-metric-heading">
                <span className="passb-fight-metric-label">{metric.label}</span>
                <span className={`passb-fight-pill is-${presentation.tone}`} title={presentation.description}>
                  {presentation.label}
                </span>
              </div>
              <strong>{fightRateText(bucket, leagueRate)}</strong>
              <small className="passb-fight-metric-detail">
                <span>{presentation.description}</span>
                {metric.killShare && typeof killShare === 'number' && !bucket?.insufficient_sample
                  ? <span>Kill share {killShare.toFixed(1)}%</span>
                  : null}
              </small>
            </div>
          )
        })}
      </div>
    </article>
  )
}

export function FightTendencyPanel({ profiles, yearSlice, teams }: FightTendencyPanelProps) {
  const leagueAverage = getFightLeagueAverage(profiles, yearSlice)
  return (
    <section className="passb-fight-panel" aria-labelledby="passb-fight-title">
      <header className="passb-panel-heading">
        <div>
          <span className="eyebrow">TEAM PACE · {yearSlice === 'y2026' ? '2026 ONLY' : 'ALL (25–26)'}</span>
          <div className="infotip-heading">
            <h2 id="passb-fight-title">Fight Tendency</h2>
            <InfoTip
              metric="Fight Tendency method"
              lines={[
                'Kills within a 15-second rolling/chained window count as one fight for each team.',
                'Rates are normalized by minutes exposed; cells below the 20-minute floor are shown as <20m exposure.',
                'League-wide Behind and Ahead fight rates are symmetric by construction: they use the same total fight count and exposure.',
                'Tags describe the selected slice relative to its league baseline; they are not isolated measures of roster skill.',
              ]}
            />
          </div>
        </div>
        <span className="passb-sample-scope">{yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'}</span>
      </header>
      <div className="passb-fight-team-grid">
        {teams.map(({ side, team }) => (
          <FightTendencyCard
            key={side}
            side={side}
            team={team}
            profile={getTeamFightProfile(profiles, yearSlice, team?.id ?? '')}
            leagueAverage={leagueAverage}
            yearSlice={yearSlice}
          />
        ))}
      </div>
      {!profiles && <p className="passb-empty-note">Team profile data is unavailable; the workbench remains usable.</p>}
    </section>
  )
}

type PickSlot = { champion: string; role?: Role }
type BalanceHover = { champion: Champion; role?: Role; side: Side } | null

type TeamBalanceProps = {
  blueTeam?: Team
  redTeam?: Team
  bluePicks: PickSlot[]
  redPicks: PickSlot[]
  hover: BalanceHover
  profiles: TeamProfiles | null
  yearSlice: YearSlice
}

function sumModeledSlots(slots: PickSlot[], profiles: TeamProfiles | null, yearSlice: YearSlice) {
  return slots.reduce((sum, slot) => {
    const coefficient = getBalanceCoefficient(profiles, yearSlice, slot.champion, slot.role)
    return coefficient
      ? { early: sum.early + (coefficient.early_pp ?? 0), late: sum.late + (coefficient.late_pp ?? 0), modeled: sum.modeled + 1 }
      : sum
  }, { early: 0, late: 0, modeled: 0 })
}

function signedPp(value: number) {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${Math.abs(value).toFixed(1)} pp`
}

function balancePosition(value: number) {
  return Math.max(0, Math.min(100, 50 + (value / 40) * 100))
}

function BalanceBar({ label, value, ghostValue, showGhost }: {
  label: string
  value: number
  ghostValue: number
  showGhost: boolean
}) {
  const currentPosition = balancePosition(value)
  const ghostPosition = balancePosition(ghostValue)
  const fillLeft = Math.min(50, currentPosition)
  const fillWidth = Math.abs(currentPosition - 50)
  return (
    <div className="passb-balance-row">
      <strong className="passb-balance-label">{label}</strong>
      <div className="passb-balance-track" aria-label={`${label}: ${signedPp(value)}`}>
        <span
          className={`passb-balance-fill ${value < 0 ? 'is-red' : 'is-blue'}`}
          style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
        />
        <span className="passb-balance-zero" />
        <span className="passb-balance-marker" style={{ left: `${currentPosition}%` }} />
        {showGhost && <span className="passb-balance-ghost" style={{ left: `${ghostPosition}%` }} />}
      </div>
      <b className={`passb-balance-value ${value < 0 ? 'is-red' : 'is-blue'}`}>{signedPp(value)}</b>
    </div>
  )
}

function logisticSummary(profiles: TeamProfiles | null, year: '2025' | '2026') {
  const metrics = profiles?.meta?.logistic?.[year]
  if (!metrics) return `${year} logistic metrics unavailable.`
  const auroc = typeof metrics.auroc === 'number' ? metrics.auroc.toFixed(3) : '—'
  const brier = typeof metrics.brier === 'number' ? metrics.brier.toFixed(3) : '—'
  const games = typeof metrics.games_used === 'number' ? metrics.games_used.toLocaleString('en-US') : '—'
  return `${year} logistic: AUROC ${auroc} · Brier ${brier} · ${games} games_used.`
}

export function LiveTeamBalance({
  blueTeam,
  redTeam,
  bluePicks,
  redPicks,
  hover,
  profiles,
  yearSlice,
}: TeamBalanceProps) {
  const blue = sumModeledSlots(bluePicks, profiles, yearSlice)
  const red = sumModeledSlots(redPicks, profiles, yearSlice)
  const earlyValue = blue.early - red.early
  const lateValue = blue.late - red.late
  const hoveredCoefficient = hover
    ? getBalanceCoefficient(profiles, yearSlice, hover.champion.name, hover.role)
    : undefined
  const hoverSign = hover?.side === 'Red' ? -1 : 1
  const earlyGhost = earlyValue + (hoveredCoefficient ? hoverSign * (hoveredCoefficient.early_pp ?? 0) : 0)
  const lateGhost = lateValue + (hoveredCoefficient ? hoverSign * (hoveredCoefficient.late_pp ?? 0) : 0)
  const metadata = profiles?.meta
  const modelGames = profiles?.[yearSlice]?.live_team_balance?.games_used
  const featureList = metadata?.logistic_model?.features ?? metadata?.features_at_15m ?? []
  const infoLines = [
    `Ridge alpha: ${metadata?.ridge?.alpha ?? 'unavailable'}; ${yearSlice === 'y2026' ? '2026' : 'all-slice'} coefficient fit games_used: ${modelGames ?? metadata?.ridge?.games_used ?? 'unavailable'}.`,
    logisticSummary(profiles, '2025'),
    logisticSummary(profiles, '2026'),
    `Features used at 15:00: ${featureList.length ? featureList.join(', ') : 'unavailable'}.`,
    'xp_diff and baron_active were excluded at 15:00 because they were unavailable in the inspected snapshots.',
    `Only role coefficients with at least ${BALANCE_MIN_GAMES} games are modeled; missing or lower-sample slots contribute 0.0 pp.`,
    'These bars are additive baseline tendencies, not team-skill ratings or matchup win probabilities; synergies and comp shape are excluded.',
    'Track markers are visually capped at ±20 pp; the numeric readouts show the exact uncapped sums.',
  ]

  return (
    <section className="passb-balance-panel" aria-labelledby="passb-balance-title">
      <header className="passb-panel-heading">
        <div>
          <span className="eyebrow">BLUE − RED · {yearSlice === 'y2026' ? '2026 ONLY' : 'ALL (25–26)'}</span>
          <div className="infotip-heading">
            <h2 id="passb-balance-title">Live Team Balance</h2>
            <InfoTip metric="Additive Live Team Balance" lines={infoLines} />
          </div>
        </div>
        <span className="passb-balance-teams">
          <span className="is-blue">BLUE · {blueTeam?.name ?? '—'}</span>
          <span className="is-red">RED · {redTeam?.name ?? '—'}</span>
        </span>
      </header>
      <div className="passb-balance-slot-counts">
        Blue {blue.modeled}/5 slots modeled · Red {red.modeled}/5 slots modeled
      </div>
      <div className="passb-balance-rows">
        <BalanceBar label="0–15m Early Lead Built" value={earlyValue} ghostValue={earlyGhost} showGhost={Boolean(hover)} />
        <BalanceBar label="15m+ Late Conversion" value={lateValue} ghostValue={lateGhost} showGhost={Boolean(hover)} />
      </div>
      <div className="passb-balance-axis" aria-hidden="true">
        <span>RED EDGE</span><strong>0.0 pp</strong><span>BLUE EDGE</span>
      </div>
      {hover && (
        <p className="passb-balance-hover" aria-live="polite">
          If you pick {hover.champion.name} ({hover.role ?? 'unknown role'}): Δ early {signedPp(earlyGhost - earlyValue)} · Δ late {signedPp(lateGhost - lateValue)}
          {!hoveredCoefficient && <small> · no coefficient or below {BALANCE_MIN_GAMES} games; preview contributes 0.0 pp</small>}
        </p>
      )}
    </section>
  )
}