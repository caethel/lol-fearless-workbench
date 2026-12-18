import { useState } from 'react'
import './App.css'

const views = ['Setup & Scouting', 'Draft Cockpit', 'Pools & Brief'] as const
type View = (typeof views)[number]

const formats = [1, 3, 5] as const
type SeriesFormat = (typeof formats)[number]

const analyticsTabs = ['Threats & Bans', 'Blindability', 'Replacements'] as const
type AnalyticsTab = (typeof analyticsTabs)[number]

const analyticsDescriptions: Record<AnalyticsTab, string> = {
  'Threats & Bans': 'Threat and ban analysis will appear here.',
  Blindability: 'Blind pick analysis will appear here.',
  Replacements: 'Replacement options will appear here.',
}

function Placeholder({ children }: { children: string }) {
  return <div className="placeholder">{children}</div>
}

function Panel({
  title,
  eyebrow,
  className = '',
  children,
}: {
  title: string
  eyebrow?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-heading">
        <div>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          <h2>{title}</h2>
        </div>
        <span className="panel-mark" aria-hidden="true" />
      </header>
      {children}
    </section>
  )
}

function App() {
  const [activeView, setActiveView] = useState<View>('Setup & Scouting')
  const [format, setFormat] = useState<SeriesFormat>(3)
  const [activeGame, setActiveGame] = useState(1)
  const [activeAnalyticsTab, setActiveAnalyticsTab] =
    useState<AnalyticsTab>('Threats & Bans')

  const gameCount = format

  function chooseFormat(nextFormat: SeriesFormat) {
    setFormat(nextFormat)
    setActiveGame((game) => Math.min(game, nextFormat))
  }

  return (
    <main className="workbench-shell">
      <header className="app-header">
        <a className="brand" href="#workbench" aria-label="Fearless Draft Workbench home">
          <span className="brand-mark" aria-hidden="true">F</span>
          <span className="brand-copy">
            <span className="brand-name">FEARLESS<span>/</span>DRAFT</span>
            <span className="brand-caption">WORKBENCH</span>
          </span>
        </a>
        <div className="header-status">
          <span className="status-indicator" />
          STRUCTURAL WIREFRAME
        </div>
      </header>

      <nav className="workflow-nav" aria-label="Workflow stages">
        {views.map((view, index) => (
          <button
            className={`workflow-tab ${activeView === view ? 'is-active' : ''}`}
            type="button"
            key={view}
            onClick={() => setActiveView(view)}
            aria-current={activeView === view ? 'page' : undefined}
          >
            <span className="workflow-index">0{index + 1}</span>
            {view}
            {activeView === view && <span className="active-indicator" />}
          </button>
        ))}
        <span className="nav-spacer" />
        <span className="season-tag">LEAGUE OF LEGENDS <i>•</i> FEARLESS DRAFT</span>
      </nav>

      <div className="page-content" id="workbench">
        {activeView === 'Setup & Scouting' && (
          <section className="view-section" aria-labelledby="setup-title">
            <div className="view-intro">
              <span className="eyebrow">STAGE 01 / PRE-DRAFT</span>
              <h1 id="setup-title">Setup &amp; Scouting</h1>
              <p>Configure the series and review the matchup workspace.</p>
            </div>

            <div className="setup-grid">
              <Panel title="Series Format" eyebrow="SERIES CONFIG" className="format-panel">
                <div className="format-options" role="group" aria-label="Series format">
                  {formats.map((bestOf) => (
                    <button
                      className={`format-option ${format === bestOf ? 'is-selected' : ''}`}
                      key={bestOf}
                      type="button"
                      onClick={() => chooseFormat(bestOf)}
                      aria-pressed={format === bestOf}
                    >
                      <strong>Bo{bestOf}</strong>
                      <span>Best of {bestOf}</span>
                    </button>
                  ))}
                </div>
              </Panel>

              <Panel title="Team A vs Team B" eyebrow="MATCHUP" className="teams-panel">
                <div className="team-selectors">
                  <button className="team-placeholder" type="button">
                    <span className="team-letter">A</span>
                    <span>Select Team A</span>
                    <span className="chevron" aria-hidden="true">⌄</span>
                  </button>
                  <span className="versus">VS</span>
                  <button className="team-placeholder" type="button">
                    <span className="team-letter team-letter-alt">B</span>
                    <span>Select Team B</span>
                    <span className="chevron" aria-hidden="true">⌄</span>
                  </button>
                </div>
              </Panel>

              <Panel title="Side & First Selection Advisor" eyebrow="SERIES EDGE" className="side-panel">
                <Placeholder>Side and first selection recommendations</Placeholder>
              </Panel>

              <Panel title="Opponent Tendencies / Jungler Priority" eyebrow="SCOUTING" className="tendencies-panel">
                <Placeholder>Opponent tendencies and jungler priority</Placeholder>
              </Panel>

              <Panel title="Objective Odds" eyebrow="GAME OUTLOOK" className="odds-panel">
                <Placeholder>Objective odds overview</Placeholder>
              </Panel>
            </div>
          </section>
        )}

        {activeView === 'Draft Cockpit' && (
          <section className="view-section cockpit-view" aria-labelledby="cockpit-title">
            <div className="view-intro cockpit-intro">
              <div>
                <span className="eyebrow">STAGE 02 / LIVE DRAFT</span>
                <h1 id="cockpit-title">Draft Cockpit</h1>
              </div>
              <span className="empty-session-label">NO SERIES LOADED</span>
            </div>

            <section className="series-strip" aria-label="Series draft navigation">
              <div className="game-tabs" role="tablist" aria-label="Game selection">
                {Array.from({ length: gameCount }, (_, index) => index + 1).map((game) => (
                  <button
                    className={`game-tab ${activeGame === game ? 'is-active' : ''}`}
                    key={game}
                    id={`game-tab-${game}`}
                    type="button"
                    role="tab"
                    aria-selected={activeGame === game}
                    aria-controls="draft-board-panel"
                    onClick={() => setActiveGame(game)}
                  >
                    GAME 0{game}
                  </button>
                ))}
              </div>
              <div className="series-meta">
                <span><b>0</b> LOCKED</span>
                <span className="meta-divider" />
                <span className="draft-badge">SIDE TBD</span>
                <span className="draft-badge">FIRST PICK TBD</span>
              </div>
            </section>

            <div className="cockpit-layout">
              <Panel title="Pick / Ban Board" eyebrow={`GAME 0${activeGame} / DRAFT ORDER`} className="draft-board-panel" >
                <div className="board-labels" aria-hidden="true">
                  <span>BLUE SIDE</span>
                  <span>PHASE</span>
                  <span>RED SIDE</span>
                </div>
                <div className="draft-board" id="draft-board-panel" role="tabpanel" aria-labelledby={`game-tab-${activeGame}`}>
                  {['BAN 01', 'BAN 02', 'BAN 03', 'PICK 01', 'PICK 02', 'PICK 03', 'BAN 04', 'BAN 05', 'PICK 04', 'PICK 05', 'PICK 06', 'PICK 07', 'BAN 06', 'BAN 07', 'PICK 08', 'PICK 09', 'PICK 10'].map((action, index) => (
                    <div className="draft-slot" key={action}>
                      <span className="slot-number">{String(index + 1).padStart(2, '0')}</span>
                      <span className="slot-action">{action}</span>
                    </div>
                  ))}
                </div>
                <div className="board-team-labels">
                  <span>TEAM A <small>BLUE</small></span>
                  <span>TEAM B <small>RED</small></span>
                </div>
              </Panel>

              <Panel title="Draft Analytics" eyebrow="LIVE ANALYSIS" className="analytics-panel">
                <div className="analytics-tabs" role="tablist" aria-label="Draft analytics">
                  {analyticsTabs.map((tab) => (
                    <button
                      className={`analytics-tab ${activeAnalyticsTab === tab ? 'is-active' : ''}`}
                      key={tab}
                      id={`analytics-tab-${analyticsTabs.indexOf(tab)}`}
                      type="button"
                      role="tab"
                      aria-selected={activeAnalyticsTab === tab}
                      aria-controls="analytics-content"
                      onClick={() => setActiveAnalyticsTab(tab)}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
                <div className="analytics-content" id="analytics-content" role="tabpanel" aria-labelledby={`analytics-tab-${analyticsTabs.indexOf(activeAnalyticsTab)}`}>
                  <Placeholder>{analyticsDescriptions[activeAnalyticsTab]}</Placeholder>
                </div>
              </Panel>
            </div>

            <details className="scaling-panel">
              <summary>
                <span className="scaling-title"><span className="disclosure-mark">+</span> Scaling Power Curve</span>
                <span className="eyebrow">COLLAPSED PANEL</span>
              </summary>
              <Placeholder>Scaling power curve</Placeholder>
            </details>
          </section>
        )}

        {activeView === 'Pools & Brief' && (
          <section className="view-section pools-view" aria-labelledby="pools-title">
            <div className="view-intro">
              <span className="eyebrow">STAGE 03 / POST-DRAFT</span>
              <h1 id="pools-title">Pools &amp; Brief</h1>
              <p>Review champion coverage and prepare a gameplan.</p>
            </div>
            <div className="pools-grid">
              <Panel title="Matchup / Synergy Coverage Heatmap" eyebrow="ROSTER COVERAGE" className="heatmap-panel">
                <Placeholder>Matchup and synergy coverage heatmap</Placeholder>
              </Panel>
              <Panel title="Post-Draft Gameplan Brief" eyebrow="TEAM BRIEF" className="brief-panel">
                <Placeholder>Post-draft gameplan brief</Placeholder>
              </Panel>
            </div>
          </section>
        )}
      </div>

      <footer className="app-footer">
        <span>FEARLESS DRAFT WORKBENCH</span>
        <span>WIREFRAME <i>•</i> NO LIVE DATA</span>
      </footer>
    </main>
  )
}

export default App
