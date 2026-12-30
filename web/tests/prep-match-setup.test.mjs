import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const vite = await createServer({ configFile: './vite.config.ts', server: { middlewareMode: true }, appType: 'custom' })

try {
  const { default: PrepView } = await vite.ssrLoadModule('/src/components/PrepView.tsx')
  const { resolveFirstSelection } = await vite.ssrLoadModule('/src/lib/seriesWorkflow.ts')
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const prepSource = await readFile(new URL('../src/components/PrepView.tsx', import.meta.url), 'utf8')
  const css = await readFile(new URL('../src/overhaul.css', import.meta.url), 'utf8')

  const team = (id, name, games2026 = 8) => ({ id, name, gamesPlayed: 12,
    gamesPlayedByYear: { 2025: 4, 2026: games2026 }, winsBySide: { Blue: 0, Red: 0 }, topPickedChampions: [] })
  const c9 = team('c9', 'Cloud9 Kia')
  const thieves = team('100t', '100 Thieves', 0)
  const liquid = team('tl', 'Team Liquid Alienware')
  const third = team('third', 'Third Team')
  const defaultSelection = { holderTeam: 'my', choiceType: 'side', holderChoice: 'Blue', opponentChoice: 'First' }
  const renderPrep = (props = {}) => renderToStaticMarkup(React.createElement(PrepView, {
    data: null, profiles: null, availableTeams: [], yearSlice: 'all', blueTeam: null, redTeam: null, myTeam: null, enemyTeam: null,
    objectivePriority: null, bannedChampionKeys: new Set(), pickedChampionKeys: new Set(), lockedChampions: {},
    activeGame: 1, seriesFormat: 3, setupOpen: true, setupSelection: defaultSelection,
    onStartMatchSetup: () => true, onCancelMatchSetup() {}, ...props,
  }))

  const initialHtml = renderPrep()
  assert.match(initialHtml, /class="match-setup-card"/)
  assert.match(initialHtml, /<button[^>]*disabled=""[^>]*>Start Series Prep →<\/button>/)
  assert.doesNotMatch(initialHtml, /bento-fight|jungler-heatmap-card|Series Pool Depth/)
  assert.doesNotMatch(initialHtml, /Load sample: Cloud9 Kia vs\. Team Liquid Alienware/)

  const setupProps = { availableTeams: [c9, thieves, liquid, third], myTeam: c9, enemyTeam: thieves, setupOpen: true,
    yearSlice: 'y2026', setupSelection: { holderTeam: 'enemy', choiceType: 'order', holderChoice: 'Second', opponentChoice: 'Blue' } }
  const selectedHtml = renderPrep(setupProps)
  const readyStartButton = selectedHtml.match(/<button[^>]*>Start Series Prep →<\/button>/)?.[0] ?? ''
  assert.ok(readyStartButton)
  assert.doesNotMatch(readyStartButton, /disabled/)
  assert.match(selectedHtml, /Cancel<\/button>/)
  assert.match(selectedHtml, /Load sample: Team Liquid Alienware vs\. Cloud9 Kia/)
  assert.match(selectedHtml, /No 2026 games for 100 Thieves; 2026 Only remains available\./)
  const yourSelect = selectedHtml.match(/<select aria-label="Your Team">([\s\S]*?)<\/select>/)?.[1] ?? ''
  const enemySelect = selectedHtml.match(/<select aria-label="Enemy Team">([\s\S]*?)<\/select>/)?.[1] ?? ''
  assert.doesNotMatch(yourSelect, /value="100t"/)
  assert.doesNotMatch(enemySelect, /value="c9"/)
  assert.match(selectedHtml, /My Team chooses remaining side/)

  const activeHtml = renderPrep({ ...setupProps, setupOpen: false })
  assert.doesNotMatch(activeHtml, /class="match-setup-card"/)
  assert.match(activeHtml, /class="bento-fight prep-card"|class="prep-card bento-fight"/)
  assert.match(activeHtml, /Pre-15m Jungler Activity/)
  assert.match(activeHtml, /class="jungler-heatmap-champions"><\/div>/)
  assert.doesNotMatch(activeHtml, /jungler-heatmap-champion is-(blue|red)/)

  const teams = JSON.parse(await readFile(new URL('../public/data/teams.json', import.meta.url), 'utf8'))
  const realThieves = teams.find((entry) => entry.name === '100 Thieves')
  const realC9 = teams.find((entry) => entry.name === 'Cloud9 Kia')
  const realLiquid = teams.find((entry) => entry.name === 'Team Liquid Alienware')
  assert.ok(realC9 && realLiquid, 'sample teams are resolved from the loaded team summary')
  assert.match(renderPrep({ availableTeams: [realC9, realLiquid] }), /Load sample: Team Liquid Alienware vs\. Cloud9 Kia/)
  assert.match(prepSource, /yourTeamId: sampleMyTeam\.id, enemyTeamId: sampleEnemyTeam\.id,[\s\S]*selection: \{ holderTeam: 'my', choiceType: 'side', holderChoice: 'Blue', opponentChoice: 'First' \}/)
  const locks = { rakan: 1 }
  const poolHtml = renderPrep({ setupOpen: false, myTeam: realThieves, enemyTeam: realC9,
    blueTeam: realC9, redTeam: realThieves, lockedChampions: locks, activeGame: 2, seriesFormat: 3 })
  for (const [label, selectedTeam] of [['Us', realThieves], ['Enemy', realC9]]) {
    for (const role of ['TOP', 'JGL', 'MID', 'BOT', 'SUP']) {
      const entries = Object.entries(selectedTeam.rolePools.all[role]).filter(([, stats]) => stats.games >= 3)
      const open = entries.filter(([key]) => !(key in locks)).length
      const button = [...poolHtml.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)].map(([value]) => value)
        .find((value) => value.includes(`${label}, ${selectedTeam.name}, ${role}:`))
      assert.ok(button, `${label} ${role} bar exists`)
      assert.ok(button.includes(`${open}/${entries.length} open`))
      assert.ok(button.includes(`width:${entries.length ? open / entries.length * 100 : 0}%`))
      assert.match(button, new RegExp(`class="series-pool-count">${open}<`))
      assert.equal(button.includes('series-pool-tick'), entries.length > 0)
      assert.equal(button.includes('is-thin'), open <= 2)
    }
  }
  assert.doesNotMatch(poolHtml, /series-pool-squares|series-pool-square/)

  assert.deepEqual(resolveFirstSelection({ holder: 'Red', choiceType: 'order', holderChoice: 'Second', opponentChoice: 'Blue' }, 'c9', '100t'),
    { nextBlueIdentity: 'c9', firstPickerIdentity: 'c9' })
  assert.deepEqual(resolveFirstSelection({ holder: 'Blue', choiceType: 'side', holderChoice: 'Red', opponentChoice: 'First' }, 'c9', '100t'),
    { nextBlueIdentity: '100t', firstPickerIdentity: '100t' })
  assert.match(app, /resolveFirstSelection\(firstSelection, yourTeam\.id, enemy\.id\)/)
  assert.match(app, /confirmSeriesClear\('Changing this matchup or Game 1 setup/)
  assert.match(app, /setMatchSetupOpen\(true\)\}>Edit Matchup/)
  assert.match(app, /onCancelMatchSetup=\{\(\) => setMatchSetupOpen\(false\)\}/)
  assert.match(app, /onClick=\{\(\) => \{ setActiveView\('Setup & Scouting'\); setMatchSetupOpen\(true\) \}\}>Set up teams/)
  assert.match(prepSource, /setupOpen \? <MatchSetupCard[\s\S]*?SeriesPoolDepth/)
  assert.match(css, /\.prep-setup-stage \{[^}]*place-items: center/)
  assert.match(css, /\.match-setup-card \{ width: min\(100%, 740px\)/)
  console.log('PASS Prep setup initial, selected, active, same-team, sample, and First Selection coverage')
} finally {
  await vite.close()
}