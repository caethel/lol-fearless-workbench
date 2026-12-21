import { memo, useMemo } from 'react'
import InfoTip from './InfoTip'
import type { Champion, Role, Side, Team, YearSlice } from '../lib/sliceData'
import { liveBalanceReadout, type BalancePickSlot } from '../lib/liveBalance'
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

export const FightTendencyPanel = memo(function FightTendencyPanel({ profiles, yearSlice, teams }: FightTendencyPanelProps) {
  const leagueAverage = useMemo(() => getFightLeagueAverage(profiles, yearSlice), [profiles, yearSlice])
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
})

type BalanceHover = { champion: Champion; role?: Role; side: Side } | null

type TeamBalanceProps = {
  blueTeam?: Team
  redTeam?: Team
  bluePicks: BalancePickSlot[]
  redPicks: BalancePickSlot[]
  hover: BalanceHover
  profiles: TeamProfiles | null
  yearSlice: YearSlice
}

// eslint-disable-next-line react-refresh/only-export-components
export function formatDirectionalPp(value: number) {
  const magnitude = Math.abs(value).toFixed(1)
  if (magnitude === '0.0') return '0.0 pp'
  return value > 0 ? `← ${magnitude} pp` : `${magnitude} pp →`
}

// eslint-disable-next-line react-refresh/only-export-components
export function formatBalanceCaption(early: number, late: number) {
  if (early === 0 && late === 0) return 'Balanced profile · baseline tendencies'
  if (early !== 0 && late !== 0 && Math.sign(early) !== Math.sign(late)) {
    const earlySide = early > 0 ? 'Blue' : 'Red'
    const lateSide = late > 0 ? 'Blue' : 'Red'
    return `Split profile: ${earlySide} skews 0–15m (${Math.abs(early).toFixed(1)} pp) · ${lateSide} skews 15m+ (${Math.abs(late).toFixed(1)} pp)`
  }
  const side = early + late > 0 ? 'Blue' : 'Red'
  return `Both phases lean ${side} (${Math.abs(early).toFixed(1)} / ${Math.abs(late).toFixed(1)} pp · baseline tendencies)`
}

function balanceTone(value: number) {
  return value > 0 ? 'is-blue' : value < 0 ? 'is-red' : 'is-neutral'
}

function balancePosition(value: number) {
  return Math.max(0, Math.min(100, 50 - (value / 40) * 100))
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
  const ghostLeft = Math.min(50, ghostPosition)
  const ghostWidth = Math.abs(ghostPosition - 50)
  const baselineLabel = formatDirectionalPp(value)
  const previewLabel = formatDirectionalPp(ghostValue)
  return (
    <div className="passb-balance-row" aria-label={showGhost
      ? `${label}: baseline ${baselineLabel}; preview ${previewLabel}`
      : `${label}: ${baselineLabel}`}>
      <strong className="passb-balance-label">{label}</strong>
      <div className="passb-balance-track" aria-label={`${label}: baseline ${baselineLabel}; preview ${previewLabel}`}>
        <span
          className={`passb-balance-fill ${balanceTone(value)}`}
          style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
        />
        {showGhost && <span className={`passb-balance-ghost-fill ${balanceTone(ghostValue)}`}
          style={{ left: `${ghostLeft}%`, width: `${ghostWidth}%` }} />}
        <span className="passb-balance-zero" />
        <span className="passb-balance-marker" style={{ left: `${currentPosition}%` }} />
        {showGhost && <span className="passb-balance-ghost" style={{ left: `${ghostPosition}%` }} />}
      </div>
      <b className={`passb-balance-value ${balanceTone(value)}`}
        title={showGhost ? `Baseline ${baselineLabel}; hover preview ${previewLabel}` : baselineLabel}>
        {showGhost ? `Base ${baselineLabel.replace(' pp', '')}` : baselineLabel}
      </b>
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
  const balance = useMemo(() => liveBalanceReadout(bluePicks, redPicks, profiles, yearSlice),
    [bluePicks, profiles, redPicks, yearSlice])
  const earlyValue = balance.early
  const lateValue = balance.late
  const hoveredCoefficient = useMemo(() => hover
    ? getBalanceCoefficient(profiles, yearSlice, hover.champion.name, hover.role)
    : undefined, [hover, profiles, yearSlice])
  const hoverSign = hover?.side === 'Red' ? -1 : 1
  const earlyGhost = earlyValue + (hoveredCoefficient ? hoverSign * (hoveredCoefficient.early_pp ?? 0) : 0)
  const lateGhost = lateValue + (hoveredCoefficient ? hoverSign * (hoveredCoefficient.late_pp ?? 0) : 0)
  const balanceCaption = hover
    ? `If you pick ${hover.champion.name} (${hover.role ?? 'unknown role'}): Δ early ${formatDirectionalPp(earlyGhost - earlyValue)} · Δ late ${formatDirectionalPp(lateGhost - lateValue)}${!hoveredCoefficient ? ` · no coefficient or below ${BALANCE_MIN_GAMES} games; preview contributes 0.0 pp` : ''}`
    : formatBalanceCaption(earlyValue, lateValue)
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
          <span className="eyebrow">{blueTeam?.name ?? 'Blue'} vs. {redTeam?.name ?? 'Red'} · {yearSlice === 'y2026' ? '2026 ONLY' : 'ALL (25–26)'}</span>
          <div className="infotip-heading">
            <h2 id="passb-balance-title">Live Team Balance</h2>
            <InfoTip metric="Additive Live Team Balance" lines={infoLines} />
          </div>
        </div>
      </header>
      <div className="passb-balance-slot-counts">
        Blue {balance.blueModeled}/5 slots modeled · Red {balance.redModeled}/5 slots modeled
      </div>
      <div className="passb-balance-axis-row" aria-hidden="true">
        <span />
        <div className="passb-balance-axis">
          <span>← {blueTeam?.name ?? 'Blue Team'}</span><strong>0</strong><span>{redTeam?.name ?? 'Red Team'} →</span>
        </div>
        <span />
      </div>
      <div className="passb-balance-rows">
        <BalanceBar label="0–15m Early Lead Built" value={earlyValue} ghostValue={earlyGhost} showGhost={Boolean(hover)} />
        <BalanceBar label="15m+ Late Conversion" value={lateValue} ghostValue={lateGhost} showGhost={Boolean(hover)} />
      </div>
      <p className="passb-balance-caption" aria-live="polite">{balanceCaption}</p>
    </section>
  )
}