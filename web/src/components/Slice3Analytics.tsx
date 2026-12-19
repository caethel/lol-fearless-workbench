import { useMemo, useState } from 'react'
import ChampionPortrait from './ChampionPortrait'
import InfoTip from './InfoTip'
import type {
  Role,
  Slice3Blindability,
  Slice3Data,
  Slice3ResponsePattern,
  Slice3YearSlice,
  YearSlice,
} from '../lib/sliceData'

export type Slice3PickChoice = {
  championKey: string
  championName: string
  side: 'Blue' | 'Red'
  rotation: string
  label: string
}

type Slice3AnalyticsProps = {
  data: Slice3Data | null
  yearSlice: YearSlice
  currentPicks: Slice3PickChoice[]
  lockedChampions: Record<string, number>
  bannedChampionKeys: Set<string>
}

const chart = { width: 640, height: 400, left: 58, right: 18, top: 32, bottom: 70 }
const chartWidth = chart.width - chart.left - chart.right
const chartHeight = chart.height - chart.top - chart.bottom
const roleOptions: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const labelOffsets = [0, -11, 11, -22, 22]

function pct(value: number) {
  return `${(value * 100).toFixed(1)}%`
}

function signedPct(value: number) {
  return `${value > 0 ? '+' : ''}${pct(value)}`
}

function median(values: number[]) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function pointId(point: Slice3Blindability) {
  return `${point.champion_key}:${point.role}`
}

function responseId(championKey: string, rotation: string) {
  return `${championKey}:${rotation}`
}

function getPointCoordinate(point: Slice3Blindability, maxDownside: number, deltaLimit: number) {
  const downsideRange = maxDownside || 1
  const x = chart.left + (1 - point.downside / downsideRange) * chartWidth
  const y = chart.top + ((deltaLimit - point.delta_eb) / (deltaLimit * 2)) * chartHeight
  return { x, y }
}

function getLabelLayouts(points: Slice3Blindability[], labelIds: string[], maxDownside: number,
                        deltaLimit: number, maxGames: number) {
  const placed: { left: number; top: number; right: number; bottom: number }[] = []
  const layouts = new Map<string, { x: number; y: number; anchor: 'start' | 'middle' | 'end' }>()
  const coordinates = new Map(points.map((point) => [pointId(point), {
    ...getPointCoordinate(point, maxDownside, deltaLimit),
    radius: (12 + Math.sqrt(point.games / maxGames) * 14) / 2,
  }]))

  labelIds.forEach((id, rank) => {
    const point = points.find((candidate) => pointId(candidate) === id)
    const coordinate = coordinates.get(id)
    if (!point || !coordinate) return
    const width = Math.max(22, point.champion_name.length * 4.8)
    const candidates = [
      { x: coordinate.x + coordinate.radius + 6, anchor: 'start' as const, y: coordinate.y + 3 },
      { x: coordinate.x - coordinate.radius - 6, anchor: 'end' as const, y: coordinate.y + 3 },
      { x: coordinate.x, anchor: 'middle' as const, y: coordinate.y - coordinate.radius - 6 },
      { x: coordinate.x, anchor: 'middle' as const, y: coordinate.y + coordinate.radius + 12 },
      { x: coordinate.x + coordinate.radius + 6, anchor: 'start' as const, y: coordinate.y - coordinate.radius - 3 },
      { x: coordinate.x - coordinate.radius - 6, anchor: 'end' as const, y: coordinate.y - coordinate.radius - 3 },
      { x: coordinate.x + coordinate.radius + 6, anchor: 'start' as const, y: coordinate.y + coordinate.radius + 10 },
      { x: coordinate.x - coordinate.radius - 6, anchor: 'end' as const, y: coordinate.y + coordinate.radius + 10 },
    ]
    let chosen: typeof candidates[number] | undefined
    let chosenBounds: typeof placed[number] | undefined

    for (const candidate of candidates) {
      for (const offset of labelOffsets) {
        const y = candidate.y + offset
        const left = candidate.anchor === 'start' ? candidate.x : candidate.anchor === 'end' ? candidate.x - width : candidate.x - width / 2
        const bounds = { left, top: y - 9, right: left + width, bottom: y + 3 }
        const withinPlot = bounds.left >= chart.left + 2 && bounds.right <= chart.left + chartWidth - 2
          && bounds.top >= chart.top + 2 && bounds.bottom <= chart.top + chartHeight - 2
        const clearOfPoints = points.every((other) => {
          if (pointId(other) === id) return true
          const otherCoordinate = coordinates.get(pointId(other))
          if (!otherCoordinate) return true
          const radius = otherCoordinate.radius + 2
          return bounds.right < otherCoordinate.x - radius || bounds.left > otherCoordinate.x + radius
            || bounds.bottom < otherCoordinate.y - radius || bounds.top > otherCoordinate.y + radius
        })
        const clearOfLabels = placed.every((other) => bounds.right + 2 < other.left || bounds.left > other.right + 2
          || bounds.bottom + 2 < other.top || bounds.top > other.bottom + 2)
        if (withinPlot && clearOfPoints && clearOfLabels) {
          chosen = { ...candidate, y }
          chosenBounds = bounds
          break
        }
      }
      if (chosen) break
    }

    if (!chosen || !chosenBounds) {
      const candidate = candidates[rank % candidates.length]
      chosen = { ...candidate, y: Math.min(chart.top + chartHeight - 4, Math.max(chart.top + 12, candidate.y + labelOffsets[rank % labelOffsets.length])) }
      const left = chosen.anchor === 'start' ? chosen.x : chosen.anchor === 'end' ? chosen.x - width : chosen.x - width / 2
      chosenBounds = { left, top: chosen.y - 9, right: left + width, bottom: chosen.y + 3 }
    }
    layouts.set(id, { x: chosen.x, y: chosen.y, anchor: chosen.anchor })
    placed.push(chosenBounds)
  })

  return layouts
}

function BlindabilityScatter({
  data,
  yearSlice,
  hyperparameters,
  downsideMethod,
  lockedChampions,
  bannedChampionKeys,
}: {
  data: Slice3YearSlice | null
  yearSlice: YearSlice
  hyperparameters: Slice3Data['meta']['hyperparameters'] | undefined
  downsideMethod?: string
  lockedChampions: Record<string, number>
  bannedChampionKeys: Set<string>
}) {
  const [selectedId, setSelectedId] = useState('')
  const [hoveredId, setHoveredId] = useState('')
  const [selectedRole, setSelectedRole] = useState<Role>('MID')
  const [showLowSample, setShowLowSample] = useState(false)
  const rolePoints = useMemo(() => (data?.blindability ?? [])
    .filter((point) => point.role === selectedRole), [data, selectedRole])
  const minGames = yearSlice === 'all' ? 15 : 5
  const lowSamplePoints = rolePoints.filter((point) => point.games < minGames)
  const points = showLowSample
    ? rolePoints
    : rolePoints.filter((point) => point.games >= minGames)
  const railMinGames = yearSlice === 'all' ? 20 : 8
  const strictRailPicks = rolePoints.filter((point) => point.games >= railMinGames)
  const useScatterRailFallback = strictRailPicks.length < 6
  const railPicks = useScatterRailFallback
    ? rolePoints.filter((point) => point.games >= minGames)
    : strictRailPicks
  const blindablePicks = [...points]
    .sort((a, b) => b.blind - a.blind || b.games - a.games)
  const topBlinds = [...railPicks]
    .sort((a, b) => b.blind - a.blind || b.games - a.games)
    .slice(0, 6)
  const selected = points.find((point) => pointId(point) === hoveredId)
    ?? points.find((point) => pointId(point) === selectedId)
    ?? topBlinds[0]
    ?? points[0]
  const maxDownside = Math.max(0, ...points.map((point) => point.downside))
  const deltaLimit = Math.max(0.02, ...points.map((point) => Math.abs(point.delta_eb))) * 1.12
  const yZero = chart.top + chartHeight / 2
  const medianDownside = median(points.map((point) => point.downside))
  const medianX = chart.left + (1 - medianDownside / (maxDownside || 1)) * chartWidth
  const hiddenCount = showLowSample ? 0 : lowSamplePoints.length
  const maxGames = Math.max(1, ...points.map((point) => point.games))
  const m = hyperparameters?.m ?? 20
  const mPair = hyperparameters?.m_pair ?? 10
  const beta = hyperparameters?.beta ?? 1
  const safetyExplanation = downsideMethod
    ? `Matchup safety compares results with what each champion’s usual strength would suggest. Only worse-than-expected losses count, with popular enemy picks weighted more; observed pairs are pulled toward no extra risk using ${mPair} pseudo-games.`
    : 'This older bundle uses its previous matchup-risk values, without adjusting for the champions’ expected strengths.'
  const labelIds = [...new Set([
    ...blindablePicks.slice(0, 3).map(pointId),
    ...(selected ? [pointId(selected)] : []),
    ...(hoveredId && points.some((point) => pointId(point) === hoveredId) ? [hoveredId] : []),
  ])]
  const labelLayouts = getLabelLayouts(points, labelIds, maxDownside, deltaLimit, maxGames)
  const focusId = hoveredId || selectedId
  const orderedPoints = [...points].sort((a, b) => Number(pointId(a) === focusId) - Number(pointId(b) === focusId))
  const medianSafety = -medianDownside
  const formatSafety = (value: number) => `${value < 0 ? '−' : ''}${pct(Math.abs(value))}`

  return (
    <div className="slice3-blindability">
      <div className="slice3-chart-heading">
        <div>
          <div className="slice3-info-heading">
            <strong>Blindability 2×2</strong>
            <InfoTip
              metric="Blindability 2×2"
              lines={[
                `Vertical win rate vs. average compares this pick with the average for its side, then pulls small samples toward 0% using ${m} prior games.`,
                safetyExplanation,
                `Circle size is games played. Top Blinds ranks win-rate edge minus a counter-risk penalty (current penalty multiplier ${beta}).`,
                `The rail normally requires n ≥ ${railMinGames}; if fewer than 6 picks qualify, it falls back to the scatter minimum of n ≥ ${minGames}.`,
              ]}
            />
          </div>
          <span>{data?.games.toLocaleString('en-US') ?? 0} games · {points.length} shown · {hiddenCount} low-n hidden</span>
        </div>
        <small className="slice3-size-cue">Icon size = games played</small>
        <div className="slice3-chart-controls">
          <div className="slice3-role-pills" role="group" aria-label="Filter blindability by role">
            {roleOptions.map((role) => (
              <button
                className={selectedRole === role ? 'is-selected' : ''}
                key={role}
                type="button"
                aria-pressed={selectedRole === role}
                onClick={() => setSelectedRole(role)}
              >
                {role}
              </button>
            ))}
          </div>
          <button
            className="slice3-low-sample-toggle"
            type="button"
            aria-pressed={showLowSample}
            disabled={!lowSamplePoints.length}
            onClick={() => setShowLowSample((visible) => !visible)}
          >
            {showLowSample ? 'Hide' : 'Show'} low-sample ({lowSamplePoints.length})
          </button>
        </div>
      </div>
      {!data || rolePoints.length === 0 ? (
        <p className="slice3-empty">No blindability picks for {selectedRole} in this year filter.</p>
      ) : points.length === 0 ? (
        <p className="slice3-empty">All {lowSamplePoints.length} {selectedRole} picks are below n={minGames}. Show low-sample to inspect them.</p>
      ) : (
        <>
          <div className="slice3-chart-layout">
            <svg className="slice3-scatter" viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label={`${selectedRole} blindability chart: winrate versus average and matchup safety`}>
            <line x1={chart.left} y1={chart.top} x2={chart.left} y2={chart.top + chartHeight} className="slice3-axis" />
            <line x1={chart.left} y1={chart.top + chartHeight} x2={chart.left + chartWidth} y2={chart.top + chartHeight} className="slice3-axis" />
            <line x1={chart.left} y1={yZero} x2={chart.left + chartWidth} y2={yZero} className="slice3-zero-line" />
            <line x1={medianX} y1={chart.top} x2={medianX} y2={chart.top + chartHeight} className="slice3-median-line" />
            <text x={chart.left + 9} y={chart.top + 13} className="slice3-quadrant-label">Strong · Counterable</text>
            <text x={chart.left + chartWidth - 9} y={chart.top + 13} textAnchor="end" className="slice3-quadrant-label">Best Blinds</text>
            <text x={chart.left + 9} y={chart.top + chartHeight - 8} className="slice3-quadrant-label">Avoid Blind</text>
            <text x={chart.left + chartWidth - 9} y={chart.top + chartHeight - 8} textAnchor="end" className="slice3-quadrant-label">Safe · Lower WR</text>
            <text
              x={medianX}
              y={chart.top - 10}
              textAnchor={medianX > chart.left + chartWidth - 100 ? 'end' : medianX < chart.left + 100 ? 'start' : 'middle'}
              className="slice3-median-label"
            >
              Median {formatSafety(medianSafety)}
            </text>
            <text x={15} y={chart.top + chartHeight / 2} textAnchor="middle" transform={`rotate(-90 15 ${chart.top + chartHeight / 2})`} className="slice3-axis-label">Winrate vs. average ↑</text>
            <text x={chart.left - 7} y={chart.top + 4} textAnchor="end" className="slice3-axis-tick">{pct(deltaLimit)}</text>
            <text x={chart.left - 7} y={yZero + 3} textAnchor="end" className="slice3-axis-tick">Avg (0%)</text>
            <text x={chart.left - 7} y={chart.top + chartHeight} textAnchor="end" className="slice3-axis-tick">−{pct(deltaLimit)}</text>
            <text x={chart.left} y={chart.top + chartHeight + 15} textAnchor="start" className="slice3-axis-tick">{formatSafety(-maxDownside)}</text>
            <text x={medianX} y={chart.top + chartHeight + (medianX < chart.left + 75 || medianX > chart.left + chartWidth - 105 ? 27 : 15)} textAnchor="middle" className="slice3-axis-tick">Median {formatSafety(medianSafety)}</text>
            <text x={chart.left + chartWidth} y={chart.top + chartHeight + 15} textAnchor="end" className="slice3-axis-tick">0% (unpunished)</text>
            <text x={chart.left + chartWidth / 2} y={chart.height - 5} textAnchor="middle" className="slice3-axis-label">← Excess counter risk vs. expected   Matchup safety   Safer blind →</text>
            {orderedPoints.map((point) => {
              const { x, y } = getPointCoordinate(point, maxDownside, deltaLimit)
              const id = pointId(point)
              const lockedGame = lockedChampions[point.champion_key]
              const banned = bannedChampionKeys.has(point.champion_key)
              const dimmed = lockedGame !== undefined || banned
              const size = 12 + Math.sqrt(point.games / maxGames) * 14
              const radius = size / 2
              const label = labelLayouts.get(id)
              const tooltip = `${point.champion_name} · ${point.wins}–${point.games - point.wins} W–L · Winrate vs. average (Δ_EB) ${signedPct(point.delta_eb)} · Matchup risk (Downside) ${pct(point.downside)}`
              return (
                <g
                  className={`slice3-point ${focusId === id ? 'is-selected' : ''} ${dimmed ? 'is-dimmed' : ''}`}
                  key={id}
                  role="button"
                  tabIndex={0}
                  style={{ opacity: focusId && focusId !== id ? 0.45 : 0.35 + Math.sqrt(point.games / maxGames) * 0.65 }}
                  aria-label={`${tooltip}${banned ? ', currently banned' : ''}${lockedGame === undefined ? '' : `, locked game ${lockedGame}`}`}
                  onMouseEnter={() => setHoveredId(id)}
                  onMouseLeave={() => setHoveredId('')}
                  onFocus={() => setHoveredId(id)}
                  onBlur={() => setHoveredId('')}
                  onClick={() => setSelectedId(id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') setSelectedId(id)
                  }}
                >
                  <circle cx={x} cy={y} r={radius} className="slice3-point-halo" />
                  <foreignObject x={x - radius} y={y - radius} width={size} height={size}>
                    <ChampionPortrait name={point.champion_name} championKey={point.champion_key} className="slice3-dot-portrait" />
                  </foreignObject>
                  {dimmed && <text x={x + radius - 1} y={y - radius + 5} textAnchor="middle" className="slice3-point-mark">{banned && lockedGame !== undefined ? 'B+L' : banned ? 'B' : 'L'}</text>}
                  {label && (
                    <text
                      x={label.x}
                      y={label.y}
                      textAnchor={label.anchor}
                      className="slice3-point-label"
                    >
                      {point.champion_name}
                    </text>
                  )}
                  <title>{tooltip}</title>
                </g>
              )
            })}
            </svg>
            <aside className="slice3-ranked-rail" aria-label={`Top blinds for ${selectedRole}`}>
              <strong>
                <span>Top Blinds — {selectedRole}</span>
                <InfoTip
                  metric={`Top Blinds · ${selectedRole}`}
                  lines={[
                    'Picks are ranked by win-rate edge minus the counter-risk penalty.',
                    `The shortlist requires at least ${railMinGames} games (${yearSlice === 'all' ? 'All (25–26)' : '2026 Only'}); if fewer than 6 picks qualify, it falls back to the scatter minimum of ${minGames} games.`,
                  ]}
                />
                <small className="slice3-rail-threshold">n ≥ {useScatterRailFallback ? minGames : railMinGames}{useScatterRailFallback ? ' fallback' : ''}</small>
              </strong>
              {topBlinds.length ? (
                <div className="slice3-ranked-list">
                  {topBlinds.map((point, index) => {
                    const id = pointId(point)
                    const lockedGame = lockedChampions[point.champion_key]
                    const banned = bannedChampionKeys.has(point.champion_key)
                    const unavailable = banned || lockedGame !== undefined
                    return (
                      <button
                        className={`slice3-ranked-pick ${focusId === id ? 'is-active' : ''} ${unavailable ? 'is-unavailable' : ''}`}
                        key={id}
                        type="button"
                        onMouseEnter={() => setHoveredId(id)}
                        onMouseLeave={() => setHoveredId('')}
                        onFocus={() => setHoveredId(id)}
                        onBlur={() => setHoveredId('')}
                        onClick={() => setSelectedId(id)}
                        aria-label={`#${index + 1} ${point.champion_name}, ${point.wins} wins and ${point.games - point.wins} losses, winrate versus average ${signedPct(point.delta_eb)}, matchup risk ${pct(point.downside)}${banned ? ', banned' : ''}${lockedGame === undefined ? '' : `, locked game ${lockedGame}`}`}
                      >
                        <span className="slice3-rank-number">#{index + 1}</span>
                        <ChampionPortrait name={point.champion_name} championKey={point.champion_key} className="slice3-ranked-portrait" />
                        <span className="slice3-ranked-copy">
                          <span className="slice3-ranked-name">
                            <strong>{point.champion_name}</strong>
                            {banned && <small className="slice3-tag-banned">BANNED</small>}
                            {lockedGame !== undefined && <small className="slice3-tag-locked">LOCKED · G{lockedGame}</small>}
                          </span>
                          <span className="slice3-ranked-record">{point.wins}–{point.games - point.wins} W–L</span>
                          <span className="slice3-ranked-metrics">
                            <b>{signedPct(point.delta_eb)}</b>
                            <span>{formatSafety(-point.downside)} risk</span>
                          </span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : <p className="slice3-empty">No qualifying picks.</p>}
            </aside>
          </div>
          {selected && (
            <BlindabilityEvidence
              point={selected}
              yearData={data}
              hyperparameters={hyperparameters}
              downsideMethod={downsideMethod}
              lockedGame={lockedChampions[selected.champion_key]}
              banned={bannedChampionKeys.has(selected.champion_key)}
            />
          )}
        </>
      )}
    </div>
  )
}

function BlindabilityEvidence({
  point,
  yearData,
  hyperparameters,
  downsideMethod,
  lockedGame,
  banned,
}: {
  point: Slice3Blindability
  yearData: NonNullable<Slice3Data['all']>
  hyperparameters: Slice3Data['meta']['hyperparameters'] | undefined
  downsideMethod?: string
  lockedGame?: number
  banned: boolean
}) {
  return (
    <article className="slice3-evidence-card">
      <div className="slice3-evidence-title">
        <ChampionPortrait name={point.champion_name} championKey={point.champion_key} className="slice3-evidence-portrait" />
        <div>
          <strong>{point.champion_name}</strong>
          <span>{point.role} · {point.games.toLocaleString('en-US')}/{yearData.team_games.toLocaleString('en-US')} team-game picks</span>
        </div>
        <div className="slice3-status-tags">
          {banned && <small className="slice3-tag-banned">BANNED</small>}
          {lockedGame !== undefined && <small className="slice3-tag-locked">LOCKED · G{lockedGame}</small>}
        </div>
      </div>
      <div className="slice3-evidence-kpis">
        <div><span>Raw W–L (n/N)</span><strong>{point.wins}–{point.games - point.wins} · {point.games}/{yearData.team_games}</strong></div>
        <div><span>Side baseline</span><strong>B {pct(yearData.baselines.Blue.p_base)} ({yearData.baselines.Blue.wins}/{yearData.baselines.Blue.games}) · R {pct(yearData.baselines.Red.p_base)} ({yearData.baselines.Red.wins}/{yearData.baselines.Red.games})</strong></div>
        <div><span>Δ_EB</span><strong>{pct(point.delta_eb)}</strong></div>
        <div><span>Downside</span><strong>{pct(point.downside)}</strong></div>
        <div><span>Blind</span><strong>{pct(point.blind)}</strong></div>
      </div>
      <div className="slice3-hard-matchups">
        <strong>Hard matchups · actual, expected, and excess counter risk vs. expected (n/N)</strong>
        {point.top_matchups.length ? point.top_matchups.map((matchup) => (
          <span key={matchup.champion_key}>
            <ChampionPortrait name={matchup.champion_name} championKey={matchup.champion_key} className="slice3-tiny-portrait" />
            {matchup.champion_name} · {matchup.wins}–{matchup.games - matchup.wins} · {matchup.games}/{point.games} · {matchup.raw_pair_delta !== undefined && matchup.e_delta !== undefined && matchup.excess_delta !== undefined
              ? `Actual ${pct(matchup.raw_pair_delta)} · Expected ${pct(matchup.e_delta)} · Excess vs. expected ${pct(matchup.excess_delta)}`
              : `Legacy matchup Δ ${pct(matchup.delta)}`}
          </span>
        )) : <small>No negative observed matchup deltas.</small>}
      </div>
      <details className="slice3-math-details">
        <summary>Show math inputs</summary>
        <p>Y = Δ_EB = Σ(y − p_base(side)) / (n + m) · X = excess counter risk vs. expected = √Σ q(e)·min(0, excess Δ)² · Blind = Δ_EB − β·Downside.</p>
        <p>m={hyperparameters?.m ?? '—'} · m_pair={hyperparameters?.m_pair ?? '—'} · m_syn={hyperparameters?.m_syn ?? '—'} · β={hyperparameters?.beta ?? '—'} · Blue p_base={pct(yearData.baselines.Blue.p_base)} · Red p_base={pct(yearData.baselines.Red.p_base)}</p>
        <p>{downsideMethod ?? 'Legacy bundle: expected-centered matchup inputs are unavailable; displayed matchup deltas use the bundle’s prior definition.'}</p>
        {downsideMethod && <p>Actual Δ is the raw side-adjusted matchup mean; expected Δ is Δ_EB(c) − Δ_EB(e); excess Δ = n_pair/(n_pair + m_pair) × (actual Δ − expected Δ). Only negative excess contributes to downside, with no additional pair-game floor.</p>}
        <p className="slice3-method-note">{downsideMethod
          ? 'Expected-delta-centered excess, Empirical Bayes shrinkage, and one-sided downside isolate matchup risk from overall winrate. With 1,697 pro games rather than hundreds of thousands of SoloQ games, this is more appropriate than a variance-based Method of Moments and separates winrate from matchup risk instead of measuring pure spread.'
          : 'This legacy bundle predates expected-delta centering and displays its prior matchup-risk definition; the current method uses expected-centered Empirical Bayes and one-sided downside. With 1,697 pro games rather than hundreds of thousands of SoloQ games, this avoids a variance-based Method of Moments and separates winrate from matchup risk instead of measuring pure spread.'}</p>
      </details>
    </article>
  )
}

function ResponsePatterns({
  data,
  currentPicks,
  lockedChampions,
  bannedChampionKeys,
}: {
  data: Slice3YearSlice | null
  currentPicks: Slice3PickChoice[]
  lockedChampions: Record<string, number>
  bannedChampionKeys: Set<string>
}) {
  const [selectedId, setSelectedId] = useState('')
  const patterns = data?.response_patterns ?? []
  const selectedPick = currentPicks.find((pick) => responseId(pick.championKey, pick.rotation) === selectedId)
    ?? currentPicks[0]
  const activeId = selectedPick ? responseId(selectedPick.championKey, selectedPick.rotation) : ''
  const pattern: Slice3ResponsePattern | undefined = selectedPick
    ? patterns.find((row) => row.champion_key === selectedPick.championKey && row.rotation === selectedPick.rotation)
    : undefined

  return (
    <div className="slice3-response-panel">
      <div className="slice3-response-heading">
        <div>
          <div className="slice3-info-heading">
            <strong>Next-rotation replies</strong>
            <InfoTip
              metric="Response Patterns"
              lines={[
                'After a champion is picked, this shows the opponents’ most common picks on their very next turn: P1 → P2/P3, P2/P3 → P4/P5, P4/P5 → P6, P7 → P8/P9, and P8/P9 → P10.',
                'P6 → P7 is skipped because the same team picks both, with Ban Phase 2 between them.',
                'n/N is times that reply was picked divided by games the opponent faced this champion before a non-final reply turn.',
              ]}
            />
          </div>
          <span>{data?.games.toLocaleString('en-US') ?? 0} games · actual P1–P10 sequence</span>
        </div>
        <span className="slice3-rotation-key">P1→P2/P3 · P2/P3→P4/P5 · P4/P5→P6 · P7→P8/P9 · P8/P9→P10</span>
      </div>
      <div className="slice3-pick-chips" role="group" aria-label="Choose a current or Fearless-locked pick for reply history">
        {currentPicks.map((pick) => {
          const id = responseId(pick.championKey, pick.rotation)
          const lockedGame = lockedChampions[pick.championKey]
          return (
            <button
              className={`slice3-pick-chip team-${pick.side.toLowerCase()} ${activeId === id ? 'is-selected' : ''}`}
              key={id}
              type="button"
              aria-pressed={activeId === id}
              onClick={() => setSelectedId(id)}
            >
              <ChampionPortrait name={pick.championName} championKey={pick.championKey} className="slice3-chip-portrait" />
              <span>{pick.label} · {pick.championName}</span>
              {lockedGame !== undefined && <small>LOCKED · G{lockedGame}</small>}
            </button>
          )
        })}
        {!currentPicks.length && <span className="slice3-no-picks">Lock a pick or select one above to inspect historical replies.</span>}
      </div>
      {!data ? (
        <p className="slice3-empty">Response data unavailable in this bundle.</p>
      ) : !selectedPick ? (
        <p className="slice3-empty">Select a current pick to see the opposing team’s next-rotation replies.</p>
      ) : !pattern || pattern.replies.length === 0 ? (
        <p className="slice3-empty">No historical next-rotation replies for {selectedPick.championName} in {selectedPick.rotation}.</p>
      ) : (
        <div className="slice3-reply-list">
          <div className="slice3-reply-list-heading">
            <span>Reply after {selectedPick.label} · {selectedPick.championName}</span>
            <strong>Opponent faced X: N={pattern.N}</strong>
          </div>
          {pattern.replies.map((reply) => {
            const lockedGame = lockedChampions[reply.champion_key]
            const banned = bannedChampionKeys.has(reply.champion_key)
            return (
              <div className="slice3-reply-row" key={reply.champion_key}>
                <ChampionPortrait name={reply.champion_name} championKey={reply.champion_key} className="slice3-reply-portrait" />
                <strong>{reply.champion_name}</strong>
                <span className="slice3-reply-count">{reply.n}/{reply.N}</span>
                <span className="slice3-reply-status">
                  {banned && <small className="slice3-tag-banned">BANNED</small>}
                  {lockedGame !== undefined && <small className="slice3-tag-locked">LOCKED · G{lockedGame}</small>}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function Slice3Analytics({
  data,
  yearSlice,
  currentPicks,
  lockedChampions,
  bannedChampionKeys,
}: Slice3AnalyticsProps) {
  const [activeTab, setActiveTab] = useState<'blindability' | 'responses'>('blindability')
  const yearData = data?.[yearSlice] ?? null

  return (
    <>
      <div className="analytics-tabs" role="tablist" aria-label="Slice 3 draft analytics">
        {([
          { key: 'blindability' as const, label: 'Blindability 2×2' },
          { key: 'responses' as const, label: 'Response Patterns' },
        ]).map(({ key, label }) => (
          <button
            className={`analytics-tab ${activeTab === key ? 'is-active' : ''}`}
            key={key}
            id={`slice3-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            aria-controls="slice3-analytics-content"
            onClick={() => setActiveTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="analytics-content slice3-analytics-content" id="slice3-analytics-content" role="tabpanel" aria-labelledby={`slice3-tab-${activeTab}`}>
        {activeTab === 'blindability' ? (
          <BlindabilityScatter
            data={yearData}
            yearSlice={yearSlice}
            hyperparameters={data?.meta.hyperparameters}
            downsideMethod={data?.meta.downside_method}
            lockedChampions={lockedChampions}
            bannedChampionKeys={bannedChampionKeys}
          />
        ) : (
          <ResponsePatterns
            data={yearData}
            currentPicks={currentPicks}
            lockedChampions={lockedChampions}
            bannedChampionKeys={bannedChampionKeys}
          />
        )}
      </div>
    </>
  )
}