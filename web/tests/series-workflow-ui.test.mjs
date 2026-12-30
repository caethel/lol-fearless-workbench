import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const vite = await createServer({ configFile: './vite.config.ts', server: { middlewareMode: true }, appType: 'custom' })

try {
  const { default: BriefView } = await vite.ssrLoadModule('/src/components/BriefView.tsx')
  const { default: SeriesView } = await vite.ssrLoadModule('/src/components/SeriesView.tsx')
  const { default: FearlessStrip } = await vite.ssrLoadModule('/src/components/FearlessStrip.tsx')
  const { nextGameAfterResult, recordGameWinner, resolveFirstSelection } = await vite.ssrLoadModule('/src/lib/seriesWorkflow.ts')
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const briefSource = await readFile(new URL('../src/components/BriefView.tsx', import.meta.url), 'utf8')
  const seriesSource = await readFile(new URL('../src/components/SeriesView.tsx', import.meta.url), 'utf8')
  const css = await readFile(new URL('../src/overhaul.css', import.meta.url), 'utf8')

  const firstSelection = { holder: 'Red', choiceType: 'side', holderChoice: 'Blue', opponentChoice: 'First' }
  const picks = [
    { championKey: 'Gnar', championName: 'Gnar', side: 'Blue', role: 'TOP' },
    { championKey: 'LeeSin', championName: 'Lee Sin', side: 'Blue', role: 'JGL' },
    { championKey: 'Ahri', championName: 'Ahri', side: 'Blue', role: 'MID' },
    { championKey: 'Jinx', championName: 'Jinx', side: 'Blue', role: 'BOT' },
    { championKey: 'Lulu', championName: 'Lulu', side: 'Blue', role: 'SUP' },
    { championKey: 'Ornn', championName: 'Ornn', side: 'Red', role: 'TOP' },
    { championKey: 'Sejuani', championName: 'Sejuani', side: 'Red', role: 'JGL' },
    { championKey: 'Syndra', championName: 'Syndra', side: 'Red', role: 'MID' },
    { championKey: 'Ashe', championName: 'Ashe', side: 'Red', role: 'BOT' },
    { championKey: 'Nautilus', championName: 'Nautilus', side: 'Red', role: 'SUP' },
  ]
  const duo = (keyA, nameA, keyB, nameB) => ({
    champion_a: { champion_key: keyA, champion_name: nameA }, champion_b: { champion_key: keyB, champion_name: nameB }, games: 8, wins: 5,
  })
  const slice3 = { teams: {
    A: { verified_duos: { 'JGL+MID': [duo('LeeSin', 'Lee Sin', 'Ahri', 'Ahri')], 'BOT+SUP': [] } },
    B: { verified_duos: { 'JGL+MID': [], 'BOT+SUP': [duo('Ashe', 'Ashe', 'Nautilus', 'Nautilus')] } },
  } }
  const briefHtml = renderToStaticMarkup(React.createElement(BriefView, {
    game: 1, format: 3, winsNeeded: 2, blueTeam: { id: 'A', name: 'Team A' }, redTeam: { id: 'B', name: 'Team B' },
    blueTeamIdentity: 'A', redTeamIdentity: 'B', myTeamId: 'A', currentWinner: 'Blue', seriesWinsBefore: {},
    profiles: null, yearSlice: 'all', slice3, picks, priorNotes: [],
    note: 'review note', firstSelection, onNotesChange() {}, onCommitWinner() {}, onContinueToSeries() {},
  }))
  assert.doesNotMatch(briefHtml, /Fight Tendency/)
  assert.match(briefHtml, /Pre-15m Jungler Activity/)
  assert.match(briefHtml, /Active Verified Kit Synergies/)
  assert.match(briefHtml, /Lee Sin \+ Ahri/)
  assert.match(briefHtml, /Ashe \+ Nautilus/)
  const markerTags = [...briefHtml.matchAll(/<span class="jungler-heatmap-champion is-(blue|red)"[^>]*>/g)].map(([tag, side]) => {
    const role = tag.match(/title="[^"]+ · (TOP|JGL|MID|BOT|SUP) · /)?.[1]
    return { side, role, left: Number(tag.match(/left:\s*([\d.]+)%/)?.[1]), top: Number(tag.match(/top:\s*([\d.]+)%/)?.[1]) }
  })
  assert.equal(markerTags.length, 10, 'Brief map overlays all ten current-game picks')
  const marker = (side, role) => markerTags.find((entry) => entry.side === side && entry.role === role)
  const blueBot = marker('blue', 'BOT')
  const blueSup = marker('blue', 'SUP')
  const redBot = marker('red', 'BOT')
  const redSup = marker('red', 'SUP')
  assert.equal(blueBot.top, 89)
  assert.equal(blueSup.top, 89)
  assert.ok(Math.abs((blueBot.left - blueSup.left) * 2.46 - 27) < 0.001, 'Blue duo centers leave a 3px outer-edge gap')
  assert.equal(redBot.left, 89)
  assert.equal(redSup.left, 89)
  assert.ok(Math.abs((redBot.top - redSup.top) * 2.46 - 27) < 0.001, 'Red duo centers leave a 3px outer-edge gap')
  assert.deepEqual([marker('blue', 'TOP').left, marker('blue', 'TOP').top], [11, 24])
  assert.deepEqual([marker('blue', 'JGL').left, marker('blue', 'JGL').top], [26, 46])
  assert.deepEqual([marker('red', 'JGL').left, marker('red', 'JGL').top], [74, 54])
  assert.ok(markerTags.every(({ left, top }) => left * 2.46 >= 12 && left * 2.46 <= 234 && top * 2.46 >= 12 && top * 2.46 <= 234), 'all markers stay inside map bounds')
  assert.match(briefSource, /brief-notes-card/)
  assert.match(app, /draft-team-column-eyebrow[\s\S]*My Team/)
  assert.match(css, /\.draft-pick-slot \{[^}]*display: flex; flex-wrap: nowrap; align-items: center/)
  assert.match(css, /\.draft-pick-slot-copy \{[^}]*display: flex; flex: 1 1 auto; align-items: center/)
  assert.match(css, /\.draft-pick-slot-copy > strong \{[^}]*flex: 1 1 auto;[^}]*white-space: nowrap; text-overflow: ellipsis/)
  assert.match(css, /\.draft-pick-role-control \{[^}]*width: 24px; height: 24px; display: grid; flex: 0 0 24px/)
  assert.match(css, /\.brief-notes-card \{ grid-column: 1 \/ -1; \}/)
  assert.doesNotMatch(briefHtml, /Save &amp; Go to G2 Prep|Jump to G2 Draft/)
  assert.equal((briefHtml.match(/Continue to Series Tradeoffs →/g) ?? []).length, 1)
  assert.match(briefHtml, />Blue<\/button>/)
  assert.match(briefHtml, />Red · Loser default<\/button>/)
  assert.match(briefSource, /onNotesChange\(note\)[\s\S]*?commitSelectedWinner\(winner, onCommitWinner\)[\s\S]*?onContinueToSeries\(\{ holder, choiceType, holderChoice, opponentChoice \}\)/)
  assert.match(app, /onContinueToSeries=\{\(selection\) => \{\s*setGameFirstSelections[\s\S]*?setActiveView\('Series'\)/)
  const briefAdvance = app.match(/function continueToNextGamePrep\(\) \{([\s\S]*?)\n  \}/)?.[1] ?? ''
  assert.match(briefAdvance, /nextGameAfterResult[\s\S]*?resolveFirstSelection[\s\S]*?setActiveGame\(nextGame\)/)

  const seriesProps = { format: 3, activeGame: 1, games: [], teams: [
    { id: 'A', name: 'Team A', isMyTeam: true }, { id: 'B', name: 'Team B', isMyTeam: false },
  ], champions: [], yearSlice: 'all', showExplanations: false, seriesWinnerName: 'Team A',
    seriesCompleteScore: '2–0', firstSelection, nextGameHasDraft: false, onSelectGame() {}, onContinueToPrep() {}, onStartNewSeries() {}, }
  const tradeoffRoles = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
  const roleStats = (roleGames) => Object.fromEntries(tradeoffRoles.map((role) => [role, {
    games: roleGames[role] ?? 0, wins: Math.floor((roleGames[role] ?? 0) * 0.6), role_share: 0,
    blue_games: 0, blue_wins: 0, red_games: 0, red_wins: 0,
  }]))
  const emptyRolePools = () => Object.fromEntries(tradeoffRoles.map((role) => [role, {}]))
  const poolStats = (games, wins) => ({ games, wins, blue_games: games, red_games: 0 })
  const teamAAllPools = emptyRolePools()
  teamAAllPools.TOP = { Flex: poolStats(5, 4), Low: poolStats(4, 2) }
  teamAAllPools.JGL = { Flex: poolStats(3, 2) }
  const teamA2026Pools = emptyRolePools()
  teamA2026Pools.TOP = { Flex: poolStats(2, 1), Low: poolStats(2, 1) }
  teamA2026Pools.JGL = { Flex: poolStats(2, 1) }
  const seriesTeamData = (id, name, allPools, yearPools = emptyRolePools(), gamesPlayed = 80, games2026 = 20) => ({
    id, name, gamesPlayed, gamesPlayedByYear: { '2025': gamesPlayed - games2026, '2026': games2026 },
    winsBySide: { Blue: 1, Red: 1 }, topPickedChampions: [],
    rolePools: { all: allPools, y2026: yearPools },
  })
  const championsForSeries = [
    { key: 'Flex', id: 'Flex', name: 'Flexible', allowedRoles: ['TOP', 'JGL'], totalPicks: 26, totalBans: 0,
      picksByYear: { '2025': 26, '2026': 0 }, pickWinrate: null, pickWinCounts: { wins: 15, picks: 26 },
      roleSplits: { all: roleStats({ TOP: 20, JGL: 6 }), y2026: roleStats({ TOP: 20, JGL: 6 }) } },
    { key: 'Low', id: 'Low', name: 'Low Sample', allowedRoles: ['TOP'], totalPicks: 16, totalBans: 0,
      picksByYear: { '2025': 16, '2026': 0 }, pickWinrate: null, pickWinCounts: { wins: 8, picks: 16 },
      roleSplits: { all: roleStats({ TOP: 16 }), y2026: roleStats({ TOP: 16 }) } },
  ]
  const twoGameSeriesProps = { ...seriesProps, activeGame: 2, games: [
    { game: 1, picks: [{ championKey: 'Flex', championName: 'Flexible', role: 'TOP', teamId: 'B', teamName: 'Team B' }] },
    { game: 2, picks: [{ championKey: 'Low', championName: 'Low Sample', role: 'TOP', teamId: 'B', teamName: 'Team B' }] },
  ], teams: [
    { id: 'A', name: 'Team A', data: seriesTeamData('A', 'Team A', teamAAllPools, teamA2026Pools), isMyTeam: true },
    { id: 'B', name: 'Team B', data: seriesTeamData('B', 'Team B', Object.assign(emptyRolePools(), {
      TOP: { Low: poolStats(3, 2) },
    }), emptyRolePools(), 30, 0), isMyTeam: false },
  ], champions: championsForSeries, winnerLogged: true, yearSlice: 'all' }
  const coreSeriesHtml = renderToStaticMarkup(React.createElement(SeriesView, twoGameSeriesProps))
  assert.equal((coreSeriesHtml.match(/data-comfort-chip/g) ?? []).length, 1, 'Core view keeps the flex champion deduplicated and excludes low sample')
  assert.match(coreSeriesHtml, /8g \/ 80g · 10\.0% of team games/, 'tooltip shows exact ten percent')
  assert.match(coreSeriesHtml, /80g · ≥8g/)
  assert.match(coreSeriesHtml, /30g · ≥4g/)
  assert.match(coreSeriesHtml, /Core \(≥10% of team&#x27;s games, min 4g All \/ 3g 2026\)/)
  assert.match(coreSeriesHtml, /data-tooltip="[^"]*Flexible[^"]*TOP:[^"]*JGL:[^"]*"/s, 'tooltip exposes full champion and per-role records')
  assert.match(coreSeriesHtml, /series-comfort-chip-flex">\+1<\/i>/, 'multi-role champion gets one compact flex marker')
  assert.match(coreSeriesHtml, /aria-pressed="false" aria-label="All eliminated comfort picks"[^>]*>All<\/button>/, 'All mode is available beside the default Core view')
  assert.match(seriesSource, /CORE_MIN_TEAM_SHARE = 0\.10/)
  assert.match(seriesSource, /CORE_MIN_GAMES_ALL = 4/)
  assert.match(seriesSource, /CORE_MIN_GAMES_2026 = 3/)
  assert.match(seriesSource, /groupComfortRows\(rows, roleFilter\)[\s\S]*filterComfortGroupsForView\(groupedRows, comfortView, yearSlice, teamGames\)/)
  assert.match(seriesSource, /championGames \* 10 >= teamGames/)
  assert.match(seriesSource, /onClick=\{\(\) => setComfortView\(view\)\}/, 'the Core / All controls switch the displayed group')
  const coreChipMarkup = coreSeriesHtml.match(/<div class="series-comfort-chip"[\s\S]*?<\/div>/)?.[0] ?? ''
  assert.match(coreChipMarkup, /class="champion-portrait series-portrait" title=""/)
  assert.doesNotMatch(coreChipMarkup, /title="Flexible/, 'comfort chip portrait does not use a native title popup')
  assert.match(coreSeriesHtml, /aria-label="Comfort pick sample filter"/)
  assert.equal((coreSeriesHtml.match(/series-tradeoff-role-pool/g) ?? []).length, 10, 'role pool bars remain visible for all five roles on both teams')
  assert.equal((coreSeriesHtml.match(/series-pool-critical/g) ?? []).length, 3, 'existing shrink alerts badge only qualifying role rows')
  assert.match(coreSeriesHtml, /series-pool-fill/)
  assert.match(coreSeriesHtml, /series-pool-tick/)
  assert.match(coreSeriesHtml, /Locked:[^<]*|data-tooltip="[^"]*Locked:/)
  const no2026PoolHtml = renderToStaticMarkup(React.createElement(SeriesView, { ...twoGameSeriesProps, yearSlice: 'y2026' }))
  assert.match(no2026PoolHtml, /— No 2026 pool data\./, 'zero-sample slice is explicit rather than shown as an empty pool')
  assert.equal((no2026PoolHtml.match(/data-comfort-chip/g) ?? []).length, 1, '2026 Core deduplicates the flex hit and excludes a two-game pick below its floor')
  assert.match(no2026PoolHtml, /20g · ≥3g/)
  assert.match(no2026PoolHtml, /No 2026 team games in this slice; Core hits unavailable\./)
  const blockedSeries = renderToStaticMarkup(React.createElement(SeriesView, { ...seriesProps, winnerLogged: false, seriesComplete: false }))
  assert.match(blockedSeries, /Record the game winner in 03 Brief before advancing/)
  const readySeries = renderToStaticMarkup(React.createElement(SeriesView, { ...seriesProps, winnerLogged: true, seriesComplete: false }))
  assert.match(readySeries, /<button[^>]*>\s*Continue to Game 2 Prep →\s*<\/button>/)
  const completeSeries = renderToStaticMarkup(React.createElement(SeriesView, { ...seriesProps, winnerLogged: true, seriesComplete: true }))
  assert.match(completeSeries, /Series Complete · Team A wins 2–0/)
  assert.match(completeSeries, />Start New Series<\/button>/)
  assert.match(seriesSource, /onContinueToPrep\}/)

  let winners = recordGameWinner({}, 1, 'A')
  winners = recordGameWinner(winners, 1, 'A')
  assert.deepEqual(winners, { 1: 'A' }, 're-entering Brief records the same game result once')
  assert.equal(nextGameAfterResult(3, 1, true, false), 2)
  assert.equal(nextGameAfterResult(3, 1, false, false), undefined)
  assert.equal(nextGameAfterResult(3, 1, true, true), undefined)
  assert.deepEqual(resolveFirstSelection(firstSelection, 'A', 'B'), { nextBlueIdentity: 'B', firstPickerIdentity: 'A' })

  const fearlessHtml = renderToStaticMarkup(React.createElement(FearlessStrip, {
    activeGame: 2, locks: [{ championKey: 'ahri', championName: 'Ahri', game: 1, team: 'Team A', role: 'MID' }],
  }))
  assert.match(fearlessHtml, /locked-champion-portrait portrait-unavailable-slash/)
  assert.match(fearlessHtml, /By Game[\s\S]*By Role/)
  const portraitMarkup = fearlessHtml.match(/<span class="fearless-lock-icon"[\s\S]*?<\/span>/)?.[0] ?? ''
  assert.doesNotMatch(portraitMarkup, />G1<|>G2<|title="[^"]*G[12]/)
  assert.match(css, /\.draft-fearless-strip \.fearless-lock-icon \{ width: 38px !important; height: 38px !important/)
  assert.match(css, /\.portrait-unavailable-slash::after[^{]*\{[^}]*pointer-events: none/)
  assert.match(css, /\.portrait-unavailable-slash > img,[\s\S]*?\.portrait-unavailable-slash > \.champion-monogram \{ filter: grayscale\(/)
  assert.equal((app.match(/draft-ban-portrait portrait-unavailable-slash/g) ?? []).length, 1)
  console.log('PASS Brief → Series → next Prep handoff, direct-tab guard, clinch, Fearless square and result idempotence')
} finally {
  await vite.close()
}