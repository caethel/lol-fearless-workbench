import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const vite = await createServer({ configFile: './vite.config.ts', server: { middlewareMode: true }, appType: 'custom' })
try {
  const { default: BriefView } = await vite.ssrLoadModule('/src/components/BriefView.tsx')
  const profiles = JSON.parse(await readFile(new URL('../public/data/team_profiles.json', import.meta.url), 'utf8'))
  const render = (akaliSide, lucianSide) => renderToStaticMarkup(React.createElement(BriefView, {
    game: 1, format: 3, winsNeeded: 2, blueTeamIdentity: 'blue', redTeamIdentity: 'red', myTeamId: 'blue',
    seriesWinsBefore: {}, profiles, yearSlice: 'all', priorNotes: [], note: '',
    picks: [{ championKey: 'akali', championName: 'Akali', role: 'MID', side: akaliSide },
      { championKey: 'lucian', championName: 'Lucian', role: 'BOT', side: lucianSide }],
    onNotesChange() {}, onCommitWinner() {}, onContinueToSeries() {},
  }))
  for (const [akaliSide, lucianSide] of [['Blue', 'Red'], ['Red', 'Blue']]) {
    const html = render(akaliSide, lucianSide)
    const chips = [...html.matchAll(/<span class="brief-balance-driver-chip"[^>]*>.*?<\/span>/g)].map(([chip]) => chip)
    assert.equal(chips.length, 4)
    assert.ok(chips.every((chip) => !/[←→]/.test(chip)))
    assert.ok(chips.some((chip) => chip.includes(`Akali (${akaliSide}) shifts 0–15m Early Lead Built by +3.3 pp for ${akaliSide}`)
      && chip.includes(`Akali · MID (${akaliSide}) <b class="is-positive">+3.3 pp`)))
    assert.ok(chips.some((chip) => chip.includes(`Akali (${akaliSide}) shifts 15m+ Late Conversion by −5.1 pp against ${akaliSide} (+5.1 pp toward ${lucianSide})`)
      && chip.includes(`Akali · MID (${akaliSide}) <b class="is-negative">−5.1 pp`)))
    assert.ok(chips.some((chip) => chip.includes(`Lucian (${lucianSide}) shifts 15m+ Late Conversion by −3.1 pp against ${lucianSide} (+3.1 pp toward ${akaliSide})`)
      && chip.includes(`Lucian · BOT (${lucianSide}) <b class="is-negative">−3.1 pp`)))
  }
} finally {
  await vite.close()
}