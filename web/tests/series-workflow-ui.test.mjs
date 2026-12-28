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