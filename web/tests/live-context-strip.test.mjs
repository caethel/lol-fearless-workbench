import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const readJson = (name) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url), 'utf8'))
const readSource = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const voidElements = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])

function directColumnLabels(markup) {
  const marker = '<div class="draft-suggestion-columns">'
  const start = markup.indexOf(marker)
  assert.notEqual(start, -1, 'recommendation grid should render')

  const tagPattern = /<\/?([A-Za-z][\w:-]*)\b[^>]*>/g
  tagPattern.lastIndex = start + marker.length
  const labels = []
  let depth = 1
  let match
  while ((match = tagPattern.exec(markup))) {
    const closing = match[0].startsWith('</')
    const tagName = match[1].toLowerCase()
    if (closing) {
      depth -= 1
      if (depth === 0) break
    } else if (!voidElements.has(tagName) && !match[0].endsWith('/>')) {
      if (depth === 1) labels.push(match[0].match(/aria-label="([^"]+)"/)?.[1] ?? tagName)
      depth += 1
    }
  }
  return labels
}

function directColumnElements(LiveContextStrip, props) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
  const previousDispatcher = internals.H
  internals.H = {
    useCallback: (callback) => callback,
    useMemo: (factory) => factory(),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
  try {
    const component = LiveContextStrip.type ?? LiveContextStrip
    const tree = component(props)
    const grid = tree.props.children
    assert.equal(grid?.props?.className, 'draft-suggestion-columns', 'active phase should render the recommendation grid')
    return (Array.isArray(grid.props.children) ? grid.props.children : [grid.props.children]).filter(Boolean)
  } finally {
    internals.H = previousDispatcher
  }
}

function assertUniqueSeriesTurnKeys() {
  const appSource = readSource('../src/App.tsx')
  const liveSource = readSource('../src/components/LiveContextStrip.tsx')
  const phaseBlock = appSource.match(/const draftPhases:[\s\S]*?= \[([\s\S]*?)\n\]/)?.[1]
  assert.ok(phaseBlock, 'App draft phase source should be available')
  assert.ok(liveSource.includes('const draftTurnKey = `${gameNumber}:${turnIndex}:'), 'column turn key should include game and turn')
  const phases = [...phaseBlock.matchAll(/\{ action: '(ban|pick)', phase: '[^']+', sides: \[([^\]]+)\] \}/g)]
    .map(([, action, sides]) => ({ action, sides: [...sides.matchAll(/'(Blue|Red)'/g)].map(([, side]) => side) }))
  assert.equal(phases.length, 4, 'parse all four source draft phases')
  const turnKeys = []
  for (const gameNumber of [1, 2, 3]) {
    const firstSide = gameNumber % 2 ? 'Blue' : 'Red'
    const slots = phases.flatMap(({ action, sides }) => sides.map((side) => ({
      action,
      side: firstSide === 'Blue' ? side : side === 'Blue' ? 'Red' : 'Blue',
    })))
    assert.equal(slots.length, 20, `G${gameNumber} should have 20 draft turns`)
    slots.forEach((slot, turnIndex) => turnKeys.push(`${gameNumber}:${turnIndex}:${slot.side}:${slot.action}`))
  }
  assert.equal(new Set(turnKeys).size, turnKeys.length, 'all G1–G3 turn keys should be unique')
  console.log(`PASS G1–G3 step keys: ${turnKeys.length}/${turnKeys.length} unique`)
}

const vite = await createServer({
  configFile: './vite.config.ts',
  server: { middlewareMode: true },
  appType: 'custom',
})

try {
  const [{ parseSliceData }, { default: LiveContextStrip }] = await Promise.all([
    vite.ssrLoadModule('/src/lib/sliceData.ts'),
    vite.ssrLoadModule('/src/components/LiveContextStrip.tsx'),
  ])
  const data = parseSliceData(
    readJson('champions'),
    readJson('teams'),
    readJson('meta_summary'),
    readJson('objectives'),
    readJson('slice3'),
  )
  const teamByName = new Map(data.teams.map((team) => [team.name, team]))
  const blueTeam = teamByName.get('100 Thieves')
  const redTeam = teamByName.get('Cloud9 Kia')
  assert.ok(blueTeam, '100 Thieves fixture should exist')
  assert.ok(redTeam, 'Cloud9 Kia fixture should exist')
  const championKey = (name) => {
    const champion = data.champions.find((entry) => entry.name === name)
    assert.ok(champion, `${name} should exist in the champion summary`)
    return champion.key
  }
  const bans = (count = 10) => Array.from({ length: count }, (_, index) => ({
    action: 'ban',
    side: index % 2 === 0 ? 'Blue' : 'Red',
    championKey: `fixture-ban-${index}`,
    championName: `Fixture Ban ${index}`,
  }))
  const picks = [
    { action: 'pick', side: 'Blue', championName: 'Wukong', role: 'JGL' },
    { action: 'pick', side: 'Red', championName: 'Xin Zhao', role: 'JGL' },
    { action: 'pick', side: 'Red', championName: 'Caitlyn', role: 'BOT' },
    { action: 'pick', side: 'Blue', championName: 'Ziggs', role: 'MID' },
  ].map((pick) => ({ ...pick, championKey: championKey(pick.championName) }))
  const sixPicks = [...picks,
    { action: 'pick', side: 'Blue', championName: 'Ornn', role: 'TOP' },
    { action: 'pick', side: 'Red', championName: 'Lulu', role: 'SUP' },
  ].map((pick) => ({ ...pick, championKey: championKey(pick.championName) }))
  const baseProps = {
    champions: data.champions,
    blueTeam,
    redTeam,
    slice3: data.slice3,
    teamProfiles: null,
    yearSlice: 'all',
    gameNumber: 1,
    lockedChampionKeys: new Set(),
    myTeamId: blueTeam.id,
    responseMode: 'this_role_only',
    onResponseModeChange: () => {},
    onChampionAction: () => {},
    onChampionHover: () => {},
    onContinueToBrief: () => {},
  }
  const checkColumns = (name, props, expected, keyPrefixes) => {
    const mergedProps = { ...baseProps, ...props }
    const markup = renderToStaticMarkup(React.createElement(LiveContextStrip, mergedProps))
    assert.equal((markup.match(/class="draft-suggestion-columns"/g) ?? []).length, 1, `${name}: one active grid`)
    const labels = directColumnLabels(markup)
    assert.deepEqual(labels, expected, `${name}: exact three-column order`)
    const columns = directColumnElements(LiveContextStrip, mergedProps)
    const keys = columns.map((column) => column.key)
    assert.equal(keys.length, 3, `${name}: inspect three actual React column elements`)
    assert.ok(keys.every((key) => typeof key === 'string' && key.length > 0), `${name}: every column has an explicit key`)
    assert.equal(new Set(keys).size, keys.length, `${name}: sibling column keys are unique`)
    assert.deepEqual(keys.map((key) => key.split(':')[0]), keyPrefixes, `${name}: stable column identities`)
    console.log(`PASS ${name}: ${labels.length} columns, unique keys · ${labels.join(' | ')}`)
  }

  assertUniqueSeriesTurnKeys()

  checkColumns('B1', {
    currentDraft: bans(6),
    nextSlot: { action: 'pick', side: 'Blue' },
    turnIndex: 6,
  }, ['Our Comfort Picks', 'Viable Blinds', 'Pace'], ['col-comfort', 'col-blinds', 'col-pace'])

  checkColumns('R1 after B1', {
    currentDraft: [...bans(6), picks[0]],
    nextSlot: { action: 'pick', side: 'Red' },
    turnIndex: 7,
  }, ['Common Responses', 'Viable Blinds', 'Pace'], ['col-responses', 'col-blinds-comfort', 'col-pace'])

  checkColumns('B3 screenshot state (Wukong/Ziggs vs Xin Zhao/Caitlyn)', {
    currentDraft: [...bans(6), ...picks],
    nextSlot: { action: 'pick', side: 'Blue' },
    turnIndex: 10,
  }, ['Common Responses', 'Viable Blinds', 'Pace'], ['col-responses', 'col-blinds-comfort', 'col-pace'])

  checkColumns('BP2', {
    currentDraft: [...bans(6), ...sixPicks, { action: 'ban', side: 'Red', championKey: 'fixture-ban-10', championName: 'Fixture Ban 10' }],
    nextSlot: { action: 'ban', side: 'Blue' },
    turnIndex: 13,
  }, ['Own Pick Protection', 'Common Bans vs. Cloud9 Kia', 'Synergy / Meta Bans'], ['col-bp-protect', 'col-bp-common', 'col-bp-meta'])

  const css = readSource('../src/overhaul.css')
  assert.match(css, /\.draft-suggestion-card-copy \{[^}]*display: flex;[^}]*flex-direction: column;[^}]*gap: 2px;/)
  assert.match(css, /\.draft-suggestion-card-heading \{[^}]*flex-wrap: wrap;[^}]*column-gap: 6px;[^}]*row-gap: 2px;/)
  assert.match(css, /\.draft-suggestion-card-meta \{[^}]*flex-wrap: wrap;[^}]*gap: 6px;/)
  assert.ok(css.includes('.draft-suggestion-strip { min-width: 0; min-height: 0; max-height: none; height: auto; flex: 0 0 auto; overflow: visible; padding: 6px; }'))
  assert.ok(css.includes('.draft-suggestion-columns { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: none; align-items: stretch; gap: 6px; overflow: visible; }'))
  console.log('PASS CSS: spaced card copy and stacked auto-height layout below 1024px')
} finally {
  await vite.close()
}