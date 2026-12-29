import { useEffect, useMemo, useRef, useState } from 'react'
import ChampionPortrait from './ChampionPortrait'
import InfoTip from './InfoTip'
import type { Role, Side, YearSlice } from '../lib/sliceData'
import {
  decodeHeatmapKde,
  selectHeatmapSideData,
  type HeatmapSide,
  type HeatmapSlice,
  type JunglerHeatmapDataset,
} from '../lib/junglerHeatmap'

type JunglerHeatmapProps = {
  blueTeamId: string
  redTeamId: string
  myTeamId: string
  blueTeamName: string
  redTeamName: string
  yearSlice: YearSlice
  picks?: { championKey: string; championName: string; side: Side; role?: Role }[]
  compact?: boolean
}

const sideOptions: { value: HeatmapSide; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'blue', label: 'Blue' },
  { value: 'red', label: 'Red' },
]

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const markerOuterPx = 24
const mapInnerPx = 246
const botSupportGapPx = 3
const pairStep = (markerOuterPx + botSupportGapPx) / mapInnerPx
const lanePositions: Record<Side, Record<Role, { x: number; y: number }>> = {
  Blue: {
    TOP: { x: 0.11, y: 0.24 }, JGL: { x: 0.26, y: 0.46 }, MID: { x: 0.43, y: 0.57 },
    BOT: { x: 0.615 + pairStep, y: 0.89 }, SUP: { x: 0.615, y: 0.89 },
  },
  Red: {
    TOP: { x: 0.24, y: 0.11 }, JGL: { x: 0.74, y: 0.54 }, MID: { x: 0.57, y: 0.43 },
    BOT: { x: 0.89, y: 0.615 + pairStep }, SUP: { x: 0.89, y: 0.615 },
  },
}
const heatStops: { position: number; color: [number, number, number] }[] = [
  { position: 0.01, color: [38, 112, 235] },
  { position: 0.28, color: [37, 178, 210] },
  { position: 0.5, color: [63, 202, 109] },
  { position: 0.74, color: [246, 216, 60] },
  { position: 1, color: [232, 68, 43] },
]

function paintKde(canvas: HTMLCanvasElement | null, density: Uint8ClampedArray | undefined) {
  if (!canvas) return
  const bounds = canvas.getBoundingClientRect()
  const scale = window.devicePixelRatio || 1
  const width = Math.max(1, Math.round(bounds.width * scale))
  const height = Math.max(1, Math.round(bounds.height * scale))
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return
  context.clearRect(0, 0, width, height)
  if (!density) return

  const source = document.createElement('canvas')
  source.width = 56
  source.height = 56
  const sourceContext = source.getContext('2d')
  if (!sourceContext) return
  const image = sourceContext.createImageData(56, 56)
  for (let index = 0; index < density.length; index += 1) {
    const value = density[index] / 255
    if (value === 0) continue
    const upperIndex = heatStops.findIndex((stop) => stop.position >= value)
    const upper = heatStops[Math.max(0, upperIndex)]
    const lower = heatStops[Math.max(0, upperIndex - 1)]
    const span = upper.position - lower.position || 1
    const mix = Math.max(0, Math.min(1, (value - lower.position) / span))
    const offset = index * 4
    image.data[offset] = Math.round(lower.color[0] + (upper.color[0] - lower.color[0]) * mix)
    image.data[offset + 1] = Math.round(lower.color[1] + (upper.color[1] - lower.color[1]) * mix)
    image.data[offset + 2] = Math.round(lower.color[2] + (upper.color[2] - lower.color[2]) * mix)
    image.data[offset + 3] = Math.round(Math.min(0.85, value * 0.85) * 255)
  }
  sourceContext.putImageData(image, 0, 0)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, width, height)
}

function sliceKey(yearSlice: YearSlice): HeatmapSlice {
  return yearSlice === 'y2026' ? '2026' : 'all'
}

export default function JunglerHeatmap({
  blueTeamId,
  redTeamId,
  myTeamId,
  blueTeamName,
  redTeamName,
  yearSlice,
  picks = [],
  compact = false,
}: JunglerHeatmapProps) {
  const [dataset, setDataset] = useState<JunglerHeatmapDataset | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [decodedKde, setDecodedKde] = useState<{ encoded: string; density: Uint8ClampedArray } | null>(null)
  const [teamChoice, setTeamChoice] = useState<'my' | 'enemy'>('my')
  const mySide: HeatmapSide = myTeamId === blueTeamId ? 'blue' : myTeamId === redTeamId ? 'red' : 'all'
  const enemyTeamId = myTeamId === blueTeamId ? redTeamId : blueTeamId
  const enemySide: HeatmapSide = enemyTeamId === blueTeamId ? 'blue' : enemyTeamId === redTeamId ? 'red' : 'all'
  const [sideOverride, setSideOverride] = useState<HeatmapSide | null>(null)
  const side = sideOverride ?? (teamChoice === 'my' ? mySide : enemySide)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let active = true
    void fetch('/data/jungler_heatmap.json')
      .then((response) => {
        if (!response.ok) throw new Error('Heatmap data is unavailable')
        return response.json() as Promise<JunglerHeatmapDataset>
      })
      .then((value) => {
        if (active) setDataset(value)
      })
      .catch(() => {
        if (active) setLoadError(true)
      })
    return () => { active = false }
  }, [])

  const activeTeamId = teamChoice === 'my' ? myTeamId : enemyTeamId
  const activeTeamName = dataset?.teams[activeTeamId]?.name ?? (teamChoice === 'my'
    ? myTeamId === blueTeamId ? blueTeamName : myTeamId === redTeamId ? redTeamName : 'My Team'
    : enemyTeamId === blueTeamId ? blueTeamName : enemyTeamId === redTeamId ? redTeamName : 'Enemy')
  const activeSlice = sliceKey(yearSlice)
  const selectedData = selectHeatmapSideData(dataset, activeTeamId, activeSlice, side)
  const noGames = !selectedData || selectedData.gamesIncluded === 0
  const density = decodedKde && decodedKde.encoded === selectedData?.kdeBase64 ? decodedKde.density : undefined
  const draftedLaneIcons = useMemo(() => {
    const roleIndexes: Record<Side, number> = { Blue: 0, Red: 0 }
    return picks.map((pick) => {
      const sideForPick = pick.side
      const fallbackRole = roles[roleIndexes[sideForPick] % roles.length]
      roleIndexes[sideForPick] += 1
      const role = pick.role && roles.includes(pick.role) ? pick.role : fallbackRole
      const position = lanePositions[sideForPick][role]
      const teamName = sideForPick === 'Blue' ? blueTeamName : redTeamName
      return { pick, role, position, teamName }
    })
  }, [blueTeamName, picks, redTeamName])

  useEffect(() => {
    let active = true
    if (selectedData?.kdeBase64) {
      void decodeHeatmapKde(selectedData.kdeBase64, dataset?.meta.grid.width ?? 56, dataset?.meta.grid.height ?? 56)
        .then((decoded) => { if (active) setDecodedKde({ encoded: selectedData.kdeBase64, density: decoded }) })
    }
    return () => { active = false }
  }, [dataset?.meta.grid.height, dataset?.meta.grid.width, selectedData?.kdeBase64])

  useEffect(() => {
    const draw = () => paintKde(canvasRef.current, density)
    draw()
    window.addEventListener('resize', draw)
    return () => window.removeEventListener('resize', draw)
  }, [density])

  const zoneShares = selectedData?.zoneShares
  const objectiveSide = selectedData?.objectiveSide
  const percent = (value: number | null | undefined) => value === null || value === undefined ? '—' : `${value.toFixed(0)}%`
  const objectiveTotal = (objectiveSide?.grub_herald.takes ?? 0) + (objectiveSide?.drake.takes ?? 0)

  return (
    <section className={`brief-card jungler-heatmap-card ${teamChoice === 'my' ? 'is-my-team' : 'is-enemy'}${compact ? ' is-compact' : ''}`} aria-label="Pre-15m jungler activity heatmap">
      {compact ? <>
        <header className="jungler-heatmap-heading jungler-heatmap-compact-heading">
          <div className="jungler-heatmap-compact-title">
            <h3>Pre-15m Jungler Activity</h3>
            <InfoTip metric="Pre-15m Jungler Activity" lines={[
              'The heatmap shows pre-15 jungler kill and skirmish locations, not confirmed fight initiation.',
              'Champions sit on lanes to help spot possible strong-side pressure.',
            ]} details={[
              'A smooth 56×56 Gaussian KDE (kernel density estimate) maps jungler kill and skirmish locations at ≤ 900s; the ramp runs Low → High.',
              'Objectives below summarize Grubs/Herald vs. Drakes takes separately; neither objective counts nor kill/skirmish locations establish who initiated a fight.',
              'Zero-game slices, such as 100T in 2026, remain empty.',
            ]} />
          </div>
          <div className="jungler-heatmap-compact-team">
            <p>{activeTeamName} · {yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'}</p>
            <p className="jungler-heatmap-scope ui-explanation">Overall team tendency; historical activity; not draft-specific.</p>
          </div>
        </header>

        <div className="jungler-heatmap-filters jungler-heatmap-compact-filters">
          <div className="jungler-heatmap-team-toggle" role="group" aria-label="Heatmap team">
            <button type="button" aria-pressed={teamChoice === 'my'} onClick={() => { setTeamChoice('my'); setSideOverride(null) }}>My Team</button>
            <button type="button" aria-pressed={teamChoice === 'enemy'} onClick={() => { setTeamChoice('enemy'); setSideOverride(null) }}>Enemy</button>
          </div>
          <div role="group" aria-label="Heatmap map side" className="jungler-heatmap-side-toggle">
            {sideOptions.map((option) => <button key={option.value} type="button" aria-pressed={side === option.value}
              onClick={() => setSideOverride(option.value)}>{option.label}</button>)}
          </div>
        </div>

        <div className="jungler-heatmap-compact-body">
          <div className={`jungler-heatmap-map ${noGames ? 'is-no-games' : ''}`}>
            <svg className="jungler-heatmap-wireframe" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <rect x="2" y="2" width="96" height="96" />
              <path className="rift-lane" d="M7 8 81 8 92 19 M7 92 92 8 M7 92 19 81 92 81" />
              <path className="rift-river" d="M25 29 C36 34 39 40 46 47 S60 57 70 66 L79 73" />
              <path className="rift-wall" d="M4 64 6 88 17 96 M83 4 94 7 96 24" />
              <circle className="rift-pit" cx="29" cy="31" r="4" />
              <circle className="rift-pit" cx="71" cy="69" r="4" />
            </svg>
            <canvas ref={canvasRef} className="jungler-heatmap-canvas" aria-label={`${activeTeamName} normalized pre-15m jungler KDE`} />
            <div className="jungler-heatmap-champions">
              {draftedLaneIcons.map(({ pick, role, position, teamName }) => (
                <span className={`jungler-heatmap-champion is-${pick.side.toLowerCase()}`} role="img"
                  key={`${pick.championKey}:${pick.side}`} style={{ left: `${position.x * 100}%`, top: `${position.y * 100}%` }}
                  title={`${pick.championName} · ${role} · ${teamName}`} aria-label={`${pick.championName} · ${role} · ${teamName}`}>
                  <ChampionPortrait name={pick.championName} championKey={pick.championKey} className="jungler-heatmap-champion-portrait" />
                </span>
              ))}
            </div>
          </div>

          <div className="jungler-heatmap-compact-readout">
            <div className="jungler-heatmap-scale" aria-label="Heatmap intensity scale">
              <span>Low</span><i aria-hidden="true" /><span>High</span>
            </div>
            {loadError ? <p className="jungler-heatmap-status" role="status">Heatmap data unavailable.</p>
              : !dataset ? <p className="jungler-heatmap-status" role="status">Loading heatmap…</p>
                : noGames ? <p className="jungler-heatmap-status" role="status">No {activeSlice} games for this team and side.</p> : null}
            <div className="jungler-heatmap-summary jungler-heatmap-compact-summary">
              <p><strong>Zone focus</strong><span className="jungler-heatmap-compact-metrics is-zone">{zoneShares?.events
                ? <><span>Top {percent(zoneShares.top)}</span><span>Mid {percent(zoneShares.mid)}</span><span>Bot {percent(zoneShares.bot)}</span></>
                : 'No kill/skirmish sample'}</span></p>
              <p><strong>Objective side</strong><span className="jungler-heatmap-compact-metrics is-objective">{objectiveTotal
                ? <><span>Grubs {percent(objectiveSide?.grub_herald.pct)}</span><span>Drakes {percent(objectiveSide?.drake.pct)}</span></>
                : 'No objective takes'}</span></p>
            </div>
          </div>
        </div>
      </> : <>
        <div className={`jungler-heatmap-map ${noGames ? 'is-no-games' : ''}`}>
          <svg className="jungler-heatmap-wireframe" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <rect x="2" y="2" width="96" height="96" />
            <path className="rift-lane" d="M7 8 81 8 92 19 M7 92 92 8 M7 92 19 81 92 81" />
            <path className="rift-river" d="M25 29 C36 34 39 40 46 47 S60 57 70 66 L79 73" />
            <path className="rift-wall" d="M4 64 6 88 17 96 M83 4 94 7 96 24" />
            <circle className="rift-pit" cx="29" cy="31" r="4" />
            <circle className="rift-pit" cx="71" cy="69" r="4" />
          </svg>
          <canvas ref={canvasRef} className="jungler-heatmap-canvas" aria-label={`${activeTeamName} normalized pre-15m jungler KDE`} />
          <div className="jungler-heatmap-champions">
            {draftedLaneIcons.map(({ pick, role, position, teamName }) => (
              <span className={`jungler-heatmap-champion is-${pick.side.toLowerCase()}`} role="img"
                key={`${pick.championKey}:${pick.side}`} style={{ left: `${position.x * 100}%`, top: `${position.y * 100}%` }}
                title={`${pick.championName} · ${role} · ${teamName}`} aria-label={`${pick.championName} · ${role} · ${teamName}`}>
                <ChampionPortrait name={pick.championName} championKey={pick.championKey} className="jungler-heatmap-champion-portrait" />
              </span>
            ))}
          </div>
        </div>

        <div className="jungler-heatmap-rail">
          <header className="jungler-heatmap-heading">
            <div>
              <h3>Pre-15m Jungler Activity</h3>
              <p>{activeTeamName} · {yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'}</p>
              <p className="jungler-heatmap-scope">Overall team tendency · historical activity; not draft-specific.</p>
            </div>
            <InfoTip metric="Pre-15m Jungler Activity" lines={[
              'The heatmap shows pre-15 jungler kill and skirmish locations, not confirmed fight initiation.',
              'Champions sit on lanes to help spot possible strong-side pressure.',
            ]} details={[
              'A smooth 56×56 Gaussian KDE (kernel density estimate) maps jungler kill and skirmish locations at ≤ 900s; the ramp runs Low → High.',
              'Objectives below summarize Grubs/Herald vs. Drakes takes separately; neither objective counts nor kill/skirmish locations establish who initiated a fight.',
              'Zero-game slices, such as 100T in 2026, remain empty.',
            ]} />
          </header>

          <div className="jungler-heatmap-filters">
            <div className="jungler-heatmap-team-toggle" role="group" aria-label="Heatmap team">
              <button type="button" aria-pressed={teamChoice === 'my'} onClick={() => { setTeamChoice('my'); setSideOverride(null) }}>My Team</button>
              <button type="button" aria-pressed={teamChoice === 'enemy'} onClick={() => { setTeamChoice('enemy'); setSideOverride(null) }}>Enemy</button>
            </div>
            <div role="group" aria-label="Heatmap map side" className="jungler-heatmap-side-toggle">
              {sideOptions.map((option) => <button key={option.value} type="button" aria-pressed={side === option.value}
                onClick={() => setSideOverride(option.value)}>{option.label}</button>)}
            </div>
          </div>

          <div className="jungler-heatmap-scale" aria-label="Heatmap intensity scale">
            <span>Low</span><i aria-hidden="true" /><span>High</span>
          </div>
          {loadError ? <p className="jungler-heatmap-status" role="status">Heatmap data unavailable.</p>
            : !dataset ? <p className="jungler-heatmap-status" role="status">Loading heatmap…</p>
              : noGames ? <p className="jungler-heatmap-status" role="status">No {activeSlice} games for this team and side.</p> : null}
          <div className="jungler-heatmap-summary">
            <p><strong>Zone focus</strong><span>{zoneShares?.events
              ? `Top ${percent(zoneShares.top)} · Mid ${percent(zoneShares.mid)} · Bot ${percent(zoneShares.bot)}`
              : 'No kill/skirmish sample'}</span></p>
            <p><strong>Objective side</strong><span>{objectiveTotal
              ? `Grubs ${percent(objectiveSide?.grub_herald.pct)} · Drakes ${percent(objectiveSide?.drake.pct)}`
              : 'No objective takes'}</span></p>
          </div>
        </div>
      </>}
    </section>
  )
}