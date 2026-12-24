import { useState } from 'react'
import InfoTip from './InfoTip'
import type {
  ObjectiveCounts,
  ObjectiveData,
  ObjectiveKey,
  ObjectiveYearSlice,
  Side,
  YearSlice,
} from '../lib/sliceData'

type SelectedTeam = { id: string; name: string }
type ObjectiveView = 'league' | 'teams'
type ColumnKey = 'total' | 'ahead' | 'even' | 'behind'

const columns: { key: ColumnKey; label: string }[] = [
  { key: 'total', label: 'Overall' },
  { key: 'ahead', label: 'Ahead (> +1k)' },
  { key: 'even', label: 'Even (±1k)' },
  { key: 'behind', label: 'Behind (< −1k)' },
]

const objectives: { key: ObjectiveKey; label: string; note?: string }[] = [
  { key: 'baron', label: 'Baron' },
  { key: 'elder_dragon', label: 'Elder Dragon' },
  { key: 'elemental_drake', label: 'Elemental Drake' },
  { key: 'rift_herald', label: 'Rift Herald' },
  { key: 'void_grubs', label: 'Void Grubs', note: 'per grub kill' },
]

const zeroCounts: ObjectiveCounts = {
  ahead: { n: 0, wins: 0 },
  even: { n: 0, wins: 0 },
  behind: { n: 0, wins: 0 },
  total: { n: 0, wins: 0 },
}

function OddsTable({ counts, label }: {
  counts: Partial<Record<ObjectiveKey, ObjectiveCounts>>
  label: string
}) {
  return (
    <div className="objective-table-scroll">
      <table className="objective-table" aria-label={`${label} objective odds`}>
        <thead>
          <tr>
            <th scope="col">Objective</th>
            {columns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {objectives.map((objective) => {
            const stats = counts[objective.key] ?? zeroCounts
            return (
              <tr key={objective.key}>
                <th scope="row">
                  <span>{objective.label}</span>
                  {objective.note && <small>{objective.note}</small>}
                </th>
                {columns.map((column) => {
                  const sample = stats[column.key]
                  if (!sample.n) return <td className="objective-empty-cell" key={column.key}>—</td>
                  const winrate = sample.wins / sample.n
                  return (
                    <td key={column.key}>
                      <div
                        className={`objective-cell objective-cell-${column.key}`}
                        style={{ opacity: Math.min(1, sample.n / 15) }}
                        aria-label={`${column.label}: ${Math.round(winrate * 100)} percent, ${sample.wins} wins and ${sample.n - sample.wins} losses`}
                      >
                        <strong>{Math.round(winrate * 100)}%</strong>
                        <small>({sample.wins}–{sample.n - sample.wins})</small>
                        <span className="objective-bar" aria-hidden="true">
                          <span style={{ width: `${winrate * 100}%` }} />
                        </span>
                      </div>
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function TeamOdds({ side, team, data, yearSlice }: {
  side: Side
  team: SelectedTeam | null
  data: ObjectiveYearSlice
  yearSlice: YearSlice
}) {
  const gameCount = team ? data.team_games[team.id] ?? 0 : 0
  return (
    <section className="objective-team-column" aria-label={`${side} team objective odds`}>
      <header className="objective-team-heading">
        <span>{side.toUpperCase()}</span>
        <strong>{team?.name ?? 'No team selected'}</strong>
      </header>
      {!team ? (
        <p className="objective-empty-state">Select a team to view its objective odds.</p>
      ) : gameCount === 0 ? (
        <p className="objective-empty-state">No games in this filter</p>
      ) : (
        <>
          <p className="objective-team-sample">{gameCount} games in this filter</p>
          <OddsTable counts={data.teams[team.id] ?? {}} label={`${side} ${team.name} ${yearSlice}`} />
        </>
      )}
    </section>
  )
}

export default function ObjectiveOdds({ data, yearSlice, blueTeam, redTeam }: {
  data: ObjectiveData | null
  yearSlice: YearSlice
  blueTeam: SelectedTeam | null
  redTeam: SelectedTeam | null
}) {
  const [view, setView] = useState<ObjectiveView>('league')
  const yearData = data?.[yearSlice]

  return (
    <section className="panel odds-panel objective-odds-panel" aria-labelledby="objective-odds-title">
      <header className="panel-heading objective-odds-heading">
        <div className="infotip-heading">
          <h2 id="objective-odds-title">Objective Odds</h2>
          <InfoTip
            metric="Objective Odds"
            lines={[
              'See how often teams win after securing Baron, Dragons, Herald, or Void Grubs.',
              'Compare results overall and when the team is ahead, even, or behind.',
            ]}
            details={[
              'Win rate = wins after an objective kill ÷ objective kills; n = objective kill events. Void Grubs count each individual grub kill, not each game.',
              'Gold state is measured at the kill: Ahead is > +1,000g; Even is −1,000g through +1,000g; Behind is < −1,000g. The League / Selected Teams toggle and year filter change the sample.',
              'These are outcomes among objective takers, not proof the objective caused a win. Baron timing changed to 20:00 in 2026; Atakhan, Blood Roses, and Feats of Strength are excluded after Patch 26.1.',
            ]}
          />
        </div>
        <div className="objective-view-toggle" role="group" aria-label="Objective odds scope">
          {(['league', 'teams'] as const).map((option) => (
            <button
              className={view === option ? 'is-selected' : ''}
              type="button"
              key={option}
              onClick={() => setView(option)}
              aria-pressed={view === option}
            >
              {option === 'league' ? 'League' : 'Selected Teams'}
            </button>
          ))}
        </div>
      </header>
      {!data || !yearData ? (
        <p className="objective-empty-state">Objective odds are not included in this data set.</p>
      ) : view === 'league' ? (
        <OddsTable counts={yearData.league} label={`League ${yearSlice}`} />
      ) : (
        <div className="objective-team-split">
          <TeamOdds side="Blue" team={blueTeam} data={yearData} yearSlice={yearSlice} />
          <TeamOdds side="Red" team={redTeam} data={yearData} yearSlice={yearSlice} />
        </div>
      )}
      <footer className="objective-meta-note">
        <span>n = objective kill events (Void Grubs: per individual kill) · Gold diff at kill (±1,000g even band) · Excludes Atakhan (removed Patch 26.1)</span>
        {yearSlice === 'all' && <span className="objective-era-tag">2026 changed Baron (20m), Grubs &amp; Drakes</span>}
      </footer>
    </section>
  )
}